/**
 * System overview + component lifecycle endpoints.
 * Everything the dashboard needs in one round-trip.
 */
import fs from 'node:fs';
import { GET, POST, bad } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { procs, START_ORDER } from '../procman.mjs';
import { hostInfo, cpuUsage, memory, diskInfo, processStats } from '../sysinfo.mjs';
import { describe as integrityDescribe, verify as verifyIntegrity } from '../integrity.mjs';
import { describe as portDescribe, freePorts } from '../ports.mjs';
import { DATA, COMPONENTS, ROOT, RUNTIME_ROOT, RELOCATED, PATHS_INFO } from '../paths.mjs';
import { VERSION, BUILD, APP_NAME, GITHUB_URL, LICENSE } from '../version.mjs';
import { audit } from '../audit.mjs';
import { logbus } from '../logbus.mjs';

const validComponent = name => {
  if (!START_ORDER.includes(name)) throw bad('sys.unknown_component', { name });
  return name;
};

GET('/api/system/overview', async () => {
  const statuses = procs.statusAll();
  const pids = Object.fromEntries(Object.entries(statuses).map(([name, s]) => [name, s.pid]));
  const usage = await processStats(pids);

  const components = {};
  for (const name of START_ORDER) {
    const status = statuses[name];
    components[name] = {
      ...status,
      cpu: usage[name]?.cpu ?? null,
      rss: usage[name]?.rss ?? 0,
      enabled: Boolean(cfg.get(`${name === 'frpc' ? 'frp' : name}.enabled`, false)),
    };
  }

  return {
    app: { name: APP_NAME, version: VERSION, build: BUILD, github: GITHUB_URL, license: LICENSE },
    firstRun: !cfg.isInitialized(),
    host: hostInfo(),
    cpu: cpuUsage(),
    memory: memory(),
    disk: diskInfo(DATA),
    components,
    panel: {
      host: cfg.get('panel.host', '127.0.0.1'),
      port: cfg.get('panel.port', 8080),
      url: `http://${cfg.get('panel.host', '127.0.0.1') === '0.0.0.0' ? '127.0.0.1' : cfg.get('panel.host')}:${cfg.get('panel.port')}/`,
      lang: cfg.get('panel.lang', 'zh'),
      theme: cfg.get('panel.theme', 'dark'),
      sessionHours: cfg.get('panel.sessionHours', 12),
      startedAt: global.__MSWEB_STARTED_AT || Date.now(),
    },
    paths: {
      root: ROOT,
      data: DATA,
      components: COMPONENTS,
      runtimeRoot: RUNTIME_ROOT,
      relocated: RELOCATED,
      note: PATHS_INFO.reason,
    },
    integrity: integrityDescribe(),
    counts: {
      sites: cfg.sites().length,
      users: cfg.users().length,
      tunnels: cfg.get('frp.tunnels', []).length,
    },
  };
});

GET('/api/system/components', async () => {
  const statuses = procs.statusAll();
  const availability = Object.fromEntries(START_ORDER.map(name => [name, procs.availability(name)]));
  return { statuses, availability };
});

GET('/api/system/component/:name', async ctx => {
  const name = validComponent(ctx.params.name);
  return { status: procs.status(name), availability: procs.availability(name) };
});

POST('/api/system/component/:name/:action', async ctx => {
  const name = validComponent(ctx.params.name);
  const action = ctx.params.action;
  if (!['start', 'stop', 'restart'].includes(action)) throw bad('error.bad_request');
  if (action === 'start') {
    const prefix = name === 'frpc' ? 'frp' : name;
    cfg.set(`${prefix}.enabled`, true);
    cfg.save();
  }
  const status = action === 'stop' ? await procs.stop(name) : action === 'restart' ? await procs.restart(name) : await procs.start(name);
  audit(`system.component_${action}`, { component: name, state: status.state }, ctx.session);
  return status;
}, { role: 'admin' });

POST('/api/system/all/:action', async ctx => {
  const action = ctx.params.action;
  if (!['start', 'stop', 'restart'].includes(action)) throw bad('error.bad_request');
  const results = {};
  if (action === 'start') {
    for (const name of START_ORDER) {
      const enabled = cfg.get(`${name === 'frpc' ? 'frp' : name}.enabled`, false);
      if (!enabled) { results[name] = 'disabled'; continue; }
      results[name] = (await procs.start(name, { silent: true })).state;
    }
  } else if (action === 'stop') {
    for (const name of [...START_ORDER].reverse()) results[name] = (await procs.stop(name, { silent: true })).state;
  } else {
    for (const name of START_ORDER) results[name] = (await procs.restart(name)).state;
  }
  audit(`system.all_${action}`, { results }, ctx.session);
  return { results, statuses: procs.statusAll() };
}, { role: 'admin' });

GET('/api/system/ports', async ctx => {
  const list = String(ctx.query.ports || '').split(',').map(s => Number(s.trim())).filter(n => n > 0 && n < 65536);
  const ports = list.length ? list : [80, 443, 3306, 6379, 9000, cfg.get('panel.port', 8080)];
  const rows = [];
  for (const port of [...new Set(ports)]) rows.push(await portDescribe(port));
  return { ports: rows };
});

GET('/api/system/free-ports', async ctx => {
  const start = Number(ctx.query.start || 8081);
  const count = Math.min(20, Number(ctx.query.count || 5));
  return { ports: await freePorts(start, count) };
});

POST('/api/system/nginx/test', async () => {
  const { testConfig } = await import('../services/nginx_svc.mjs');
  return testConfig();
});

POST('/api/system/nginx/reload', async ctx => {
  const { testConfig } = await import('../services/nginx_svc.mjs');
  const result = await testConfig();
  if (!result.ok) return { ok: false, output: result.output };
  await procs.reloadNginx();
  audit('system.nginx_reload', {}, ctx.session);
  return { ok: true, output: result.output };
}, { role: 'admin' });

POST('/api/system/integrity/verify', async () => verifyIntegrity());

GET('/api/system/disk', async ctx => {
  const target = ctx.query.path && fs.existsSync(ctx.query.path) ? ctx.query.path : DATA;
  return diskInfo(target);
});

GET('/api/system/routes', async () => {
  const { routeList } = await import('../httpd.mjs');
  return { routes: routeList() };
});

GET('/api/system/health-detail', async () => ({
  statuses: procs.statusAll(),
  logs: logbus.stats(),
  uptimeMs: Date.now() - (global.__MSWEB_STARTED_AT || Date.now()),
}));
