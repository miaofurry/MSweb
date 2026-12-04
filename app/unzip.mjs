// Minimal ZIP reader: enough for plugin packages (stored + deflate entries).
// Node ships zlib but no unzip, so we walk the central directory ourselves.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

function findEocd(buf) {
  const min = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}

export function readZipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('不是有效的 zip 文件');
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error('不是有效的 zip 文件（缺少目录尾部）');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (!p || p >= buf.length) throw new Error('zip 目录偏移异常');
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== SIG_CEN) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const rawSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
    entries.push({ name, method, compSize, rawSize, localOff });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntryData(buf, entry) {
  const off = entry.localOff;
  if (buf.readUInt32LE(off) !== SIG_LOC) throw new Error(`zip 条目损坏: ${entry.name}`);
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const start = off + 30 + nameLen + extraLen;
  const data = buf.slice(start, start + entry.compSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return zlib.inflateRawSync(data);
  throw new Error(`不支持的压缩方式 ${entry.method}: ${entry.name}`);
}

function safeJoin(root, rel) {
  const clean = path.posix.normalize(rel).replace(/^\.+?\/+/, '');
  if (!clean || clean.startsWith('..') || path.isAbsolute(clean)) return null;
  const target = path.join(root, ...clean.split('/'));
  const norm = path.resolve(target);
  if (norm !== path.resolve(root) && !norm.startsWith(path.resolve(root) + path.sep)) return null;
  return norm;
}

/** Extract archive content into `dest`. Returns list of written relative paths. */
export function extractZip(buffer, dest) {
  const entries = readZipEntries(buffer);
  const written = [];
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of entries) {
    const rel = entry.name.replace(/\/+$/, '');
    if (!rel) continue;
    const target = safeJoin(dest, rel);
    if (!target) continue;
    if (entry.name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, readEntryData(buffer, entry));
    written.push(rel);
  }
  return written;
}

export function isZipFile(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    return head[0] === 0x50 && head[1] === 0x4b;
  } catch { return false; }
}