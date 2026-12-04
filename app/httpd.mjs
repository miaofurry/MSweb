/**
 * HTTP layer: routing, auth/CSRF hooks, JSON bodies, streaming uploads, SSE.
 *
 * No framework — node:http only. Handlers receive a small context object and
 * either return a value (serialised as { ok:true, data }) or throw ApiError
 * (serialised as { ok:false, code, params }) so the UI can translate messages.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { URL } from 'node:url';
import { WEB, TMP, LOGS } from './paths.mjs';
import { logbus } from './logbus.mjs';
import { cfg } from './store.mjs';
import { promptOf } from './messages.mjs';
import { VERSION } from './version.mjs';

const MAX_JSON = 8 * 1024 * 1024;
export const MAX_UPLOAD = 2 * 1024 * 1024 * 1024;

export class ApiError extends Error {
  constructor(status, code, params = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.params = params;
  }
}

export const bad = (code, params) => new ApiError(400, code, params);
export const denied = (code = 'error.forbidden') => new ApiError(403, code);
export const notFound = (code = 'error.not_found') => new ApiError(404, code);

const routes = [];

// Desktop build: the window is already the user's own machine, so there is no
// sign-in. A fixed pseudo session keeps every handler and the CSRF check happy.
// Read at request time: main.mjs sets the flag after modules are imported.
const isDesktop = () => process.env.MSWEB_DESKTOP === '1';
// The .exe launcher sets this: whoever double-clicks the app gets the panel
// without a password, but only from the same machine (requests from 127.0.0.1).
// Starting from a terminal (start.bat / node app/main.mjs) keeps the password.
const isLocalTrust = () => process.env.MSWEB_LOCAL_TRUST === '1';
const isLoopback = ip => {
  const s = String(ip || '').replace(/^::ffff:/, '');
  return s === '::1' || s.startsWith('127.');
};
const DESKTOP_SESSION = Object.freeze({
  sid: 'desktop',
  userId: 'desktop-local',
  username: 'local',
  role: 'admin',
  mustChange: false,
  csrf: 'desktop-local',
  ip: '127.0.0.1',
  createdAt: Date.now(),
});
const LOCAL_SESSION = Object.freeze({
  sid: 'local-trust',
  userId: 'local-trust',
  username: 'local',
  role: 'admin',
  mustChange: false,
  csrf: 'local-trust',
  ip: '127.0.0.1',
  createdAt: Date.now(),
});
let authHook = null;
let staticRoot = WEB;

export function setAuthHooks(hooks) { authHook = hooks; }
export function setStaticRoot(dir) { staticRoot = dir; }

/**
 * register('GET', '/api/sites/:id', handler, { auth:true, role:'admin', csrf:true })
 * Handlers receive ctx and may return any JSON-serialisable value.
 */
export function register(method, pattern, handler, opts = {}) {
  const segments = pattern.split('/').filter(Boolean);
  routes.push({ method: method.toUpperCase(), segments, handler, opts, pattern });
}

export const GET = (p, h, o) => register('GET', p, h, o);
export const POST = (p, h, o) => register('POST', p, h, o);
export const PUT = (p, h, o) => register('PUT', p, h, o);
export const PATCH = (p, h, o) => register('PATCH', p, h, o);
export const DELETE = (p, h, o) => register('DELETE', p, h, o);

function match(route, method, segments) {
  if (route.method !== method) return null;
  if (route.segments.length !== segments.length) return null;
  const params = {};
  for (let i = 0; i < segments.length; i++) {
    const spec = route.segments[i];
    if (spec.startsWith(':')) params[spec.slice(1)] = decodeURIComponent(segments[i]);
    else if (spec !== segments[i]) return null;
  }
  return params;
}

/* ------------------------------------------------------------------ cookies */

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

/* ------------------------------------------------------------------- uploads */

/**
 * Streaming multipart parser: never buffers a whole file in memory.
 * Returns { fields, files:[{name,filename,contentType,size,path}] }.
 */
async function parseMultipart(req, boundary) {
  const delimiter = Buffer.from(`--${boundary}`);
  const { createWriteStream } = await import('node:fs');
  const fields = {};
  const files = [];
  const keep = delimiter.length + 8;

  let buffer = Buffer.alloc(0);
  let state = 'preamble'; // preamble | headers | body | done
  let part = null;
  let sink = null;
  let sinkSize = 0;
  let sinkPath = null;

  const closePart = () => new Promise(resolve => {
    if (!part) { resolve(); return; }
    const info = { name: part.name, filename: part.filename, contentType: part.contentType, size: sinkSize, path: sinkPath };
    const stream = sink;
    sink = null;
    const finish = () => {
      if (info.filename) {
        files.push(info);
      } else {
        let value = '';
        try { value = fs.readFileSync(info.path, 'utf8'); } catch { value = ''; }
        fields[info.name] = value;
        try { fs.unlinkSync(info.path); } catch { /* ignore */ }
      }
      part = null;
      sinkSize = 0;
      sinkPath = null;
      resolve();
    };
    if (stream) { stream.once('close', finish); stream.end(); }
    else finish();
  });

  const startPart = headersText => {
    const headers = {};
    for (const line of headersText.split('\r\n')) {
      const i = line.indexOf(':');
      if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
    const disp = headers['content-disposition'] || '';
    const name = /name="([^"]*)"/.exec(disp)?.[1] || '';
    const filename = /filename="([^"]*)"/.exec(disp)?.[1] || '';
    part = { name, filename, contentType: headers['content-type'] || '' };
    sinkPath = path.join(TMP, `u_${crypto.randomBytes(8).toString('hex')}${filename ? path.extname(filename) : '.part'}`);
    sink = createWriteStream(sinkPath);
    sinkSize = 0;
  };

  for await (const chunk of req) {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    if (buffer.length > MAX_UPLOAD) throw new ApiError(413, 'error.payload');

    // Advance the state machine as far as the buffer allows.
    for (;;) {
      if (state === 'preamble') {
        const idx = buffer.indexOf(delimiter);
        if (idx === -1) { buffer = buffer.subarray(Math.max(0, buffer.length - keep)); break; }
        buffer = buffer.subarray(idx + delimiter.length);
        state = 'headers';
        continue;
      }
      if (state === 'headers') {
        if (buffer.length >= 2 && buffer[0] === 0x2d && buffer[1] === 0x2d) { // "--" closing
          state = 'done';
          break;
        }
        // Skip the CRLF that follows the delimiter.
        if (buffer.length < 2) break;
        if (buffer[0] === 0x0d && buffer[1] === 0x0a) buffer = buffer.subarray(2);
        const end = buffer.indexOf('\r\n\r\n');
        if (end === -1) break;
        startPart(buffer.subarray(0, end).toString('utf8'));
        buffer = buffer.subarray(end + 4);
        state = 'body';
        continue;
      }
      if (state === 'body') {
        const needle = Buffer.concat([Buffer.from('\r\n'), delimiter]);
        const idx = buffer.indexOf(needle);
        if (idx === -1) {
          if (buffer.length > keep) {
            const flushable = buffer.subarray(0, buffer.length - keep);
            sink.write(flushable);
            sinkSize += flushable.length;
            buffer = buffer.subarray(buffer.length - keep);
          }
          break;
        }
        const body = buffer.subarray(0, idx);
        if (body.length) { sink.write(body); sinkSize += body.length; }
        await closePart();
        buffer = buffer.subarray(idx + 2 + delimiter.length);
        state = 'headers';
        continue;
      }
      break;
    }
    if (state === 'done') break;
  }

  await closePart();
  for (const file of files) {
    if (!file.filename) continue;
    // Browsers send the bare name in filename= and the path in the part name for
    // directory uploads; strip any path component for safety.
    file.filename = path.basename(file.filename.replace(/\\/g, '/'));
  }
  return { fields, files };
}

/* ------------------------------------------------------------------ context */

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new ApiError(413, 'error.payload')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function buildContext(req, res, params, url) {
  const cookies = parseCookies(req.headers.cookie);
  const session = authHook?.resolve?.(cookies.msweb_sid) || null;
  const lang = (req.headers['x-msweb-lang'] || cookies.msweb_lang || 'zh').toLowerCase() === 'en' ? 'en' : 'zh';
  const ctx = {
    req,
    res,
    params,
    url,
    query: Object.fromEntries(url.searchParams.entries()),
    cookies,
    lang,
    session,
    ip: clientIp(req),
    setCookie(name, value, opts = {}) {
      const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
      if (opts.maxAge) parts.push(`Max-Age=${opts.maxAge}`);
      res.appendHeader?.('Set-Cookie', parts.join('; '));
      return ctx;
    },
    clearCookie(name) {
      res.appendHeader?.('Set-Cookie', `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`);
      return ctx;
    },
    json(payload, status = 200) {
      const body = JSON.stringify(payload);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
      return ctx;
    },
    text(body, status = 200, type = 'text/plain; charset=utf-8') {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
      return ctx;
    },
    redirect(location) {
      res.writeHead(302, { Location: location });
      res.end();
      return ctx;
    },
    async json_body() {
      const raw = await readBody(req, MAX_JSON);
      if (!raw.length) return {};
      try {
        const parsed = JSON.parse(raw.toString('utf8'));
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        throw bad('error.json');
      }
    },
    async form() {
      const raw = await readBody(req, MAX_JSON);
      return Object.fromEntries(new URLSearchParams(raw.toString('utf8')).entries());
    },
    async multipart() {
      const ctype = req.headers['content-type'] || '';
      const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(ctype);
      if (!ctype.toLowerCase().includes('multipart/form-data') || !m) throw bad('error.multipart');
      return parseMultipart(req, (m[1] || m[2]).trim());
    },
    raw: () => readBody(req, MAX_JSON),
  };
  return ctx;
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (cfg.get('panel.trustProxy') && forwarded) return String(forwarded).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

/* -------------------------------------------------------------- rate limits */

const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let entry = buckets.get(key);
  if (!entry || now - entry.start > windowMs) entry = { start: now, count: 0 };
  entry.count += 1;
  buckets.set(key, entry);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (now - v.start > windowMs * 2) buckets.delete(k);
  }
  return entry.count <= max;
}

/* ---------------------------------------------------------------- static --- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.json': 'application/json; charset=utf-8',
};

// Extra static handlers (plugin assets) get first refusal on GET/HEAD.
const extraStatic = [];
export function addStaticHandler(fn) { extraStatic.push(fn); }

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(staticRoot, rel);
  const resolved = path.resolve(file);
  if (!resolved.startsWith(path.resolve(staticRoot))) {
    res.writeHead(403).end('forbidden');
    return true;
  }
  let stat;
  try { stat = fs.statSync(resolved); } catch { return false; }
  if (stat.isDirectory()) {
    if (!pathname.endsWith('/')) { res.writeHead(301, { Location: pathname + '/' }); res.end(); return true; }
    return serveStatic(req, res, path.posix.join(pathname, 'index.html'));
  }
  const etag = `W/"${stat.size}-${stat.mtimeMs}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return true; }
  const type = MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    ETag: etag,
    'Cache-Control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=60',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(resolved).pipe(res);
  return true;
}

/* -------------------------------------------------------------------- SSE --- */

export function sseStart(req, res, { onClose } = {}) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* ignore */ } }, 20000);
  const end = () => { clearInterval(ping); try { onClose?.(); } catch { /* ignore */ } };
  req.on('close', end);
  req.on('error', end);
  return {
    send(event, data) {
      try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* client gone */ }
    },
    end,
  };
}

/* ------------------------------------------------------------------ server */

export function createServer() {
  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400).end('bad url'); return; }
    const pathname = url.pathname;

    // Security headers for everything (panel is local-only by default).
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');

    if (pathname.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      await handleApi(req, res, url, started);
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      for (const handler of extraStatic) {
        try { if (handler(req, res, pathname)) return; } catch { /* fall through */ }
      }
      if (serveStatic(req, res, pathname)) return;
      // SPA fallback for client-side routes.
      if (!path.extname(pathname) && serveStatic(req, res, '/index.html')) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 not found');
      return;
    }
    res.writeHead(405).end('method not allowed');
  });

  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  return server;
}

async function handleApi(req, res, url, started) {
  const pathname = url.pathname;
  const method = req.method.toUpperCase();
  const segments = pathname.split('/').filter(Boolean).map(s => {
    try { return decodeURIComponent(s); } catch { return s; }
  });

  const respond = (status, payload) => {
    const body = JSON.stringify(payload);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  };

  try {
    if (pathname === '/api/health') {
      respond(200, { ok: true, data: { status: 'ok', version: process.env.MSWEB_VERSION || VERSION, time: Date.now(), pid: process.pid, platform: process.platform, node: process.version, host: os.hostname() } });
      return;
    }

    // Login rate limiting (brute-force protection lives in the auth module).
    if (pathname === '/api/auth/login' && !rateLimit(`login:${clientIp(req)}`, 10, 60_000)) {
      throw new ApiError(429, 'auth.rate_limited');
    }

    let route = null;
    let params = null;
    for (const candidate of routes) {
      const m = match(candidate, method, segments);
      if (m) { route = candidate; params = m; break; }
    }
    if (!route) throw notFound('error.route_not_found');

    const ctx = await buildContext(req, res, params, url);
    if (isDesktop()) ctx.session = DESKTOP_SESSION;
    else if (isLocalTrust() && isLoopback(ctx.ip)) ctx.session = LOCAL_SESSION;

    // Authentication & authorisation.
    if (route.opts.auth !== false) {
      const session = ctx.session;
      if (!session) throw new ApiError(401, 'auth.required');
      if (route.opts.role === 'admin' && session.role !== 'admin') throw denied('auth.admin_only');
      if (session.mustChange && !route.opts.allowMustChange) throw new ApiError(428, 'auth.must_change');
      // CSRF for state-changing verbs (double-submit token stored in the session).
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && route.opts.csrf !== false) {
        const sent = req.headers['x-csrf-token'];
        if (!sent || sent !== session.csrf) throw new ApiError(403, 'error.csrf');
      }
    }

    if (!rateLimit(`api:${ctx.ip}`, 600, 60_000)) throw new ApiError(429, 'error.rate_limited');

    const result = await route.handler(ctx);
    if (res.headersSent) return; // handler streamed its own response (SSE, download)
    respond(200, { ok: true, data: result === undefined ? null : result });
  } catch (err) {
    if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
    if (err instanceof ApiError) {
      const payload = { ok: false, code: err.code, params: err.params || {}, message: promptOf(err.code, 'zh', err.params) };
      respond(err.status, payload);
      if (err.status >= 500) logbus.error('panel', `${method} ${pathname} -> ${err.status} ${err.code}`);
      return;
    }
    const text = err && err.stack ? err.stack : String(err);
    logbus.error('panel', `${method} ${pathname} failed: ${err.message || err}\n${text.split('\n').slice(0, 6).join('\n')}`);
    respond(500, { ok: false, code: 'error.internal', message: String(err.message || err) });
  } finally {
    const ms = Date.now() - started;
    if (ms > 1500) logbus.warn('panel', `slow request ${method} ${pathname} ${ms}ms`);
  }
}

export function routeList() {
  return routes.map(r => `${r.method} ${r.pattern}`);
}
