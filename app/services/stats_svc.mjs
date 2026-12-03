/**
 * Statistics: request counts, bandwidth, status codes and top URLs parsed from
 * the Nginx access logs. Results are cached for a few seconds because logs grow.
 */
import fs from 'node:fs';
import path from 'node:path';
import { LOGS, DATA } from '../paths.mjs';
import { cfg } from '../store.mjs';

const CACHE_MS = 5000;
let cache = { at: 0, key: '', data: null };

const ACCESS_CANDIDATES = [
  path.join(LOGS, 'access.log'),
  path.join(DATA, '..', 'components', 'nginx', 'logs', 'access.log'),
];

export function accessLogPath(siteName = '') {
  if (siteName) {
    const specific = path.join(LOGS, `site-${siteName}-access.log`);
    if (fs.existsSync(specific)) return specific;
  }
  for (const file of ACCESS_CANDIDATES) if (fs.existsSync(file)) return file;
  return ACCESS_CANDIDATES[0];
}

// Combined log format:
// 1.2.3.4 - - [10/Oct/2000:13:55:36 -0700] "GET /path HTTP/1.1" 200 2326 "ref" "ua"
const LINE_RE = /^(\S+) \S+ \S+ \[([^\]]+)\] "([A-Z]+) ([^"]*?) (HTTP\/[\d.]+)?" (\d{3}) (\d+|-)(?: "([^"]*)" "([^"]*)")?/;

export function parseAccessLog(text, { limit = 200000 } = {}) {
  const lines = text.split('\n');
  const start = Math.max(0, lines.length - limit);
  const stats = {
    total: 0,
    bytes: 0,
    byStatus: {},
    byMethod: {},
    byHour: {},
    byDay: {},
    topUrls: {},
    topIps: {},
    topReferers: {},
    errors: 0,
    uniqueIps: 0,
  };
  const ips = new Set();
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const [, ip, time, method, url, , status, size] = m;
    const bytes = size === '-' ? 0 : Number(size) || 0;
    stats.total++;
    stats.bytes += bytes;
    stats.byStatus[status] = (stats.byStatus[status] || 0) + 1;
    stats.byMethod[method] = (stats.byMethod[method] || 0) + 1;
    if (Number(status) >= 400) stats.errors++;
    ips.add(ip);
    stats.topIps[ip] = (stats.topIps[ip] || 0) + 1;
    const cleanUrl = url.split('?')[0].slice(0, 120);
    stats.topUrls[cleanUrl] = (stats.topUrls[cleanUrl] || 0) + 1;
    const referer = m[8];
    if (referer && referer !== '-') {
      try { const host = new URL(referer).hostname; stats.topReferers[host] = (stats.topReferers[host] || 0) + 1; } catch { /* ignore */ }
    }
    // Time looks like 10/Oct/2000:13:55:36 -0700
    const tm = /(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):/.exec(time);
    if (tm) {
      const hour = `${tm[4]}:00`;
      stats.byHour[hour] = (stats.byHour[hour] || 0) + 1;
      const day = `${tm[3]}-${tm[2]}-${tm[1]}`;
      stats.byDay[day] = (stats.byDay[day] || 0) + 1;
    }
  }
  stats.uniqueIps = ips.size;
  stats.topUrls = topN(stats.topUrls, 15);
  stats.topIps = topN(stats.topIps, 15);
  stats.topReferers = topN(stats.topReferers, 10);
  return stats;
}

function topN(map, n) {
  return Object.entries(map)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, n);
}

export function summarize({ siteName = '', force = false } = {}) {
  const file = accessLogPath(siteName);
  let size = 0;
  try { size = fs.statSync(file).size; } catch { size = 0; }
  const key = `${file}:${size}:${siteName}`;
  if (!force && cache.data && cache.key === key && Date.now() - cache.at < CACHE_MS) return cache.data;

  let text = '';
  try {
    // Read at most the last 8 MB — enough for a meaningful summary.
    const fd = fs.openSync(file, 'r');
    const readSize = Math.min(size, 8 * 1024 * 1024);
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, Math.max(0, size - readSize));
    fs.closeSync(fd);
    text = buffer.toString('utf8');
  } catch { text = ''; }

  const stats = parseAccessLog(text);
  const data = { file, fileSize: size, ...stats, generatedAt: Date.now() };
  cache = { at: Date.now(), key, data };
  return data;
}

/** Live counters of Nginx traffic per second (for the dashboard sparkline). */
export function liveCounters() {
  const now = Date.now();
  const current = summarize().total;
  const prev = liveCounters.prev || { at: now, total: current };
  liveCounters.prev = { at: now, total: current };
  const dt = Math.max(1, (now - prev.at) / 1000);
  return { total: current, delta: Math.max(0, current - prev.total), perSecond: Math.max(0, (current - prev.total) / dt) };
}

export default { summarize, parseAccessLog, accessLogPath, liveCounters };
