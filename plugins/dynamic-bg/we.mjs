/**
 * Wallpaper Engine project reader.
 *
 * Supports:
 *  - project.json type "video" / "web"  (plain files)
 *  - project.json type "scene"          (media extracted from scene.pkg; if the
 *                                        package only holds .tex textures we fall
 *                                        back to the project preview image)
 *  - bare media files (mp4/webm/gif/png/jpg) as a wallpaper
 */
import fs from 'node:fs';
import path from 'node:path';

const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const IMAGE_EXT = new Set(['.gif', '.png', '.jpg', '.jpeg', '.webp']);

export function kindOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}

/* ------------------------------------------------------------- scene.pkg -- */

function readCString(buf, pos, limit) {
  let end = pos;
  while (end < limit && buf[end] !== 0) end++;
  if (end >= limit) return null;
  return { value: buf.toString('utf8', pos, end), next: end + 1 };
}

function plausible(entries, buf) {
  if (!entries.length) return false;
  let last = 0;
  for (const e of entries) {
    if (!e.name || e.name.length > 512) return false;
    if (!/^[\x20-\x7e\u0080-\uffff]+$/.test(e.name)) return false;
    if (!(e.offset >= 0) || e.size < 0) return false;
    if (e.offset + e.size > buf.length) return false;
    if (e.offset < last) return false;
    last = e.offset;
  }
  return true;
}

/** Parse a Wallpaper Engine .pkg container into [{name, offset, size}]. */
export function parsePkg(buf) {
  if (buf.length < 12) throw new Error('pkg 太小');
  const magic = buf.toString('latin1', 0, 4);
  if (magic !== 'PKGV') throw new Error('不是 Wallpaper Engine 的 pkg 文件');
  const version = Number(buf.toString('latin1', 4, 8));
  const count = buf.readUInt32LE(8);
  if (!count || count > 200000) throw new Error('pkg 条目数量异常');

  // Layout A (v1): name\0 + u32 offset + u32 size
  const tryA = () => {
    const out = [];
    let p = 12;
    for (let i = 0; i < count; i++) {
      const s = readCString(buf, p, buf.length);
      if (!s) return null;
      p = s.next;
      if (p + 8 > buf.length) return null;
      out.push({ name: s.value, offset: buf.readUInt32LE(p), size: buf.readUInt32LE(p + 4) });
      p += 8;
    }
    return plausible(out, buf) ? out : null;
  };

  // Layout B (v2+): name\0 + u32 offset, sizes come from the neighbour offsets
  const tryB = () => {
    const raw = [];
    let p = 12;
    for (let i = 0; i < count; i++) {
      const s = readCString(buf, p, buf.length);
      if (!s) return null;
      p = s.next;
      if (p + 4 > buf.length) return null;
      raw.push({ name: s.value, offset: buf.readUInt32LE(p) });
      p += 4;
    }
    raw.sort((a, b) => a.offset - b.offset);
    const out = raw.map((e, i) => ({
      name: e.name,
      offset: e.offset,
      size: (i + 1 < raw.length ? raw[i + 1].offset : buf.length) - e.offset,
    }));
    return plausible(out, buf) ? out : null;
  };

  const entries = (version <= 1 ? tryA() : (tryB() || tryA())) || tryA() || tryB();
  if (!entries) throw new Error(`无法解析 pkg（PKGV${String(version).padStart(4, '0')}）`);
  return { version, entries };
}

/** Last-resort: carve media streams out of an unknown container. */
export function carveMedia(buf) {
  const found = [];
  // ISO-BMFF (mp4/mov): find "ftyp", walk boxes to the end of the movie.
  let idx = buf.indexOf('ftyp', 0, 'latin1');
  while (idx >= 4) {
    const start = idx - 4;
    let pos = start;
    let end = start;
    let ok = false;
    while (pos + 8 <= buf.length) {
      let size = buf.readUInt32BE(pos);
      const type = buf.toString('latin1', pos + 4, pos + 8);
      if (!/^[a-zA-Z0-9 ]{4}$/.test(type)) break;
      if (size === 1) {
        if (pos + 16 > buf.length) break;
        size = Number(buf.readBigUInt64BE(pos + 8));
      } else if (size === 0) {
        size = buf.length - pos;
      }
      if (size < 8 || pos + size > buf.length) break;
      pos += size;
      end = pos;
      ok = true;
      if (type === 'moov') break;
    }
    if (ok && end - start > 1024) {
      found.push({ kind: 'video', ext: '.mp4', data: buf.subarray(start, end) });
      break;
    }
    idx = buf.indexOf('ftyp', idx + 4, 'latin1');
  }
  // GIF
  const gif = buf.indexOf(Buffer.from('GIF89a', 'latin1'));
  if (gif >= 0) {
    const tail = buf.lastIndexOf(Buffer.from([0x3b]), buf.length);
    if (tail > gif) found.push({ kind: 'image', ext: '.gif', data: buf.subarray(gif, tail + 1) });
  }
  // PNG
  const png = buf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (png >= 0) {
    const iend = buf.indexOf(Buffer.from('IEND', 'latin1'), png);
    if (iend > png) found.push({ kind: 'image', ext: '.png', data: buf.subarray(png, iend + 8) });
  }
  return found;
}

/**
 * Extract playable media from a scene.pkg.
 * Returns [{ kind, ext, data }]; empty when the package only holds .tex assets.
 */
export function extractPkgMedia(buf) {
  let entries = null;
  try { entries = parsePkg(buf).entries; } catch { entries = null; }
  const picked = [];
  if (entries) {
    for (const e of entries) {
      const kind = kindOf(e.name);
      if (!kind) continue;
      const data = buf.subarray(e.offset, e.offset + e.size);
      if (data.length < 128) continue;
      picked.push({ kind, ext: path.extname(e.name).toLowerCase(), data, name: e.name });
    }
  }
  if (picked.length) {
    // Prefer a video, then a gif/png image.
    picked.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'video' ? -1 : 1));
    return picked;
  }
  return carveMedia(buf);
}

/* --------------------------------------------------------------- project -- */

/**
 * Inspect an unpacked Wallpaper Engine project folder.
 * -> { title, type, media: [{kind, file}] }  (media files already exist on disk)
 */
export function inspectProject(dir) {
  const projectFile = path.join(dir, 'project.json');
  let project = null;
  if (fs.existsSync(projectFile)) {
    try { project = JSON.parse(fs.readFileSync(projectFile, 'utf8')); } catch { project = null; }
  }
  const title = project?.title || path.basename(dir);
  const type = String(project?.type || '').toLowerCase();
  const media = [];

  if (project) {
    if (type === 'video' && project.file) {
      const f = path.join(dir, project.file);
      if (fs.existsSync(f)) media.push({ kind: 'video', file: f });
    }
    if (type === 'web' && project.file) {
      const f = path.join(dir, project.file);
      if (fs.existsSync(f)) {
        if (kindOf(f)) media.push({ kind: kindOf(f), file: f });
        else media.push({ kind: 'web', file: f });
      }
    }
  }

  const pkg = fs.existsSync(path.join(dir, 'scene.pkg')) ? path.join(dir, 'scene.pkg') : null;
  if (pkg && !media.length) {
    const buf = fs.readFileSync(pkg);
    const found = extractPkgMedia(buf);
    const outDir = path.join(dir, '__extracted');
    fs.mkdirSync(outDir, { recursive: true });
    for (const item of found) {
      const name = `media-${media.length}${item.ext}`;
      const target = path.join(outDir, name);
      fs.writeFileSync(target, item.data);
      media.push({ kind: item.kind, file: target });
    }
  }

  if (!media.length) {
    // Scene wallpapers carry their animation in .tex textures we cannot replay;
    // the project preview still makes a decent static/looping background.
    for (const name of ['preview.gif', 'preview.jpg', 'preview.png', 'preview.webp']) {
      const f = path.join(dir, name);
      if (fs.existsSync(f)) { media.push({ kind: kindOf(f), file: f, previewOnly: true }); break; }
    }
  }

  return { title, type: type || (pkg ? 'scene' : 'unknown'), media, hasProject: !!project, pkg };
}