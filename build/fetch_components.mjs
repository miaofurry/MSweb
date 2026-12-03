#!/usr/bin/env node
/**
 * Download the portable Windows components into components/.
 *
 *   node build/fetch_components.mjs                # everything that is missing
 *   node build/fetch_components.mjs --only=nginx,redis
 *   node build/fetch_components.mjs --force        # re-download even if present
 *   node build/fetch_components.mjs --list         # show sources only
 *
 * Nothing here is required to *run* the panel — missing components simply show
 * up as "not installed". This script only saves you the manual download.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { readZip } from '../app/zip.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const COMPONENTS = path.join(ROOT, 'components');
const CACHE = path.join(HERE, '.cache');

const C = process.stdout.isTTY
  ? { r: '\x1b[0m', b: '\x1b[1m', g: '\x1b[38;5;114m', y: '\x1b[38;5;221m', d: '\x1b[2m', o: '\x1b[38;5;209m' }
  : { r: '', b: '', g: '', y: '', d: '', o: '' };

const say = (...a) => console.log(...a);

/**
 * Every entry is one portable component. `check` decides whether it is already
 * installed; `keep` filters which paths we copy out of the archive.
 */
const SOURCES = [
  {
    id: 'nginx',
    label: 'Nginx',
    version: process.env.MSWEB_NGINX_VERSION || '1.27.3',
    url: `https://nginx.org/download/nginx-${process.env.MSWEB_NGINX_VERSION || '1.27.3'}.zip`,
    archive: 'zip',
    check: ['nginx.exe'],
    keep: /^(nginx\.exe|conf\/|html\/|docs\/|contrib\/)/i,
    note: 'nginx.org — official Windows build',
  },
  {
    id: 'mysql',
    label: 'MySQL',
    version: process.env.MSWEB_MYSQL_VERSION || '8.4.3',
    // MySQL's CDN URL changes per mirror; override with MSWEB_MYSQL_URL if needed.
    url: process.env.MSWEB_MYSQL_URL
      || `https://cdn.mysql.com/Downloads/MySQL-8.4/mysql-${process.env.MSWEB_MYSQL_VERSION || '8.4.3'}-winx64.zip`,
    archive: 'zip',
    check: ['bin/mysqld.exe', 'bin/mysql.exe'],
    keep: /^(bin\/|share\/)/i,
    huge: true,
    note: 'dev.mysql.com — Windows x64 ZIP archive (~250 MB)',
  },
  {
    id: 'redis',
    label: 'Redis',
    version: process.env.MSWEB_REDIS_VERSION || '5.0.14.1',
    url: `https://github.com/tporadowski/redis/releases/download/v5.0.14.1/Redis-x64-5.0.14.1.zip`,
    archive: 'zip',
    check: ['redis-server.exe'],
    keep: /^(redis-server\.exe|redis-cli\.exe|redis-benchmark\.exe|.*\.conf|LICENSE)/i,
    note: 'github.com/tporadowski/redis — maintained Windows port',
  },
  {
    id: 'php',
    label: 'PHP',
    version: process.env.MSWEB_PHP_VERSION || '8.3.14',
    url: `https://windows.php.net/downloads/releases/php-${process.env.MSWEB_PHP_VERSION || '8.3.14'}-nts-Win32-vs16-x64.zip`,
    archive: 'zip',
    check: ['php-cgi.exe'],
    keep: /.*/,
    note: 'windows.php.net — NTS x64 build',
  },
  {
    id: 'frp',
    label: 'frpc',
    version: process.env.MSWEB_FRP_VERSION || '0.61.0',
    url: `https://github.com/fatedier/frp/releases/download/v${process.env.MSWEB_FRP_VERSION || '0.61.0'}/frp_${process.env.MSWEB_FRP_VERSION || '0.61.0'}_windows_amd64.zip`,
    archive: 'zip',
    check: ['frpc.exe'],
    keep: /frpc\.exe$/i,
    rename: { 'frpc.exe': 'frpc.exe' },
    note: 'github.com/fatedier/frp',
  },
  {
    id: 'cloudflared',
    label: 'cloudflared',
    version: process.env.MSWEB_CLOUDFLARED_VERSION || '2025.1.0',
    url: `https://github.com/cloudflare/cloudflared/releases/download/${process.env.MSWEB_CLOUDFLARED_VERSION || '2025.1.0'}/cloudflared-windows-amd64.exe`,
    archive: 'exe',
    check: ['cloudflared.exe'],
    note: 'github.com/cloudflare/cloudflared',
  },
];

function parseArgs(argv) {
  const opts = { only: null, force: false, list: false };
  for (const arg of argv.slice(2)) {
    if (arg === '--force') opts.force = true;
    else if (arg === '--list') opts.list = true;
    else if (arg.startsWith('--only=')) opts.only = arg.slice(7).split(',').map(s => s.trim()).filter(Boolean);
  }
  return opts;
}

function installed(entry) {
  const dir = path.join(COMPONENTS, entry.id);
  return entry.check.every(rel => fs.existsSync(path.join(dir, rel)));
}

function human(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'msweb-fetch/1.0' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const total = Number(res.headers.get('content-length') || 0);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const out = fs.createWriteStream(dest);
  let seen = 0;
  let lastPrint = 0;
  const tick = chunk => {
    seen += chunk.length;
    const now = Date.now();
    if (now - lastPrint > 400) {
      lastPrint = now;
      const pct = total ? ` ${((seen / total) * 100).toFixed(0)}%` : '';
      process.stdout.write(`\r    ${human(seen)}${total ? ' / ' + human(total) : ''}${pct}   `);
    }
  };

  // Manual pump so we can report progress and still respect backpressure.
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      tick(value);
      if (!out.write(value)) await new Promise(r => out.once('drain', r));
    }
    await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    throw err;
  }
  process.stdout.write('\r' + ' '.repeat(48) + '\r');
  return seen;
}

/** Copy only the paths we care about, flattening the archive's top folder. */
function extract(targetDir, zipPath, entry) {
  const zip = readZip(zipPath);
  const roots = new Set(zip.entries.filter(e => !e.isDir).map(e => e.name.split('/')[0]));
  const stripRoot = roots.size === 1 && zip.entries.some(e => e.name.includes('/'));
  const prefix = stripRoot ? [...roots][0] + '/' : '';
  let count = 0;
  for (const item of zip.entries) {
    let rel = item.name;
    if (prefix && rel.startsWith(prefix)) rel = rel.slice(prefix.length);
    if (!rel) continue;
    const wanted = entry.keep ? entry.keep.test(rel) : true;
    if (!wanted) continue;
    const dest = path.join(targetDir, rel);
    if (item.isDir) { fs.mkdirSync(dest, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, zip.read(item.name));
    count++;
  }
  return count;
}

async function main() {
  const opts = parseArgs(process.argv);
  fs.mkdirSync(COMPONENTS, { recursive: true });

  say(`\n${C.o}MSweb${C.r} ${C.d}component fetcher${C.r}\n`);
  say(`  target: ${COMPONENTS}\n`);

  if (opts.list) {
    for (const entry of SOURCES) {
      say(`  ${C.b}${entry.id.padEnd(13)}${C.r} ${entry.version.padEnd(12)} ${installed(entry) ? C.g + 'installed' + C.r : C.y + 'missing' + C.r}`);
      say(`  ${C.d}${' '.repeat(13)} ${entry.note}${C.r}`);
      say(`  ${C.d}${' '.repeat(13)} ${entry.url}${C.r}`);
    }
    say('');
    return 0;
  }

  const only = opts.only ? new Set(opts.only) : null;
  const queue = SOURCES.filter(e => (!only || only.has(e.id)));
  if (!queue.length) { say(`  ${C.y}nothing matched --only${C.r}\n`); return 1; }

  let failed = 0;
  for (const entry of queue) {
    const target = path.join(COMPONENTS, entry.id);
    if (installed(entry) && !opts.force) {
      say(`  ${C.g}✔${C.r} ${entry.label.padEnd(12)} ${C.d}already installed${C.r}`);
      continue;
    }
    say(`  ${C.b}↓ ${entry.label}${C.r} ${C.d}${entry.version}${C.r}`);
    say(`    ${C.d}${entry.url}${C.r}`);
    try {
      const cached = path.join(CACHE, path.basename(new URL(entry.url).pathname) || `${entry.id}.bin`);
      if (!fs.existsSync(cached) || opts.force) {
        await download(entry.url, cached);
      } else {
        say(`    ${C.d}using cache ${path.basename(cached)}${C.r}`);
      }
      fs.mkdirSync(target, { recursive: true });
      if (entry.archive === 'exe') {
        fs.copyFileSync(cached, path.join(target, `${entry.id === 'cloudflared' ? 'cloudflared' : entry.id}.exe`));
        say(`    ${C.g}✔${C.r} cloudflared.exe`);
      } else {
        const n = extract(target, cached, entry);
        say(`    ${C.g}✔${C.r} ${n} files → components/${entry.id}/`);
      }
    } catch (err) {
      failed++;
      say(`    ${C.y}!${C.r} failed: ${err.message}`);
      say(`    ${C.d}Download it manually from ${entry.note} and unpack into components/${entry.id}/${C.r}`);
    }
  }

  say('');
  if (failed) {
    say(`  ${C.y}${failed} component(s) could not be fetched.${C.r} The panel still runs; they show as "not installed".`);
    say(`  ${C.d}Tip: set MSWEB_MYSQL_URL / MSWEB_NGINX_VERSION etc. to use a mirror.${C.r}\n`);
    return 1;
  }
  say(`  ${C.g}All requested components are in place.${C.r}`);
  say(`  ${C.d}Delete data/integrity.json so the checksum baseline is rebuilt.${C.r}\n`);
  return 0;
}

main().then(code => process.exit(code)).catch(err => {
  console.error(`\n  ${C.y}fetch failed:${C.r} ${err.message}\n`);
  process.exit(1);
});
