/**
 * Log & audit endpoints, including the live SSE stream the UI subscribes to.
 */
import { GET, POST, sseStart } from '../httpd.mjs';
import { logbus, CHANNELS } from '../logbus.mjs';
import { listAudit, exportAudit, stats as auditStats } from '../audit.mjs';

const csv = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean);

GET('/api/logs/meta', async () => ({
  channels: CHANNELS.map(name => ({ name, count: (logbus.counts()[name] || 0), file: `data/logs/${name}.log` })),
  stats: logbus.stats(),
  audit: auditStats(),
}));

GET('/api/logs/history', async ctx => ({
  entries: logbus.history({
    channels: csv(ctx.query.channels),
    levels: csv(ctx.query.levels),
    after: Number(ctx.query.after || 0),
    limit: Math.min(2000, Number(ctx.query.limit || 400)),
  }),
}));

/** Server-Sent Events: the browser keeps one open connection for live logs. */
GET('/api/logs/stream', async ctx => {
  const channels = csv(ctx.query.channels);
  const levels = csv(ctx.query.levels);
  const stream = sseStart(ctx.req, ctx.res);
  const onEntry = entry => {
    if (channels.length && !channels.includes(entry.channel)) return;
    if (levels.length && !levels.includes(entry.level)) return;
    stream.send('log', entry);
  };
  const onCleared = list => stream.send('cleared', { channels: list });
  logbus.on('entry', onEntry);
  logbus.on('cleared', onCleared);
  ctx.req.on('close', () => {
    logbus.off('entry', onEntry);
    logbus.off('cleared', onCleared);
  });
  // Seed with a little history so the panel is never empty.
  for (const entry of logbus.history({ channels, levels, limit: 120 })) stream.send('log', entry);
  return undefined;
});

POST('/api/logs/clear', async ctx => {
  const body = await ctx.json_body();
  logbus.clear(body.channels || []);
  return { ok: true };
});

GET('/api/logs/export', async ctx => {
  const channels = csv(ctx.query.channels);
  const body = logbus.dump(channels);
  const name = `msweb-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
  ctx.res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}"`,
  });
  ctx.res.end(body);
  return undefined;
});

GET('/api/logs/audit', async ctx => ({
  entries: listAudit({
    limit: Math.min(1000, Number(ctx.query.limit || 200)),
    action: ctx.query.action || undefined,
    actor: ctx.query.actor || undefined,
    since: ctx.query.since || undefined,
  }),
}));

GET('/api/logs/audit/export', async ctx => {
  const body = exportAudit();
  ctx.res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="msweb-audit-${Date.now()}.jsonl"`,
  });
  ctx.res.end(body);
  return undefined;
});
