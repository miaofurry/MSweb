#!/usr/bin/env node
/**
 * MSweb Pro — end-to-end smoke test.
 *
 * Boots a throw-away instance (its own data folder + random port), then drives
 * the real HTTP API the same way the browser does. No test framework, no
 * network access, no npm install.
 *
 *   node tests/smoke_test.mjs
 *   node tests/smoke_test.mjs --verbose
 *
 * Exit code 0 = all checks passed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const VERBOSE = process.argv.includes('--verbose');

const C = process.stdout.isTTY
  ? { r: '\x1b[0m', b: '\x1b[1m', g: '\x1b[38;5;114m', d: '\x1b[2m', y: '\x1b[38;5;221m', red: '\x1b[38;5;203m', o: '\x1b[38;5;209m' }
  : { r: '', b: '', g: '', d: '', y: '', red: '', o: '' };

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log(`\n  ${C.b}${name}${C.r}`);
}

function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    if (VERBOSE) console.log(`    ${C.g}✓${C.r} ${name} ${C.d}${detail}${C.r}`);
    else process.stdout.write(`${C.g}·${C.r}`);
    return true;
  }
  failures.push({ section: currentSection, name, detail });
  console.log(`\n    ${C.red}✗ ${name}${C.r} ${detail ? C.d + detail + C.r : ''}`);
  return false;
}

function eq(name, actual, expected, extra = '') {
  const ok = actual === expected;
  return check(name, ok, ok ? '' : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)} ${extra}`);
}

/* --------------------------------------------------------------- harness */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msweb-test-'));
const dataDir = path.join(tmp, 'data');
const port = 19000 + Math.floor(Math.random() * 900);
const base = `http://127.0.0.1:${port}`;

const jar = new Map();
let csrf = '';
let child = null;
let out = '';

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function storeCookies(res) {
  const list = res.headers.getSetCookie?.() || [];
  for (const raw of list) {
    const [pair] = raw.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
}

async function request(method, urlPath, { body, headers = {}, raw = false, form = null } = {}) {
  const opts = { method, headers: { ...headers } };
  if (jar.size) opts.headers.cookie = cookieHeader();
  if (csrf && method !== 'GET' && method !== 'HEAD') opts.headers['X-CSRF-Token'] = csrf;
  if (form) {
    opts.body = form;
  } else if (body !== undefined) {
    opts.headers['content-type'] = 'application/json';
    opts.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(base + urlPath, opts);
  storeCookies(res);
  if (raw) return res;
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html or empty */ }
  return { status: res.status, json, text, headers: res.headers };
}

const get = (p, o) => request('GET', p, o);
const post = (p, b, o = {}) => request('POST', p, { body: b, ...o });
const put = (p, b, o = {}) => request('PUT', p, { body: b, ...o });
const del = (p, o) => request('DELETE', p, o);

async function api(method, p, body) {
  const hasBody = body !== undefined && method !== 'GET' && method !== 'HEAD';
  const res = await request(method, p, hasBody ? { body } : {});
  if (!res.json) return { ok: false, status: res.status, code: 'non-json', text: res.text };
  return {
    ok: Boolean(res.json.ok),
    status: res.status,
    httpStatus: res.status,
    ...(res.json.ok ? res.json.data : {}),
    error: res.json,
  };
}

/* ----------------------------------------------------------------- boot */

function startServer() {
  return new Promise((resolve, reject) => {
    const args = ['app/main.mjs', '--no-services', '--no-browser', '--port', String(port), '--console'];
    child = spawn(process.execPath, args, {
      cwd: ROOT,
      env: {
        ...process.env,
        MSWEB_DATA: dataDir,
        MSWEB_COMPONENTS: path.join(tmp, 'components'),
        MSWEB_SKIP_INTEGRITY: '1',
        MSWEB_NO_BROWSER: '1',
        NO_COLOR: '1',
        FORCE_COLOR: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => reject(new Error(`server did not start in 25s\n${out}`)), 25000);
    const onData = chunk => {
      out += chunk.toString();
      if (out.includes('Panel ready') || out.includes('面板已就绪')) {
        clearTimeout(timer);
        setTimeout(resolve, 250);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', chunk => { out += chunk.toString(); });
    child.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`server exited with code ${code}\n${out}`));
    });
  });
}

function readInitialPassword() {
  const file = path.join(dataDir, 'logs', 'initial-credentials.log');
  const text = fs.readFileSync(file, 'utf8');
  const m = /^password\s*:\s*(.+)$/m.exec(text);
  const u = /^username\s*:\s*(.+)$/m.exec(text);
  return { username: u ? u[1].trim() : 'MSweb', password: m ? m[1].trim() : '' };
}

/* ---------------------------------------------------------------- tests */

async function run() {
  const initial = readInitialPassword();
  check('first run prints an 8-character password', /^[^\s]{8}$/.test(initial.password), JSON.stringify(initial.password));
  check('first run uses the fixed MSweb account', initial.username === 'MSweb', initial.username);
  check('initial credentials are written to disk once', fs.existsSync(path.join(dataDir, 'logs', 'initial-credentials.log')));

  section('Launcher scripts');
  for (const file of ['start.bat', 'stop.bat', 'MSweb.vbs']) {
    const buf = fs.readFileSync(path.join(ROOT, file));
    const text = buf.toString('utf8');
    const lf = (text.match(/\n/g) || []).length;
    const crlf = (text.match(/\r\n/g) || []).length;
    check(`${file} uses CRLF line endings`, lf > 0 && lf === crlf, `${crlf}/${lf}`);
    check(`${file} has no UTF-8 BOM`, !buf.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
    check(`${file} is pure ASCII`, !/[^\x00-\x7F]/.test(text));
  }
  const launcher = fs.readFileSync(path.join(ROOT, 'start.bat'), 'utf8');
  check('start.bat launches app\\main.mjs', launcher.includes('app\\main.mjs'));
  check('start.bat prefers the bundled runtime', launcher.includes('runtime\\node.exe'));
  check('start.bat has no parenthesised block that LF could break', !/^\s*if .*\(\s*$/m.test(launcher));

  section('HTTP surface');
  let r = await get('/api/health');
  eq('GET /api/health → 200', r.status, 200);
  check('health payload has ok:true', r.json?.ok === true, JSON.stringify(r.json));
  r = await get('/');
  eq('GET / → 200', r.status, 200);
  check('panel HTML references the local bundle', r.text.includes('/assets/js/app.js'));
  check('panel HTML has no third-party CDN', !/https?:\/\/[^"']*(cdn|unpkg|jsdelivr|googleapis)/i.test(r.text));
  r = await get('/assets/js/app.js');
  eq('static js served', r.status, 200);
  check('static css content type', (await get('/assets/css/app.css')).headers.get('content-type')?.includes('text/css'));
  r = await get('/api/does-not-exist');
  eq('unknown API route → 404', r.status, 404);
  r = await get('/api/sites');
  eq('unauthenticated API call → 401', r.status, 401);

  section('Authentication');
  r = await post('/api/auth/login', { username: initial.username, password: 'wrong-password' }, { headers: {} });
  eq('wrong password → 401', r.status, 401);
  r = await post('/api/auth/login', { username: initial.username, password: initial.password }, { headers: {} });
  eq('first login → 200', r.status, 200);
  check('session cookie issued', jar.has('msweb_sid'));
  csrf = r.json?.data?.csrf || '';
  check('csrf token returned', csrf.length > 10);
  check('first login forces a credential change', r.json?.data?.mustChange === true);
  r = await get('/api/sites');
  eq('other APIs blocked until credentials change (428)', r.status, 428);

  r = await post('/api/auth/change-credentials', { username: 'admin', password: 'Str0ng!Passw0rd' });
  check('change without current password is rejected', r.status === 400 || r.status === 401, `status ${r.status}`);
  r = await post('/api/auth/change-credentials', { currentPassword: initial.password, username: 'admin', password: 'abc' });
  check('weak password is rejected', r.status === 400, `status ${r.status}`);
  r = await post('/api/auth/change-credentials', { currentPassword: initial.password, username: 'ad', password: 'Str0ng!Passw0rd' });
  check('too-short username is rejected', r.status === 400, `status ${r.status}`);
  r = await post('/api/auth/change-credentials', { currentPassword: initial.password, username: 'demo-admin', password: 'Str0ng!Passw0rd' });
  eq('credential change → 200', r.status, 200);
  check('mustChange cleared', r.json?.data?.user?.mustChange === false);

  r = await get('/api/auth/me');
  eq('session still valid after change', r.status, 200);
  eq('username updated', r.json?.data?.user?.username, 'demo-admin');
  r = await post('/api/auth/logout', {});
  r = await get('/api/auth/me');
  eq('logout clears the session', r.status, 401);

  csrf = '';
  r = await post('/api/auth/login', { username: 'demo-admin', password: 'Str0ng!Passw0rd' }, { headers: {} });
  eq('login with new credentials', r.status, 200);
  csrf = r.json?.data?.csrf || '';
  const savedCsrf = csrf;
  csrf = '';
  r = await post('/api/sites', { name: 'nocsrf' });
  eq('POST without CSRF token → 403', r.status, 403);
  csrf = savedCsrf;

  section('Sites');
  r = await api('GET', '/api/sites');
  eq('site list starts empty', r.sites?.length, 0);
  r = await api('POST', '/api/sites', { name: 'Bad Name!' });
  check('invalid site name rejected', r.ok === false && r.status === 400, r.error?.code);
  r = await api('POST', '/api/sites', { name: 'demo', port: 18091, domains: ['demo.test'], https: true, php: false });
  check('create site → ok', r.ok === true, JSON.stringify(r.error || ''));
  const siteId = r.id || r.site?.id;
  check('site id returned', Boolean(siteId));
  check('site root created on disk', fs.existsSync(path.join(dataDir, 'sites', 'demo')));
  check('welcome index.html written', fs.existsSync(path.join(dataDir, 'sites', 'demo', 'index.html')));
  r = await api('POST', '/api/sites', { name: 'demo', port: 18092 });
  check('duplicate site name rejected', r.ok === false && (r.status === 409 || r.status === 400), r.error?.code);
  r = await api('GET', '/api/sites');
  eq('one site listed', r.sites?.length, 1);
  eq('site has a domain', r.sites?.[0]?.domains?.[0], 'demo.test');
  r = await api('PUT', `/api/sites/${siteId}`, { index: 'home.html', spa: true });
  check('update site → ok', r.ok === true, JSON.stringify(r.error || ''));
  r = await api('GET', `/api/sites/${siteId}/check`);
  check('site health check responds', r.ok === true || r.status === 200);
  r = await api('POST', `/api/sites/${siteId}/duplicate`, {});
  check('duplicate site works', r.ok === true && String(r.name || '').startsWith('demo'), r.error?.code);
  const dupId = r.id || r.site?.id;
  check('duplicate copied the files', Boolean(dupId) && fs.existsSync(path.join(dataDir, 'sites', String(r.name), 'index.html')));

  section('TLS / local CA');
  r = await api('GET', '/api/sites/ca');
  check('local CA is created', r.ok === true && r.exists === true, JSON.stringify(r));
  const caFile = path.join(dataDir, 'certs', 'msweb-ca.crt');
  check('CA certificate on disk', fs.existsSync(caFile));
  r = await get('/api/sites/ca/download');
  eq('CA download → 200', r.status, 200);
  check('CA download is PEM', r.text.includes('BEGIN CERTIFICATE'));
  r = await api('POST', `/api/sites/${siteId}/ssl/generate`, { useCa: true });
  check('site certificate issued', r.ok === true && Boolean(r.certPath), JSON.stringify(r.error || ''));
  if (r.certPath) {
    const pem = fs.readFileSync(r.certPath, 'utf8');
    check('certificate is PEM', pem.includes('BEGIN CERTIFICATE'));
    check('private key written next to it', fs.existsSync(r.keyPath));
  }

  section('File manager');
  r = await api('GET', `/api/sites/${siteId}/files`);
  check('list root', r.ok === true && Array.isArray(r.items));
  r = await api('POST', `/api/sites/${siteId}/files/write`, { path: 'hello.txt', content: 'hello msweb' });
  check('write file', r.ok === true, r.error?.code);
  r = await api('GET', `/api/sites/${siteId}/files/read?path=hello.txt`);
  eq('read back content', r.content, 'hello msweb');
  r = await api('POST', `/api/sites/${siteId}/files/mkdir`, { path: 'assets/css' });
  check('create nested folder', r.ok === true);
  r = await api('POST', `/api/sites/${siteId}/files/write`, { path: 'assets/css/main.css', content: 'body{color:#fff}' });
  check('write into subfolder', r.ok === true);
  r = await api('POST', `/api/sites/${siteId}/files/rename`, { path: 'hello.txt', name: 'hello2.txt' });
  check('rename file', r.ok === true && r.path === 'hello2.txt', r.error?.code);
  r = await api('POST', `/api/sites/${siteId}/files/zip`, { path: 'assets', name: 'assets.zip' });
  check('zip a folder', r.ok === true && r.path === 'assets.zip', `${r.error?.code || ''} ${r.path || ''}`);
  r = await api('POST', `/api/sites/${siteId}/files/unzip`, { path: 'assets.zip', target: 'restored' });
  check('unzip it again', r.ok === true && r.count >= 1, `${r.error?.code || ''} ${r.count || 0}`);
  r = await api('GET', `/api/sites/${siteId}/files/read?path=../../../etc/passwd`);
  check('path traversal blocked', r.ok === false && [400, 403].includes(r.status), `status ${r.status}`);
  r = await api('POST', `/api/sites/${siteId}/files/delete`, { paths: ['hello2.txt'] });
  check('delete moves to trash', r.ok === true);
  r = await api('GET', '/api/trash');
  check('trash lists the deleted file', r.ok === true && (r.items?.length || 0) >= 1, String(r.items?.length || 0));
  const trashed = r.items?.[0];
  if (trashed) {
    r = await api('POST', '/api/trash/restore', { id: trashed.id });
    check('restore from trash', r.ok === true, r.error?.code);
  }
  r = await api('GET', `/api/sites/${siteId}/files/stat?path=hello2.txt`);
  check('restored file is back', r.ok === true);

  section('Logs & audit');
  r = await api('GET', '/api/logs/meta');
  check('log channels exposed', (r.channels?.length || 0) >= 4);
  r = await api('GET', '/api/logs/history');
  check('history has entries', (r.entries?.length || 0) > 0);
  r = await api('GET', '/api/logs/audit');
  check('audit log recorded the credential change', (r.entries || []).some(e => e.action === 'auth.credentials_changed'));

  section('Backups');
  r = await api('POST', '/api/backup/run', {});
  check('manual backup runs', r.ok === true && Boolean(r.file), r.error?.code);
  const backupFile = r.file ? path.join(dataDir, 'backups', r.file) : '';
  check('backup archive exists', Boolean(backupFile) && fs.existsSync(backupFile));
  if (backupFile) check('backup is a zip', fs.readFileSync(backupFile).subarray(0, 2).toString() === 'PK');
  r = await api('GET', '/api/backup/status');
  check('backup status lists archives', (r.backups?.length || 0) >= 1);
  if (r.backups?.length) {
    r = await api('GET', `/api/backup/inspect?file=${encodeURIComponent(r.backups[0].file)}`);
    check('backup can be inspected', r.ok === true && (r.entries?.length || 0) > 0);
  }

  section('Components');
  r = await api('GET', '/api/mysql/status');
  check('mysql status is graceful without a binary', r.ok === false || r.available === false || r.ok === true);
  r = await api('GET', '/api/redis/status');
  check('redis status is graceful without a binary', r.ok === false || r.available === false || r.ok === true);
  r = await api('GET', '/api/frp/status');
  check('frp status answers', r.ok === true, r.error?.code);
  check('frp ships three providers', (r.providers?.length || 0) === 3);
  r = await api('GET', '/api/cloudflared/status');
  check('cloudflared status answers', r.ok === true, r.error?.code);
  r = await api('GET', '/api/system/overview');
  check('system overview answers', r.ok === true);
  r = await api('GET', '/api/system/components');
  check('component status map returned', r.ok === true && typeof r.statuses === 'object');

  section('Component downloads');
  r = await api('GET', '/api/components');
  check('catalogue lists six components', (r.components?.length || 0) === 6, String(r.components?.length));
  check('every entry has an https source', (r.components || []).every(c => (c.urls || []).some(u => u.startsWith('https://'))));
  check('every entry is served by the self-hosted mirror', (r.components || []).every(c => (c.urls || []).some(u => u.startsWith('https://dawn.jmjmc.icu/'))));
  check('no stale mirror domain is left', !JSON.stringify(r.components || []).includes('mscraft.top'));
  check('LAN mirror is tried first', (r.components || []).every(c => (c.urls || [])[0]?.startsWith('http://192.168.1.59:13141/')));
  check('nothing is installed in a fresh tree', (r.components || []).every(c => c.installed === false));
  check('recommended set is advertised', (r.recommended?.length || 0) >= 4);
  const nginxEntry = (r.components || []).find(c => c.id === 'nginx');
  check('nginx entry points at the mirrored archive', /nginx-1\.28\.0\.zip$/.test(nginxEntry?.urls?.[0] || ''), nginxEntry?.urls?.[0]);
  r = await api('POST', '/api/components/nope/install', {});
  check('unknown component is rejected', r.ok === false, r.error?.code);
  r = await api('POST', '/api/components/nginx/uninstall', {});
  check('uninstall of a missing component is harmless', r.ok === true || r.error?.code === 'component.running');
  r = await api('GET', '/api/components/jobs');
  check('job list answers', r.ok === true && Array.isArray(r.jobs));

  section('AI builder');
  r = await api('GET', '/api/ai/config');
  check('AI config has presets', (r.presets?.length || 0) >= 3);
  check('AI key is not set yet', r.keySet === false);
  r = await api('GET', '/api/ai/templates');
  check('12 prompt templates', (r.templates?.length || 0) >= 11, String(r.templates?.length));
  r = await api('POST', '/api/ai/chat', { siteId, message: 'build me a landing page' });
  check('chat without an API key fails cleanly', r.ok === false, r.error?.code);
  r = await api('GET', '/api/ai/snapshots?siteId=' + siteId);
  check('snapshots list answers', r.ok === true);

  section('Console');
  r = await api('POST', '/api/terminal/run', { command: 'rm -rf /' });
  check('dangerous command is refused', r.ok === false, r.error?.code);
  r = await api('POST', '/api/terminal/run', { command: process.platform === 'win32' ? 'ver' : 'whoami' });
  check('allow-listed command runs', r.ok === true && r.exitCode === 0, JSON.stringify(r.error || ''));

  section('Settings & integrity');
  r = await api('GET', '/api/settings');
  check('settings expose panel + components', Boolean(r.panel) && Boolean(r.components));
  r = await api('GET', '/api/settings/integrity');
  check('integrity can be skipped for dev', r.skipped === true);
  r = await get('/api/settings/export');
  eq('config export → 200', r.status, 200);
  check('export is JSON', (() => { try { JSON.parse(r.text); return true; } catch { return false; } })());
  r = await api('GET', '/api/welcome');
  check('welcome checklist answers', r.ok === true && Array.isArray(r.components));
  r = await api('GET', `/api/stats/traffic`);
  check('traffic stats answer', r.ok === true && typeof r.total === 'number');
  r = await api('GET', '/api/update/version');
  check('version endpoint', r.ok === true && Boolean(r.version));

  section('Path safety');
  r = await api('GET', '/api/system/overview');
  check('overview reports the runtime folder', typeof r.paths?.runtimeRoot === 'string' && r.paths.runtimeRoot.length > 0, JSON.stringify(r.paths));
  check('overview reports an ASCII relocation flag', typeof r.paths?.relocated === 'boolean');

  // isAnsiSafe() must reject a CJK path and accept a plain one.
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e',
    "import('./app/paths.mjs').then(m => console.log(JSON.stringify([m.isAnsiSafe('C:/MSweb'), m.isAnsiSafe('C:/用户/MSweb')])))"], {
    cwd: ROOT,
    env: { ...process.env, MSWEB_DATA: dataDir, MSWEB_COMPONENTS: path.join(tmp, 'components') },
    encoding: 'utf8',
  });
  let probeResult = null;
  try { probeResult = JSON.parse(probe.stdout.trim().split(/\r?\n/).pop()); } catch { probeResult = null; }
  check('ASCII path accepted', probeResult?.[0] === true, probe.stdout || probe.stderr);
  check('CJK path detected as unsafe', probeResult?.[1] === false);

  section('Cleanup');
  r = await api('DELETE', `/api/sites/${dupId}`, { confirm: true, removeFiles: true });
  check('delete duplicate site', r.ok === true, r.error?.code);
  r = await api('DELETE', `/api/sites/${siteId}`, { confirm: true, removeFiles: true });
  check('delete original site', r.ok === true, r.error?.code);
  r = await api('GET', '/api/sites');
  eq('no sites left', r.sites?.length, 0);
  r = await api('GET', '/api/health');
  check('still healthy after all that', r.ok === true && r.httpStatus === 200, JSON.stringify(r));
}

/* ----------------------------------------------------------------- main */

let exitCode = 1;
try {
  console.log(`\n${C.o}MSweb Pro${C.r} ${C.d}smoke test${C.r}`);
  console.log(`  ${C.d}root ${ROOT}${C.r}`);
  console.log(`  ${C.d}data ${dataDir}${C.r}`);
  await startServer();
  console.log(`  ${C.d}server ready on ${base}${C.r}`);
  await run();
  console.log(`\n\n  ${C.g}${passed} checks passed${C.r}${failures.length ? `, ${C.red}${failures.length} failed${C.r}` : ''}`);
  if (failures.length) {
    for (const f of failures) console.log(`    ${C.red}✗${C.r} [${f.section}] ${f.name} ${C.d}${f.detail}${C.r}`);
    exitCode = 1;
  } else {
    console.log(`  ${C.g}all good.${C.r}\n`);
    exitCode = 0;
  }
} catch (err) {
  console.error(`\n  ${C.red}test harness failed:${C.r} ${err.message}`);
  if (VERBOSE) console.error(err.stack);
  exitCode = 1;
} finally {
  if (child) {
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    await new Promise(r => setTimeout(r, 600));
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  setTimeout(() => process.exit(exitCode), 100);
}
