/**
 * Component integrity checking.
 *
 * On the first successful start we record the SHA-256 of every bundled
 * executable in data/integrity.json. Later starts compare against that record:
 * a modified binary is a hard failure (someone swapped nginx.exe), a missing
 * binary is only a warning (the user may deliberately keep a slim install).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { COMPONENT_PATHS, INTEGRITY_FILE } from './paths.mjs';

/**
 * Binaries only. Config files (nginx.conf, php.ini) are rewritten by the panel
 * at every start, so hashing them turned every normal boot into "assets were
 * tampered with" — the check must cover what we ship, not what we generate.
 */
const TARGETS = {
  nginx: ['nginx.exe'],
  mysql: ['bin/mysqld.exe', 'bin/mysql.exe', 'bin/mysqldump.exe'],
  redis: ['redis-server.exe', 'redis-cli.exe'],
  php: ['php-cgi.exe'],
  frp: ['frpc.exe'],
  cloudflared: ['cloudflared.exe'],
};

const KNOWN = new Set(Object.entries(TARGETS).flatMap(([c, files]) => files.map(f => `${c}/${f}`)));

export function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', c => hash.update(c));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function collect() {
  const files = {};
  for (const [component, relatives] of Object.entries(TARGETS)) {
    const dir = COMPONENT_PATHS[component];
    for (const rel of relatives) {
      const full = path.join(dir, rel);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        files[`${component}/${rel}`] = { size: stat.size, sha256: await hashFile(full) };
      } catch { /* not installed */ }
    }
  }
  return files;
}

export async function buildManifest() {
  const files = await collect();
  const manifest = { version: 1, generatedAt: new Date().toISOString(), files };
  fs.mkdirSync(path.dirname(INTEGRITY_FILE), { recursive: true });
  fs.writeFileSync(INTEGRITY_FILE, JSON.stringify(manifest, null, 2));
  return manifest;
}

/**
 * @returns {{ok:boolean, tampered:string[], missing:string[], checked:number, created:boolean}}
 */
export async function verify() {
  if (process.env.MSWEB_SKIP_INTEGRITY === '1') {
    return { ok: true, tampered: [], missing: [], checked: 0, created: false, skipped: true };
  }
  // The Linux edition borrows its binaries from the distro (apt), so their
  // hashes change whenever the package manager upgrades them. Hashing them
  // would turn every `apt upgrade` into "components were tampered with".
  // Windows ships its own copies, so the check stays meaningful there.
  if (process.platform !== 'win32') {
    return { ok: true, tampered: [], missing: [], checked: 0, created: false, skipped: true, reason: 'system-managed binaries' };
  }
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(INTEGRITY_FILE, 'utf8')); } catch { manifest = null; }

  if (!manifest || !manifest.files) {
    const created = await buildManifest();
    return { ok: true, tampered: [], missing: [], checked: Object.keys(created.files).length, created: true };
  }

  const tampered = [];
  const missing = [];
  const entries = Object.entries(manifest.files).filter(([rel]) => KNOWN.has(rel));
  for (const [rel, meta] of entries) {
    const [component, ...rest] = rel.split('/');
    const full = path.join(COMPONENT_PATHS[component] || '', rest.join('/'));
    let stat = null;
    try { stat = fs.statSync(full); } catch { stat = null; }
    if (!stat || !stat.isFile()) { missing.push(rel); continue; }
    if (stat.size !== meta.size) { tampered.push(rel); continue; }
    const digest = await hashFile(full);
    if (digest !== meta.sha256) tampered.push(rel);
  }
  return { ok: tampered.length === 0, tampered, missing, checked: entries.length, created: false };
}

/** Summary for the About / Settings page. */
export function describe() {
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(INTEGRITY_FILE, 'utf8')); } catch { manifest = null; }
  return {
    manifest: Boolean(manifest),
    generatedAt: manifest?.generatedAt || null,
    files: manifest ? Object.keys(manifest.files).length : 0,
  };
}
