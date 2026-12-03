/**
 * Site management: CRUD, Nginx config generation, TLS, health checks.
 *
 * A site owns: a folder under data/sites/, one Nginx server block, optionally a
 * certificate, optional PHP/SPA/HTTP-auth. Every mutation re-renders the config,
 * validates it (`nginx -t`) and reloads Nginx when it is running.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GET, POST, PUT, DELETE, bad, notFound, ApiError } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { DATA, SITES, LOGS, COMPONENT_PATHS, BACKUPS } from '../paths.mjs';
import { audit } from '../audit.mjs';
import { logbus } from '../logbus.mjs';
import { welcomeHtml } from '../welcome.mjs';
import {
  rewriteAll, writeSiteConf, removeSiteConf, testConfig, reload as reloadNginx,
  generateCert, certFor, siteRoot, ensureSiteDir, apr1,
} from '../services/nginx_svc.mjs';
import { ensureLocalCA, caInfo } from '../pki.mjs';
import { addHosts, allowPort } from '../services/dns.mjs';
import { isFree, findFree } from '../ports.mjs';
import { procs } from '../procman.mjs';
import { writeZip, collectEntries } from '../zip.mjs';

const NAME_RE = /^[A-Za-z0-9_-]{1,48}$/;
const DOMAIN_RE = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

function normalize(body, existing = null) {
  const name = String(body.name ?? existing?.name ?? '').trim();
  if (!NAME_RE.test(name)) throw bad('site.invalid_name');

  const domains = Array.isArray(body.domains)
    ? body.domains.map(d => String(d).trim().toLowerCase()).filter(Boolean)
    : String(body.domains || existing?.domains?.join(',') || '')
      .split(/[,\s]+/).map(d => d.trim().toLowerCase()).filter(Boolean);
  for (const domain of domains) {
    if (!DOMAIN_RE.test(domain)) throw bad('error.bad_request');
  }

  const port = Number(body.port ?? existing?.port ?? 80);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad('sys.port_invalid');

  const site = {
    id: existing?.id || cfg.newSiteId(),
    name,
    domains,
    port,
    sslPort: Number(body.sslPort ?? existing?.sslPort ?? cfg.get('nginx.sslPort', 443)),
    dir: String(body.dir ?? existing?.dir ?? `sites/${name}`).trim(),
    php: Boolean(body.php ?? existing?.php ?? false),
    phpVersion: String(body.phpVersion ?? existing?.phpVersion ?? cfg.get('php.version', '8.3')),
    https: Boolean(body.https ?? existing?.https ?? false),
    spa: Boolean(body.spa ?? existing?.spa ?? false),
    enabled: Boolean(body.enabled ?? existing?.enabled ?? true),
    index: String(body.index ?? existing?.index ?? (body.php ? 'index.php index.html' : 'index.html')),
    extra: String(body.extra ?? existing?.extra ?? ''),
    auth: {
      enabled: Boolean(body.auth?.enabled ?? existing?.auth?.enabled ?? false),
      user: String(body.auth?.user ?? existing?.auth?.user ?? 'site'),
      hash: existing?.auth?.hash || '',
    },
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (body.auth?.password) {
    site.auth.hash = apr1(String(body.auth.password));
  }
  return site;
}

function publicSite(site) {
  const cert = certFor(site);
  const root = siteRoot(site);
  let exists = false;
  try { exists = fs.statSync(root).isDirectory(); } catch { exists = false; }
  return {
    ...site,
    auth: { enabled: site.auth?.enabled || false, user: site.auth?.user || '', hasPassword: Boolean(site.auth?.hash) },
    root,
    url: `${site.https ? 'https' : 'http'}://${(site.domains[0] || 'localhost')}${[80, 443].includes(site.https ? site.sslPort : site.port) ? '' : `:${site.https ? site.sslPort : site.port}`}/`,
    cert: { exists: cert.exists, path: cert.crt },
    dirExists: exists,
    state: site.enabled ? 'enabled' : 'disabled',
  };
}

async function applyAndReload() {
  rewriteAll();
  const test = await testConfig();
  if (!test.ok) {
    logbus.error('nginx', `generated config failed validation:\n${test.output}`);
    throw new ApiError(409, 'sys.nginx_test_failed', { detail: test.output.slice(0, 1500) });
  }
  if (procs.status('nginx').running) {
    try { await reloadNginx(); } catch (err) {
      logbus.warn('nginx', `reload failed: ${err.message}`);
    }
  }
  return test;
}

/* ------------------------------------------------------------------ routes */

GET('/api/sites', async () => ({
  sites: cfg.sites().map(publicSite),
  defaults: {
    httpPort: cfg.get('nginx.port', 80),
    sslPort: cfg.get('nginx.sslPort', 443),
    root: SITES,
  },
}));

GET('/api/sites/ca', async () => caInfo());

GET('/api/sites/ca/download', async ctx => {
  const ca = ensureLocalCA();
  ctx.res.writeHead(200, {
    'Content-Type': 'application/x-pem-file',
    'Content-Disposition': 'attachment; filename="msweb-local-ca.crt"',
  });
  ctx.res.end(ca.certPem);
  return undefined;
});

POST('/api/sites/ca/install', async ctx => {
  const { installCACurrentUser } = await import('../services/dns.mjs');
  const result = await installCACurrentUser();
  audit('site.ca_installed', { ok: result.ok }, ctx.session);
  return result;
}, { role: 'admin' });


GET('/api/sites/:id', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const confPath = path.join(nginxSvcConfDir(), 'sites-available', `${site.name}.conf`);
  let conf = '';
  try { conf = fs.readFileSync(confPath, 'utf8'); } catch { conf = ''; }
  return { site: publicSite(site), nginxConfig: conf };
});

POST('/api/sites', async ctx => {
  const body = await ctx.json_body();
  const site = normalize(body);

  if (cfg.siteByName(site.name)) throw bad('site.name_taken');
  const portOwner = cfg.sites().find(s => s.port === site.port);
  if (portOwner) throw new ApiError(409, 'site.port_taken', { port: site.port });
  if (site.port === Number(cfg.get('panel.port', 8080))) throw new ApiError(409, 'site.port_taken', { port: site.port });
  if (!(await isFree(site.port, '127.0.0.1'))) throw new ApiError(409, 'sys.port_busy', { port: site.port });

  const root = ensureSiteDir(site);
  const indexFile = path.join(root, 'index.html');
  if (!fs.existsSync(indexFile)) {
    fs.writeFileSync(indexFile, welcomeHtml({
      name: site.domains[0] || site.name,
      port: site.port,
      https: site.https,
      php: site.php,
      lang: cfg.get('panel.lang', 'zh'),
    }), 'utf8');
    if (site.php) {
      fs.writeFileSync(path.join(root, 'index.php'), `<?php\necho "MSweb PHP " . PHP_VERSION . " OK\\n";\n`, 'utf8');
    }
  }

  if (site.https) generateCert(site);

  cfg.sites().push(site);
  cfg.save();
  writeSiteConf(site);
  await applyAndReload();
  audit('site.created', { site: site.name, port: site.port, domains: site.domains }, ctx.session);
  logbus.info('app', `site created: ${site.name} (${site.port})`);
  return publicSite(site);
}, { role: 'admin' });

PUT('/api/sites/:id', async ctx => {
  const existing = cfg.site(ctx.params.id);
  if (!existing) throw notFound('site.not_found');
  const body = await ctx.json_body();
  const next = normalize({ ...existing, ...body, auth: body.auth ?? existing.auth }, existing);

  if (next.name !== existing.name && cfg.siteByName(next.name)) throw bad('site.name_taken');
  const portOwner = cfg.sites().find(s => s.id !== existing.id && s.port === next.port);
  if (portOwner) throw new ApiError(409, 'site.port_taken', { port: next.port });

  if (next.https && !certFor(next).exists) generateCert(next);

  const index = cfg.sites().findIndex(s => s.id === existing.id);
  cfg.sites()[index] = next;
  cfg.save();

  if (next.name !== existing.name) removeSiteConf(existing);
  writeSiteConf(next);
  await applyAndReload();
  audit('site.updated', { site: next.name }, ctx.session);
  return publicSite(next);
}, { role: 'admin' });

DELETE('/api/sites/:id', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const body = await ctx.json_body().catch(() => ({}));
  const flag = value => value === true || value === 1 || value === '1' || value === 'true';
  const deleteFiles = flag(body.removeFiles ?? body.deleteFiles) || flag(ctx.query.deleteFiles);

  if (deleteFiles) {
    const root = siteRoot(site);
    if (root.startsWith(path.resolve(DATA))) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  removeSiteConf(site);
  cfg.all().sites = cfg.sites().filter(s => s.id !== site.id);
  cfg.save();
  await applyAndReload();
  audit('site.deleted', { site: site.name, deleteFiles }, ctx.session);
  logbus.info('app', `site deleted: ${site.name}${deleteFiles ? ' (files removed)' : ''}`);
  return { ok: true };
}, { role: 'admin' });

POST('/api/sites/:id/toggle', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const body = await ctx.json_body();
  site.enabled = body.enabled === undefined ? !site.enabled : Boolean(body.enabled);
  cfg.save();
  writeSiteConf(site);
  await applyAndReload();
  audit(site.enabled ? 'site.enabled' : 'site.disabled', { site: site.name }, ctx.session);
  return publicSite(site);
}, { role: 'admin' });

/* --------------------------------------------------------------- TLS / CA */

POST('/api/sites/:id/ssl/generate', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const body = await ctx.json_body();
  const result = generateCert(site, { useCa: body.useCa !== false });
  site.https = true;
  cfg.save();
  writeSiteConf(site);
  await applyAndReload();
  audit('site.cert_generated', { site: site.name, ca: result.ca }, ctx.session);
  return result;
}, { role: 'admin' });

POST('/api/sites/:id/ssl/upload', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const body = await ctx.json_body();
  const cert = String(body.cert || '').trim();
  const key = String(body.key || '').trim();
  if (!cert.includes('BEGIN CERTIFICATE') || !key.includes('PRIVATE KEY')) throw bad('error.bad_request');

  // Verify the key matches the certificate before writing anything.
  const { X509Certificate, createPrivateKey, createPublicKey } = await import('node:crypto');
  let x509;
  try { x509 = new X509Certificate(cert); } catch { throw bad('error.bad_request'); }
  try {
    const pubFromCert = x509.publicKey.export({ type: 'spki', format: 'der' });
    const pubFromKey = createPublicKey(createPrivateKey(key)).export({ type: 'spki', format: 'der' });
    if (!pubFromCert.equals(pubFromKey)) throw new Error('mismatch');
  } catch {
    throw bad('error.bad_request');
  }

  const crt = path.join(path.dirname(certFor(site).crt), `${site.id}.crt`);
  const keyPath = path.join(path.dirname(certFor(site).key), `${site.id}.key`);
  fs.writeFileSync(crt, cert, 'utf8');
  fs.writeFileSync(keyPath, key, { encoding: 'utf8', mode: 0o600 });
  site.https = true;
  cfg.save();
  writeSiteConf(site);
  await applyAndReload();
  audit('site.cert_uploaded', { site: site.name, cn: x509.subject }, ctx.session);
  return { ok: true, subject: x509.subject, validTo: x509.validTo };
}, { role: 'admin' });

/* ------------------------------------------------------------ health / ops */

GET('/api/sites/:id/check', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const root = siteRoot(site);
  const runtimePort = site.https ? site.sslPort : site.port;
  const checks = [];
  checks.push({ key: 'dir', ok: fs.existsSync(root), detail: root });
  checks.push({ key: 'port', ok: await isFree(runtimePort, '127.0.0.1'), detail: String(runtimePort) });
  checks.push({ key: 'cert', ok: !site.https || certFor(site).exists, detail: certFor(site).crt });
  checks.push({ key: 'nginx', ok: procs.status('nginx').running, detail: 'nginx' });
  const test = await testConfig();
  checks.push({ key: 'config', ok: test.ok, detail: test.mode });
  const indexExists = ['index.html', 'index.php'].some(f => fs.existsSync(path.join(root, f)));
  checks.push({ key: 'index', ok: indexExists, detail: site.index });
  return { checks, ok: checks.every(c => c.ok) };
});

POST('/api/sites/:id/hosts', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const result = await addHosts(site.domains);
  audit('site.hosts_added', { site: site.name, domains: site.domains }, ctx.session);
  return result;
}, { role: 'admin' });

POST('/api/sites/:id/firewall', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const body = await ctx.json_body();
  const port = Number(body.port || site.port);
  const result = await allowPort(port, `MSweb ${site.name}`);
  audit('site.firewall_rule', { site: site.name, port }, ctx.session);
  return result;
}, { role: 'admin' });

POST('/api/sites/:id/backup', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const root = siteRoot(site);
  if (!fs.existsSync(root)) throw bad('site.dir_missing');
  const name = `${site.name}-${stamp()}.zip`;
  const out = path.join(BACKUPS, name);
  const entries = collectEntries(root, {
    skip: (rel, item) => rel.startsWith('.msweb_snapshot') || item.name === 'node_modules',
    prefix: 'files/',
  });
  entries.push({ name: 'site.json', data: Buffer.from(JSON.stringify({ site: publicSite(site), createdAt: new Date().toISOString() }, null, 2)) });
  writeZip(out, entries);
  logbus.info('backup', `manual backup of ${site.name}: ${name}`);
  audit('site.backup', { site: site.name, file: name }, ctx.session);
  return { file: name, size: fs.statSync(out).size };
}, { role: 'admin' });

GET('/api/sites/:id/duplicate', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const free = await findFree(site.port + 1, '127.0.0.1');
  return { suggestion: { name: `${site.name}-copy`, port: free, domains: site.domains.map(d => `copy.${d}`) } };
});

/**
 * Actually duplicate a site: copy the folder, clone the settings with a new
 * name/port/id, issue a fresh certificate and reload Nginx.
 */
POST('/api/sites/:id/duplicate', async ctx => {
  const site = cfg.site(ctx.params.id);
  if (!site) throw notFound('site.not_found');
  const body = await ctx.json_body().catch(() => ({}));

  let name = String(body.name || '').trim() || `${site.name}-copy`;
  if (!NAME_RE.test(name)) throw bad('site.invalid_name');
  if (cfg.siteByName(name)) {
    let n = 2;
    while (cfg.siteByName(`${name}-${n}`)) n++;
    name = `${name}-${n}`;
  }
  const port = Number(body.port) || await findFree(site.port + 1, '127.0.0.1');
  if (cfg.sites().some(s => s.port === port)) throw new ApiError(409, 'site.port_taken', { port });

  const copy = {
    ...JSON.parse(JSON.stringify(site)),
    id: cfg.newSiteId(),
    name,
    dir: `sites/${name}`,
    port,
    domains: site.domains.map(d => `copy.${d}`),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const from = siteRoot(site);
  const to = siteRoot(copy);
  // Node's fs.cpSync(src, existingDir) throws EIO "Access is denied" on Windows,
  // and ensureSiteDir() would have created exactly that dir - so copy first,
  // create afterwards. Fall back to a manual walk if cp still refuses.
  try {
    if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true, force: true });
  } catch (err) {
    logbus.warn('app', `duplicate: fs.cpSync failed (${err.message}), falling back to manual copy`);
    try {
      copyTree(from, to);
    } catch (err2) {
      logbus.warn('app', `duplicate: could not copy files (${err2.message})`);
    }
  }
  ensureSiteDir(copy);
  if (copy.https) generateCert(copy);

  cfg.sites().push(copy);
  cfg.save();
  writeSiteConf(copy);
  await applyAndReload();
  audit('site.duplicated', { from: site.name, to: copy.name, port }, ctx.session);
  logbus.info('app', `site duplicated: ${site.name} → ${copy.name}`);
  return publicSite(copy);
}, { role: 'admin' });

/* ---------------------------------------------------------------- helpers */

/** Plain recursive copy, used when fs.cpSync refuses an existing destination. */
function copyTree(from, to) {
  const stat = fs.statSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from)) copyTree(path.join(from, entry), path.join(to, entry));
  } else {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}

function nginxSvcConfDir() {
  return path.join(COMPONENT_PATHS.nginx, 'conf');
}

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export { stamp };
export { LOGS };
