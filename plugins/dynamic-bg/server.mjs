/**
 * Dynamic background plugin — server side.
 * Wallpapers are stored under <data>/plugin-data/dynamic-bg/wallpapers/<id>/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { inspectProject, kindOf } from './we.mjs';
import { extractZip } from '../../app/unzip.mjs';

const EXTS = ['.mp4', '.webm', '.mov', '.m4v', '.gif', '.png', '.jpg', '.jpeg', '.webp'];

function ensure(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function move(src, dest) {
  try { fs.renameSync(src, dest); } catch {
    fs.copyFileSync(src, dest);
    try { fs.unlinkSync(src); } catch { /* ignore */ }
  }
}

function readMeta(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch { return null; }
}

function library(root) {
  let names = [];
  try { names = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; }
  const out = [];
  for (const name of names) {
    const dir = path.join(root, name);
    const meta = readMeta(dir);
    if (!meta || !meta.file) continue;
    const file = path.join(dir, meta.file);
    let stat = null;
    try { stat = fs.statSync(file); } catch { continue; }
    out.push({ ...meta, size: stat.size, url: `/api/p/dynamic-bg/file/${meta.id}` });
  }
  return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function copyMedia(srcFile, destDir, baseName) {
  const ext = path.extname(srcFile).toLowerCase();
  const name = `${baseName}${ext}`;
  move(srcFile, path.join(destDir, name));
  return { file: name, kind: kindOf(name) };
}

export function register(api) {
  const root = ensure(path.join(api.dataDir, 'wallpapers'));
  const tmpRoot = ensure(path.join(api.dataDir, 'tmp'));

  api.get('/list', () => ({
    wallpapers: library(root),
    settings: api.settings.get(),
  }));

  /** Upload: one media file, or a zip that contains a Wallpaper Engine project. */
  api.post('/upload', async ctx => {
    const form = await ctx.multipart();
    const files = form.files || [];
    if (!files.length) throw api.bad('plugin.bg.no_file');
    const title = String(form.fields.title || '').trim();
    const created = [];

    for (const f of files) {
      if (!f.filename) continue;
      const ext = path.extname(f.filename).toLowerCase();
      if (ext === '.zip') {
        const work = ensure(path.join(tmpRoot, newId()));
        try {
          extractZip(fs.readFileSync(f.path), work);
          const inner = fs.readdirSync(work, { withFileTypes: true });
          const projDir = inner.find(d => d.isDirectory() && fs.existsSync(path.join(work, d.name, 'project.json')))?.name;
          const info = inspectProject(projDir ? path.join(work, projDir) : work);
          if (!info.media.length) {
            ctx.json({ ok: true, wallpapers: library(root), warning: '这个壁纸包里没有可用的视频或图片（场景壁纸需要先导出为视频）' });
            return { ok: true, wallpapers: library(root), warning: 'no_media' };
          }
          const id = newId();
          const dir = ensure(path.join(root, id));
          const item = info.media[0];
          const moved = copyMedia(item.file, dir, 'media');
          const meta = {
            id,
            title: title || info.title || f.filename,
            file: moved.file,
            kind: moved.kind,
            engine: info.type,
            previewOnly: !!item.previewOnly,
            note: item.previewOnly ? '场景壁纸：当前显示的是预览图，暂不能实时渲染' : '',
            source: 'wallpaper-engine',
            createdAt: Date.now(),
          };
          fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
          created.push(meta);
        } finally {
          fs.rmSync(work, { recursive: true, force: true });
        }
        continue;
      }
      if (!EXTS.includes(ext)) continue;
      const id = newId();
      const dir = ensure(path.join(root, id));
      const moved = copyMedia(f.path, dir, 'media');
      const meta = {
        id,
        title: title || f.filename.replace(/\.[^.]+$/, ''),
        file: moved.file,
        kind: moved.kind,
        engine: 'media',
        source: 'upload',
        createdAt: Date.now(),
      };
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
      created.push(meta);
    }

    if (created.length && !api.settings.get().activeId) {
      api.settings.set({ activeId: created[0].id });
    }
    return { ok: true, created, wallpapers: library(root) };
  });

  /** Import a wallpaper from a local path (folder = WE project, file = media/zip). */
  api.post('/import-path', async ctx => {
    const body = await ctx.json_body();
    const target = String(body.path || '').trim();
    if (!target) throw api.bad('plugin.bg.no_path');
    if (!fs.existsSync(target)) throw api.bad('plugin.bg.path_missing');
    const stat = fs.statSync(target);
    let media = null;
    let title = path.basename(target);
    let engine = 'media';
    let note = '';
    let source;
    let work = null;

    if (stat.isDirectory()) {
      if (fs.existsSync(path.join(target, 'project.json')) || fs.existsSync(path.join(target, 'scene.pkg'))) {
        const info = inspectProject(target);
        if (!info.media.length) throw api.bad('plugin.bg.no_media');
        media = info.media[0];
        title = info.title || title;
        engine = info.type;
        note = media.previewOnly ? '场景壁纸：当前显示的是预览图，暂不能实时渲染' : '';
        source = 'wallpaper-engine';
      } else {
        const hit = fs.readdirSync(target).find(n => EXTS.includes(path.extname(n).toLowerCase()));
        if (!hit) throw api.bad('plugin.bg.no_media');
        media = { kind: kindOf(hit), file: path.join(target, hit) };
        title = path.basename(hit, path.extname(hit));
        source = 'folder';
      }
    } else {
      const ext = path.extname(target).toLowerCase();
      if (ext === '.zip') {
        work = ensure(path.join(tmpRoot, newId()));
        extractZip(fs.readFileSync(target), work);
        const dirs = fs.readdirSync(work, { withFileTypes: true }).filter(d => d.isDirectory());
        const projDir = dirs.find(d => fs.existsSync(path.join(work, d.name, 'project.json')))?.name;
        const info = inspectProject(projDir ? path.join(work, projDir) : work);
        if (!info.media.length) {
          fs.rmSync(work, { recursive: true, force: true });
          throw api.bad('plugin.bg.no_media');
        }
        media = info.media[0];
        title = info.title || title;
        engine = info.type;
        note = media.previewOnly ? '场景壁纸：当前显示的是预览图，暂不能实时渲染' : '';
        source = 'wallpaper-engine';
      } else if (EXTS.includes(ext)) {
        media = { kind: kindOf(target), file: target };
        title = path.basename(target, ext);
        source = 'file';
      } else {
        throw api.bad('plugin.bg.unsupported');
      }
    }

    const id = newId();
    const dir = ensure(path.join(root, id));
    const moved = copyMedia(media.file, dir, 'media');
    const meta = {
      id, title, file: moved.file, kind: moved.kind, engine, note, source,
      previewOnly: !!media.previewOnly, createdAt: Date.now(),
    };
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    api.settings.set({ activeId: id });
    if (work) fs.rmSync(work, { recursive: true, force: true });
    return { ok: true, created: meta, wallpapers: library(root) };
  });

  api.del('/:id', ctx => {
    const dir = path.join(root, ctx.params.id);
    if (!fs.existsSync(dir)) throw api.notFound('error.not_found');
    fs.rmSync(dir, { recursive: true, force: true });
    const st = api.settings.get();
    if (st.activeId === ctx.params.id) api.settings.set({ activeId: null });
    return { ok: true, wallpapers: library(root) };
  });

  api.get('/file/:id', ctx => {
    const dir = path.join(root, ctx.params.id);
    const meta = readMeta(dir);
    if (!meta) throw api.notFound('error.not_found');
    const file = path.join(dir, meta.file);
    api.stream(ctx.req, ctx.res, file, { cache: 'private, max-age=86400' });
    return null;
  });
}