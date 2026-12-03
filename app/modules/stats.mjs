/**
 * Statistics panel API: traffic from the access log, live resource graphs,
 * per-site breakdown and top-N tables.
 */
import { GET, bad } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import * as stats from '../services/stats_svc.mjs';
import { procs } from '../procman.mjs';
import { cpuUsage, memory, diskInfo, hostInfo, processStats } from '../sysinfo.mjs';
import { DATA } from '../paths.mjs';

GET('/api/stats/traffic', async ctx => {
  const siteName = String(ctx.query.site || '');
  if (siteName && !cfg.siteByName(siteName) && !cfg.sites().some(s => s.name === siteName)) {
    // Not fatal: fall back to the global access log.
  }
  return stats.summarize({ siteName, force: String(ctx.query.force || '') === '1' });
});

GET('/api/stats/overview', async () => {
  const mem = memory();
  const disk = diskInfo(DATA);
  const host = hostInfo();
  const statusAll = procs.statusAll();
  const processList = await processStats(Object.values(statusAll).map(s => s.pid).filter(Boolean));
  return {
    cpu: { usage: cpuUsage() },
    memory: mem,
    disk,
    host,
    processes: processList,
    components: Object.values(statusAll).map(s => ({ name: s.name, label: s.label, state: s.state, running: s.running, available: s.available, port: s.port, uptimeMs: s.uptimeMs })),
    traffic: stats.summarize(),
    uptimeSec: Math.floor(process.uptime()),
  };
});

GET('/api/stats/series', async () => {
  // Point-in-time series is built client-side by polling; here we expose the
  // current sample plus the hourly rollup so the dashboard can draw at once.
  const traffic = stats.summarize();
  return {
    now: Date.now(),
    cpu: cpuUsage(),
    memory: memory(),
    hourly: Object.entries(traffic.byHour).map(([hour, count]) => ({ hour, count })).sort((a, b) => a.hour.localeCompare(b.hour)),
    daily: Object.entries(traffic.byDay).map(([day, count]) => ({ day, count })).sort((a, b) => a.day.localeCompare(b.day)),
    statusCodes: traffic.byStatus,
    methods: traffic.byMethod,
  };
});

GET('/api/stats/sites', async () => {
  const rows = [];
  for (const site of cfg.sites()) {
    const summary = stats.summarize({ siteName: site.name });
    rows.push({
      id: site.id,
      name: site.name,
      domain: site.domains?.[0] || '',
      enabled: site.enabled,
      requests: summary.total,
      bytes: summary.bytes,
      errors: summary.errors,
      uniqueIps: summary.uniqueIps,
    });
  }
  return { sites: rows.sort((a, b) => b.requests - a.requests) };
});

GET('/api/stats/log-files', async () => {
  const files = [];
  for (const file of [stats.accessLogPath(), stats.accessLogPath('')]) {
    if (!files.find(f => f.path === file)) files.push({ path: file });
  }
  return { files };
});
