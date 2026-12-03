/**
 * Nginx integration: render one .conf per site, validate, reload.
 *
 * Site configs are generated (never hand-edited) so the panel stays the source
 * of truth; users can still append raw directives through the "advanced" box,
 * which is inserted verbatim inside the server block.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { COMPONENT_PATHS, DATA, LOGS, CERTS, SITES, findExecutable } from '../paths.mjs';
import { cfg } from '../store.mjs';
import { logbus } from '../logbus.mjs';
import { ensureLocalCA, issueForSite } from '../pki.mjs';

const execFileAsync = promisify(execFile);

const confDir = () => path.join(COMPONENT_PATHS.nginx, 'conf');
const availableDir = () => path.join(confDir(), 'sites-available');
const enabledDir = () => path.join(confDir(), 'sites-enabled');

export function nginxBinary() {
  return findExecutable(COMPONENT_PATHS.nginx, process.platform === 'win32' ? ['nginx.exe'] : ['nginx']);
}

/* --------------------------------------------------------------- htpasswd */

const ITOA64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function md5(...parts) {
  const h = crypto.createHash('md5');
  for (const part of parts) h.update(part);
  return h.digest();
}

function to64(value, count) {
  let out = '';
  let v = value;
  for (let i = 0; i < count; i++) { out += ITOA64[v & 0x3f]; v >>>= 6; }
  return out;
}

/** Apache MD5 crypt, the format nginx accepts in auth_basic_user_file. */
export function apr1(password, saltInput) {
  const pw = Buffer.from(String(password), 'utf8');
  const salt = (saltInput || crypto.randomBytes(4).toString('base64url')).slice(0, 8);
  const magic = Buffer.from('$apr1$');
  const saltBuf = Buffer.from(salt);

  const ctx0 = md5(pw, magic, saltBuf);
  const ctx1 = md5(pw, saltBuf, pw);

  const chunks = [pw, magic, saltBuf];
  for (let pl = pw.length; pl > 0; pl -= 16) chunks.push(ctx1.subarray(0, Math.min(16, pl)));
  for (let i = pw.length; i > 0; i >>= 1) chunks.push(i & 1 ? Buffer.from([0]) : pw.subarray(0, 1));

  let final = md5(...chunks);
  for (let i = 0; i < 1000; i++) {
    const inputs = [];
    inputs.push(i & 1 ? pw : final);
    if (i % 3) inputs.push(saltBuf);
    if (i % 7) inputs.push(pw);
    inputs.push(i & 1 ? final : pw);
    final = md5(...inputs);
  }

  let out = '';
  out += to64((final[0] << 16) | (final[6] << 8) | final[12], 4);
  out += to64((final[1] << 16) | (final[7] << 8) | final[13], 4);
  out += to64((final[2] << 16) | (final[8] << 8) | final[14], 4);
  out += to64((final[3] << 16) | (final[9] << 8) | final[15], 4);
  out += to64((final[4] << 16) | (final[10] << 8) | final[5], 4);
  out += to64(final[11], 2);
  return `$apr1$${salt}$${out}`;
}

export function writeHtpasswd(site) {
  const file = path.join(confDir(), `.htpasswd-${site.id}`);
  const user = site.auth?.user || 'site';
  const hash = site.auth?.hash || apr1(site.auth?.password || 'changeme');
  fs.writeFileSync(file, `${user}:${hash}\n`, 'utf8');
  return file;
}

/* --------------------------------------------------------------- rendering */

export function siteRoot(site) {
  if (!site.dir) return path.join(SITES, site.name);
  return path.isAbsolute(site.dir) ? site.dir : path.join(DATA, site.dir);
}

const q = value => JSON.stringify(String(value));

function serverBlock(site, { ssl, httpPort, sslPort, phpPort }) {
  const root = siteRoot(site).replace(/\\/g, '/');
  const listen = ssl ? `listen ${sslPort} ssl;` : `listen ${httpPort};`;
  const names = [
    ...(site.domains || []),
    ...(site.domain ? [site.domain] : []),
  ].map(d => String(d).trim()).filter(Boolean);
  if (!names.length) names.push('localhost');

  const lines = [];
  lines.push(`server {`);
  lines.push(`    ${listen}`);
  lines.push(`    server_name ${names.join(' ')};`);
  lines.push(`    root ${q(root)};`);
  lines.push(`    index ${(site.index || 'index.html index.php').trim()};`);
  lines.push('');
  lines.push(`    access_log ${q(path.join(LOGS, `site-${site.name}-access.log`).replace(/\\/g, '/'))};`);
  lines.push(`    error_log ${q(path.join(LOGS, `site-${site.name}-error.log`).replace(/\\/g, '/'))} warn;`);
  lines.push('');

  if (ssl) {
    const crt = path.join(CERTS, `${site.id}.chain.crt`);
    const key = path.join(CERTS, `${site.id}.key`);
    const crtPath = fs.existsSync(crt) ? crt : path.join(CERTS, `${site.id}.crt`);
    lines.push(`    ssl_certificate ${q(crtPath.replace(/\\/g, '/'))};`);
    lines.push(`    ssl_certificate_key ${q(key.replace(/\\/g, '/'))};`);
    lines.push(`    ssl_protocols TLSv1.2 TLSv1.3;`);
    lines.push(`    ssl_ciphers HIGH:!aNULL:!MD5;`);
    lines.push(`    ssl_session_cache shared:SSL:${site.name}:1m;`);
    lines.push(`    ssl_session_timeout 10m;`);
    lines.push('');
  }

  if (site.auth?.enabled) {
    lines.push(`    auth_basic "Restricted";`);
    lines.push(`    auth_basic_user_file ${q(writeHtpasswd(site).replace(/\\/g, '/'))};`);
    lines.push('');
  }

  // Block hidden files and backup/source artefacts.
  lines.push(`    location ~ /\\. { deny all; }`);
  lines.push(`    location ~* \\.(bak|old|sql|log|ini|env|git|svn|swp|zip)$ { deny all; }`);
  lines.push('');

  if (site.php) {
    lines.push(`    location ~ \\.php$ {`);
    lines.push(`        try_files $uri =404;`);
    lines.push(`        fastcgi_pass 127.0.0.1:${phpPort};`);
    lines.push(`        fastcgi_index index.php;`);
    lines.push(`        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;`);
    lines.push(`        include fastcgi_params;`);
    lines.push(`    }`);
    lines.push('');
  }

  if (site.spa) {
    lines.push(`    location / { try_files $uri $uri/ /index.html; }`);
  } else {
    lines.push(`    location / { try_files $uri $uri/ =404; }`);
  }
  lines.push('');
  lines.push(`    location ~* \\.(css|js|png|jpg|jpeg|gif|svg|webp|ico|woff2?)$ {`);
  lines.push(`        expires 7d;`);
  lines.push(`        add_header Cache-Control "public, max-age=604800";`);
  lines.push(`        access_log off;`);
  lines.push(`    }`);
  lines.push('');

  if (site.extra && site.extra.trim()) {
    lines.push('    # ---- user directives ----');
    lines.push(site.extra.trim().split('\n').map(l => '    ' + l).join('\n'));
    lines.push('');
  }
  lines.push('}');
  return lines.join('\n');
}

export function renderSite(site) {
  const httpPort = Number(site.port || cfg.get('nginx.port', 80));
  const sslPort = Number(site.sslPort || cfg.get('nginx.sslPort', 443));
  const phpPort = Number(cfg.get('php.port', 9000));
  const parts = [];

  if (site.https && site.enabled) {
    // Redirect plain HTTP to HTTPS unless the site *is* on 80 and wants both.
    parts.push(`server {\n    listen ${httpPort};\n    server_name ${(site.domains?.join(' ') || 'localhost')};\n    return 301 https://$host:${sslPort}$request_uri;\n}`);
    parts.push(serverBlock(site, { ssl: true, httpPort, sslPort, phpPort }));
  } else {
    parts.push(serverBlock(site, { ssl: false, httpPort, sslPort, phpPort }));
  }
  return parts.join('\n\n') + '\n';
}

/* ------------------------------------------------------------- file system */

export function writeSiteConf(site) {
  fs.mkdirSync(availableDir(), { recursive: true });
  fs.mkdirSync(enabledDir(), { recursive: true });
  const available = path.join(availableDir(), `${site.name}.conf`);
  const enabled = path.join(enabledDir(), `${site.name}.conf`);
  fs.writeFileSync(available, renderSite(site), 'utf8');

  if (site.enabled) {
    try {
      if (fs.existsSync(enabled)) fs.unlinkSync(enabled);
      fs.symlinkSync(path.relative(enabledDir(), available), enabled);
    } catch {
      // Windows without symlink privileges: copy instead.
      fs.copyFileSync(available, enabled);
    }
  } else if (fs.existsSync(enabled)) {
    try { fs.unlinkSync(enabled); } catch { /* ignore */ }
  }
  return available;
}

export function removeSiteConf(site) {
  for (const file of [
    path.join(availableDir(), `${site.name}.conf`),
    path.join(enabledDir(), `${site.name}.conf`),
    path.join(confDir(), `.htpasswd-${site.id}`),
  ]) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
  }
}

export function rewriteAll() {
  fs.mkdirSync(availableDir(), { recursive: true });
  fs.mkdirSync(enabledDir(), { recursive: true });
  const names = new Set();
  for (const site of cfg.sites()) {
    writeSiteConf(site);
    names.add(`${site.name}.conf`);
  }
  // Remove configs of deleted sites.
  for (const dir of [availableDir(), enabledDir()]) {
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.conf')) continue;
      if (!names.has(file)) { try { fs.unlinkSync(path.join(dir, file)); } catch { /* ignore */ } }
    }
  }
  return names.size;
}

/* ------------------------------------------------------------------- tests */

/** Cheap structural validation used when the nginx binary is absent. */
function staticCheck() {
  const problems = [];
  const dir = availableDir();
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.conf')); } catch { files = []; }
  for (const file of files) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const open = (text.match(/\{/g) || []).length;
    const close = (text.match(/\}/g) || []).length;
    if (open !== close) problems.push(`${file}: braces ${open} != ${close}`);
    if (/server_name\s*;/.test(text)) problems.push(`${file}: empty server_name`);
    if (!/listen\s+\d+/.test(text)) problems.push(`${file}: no listen directive`);
  }
  return problems;
}

export async function testConfig() {
  const bin = nginxBinary();
  if (!bin) {
    const problems = staticCheck();
    return {
      ok: problems.length === 0,
      output: problems.length
        ? `static check failed:\n${problems.join('\n')}`
        : 'nginx binary not installed — ran static checks only (braces / listen / server_name)',
      mode: 'static',
    };
  }
  try {
    const { stdout, stderr } = await execFileAsync(bin, ['-t', '-p', COMPONENT_PATHS.nginx + path.sep, '-c', path.join(confDir(), 'nginx.conf')], {
      cwd: COMPONENT_PATHS.nginx,
      timeout: 15000,
      windowsHide: true,
    });
    return { ok: true, output: (stdout + stderr).trim(), mode: 'nginx' };
  } catch (err) {
    return { ok: false, output: String(err.stderr || err.stdout || err.message).trim(), mode: 'nginx' };
  }
}

export async function reload() {
  const bin = nginxBinary();
  if (!bin) throw Object.assign(new Error('nginx not installed'), { code: 'sys.binary_missing', params: { label: 'Nginx' } });
  await execFileAsync(bin, ['-s', 'reload', '-p', COMPONENT_PATHS.nginx + path.sep, '-c', path.join(confDir(), 'nginx.conf')], {
    cwd: COMPONENT_PATHS.nginx, timeout: 15000, windowsHide: true,
  });
  logbus.info('nginx', 'configuration reloaded');
}

/* -------------------------------------------------------------------- misc */

export function ensureSiteDir(site) {
  const root = siteRoot(site);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function certFor(site) {
  return {
    crt: path.join(CERTS, `${site.id}.crt`),
    key: path.join(CERTS, `${site.id}.key`),
    exists: fs.existsSync(path.join(CERTS, `${site.id}.crt`)),
  };
}

export function generateCert(site, { useCa = true } = {}) {
  const result = issueForSite(site, { useCa });
  logbus.info('nginx', `certificate issued for ${site.name}: ${result.hosts.join(', ')}`);
  return result;
}

export { ensureLocalCA };
