/**
 * Plugin engine + Wallpaper Engine container checks.
 * Run: node build/test_plugins.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePkg, extractPkgMedia, carveMedia, inspectProject } from '../plugins/dynamic-bg/we.mjs';
import { extractZip } from '../app/unzip.mjs';
import { writeZip } from '../app/zip.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msweb-plug-'));
let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

/* ------------------------------------------------- synthetic mp4 / gif --- */

function fakeMp4(size = 4096) {
  // ftyp box + mdat box, padded so carveMedia sees something plausible.
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write('ftypisom', 4, 'latin1');
  const mdatBody = Buffer.alloc(size, 0x11);
  const mdat = Buffer.alloc(8 + mdatBody.length);
  mdat.writeUInt32BE(mdat.length, 0);
  mdat.write('mdat', 4, 'latin1');
  mdatBody.copy(mdat, 8);
  const moov = Buffer.alloc(8);
  moov.writeUInt32BE(8, 0);
  moov.write('moov', 4, 'latin1');
  return Buffer.concat([ftyp, mdat, moov]);
}

const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.alloc(600, 7), Buffer.from([0x3b])]);

function buildPkg(version, entries) {
  // entries: [{name, data}]
  const payload = [];
  let cursor = 0;
  const placed = entries.map(e => {
    const item = { name: e.name, data: e.data, offset: 0 };
    payload.push(item);
    return item;
  });
  const headerSize = 12 + placed.reduce((n, e) => n + Buffer.byteLength(e.name) + 1 + (version <= 1 ? 8 : 4), 0);
  cursor = headerSize;
  for (const e of placed) { e.offset = cursor; cursor += e.data.length; }

  const parts = [Buffer.alloc(12)];
  parts[0].write('PKGV', 0, 'latin1');
  parts[0].write(String(version).padStart(4, '0'), 4, 'latin1');
  parts[0].writeUInt32LE(placed.length, 8);
  for (const e of placed) {
    parts.push(Buffer.from(e.name + '\0', 'utf8'));
    const tail = Buffer.alloc(version <= 1 ? 8 : 4);
    tail.writeUInt32LE(e.offset, 0);
    if (version <= 1) tail.writeUInt32LE(e.data.length, 4);
    parts.push(tail);
  }
  for (const e of placed) parts.push(e.data);
  return Buffer.concat(parts);
}

/* ----------------------------------------------------------------- tests -- */

console.log('\n[pkg]');
ok('v1 parses names/offsets/sizes', () => {
  const buf = buildPkg(1, [
    { name: 'scene.json', data: Buffer.from('{"a":1}') },
    { name: 'materials/clip.mp4', data: fakeMp4() },
  ]);
  const { version, entries } = parsePkg(buf);
  assert.equal(version, 1);
  const mp4 = entries.find(e => e.name.endsWith('.mp4'));
  assert.ok(mp4 && mp4.size === fakeMp4().length);
});

ok('v2 derives sizes from offsets', () => {
  const buf = buildPkg(2, [
    { name: 'a/scene.json', data: Buffer.from('{"b":2}') },
    { name: 'a/preview.gif', data: GIF },
  ]);
  const { entries } = parsePkg(buf);
  const gif = entries.find(e => e.name.endsWith('.gif'));
  assert.ok(gif && gif.size === GIF.length);
});

ok('v3 also parses', () => {
  const buf = buildPkg(3, [{ name: 'x/video.mp4', data: fakeMp4(2048) }]);
  assert.equal(parsePkg(buf).entries.length, 1);
});

ok('garbage is rejected', () => {
  assert.throws(() => parsePkg(Buffer.from('not a pkg at all')));
});

ok('extractPkgMedia pulls the video out', () => {
  const buf = buildPkg(2, [
    { name: 'scene.json', data: Buffer.from('{}') },
    { name: 'video/loop.mp4', data: fakeMp4(8192) },
    { name: 'textures/a.tex', data: Buffer.alloc(200, 2) },
  ]);
  const media = extractPkgMedia(buf);
  assert.equal(media.length, 1);
  assert.equal(media[0].kind, 'video');
  assert.ok(media[0].data.length > 4096);
});

ok('carveMedia finds an mp4 without a directory', () => {
  const media = carveMedia(Buffer.concat([Buffer.alloc(64, 0xaa), fakeMp4(3000)]));
  assert.equal(media[0].kind, 'video');
});

ok('carveMedia finds a gif', () => {
  const media = carveMedia(Buffer.concat([Buffer.alloc(32, 3), GIF]));
  assert.ok(media.some(m => m.kind === 'image'));
});

/* ------------------------------------------------------------- projects -- */

console.log('\n[project]');
ok('video project maps project.json -> file', () => {
  const dir = path.join(tmp, 'proj-video');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'Neon Cat', type: 'video', file: 'loop.webm' }));
  fs.writeFileSync(path.join(dir, 'loop.webm'), fakeMp4(1024));
  const info = inspectProject(dir);
  assert.equal(info.title, 'Neon Cat');
  assert.equal(info.media[0].kind, 'video');
});

ok('scene project falls back to preview when pkg has no media', () => {
  const dir = path.join(tmp, 'proj-scene');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'Scene', type: 'scene', file: 'scene.json' }));
  fs.writeFileSync(path.join(dir, 'scene.pkg'), buildPkg(2, [{ name: 'textures/wall.tex', data: Buffer.alloc(400, 9) }]));
  fs.writeFileSync(path.join(dir, 'preview.gif'), GIF);
  const info = inspectProject(dir);
  assert.equal(info.media.length, 1);
  assert.equal(info.media[0].previewOnly, true);
});

ok('scene project extracts the embedded video', () => {
  const dir = path.join(tmp, 'proj-scene2');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'Clip', type: 'scene', file: 'scene.json' }));
  fs.writeFileSync(path.join(dir, 'scene.pkg'), buildPkg(2, [{ name: 'video/loop.mp4', data: fakeMp4(5000) }]));
  const info = inspectProject(dir);
  assert.equal(info.media[0].kind, 'video');
  assert.ok(info.media[0].file.endsWith('.mp4'));
});

/* ---------------------------------------------------------------- zip ---- */

console.log('\n[zip]');
ok('extractZip round-trips what writeZip produced', () => {
  const src = path.join(tmp, 'zsrc');
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'plugin.json'), JSON.stringify({ id: 'demo', name: 'Demo' }));
  fs.writeFileSync(path.join(src, 'web', 'client.js'), 'export const a = 1;\n');
  const zipPath = path.join(tmp, 'demo.zip');
  writeZip(zipPath, [{ name: 'plugin.json', data: fs.readFileSync(path.join(src, 'plugin.json')) },
    { name: 'web/client.js', data: fs.readFileSync(path.join(src, 'web', 'client.js')) }]);
  const out = path.join(tmp, 'zout');
  const files = extractZip(fs.readFileSync(zipPath), out);
  assert.deepEqual(files.sort(), ['plugin.json', 'web/client.js']);
  assert.match(fs.readFileSync(path.join(out, 'web', 'client.js'), 'utf8'), /export const a/);
});

ok('zip slip paths are clamped inside the target', () => {
  const zipPath = path.join(tmp, 'evil.zip');
  writeZip(zipPath, [{ name: '../escape.txt', data: Buffer.from('x') }]);
  const out = path.join(tmp, 'zout-evil');
  const files = extractZip(fs.readFileSync(zipPath), out);
  assert.equal(files.length, 1);
  assert.ok(!fs.existsSync(path.join(tmp, 'escape.txt')));
  assert.ok(fs.existsSync(path.join(out, 'escape.txt')));
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} checks passed\n`);