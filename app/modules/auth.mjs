/**
 * Authentication & account management.
 *
 * Contract (must not change):
 *  - first run: fixed username `MSweb`, random 8-char password, printed once
 *  - first sign-in forces a username *and* password change
 *  - normal restarts never print credentials again
 *  - reset / factory reset return the app to "brand new" so it prints once more
 */
import { cfg } from '../store.mjs';
import { sessions } from '../session.mjs';
import { verifyPassword, hashPassword, passwordIssues, randomPassword } from '../crypto.mjs';
import { GET, POST, DELETE, ApiError, bad } from '../httpd.mjs';
import { audit } from '../audit.mjs';
import { logbus } from '../logbus.mjs';
import { promptOf } from '../messages.mjs';

/** 密码不合规时抛一条人话错误，而不是把 auth.pw_len 这种键名丢给用户。 */
const weakError = (issues, ctx) =>
  new ApiError(400, 'auth.weak', { issues: issues.map(k => promptOf(k, ctx.lang)).join('；') });

const attempts = new Map(); // key -> { count, until }
const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60 * 1000;

const publicUser = user => ({
  id: user.id,
  username: user.username,
  role: user.role,
  mustChange: Boolean(user.mustChange),
  createdAt: user.createdAt,
  lastLogin: user.lastLogin,
});

function checkLock(key) {
  const entry = attempts.get(key);
  if (entry && entry.until > Date.now()) {
    const minutes = Math.ceil((entry.until - Date.now()) / 60000);
    throw new ApiError(429, 'auth.locked', { minutes });
  }
}

function noteFailure(key) {
  const now = Date.now();
  const entry = attempts.get(key) || { count: 0, until: 0 };
  entry.count += 1;
  if (entry.count >= LOCK_AFTER) { entry.until = now + LOCK_MS; entry.count = 0; }
  attempts.set(key, entry);
}

/* ------------------------------------------------------------------ routes */

POST('/api/auth/login', async ctx => {
  const body = await ctx.json_body();
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const key = `${ctx.ip}|${username.toLowerCase()}`;
  checkLock(key);

  const user = cfg.users().find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user || !verifyPassword(password, user.password)) {
    noteFailure(key);
    logbus.warn('panel', `failed sign-in for "${username}" from ${ctx.ip}`);
    throw new ApiError(401, 'auth.invalid');
  }

  attempts.delete(key);
  user.lastLogin = new Date().toISOString();
  cfg.scheduleSave();

  const session = sessions.create(user);
  session.ip = ctx.ip;
  sessions.setTtlHours(cfg.get('panel.sessionHours', 12));

  ctx.setCookie('msweb_sid', session.sid, { maxAge: 60 * 60 * 24 * 7 });
  audit('auth.login', { username: user.username }, { userId: user.id, username: user.username, ip: ctx.ip });
  logbus.info('panel', `signed in: ${user.username} (${ctx.ip})`);

  return {
    user: publicUser(user),
    csrf: session.csrf,
    mustChange: Boolean(user.mustChange),
  };
}, { auth: false });

POST('/api/auth/logout', async ctx => {
  if (ctx.session) {
    audit('auth.logout', { username: ctx.session.username }, ctx.session);
    sessions.destroy(ctx.session.sid);
  }
  ctx.clearCookie('msweb_sid');
  return { ok: true };
}, { auth: false });

GET('/api/auth/me', async ctx => {
  if (process.env.MSWEB_DESKTOP === '1') {
    return {
      user: { id: 'desktop-local', username: 'local', role: 'admin', mustChange: false, createdAt: null, lastLogin: null },
      csrf: ctx.session?.csrf || 'desktop-local',
      mustChange: false,
      desktop: true,
    };
  }
  // Started by MSweb.exe: this machine goes straight in, the LAN still needs a password.
  if (process.env.MSWEB_LOCAL_TRUST === '1' && ctx.session?.sid === 'local-trust') {
    return {
      user: { id: 'local-trust', username: 'local', role: 'admin', mustChange: false, createdAt: null, lastLogin: null },
      csrf: ctx.session.csrf,
      mustChange: false,
      desktop: true,
      localTrust: true,
    };
  }
  const user = cfg.users().find(u => u.id === ctx.session.userId);
  if (!user) {
    sessions.destroy(ctx.session.sid);
    throw new ApiError(401, 'auth.required');
  }
  return { user: publicUser(user), csrf: ctx.session.csrf, mustChange: Boolean(user.mustChange) };
}, { allowMustChange: true });

/**
 * First sign-in (and later normal resets) require changing BOTH the username
 * and the password in a single step — you cannot skip one of them.
 */
POST('/api/auth/change-credentials', async ctx => {
  if (process.env.MSWEB_DESKTOP === '1') {
    throw new ApiError(400, 'auth.desktop_local');
  }
  const body = await ctx.json_body();
  const user = cfg.users().find(u => u.id === ctx.session.userId);
  if (!user) throw new ApiError(401, 'auth.required');

  if (!verifyPassword(String(body.currentPassword || ''), user.password)) throw bad('auth.old_password');

  const username = String(body.username || '').trim();
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) throw bad('auth.username_invalid');
  if (cfg.users().some(u => u.id !== user.id && u.username.toLowerCase() === username.toLowerCase())) {
    throw bad('auth.username_taken');
  }

  const password = String(body.password || '');
  const issues = passwordIssues(password, username);
  if (issues.length) throw weakError(issues, ctx);

  user.username = username;
  user.password = hashPassword(password);
  user.mustChange = false;
  cfg.save();

  sessions.update(ctx.session, { username, mustChange: false });
  audit('auth.credentials_changed', { username }, ctx.session);
  logbus.info('panel', `credentials changed for account ${username}`);

  return { user: publicUser(user), csrf: ctx.session.csrf };
}, { allowMustChange: true });

POST('/api/auth/password', async ctx => {
  if (process.env.MSWEB_DESKTOP === '1') {
    throw new ApiError(400, 'auth.desktop_local');
  }
  const body = await ctx.json_body();
  const user = cfg.users().find(u => u.id === ctx.session.userId);
  if (!user) throw new ApiError(401, 'auth.required');
  if (!verifyPassword(String(body.currentPassword || ''), user.password)) throw bad('auth.old_password');
  const password = String(body.password || '');
  const issues = passwordIssues(password, user.username);
  if (issues.length) throw weakError(issues, ctx);
  user.password = hashPassword(password);
  cfg.save();
  audit('auth.password_changed', {}, ctx.session);
  return { ok: true };
});

/* -------------------------------------------------------------- user admin */

GET('/api/auth/users', async () => cfg.users().map(publicUser), { role: 'admin' });

POST('/api/auth/users', async ctx => {
  const body = await ctx.json_body();
  const username = String(body.username || '').trim();
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) throw bad('auth.username_invalid');
  if (cfg.users().some(u => u.username.toLowerCase() === username.toLowerCase())) throw bad('auth.username_taken');
  const password = String(body.password || '');
  const issues = passwordIssues(password, username);
  if (issues.length) throw weakError(issues, ctx);
  const role = body.role === 'admin' ? 'admin' : 'viewer';
  const user = cfg.createUser({ username, password, role, mustChange: Boolean(body.mustChange) });
  cfg.save();
  audit('auth.user_created', { username, role }, ctx.session);
  return publicUser(user);
}, { role: 'admin' });

POST('/api/auth/users/:id/password', async ctx => {
  const user = cfg.users().find(u => u.id === ctx.params.id);
  if (!user) throw bad('auth.user_not_found');
  const body = await ctx.json_body();
  const password = String(body.password || '');
  const issues = passwordIssues(password, user.username);
  if (issues.length) throw weakError(issues, ctx);
  user.password = hashPassword(password);
  user.mustChange = Boolean(body.mustChange);
  cfg.save();
  sessions.destroyUser(user.id);
  audit('auth.user_password_reset', { username: user.username }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

POST('/api/auth/users/:id/role', async ctx => {
  const user = cfg.users().find(u => u.id === ctx.params.id);
  if (!user) throw bad('auth.user_not_found');
  const body = await ctx.json_body();
  const role = body.role === 'admin' ? 'admin' : 'viewer';
  if (user.role === 'admin' && role !== 'admin' && cfg.users().filter(u => u.role === 'admin').length <= 1) {
    throw bad('auth.last_admin');
  }
  user.role = role;
  cfg.save();
  audit('auth.user_role', { username: user.username, role }, ctx.session);
  return publicUser(user);
}, { role: 'admin' });

DELETE('/api/auth/users/:id', async ctx => {
  if (ctx.params.id === ctx.session.userId) throw bad('auth.self_delete');
  const user = cfg.users().find(u => u.id === ctx.params.id);
  if (!user) throw bad('auth.user_not_found');
  if (user.role === 'admin' && cfg.users().filter(u => u.role === 'admin').length <= 1) throw bad('auth.last_admin');
  cfg.all().users = cfg.users().filter(u => u.id !== user.id);
  cfg.save();
  sessions.destroyUser(user.id);
  audit('auth.user_deleted', { username: user.username }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

GET('/api/auth/sessions', async ctx => ({ sessions: sessions.list().filter(s => s.username === ctx.session.username || ctx.session.role === 'admin') }), { role: 'admin' });

POST('/api/auth/sessions/revoke', async ctx => {
  const body = await ctx.json_body();
  if (body.all) {
    for (const s of sessions.list()) {
      if (s.sid !== ctx.session.sid.slice(0, 6) + '…') {
        // sid in list is truncated; revoke by matching username instead
      }
    }
    for (const [sid] of sessions.map) if (sid !== ctx.session.sid) sessions.destroy(sid);
  }
  audit('auth.sessions_revoked', { all: Boolean(body.all) }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

/* ---------------------------------------------------------------- bootstrap */

/**
 * Called by main() before the panel starts. Returns the generated credentials
 * exactly once when this process created the account.
 */
export function bootstrap() {
  const result = cfg.bootstrapUser();
  if (result.created) {
    audit('auth.bootstrap', { username: result.username });
    logbus.info('panel', `first-run account created: ${result.username}`);
    return result;
  }
  return { created: false };
}

/** Convenience for modules that need a fresh random password (MySQL/Redis). */
export const generateSecret = randomPassword;

export function resolveSession(sid) {
  const session = sessions.get(sid);
  if (!session) return null;
  const user = cfg.users().find(u => u.id === session.userId);
  if (!user) { sessions.destroy(sid); return null; }
  session.mustChange = Boolean(user.mustChange);
  return session;
}

export default { bootstrap, resolveSession };
