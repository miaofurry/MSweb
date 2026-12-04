/**
 * Live API checks for the plugin engine (starts a throwaway panel).
 * main.mjs may shift away from a busy port, so we follow the URL it prints.
 * Run: node build/test_plugin_api.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeZip } from '../app/zip.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msweb-api-'));
const PORT = 18130 + Math.floor(Math.random() * 120);
let BASE = `http://127.0.0.1:${PORT}`;
const H = { 'x-csrf-token': 'local-trust', 'content-type': 'application/json' };

const child = spawn(process.execPath, [path.join(ROOT, 'app', 'main.mjs'), '--no-tray', '--no-browser', '--no-services', '--port', String(PORT)], {
  cwd: ROOT,
  env: { ...process.env, MSWEB_DATA: path.join(tmp, 'data'), MSWEB_COMPONENTS: path.join(tmp, 'components'), MSWEB_LOCAL_TRUST: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', d => { log += d.toString(); });
child.stderr.on('data', d => { log += d.toString(); });

async function waitUp(ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const m = /127\.0\.0\.1:(\d+)/.exec(log);
    if (m) BASE = `http://127.0.0.1:${m[1]}`;
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) {
        const b = await res.json();
        if (b?.data?.pid === child.pid) return true;
      }
    } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`panel did not start:\n${log}`);
}

async function j(p, opt = {}) {
  const res = await fetch(BASE + p, opt);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

let passed = 0;
async function ok(name, fn) {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
}

try {
  await waitUp();
  console.log(`  panel: ${BASE}`);

  await ok('plugin list exposes the two built-ins (disabled by default)', async () => {
    const { status, body } = await j('/api/plugins');
    assert.equal(status, 200);
    const ids = body.data.plugins.map(p => p.id);
    assert.ok(ids.includes('dynamic-bg'), ids.join(','));
    assert.ok(ids.includes('music-player'), ids.join(','));
    assert.equal(body.data.plugins.find(p => p.id === 'dynamic-bg').enabled, false);
  });

  await ok('disabled plugin API answers 404', async () => {
    const { status } = await j('/api/p/music-player/tracks');
    assert.equal(status, 404);
  });

  await ok('enable music-player mounts its routes', async () => {
    const { body } = await j('/api/plugins/music-player/enable', { method: 'POST', headers: H });
    assert.equal(body.data.plugin.enabled, true);
    const list = await j('/api/p/music-player/tracks');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data.tracks, []);
  });

  await ok('music upload + range streaming', async () => {
    const fd = new FormData();
    const wav = Buffer.alloc(44100);
    wav.write('RIFF', 0, 'latin1');
    fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'cat-paws.wav');
    const res = await fetch(`${BASE}/api/p/music-player/upload`, { method: 'POST', headers: { 'x-csrf-token': 'local-trust' }, body: fd });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    const track = body.data.tracks[0];
    assert.equal(track.title, 'cat-paws');
    assert.equal(track.ext, '.wav');

    const head = await fetch(`${BASE}${track.url}`, { headers: { range: 'bytes=0-99' } });
    assert.equal(head.status, 206);
    assert.equal(head.headers.get('content-length'), '100');
    assert.match(head.headers.get('content-range'), /^bytes 0-99\//);
    await head.arrayBuffer();
  });

  await ok('dynamic-bg import-path accepts a Wallpaper Engine project', async () => {
    await j('/api/plugins/dynamic-bg/enable', { method: 'POST', headers: H });
    const proj = path.join(tmp, 'we-proj');
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(proj, 'project.json'), JSON.stringify({ title: 'Orange Cat Loop', type: 'video', file: 'loop.webm' }));
    fs.writeFileSync(path.join(proj, 'loop.webm'), Buffer.alloc(4096, 0x22));

    const res = await j('/api/p/dynamic-bg/import-path', { method: 'POST', headers: H, body: JSON.stringify({ path: proj }) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const item = res.body.data.created;
    assert.equal(item.title, 'Orange Cat Loop');
    assert.equal(item.kind, 'video');

    const settings = await j('/api/plugins/dynamic-bg');
    assert.equal(settings.body.data.settings.activeId, item.id);

    const media = await fetch(`${BASE}/api/p/dynamic-bg/file/${item.id}`, { headers: { range: 'bytes=100-199' } });
    assert.equal(media.status, 206);
    await media.arrayBuffer();
  });

  await ok('wallpaper 404s for unknown ids', async () => {
    const res = await j('/api/p/dynamic-bg/file/nope');
    assert.equal(res.status, 404);
  });

  await ok('plugin client assets are served', async () => {
    const res = await fetch(`${BASE}/plugin/dynamic-bg/web/client.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /javascript/);
    assert.match(await res.text(), /export async function renderSettings/);
  });

  await ok('asset traversal is blocked', async () => {
    const res = await fetch(`${BASE}/plugin/dynamic-bg/../../../app/store.mjs`);
    assert.ok(res.status === 403 || res.status === 404, String(res.status));
  });

  await ok('install plugin from zip, then uninstall', async () => {
    const zipPath = path.join(tmp, 'demo-plugin.zip');
    writeZip(zipPath, [
      { name: 'plugin.json', data: Buffer.from(JSON.stringify({ id: 'demo-plug', name: '示例插件', version: '1.0.0', description: 'test' })) },
      { name: 'web/client.js', data: Buffer.from('export function mount(){}') },
    ]);
    const fd = new FormData();
    fd.append('file', new Blob([fs.readFileSync(zipPath)], { type: 'application/zip' }), 'demo-plugin.zip');
    const res = await fetch(`${BASE}/api/plugins/install`, { method: 'POST', headers: { 'x-csrf-token': 'local-trust' }, body: fd });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.ok(body.data.plugins.some(p => p.id === 'demo-plug'));

    const del = await j('/api/plugins/demo-plug', { method: 'DELETE', headers: H });
    assert.equal(del.status, 200);
    const after = await j('/api/plugins');
    assert.ok(!after.body.data.plugins.some(p => p.id === 'demo-plug'));
  });

  await ok('built-in plugins cannot be removed', async () => {
    const res = await j('/api/plugins/music-player', { method: 'DELETE', headers: H });
    assert.equal(res.status, 400);
  });

  await ok('disabling a plugin takes its API offline', async () => {
    await j('/api/plugins/music-player/disable', { method: 'POST', headers: H });
    const res = await j('/api/p/music-player/tracks');
    assert.equal(res.status, 404);
  });

  console.log(`\n${passed} API checks passed\n`);
} catch (err) {
  console.error('\nFAILED:', err.message);
  console.error(log.split('\n').slice(-40).join('\n'));
  process.exitCode = 1;
} finally {
  child.kill();
  await new Promise(r => setTimeout(r, 800));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* windows lock */ }
}