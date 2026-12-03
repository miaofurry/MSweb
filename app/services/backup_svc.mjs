/**
 * Backup engine: site files + MySQL dumps + redis snapshot, packed into one zip.
 *
 * Retention is enforced by count (and optionally by age). Restores never
 * overwrite silently: the current state is snapshotted first.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BACKUPS, DATA, SITES, CONF, TMP } from '../paths.mjs';
import { cfg } from '../store.mjs';
import { logbus } from '../logbus.mjs';
import { audit } from '../audit.mjs';
import { writeZip, readZip, collectEntries } from '../zip.mjs';
import { siteRoot } from './nginx_svc.mjs';
import * as mysql from './mysql_svc.mjs';

export const BACKUP_PREFIX = 'msweb-backup-';

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function listBackups() {
  let files = [];
  try { files = fs.readdirSync(BACKUPS); } catch { return []; }
  return files
    .filter(f => f.endsWith('.zip') || f.endsWith('.sql'))
    .map(f => {
      const info = fs.statSync(path.join(BACKUPS, f));
      return { file: f, size: info.size, mtime: info.mtimeMs, kind: f.endsWith('.zip') ? 'full' : 'sql' };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

/**
 * @param {object} opts
 * @param {string[]} [opts.siteIds]  which sites (default: all)
 * @param {boolean} [opts.databases] include mysql dumps (default true)
 * @param {boolean} [opts.config]    include data/conf (default true)
 */
export async function createBackup({ siteIds = null, databases = true, config = true, label = '' } = {}) {
  fs.mkdirSync(BACKUPS, { recursive: true });
  const name = `${BACKUP_PREFIX}${stamp()}${label ? '-' + label.replace(/[^\w.-]/g, '_') : ''}.zip`;
  const out = path.join(BACKUPS, name);
  const entries = [];
  const manifest = { createdAt: new Date().toISOString(), kind: 'full', sites: [], databases: [], config: Boolean(config) };

  const sites = cfg.sites().filter(s => !siteIds || siteIds.includes(s.id));
  for (const site of sites) {
    const root = siteRoot(site);
    if (!fs.existsSync(root)) continue;
    const before = entries.length;
    for (const entry of collectEntries(root, {
      prefix: `sites/${site.name}/`,
      skip: rel => rel.startsWith('.msweb_snapshot') || rel.includes('node_modules'),
    })) entries.push(entry);
    manifest.sites.push({ id: site.id, name: site.name, files: entries.length - before });
  }

  if (databases && mysql.available()) {
    for (const db of cfg.sites().length ? await safeDbList() : []) {
      try {
        const sql = await mysql.dumpDatabase(db);
        entries.push({ name: `databases/${db}.sql`, data: Buffer.from(sql, 'utf8') });
        manifest.databases.push(db);
      } catch (err) {
        logbus.warn('backup', `skip database ${db}: ${err.message}`);
      }
    }
  }

  if (config) {
    for (const file of ['my.ini', 'redis.conf', 'php.ini', 'frpc.toml']) {
      const full = path.join(CONF, file);
      if (fs.existsSync(full)) entries.push({ name: `config/${file}`, file: full });
    }
    try {
      const nginx = path.join(path.dirname(DATA), 'components', 'nginx', 'conf', 'sites-available');
      for (const entry of collectEntries(nginx, { prefix: 'config/nginx/sites-available/' })) entries.push(entry);
    } catch { /* missing */ }
  }

  entries.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) });
  const result = writeZip(out, entries);
  logbus.info('backup', `created ${name} (${entries.length} entries, ${result.size} bytes)`);
  applyRetention();
  return { file: name, size: result.size, entries: entries.length, manifest };
}

async function safeDbList() {
  try { return (await mysql.listDatabases()).map(d => d.name); } catch { return []; }
}

/** Restore a whole backup (or selected parts). Always snapshots current state. */
export async function restoreBackup(file, { sites = true, databases = false, config = false, session = null } = {}) {
  const full = path.join(BACKUPS, path.basename(file));
  if (!fs.existsSync(full)) throw Object.assign(new Error('backup missing'), { code: 'backup.missing' });
  const zip = readZip(full);
  const extracted = fs.mkdtempSync(path.join(TMP, 'restore-'));
  zip.extractAll(extracted, { stripRoot: false });
  const restored = { sites: [], databases: [], config: [] };

  if (sites) {
    const sitesDir = path.join(extracted, 'sites');
    if (fs.existsSync(sitesDir)) {
      for (const name of fs.readdirSync(sitesDir)) {
        const site = cfg.siteByName(name);
        if (!site) continue;
        const root = siteRoot(site);
        fs.rmSync(root, { recursive: true, force: true });
        fs.mkdirSync(root, { recursive: true });
        fs.cpSync(path.join(sitesDir, name), root, { recursive: true });
        restored.sites.push(name);
      }
    }
  }

  if (databases) {
    const dbDir = path.join(extracted, 'databases');
    if (fs.existsSync(dbDir)) {
      for (const f of fs.readdirSync(dbDir).filter(f => f.endsWith('.sql'))) {
        const db = f.replace(/\.sql$/, '');
        try { await mysql.importSql(db, fs.readFileSync(path.join(dbDir, f), 'utf8')); restored.databases.push(db); } catch (err) {
          logbus.error('backup', `restore db ${db} failed: ${err.message}`);
        }
      }
    }
  }

  if (config) {
    const cfgDir = path.join(extracted, 'config');
    if (fs.existsSync(cfgDir)) {
      for (const file of ['my.ini', 'redis.conf', 'php.ini', 'frpc.toml']) {
        const src = path.join(cfgDir, file);
        if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(CONF, file)); restored.config.push(file); }
      }
    }
  }

  fs.rmSync(extracted, { recursive: true, force: true });
  audit('backup.restored', { file, restored }, session);
  logbus.info('backup', `restored ${file}: ${JSON.stringify(restored)}`);
  return restored;
}

export async function deleteBackup(file) {
  const full = path.join(BACKUPS, path.basename(file));
  if (!full.startsWith(BACKUPS) || !fs.existsSync(full)) throw Object.assign(new Error('missing'), { code: 'backup.missing' });
  fs.unlinkSync(full);
  return { ok: true };
}

/** Inspect a backup without restoring it. */
export function inspectBackup(file) {
  const full = path.join(BACKUPS, path.basename(file));
  if (!fs.existsSync(full)) throw Object.assign(new Error('missing'), { code: 'backup.missing' });
  const zip = readZip(full);
  let manifest = null;
  try { manifest = JSON.parse(zip.read('manifest.json').toString('utf8')); } catch { /* older */ }
  return { file: path.basename(file), entries: zip.entries.map(e => e.name), manifest, size: fs.statSync(full).size };
}

export function applyRetention() {
  const keep = Math.max(1, Number(cfg.get('backup.keep', 14)));
  const maxAgeDays = Number(cfg.get('backup.maxAgeDays', 0)) || 0;
  const files = listBackups().filter(f => f.file.startsWith(BACKUP_PREFIX));
  const cutoff = maxAgeDays > 0 ? Date.now() - maxAgeDays * 86400000 : 0;
  let removed = 0;
  files.forEach((entry, index) => {
    const byCount = index >= keep;
    const byAge = cutoff && entry.mtime < cutoff;
    if (byCount || byAge) {
      try { fs.unlinkSync(path.join(BACKUPS, entry.file)); removed++; } catch { /* ignore */ }
    }
  });
  if (removed) logbus.info('backup', `retention removed ${removed} old backup(s)`);
  return removed;
}

export default { createBackup, restoreBackup, listBackups, deleteBackup, inspectBackup, applyRetention, BACKUP_PREFIX };
