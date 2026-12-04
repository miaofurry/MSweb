/**
 * Plugin engine.
 *
 * A plugin is a folder with plugin.json:
 *   { id, name, name_en, version, description, description_en, author, icon, builtin, main, client }
 * Optional `main` (server module) exports `register(api)`; optional `client`
 * (browser module) is loaded by the panel for enabled plugins.
 *
 * Built-in plugins live in <root>/plugins (shipped in standard + desktop
 * editions, absent from Lite). Plugins installed from a zip live in
 * <data>/plugins. State (enabled flags + per-plugin settings) lives in
 * <data>/plugins.json so it survives upgrades.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, TMP } from './paths.mjs';
import { GET, POST, PUT, DELETE, ApiError, bad, notFound } from './httpd.mjs';
import { extractZip } from './unzip.mjs';

export const PLUGIN_BUILTIN_DIR = path.join(ROOT, 'plugins');
export const PLUGIN_USER_DIR = path.join(DATA, 'plugins');
export const PLUGIN_DATA_DIR = path.join(DATA, 'plugin-data');
const STATE_FILE = path.join(DATA, 'plugins.json');
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/;

let state = null;
/** id -> { id, dir, source, manifest } */
let registry = new Map();
/** id -> [route descriptors] for 404-on-disabled behaviour */
const mounted = new Map();

function readState() {
  if (state) return state;
  state = { enabled: {}, settings: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (raw && typeof raw === 'object') {
      state.enabled = raw.enabled && typeof raw.enabled === 'object' ? raw.enabled : {};
      state.settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    }
  } catch { /* first run */ }
  return state;
}

function saveState() {
  const dir = path.dirname(STATE_FILE);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(readState(), null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

/* --------------------------------------------------------------- discovery */

function readManifest(dir) {
  const file = path.join(dir, 'plugin.json');
  if (!fs.existsSync(file)) return null;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  const id = String(raw.id || path.basename(dir));
  if (!ID_RE.test(id)) return null;
  return {
    id,
    name: raw.name || id,
    name_en: raw.name_en || raw.name || id,
    version: raw.version || '0.0.0',
    description: raw.description || '',
    description_en: raw.description_en || raw.description || '',
    author: raw.author || 'MSweb',
    icon: raw.icon || 'plug',
    builtin: !!raw.builtin,
    main: raw.main === false ? null : (raw.main || 'server.mjs'),
    client: raw.client === false ? null : (raw.client || 'web/client.js'),
    order: Number(raw.order || 100),
  };
}

export function scan(force = false) {
  if (!force && registry.size) return registry;
  registry = new Map();
  const roots = [
    { dir: PLUGIN_BUILTIN_DIR, source: 'builtin' },
    { dir: PLUGIN_USER_DIR, source: 'user' },
  ];
  const seen = new Set();
  for (const root of roots) {
    let names = [];
    try { names = fs.readdirSync(root.dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { continue; }
    for (const name of names) {
      const dir = path.join(root.dir, name);
      const manifest = readManifest(dir);
      if (!manifest || seen.has(manifest.id)) continue;
      seen.add(manifest.id);
      registry.set(manifest.id, { id: manifest.id, dir, source: root.source, manifest });
    }
  }
  return registry;
}

export function getPlugin(id) {
  return scan().get(String(id || ''));
}

export function isEnabled(id) {
  const p = getPlugin(id);
  if (!p) return false;
  return readState().enabled[p.id] === true;
}

export function pluginData(id, sub = '') {
  const dir = path.join(PLUGIN_DATA_DIR, id, sub);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function pluginSettings(id) {
  const s = readState().settings[id];
  return s && typeof s === 'object' ? { ...s } : {};
}

export function patchSettings(id, patch) {
  const st = readState();
  st.settings[id] = { ...(st.settings[id] || {}), ...(patch || {}) };
  saveState();
  return { ...st.settings[id] };
}

function relTime(ts) {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

function publicEntry(p) {
  const m = p.manifest;
  const hasClient = !!(m.client && fs.existsSync(path.join(p.dir, m.client)));
  return {
    id: m.id,
    name: m.name,
    name_en: m.name_en,
    version: m.version,
    description: m.description,
    description_en: m.description_en,
    author: m.author,
    icon: m.icon,
    builtin: p.source === 'builtin',
    enabled: isEnabled(m.id),
    hasClient,
    client: hasClient ? `/plugin/${m.id}/${m.client.replace(/\\/g, '/')}` : null,
    settings: pluginSettings(m.id),
  };
}

export function listPlugins() {
  return [...scan().values()]
    .sort((a, b) => (a.manifest.order - b.manifest.order) || a.manifest.name.localeCompare(b.manifest.name))
    .map(publicEntry);
}

/* ------------------------------------------------------------------- mount */

function makeApi(id, p) {
  const base = `/api/p/${id}`;
  const routes = [];
  const wrap = (method, suffix, handler, opts = {}) => {
    const pattern = base + (suffix === '/' ? '' : suffix);
    const desc = { method, pattern, handler, plugin: id };
    routes.push(desc);
    mounted.get(id).push(desc);
    // Registered eagerly; the guard keeps disabled plugins answering 404.
    mountRoute(desc, opts);
  };
  return {
    id,
    base,
    dataDir: pluginData(id),
    settings: {
      get: () => pluginSettings(id),
      set: patch => patchSettings(id, patch),
    },
    get: (suffix, handler, opts) => wrap('GET', suffix, handler, opts),
    post: (suffix, handler, opts) => wrap('POST', suffix, handler, opts),
    put: (suffix, handler, opts) => wrap('PUT', suffix, handler, opts),
    del: (suffix, handler, opts) => wrap('DELETE', suffix, handler, opts),
    stream: streamFile,
    mimeOf,
    ApiError,
    bad,
    notFound,
  };
}

function mountRoute(desc, opts = {}) {
  const reg = { GET, POST, PUT, DELETE }[desc.method];
  if (!reg) return;
  reg(desc.pattern, async ctx => {
    if (!isEnabled(desc.plugin)) throw notFound('plugin.not_enabled');
    return desc.handler(ctx);
  }, opts);
}

/** Import every enabled plugin's server module and let it register routes. */
export async function registerEnabledPlugins() {
  scan(true);
  for (const p of scan().values()) {
    if (!mounted.has(p.id)) mounted.set(p.id, []);
    if (!isEnabled(p.id)) continue;
    if (mounted.get(p.id).length) continue; // already mounted
    await mountPlugin(p);
  }
}

async function mountPlugin(p) {
  const m = p.manifest;
  if (!m.main) return;
  const file = path.join(p.dir, m.main);
  if (!fs.existsSync(file)) return;
  try {
    const mod = await import(`file://${file.replace(/\\/g, '/')}?v=${Date.now()}`);
    if (typeof mod.register !== 'function') return;
    if (!mounted.has(p.id)) mounted.set(p.id, []);
    mod.register(makeApi(p.id, p));
  } catch (err) {
    console.error(`[plugins] ${p.id} failed to register:`, err?.message || err);
  }
}

/** Runtime toggle: mount routes the first time a plugin is enabled. */
export async function enablePlugin(id, on) {
  const p = getPlugin(id);
  if (!p) throw notFound('error.not_found');
  const st = readState();
  st.enabled[p.id] = !!on;
  saveState();
  if (on) {
    if (!mounted.has(p.id)) mounted.set(p.id, []);
    if (!mounted.get(p.id).length) await mountPlugin(p);
  } else {
    try {
      const mod = await import(`file://${path.join(p.dir, p.manifest.main || 'server.mjs').replace(/\\/g, '/')}`);
      await mod.deactivate?.();
    } catch { /* plugin may not implement it */ }
  }
  return publicEntry(p);
}

/* ------------------------------------------------------------ static assets */

const MEDIA_MIME = {
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4',
  '.ogv': 'video/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/opus',
  '.json': 'application/json; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};

export function mimeOf(file) {
  return MEDIA_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/** Serve a file with HTTP Range support (needed for video seeking / audio). */
export function streamFile(req, res, abs, opts = {}) {
  let stat;
  try { stat = fs.statSync(abs); } catch {
    if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  const mime = opts.mime || mimeOf(abs);
  const headers = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': opts.cache || 'private, max-age=60',
    'X-Content-Type-Options': 'nosniff',
  };
  const range = String(req.headers.range || '');
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (m && (m[1] || m[2])) {
    let start = m[1] === '' ? stat.size - Number(m[2]) : Number(m[1]);
    let end = m[1] === '' || m[2] === '' ? stat.size - 1 : Number(m[2]);
    if (Number.isNaN(start) || Number.isNaN(end)) { start = 0; end = stat.size - 1; }
    start = Math.max(0, Math.min(start, stat.size - 1));
    end = Math.max(start, Math.min(end, stat.size - 1));
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(abs, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(abs).pipe(res);
}

/* ----------------------------------------------------- /plugin/<id>/<file> */

export function servePluginAsset(req, res, pathname) {
  // URL shape: /plugin/<id>/<relative path inside the plugin folder>
  const rest = pathname.slice('/plugin/'.length);
  const slash = rest.indexOf('/');
  if (slash < 1) return false;
  const id = decodeURIComponent(rest.slice(0, slash));
  const p = getPlugin(id);
  if (!p) return false;
  let rel;
  try { rel = decodeURIComponent(rest.slice(slash + 1)); } catch { rel = rest.slice(slash + 1); }
  if (!rel) return false;
  const abs = path.resolve(path.join(p.dir, rel));
  const root = path.resolve(p.dir);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('forbidden');
    return true;
  }
  let stat;
  try { stat = fs.statSync(abs); } catch { return false; }
  if (stat.isDirectory()) return false;
  const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return true; }
  res.writeHead(200, {
    'Content-Type': mimeOf(abs),
    'Content-Length': stat.size,
    ETag: etag,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(abs).pipe(res);
  return true;
}

/* ------------------------------------------------------------- management */

export function removePlugin(id) {
  const p = getPlugin(id);
  if (!p) throw notFound('error.not_found');
  if (p.source === 'builtin') throw bad('plugin.builtin_readonly');
  const st = readState();
  delete st.enabled[id];
  delete st.settings[id];
  saveState();
  mounted.delete(id);
  fs.rmSync(p.dir, { recursive: true, force: true });
  scan(true);
  return { ok: true };
}

/** Manual recursive copy: fs.cpSync hits EIO on Windows for existing dirs. */
function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

/** Install a plugin from a zip buffer. Root of the zip may be the plugin folder itself. */
export function installFromZip(buffer) {
  const staging = path.join(TMP, `plugin-${Date.now()}`);
  fs.mkdirSync(staging, { recursive: true });
  try {
    const files = extractZip(buffer, staging);
    if (!files.length) throw bad('plugin.zip_empty');
    // Find plugin.json at root, or inside a single top folder.
    let rootDir = staging;
    if (!fs.existsSync(path.join(staging, 'plugin.json'))) {
      const dirs = fs.readdirSync(staging, { withFileTypes: true }).filter(d => d.isDirectory());
      const withManifest = dirs.find(d => fs.existsSync(path.join(staging, d.name, 'plugin.json')));
      if (!withManifest) throw bad('plugin.no_manifest');
      rootDir = path.join(staging, withManifest.name);
    }
    const manifest = readManifest(rootDir);
    if (!manifest) throw bad('plugin.bad_manifest');
    if (registry.has(manifest.id) && registry.get(manifest.id).source === 'builtin') {
      throw bad('plugin.builtin_readonly');
    }
    const target = path.join(PLUGIN_USER_DIR, manifest.id);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(PLUGIN_USER_DIR, { recursive: true });
    copyTree(rootDir, target);
    const st = readState();
    st.enabled[manifest.id] = false;
    saveState();
    scan(true);
    return listPlugins().find(x => x.id === manifest.id) || null;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}