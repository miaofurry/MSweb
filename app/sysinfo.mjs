/**
 * Host and per-process metrics without native dependencies.
 *
 * Host: os.cpus() deltas, os.totalmem/freemem, fs.statfs.
 * Process: /proc on Linux, PowerShell Get-Process on Windows (cached 3s so a
 * dashboard poll never spawns a shell per tick). If sampling fails we return
 * zeros rather than breaking the dashboard.
 */
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

let prevCpu = os.cpus().map(c => ({ ...c.times }));
let prevAt = Date.now();

export function cpuUsage() {
  const now = os.cpus();
  let idleDelta = 0;
  let totalDelta = 0;
  now.forEach((cpu, i) => {
    const before = prevCpu[i] || cpu.times;
    const t = cpu.times;
    const idle = t.idle - before.idle;
    const total = (t.user + t.nice + t.sys + t.irq + t.idle) - (before.user + before.nice + before.sys + before.irq + before.idle);
    idleDelta += idle;
    totalDelta += total;
  });
  prevCpu = now.map(c => ({ ...c.times }));
  prevAt = Date.now();
  if (totalDelta <= 0) return 0;
  return Math.round((1 - idleDelta / totalDelta) * 1000) / 10;
}

/** Host memory with a synthetic "used by our components" split done by caller. */
export function memory() {
  const total = os.totalmem();
  const free = os.freemem();
  return {
    total,
    free,
    used: total - free,
    percent: Math.round(((total - free) / total) * 1000) / 10,
  };
}

export function diskInfo(target) {
  try {
    const stat = fs.statfsSync(target);
    const total = stat.blocks * stat.bsize;
    const free = stat.bavail * stat.bsize;
    return { total, free, used: total - free, percent: Math.round(((total - free) / total) * 1000) / 10 };
  } catch {
    return { total: 0, free: 0, used: 0, percent: 0 };
  }
}

export function hostInfo() {
  return {
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    release: os.release(),
    node: process.version,
    cpus: os.cpus().length,
    cpuModel: (os.cpus()[0] || {}).model || '',
    uptimeSec: Math.round(os.uptime()),
    processUptimeSec: Math.round(process.uptime()),
    loadavg: os.loadavg ? os.loadavg().map(n => Math.round(n * 100) / 100) : [],
    mem: memory(),
    pid: process.pid,
  };
}

/* ------------------------------------------------------- per-process stats */

const cache = { at: 0, data: {} };

function readProcLinux(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const close = stat.lastIndexOf(')');
    const rest = stat.slice(close + 2).split(' ');
    const utime = Number(rest[11]);
    const stime = Number(rest[12]);
    const rssPages = Number(rest[21]);
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const rss = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] || 0) * 1024;
    return { ticks: utime + stime, rss: rss || rssPages * 4096 };
  } catch {
    return null;
  }
}

const prevTicks = new Map();

export async function processStats(pids) {
  if (Date.now() - cache.at < 2000) return cache.data;
  const result = {};

  if (process.platform === 'win32') {
    const ids = Object.entries(pids).filter(([, pid]) => pid);
    if (ids.length) {
      const filter = ids.map(([, pid]) => `Id=${pid}`).join(' OR ');
      const script = `Get-Process -ErrorAction SilentlyContinue | Where-Object { ${ids.map(([, pid]) => `$_.Id -eq ${pid}`).join(' -or ')} } | Select-Object Id,CPU,WorkingSet64 | ConvertTo-Json -Compress`;
      await new Promise(resolve => {
        execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
          if (err || !stdout) return resolve();
          try {
            const parsed = JSON.parse(stdout);
            const rows = Array.isArray(parsed) ? parsed : [parsed];
            for (const row of rows) {
              result[String(row.Id)] = { rss: row.WorkingSet64 || 0, cpuTotal: row.CPU || 0 };
            }
          } catch { /* ignore */ }
          resolve();
        });
      });
    }
  } else {
    for (const [name, pid] of Object.entries(pids)) {
      if (!pid) continue;
      const sample = readProcLinux(pid);
      if (!sample) continue;
      const before = prevTicks.get(pid);
      const hz = 100;
      const cpu = before ? Math.round(((sample.ticks - before.ticks) / hz) / ((Date.now() - before.at) / 1000) * 1000) / 10 : 0;
      prevTicks.set(pid, { ticks: sample.ticks, at: Date.now() });
      result[name] = { rss: sample.rss, cpu };
    }
  }

  // Map back by pid for Windows rows.
  if (process.platform === 'win32') {
    const byPid = result;
    const mapped = {};
    for (const [name, pid] of Object.entries(pids)) {
      const row = pid ? byPid[String(pid)] : null;
      if (row) mapped[name] = { rss: row.rss, cpu: null };
    }
    cache.at = Date.now();
    cache.data = mapped;
    return mapped;
  }

  cache.at = Date.now();
  cache.data = result;
  return result;
}

export function resetCpuSample() { prevCpu = os.cpus().map(c => ({ ...c.times })); }

export const tmpDir = () => path.join(os.tmpdir(), 'msweb');
