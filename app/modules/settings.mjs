/**
 * Settings panel: panel preferences, component ports, config export/import,
 * the two reset modes, autostart and integrity status.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GET, POST, PUT, bad, ApiError } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { DATA, ROOT, BACKUPS, CONF } from '../paths.mjs';
import { audit } from '../audit.mjs';
import { logbus } from '../logbus.mjs';
import { procs } from '../procman.mjs';
import { regenerate } from '../bootstrap_conf.mjs';
import { verify as verifyIntegrity } from '../integrity.mjs';
import { caInfo } from '../pki.mjs';
import { APP_NAME, VERSION, BUILD, GITHUB_URL, LICENSE } from '../version.mjs';
import { randomPassword } from '../crypto.mjs';
import * as mysql from '../services/mysql_svc.mjs';

const IS_WIN = process.platform === 'win32';

GET('/api/settings', async () => ({
  panel: {
    host: cfg.get('panel.host', '127.0.0.1'),
    port: Number(cfg.get('panel.port', 8080)),
    lang: cfg.get('panel.lang', 'zh'),
    theme: cfg.get('panel.theme', 'dark'),
    sessionHours: Number(cfg.get('panel.sessionHours', 12)),
    allowLan: Boolean(cfg.get('panel.allowLan', false)),
    trustProxy: Boolean(cfg.get('panel.trustProxy', false)),
    autoOpen: Boolean(cfg.get('panel.autoOpen', true)),
  },
  components: {
    nginx: { port: Number(cfg.get('nginx.port', 80)), sslPort: Number(cfg.get('nginx.sslPort', 443)) },
    mysql: { port: Number(cfg.get('mysql.port', 3306)) },
    redis: { port: Number(cfg.get('redis.port', 6379)) },
    php: { port: Number(cfg.get('php.port', 9000)), version: cfg.get('php.version', '8.3') },
  },
  general: {
    autoStart: Boolean(cfg.get('general.autoStart', true)),
    checkUpdate: Boolean(cfg.get('general.checkUpdate', true)),
    crashGuard: Boolean(cfg.get('general.crashGuard', true)),
  },
  paths: { root: ROOT, data: DATA, conf: CONF, backups: BACKUPS },
  about: { name: APP_NAME, version: VERSION, build: BUILD, github: GITHUB_URL, license: LICENSE, node: process.version, platform: process.platform, arch: process.arch },
  ca: safeCaInfo(),
}));

function safeCaInfo() {
  try { return caInfo(); } catch { return null; }
}

PUT('/api/settings/panel', async ctx => {
  const body = await ctx.json_body();
  const before = { port: Number(cfg.get('panel.port', 8080)), allowLan: Boolean(cfg.get('panel.allowLan', false)), host: cfg.get('panel.host', '127.0.0.1') };
  for (const key of ['lang', 'theme']) if (body[key] !== undefined) cfg.set(`panel.${key}`, String(body[key]));
  for (const key of ['allowLan', 'trustProxy', 'autoOpen']) if (body[key] !== undefined) cfg.set(`panel.${key}`, Boolean(body[key]));
  if (body.sessionHours !== undefined) cfg.set('panel.sessionHours', Math.max(1, Math.min(720, Number(body.sessionHours))));
  if (body.port !== undefined) {
    const port = Number(body.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad('sys.port_invalid');
    cfg.set('panel.port', port);
  }
  if (body.host !== undefined) cfg.set('panel.host', String(body.host));
  cfg.save();

  const after = { port: Number(cfg.get('panel.port', 8080)), allowLan: Boolean(cfg.get('panel.allowLan', false)), host: cfg.get('panel.host', '127.0.0.1') };
  const restartRequired = before.port !== after.port || before.allowLan !== after.allowLan || before.host !== after.host;
  audit('settings.panel', { ...body, restartRequired }, ctx.session);
  return { ok: true, restartRequired, panel: { ...cfg.get('panel') } };
}, { role: 'admin' });

PUT('/api/settings/components', async ctx => {
  const body = await ctx.json_body();
  const changed = [];
  const applyPort = (key, value) => {
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad('sys.port_invalid');
    if (Number(cfg.get(key, 0)) !== port) { cfg.set(key, port); changed.push(key); }
  };
  if (body.nginx?.port !== undefined) applyPort('nginx.port', body.nginx.port);
  if (body.nginx?.sslPort !== undefined) applyPort('nginx.sslPort', body.nginx.sslPort);
  if (body.mysql?.port !== undefined) applyPort('mysql.port', body.mysql.port);
  if (body.redis?.port !== undefined) applyPort('redis.port', body.redis.port);
  if (body.php?.port !== undefined) applyPort('php.port', body.php.port);
  if (body.php?.version !== undefined) cfg.set('php.version', String(body.php.version));
  cfg.save();

  // Regenerate every config that depends on the changed ports.
  if (changed.length) {
    if (changed.some(k => k.startsWith('nginx'))) regenerate('nginx');
    if (changed.some(k => k.startsWith('mysql'))) regenerate('mysql');
    if (changed.some(k => k.startsWith('redis'))) regenerate('redis');
    if (changed.some(k => k.startsWith('php'))) regenerate('php');
  }
  const restartRequired = changed.length > 0;
  audit('settings.components', { changed }, ctx.session);
  return { ok: true, changed, restartRequired };
}, { role: 'admin' });

PUT('/api/settings/general', async ctx => {
  const body = await ctx.json_body();
  for (const key of ['autoStart', 'checkUpdate', 'crashGuard']) {
    if (body[key] !== undefined) cfg.set(`general.${key}`, Boolean(body[key]));
  }
  cfg.save();
  audit('settings.general', body, ctx.session);
  return { ok: true };
}, { role: 'admin' });

/* ------------------------------------------------------------ export/import */

GET('/api/settings/export', async ctx => {
  const data = cfg.export({ includeSites: String(ctx.query.sites || '1') === '1' });
  data.__msweb = { version: VERSION, exportedAt: new Date().toISOString(), secrets: false };
  const name = `msweb-config-${new Date().toISOString().slice(0, 10)}.json`;
  ctx.res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}"`,
  });
  ctx.res.end(JSON.stringify(data, null, 2));
  audit('settings.exported', {}, ctx.session);
  return undefined;
}, { role: 'admin' });

POST('/api/settings/import', async ctx => {
  const body = await ctx.json_body();
  const payload = body.config && typeof body.config === 'object' ? body.config : body;
  try {
    cfg.import(payload);
  } catch (err) {
    throw new ApiError(400, 'config.invalid', { detail: err.message });
  }
  audit('settings.imported', {}, ctx.session);
  return { ok: true, restartRequired: true };
}, { role: 'admin' });

/* ------------------------------------------------------------------- reset */

/** Reset settings but keep sites + files (the gentler of the two resets). */
POST('/api/settings/reset', async ctx => {
  const body = await ctx.json_body();
  if (body.confirm !== true) throw bad('error.confirm_required');
  cfg.reset({ keepSites: true });
  const creds = cfg.bootstrapUser();
  cfg.save();
  audit('settings.reset', { keepSites: true }, ctx.session);
  logbus.warn('app', 'settings reset (sites kept); a new admin account was created');
  if (creds.created && typeof global.__MSWEB_PRINT_CREDENTIALS === 'function') {
    global.__MSWEB_PRINT_CREDENTIALS(creds.username, creds.password);
  }
  return { ok: true, credentialsPrinted: Boolean(creds.created) };
}, { role: 'admin' });

/** Factory reset: wipe sites and files too. */
POST('/api/settings/factory-reset', async ctx => {
  const body = await ctx.json_body();
  if (body.confirm !== true || String(body.phrase || '').toUpperCase() !== 'RESET') {
    throw bad('error.confirm_required');
  }
  // Stop services first so files are not locked.
  try { await procs.shutdownAll(); } catch { /* ignore */ }

  const sitesDir = path.join(DATA, 'sites');
  try { fs.rmSync(sitesDir, { recursive: true, force: true }); fs.mkdirSync(sitesDir, { recursive: true }); } catch { /* ignore */ }
  cfg.reset({ keepSites: false });
  const creds = cfg.bootstrapUser();
  cfg.save();
  audit('settings.factory_reset', {}, ctx.session);
  logbus.warn('app', 'FACTORY RESET: all sites and settings were removed');
  if (creds.created && typeof global.__MSWEB_PRINT_CREDENTIALS === 'function') {
    global.__MSWEB_PRINT_CREDENTIALS(creds.username, creds.password);
  }
  return { ok: true, credentialsPrinted: Boolean(creds.created) };
}, { role: 'admin', csrf: true });

/* --------------------------------------------------------------- integrity */

GET('/api/settings/integrity', async () => verifyIntegrity());

POST('/api/settings/integrity/rebuild', async ctx => {
  const { buildManifest } = await import('../integrity.mjs');
  const manifest = await buildManifest();
  audit('settings.integrity_rebuilt', { files: Object.keys(manifest.files || {}).length }, ctx.session);
  return { ok: true, files: Object.keys(manifest.files || {}).length };
}, { role: 'admin' });
