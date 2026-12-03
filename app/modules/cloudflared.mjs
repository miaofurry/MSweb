/**
 * Cloudflare Tunnel panel.
 *
 * quick mode: `cloudflared tunnel --url http://127.0.0.1:<panel>` → random
 *             *.trycloudflare.com hostname, parsed out of the log stream.
 * token mode: `cloudflared tunnel run --token <token>` for a named tunnel that
 *             is bound to your own domain in the Zero Trust dashboard.
 */
import { GET, POST, bad } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { audit } from '../audit.mjs';
import { procs } from '../procman.mjs';
import { logbus } from '../logbus.mjs';

const PUBLIC_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi;

function lastPublicUrl() {
  const entries = logbus.history({ channels: ['cloudflared'], limit: 400 });
  let found = '';
  for (const entry of entries) {
    const matches = entry.text.match(PUBLIC_URL_RE);
    if (matches) found = matches[matches.length - 1];
  }
  return found;
}

GET('/api/cloudflared/status', async () => {
  const status = procs.status('cloudflared');
  return {
    ...status,
    mode: cfg.get('cf.mode', 'quick'),
    hostname: cfg.get('cf.hostname', ''),
    tokenSet: cfg.hasSecret('cfToken'),
    tokenPreview: cfg.secretSummary().cfToken.preview,
    enabled: Boolean(cfg.get('cf.enabled', false)),
    publicUrl: lastPublicUrl(),
    target: `http://127.0.0.1:${cfg.get('panel.port', 8080)}`,
    installHint: 'https://github.com/cloudflare/cloudflared/releases',
  };
});

POST('/api/cloudflared/config', async ctx => {
  const body = await ctx.json_body();
  if (body.mode) {
    const mode = body.mode === 'token' ? 'token' : 'quick';
    if (mode === 'token' && !String(body.token || cfg.secret('cfToken') || '').trim()) throw bad('cf.no_token');
    cfg.set('cf.mode', mode);
  }
  if (body.hostname !== undefined) cfg.set('cf.hostname', String(body.hostname).trim());
  if (body.token !== undefined) cfg.setSecret('cfToken', String(body.token).trim());
  if (body.enabled !== undefined) cfg.set('cf.enabled', Boolean(body.enabled));
  cfg.save();
  audit('cf.config', { mode: cfg.get('cf.mode'), hostname: cfg.get('cf.hostname') }, ctx.session);
  return { ok: true, mode: cfg.get('cf.mode'), tokenSet: cfg.hasSecret('cfToken') };
}, { role: 'admin' });

POST('/api/cloudflared/:action', async ctx => {
  const action = ctx.params.action;
  if (!['start', 'stop', 'restart'].includes(action)) throw bad('error.route_not_found');
  const status = procs.status('cloudflared');
  if (!status.available) throw bad('sys.binary_missing', { label: 'cloudflared' });
  if (action === 'stop') {
    cfg.set('cf.enabled', false);
    cfg.save();
    audit('cf.stopped', {}, ctx.session);
    return procs.stop('cloudflared');
  }
  if (cfg.get('cf.mode', 'quick') === 'token' && !cfg.hasSecret('cfToken')) throw bad('cf.no_token');
  cfg.set('cf.enabled', true);
  cfg.save();
  audit(action === 'restart' ? 'cf.restarted' : 'cf.started', {}, ctx.session);
  return action === 'restart' ? procs.restart('cloudflared') : procs.start('cloudflared');
}, { role: 'admin' });

GET('/api/cloudflared/logs', async ctx => ({
  entries: logbus.history({ channels: ['cloudflared'], limit: Math.min(800, Number(ctx.query.limit || 300)) }),
  publicUrl: lastPublicUrl(),
}));

POST('/api/cloudflared/logs/clear', async () => { logbus.clear(['cloudflared']); return { ok: true }; }, { role: 'admin' });
