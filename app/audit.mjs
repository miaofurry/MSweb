/**
 * Audit trail for security-relevant actions (sign-in, settings changes, AI
 * writes, destructive operations). Append-only JSONL plus a small in-memory
 * ring so the UI can page through recent entries without reading the file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { LOGS } from './paths.mjs';
import { scrub } from './crypto.mjs';

const FILE = path.join(LOGS, 'audit.log');
const MAX_LINES = 4000;
const ring = [];

export function audit(action, detail = {}, actor = null) {
  const entry = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ts: Date.now(),
    actor: actor ? { id: actor.userId || actor.id, username: actor.username, ip: actor.ip || '' } : null,
    action,
    ...detail,
  };
  const line = JSON.stringify(entry, (k, v) => (typeof v === 'string' ? scrub(v).slice(0, 500) : v));
  ring.push(entry);
  if (ring.length > MAX_LINES) ring.splice(0, ring.length - MAX_LINES);
  try {
    fs.mkdirSync(LOGS, { recursive: true });
    fs.appendFileSync(FILE, line + '\n');
  } catch { /* audit must not break the app */ }
  return entry;
}

export function listAudit({ limit = 200, action, actor: who, since } = {}) {
  let rows = ring.slice();
  if (action) rows = rows.filter(r => String(r.action).startsWith(action));
  if (who) rows = rows.filter(r => r.actor && r.actor.username === who);
  if (since) rows = rows.filter(r => r.ts >= Number(since));
  return rows.slice(-limit).reverse();
}

export function exportAudit() {
  const rows = ring.map(r => JSON.stringify(r));
  if (fs.existsSync(FILE)) {
    const all = fs.readFileSync(FILE, 'utf8').trim().split('\n').filter(Boolean);
    return all.join('\n');
  }
  return rows.reverse().join('\n');
}

export function stats() {
  const byAction = {};
  for (const row of ring) byAction[row.action] = (byAction[row.action] || 0) + 1;
  return { total: ring.length, byAction };
}

export default { audit, listAudit, exportAudit, stats };
