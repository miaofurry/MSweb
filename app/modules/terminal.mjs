/**
 * Web terminal — a small, allow-listed command runner.
 *
 * This is deliberately NOT a full shell: MSweb is often exposed on a LAN, and a
 * remote root shell behind one password is a liability. The console accepts
 * whitelisted diagnostic commands (and a curated set of component control
 * commands). Anything else is refused and logged.
 */
import { execFile } from 'node:child_process';
import { GET, POST, bad, ApiError } from '../httpd.mjs';
import { ROOT, DATA, COMPONENT_PATHS, findExecutable, CONF } from '../paths.mjs';
import { cfg } from '../store.mjs';
import { audit } from '../audit.mjs';
import { procs } from '../procman.mjs';
import { logbus } from '../logbus.mjs';
import * as mysql from '../services/mysql_svc.mjs';

const IS_WIN = process.platform === 'win32';
const MAX_OUTPUT = 100 * 1024;
const history = [];

/* ------------------------------------------------------------------ presets */

const PRESETS = [
  { id: 'ping', group: 'network', zh: '检测本机网络', en: 'Ping loopback', file: () => 'ping', args: () => (IS_WIN ? ['-n', '2', '127.0.0.1'] : ['-c', '2', '127.0.0.1']) },
  { id: 'ipconfig', group: 'network', zh: '查看本机 IP', en: 'Show local IPs', file: () => (IS_WIN ? 'ipconfig' : 'ip'), args: () => (IS_WIN ? [] : ['addr']) },
  { id: 'port', group: 'network', zh: '端口监听状态', en: 'Listening ports', file: () => (IS_WIN ? 'netstat' : 'ss'), args: () => (IS_WIN ? ['-ano'] : ['-tlnp']) },
  { id: 'df', group: 'system', zh: '磁盘空间', en: 'Disk usage', file: () => (IS_WIN ? 'wmic' : 'df'), args: () => (IS_WIN ? ['logicaldisk', 'get', 'caption,size,freespace'] : ['-h']) },
  { id: 'tasklist', group: 'system', zh: '进程列表', en: 'Process list', file: () => (IS_WIN ? 'tasklist' : 'ps'), args: () => (IS_WIN ? [] : ['aux']), maxLines: 25 },
  { id: 'whoami', group: 'system', zh: '当前用户', en: 'Current user', file: () => 'whoami', args: () => [] },
  { id: 'node', group: 'system', zh: 'Node 版本', en: 'Node version', file: () => process.execPath, args: () => ['--version'] },
];

/* ------------------------------------------------------------ whitelisting */

const ALLOWED_PROGRAMS = [
  'ping', 'ipconfig', 'ip', 'netstat', 'ss', 'nslookup', 'tracert', 'traceroute',
  'df', 'du', 'wmic', 'ps', 'tasklist', 'whoami', 'hostname', 'systeminfo', 'uname', 'uptime', 'date',
  'git', 'node',
];

/**
 * cmd.exe builtins have no standalone exe, so `execFile('ver')` always failed
 * with ENOENT and the console looked broken. Map the safe ones to a fixed
 * `cmd /c ...` invocation instead of rejecting them.
 */
const BUILTINS = {
  ver: ['/c', 'ver'],
  vol: ['/c', 'vol'],
  chcp: ['/c', 'chcp'],
};

function resolveProgram(name) {
  const lower = String(name || '').toLowerCase().replace(/\.exe$/, '');
  if (BUILTINS[lower]) {
    return { file: process.env.ComSpec || 'cmd.exe', args: BUILTINS[lower], builtin: true };
  }
  if (!ALLOWED_PROGRAMS.includes(lower)) return null;
  if (lower === 'node') return { file: process.execPath, args: [] };
  return { file: findExecutable(process.env.PATH || '', [name]) || name, args: [] };
}

/* ------------------------------------------------------------------- shell */

function runSafe(file, args, { timeout = 20000, cwd = ROOT } = {}) {
  return new Promise(resolve => {
    execFile(file, args, { timeout, cwd, maxBuffer: MAX_OUTPUT, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
      const out = String(stdout || '');
      const errText = String(stderr || '');
      resolve({
        ok: !err,
        exitCode: err ? (err.code === undefined ? -1 : err.code) : 0,
        stdout: out.slice(0, MAX_OUTPUT),
        stderr: errText.slice(0, MAX_OUTPUT),
        truncated: out.length > MAX_OUTPUT,
      });
    });
  });
}

GET('/api/terminal/presets', async () => ({
  presets: PRESETS.map(p => ({ id: p.id, group: p.group, label: p.zh, labelEn: p.en })),
  shellAllowed: false,
  note: 'MSweb provides a guarded console: allow-listed diagnostics and component control only.',
}));

POST('/api/terminal/run', async ctx => {
  const body = await ctx.json_body();
  const input = String(body.command || '').trim();
  if (!input) throw bad('error.bad_request');

  // Preset id?
  const preset = PRESETS.find(p => p.id === input.split(/\s+/)[0] && body.preset);
  if (body.preset && preset) {
    const file = preset.file();
    const result = await runSafe(file, preset.args());
    pushHistory({ input, result, session: ctx.session, preset: preset.id });
    return result;
  }

  // Component control: "msweb <component> <start|stop|restart|status>"
  const compMatch = /^msweb\s+(\w+)\s+(start|stop|restart|status|reload)$/i.exec(input);
  if (compMatch) {
    const [, component, action] = compMatch;
    const known = ['nginx', 'mysql', 'redis', 'php', 'frpc', 'cloudflared'];
    if (!known.includes(component.toLowerCase())) throw new ApiError(403, 'terminal.blocked', { cmd: input });
    const name = component.toLowerCase();
    let result;
    if (action === 'status') result = { ok: true, exitCode: 0, stdout: JSON.stringify(procs.status(name), null, 2), stderr: '' };
    else if (action === 'start') result = { ok: true, exitCode: 0, stdout: JSON.stringify(await procs.start(name), null, 2), stderr: '' };
    else if (action === 'stop') result = { ok: true, exitCode: 0, stdout: JSON.stringify(await procs.stop(name), null, 2), stderr: '' };
    else if (action === 'restart') result = { ok: true, exitCode: 0, stdout: JSON.stringify(await procs.restart(name), null, 2), stderr: '' };
    else if (action === 'reload') { await procs.reloadNginx(); result = { ok: true, exitCode: 0, stdout: 'nginx reloaded', stderr: '' }; }
    pushHistory({ input, result, session: ctx.session });
    return result;
  }

  // Plain allow-listed program
  const tokens = input.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  const resolved = resolveProgram(tokens[0]);
  if (!resolved) throw new ApiError(403, 'terminal.blocked', { cmd: tokens[0] });
  const args = tokens.slice(1).map(t => t.replace(/^"|"$/g, ''));
  for (const arg of args) {
    if (/[|&;><`$]/.test(arg)) throw new ApiError(403, 'terminal.blocked', { cmd: arg });
  }
  const result = await runSafe(resolved.file, [...resolved.args, ...args]);
  pushHistory({ input, result, session: ctx.session });
  return result;
}, { role: 'admin', csrf: true });

function pushHistory(entry) {
  history.unshift({ at: Date.now(), input: entry.input, ok: entry.result.ok, actor: entry.session?.username || 'admin' });
  if (history.length > 100) history.length = 100;
  audit('terminal.run', { input: entry.input.slice(0, 200), ok: entry.result.ok }, entry.session);
  logbus.info('app', `terminal: ${entry.input.slice(0, 120)} → ${entry.result.ok ? 'ok' : 'error'}`);
}

GET('/api/terminal/history', async () => ({ history: history.slice(0, 50) }));

POST('/api/terminal/history/clear', async () => { history.length = 0; return { ok: true }; }, { role: 'admin' });
