/**
 * FRP panel API.
 */
import { GET, POST, bad, notFound } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { audit } from '../audit.mjs';
import { procs } from '../procman.mjs';
import * as frp from '../services/frp_svc.mjs';
import { logbus } from '../logbus.mjs';

GET('/api/frp/status', async () => {
  const status = procs.status('frpc');
  const tunnels = cfg.get('frp.tunnels', []);
  return {
    provider: cfg.get('frp.provider', 'custom'),
    providers: frp.providers(),
    server: cfg.get('frp.server', ''),
    serverPort: Number(cfg.get('frp.serverPort', 7000)),
    tokenSet: cfg.hasSecret('frpToken'),
    tokenPreview: cfg.secretSummary().frpToken.preview,
    tunnels,
    enabledTunnels: tunnels.filter(t => t.enabled).length,
    validation: frp.validateConfig(),
    process: status,
    binary: Boolean(frp.frpcBinary()),
    autoRestart: Boolean(cfg.get('frp.autoRestart', true)),
  };
});

GET('/api/frp/providers', async () => ({ providers: frp.providers() }));

POST('/api/frp/provider', async ctx => {
  const body = await ctx.json_body();
  const id = String(body.provider || '');
  if (!frp.PROVIDERS[id]) throw bad('error.bad_request');
  cfg.set('frp.provider', id);
  cfg.save();
  audit('frp.provider', { provider: id }, ctx.session);
  return { provider: id };
}, { role: 'admin' });

POST('/api/frp/credentials', async ctx => {
  const body = await ctx.json_body();
  if (body.token !== undefined) cfg.setSecret('frpToken', String(body.token).trim());
  if (body.server !== undefined) cfg.set('frp.server', String(body.server).trim());
  if (body.serverPort !== undefined) cfg.set('frp.serverPort', Number(body.serverPort) || 7000);
  if (body.autoRestart !== undefined) cfg.set('frp.autoRestart', Boolean(body.autoRestart));
  cfg.save();
  audit('frp.credentials', { server: cfg.get('frp.server'), tokenSet: cfg.hasSecret('frpToken') }, ctx.session);
  return { ok: true, tokenSet: cfg.hasSecret('frpToken'), tokenPreview: cfg.secretSummary().frpToken.preview };
}, { role: 'admin' });

POST('/api/frp/fetch', async ctx => {
  const body = await ctx.json_body().catch(() => ({}));
  const provider = String(body.provider || cfg.get('frp.provider', 'custom'));
  const result = await frp.fetchTunnels(provider);
  // Merge with existing to preserve "enabled" choices for the same tunnel id.
  const existing = new Map(cfg.get('frp.tunnels', []).map(t => [t.id, t]));
  const merged = result.tunnels.map(t => ({ ...t, enabled: existing.get(t.id)?.enabled ?? false }));
  frp.saveTunnels(merged);
  audit('frp.fetched', { provider, count: merged.length }, ctx.session);
  return { tunnels: merged, provider };
}, { role: 'admin' });

POST('/api/frp/tunnels', async ctx => {
  const body = await ctx.json_body();
  const tunnels = frp.saveTunnels(body.tunnels || []);
  audit('frp.tunnels_saved', { count: tunnels.length, enabled: tunnels.filter(t => t.enabled).length }, ctx.session);
  return { tunnels };
}, { role: 'admin' });

POST('/api/frp/tunnels/:name/toggle', async ctx => {
  const tunnels = cfg.get('frp.tunnels', []);
  const tunnel = tunnels.find(t => t.name === ctx.params.name);
  if (!tunnel) throw notFound('frp.no_tunnels');
  tunnel.enabled = !tunnel.enabled;
  frp.saveTunnels(tunnels);
  audit('frp.tunnel_toggled', { tunnel: tunnel.name, enabled: tunnel.enabled }, ctx.session);
  return { tunnel };
}, { role: 'admin' });

GET('/api/frp/config', async () => ({ content: frp.exportConfigText(), validation: frp.validateConfig() }));

POST('/api/frp/config', async ctx => {
  const body = await ctx.json_body();
  const result = frp.importConfigText(body.content || '');
  audit('frp.config_imported', { tunnels: result.tunnels }, ctx.session);
  return result;
}, { role: 'admin' });

GET('/api/frp/export', async ctx => {
  const content = frp.exportConfigText();
  ctx.res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': 'attachment; filename="frpc.toml"',
  });
  ctx.res.end(content);
  return undefined;
});

GET('/api/frp/precheck', async () => frp.precheck());

POST('/api/frp/validate', async () => {
  const local = frp.validateConfig();
  const binary = await frp.verifyWithBinary();
  return { ...local, binary };
});

POST('/api/frp/:action', async ctx => {
  const action = ctx.params.action;
  if (!['start', 'stop', 'restart'].includes(action)) throw bad('error.route_not_found');
  const status = procs.status('frpc');
  if (!status.available) throw bad('sys.binary_missing', { label: 'frpc' });
  if (action === 'start') {
    const validation = frp.validateConfig();
    if (!validation.ok) throw bad('frp.invalid_config', { detail: validation.problems.join('; ') });
    cfg.set('frp.enabled', true);
    cfg.save();
    audit('frp.started', {}, ctx.session);
    return procs.start('frpc');
  }
  if (action === 'restart') { audit('frp.restarted', {}, ctx.session); return procs.restart('frpc'); }
  cfg.set('frp.enabled', false);
  cfg.save();
  audit('frp.stopped', {}, ctx.session);
  return procs.stop('frpc');
}, { role: 'admin' });

GET('/api/frp/logs', async ctx => ({
  entries: logbus.history({ channels: ['frpc'], limit: Math.min(800, Number(ctx.query.limit || 300)) }),
}));

POST('/api/frp/logs/clear', async () => { logbus.clear(['frpc']); return { ok: true }; }, { role: 'admin' });
