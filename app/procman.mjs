/**
 * Process supervision for the bundled components.
 *
 * Goals (in order): never leave a zombie behind, never lose a crash, never
 * restart-loop forever. Every child's stdout/stderr lands in the log hub, the
 * UI sees an honest state (`stopped|starting|running|stopping|crashed|failed`),
 * and a crash-loop guard parks a broken component instead of burning the CPU.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { COMPONENT_PATHS, DATA, RUN, findExecutable, CONF } from './paths.mjs';
import { logbus } from './logbus.mjs';
import { cfg } from './store.mjs';

const IS_WIN = process.platform === 'win32';
const MAX_RESTARTS_WINDOW = 120_000;
const MAX_RESTARTS = 5;

/* ------------------------------------------------------------------ helpers */

const whichCache = new Map();

/** "nginx.exe (pid 7268)" for a port we failed to bind, best effort. */
async function describeListener(port) {
  if (!IS_WIN) {
    // Linux: `ss -ltnp` prints "LISTEN ... users:(("nginx",pid=7268,...))".
    return await new Promise(resolve => {
      execFile('ss', ['-ltnp'], { timeout: 4000 }, (err, stdout) => {
        if (err) return resolve('');
        for (const line of String(stdout).split(/\r?\n/)) {
          if (!line.includes('LISTEN') || !line.includes(`:${port} `)) continue;
          const m = line.match(/users:\(\("([^"]+)"[^)]*pid=(\d+)/);
          if (m) return resolve(`${m[1]} (pid ${m[2]})`);
          // pid-only fallback from the process field
          const pm = line.match(/pid=(\d+)/);
          if (pm) return resolve(`pid ${pm[1]}`);
        }
        resolve('');
      });
    });
  }
  const pid = await new Promise(resolve => {
    execFile('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      for (const line of String(stdout).split(/\r?\n/)) {
        if (!line.includes(`:${port} `) || !line.includes('LISTENING')) continue;
        const tail = line.trim().split(/\s+/).pop();
        if (/^\d+$/.test(tail)) return resolve(Number(tail));
      }
      resolve(null);
    });
  });
  if (!pid) return '';
  const name = await new Promise(resolve => {
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (err, stdout) => {
      const m = err ? null : String(stdout).match(/^"([^"]+)"/m);
      resolve(m ? m[1] : null);
    });
  });
  return `${name || 'unknown'} (pid ${pid})`;
}

function which(binary) {
  if (whichCache.has(binary)) return whichCache.get(binary);
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  let found = null;
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, binary + (binary.toLowerCase().endsWith(ext.toLowerCase()) ? '' : ext));
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) { found = candidate; break; }
      } catch { /* ignore */ }
    }
    if (found) break;
  }
  whichCache.set(binary, found);
  return found;
}

function resolveBinary(dir, names) {
  return findExecutable(dir, names) || which(names[0]);
}

function tcpProbe(port, host = '127.0.0.1', timeoutMs = 500) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host });
    const finish = ok => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function killTree(pid, force = false) {
  return new Promise(resolve => {
    if (!pid) return resolve();
    if (IS_WIN) {
      execFile('taskkill', ['/PID', String(pid), '/T', ...(force ? ['/F'] : [])], { windowsHide: true }, () => resolve());
    } else {
      // Children are spawned detached (own process group), so a negative pid
      // reaches nginx workers / php-cgi children too.
      try { process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM'); }
      catch { try { process.kill(pid, force ? 'SIGKILL' : 'SIGTERM'); } catch { /* gone */ } }
      resolve();
    }
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* -------------------------------------------------------------------- specs */

function nginxSpec() {
  const dir = COMPONENT_PATHS.nginx;
  return {
    label: 'Nginx',
    dir,
    channel: 'nginx',
    port: () => Number(cfg.get('nginx.port', 80)),
    exe: () => resolveBinary(dir, IS_WIN ? ['nginx.exe'] : ['nginx']),
    args: () => {
      const prefix = dir + path.sep;
      const conf = path.join(dir, 'conf', 'nginx.conf');
      return ['-p', prefix, '-c', conf];
    },
    cwd: dir,
    classifyExit: tail => {
      const bind = tail.match(/bind\(\) to [^\s]+:(\d+) failed/i);
      if (bind) {
        return { fatal: true, code: 'nginx.port_busy', message: `端口 ${bind[1]} 已被其他程序占用` };
      }
      if (/could not open error log file|CreateFile\(\) .* failed \(1113/i.test(tail)) {
        return {
          fatal: true,
          code: 'nginx.bad_path',
          message: 'nginx 无法打开安装目录下的文件（路径含中文/特殊字符），请把程序放到纯英文路径',
        };
      }
      return null;
    },
    stop: async () => {
      const exe = resolveBinary(dir, IS_WIN ? ['nginx.exe'] : ['nginx']);
      if (!exe) return false;
      await new Promise(resolve => {
        execFile(exe, ['-p', dir + path.sep, '-s', 'quit'], { cwd: dir, windowsHide: true, timeout: 5000 }, () => resolve());
      });
      return true;
    },
    reload: async () => {
      const exe = resolveBinary(dir, IS_WIN ? ['nginx.exe'] : ['nginx']);
      if (!exe) throw new Error('nginx binary not found');
      const { promisify } = await import('node:util');
      await promisify(execFile)(exe, ['-p', dir + path.sep, '-s', 'reload'], { cwd: dir, windowsHide: true, timeout: 10000 });
    },
  };
}

function mysqlSpec() {
  const dir = COMPONENT_PATHS.mysql;
  return {
    label: 'MySQL',
    dir,
    channel: 'mysql',
    port: () => Number(cfg.get('mysql.port', 3306)),
    readyTimeoutMs: 60_000,
    // A fresh data directory has to be created before mysqld can boot, otherwise
    // it dies with "Failed to find valid data directory" and the user only sees
    // a crash loop.
    prepare: async () => {
      const { prepareDatadir } = await import('./services/mysql_svc.mjs');
      return prepareDatadir();
    },
    exe: () => resolveBinary(dir, IS_WIN ? ['mysqld.exe'] : ['mysqld', 'mariadbd']),
    args: () => {
      const ini = path.join(CONF, 'my.ini');
      // --console is a Windows-only MySQL switch; MariaDB on Linux rejects it.
      return IS_WIN ? ['--defaults-file=' + ini, '--console'] : ['--defaults-file=' + ini];
    },
    cwd: dir,
    stop: async () => {
      const admin = resolveBinary(dir, IS_WIN ? ['mysqladmin.exe'] : ['mysqladmin', 'mariadb-admin']);
      const pass = cfg.secret('mysqlRoot');
      if (admin && pass) {
        const args = ['-uroot', `--port=${cfg.get('mysql.port', 3306)}`, '-p' + pass, 'shutdown'];
        const ok = await new Promise(resolve => {
          execFile(admin, args, { windowsHide: true, timeout: 15000 }, err => resolve(!err));
        });
        if (ok) return true;
      }
      return false;
    },
  };
}

function redisSpec() {
  const dir = COMPONENT_PATHS.redis;
  return {
    label: 'Redis',
    dir,
    channel: 'redis',
    port: () => Number(cfg.get('redis.port', 6379)),
    exe: () => resolveBinary(dir, IS_WIN ? ['redis-server.exe'] : ['redis-server']),
    args: () => {
      const conf = path.join(CONF, 'redis.conf');
      return [conf];
    },
    cwd: dir,
    stop: async () => {
      const cli = resolveBinary(dir, IS_WIN ? ['redis-cli.exe'] : ['redis-cli']);
      if (!cli) return false;
      const pass = cfg.secret('redisPassword');
      const args = ['-h', '127.0.0.1', '-p', String(cfg.get('redis.port', 6379))];
      if (pass) args.push('-a', pass, '--no-auth-warning');
      args.push('shutdown', 'nosave');
      return new Promise(resolve => {
        execFile(cli, args, { windowsHide: true, timeout: 8000 }, err => resolve(!err));
      });
    },
  };
}

function phpSpec() {
  const dir = COMPONENT_PATHS.php;
  const port = () => Number(cfg.get('php.port', 9000));
  return {
    label: 'PHP-FPM (CGI)',
    dir,
    channel: 'php',
    port,
    exe: () => resolveBinary(dir, IS_WIN ? ['php-cgi.exe'] : ['php-cgi']),
    args: () => ['-b', `127.0.0.1:${port()}`, '-c', path.join(dir, 'php.ini')],
    cwd: dir,
    env: { PHP_FCGI_MAX_REQUESTS: '0', PHP_FCGI_CHILDREN: '4' },
  };
}

function frpcSpec() {
  const dir = COMPONENT_PATHS.frp;
  return {
    label: 'frpc',
    dir,
    channel: 'frpc',
    exe: () => resolveBinary(dir, IS_WIN ? ['frpc.exe'] : ['frpc']),
    args: () => ['-c', path.join(CONF, 'frpc.toml')],
    cwd: dir,
    // Nothing to publish yet — say so once instead of spawning a client that
    // exits immediately.
    precondition: () => (cfg.get('frp.tunnels', []).length ? null : '未配置隧道，frpc 未启动'),
    // frpc exits 1 both for "server unreachable" and "no tunnels yet". Neither is
    // worth a crash loop — report it once and let the user fix the config.
    classifyExit: (tail, code) => {
      if (/no proxies|proxy .* not found|no tunnel/i.test(tail)) {
        return { fatal: true, code: 'frp.no_tunnels', message: '未配置隧道，frpc 不启动' };
      }
      const m = tail.match(/(\d{1,3}(?:\.\d{1,3}){3}:\d+)[^\n]*refused/i);
      if (/login to the server failed|connect to server error|connection refused|refused/i.test(tail)) {
        return {
          fatal: true,
          code: 'frp.server_unreachable',
          message: `无法连接 FRP 服务器${m ? ` ${m[1]}` : ''}，请检查服务端地址与密钥`,
        };
      }
      return null;
    },
  };
}

function cloudflaredSpec() {
  const dir = COMPONENT_PATHS.cloudflared;
  return {
    label: 'cloudflared',
    dir,
    channel: 'cloudflared',
    exe: () => resolveBinary(dir, IS_WIN ? ['cloudflared.exe'] : ['cloudflared']),
    args: () => {
      const mode = cfg.get('cf.mode', 'quick');
      if (mode === 'token') {
        const token = cfg.secret('cfToken');
        return ['tunnel', '--no-autoupdate', 'run', ...(token ? ['--token', token] : [])];
      }
      const target = `http://127.0.0.1:${cfg.get('panel.port', 8080)}`;
      return ['tunnel', '--no-autoupdate', '--url', target];
    },
    cwd: dir,
  };
}

const SPEC_BUILDERS = { nginx: nginxSpec, mysql: mysqlSpec, redis: redisSpec, php: phpSpec, frpc: frpcSpec, cloudflared: cloudflaredSpec };
export const START_ORDER = ['mysql', 'redis', 'php', 'nginx', 'frpc', 'cloudflared'];

/* -------------------------------------------------------------------- class */

class ProcMan extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
    this.runtime = Object.fromEntries(Object.keys(SPEC_BUILDERS).map(name => [name, {
      name,
      child: null,
      state: 'stopped',
      pid: null,
      startedAt: 0,
      restarts: 0,
      crashTimes: [],
      lastError: '',
      probeTimer: null,
      restartTimer: null,
      partial: '',
      pendingStop: false,
    }]));
    this.env = null;
  }

  spec(name) {
    const builder = SPEC_BUILDERS[name];
    if (!builder) throw new Error(`unknown component: ${name}`);
    return builder();
  }

  envFor(spec) {
    return {
      ...process.env,
      ...(spec.env || {}),
      TZ: process.env.TZ || 'Asia/Shanghai',
      MSWEB_HOME: DATA.replace(/[\\/]data$/, ''),
    };
  }

  /** Human readable availability, used by the UI before start buttons. */
  availability(name) {
    const spec = this.spec(name);
    const exe = spec.exe();
    return {
      name,
      label: spec.label,
      available: Boolean(exe),
      binary: exe || '',
      expectedIn: spec.dir,
    };
  }

  status(name) {
    const rt = this.runtime[name];
    if (!rt) return null;
    const spec = this.spec(name);
    const av = this.availability(name);
    return {
      name,
      label: spec.label,
      state: rt.state,
      pid: rt.pid,
      running: rt.state === 'running',
      startedAt: rt.startedAt || null,
      uptimeMs: rt.startedAt ? Date.now() - rt.startedAt : 0,
      restarts: rt.restarts,
      lastError: rt.lastError,
      available: av.available,
      binary: av.binary,
      port: spec.port ? spec.port() : null,
    };
  }

  statusAll() {
    return Object.fromEntries(Object.keys(SPEC_BUILDERS).map(name => [name, this.status(name)]));
  }

  set(name, patch, reason) {
    Object.assign(this.runtime[name], patch);
    this.emit('state', { name, reason: reason || null, status: this.status(name) });
  }

  /* --------------------------------------------------------------- start/stop */

  async start(name, { silent = false } = {}) {
    const rt = this.runtime[name];
    if (!rt) throw Object.assign(new Error(`unknown component ${name}`), { code: 'sys.unknown_component' });
    if (rt.state === 'running' || rt.state === 'starting') return this.status(name);

    const spec = this.spec(name);
    const exe = spec.exe();
    if (!exe) {
      // Lite ships no binaries: "not installed" is a normal state, not a crash.
      this.set(name, { state: 'stopped', lastError: `binary missing: ${spec.dir}`, lastErrorCode: 'sys.binary_missing' }, 'missing');
      if (!silent) logbus.error(spec.channel, `cannot start ${spec.label}: executable not found in ${spec.dir}`);
      return this.status(name);
    }

    clearTimeout(rt.restartTimer);
    this.set(name, { state: 'starting', lastError: '', partial: '' }, 'start');

    // Pre-flight: a busy port is the most common reason a component "crashes"
    // straight after start. Say who holds it instead of "exited (code 1)".
    const wantPort = spec.port ? Number(spec.port()) : null;
    if (wantPort) {
      const taken = await new Promise(resolve => {
        const probe = net.createServer();
        probe.once('error', err => resolve(err.code === 'EADDRINUSE' ? true : false));
        probe.once('listening', () => { probe.close(); resolve(false); });
        probe.listen({ port: wantPort, host: '0.0.0.0', exclusive: true });
      });
      if (taken) {
        const who = await describeListener(wantPort);
        const msg = `port ${wantPort} already in use${who ? `: ${who}` : ''}`;
        this.set(name, { state: 'failed', lastError: msg, lastErrorCode: 'sys.port_busy' }, 'port-busy');
        logbus.error(spec.channel, `${spec.label}: ${msg}`);
        return this.status(name);
      }
    }

    if (typeof spec.precondition === 'function') {
      const why = spec.precondition();
      if (why) {
        this.set(name, { state: 'stopped', lastError: why, lastErrorCode: 'sys.not_configured' }, 'precondition');
        if (!silent) logbus.info(spec.channel, why);
        return this.status(name);
      }
    }

    if (typeof spec.prepare === 'function') {
      try {
        await spec.prepare();
      } catch (err) {
        const msg = `preparation failed: ${err.message}`;
        this.set(name, { state: 'failed', lastError: msg, lastErrorCode: 'sys.prepare_failed' }, 'prepare-failed');
        logbus.error(spec.channel, `${spec.label}: ${msg}`);
        return this.status(name);
      }
    }

    let args;
    try {
      args = spec.args();
    } catch (err) {
      this.set(name, { state: 'failed', lastError: err.message }, 'config');
      if (!silent) logbus.error(spec.channel, `cannot build arguments: ${err.message}`);
      return this.status(name);
    }

    if (!silent) logbus.info(spec.channel, `starting ${spec.label}: ${path.basename(exe)} ${args.join(' ')}`);

    let child;
    try {
      child = spawn(exe, args, {
        cwd: spec.cwd || undefined,
        env: this.envFor(spec),
        windowsHide: true,
        // On Linux a detached child leads its own process group — that is how
        // `stop` can take nginx workers / php-cgi helpers down with the master.
        detached: !IS_WIN,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      this.set(name, { state: 'failed', lastError: err.message }, 'spawn');
      logbus.error(spec.channel, `spawn failed: ${err.message}`);
      return this.status(name);
    }

    this.set(name, { child, pid: child.pid, startedAt: Date.now() }, 'spawned');
    this.writePid(name, child.pid);

    const onData = stream => chunk => {
      const text = chunk.toString('utf8');
      rt.partial += text;
      const lines = rt.partial.split(/\r?\n/);
      rt.partial = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) logbus.log(spec.channel, 'info', line);
      }
      rt.tail = (rt.tail || []).concat(lines).slice(-60);
    };
    child.stdout.on('data', onData('stdout'));
    child.stderr.on('data', onData('stderr'));

    child.once('error', err => {
      this.set(name, { lastError: err.message }, 'error');
      logbus.error(spec.channel, `${spec.label} error: ${err.message}`);
    });

    child.once('exit', (code, signal) => {
      const wasStopping = rt.pendingStop || rt.state === 'stopping';
      const uptime = rt.startedAt ? Date.now() - rt.startedAt : 0;
      this.set(name, { child: null, pid: null, startedAt: 0, pendingStop: false }, 'exit');
      if (rt.partial.trim()) { logbus.log(spec.channel, 'info', rt.partial.trim()); rt.partial = ''; }
      this.removePid(name);

      if (wasStopping) {
        this.set(name, { state: 'stopped' }, 'stopped');
        logbus.info(spec.channel, `${spec.label} stopped`);
        return;
      }

      // Unexpected exit.
      const crashCode = signal ? `signal ${signal}` : `code ${code}`;
      const tail = (rt.tail || []).join('\n');
      rt.tail = [];
      const hint = spec.classifyExit ? spec.classifyExit(tail, code) : null;
      if (hint && hint.fatal) {
        this.set(name, { state: 'failed', lastError: hint.message, lastErrorCode: hint.code }, 'exit-fatal');
        logbus.error(spec.channel, `${spec.label}: ${hint.message}`);
        return; // do not restart-loop a configuration problem
      }
      this.set(name, { state: 'crashed', lastError: hint?.message || `exited (${crashCode})` }, 'crash');
      logbus.error(spec.channel, `${spec.label} exited unexpectedly (${crashCode}, uptime ${Math.round(uptime / 1000)}s)`);

      const now = Date.now();
      rt.crashTimes = rt.crashTimes.filter(t => now - t < MAX_RESTARTS_WINDOW);
      rt.crashTimes.push(now);

      if (!cfg.get(`${this.cfgPrefix(name)}.autoRestart`, true)) return;
      if (rt.crashTimes.length > MAX_RESTARTS) {
        this.set(name, { state: 'failed', lastError: 'crash loop: giving up' }, 'crash-loop');
        logbus.error(spec.channel, `${spec.label} crashed ${rt.crashTimes.length} times in ${MAX_RESTARTS_WINDOW / 1000}s — auto restart disabled`);
        return;
      }
      const delay = Math.min(30_000, 1000 * 2 ** rt.crashTimes.length);
      rt.restarts += 1;
      logbus.warn(spec.channel, `restarting ${spec.label} in ${delay / 1000}s`);
      rt.restartTimer = setTimeout(() => { this.start(name, { silent: true }).catch(() => {}); }, delay);
      if (rt.restartTimer.unref) rt.restartTimer.unref();
    });

    // Mark running once the port answers (or after a grace period without a port).
    const probePort = spec.port ? spec.port() : 0;
    const deadline = Date.now() + (spec.readyTimeoutMs || 25_000);
    const poll = async () => {
      if (this.runtime[name].state !== 'starting') return;
      if (probePort) {
        if (await tcpProbe(probePort)) {
          this.set(name, { state: 'running' }, 'ready');
          logbus.info(spec.channel, `${spec.label} is listening on 127.0.0.1:${probePort}`);
          return;
        }
      } else if (Date.now() - rt.startedAt > 1500) {
        this.set(name, { state: 'running' }, 'ready');
        return;
      }
      if (Date.now() > deadline) {
        this.set(name, { state: 'running', lastError: 'port not confirmed yet' }, 'ready-timeout');
        logbus.warn(spec.channel, `${spec.label} started but port ${probePort} is not answering yet`);
        return;
      }
      rt.probeTimer = setTimeout(poll, 400);
    };
    poll();

    return this.status(name);
  }

  cfgPrefix(name) {
    return name === 'frpc' ? 'frp' : name;
  }

  async stop(name, { force = false, silent = false } = {}) {
    const rt = this.runtime[name];
    if (!rt || !rt.child) {
      if (rt) this.set(name, { state: 'stopped', pid: null }, 'stopped');
      this.removePid(name);
      return this.status(name);
    }
    const spec = this.spec(name);
    clearTimeout(rt.probeTimer);
    clearTimeout(rt.restartTimer);
    this.set(name, { state: 'stopping', pendingStop: true }, 'stop');

    // Prefer the component's own graceful shutdown.
    let graceful = false;
    if (spec.stop && !force) {
      try { graceful = await spec.stop(); } catch { graceful = false; }
    }
    if (!graceful) {
      try { rt.child.kill(IS_WIN ? undefined : 'SIGTERM'); } catch { /* ignore */ }
    }

    const deadline = Date.now() + (force ? 1500 : 12_000);
    while (Date.now() < deadline) {
      if (!rt.child || rt.child.exitCode !== null) break;
      await sleep(150);
    }
    if (rt.child && rt.child.exitCode === null) {
      await killTree(rt.pid, true);
      await sleep(300);
    }
    this.set(name, { child: null, pid: null, startedAt: 0, pendingStop: false, state: 'stopped' }, 'stopped');
    this.removePid(name);
    if (!silent) logbus.info(spec.channel, `${spec.label} stopped`);
    return this.status(name);
  }

  async restart(name) {
    await this.stop(name, { silent: true });
    await sleep(250);
    return this.start(name, { silent: true });
  }

  /* ------------------------------------------------------------------- misc */

  async reloadNginx() {
    const spec = this.spec('nginx');
    if (!this.status('nginx').running) throw Object.assign(new Error('nginx is not running'), { code: 'sys.not_running' });
    await spec.reload();
    logbus.info('nginx', 'configuration reloaded');
  }

  writePid(name, pid) {
    try {
      fs.mkdirSync(RUN, { recursive: true });
      fs.writeFileSync(path.join(RUN, `${name}.pid`), String(pid));
    } catch { /* ignore */ }
  }

  removePid(name) {
    try { fs.unlinkSync(path.join(RUN, `${name}.pid`)); } catch { /* ignore */ }
  }

  /** Kill leftovers from a previous crashed instance (Windows keeps children alive). */
  reapOrphans() {
    let names = [];
    try { names = fs.readdirSync(RUN).filter(f => f.endsWith('.pid')); } catch { return; }
    for (const file of names) {
      const name = file.replace('.pid', '');
      try {
        const pid = Number(fs.readFileSync(path.join(RUN, file), 'utf8').trim());
        if (!pid) continue;
        process.kill(pid, 0); // throws when the pid is free
        if (!IS_WIN) { try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ } }
        else execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
        logbus.warn('app', `reaped stray ${name} process ${pid}`);
      } catch { /* not running */ }
      try { fs.unlinkSync(path.join(RUN, file)); } catch { /* ignore */ }
    }
  }

  async startEnabled({ silent = true } = {}) {
    const results = {};
    for (const name of START_ORDER) {
      const prefix = this.cfgPrefix(name);
      if (!cfg.get(`${prefix}.enabled`, false)) { results[name] = 'disabled'; continue; }
      if (name === 'frpc' && !cfg.get('frp.enabled') && !cfg.get('frp.tunnels', []).length) { results[name] = 'disabled'; continue; }
      if (name === 'cloudflared' && !cfg.get('cf.enabled')) { results[name] = 'disabled'; continue; }
      const st = await this.start(name, { silent });
      results[name] = st.state;
    }
    return results;
  }

  async shutdownAll() {
    for (const name of [...START_ORDER].reverse()) {
      try { await this.stop(name, { force: false, silent: true }); } catch { /* ignore */ }
    }
    this.emit('shutdown');
  }
}

export const procs = new ProcMan();
export default procs;
