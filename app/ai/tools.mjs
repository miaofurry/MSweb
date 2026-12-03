/**
 * The only way the AI can touch the machine.
 *
 * Every tool is jailed to the current site, snapshotted before mutation, and
 * audited afterwards. Tools that mutate return a human-readable summary plus a
 * diff so the UI can show exactly what will change.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SNAPSHOTS } from '../paths.mjs';
import { cfg } from '../store.mjs';
import { audit } from '../audit.mjs';
import { logbus } from '../logbus.mjs';
import { siteRoot } from '../services/nginx_svc.mjs';
import { inspect as inspectSql } from './sqlguard.mjs';
import * as mysql from '../services/mysql_svc.mjs';
import { writeSiteConf, testConfig, reload as reloadNginx, generateCert } from '../services/nginx_svc.mjs';
import { procs } from '../procman.mjs';

const MAX_READ = 200 * 1024;
const MUTATING = new Set(['write_file', 'delete_file', 'nginx_directives', 'renew_certificate']);

const relOf = (site, abs) => path.relative(siteRoot(site), abs).split(path.sep).join('/');

function resolveIn(site, rel) {
  const root = siteRoot(site);
  const target = path.resolve(root, String(rel || '').replace(/^[/\\]+/, ''));
  const relative = path.relative(root, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw Object.assign(new Error('path escapes the site root'), { code: 'fs.escape' });
  }
  return target;
}

/* --------------------------------------------------------------- snapshots */

export function turnDir(site, turnId) {
  return path.join(SNAPSHOTS, site.id, turnId);
}

export function snapshotFiles(site, turnId, relPaths) {
  const dir = turnDir(site, turnId);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  const manifestPath = path.join(dir, 'manifest.json');
  let manifest = { turnId, siteId: site.id, createdAt: Date.now(), files: [] };
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { /* new turn */ }
  for (const rel of relPaths) {
    const abs = resolveIn(site, rel);
    if (!fs.existsSync(abs)) continue;
    const target = path.join(dir, 'files', rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(abs, target);
    if (!manifest.files.includes(rel)) manifest.files.push(rel);
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return manifest;
}

export function pruneSnapshots(siteId) {
  const keep = Math.max(1, Number(cfg.get('ai.snapshotKeep', 20)));
  const dir = path.join(SNAPSHOTS, siteId);
  let turns = [];
  try {
    turns = fs.readdirSync(dir).filter(name => {
      try { return fs.statSync(path.join(dir, name)).isDirectory(); } catch { return false; }
    });
  } catch { return; }
  turns.sort();
  while (turns.length > keep) {
    const oldest = turns.shift();
    try { fs.rmSync(path.join(dir, oldest), { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** One-click rollback of a whole turn. */
export function rollbackTurn(site, turnId) {
  const dir = turnDir(site, turnId);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw Object.assign(new Error('snapshot not found'), { code: 'fs.not_found' });
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const restored = [];
  for (const rel of manifest.files) {
    const source = path.join(dir, 'files', rel);
    if (!fs.existsSync(source)) continue;
    const dest = resolveIn(site, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(source, dest);
    restored.push(rel);
  }
  logbus.info('ai', `rolled back ${restored.length} file(s) in ${site.name} (turn ${turnId})`);
  return { restored, turnId };
}

/* ------------------------------------------------------------------- diff */

export function unifiedDiff(oldText, newText, file) {
  const a = String(oldText ?? '').split('\n');
  const b = String(newText ?? '').split('\n');
  const lines = [`--- ${file}`, `+++ ${file}`];
  const max = Math.max(a.length, b.length);
  let context = 0;
  for (let i = 0; i < max; i++) {
    const left = a[i];
    const right = b[i];
    if (left === right) {
      if (context < 2) lines.push(`  ${left ?? ''}`);
      context++;
      continue;
    }
    context = 0;
    if (left !== undefined) lines.push(`- ${left}`);
    if (right !== undefined) lines.push(`+ ${right}`);
  }
  return lines.slice(0, 400).join('\n');
}

/* ------------------------------------------------------------------ tools */

export function needsConfirmation(name, args = {}) {
  if (MUTATING.has(name)) return true;
  if (name === 'execute_sql') {
    const check = inspectSql(args.sql || '', { allowMultiple: true });
    if (!check.ok) return true;
    return check.dangerous;
  }
  return false;
}

export async function executeTool(name, args, ctx) {
  const { site } = ctx;
  switch (name) {
    case 'list_files': {
      const abs = resolveIn(site, args.path || '');
      const entries = fs.readdirSync(abs, { withFileTypes: true });
      const items = entries
        .filter(e => !e.name.startsWith('.') || e.name === '.htaccess')
        .map(e => {
          const full = path.join(abs, e.name);
          const info = fs.statSync(full);
          return { name: e.name, type: e.isDirectory() ? 'dir' : 'file', size: e.isDirectory() ? null : info.size };
        })
        .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
      return { summary: `${items.length} entries in ${args.path || '/'}`, content: JSON.stringify(items, null, 2) };
    }

    case 'read_file': {
      const abs = resolveIn(site, args.path);
      const info = fs.statSync(abs);
      if (info.size > MAX_READ) return { summary: 'file too large', content: `ERROR: ${args.path} is ${info.size} bytes (limit ${MAX_READ})` };
      const text = fs.readFileSync(abs, 'utf8');
      return { summary: `read ${args.path} (${info.size} bytes)`, content: text };
    }

    case 'write_file': {
      const abs = resolveIn(site, args.path);
      const existed = fs.existsSync(abs);
      const old = existed ? fs.readFileSync(abs, 'utf8') : '';
      snapshotFiles(site, ctx.turnId, [relOf(site, abs)]);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(args.content ?? ''), 'utf8');
      const diff = unifiedDiff(old, String(args.content ?? ''), relOf(site, abs));
      logbus.info('ai', `${existed ? 'overwrote' : 'created'} ${relOf(site, abs)} in ${site.name}`);
      return {
        summary: `${existed ? 'overwrote' : 'created'} ${relOf(site, abs)} (${Buffer.byteLength(String(args.content ?? ''))} bytes)`,
        content: `OK: ${existed ? 'overwrote' : 'created'} ${relOf(site, abs)}`,
        diff,
        files: [relOf(site, abs)],
      };
    }

    case 'delete_file': {
      const abs = resolveIn(site, args.path);
      if (!fs.existsSync(abs)) return { summary: 'missing', content: `ERROR: ${args.path} does not exist` };
      snapshotFiles(site, ctx.turnId, [relOf(site, abs)]);
      fs.rmSync(abs, { recursive: true, force: true });
      return { summary: `deleted ${args.path}`, content: `OK: deleted ${args.path} (snapshot kept for rollback)`, files: [args.path] };
    }

    case 'search_files': {
      const query = String(args.query || '').toLowerCase();
      if (query.length < 2) return { summary: 'query too short', content: 'ERROR: query must be at least 2 characters' };
      const root = siteRoot(site);
      const results = [];
      const walk = dir => {
        if (results.length >= 60) return;
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
          if (results.length >= 60) return;
          if (entry.name === 'node_modules' || entry.name.startsWith('.git')) continue;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) { walk(full); continue; }
          const rel = relOf(site, full);
          if (entry.name.toLowerCase().includes(query)) { results.push({ path: rel, match: 'name' }); continue; }
          if (args.content) {
            try {
              const info = fs.statSync(full);
              if (info.size > 512 * 1024) continue;
              const text = fs.readFileSync(full, 'utf8');
              const idx = text.toLowerCase().indexOf(query);
              if (idx >= 0) {
                results.push({ path: rel, match: 'content', line: text.slice(0, idx).split('\n').length, snippet: text.slice(Math.max(0, idx - 60), idx + 90).replace(/\s+/g, ' ') });
              }
            } catch { /* binary */ }
          }
        }
      };
      walk(root);
      return { summary: `${results.length} matches`, content: JSON.stringify(results, null, 2) };
    }

    case 'execute_sql': {
      const sql = String(args.sql || '');
      const check = inspectSql(sql, { allowMultiple: true });
      if (!check.ok) return { summary: 'blocked', content: `ERROR: ${check.reason}` };
      if (!mysql.available()) return { summary: 'mysql unavailable', content: 'ERROR: MySQL is not installed' };
      const isSelect = check.statements.every(s => /^\s*(select|show|describe|desc|explain|with)\b/i.test(s));
      const result = isSelect
        ? await mysql.query(sql, { database: args.database })
        : { ...(await mysql.execute(sql, { database: args.database })), columns: [], rows: [] };
      return {
        summary: isSelect ? `${result.rows.length} row(s)` : 'statement executed',
        content: JSON.stringify(isSelect ? { columns: result.columns, rows: result.rows.slice(0, 200) } : { output: result.output, warnings: result.warnings }, null, 2),
      };
    }

    case 'tail_logs': {
      const channel = String(args.channel || 'nginx');
      const { logbus: bus } = await import('../logbus.mjs');
      const lines = bus.history({ channels: [channel], limit: Math.min(300, Number(args.lines || 80)) });
      return { summary: `${lines.length} log lines (${channel})`, content: lines.map(l => `${new Date(l.ts).toISOString()} ${l.level} ${l.text}`).join('\n') || '(empty)' };
    }

    case 'http_probe': {
      const target = String(args.path || '/');
      const url = `${site.https ? 'https' : 'http'}://127.0.0.1:${site.https ? site.sslPort : site.port}${target.startsWith('/') ? target : '/' + target}`;
      try {
        const res = await fetch(url, { redirect: 'manual', headers: { Host: site.domains?.[0] || 'localhost' } });
        const body = (await res.text()).slice(0, 4000);
        return { summary: `HTTP ${res.status}`, content: `status: ${res.status}\nheaders:\n${[...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${body}` };
      } catch (err) {
        return { summary: 'probe failed', content: `ERROR: ${err.message}` };
      }
    }

    case 'nginx_directives': {
      const directives = String(args.directives || '');
      const previous = site.extra || '';
      site.extra = directives;
      cfg.save();
      writeSiteConf(site);
      const test = await testConfig();
      if (!test.ok) {
        site.extra = previous;
        cfg.save();
        writeSiteConf(site);
        return { summary: 'rejected', content: `ERROR: nginx rejected the directives:\n${test.output}` };
      }
      if (procs.status('nginx').running) { try { await reloadNginx(); } catch { /* logged */ } }
      return { summary: 'nginx directives applied', content: 'OK: directives applied and nginx validated them', diff: unifiedDiff(previous, directives, 'nginx.extra') };
    }

    case 'renew_certificate': {
      const result = generateCert(site, { useCa: true });
      site.https = true;
      cfg.save();
      writeSiteConf(site);
      const test = await testConfig();
      if (!test.ok) return { summary: 'cert issued but config failed', content: `ERROR: ${test.output}` };
      if (procs.status('nginx').running) { try { await reloadNginx(); } catch { /* ignore */ } }
      return { summary: `certificate issued for ${result.hosts.join(', ')}`, content: `OK: certificate valid until ${result.notAfter}` };
    }

    default:
      return { summary: 'unknown tool', content: `ERROR: unknown tool ${name}` };
  }
}

export function auditTool(name, args, result, ctx, confirmed) {
  audit(`ai.${name}`, {
    site: ctx.site.name,
    args: sanitizeArgs(args),
    summary: result?.summary || '',
    confirmed: Boolean(confirmed),
    turnId: ctx.turnId,
  }, ctx.session);
}

function sanitizeArgs(args) {
  const clone = { ...args };
  if (clone.content) clone.content = `[${Buffer.byteLength(String(clone.content))} bytes]`;
  return clone;
}

export { resolveIn };
