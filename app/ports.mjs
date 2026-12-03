/**
 * Port helpers: pre-flight availability checks (the panel auto-shifts its own
 * port when 8080 is taken) and friendly "who is using it" descriptions.
 */
import net from 'node:net';
import { execFile } from 'node:child_process';

export function isFree(port, host = '127.0.0.1', timeoutMs = 600) {
  return new Promise(resolve => {
    const server = net.createServer();
    let settled = false;
    const done = value => {
      if (settled) return;
      settled = true;
      try { server.close(); } catch { /* ignore */ }
      resolve(value);
    };
    server.once('error', err => done(err.code === 'EADDRNOTAVAIL' ? true : false));
    server.once('listening', () => done(true));
    server.listen({ port, host, exclusive: true });
    setTimeout(() => done(false), timeoutMs).unref?.();
  });
}

export async function findFree(start, host = '127.0.0.1', tries = 60) {
  for (let port = start; port < start + tries && port < 65536; port++) {
    if (await isFree(port, host)) return port;
  }
  return 0;
}

export async function freePorts(start, count, host = '127.0.0.1') {
  const out = [];
  let port = start;
  while (out.length < count && port < 65536) {
    if (await isFree(port, host)) out.push(port);
    port++;
  }
  return out;
}

/** Best-effort: which PID listens on a TCP port (Windows netstat / Linux ss). */
export function listenerOf(port) {
  return new Promise(resolve => {
    const cmd = process.platform === 'win32' ? 'netstat' : 'ss';
    const args = process.platform === 'win32' ? ['-ano', '-p', 'tcp'] : ['-ltnp'];
    execFile(cmd, args, { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        if (!line.includes(String(port))) continue;
        if (process.platform === 'win32') {
          const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i);
          if (m && Number(m[1]) === port) return resolve(Number(m[2]));
        } else {
          const m = line.match(/:(\d+)\s/) && line.match(/pid=(\d+)/);
          if (m && Number(m[1]) === port) return resolve(Number(m[2]));
        }
      }
      resolve(null);
    });
  });
}

export async function describe(port) {
  const free = await isFree(port);
  if (free) return { port, free: true, pid: null };
  const pid = await listenerOf(port);
  return { port, free: false, pid };
}
