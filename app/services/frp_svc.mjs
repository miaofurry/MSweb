/**
 * FRP (frpc) integration.
 *
 * Provider flow: paste the panel token → "fetch tunnels" → toggle the ones you
 * want → MSweb writes data/conf/frpc.toml and (re)starts frpc.
 * Custom FRPS: fill server/port/token and define tunnels by hand.
 */
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { COMPONENT_PATHS, CONF, findExecutable } from '../paths.mjs';
import { cfg } from '../store.mjs';
import { logbus } from '../logbus.mjs';
import { writeFrpcToml } from '../bootstrap_conf.mjs';

const exec = promisify(execFile);

export const PROVIDERS = {
  sakurafrp: {
    id: 'sakurafrp',
    name: 'SakuraFrp',
    site: 'https://www.natfrp.com',
    api: 'https://api.natfrp.com/v4',
    tokenHint: '访问密钥（在 SakuraFrp 面板「访问密钥」页面创建）',
    docs: 'https://doc.natfrp.com',
  },
  mefrp: {
    id: 'mefrp',
    name: 'MeFrp',
    site: 'https://www.mefrp.com',
    api: 'https://api.mefrp.com/api',
    tokenHint: 'API Token（MeFrp 用户中心获取）',
    docs: 'https://www.mefrp.com',
  },
  custom: {
    id: 'custom',
    name: '自定义 FRPS',
    site: '',
    api: '',
    tokenHint: 'FRPS 的 auth.token',
    docs: 'https://gofrp.org',
  },
};

export function frpcBinary() {
  return findExecutable(COMPONENT_PATHS.frp, process.platform === 'win32' ? ['frpc.exe'] : ['frpc']);
}

async function apiFetch(url, token, { method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Token': token,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    if (!res.ok) {
      const detail = json?.message || json?.msg || text.slice(0, 200) || `HTTP ${res.status}`;
      throw Object.assign(new Error(detail), { code: 'frp.fetch_failed', params: { detail } });
    }
    return json ?? {};
  } finally {
    clearTimeout(timer);
  }
}

/** Normalise the different provider payloads into one tunnel shape. */
function normalizeTunnels(provider, payload) {
  const raw = Array.isArray(payload) ? payload
    : Array.isArray(payload.data) ? payload.data
      : Array.isArray(payload.tunnels) ? payload.tunnels
        : Array.isArray(payload.data?.list) ? payload.data.list : [];

  return raw.map(item => {
    const type = String(item.type || item.proxy_type || item.proto || 'tcp').toLowerCase();
    const domains = item.custom_domains || item.domains || item.hostname || item.domain || [];
    const normalizedDomains = Array.isArray(domains) ? domains : String(domains || '').split(',').map(s => s.trim()).filter(Boolean);
    const remotePort = Number(item.remote_port ?? item.remotePort ?? item.port ?? 0) || null;
    return {
      id: String(item.id ?? item.tunnel_id ?? item.name ?? `${Date.now()}${Math.random()}`),
      name: String(item.name || item.tunnel_name || `tunnel-${item.id || ''}`).replace(/[^\w.-]/g, '_').slice(0, 40) || 'tunnel',
      type: ['tcp', 'udp', 'http', 'https'].includes(type) ? type : 'tcp',
      localIp: '127.0.0.1',
      localPort: Number(item.local_port ?? item.localPort ?? 80) || 80,
      remotePort,
      domains: normalizedDomains,
      subdomain: item.subdomain || '',
      locations: item.locations || [],
      providerId: provider,
      providerName: PROVIDERS[provider]?.name || provider,
      enabled: false,
      note: item.note || item.remark || '',
    };
  });
}

export async function fetchTunnels(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) throw Object.assign(new Error('unknown provider'), { code: 'error.bad_request' });
  const token = cfg.secret('frpToken');
  if (!token) throw Object.assign(new Error('no token'), { code: 'frp.no_token' });

  if (providerId === 'custom') {
    // Nothing to fetch: the user defines tunnels manually.
    return { tunnels: cfg.get('frp.tunnels', []), provider: 'custom' };
  }

  const endpoints = providerId === 'sakurafrp'
    ? [`${provider.api}/tunnels`]
    : [`${provider.api}/user/tunnels`, `${provider.api}/tunnels`];

  let lastError = null;
  for (const url of endpoints) {
    try {
      const payload = await apiFetch(url, token);
      const tunnels = normalizeTunnels(providerId, payload);
      logbus.info('frpc', `fetched ${tunnels.length} tunnel(s) from ${provider.name}`);
      return { tunnels, provider: providerId, source: url };
    } catch (err) {
      lastError = err;
    }
  }
  throw Object.assign(new Error(lastError?.message || 'fetch failed'), { code: 'frp.fetch_failed', params: { detail: lastError?.message || '' } });
}

/** Persist the tunnel list and regenerate frpc.toml. */
export function saveTunnels(tunnels) {
  const clean = (tunnels || []).map(t => ({
    id: String(t.id || t.name),
    name: String(t.name || '').replace(/[^\w.-]/g, '_').slice(0, 40) || 'tunnel',
    type: ['tcp', 'udp', 'http', 'https'].includes(String(t.type)) ? t.type : 'tcp',
    localIp: String(t.localIp || '127.0.0.1'),
    localPort: Number(t.localPort) || 80,
    remotePort: t.remotePort ? Number(t.remotePort) : null,
    domains: (Array.isArray(t.domains) ? t.domains : String(t.domains || '').split(',')).map(d => String(d).trim()).filter(Boolean),
    subdomain: String(t.subdomain || ''),
    locations: Array.isArray(t.locations) ? t.locations : [],
    hostHeader: String(t.hostHeader || ''),
    bandwidthLimit: String(t.bandwidthLimit || ''),
    providerId: String(t.providerId || cfg.get('frp.provider', 'custom')),
    providerName: String(t.providerName || ''),
    enabled: Boolean(t.enabled),
    note: String(t.note || ''),
  }));
  cfg.set('frp.tunnels', clean);
  cfg.save();
  writeFrpcToml();
  return clean;
}

/** Basic TOML sanity + duplicate name/port detection before starting frpc. */
export function validateConfig() {
  const file = path.join(CONF, 'frpc.toml');
  const problems = [];
  if (!fs.existsSync(file)) problems.push('frpc.toml missing');
  const tunnels = cfg.get('frp.tunnels', []).filter(t => t.enabled);
  if (!cfg.get('frp.server') && cfg.get('frp.provider') === 'custom') problems.push('serverAddr is empty');
  const names = new Set();
  const ports = new Set();
  for (const tunnel of tunnels) {
    if (names.has(tunnel.name)) problems.push(`duplicate tunnel name: ${tunnel.name}`);
    names.add(tunnel.name);
    if (tunnel.type === 'tcp' || tunnel.type === 'udp') {
      if (!tunnel.remotePort) problems.push(`${tunnel.name}: remote port is required`);
      else if (ports.has(tunnel.remotePort)) problems.push(`${tunnel.name}: remote port ${tunnel.remotePort} already used`);
      ports.add(tunnel.remotePort);
    } else if (!tunnel.domains?.length && !tunnel.subdomain) {
      problems.push(`${tunnel.name}: HTTP tunnels need a custom domain or subdomain`);
    }
  }
  return { ok: problems.length === 0, problems, tunnels: tunnels.length, file: fs.existsSync(file) };
}

/** Connectivity pre-check: DNS + TCP to FRPS, local ports listening. */
export async function precheck() {
  const results = [];
  const server = cfg.get('frp.server');
  const port = Number(cfg.get('frp.serverPort', 7000));

  if (!server) {
    results.push({ key: 'server', ok: false, detail: 'serverAddr is empty' });
  } else {
    let addresses = [];
    try { addresses = (await dns.lookup(server, { all: true })).map(a => a.address); } catch { /* unresolved */ }
    results.push({ key: 'dns', ok: addresses.length > 0, detail: addresses.join(', ') || `cannot resolve ${server}` });
    const reachable = await new Promise(resolve => {
      const socket = net.connect({ host: server, port });
      const done = ok => { socket.destroy(); resolve(ok); };
      socket.setTimeout(4000);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
    });
    results.push({ key: 'tcp', ok: reachable, detail: `${server}:${port}` });
  }

  results.push({ key: 'token', ok: Boolean(cfg.secret('frpToken')), detail: cfg.hasSecret('frpToken') ? 'configured' : 'missing' });
  const validation = validateConfig();
  results.push({ key: 'config', ok: validation.ok, detail: validation.problems.join('; ') || 'ok' });

  for (const tunnel of cfg.get('frp.tunnels', []).filter(t => t.enabled)) {
    const listening = await new Promise(resolve => {
      const socket = net.connect({ host: tunnel.localIp || '127.0.0.1', port: tunnel.localPort });
      const done = ok => { socket.destroy(); resolve(ok); };
      socket.setTimeout(1500);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
    });
    results.push({ key: `local:${tunnel.name}`, ok: listening, detail: `${tunnel.localIp || '127.0.0.1'}:${tunnel.localPort}` });
  }

  return { ok: results.every(r => r.ok), results };
}

export function importConfigText(text) {
  const content = String(text || '');
  if (!content.includes('serverAddr')) {
    throw Object.assign(new Error('missing serverAddr'), { code: 'frp.invalid_config', params: { detail: 'serverAddr' } });
  }
  const serverAddr = /serverAddr\s*=\s*"?([^"\n]+)"?/.exec(content)?.[1]?.trim();
  const serverPort = Number(/serverPort\s*=\s*(\d+)/.exec(content)?.[1] || 7000);
  const token = /auth\.token\s*=\s*"?([^"\n]+)"?/.exec(content)?.[1]?.trim() || /token\s*=\s*"?([^"\n]+)"?/.exec(content)?.[1]?.trim() || '';

  // Parse [[proxies]] blocks.
  const tunnels = [];
  const blocks = content.split(/\[\[proxies\]\]/).slice(1);
  for (const block of blocks) {
    const get = key => new RegExp(`${key}\\s*=\\s*"?([^"\\n]+)"?`).exec(block)?.[1]?.trim();
    const type = (get('type') || 'tcp').toLowerCase();
    const domains = /customDomains\s*=\s*\[([^\]]*)\]/.exec(block)?.[1]
      ?.split(',').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean) || [];
    tunnels.push({
      id: get('name') || `imported-${tunnels.length}`,
      name: (get('name') || `imported-${tunnels.length}`).replace(/[^\w.-]/g, '_'),
      type: ['tcp', 'udp', 'http', 'https'].includes(type) ? type : 'tcp',
      localIp: get('localIP') || '127.0.0.1',
      localPort: Number(get('localPort') || 80),
      remotePort: Number(get('remotePort') || 0) || null,
      domains,
      subdomain: get('subdomain') || '',
      enabled: true,
      providerId: 'custom',
      note: 'imported',
    });
  }

  cfg.set('frp.provider', 'custom');
  cfg.set('frp.server', serverAddr || '');
  cfg.set('frp.serverPort', serverPort);
  if (token) cfg.setSecret('frpToken', token);
  saveTunnels(tunnels);
  return { server: serverAddr, serverPort, tunnels: tunnels.length, token: Boolean(token) };
}

export function exportConfigText() {
  const file = path.join(CONF, 'frpc.toml');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

export async function verifyWithBinary() {
  const bin = frpcBinary();
  if (!bin) return { ok: false, reason: 'frpc not installed', problems: validateConfig().problems };
  try {
    await exec(bin, ['verify', '-c', path.join(CONF, 'frpc.toml')], { timeout: 15000, windowsHide: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: String(err.stderr || err.stdout || err.message).slice(0, 800) };
  }
}

export const providers = () => Object.values(PROVIDERS);
export default { PROVIDERS, providers, fetchTunnels, saveTunnels, validateConfig, precheck, importConfigText, exportConfigText, verifyWithBinary, frpcBinary };
