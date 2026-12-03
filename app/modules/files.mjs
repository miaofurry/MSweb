/**
 * File manager API — jailed to the site root.
 *
 * Deletes go to data/trash (with metadata) so nothing is lost by accident.
 * Uploads stream to disk; archives use the built-in zip implementation.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { GET, POST, DELETE, bad, notFound, ApiError } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { TRASH, TMP } from '../paths.mjs';
import { audit } from '../audit.mjs';
import { logbus } from '../logbus.mjs';
import { siteRoot } from '../services/nginx_svc.mjs';
import { writeZip, readZip, collectEntries } from '../zip.mjs';
import { readdir, stat } from 'node:fs/promises';

const TEXT_EXT = new Set(['html', 'htm', 'css', 'js', 'mjs', 'cjs', 'json', 'php', 'phtml', 'txt', 'md', 'markdown', 'xml', 'svg', 'yml', 'yaml', 'sql', 'ini', 'conf', 'env', 'htaccess', 'csv', 'tsv', 'log', 'sh', 'bat', 'ps1', 'toml', 'lock', 'map', 'scss', 'less', 'ts', 'jsx', 'tsx', 'vue', 'rss', 'atom', 'webmanifest']);
const EDIT_MAX = 4 * 1024 * 1024;

function siteOf(ctx) {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  return site;
}

function resolveIn(site, rel = '') {
  const root = siteRoot(site);
  const cleaned = String(rel || '').replace(/^[/\\]+/, '');
  const target = path.resolve(root, cleaned);
  const relative = path.relative(path.resolve(root), target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new ApiError(403, 'fs.escape');
  return target;
}

const relOf = (site, abs) => path.relative(siteRoot(site), abs).split(path.sep).join('/');

function isBinaryFile(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(4096);
    const read = fs.readSync(fd, buf, 0, 4096, 0);
    fs.closeSync(fd);
    for (let i = 0; i < read; i++) if (buf[i] === 0) return true;
    return false;
  } catch { return true; }
}

const humanBytes = n => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

/* -------------------------------------------------------------------- list */

GET('/api/sites/:id/files', async ctx => {
  const site = siteOf(ctx);
  const abs = resolveIn(site, ctx.query.path || '');
  let stat0;
  try { stat0 = await stat(abs); } catch { throw notFound('fs.not_found'); }
  if (!stat0.isDirectory()) throw bad('fs.is_dir');

  const dirEntries = await readdir(abs, { withFileTypes: true });
  const items = [];
  for (const entry of dirEntries) {
    const full = path.join(abs, entry.name);
    let info;
    try { info = await stat(full); } catch { continue; }
    const ext = entry.isDirectory() ? '' : path.extname(entry.name).slice(1).toLowerCase();
    items.push({
      name: entry.name,
      path: relOf(site, full),
      type: entry.isDirectory() ? 'dir' : 'file',
      size: entry.isDirectory() ? null : info.size,
      sizeText: entry.isDirectory() ? '' : humanBytes(info.size),
      mtime: info.mtimeMs,
      mode: (info.mode & 0o777).toString(8),
      ext,
      editable: !entry.isDirectory() && TEXT_EXT.has(ext) && info.size <= EDIT_MAX,
      hidden: entry.name.startsWith('.'),
    });
  }
  items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'zh-CN') : a.type === 'dir' ? -1 : 1));

  const parent = path.dirname(abs);
  const inRoot = path.resolve(abs) === path.resolve(siteRoot(site));
  return {
    path: relOf(site, abs),
    parent: inRoot ? null : relOf(site, parent),
    items,
    total: items.length,
    site: { id: site.id, name: site.name, root: siteRoot(site) },
  };
});

GET('/api/sites/:id/files/tree', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const depth = Math.min(6, Number(ctx.query.depth || 2));
  const build = (abs, level) => {
    const node = { name: path.basename(abs), path: relOf(site, abs), type: 'dir', children: [] };
    if (level >= depth) return node;
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return node; }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) node.children.push(build(full, level + 1));
      else node.children.push({ name: entry.name, path: relOf(site, full), type: 'file' });
    }
    node.children.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    return node;
  };
  return { tree: build(siteRoot(site), 0) };
});

GET('/api/sites/:id/files/read', async ctx => {
  const site = siteOf(ctx);
  const abs = resolveIn(site, ctx.query.path);
  let info;
  try { info = await stat(abs); } catch { throw notFound('fs.not_found'); }
  if (info.isDirectory()) throw bad('fs.is_dir');
  if (info.size > EDIT_MAX) throw new ApiError(413, 'fs.too_large');
  if (isBinaryFile(abs)) throw bad('fs.binary');
  return {
    path: relOf(site, abs),
    content: fs.readFileSync(abs, 'utf8'),
    size: info.size,
    mtime: info.mtimeMs,
    encoding: 'utf8',
  };
});

/* ------------------------------------------------------------------- write */

POST('/api/sites/:id/files/write', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const abs = resolveIn(site, body.path);
  const content = String(body.content ?? '');
  if (Buffer.byteLength(content) > EDIT_MAX) throw new ApiError(413, 'fs.too_large');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const existed = fs.existsSync(abs);
  if (existed) fs.copyFileSync(abs, `${abs}.msweb.bak`); // cheap safety net
  fs.writeFileSync(abs, content, 'utf8');
  audit(existed ? 'file.overwritten' : 'file.created', { site: site.name, path: relOf(site, abs), bytes: content.length }, ctx.session);
  return { path: relOf(site, abs), size: Buffer.byteLength(content), created: !existed };
}, { role: 'admin' });

POST('/api/sites/:id/files/upload', async ctx => {
  const site = siteOf(ctx);
  const { fields, files } = await ctx.multipart();
  const targetDir = resolveIn(site, fields.path || '');
  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
  const saved = [];
  for (const file of files) {
    if (!file.filename) continue;
    const dest = path.join(targetDir, path.basename(file.filename));
    fs.renameSync(file.path, dest);
    saved.push({ name: path.basename(file.filename), size: fs.statSync(dest).size, path: relOf(site, dest) });
  }
  audit('file.uploaded', { site: site.name, count: saved.length, files: saved.map(f => f.name).slice(0, 20) }, ctx.session);
  logbus.info('app', `uploaded ${saved.length} file(s) to ${site.name}`);
  return { files: saved };
}, { role: 'admin' });

POST('/api/sites/:id/files/mkdir', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const abs = resolveIn(site, body.path);
  if (fs.existsSync(abs)) throw bad('fs.exists');
  fs.mkdirSync(abs, { recursive: true });
  audit('file.mkdir', { site: site.name, path: relOf(site, abs) }, ctx.session);
  return { path: relOf(site, abs) };
}, { role: 'admin' });

POST('/api/sites/:id/files/touch', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const abs = resolveIn(site, body.path);
  if (fs.existsSync(abs)) throw bad('fs.exists');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body.content ?? '', 'utf8');
  audit('file.created', { site: site.name, path: relOf(site, abs) }, ctx.session);
  return { path: relOf(site, abs) };
}, { role: 'admin' });

POST('/api/sites/:id/files/rename', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const from = resolveIn(site, body.path);
  const to = resolveIn(site, body.name);
  if (!fs.existsSync(from)) throw notFound('fs.not_found');
  if (fs.existsSync(to) && from !== to) throw bad('fs.exists');
  fs.renameSync(from, to);
  audit('file.renamed', { site: site.name, from: relOf(site, from), to: relOf(site, to) }, ctx.session);
  return { path: relOf(site, to) };
}, { role: 'admin' });

POST('/api/sites/:id/files/move', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const target = resolveIn(site, body.target || '');
  if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
  const moved = [];
  for (const rel of body.paths || []) {
    const from = resolveIn(site, rel);
    if (!fs.existsSync(from)) continue;
    const to = path.join(target, path.basename(from));
    if (path.resolve(from) === path.resolve(to)) continue;
    if (fs.existsSync(to)) throw bad('fs.exists');
    fs.renameSync(from, to);
    moved.push(relOf(site, to));
  }
  audit('file.moved', { site: site.name, count: moved.length, to: relOf(site, target) }, ctx.session);
  return { moved };
}, { role: 'admin' });

POST('/api/sites/:id/files/copy', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const from = resolveIn(site, body.path);
  const target = resolveIn(site, body.target || body.path);
  const to = path.join(target, body.name || `${path.basename(from)}-copy`);
  if (fs.existsSync(to)) throw bad('fs.exists');
  fs.cpSync(from, to, { recursive: true });
  audit('file.copied', { site: site.name, from: relOf(site, from), to: relOf(site, to) }, ctx.session);
  return { path: relOf(site, to) };
}, { role: 'admin' });

/* ------------------------------------------------------------------ delete */

function trashEntry(site, abs) {
  const id = `${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const dir = path.join(TRASH, id);
  fs.mkdirSync(dir, { recursive: true });
  const rel = relOf(site, abs);
  const meta = { id, siteId: site.id, siteName: site.name, path: rel, name: path.basename(abs), deletedAt: Date.now() };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  fs.renameSync(abs, path.join(dir, 'payload'));
  return meta;
}

POST('/api/sites/:id/files/delete', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const paths = Array.isArray(body.paths) ? body.paths : [body.path];
  const deleted = [];
  for (const rel of paths.filter(Boolean)) {
    const abs = resolveIn(site, rel);
    if (!fs.existsSync(abs)) continue;
    if (path.resolve(abs) === path.resolve(siteRoot(site))) throw new ApiError(403, 'fs.blocked');
    deleted.push(trashEntry(site, abs));
  }
  audit('file.deleted', { site: site.name, count: deleted.length, items: deleted.map(d => d.path).slice(0, 20) }, ctx.session);
  return { deleted };
}, { role: 'admin' });

GET('/api/trash', async () => {
  let ids = [];
  try { ids = fs.readdirSync(TRASH); } catch { ids = []; }
  const items = [];
  for (const id of ids) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(TRASH, id, 'meta.json'), 'utf8'));
      const payload = path.join(TRASH, id, 'payload');
      let info = null;
      try { info = fs.statSync(payload); } catch { /* missing */ }
      items.push({ ...meta, type: info?.isDirectory() ? 'dir' : 'file', size: info?.size ?? 0 });
    } catch { /* skip */ }
  }
  items.sort((a, b) => b.deletedAt - a.deletedAt);
  return { items };
});

POST('/api/trash/restore', async ctx => {
  const body = await ctx.json_body();
  const id = String(body.id || '');
  const dir = path.join(TRASH, id);
  const metaPath = path.join(dir, 'meta.json');
  if (!fs.existsSync(metaPath)) throw notFound('fs.not_found');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const site = cfg.site(meta.siteId);
  if (!site) throw notFound('site.not_found');
  const dest = resolveIn(site, meta.path);
  if (fs.existsSync(dest)) throw bad('fs.exists');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(path.join(dir, 'payload'), dest);
  fs.rmSync(dir, { recursive: true, force: true });
  audit('file.restored', { site: site.name, path: meta.path }, ctx.session);
  return { path: meta.path };
}, { role: 'admin' });

DELETE('/api/trash/:id', async ctx => {
  const dir = path.join(TRASH, ctx.params.id);
  if (!fs.existsSync(dir)) throw notFound('fs.not_found');
  fs.rmSync(dir, { recursive: true, force: true });
  return { ok: true };
}, { role: 'admin' });

POST('/api/trash/empty', async ctx => {
  fs.rmSync(TRASH, { recursive: true, force: true });
  fs.mkdirSync(TRASH, { recursive: true });
  audit('file.trash_emptied', {}, ctx.session);
  return { ok: true };
}, { role: 'admin' });

/* -------------------------------------------------------------------- zip */

POST('/api/sites/:id/files/zip', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const paths = Array.isArray(body.paths) ? body.paths : [body.path].filter(Boolean);
  const name = String(body.name || `archive-${Date.now()}.zip`).replace(/[^\w.-]/g, '_');
  const out = resolveIn(site, body.target ? path.join(body.target, name) : name);
  const entries = [];
  for (const rel of paths) {
    const abs = resolveIn(site, rel);
    let info;
    try { info = fs.statSync(abs); } catch { continue; }
    if (info.isDirectory()) {
      for (const entry of collectEntries(abs, { prefix: `${path.basename(abs)}/` })) entries.push(entry);
    } else {
      entries.push({ name: path.basename(abs), file: abs, mtime: info.mtime });
    }
  }
  if (!entries.length) throw bad('fs.empty');
  const result = writeZip(out, entries);
  audit('file.zipped', { site: site.name, file: relOf(site, out), entries: entries.length }, ctx.session);
  return { path: relOf(site, out), size: result.size, entries: result.entries };
}, { role: 'admin' });

POST('/api/sites/:id/files/unzip', async ctx => {
  const site = siteOf(ctx);
  const body = await ctx.json_body();
  const abs = resolveIn(site, body.path);
  if (!fs.existsSync(abs)) throw notFound('fs.not_found');
  const target = resolveIn(site, body.target || path.dirname(relOf(site, abs)));
  let written;
  try {
    const zip = readZip(abs);
    written = zip.extractAll(target, { stripRoot: body.stripRoot !== false });
  } catch (err) {
    throw new ApiError(400, 'fs.zip_failed', { detail: err.message });
  }
  audit('file.unzipped', { site: site.name, file: relOf(site, abs), entries: written.length }, ctx.session);
  logbus.info('app', `extracted ${written.length} entries into ${site.name}`);
  return { entries: written.slice(0, 200), count: written.length };
}, { role: 'admin' });

/* --------------------------------------------------------------- download */

GET('/api/sites/:id/files/download', async ctx => {
  const site = siteOf(ctx);
  const abs = resolveIn(site, ctx.query.path);
  let info;
  try { info = await stat(abs); } catch { throw notFound('fs.not_found'); }
  if (info.isDirectory()) {
    // Zip on the fly into tmp and send it.
    const tmp = path.join(TMP, `dl_${Date.now()}.zip`);
    writeZip(tmp, collectEntries(abs, { prefix: `${path.basename(abs)}/` }));
    const stream = fs.createReadStream(tmp);
    ctx.res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': fs.statSync(tmp).size,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(path.basename(abs))}.zip"`,
    });
    stream.pipe(ctx.res);
    stream.on('close', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });
    return undefined;
  }
  const type = guessType(abs);
  ctx.res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': info.size,
    'Content-Disposition': `${ctx.query.inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(path.basename(abs))}"`,
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(abs).pipe(ctx.res);
  return undefined;
});

GET('/api/sites/:id/files/search', async ctx => {
  const site = siteOf(ctx);
  const query = String(ctx.query.q || '').trim();
  if (query.length < 2) return { results: [] };
  const content = String(ctx.query.content || '') === '1';
  const limit = Math.min(200, Number(ctx.query.limit || 80));
  const root = siteRoot(site);
  const results = [];
  const walk = dir => {
    if (results.length >= limit) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (results.length >= limit) return;
      if (entry.name === 'node_modules' || entry.name.startsWith('.git')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      const rel = relOf(site, full);
      if (entry.name.toLowerCase().includes(query.toLowerCase())) {
        const info = fs.statSync(full);
        results.push({ path: rel, type: 'name', size: info.size });
        continue;
      }
      if (content) {
        const ext = path.extname(entry.name).slice(1).toLowerCase();
        if (!TEXT_EXT.has(ext)) continue;
        try {
          const info = fs.statSync(full);
          if (info.size > 1024 * 1024) continue;
          const text = fs.readFileSync(full, 'utf8');
          const idx = text.toLowerCase().indexOf(query.toLowerCase());
          if (idx >= 0) {
            const line = text.slice(0, idx).split('\n').length;
            results.push({ path: rel, type: 'content', line, snippet: text.slice(Math.max(0, idx - 40), idx + 80).replace(/\s+/g, ' ') });
          }
        } catch { /* binary */ }
      }
    }
  };
  walk(root);
  return { results, query, scannedContent: content };
});

GET('/api/sites/:id/files/stat', async ctx => {
  const site = siteOf(ctx);
  const abs = resolveIn(site, ctx.query.path || '');
  let info;
  try { info = await stat(abs); } catch { throw notFound('fs.not_found'); }
  return { path: relOf(site, abs), size: info.size, mtime: info.mtimeMs, isDir: info.isDirectory(), mode: (info.mode & 0o777).toString(8) };
});

function guessType(file) {
  const ext = path.extname(file).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
    '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8', '.zip': 'application/zip',
  }[ext] || 'application/octet-stream';
}

export { resolveIn, siteRoot, relOf, EDIT_MAX, TEXT_EXT };
