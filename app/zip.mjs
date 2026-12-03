/**
 * Minimal ZIP reader/writer (deflate + stored), used by the file manager, the
 * site backups and the AI snapshot tooling. Keeping it in-process means zip
 * works on a bare Windows box with no 7-Zip / PowerShell dependency.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/* ------------------------------------------------------------------- crc32 */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

export function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

/* -------------------------------------------------------------- dos time */

function dosTime(date) {
  const d = date instanceof Date ? date : new Date();
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f);
  const day = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, day };
}

/* ---------------------------------------------------------------- writer */

/**
 * @param {string} outPath
 * @param {Array<{name:string, data?:Buffer, file?:string, mtime?:Date}>} entries
 */
export function writeZip(outPath, entries) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const data = entry.data ?? (entry.file ? fs.readFileSync(entry.file) : Buffer.alloc(0));
    const isDir = entry.name.endsWith('/');
    const compressed = isDir || data.length === 0 ? Buffer.alloc(0) : zlib.deflateRawSync(data, { level: 6 });
    const method = isDir || data.length === 0 ? 0 : 8;
    const payload = method === 8 ? compressed : data;
    const crc = crc32(data);
    const { time, day } = dosTime(entry.mtime || new Date());

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, nameBuf, payload);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(day, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(isDir ? 0x10 : 0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.concat([...chunks, centralBuf, eocd]));
  return { path: outPath, entries: entries.length, size: fs.statSync(outPath).size };
}

/* ---------------------------------------------------------------- reader */

export function readZip(zipPath) {
  const stat = fs.statSync(zipPath);
  const fd = fs.openSync(zipPath, 'r');
  try {
    const tailLen = Math.min(stat.size, 66_000);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, stat.size - tailLen);
    let eocdPos = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocdPos = i; break; }
    }
    if (eocdPos < 0) throw new Error('not a zip file');
    const count = tail.readUInt16LE(eocdPos + 10);
    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);

    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOffset);

    const entries = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10);
      const time = cd.readUInt16LE(p + 12);
      const day = cd.readUInt16LE(p + 14);
      const crc = cd.readUInt32LE(p + 16);
      const compSize = cd.readUInt32LE(p + 20);
      const size = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      entries.push({
        name,
        method,
        crc,
        compSize,
        size,
        localOffset,
        isDir: name.endsWith('/'),
        mtime: dosToDate(day, time),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }

    return {
      entries,
      /** Extract one entry to memory. */
      read(name) {
        const entry = entries.find(e => e.name === name);
        if (!entry) throw new Error(`entry not found: ${name}`);
        // Open/close per call so the archive handle can be closed eagerly above.
        const readFd = fs.openSync(zipPath, 'r');
        try {
          const header = Buffer.alloc(30);
          fs.readSync(readFd, header, 0, 30, entry.localOffset);
          if (header.readUInt32LE(0) !== 0x04034b50) throw new Error('corrupt local header');
          const nameLen = header.readUInt16LE(26);
          const extraLen = header.readUInt16LE(28);
          const dataStart = entry.localOffset + 30 + nameLen + extraLen;
          const raw = Buffer.alloc(entry.compSize);
          if (entry.compSize) fs.readSync(readFd, raw, 0, entry.compSize, dataStart);
          if (entry.method === 0) return raw;
          if (entry.method === 8) return zlib.inflateRawSync(raw);
          throw new Error(`unsupported compression method ${entry.method}`);
        } finally {
          fs.closeSync(readFd);
        }
      },
      /** Extract everything below a target directory (jail enforced by caller). */
      extractAll(targetDir, { stripRoot = false, onEntry } = {}) {
        let topRoot = '';
        if (stripRoot) {
          const roots = new Set(entries.map(e => e.name.split('/')[0]));
          if (roots.size === 1) topRoot = [...roots][0] + '/';
        }
        const written = [];
        for (const entry of entries) {
          let rel = entry.name;
          if (topRoot && rel.startsWith(topRoot)) rel = rel.slice(topRoot.length);
          if (!rel) continue;
          const resolved = path.resolve(targetDir, rel);
          if (!resolved.startsWith(path.resolve(targetDir))) throw new Error(`zip entry escapes target: ${entry.name}`);
          if (entry.isDir) { fs.mkdirSync(resolved, { recursive: true }); continue; }
          fs.mkdirSync(path.dirname(resolved), { recursive: true });
          fs.writeFileSync(resolved, this.read(entry.name));
          written.push(rel);
          onEntry?.(rel);
        }
        return written;
      },
    };
  } finally {
    fs.closeSync(fd);
  }
}

function dosToDate(day, time) {
  const year = 1980 + ((day >> 9) & 0x7f);
  const month = ((day >> 5) & 0x0f) - 1;
  const date = day & 0x1f;
  const hours = (time >> 11) & 0x1f;
  const minutes = (time >> 5) & 0x3f;
  const seconds = (time & 0x1f) * 2;
  return new Date(year, month, date, hours, minutes, seconds);
}

/** Collect files under a directory into zip entries. */
export function collectEntries(rootDir, { skip = () => false, prefix = '' } = {}) {
  // Normalise the prefix so callers can pass "folder" or "folder/" and get the
  // same archive layout ("folder/…", never "folderfile").
  if (prefix && !prefix.endsWith('/')) prefix += '/';
  const entries = [];
  const walk = (dir, rel) => {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      const abs = path.join(dir, item.name);
      const relPath = rel ? `${rel}/${item.name}` : item.name;
      if (skip(relPath, item)) continue;
      if (item.isDirectory()) {
        entries.push({ name: `${prefix}${relPath}/`, data: Buffer.alloc(0) });
        walk(abs, relPath);
      } else if (item.isFile()) {
        let stat;
        try { stat = fs.statSync(abs); } catch { continue; }
        if (stat.size > 512 * 1024 * 1024) continue; // skip absurdly large files
        entries.push({ name: `${prefix}${relPath}`, file: abs, mtime: stat.mtime });
      }
    }
  };
  walk(rootDir, '');
  return entries;
}

export default { writeZip, readZip, collectEntries, crc32 };
