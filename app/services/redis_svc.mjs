/**
 * Redis client speaking RESP directly over a TCP socket (no dependency).
 * A single connection is reused; concurrent callers are queued in order.
 */
import net from 'node:net';
import { cfg } from '../store.mjs';

const CRLF = '\r\n';

export class RedisClient {
  constructor() {
    this.socket = null;
    this.connected = false;
    this.connecting = null;
    this.buffer = Buffer.alloc(0);
    this.pending = [];
    this.lastError = '';
  }

  options() {
    return {
      host: '127.0.0.1',
      port: Number(cfg.get('redis.port', 6379)),
      password: cfg.secret('redisPassword') || '',
    };
  }

  async connect() {
    if (this.connected) return this;
    if (this.connecting) return this.connecting;
    this.connecting = new Promise((resolve, reject) => {
      const { host, port, password } = this.options();
      const socket = net.connect({ host, port });
      socket.setNoDelay(true);
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('redis connect timeout')); }, 4000);

      socket.once('connect', async () => {
        clearTimeout(timer);
        this.socket = socket;
        this.connected = true;
        this.buffer = Buffer.alloc(0);
        socket.on('data', chunk => this.onData(chunk));
        socket.on('close', () => this.onClose());
        socket.on('error', err => { this.lastError = err.message; });
        try {
          if (password) await this.command('AUTH', password);
          await this.command('PING');
          resolve(this);
        } catch (err) {
          reject(err);
        }
      });
      socket.once('error', err => { clearTimeout(timer); this.lastError = err.message; reject(err); });
    }).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  onClose() {
    this.connected = false;
    this.socket = null;
    const pending = this.pending;
    this.pending = [];
    for (const entry of pending) entry.reject(new Error('redis connection closed'));
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const parsed = this.parse(this.buffer, 0);
      if (!parsed) break;
      this.buffer = this.buffer.subarray(parsed.end);
      const entry = this.pending.shift();
      if (!entry) continue;
      if (parsed.error) entry.reject(new Error(parsed.error));
      else entry.resolve(parsed.value);
    }
  }

  parse(buf, offset) {
    if (offset >= buf.length) return null;
    const lineEnd = buf.indexOf(CRLF, offset);
    if (lineEnd === -1) return null;
    const header = buf.subarray(offset, lineEnd).toString('utf8');
    const type = header[0];
    const rest = header.slice(1);
    const next = lineEnd + 2;

    if (type === '+') return { value: rest, end: next };
    if (type === '-') return { error: rest, end: next };
    if (type === ':') return { value: Number(rest), end: next };
    if (type === '$') {
      const len = Number(rest);
      if (len === -1) return { value: null, end: next };
      if (buf.length < next + len + 2) return null;
      return { value: buf.subarray(next, next + len).toString('utf8'), end: next + len + 2 };
    }
    if (type === '*') {
      const count = Number(rest);
      if (count === -1) return { value: null, end: next };
      const arr = [];
      let cursor = next;
      for (let i = 0; i < count; i++) {
        const item = this.parse(buf, cursor);
        if (!item) return null;
        if (item.error) return { error: item.error, end: item.end };
        arr.push(item.value);
        cursor = item.end;
      }
      return { value: arr, end: cursor };
    }
    return { error: `unknown RESP type ${type}`, end: next };
  }

  async command(...args) {
    await this.connect();
    const flat = args.flat().filter(a => a !== undefined && a !== null).map(a => String(a));
    const payload = `*${flat.length}${CRLF}` + flat.map(a => `$${Buffer.byteLength(a)}${CRLF}${a}${CRLF}`).join('');
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.socket.write(payload);
      setTimeout(() => {
        const idx = this.pending.findIndex(p => p.resolve === resolve);
        if (idx >= 0) { this.pending.splice(idx, 1); reject(new Error('redis command timeout')); }
      }, 8000).unref?.();
    });
  }

  async close() {
    if (this.socket) { try { this.socket.end(); } catch { /* ignore */ } }
    this.socket = null;
    this.connected = false;
  }

  /* ------------------------------------------------------------ high level */

  async ping() {
    try { const res = await this.command('PING'); return { ok: res === 'PONG', reply: res }; }
    catch (err) { return { ok: false, reply: err.message }; }
  }

  async info() {
    const raw = await this.command('INFO');
    return parseInfo(raw);
  }

  async dbsize() { return Number(await this.command('DBSIZE')); }

  async scan(pattern = '*', count = 200, cursor = '0') {
    const res = await this.command('SCAN', cursor, 'MATCH', pattern || '*', 'COUNT', count);
    return { cursor: res[0], keys: res[1] || [] };
  }

  async keysWithMeta(pattern = '*', limit = 500) {
    const out = [];
    let cursor = '0';
    do {
      const page = await this.scan(pattern, Math.min(500, limit), cursor);
      cursor = page.cursor;
      for (const key of page.keys) {
        if (out.length >= limit) break;
        const [type, ttl, size] = await Promise.all([
          this.command('TYPE', key),
          this.command('TTL', key),
          this.command('MEMORY', 'USAGE', key).catch(() => null),
        ]);
        out.push({ key, type, ttl, size: size ? Number(size) : null });
      }
    } while (cursor !== '0' && out.length < limit);
    out.sort((a, b) => a.key.localeCompare(b.key));
    return out;
  }

  async valueOf(key) {
    const type = await this.command('TYPE', key);
    if (type === 'none') return null;
    const ttl = Number(await this.command('TTL', key));
    const size = Number(await this.command('MEMORY', 'USAGE', key).catch(() => 0)) || null;
    let value;
    if (type === 'string') value = await this.command('GET', key);
    else if (type === 'list') value = await this.command('LRANGE', key, 0, 199);
    else if (type === 'set') value = await this.command('SMEMBERS', key);
    else if (type === 'zset') value = await this.command('ZRANGE', key, 0, 199, 'WITHSCORES');
    else if (type === 'hash') {
      const flat = await this.command('HGETALL', key);
      const obj = {};
      for (let i = 0; i < flat.length; i += 2) obj[flat[i]] = flat[i + 1];
      value = obj;
    } else if (type === 'stream') {
      value = await this.command('XRANGE', key, '-', '+', 'COUNT', 50);
    } else value = null;
    return { key, type, ttl, size, value };
  }

  async setValue(key, { type = 'string', value, ttl = -1 }) {
    await this.command('DEL', key);
    if (type === 'string') {
      await this.command('SET', key, String(value ?? ''));
    } else if (type === 'list' && Array.isArray(value)) {
      if (value.length) await this.command('RPUSH', key, ...value);
    } else if (type === 'set' && Array.isArray(value)) {
      if (value.length) await this.command('SADD', key, ...value);
    } else if (type === 'zset' && Array.isArray(value)) {
      const args = [];
      for (const item of value) args.push(Number(item.score || 0), String(item.member ?? item));
      if (args.length) await this.command('ZADD', key, ...args);
    } else if (type === 'hash' && value && typeof value === 'object') {
      const args = [];
      for (const [field, val] of Object.entries(value)) args.push(field, String(val));
      if (args.length) await this.command('HSET', key, ...args);
    }
    if (Number(ttl) > 0) await this.command('EXPIRE', key, Number(ttl));
    return { key, type };
  }

  async del(key) { return Number(await this.command('DEL', key)); }
  async rename(from, to) { await this.command('RENAME', from, to); return { from, to }; }
  async expire(key, seconds) { await this.command('EXPIRE', key, Number(seconds)); return { key, seconds }; }
  async persist(key) { await this.command('PERSIST', key); return { key }; }

  async flushdb() { await this.command('FLUSHDB'); return { ok: true }; }

  async memoryStats() {
    const info = await this.info();
    return {
      usedMemory: Number(info.used_memory || 0),
      usedMemoryHuman: info.used_memory_human || '',
      peakMemoryHuman: info.used_memory_peak_human || '',
      maxMemory: Number(info.maxmemory || 0),
      maxMemoryPolicy: info.maxmemory_policy || '',
      fragments: info.mem_fragmentation_ratio || '',
      keys: Number(info.db0 ? (/(?:keys=)(\d+)/.exec(info.db0)?.[1] || 0) : 0),
    };
  }

  async slowlog(limit = 30) {
    const rows = await this.command('SLOWLOG', 'GET', limit);
    return (rows || []).map(r => ({ id: r[0], ts: r[1], micros: r[2], command: (r[3] || []).join(' ') }));
  }
}

export function parseInfo(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

export const redis = new RedisClient();
export const available = () => true; // always available in-process; server may not be running
export default redis;
