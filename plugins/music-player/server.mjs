/** Music player plugin — server side. Tracks live in <data>/plugin-data/music-player/tracks/. */
import fs from 'node:fs';
import path from 'node:path';

const EXTS = ['.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.opus'];

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function move(src, dest) {
  try { fs.renameSync(src, dest); } catch {
    fs.copyFileSync(src, dest);
    try { fs.unlinkSync(src); } catch { /* ignore */ }
  }
}

export function register(api) {
  const dir = path.join(api.dataDir, 'tracks');
  fs.mkdirSync(dir, { recursive: true });
  const indexFile = path.join(api.dataDir, 'tracks.json');

  const readIndex = () => {
    try {
      const list = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  };
  const writeIndex = list => fs.writeFileSync(indexFile, JSON.stringify(list, null, 2));

  const tracks = () => readIndex()
    .filter(t => fs.existsSync(path.join(dir, t.file)))
    .map(t => ({ ...t, url: `/api/p/music-player/file/${t.id}` }));

  api.get('/tracks', () => ({ tracks: tracks(), settings: api.settings.get() }));

  api.post('/upload', async ctx => {
    const form = await ctx.multipart();
    const added = [];
    for (const f of form.files || []) {
      if (!f.filename) continue;
      const ext = path.extname(f.filename).toLowerCase();
      if (!EXTS.includes(ext)) continue;
      const id = newId();
      const file = `${id}${ext}`;
      move(f.path, path.join(dir, file));
      const title = f.filename.replace(/\.[^.]+$/, '');
      added.push({ id, file, title, ext, size: fs.statSync(path.join(dir, file)).size, createdAt: Date.now() });
    }
    if (!added.length) throw api.bad('plugin.music.no_file');
    const list = [...readIndex(), ...added];
    writeIndex(list);
    return { ok: true, added, tracks: tracks() };
  });

  api.del('/:id', ctx => {
    const list = readIndex();
    const hit = list.find(t => t.id === ctx.params.id);
    if (!hit) throw api.notFound('error.not_found');
    try { fs.unlinkSync(path.join(dir, hit.file)); } catch { /* already gone */ }
    writeIndex(list.filter(t => t.id !== ctx.params.id));
    return { ok: true, tracks: tracks() };
  });

  api.get('/file/:id', ctx => {
    const hit = readIndex().find(t => t.id === ctx.params.id);
    if (!hit) throw api.notFound('error.not_found');
    api.stream(ctx.req, ctx.res, path.join(dir, hit.file), { cache: 'private, max-age=86400' });
    return null;
  });
}