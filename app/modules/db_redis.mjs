/**
 * Redis panel API (keys, values, memory, slowlog, raw console).
 */
import { GET, POST, DELETE, bad, ApiError } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { audit } from '../audit.mjs';
import { redis } from '../services/redis_svc.mjs';
import { procs } from '../procman.mjs';

const KEY_LIMIT = 1000;

async function guard() {
  const status = procs.status('redis');
  if (!status.available) throw new ApiError(503, 'db.redis_unavailable');
  if (!status.running) throw new ApiError(503, 'db.redis_unavailable');
  const ping = await redis.ping();
  if (!ping.ok) throw new ApiError(503, 'db.redis_unavailable');
}

GET('/api/redis/status', async () => {
  const status = procs.status('redis');
  const base = {
    available: status.available,
    running: status.running,
    state: status.state,
    port: cfg.get('redis.port', 6379),
    hasPassword: Boolean(cfg.secret('redisPassword')),
    version: '',
    keys: 0,
    memory: null,
    ok: false,
  };
  if (!status.running) return base;
  try {
    const info = await redis.info();
    const memory = await redis.memoryStats();
    return {
      ...base,
      ok: true,
      version: info.redis_version || '',
      keys: Number(/(?:keys=)(\d+)/.exec(info.db0 || '')?.[1] || 0),
      memory,
      uptimeSec: Number(info.uptime_in_seconds || 0),
      connectedClients: Number(info.connected_clients || 0),
      role: info.role || '',
    };
  } catch (err) {
    return { ...base, error: err.message };
  }
});

GET('/api/redis/keys', async ctx => {
  await guard();
  const pattern = ctx.query.pattern || '*';
  const limit = Math.min(KEY_LIMIT, Number(ctx.query.limit || 300));
  const keys = await redis.keysWithMeta(pattern, limit);
  return { keys, pattern, limited: keys.length >= limit };
});

GET('/api/redis/key', async ctx => {
  await guard();
  const key = ctx.query.key;
  if (!key) throw bad('error.bad_request');
  const value = await redis.valueOf(key);
  if (!value) throw new ApiError(404, 'db.redis_key_missing', { key });
  return value;
});

POST('/api/redis/key', async ctx => {
  await guard();
  const body = await ctx.json_body();
  if (!body.key) throw bad('error.bad_request');
  const result = await redis.setValue(body.key, body);
  audit('redis.key_written', { key: body.key, type: body.type }, ctx.session);
  return result;
}, { role: 'admin' });

DELETE('/api/redis/key', async ctx => {
  await guard();
  const key = ctx.query.key;
  if (!key) throw bad('error.bad_request');
  const deleted = await redis.del(key);
  audit('redis.key_deleted', { key }, ctx.session);
  return { deleted };
}, { role: 'admin' });

POST('/api/redis/expire', async ctx => {
  await guard();
  const body = await ctx.json_body();
  return redis.expire(body.key, body.seconds);
}, { role: 'admin' });

POST('/api/redis/flushdb', async ctx => {
  await guard();
  const body = await ctx.json_body();
  if (!body.confirm) throw bad('error.confirm_required');
  await redis.flushdb();
  audit('redis.flushed', {}, ctx.session);
  return { ok: true };
}, { role: 'admin' });

GET('/api/redis/slowlog', async () => {
  await guard();
  return { entries: await redis.slowlog(30) };
});

/** Raw console — restricted to safe verbs so it cannot reconfigure the server. */
const ALLOWED = new Set(['GET', 'SET', 'DEL', 'TTL', 'TYPE', 'KEYS', 'SCAN', 'HGET', 'HGETALL', 'HSET', 'LRANGE',
  'LLEN', 'SMEMBERS', 'SCARD', 'ZRANGE', 'ZCARD', 'EXISTS', 'MEMORY', 'INFO', 'DBSIZE', 'PING', 'EXP', 'PTTL']);

POST('/api/redis/command', async ctx => {
  await guard();
  const body = await ctx.json_body();
  const raw = String(body.command || '').trim();
  if (!raw) throw bad('error.bad_request');
  const parts = raw.match(/(?:[^\s"]+|"[^"]*")+/g)?.map(p => p.replace(/^"|"$/g, '')) || [];
  const verb = (parts[0] || '').toUpperCase();
  if (!ALLOWED.has(verb)) throw new ApiError(403, 'terminal.blocked', { cmd: verb });
  const result = await redis.command(...parts);
  return { result: Array.isArray(result) ? result : result ?? null, verb };
}, { role: 'admin' });
