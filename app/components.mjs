/**
 * Component downloader — the heart of MSweb.
 *
 * Lite ships with *no* binaries (see components/README.md). The panel boots
 * fine without them and this module installs them on demand straight from the
 * vendors' official URLs: stream to data/tmp/downloads, unpack, verify the
 * expected executables really landed, then write a small manifest.
 *
 * Nothing here needs npm, 7-Zip or admin rights; plain https + the in-house
 * zip reader in app/zip.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { COMPONENTS, COMPONENT_PATHS, TMP } from './paths.mjs';
import { readZip } from './zip.mjs';
import { logbus } from './logbus.mjs';
import { VERSION } from './version.mjs';

const CACHE_DIR = path.join(TMP, 'downloads');
const MANIFEST = '.msweb-component.json';

/**
 * Catalogue. Every archive is served by the user's own mirror (a NAS behind a
 * Cloudflare Tunnel); the LAN URL is the fallback so installs keep working even
 * when the public hostname / DNS is unavailable.
 *
 *   MSWEB_MIRROR      override the public base (default https://dawn.jmjmc.icu)
 *   MSWEB_MIRROR_LAN  override the LAN base    (default http://192.168.1.59:13141)
 *
 * `sha256` (optional) is the hash of the archive itself; a mismatch aborts that
 * URL and tries the next one. `keep` filters what we unpack, `check` proves it.
 *
 * URL order is LAN-first: on the same network the NAS answers at disk speed,
 * while the public hostname goes out through the tunnel and is far slower.
 * Machines outside the LAN fail the private address instantly and fall through.
 */
const MIRROR = (process.env.MSWEB_MIRROR || 'https://dawn.jmjmc.icu').replace(/\/$/, '');
const MIRROR_LAN = (process.env.MSWEB_MIRROR_LAN || 'http://192.168.1.59:13141').replace(/\/$/, '');
const mirrorUrls = file => [`${MIRROR_LAN}/${file}`, `${MIRROR}/${file}`];

const IS_WIN = process.platform === 'win32';

export const CATALOG_WINDOWS = [
  {
    id: 'nginx',
    label: 'Nginx',
    version: '1.28.0',
    file: 'nginx-1.28.0.zip',
    urls: mirrorUrls('nginx-1.28.0.zip'),
    archive: 'zip',
    keep: /^(nginx\.exe|conf\/|html\/|docs\/|contrib\/|LICENSE)/i,
    check: ['nginx.exe', 'conf/nginx.conf'],
    sha256: 'db8c7a529f84c819702bd1c50926b27d961a48b4f72fc7c46b30314fc2bbfd7c',
    approxBytes: 2110315,
    recommended: true,
    note: 'nginx.org 官方 Windows 版（本机镜像）',
    noteEn: 'official Windows build from nginx.org (self-hosted mirror)',
  },
  {
    id: 'mysql',
    label: 'MySQL',
    version: '8.0.28',
    file: 'mysql-8.0.28-winx64.zip',
    urls: mirrorUrls('mysql-8.0.28-winx64.zip'),
    archive: 'zip',
    keep: /^(bin\/|share\/)/i,
    check: ['bin/mysqld.exe', 'bin/mysql.exe'],
    sha256: 'cb207afb33e2bbfe9535ba78fa9a1a3cccd11156f73864a5db0be8dcc2dbb1bc',
    parts: ['mysql-8.0.28-winx64.zip.001', 'mysql-8.0.28-winx64.zip.002', 'mysql-8.0.28-winx64.zip.003'],
    approxBytes: 222021254,
    huge: true,
    note: 'MySQL 8.0 x64 ZIP（约 212 MB，含 bin/ 与 share/，本机镜像）',
    noteEn: 'MySQL 8.0 x64 ZIP (~212 MB, bin/ + share/, self-hosted mirror)',
  },
  {
    id: 'redis',
    label: 'Redis',
    version: '5.0.14.1',
    file: 'Redis-x64-5.0.14.1.zip',
    urls: mirrorUrls('Redis-x64-5.0.14.1.zip'),
    archive: 'zip',
    keep: /^(redis-server\.exe|redis-cli\.exe|redis-benchmark\.exe|.*\.conf|LICENSE)/i,
    check: ['redis-server.exe', 'redis-cli.exe'],
    sha256: '018ea18a35876383cbb5f4cd0258adfc87747cf9d619bce1cf73a2e36f720ccf',
    approxBytes: 12617669,
    recommended: true,
    note: 'tporadowski/redis Windows 版（本机镜像）',
    noteEn: 'Windows port by tporadowski (self-hosted mirror)',
  },
  {
    id: 'php',
    label: 'PHP',
    version: '8.3.14',
    file: 'php-8.3.14-nts-Win32-vs16-x64.zip',
    urls: mirrorUrls('php-8.3.14-nts-Win32-vs16-x64.zip'),
    archive: 'zip',
    keep: null,
    check: ['php-cgi.exe'],
    sha256: '4377fb0c376e910af543efdd4c03cb2aefb14e7d1ae151d519ea6b377a946c6a',
    approxBytes: 32174640,
    recommended: true,
    note: 'PHP 8.3 NTS x64（本机镜像）',
    noteEn: 'PHP 8.3 NTS x64 (self-hosted mirror)',
  },
  {
    id: 'frp',
    label: 'frpc',
    version: '0.61.0',
    file: 'frp_0.61.0_windows_amd64.zip',
    urls: mirrorUrls('frp_0.61.0_windows_amd64.zip'),
    archive: 'zip',
    keep: /frpc\.exe$/i,
    check: ['frpc.exe'],
    sha256: 'ab7ae0633df538b35d0490212eabfd6d3a0051e9e446ae0053c9f63921a8c46e',
    approxBytes: 12893922,
    recommended: true,
    note: 'fatedier/frp 的 frpc 客户端（本机镜像）',
    noteEn: 'frpc client from fatedier/frp (self-hosted mirror)',
  },
  {
    id: 'cloudflared',
    label: 'cloudflared',
    version: '2026.11.2',
    file: 'cloudflared-windows-amd64.exe',
    urls: mirrorUrls('cloudflared-windows-amd64.exe'),
    archive: 'exe',
    check: ['cloudflared.exe'],
    sha256: '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113',
    approxBytes: 55470800,
    recommended: true,
    note: 'Cloudflare Tunnel 官方客户端（本机镜像）',
    noteEn: 'official Cloudflare Tunnel client (self-hosted mirror)',
  },
];

/**
 * Linux edition (hosted in the miaofurry/msweb-linux repo): its install.sh puts
 * the distro's binaries into components/<id>/ as symlinks (or unpacks them from
 * the .deb), so the panel keeps owning the config and the lifecycle while the
 * download page turns into a status board. Uninstalling would mean deleting
 * symlinks the installer made, which is not something a web panel should do
 * behind the user's back.
 */
export const CATALOG_LINUX = [
  {
    id: 'nginx',
    label: 'Nginx',
    version: 'system',
    file: '',
    urls: [],
    archive: 'system',
    keep: null,
    check: ['nginx'],
    approxBytes: 0,
    recommended: true,
    systemManaged: true,
    apt: 'nginx',
    note: '系统包提供的 nginx（一键脚本已装好），站点配置由面板生成',
    noteEn: 'distro nginx, provisioned by the installer; site configs come from the panel',
  },
  {
    id: 'mysql',
    label: 'MySQL / MariaDB',
    version: 'system',
    file: '',
    urls: [],
    archive: 'system',
    keep: null,
    check: ['mysqld'],
    approxBytes: 0,
    recommended: true,
    systemManaged: true,
    apt: 'mariadb-server-core',
    note: '系统包提供的 mysqld / mariadbd，数据目录独立在 data/mysql',
    noteEn: 'distro mysqld/mariadbd with an isolated data directory',
  },
  {
    id: 'redis',
    label: 'Redis',
    version: 'system',
    file: '',
    urls: [],
    archive: 'system',
    keep: null,
    check: ['redis-server'],
    approxBytes: 0,
    recommended: true,
    systemManaged: true,
    apt: 'redis-server',
    note: '系统包提供的 redis-server',
    noteEn: 'distro redis-server',
  },
  {
    id: 'php',
    label: 'PHP',
    version: 'system',
    file: '',
    urls: [],
    archive: 'system',
    keep: null,
    check: ['php-cgi'],
    approxBytes: 0,
    recommended: true,
    systemManaged: true,
    apt: 'php-cgi',
    note: '系统包提供的 php-cgi（已带 mysqli / pdo_mysql / gd / mbstring 扩展）',
    noteEn: 'distro php-cgi with mysqli / pdo_mysql / gd / mbstring',
  },
  {
    id: 'frp',
    label: 'frpc',
    version: 'system',
    file: '',
    urls: [],
    archive: 'system',
    keep: null,
    check: ['frpc'],
    approxBytes: 0,
    recommended: false,
    systemManaged: true,
    apt: 'frp',
    note: '一键脚本从镜像下载的 frpc',
    noteEn: 'frpc fetched from the mirror by the installer',
  },
  {
    id: 'cloudflared',
    label: 'cloudflared',
    version: 'system',
    file: '',
    urls: [],
    archive: 'system',
    keep: null,
    check: ['cloudflared'],
    approxBytes: 0,
    recommended: false,
    systemManaged: true,
    apt: 'cloudflared',
    note: '系统里的 cloudflared（隧道客户端）',
    noteEn: 'system cloudflared (tunnel client)',
  },
];

export const CATALOG = IS_WIN ? CATALOG_WINDOWS : CATALOG_LINUX;

export const byId = id => CATALOG.find(c => c.id === id) || null;
const dirOf = entry => COMPONENT_PATHS[entry.id] || path.join(COMPONENTS, entry.id);

export function human(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = Number(bytes) || 0;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function readManifest(entry) {
  try { return JSON.parse(fs.readFileSync(path.join(dirOf(entry), MANIFEST), 'utf8')); } catch { return null; }
}

export function installed(entry) {
  const dir = dirOf(entry);
  return entry.check.every(rel => fs.existsSync(path.join(dir, rel)));
}

/** Public description for the API/UI. */
export function describe(entry) {
  const dir = dirOf(entry);
  const meta = readManifest(entry);
  const isInstalled = installed(entry);
  let bytes = 0;
  if (isInstalled) {
    try {
      const walk = d => {
        for (const item of fs.readdirSync(d, { withFileTypes: true })) {
          const full = path.join(d, item.name);
          if (item.isDirectory()) walk(full);
          else { try { bytes += fs.statSync(full).size; } catch { /* ignore */ } }
        }
      };
      walk(dir);
    } catch { /* ignore */ }
  }
  return {
    id: entry.id,
    label: entry.label,
    version: entry.version,
    installed: isInstalled,
    installedVersion: meta?.version || (entry.systemManaged ? 'system' : null),
    installedAt: meta?.installedAt || null,
    source: meta?.source || (entry.systemManaged ? '系统软件包' : null),
    dir,
    expected: entry.check,
    size: entry.approxBytes,
    sizeText: human(entry.approxBytes),
    sizeOnDisk: bytes,
    huge: Boolean(entry.huge),
    recommended: Boolean(entry.recommended),
    systemManaged: Boolean(entry.systemManaged),
    note: entry.note,
    noteEn: entry.noteEn,
    urls: entry.urls,
  };
}

export function list() {
  return CATALOG.map(describe);
}

/* --------------------------------------------------------------- downloads */

const jobs = new Map();          // id -> job
let chain = Promise.resolve();   // serialise installs (one download at a time)
let seq = 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Recursive copy, used when rename() cannot cross volumes. */
function copyTree(from, to) {
  const stat = fs.statSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name));
  } else {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}

function newJob(entry) {
  const job = {
    id: `dl${++seq}-${Date.now().toString(36)}`,
    component: entry.id,
    label: entry.label,
    version: entry.version,
    status: 'queued',
    phase: '排队中',
    received: 0,
    total: entry.approxBytes || 0,
    percent: 0,
    speed: 0,
    message: '',
    url: '',
    startedAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(job.id, job);
  return job;
}

function pruneJobs() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.finishedAt && job.finishedAt < cutoff) jobs.delete(id);
  }
}

export function jobOf(id) { return jobs.get(id) || null; }
export function activeJobs() {
  pruneJobs();
  return [...jobs.values()].filter(j => !j.finishedAt);
}

async function freeBytes(dir) {
  try {
    const st = fs.statfsSync(dir);
    return Number(st.bavail) * Number(st.bsize);
  } catch { return 0; }
}

/** Stream a file through SHA-256 (used to verify vendor archives). */
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** Stream one URL to disk, reporting progress into `job`. */
async function download(url, dest, job, signal) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal,
    headers: { 'user-agent': `MSweb/${VERSION}` },
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const total = Number(res.headers.get('content-length') || 0);
  if (total) job.total = total;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const out = fs.createWriteStream(dest);
  const started = Date.now();
  let seen = 0;
  let lastTick = 0;
  try {
    for await (const chunk of res.body) {
      if (signal.aborted) throw new Error('cancelled');
      seen += chunk.length;
      if (!out.write(chunk)) await new Promise(r => out.once('drain', r));
      const now = Date.now();
      if (now - lastTick > 250) {
        lastTick = now;
        job.received = seen;
        job.percent = job.total ? Math.min(99, Math.round((seen / job.total) * 100)) : 0;
        job.speed = Math.round(seen / Math.max(0.5, (now - started) / 1000));
        job.phase = `下载中 ${human(seen)}${job.total ? ` / ${human(job.total)}` : ''} · ${human(job.speed)}/s`;
      }
    }
  } catch (err) {
    out.destroy();
    try { fs.unlinkSync(dest); } catch { /* ignore */ }
    throw err;
  }
  await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));
  if (total && seen !== total) throw new Error(`下载不完整（${human(seen)} / ${human(total)}）`);
  job.received = seen;
  job.total = total || seen;
  job.percent = 100;
  return seen;
}

/** Unpack a zip into `target`, stripping a single wrapping folder. */
async function extractZip(zipPath, target, entry, job) {
  const zip = readZip(zipPath);
  const roots = new Set(zip.entries.filter(e => !e.isDir).map(e => e.name.split('/')[0]));
  const stripRoot = roots.size === 1 && zip.entries.some(e => e.name.includes('/'));
  const prefix = stripRoot ? `${[...roots][0]}/` : '';
  const files = zip.entries.filter(e => !e.isDir);
  const totalFiles = files.length || 1;
  let done = 0;
  let written = 0;
  for (const item of zip.entries) {
    let rel = item.name.replace(/\\/g, '/');
    if (prefix && rel.startsWith(prefix)) rel = rel.slice(prefix.length);
    if (!rel) continue;
    const dest = path.join(target, rel);
    if (!path.resolve(dest).startsWith(path.resolve(target))) throw new Error(`非法路径：${item.name}`);
    if (item.isDir) { fs.mkdirSync(dest, { recursive: true }); continue; }
    const wanted = entry.keep ? entry.keep.test(rel) : true;
    done++;
    if (!wanted) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, zip.read(item.name));
    written++;
    if (done % 40 === 0) {
      job.phase = `解压中 ${Math.min(99, Math.round((done / totalFiles) * 100))}%`;
      job.percent = Math.min(99, Math.round((done / totalFiles) * 100));
      await sleep(0); // keep the event loop free so the UI can poll
    }
  }
  return written;
}

/** Download + unpack one catalogue entry. Returns a summary. */
async function installOne(entry, job, signal) {
  const target = dirOf(entry);
  const free = await freeBytes(COMPONENTS);
  const need = (entry.approxBytes || 0) * 3 + 50 * 1024 * 1024;
  if (free && free < need) {
    throw new Error(`磁盘空间不足：需要约 ${human(need)}，剩余 ${human(free)}`);
  }

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const filename = path.basename(new URL(entry.urls[0]).pathname) || `${entry.id}.bin`;
  const cached = path.join(CACHE_DIR, filename);

  const errors = [];
  let usedUrl = '';
  for (const url of entry.urls) {
    if (signal.aborted) break;
    job.url = url;
    job.phase = `连接 ${new URL(url).host}`;
    try {
      if (entry.archive === 'exe' && fs.existsSync(cached) && fs.statSync(cached).size > 1024 * 1024) {
        job.phase = '使用已下载的缓存';
        usedUrl = url;
        break;
      }
      await download(url, cached, job, signal);
      if (entry.sha256) {
        job.phase = '校验 SHA-256';
        const digest = await sha256File(cached);
        if (digest.toLowerCase() !== entry.sha256.toLowerCase()) {
          throw new Error(`SHA-256 mismatch (${digest.slice(0, 12)}… != ${entry.sha256.slice(0, 12)}…)`);
        }
      }
      usedUrl = url;
      errors.length = 0;
      break;
    } catch (err) {
      if (signal.aborted) throw err;
      errors.push(`${new URL(url).host}: ${err.message}`);
      logbus.warn('components', `${entry.id}: ${url} failed — ${err.message}`);
      try { fs.unlinkSync(cached); } catch { /* ignore */ }
    }
  }
  // Split archives: the public mirror sits behind a CDN that refuses very large
  // single responses, so big components are published as N chunks that we glue
  // back together. The LAN mirror still serves the whole file implicitly via
  // entry.urls, which the loop above already tried.
  if (!usedUrl && Array.isArray(entry.parts) && entry.parts.length) {
    const partFiles = [];
    let received = 0;
    try {
      for (const name of entry.parts) {
        if (signal.aborted) throw new Error('cancelled');
        const dest = `${cached}.${name.slice(name.lastIndexOf('.') + 1)}`;
        partFiles.push(dest);
        job.url = `${MIRROR}/${name}`;
        job.phase = `分片 ${partFiles.length}/${entry.parts.length}`;
        await download(job.url, dest, job, signal);
        received += fs.statSync(dest).size;
        job.phase = `下载中 ${human(received)}${entry.approxBytes ? ` / ${human(entry.approxBytes)}` : ''}（分片 ${partFiles.length}/${entry.parts.length}）`;
        job.percent = entry.approxBytes ? Math.min(99, Math.round((received / entry.approxBytes) * 100)) : 0;
      }
      job.phase = '合并分片';
      const out = fs.createWriteStream(cached);
      for (const f of partFiles) {
        for await (const chunk of fs.createReadStream(f)) {
          if (!out.write(chunk)) await new Promise(r => out.once('drain', r));
        }
      }
      await new Promise((res, rej) => out.end(e => (e ? rej(e) : res())));
      if (entry.sha256) {
        job.phase = '校验 SHA-256';
        const digest = await sha256File(cached);
        if (digest.toLowerCase() !== entry.sha256.toLowerCase()) {
          throw new Error(`SHA-256 mismatch (${digest.slice(0, 12)}… != ${entry.sha256.slice(0, 12)}…)`);
        }
      }
      usedUrl = `${MIRROR}/${entry.parts[0]} (+${entry.parts.length - 1} 分片)`;
      errors.length = 0;
    } catch (err) {
      if (signal.aborted) throw err;
      errors.push(`分片下载: ${err.message}`);
      logbus.warn('components', `${entry.id}: split download failed — ${err.message}`);
      try { fs.unlinkSync(cached); } catch { /* ignore */ }
    } finally {
      for (const f of partFiles) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
    }
  }

  if (!usedUrl) throw new Error(errors.join('；') || '所有下载地址都失败了');

  job.status = 'extracting';
  job.percent = 99;
  job.phase = '解压中';

  // Unpack into a staging dir, then swap — a failed unpack must not leave a
  // half-installed component that the UI would report as ready.
  const stage = path.join(TMP, `stage-${entry.id}-${Date.now().toString(36)}`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  let written = 0;
  try {
    if (entry.archive === 'exe') {
      const exeName = entry.id === 'cloudflared' ? 'cloudflared.exe' : `${entry.id}.exe`;
      fs.copyFileSync(cached, path.join(stage, exeName));
      written = 1;
    } else {
      written = await extractZip(cached, stage, entry, job);
    }
    const missing = entry.check.filter(rel => !fs.existsSync(path.join(stage, rel)));
    if (missing.length) {
      throw new Error(`压缩包布局不符合预期，缺少 ${missing.join(', ')}`);
    }
    // Swap in.
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      fs.renameSync(stage, target);
    } catch (err) {
      // rename fails across volumes (components on another drive) — copy instead.
      logbus.warn('components', `${entry.id}: rename failed (${err.message}), copying instead`);
      copyTree(stage, target);
      fs.rmSync(stage, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }

  const manifest = {
    id: entry.id,
    label: entry.label,
    version: entry.version,
    installedAt: new Date().toISOString(),
    source: usedUrl,
    files: written,
  };
  fs.writeFileSync(path.join(target, MANIFEST), JSON.stringify(manifest, null, 2), 'utf8');
  try { fs.unlinkSync(cached); } catch { /* cache miss is fine */ }
  return { files: written, source: usedUrl, dir: target };
}

/**
 * Linux: components belong to the distro, so "install" shells out to the
 * `msweb-deps` wrapper (root-owned, whitelisted, NOPASSWD via sudoers) and
 * streams its output into a normal job — the UI can't tell the difference.
 */
function installSystemManaged(entry) {
  const job = newJob(entry);
  job.status = 'downloading';
  job.phase = '准备软件包';
  const prefix = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const wrapper = '/usr/local/sbin/msweb-deps';

  const child = spawn('sudo', ['-n', wrapper, entry.id], {
    cwd: prefix,
    env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let tail = [];
  const onData = buf => {
    const text = buf.toString('utf8');
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
      if (!line) continue;
      tail.push(line);
      if (tail.length > 40) tail.shift();
      job.phase = line.slice(0, 120);
      job.percent = Math.min(95, (job.percent || 0) + 1);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);

  child.on('error', err => {
    job.status = 'error';
    job.phase = '安装失败';
    job.message = `无法执行 ${wrapper}：${err.message}`;
    job.finishedAt = Date.now();
  });

  child.on('close', code => {
    if (job.finishedAt) return;
    const stillMissing = !installed(entry);
    if (code === 0 && !stillMissing) {
      job.status = 'done';
      job.percent = 100;
      job.phase = '安装完成';
      logbus.info('components', `${entry.id} installed from distro packages`);
      import('./bootstrap_conf.mjs').then(m => m.regenerate(entry.id)).catch(() => {});
    } else {
      job.status = 'error';
      job.phase = '安装失败';
      job.message = code === 0
        ? '脚本跑完了但组件仍然不可用，检查系统包是否安装成功'
        : `安装脚本退出码 ${code}：${tail.slice(-3).join(' / ')}`;
      logbus.warn('components', `${entry.id} distro install failed — ${job.message}`);
    }
    job.finishedAt = Date.now();
  });

  return { job: publicJob(job), component: describe(entry), systemManaged: true };
}

/** Queue an install (returns the job immediately; poll jobOf for progress). */
export function install(id, { force = false } = {}) {
  const entry = byId(id);
  if (!entry) throw Object.assign(new Error('unknown component'), { code: 'component.unknown', status: 404 });
  if (entry.systemManaged) {
    if (process.platform !== 'linux') {
      return {
        skipped: true,
        systemManaged: true,
        component: id,
        message: '这个平台上的组件由系统包管理，不能用面板下载',
        messageEn: 'Components are distro-managed on this platform',
        component_info: describe(entry),
      };
    }
    if (activeJobs().some(j => j.component === id)) {
      return { skipped: true, alreadyRunning: true, component: id };
    }
    if (installed(entry) && !force) {
      return { skipped: true, alreadyInstalled: true, component: id, version: entry.version };
    }
    return installSystemManaged(entry);
  }
  if (installed(entry) && !force) {
    return { skipped: true, alreadyInstalled: true, component: id, version: entry.version };
  }
  if (activeJobs().some(j => j.component === id)) {
    return { skipped: true, alreadyRunning: true, component: id };
  }
  const job = newJob(entry);
  job.status = 'queued';
  job.phase = '排队中';
  const controller = new AbortController();
  job.cancel = () => controller.abort();

  chain = chain.then(async () => {
    if (controller.signal.aborted) {
      job.status = 'cancelled';
      job.phase = '已取消';
      job.finishedAt = Date.now();
      return;
    }
    job.status = 'downloading';
    job.phase = '准备下载';
    try {
      const summary = await installOne(entry, job, controller.signal);
      job.status = 'done';
      job.percent = 100;
      job.phase = '安装完成';
      job.finishedAt = Date.now();
      job.result = summary;
      logbus.info('components', `${entry.id} ${entry.version} installed (${summary.files} files) from ${summary.source}`);
      // New binaries mean the integrity baseline is stale — rebuild in the
      // background so the About page stays truthful.
      import('./integrity.mjs').then(m => m.buildManifest()).catch(() => {});
    } catch (err) {
      if (controller.signal.aborted) {
        job.status = 'cancelled';
        job.phase = '已取消';
      } else {
        job.status = 'error';
        job.phase = '安装失败';
        job.message = err.message;
        logbus.warn('components', `${entry.id} install failed — ${err.message}`);
      }
      job.finishedAt = Date.now();
    }
  }).catch(err => {
    job.status = 'error';
    job.message = err.message;
    job.finishedAt = Date.now();
  });

  return { job: publicJob(job), component: describe(entry) };
}

export function cancel(id) {
  const job = activeJobs().find(j => j.component === id);
  if (!job) return { cancelled: false };
  job.cancel?.();
  job.phase = '正在取消';
  return { cancelled: true, job: publicJob(job) };
}

export function uninstall(id) {
  const entry = byId(id);
  if (!entry) throw Object.assign(new Error('unknown component'), { code: 'component.unknown', status: 404 });
  if (entry.systemManaged) {
    return {
      removed: false,
      systemManaged: true,
      component: id,
      message: 'Linux 版组件由系统包管理，面板不会删除它们（需要时用 apt 卸载）',
      messageEn: 'Linux components are distro packages — remove them with apt if needed',
    };
  }
  if (activeJobs().some(j => j.component === id)) {
    throw Object.assign(new Error('该组件正在安装，请先取消'), { code: 'component.busy', status: 409 });
  }
  fs.rmSync(dirOf(entry), { recursive: true, force: true });
  logbus.info('components', `${entry.id} removed`);
  return { removed: true, component: id };
}

export function publicJob(job) {
  if (!job) return null;
  const { cancel: _cancel, ...rest } = job;
  return rest;
}

export const manifestName = MANIFEST;
