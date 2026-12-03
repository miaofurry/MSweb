// Install all six components from the LAN mirror into a scratch tree, then copy
// the resulting components/ folder back into the project for desktop packaging.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve('.');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msweb-stage-'));
const copyTree = (from, to) => {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name));
  } else {
    fs.copyFileSync(from, to);
  }
};
for (const item of ['app', 'web', 'package.json']) copyTree(path.join(root, item), path.join(tmp, item));

const port = 8095;
const child = spawn(process.execPath, ['app/main.mjs', '--no-browser', '--no-tray', '--no-services', '--port', String(port), '--host', '127.0.0.1'], { cwd: tmp, stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let cookie = '';
let csrf = '';
async function api(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const json = await res.json().catch(() => null);
  return json && json.data ? { status: res.status, ...json.data } : { status: res.status, ...(json || {}) };
}

try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* booting */ }
    await sleep(300);
  }
  const cred = fs.readFileSync(path.join(tmp, 'data/logs/initial-credentials.log'), 'utf8');
  const username = /^username\s*:\s*(.+)$/m.exec(cred)[1].trim();
  const password = /^password\s*:\s*(.+)$/m.exec(cred)[1].trim();
  let r = await api('POST', '/api/auth/login', { username, password });
  csrf = r.csrf;
  const changed = await api('POST', '/api/auth/change-credentials', { currentPassword: password, username: 'stager', password: 'Stage#2026ok' });
  csrf = changed.csrf || csrf;

  for (const id of ['nginx', 'redis', 'php', 'frp', 'cloudflared', 'mysql']) {
    const t0 = Date.now();
    const start = await api('POST', `/api/components/${id}/install`, {});
    if (!start.job) throw new Error(`${id}: ${JSON.stringify(start)}`);
    let job = start.job;
    while (!job.finishedAt) { await sleep(500); const st = await api('GET', `/api/components/job/${job.id}`); job = st.job || job; }
    console.log(`${id}: ${job.status} ${(Date.now() - t0) / 1000}s ${job.message || ''}`);
    if (job.status !== 'done') throw new Error(`${id} failed`);
  }

  const dest = path.join(root, 'components');
  fs.rmSync(dest, { recursive: true, force: true });
  copyTree(path.join(tmp, 'components'), dest);
  console.log('staged components ->', dest);
} finally {
  child.kill();
  await sleep(700);
  try { child.kill('SIGKILL'); } catch { /* gone */ }
  fs.rmSync(tmp, { recursive: true, force: true });
}
