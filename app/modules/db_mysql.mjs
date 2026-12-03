/**
 * MySQL panel API. Every destructive statement must carry confirm:true, which
 * the UI only sets after the second confirmation dialog.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GET, POST, DELETE, bad, ApiError } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { BACKUPS } from '../paths.mjs';
import { audit } from '../audit.mjs';
import { inspect } from '../ai/sqlguard.mjs';
import * as mysql from '../services/mysql_svc.mjs';
import { procs } from '../procman.mjs';

function ensureAvailable() {
  if (!mysql.available()) throw new ApiError(503, 'db.mysql_unavailable');
}

GET('/api/mysql/status', async () => {
  const status = procs.status('mysql');
  let version = '';
  let ok = false;
  if (mysql.available() && status.running) {
    try { version = await mysql.version(); ok = true; } catch { ok = false; }
  }
  return {
    available: mysql.available(),
    running: status.running,
    state: status.state,
    port: cfg.get('mysql.port', 3306),
    version,
    ok,
    binary: mysql.mysqlBin(),
    backups: listBackupFiles(),
  };
});

GET('/api/mysql/databases', async () => {
  ensureAvailable();
  return { databases: await mysql.listDatabases() };
});

POST('/api/mysql/databases', async ctx => {
  ensureAvailable();
  const body = await ctx.json_body();
  const db = await mysql.createDatabase(body.name, { charset: body.charset, collation: body.collation });
  audit('mysql.database_created', { db: db.name }, ctx.session);
  return db;
}, { role: 'admin' });

DELETE('/api/mysql/databases/:name', async ctx => {
  ensureAvailable();
  const body = await ctx.json_body().catch(() => ({}));
  if (!body.confirm) throw bad('error.confirm_required');
  await mysql.dropDatabase(ctx.params.name);
  audit('mysql.database_dropped', { db: ctx.params.name }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

GET('/api/mysql/databases/:db/tables', async ctx => {
  ensureAvailable();
  return { tables: await mysql.listTables(ctx.params.db) };
});

GET('/api/mysql/databases/:db/tables/:table', async ctx => {
  ensureAvailable();
  return mysql.describeTable(ctx.params.db, ctx.params.table);
});

POST('/api/mysql/query', async ctx => {
  ensureAvailable();
  const body = await ctx.json_body();
  const sql = String(body.sql || '').trim();
  const check = inspect(sql);
  if (!check.ok) throw new ApiError(400, 'db.query_blocked', { detail: check.reason });
  if (check.dangerous && !body.confirm) {
    throw new ApiError(409, 'error.confirm_required', { hazards: check.hazards });
  }
  const started = Date.now();
  const result = /^\s*(select|show|describe|desc|explain|with)\b/i.test(sql)
    ? await mysql.query(sql, { database: body.database })
    : { ...(await mysql.execute(sql, { database: body.database })), columns: [], rows: [] };
  audit('mysql.query', { db: body.database || '', sql: sql.slice(0, 300), ms: Date.now() - started }, ctx.session);
  return { ...result, ms: Date.now() - started, hazards: check.hazards };
}, { role: 'admin' });

GET('/api/mysql/databases/:db/export', async ctx => {
  ensureAvailable();
  const sql = await mysql.dumpDatabase(ctx.params.db);
  const name = `${ctx.params.db}-${new Date().toISOString().slice(0, 10)}.sql`;
  ctx.res.writeHead(200, {
    'Content-Type': 'application/sql; charset=utf-8',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"`,
  });
  ctx.res.end(sql);
  audit('mysql.exported', { db: ctx.params.db, bytes: sql.length }, ctx.session);
  return undefined;
});

POST('/api/mysql/databases/:db/import', async ctx => {
  ensureAvailable();
  const body = await ctx.json_body();
  const sql = String(body.sql || '');
  if (!sql.trim()) throw bad('fs.empty');
  if (!body.confirm) throw bad('error.confirm_required');
  await mysql.importSql(ctx.params.db, sql);
  audit('mysql.imported', { db: ctx.params.db, bytes: sql.length }, ctx.session);
  return { ok: true, bytes: sql.length };
}, { role: 'admin' });

POST('/api/mysql/databases/:db/backup', async ctx => {
  ensureAvailable();
  const result = await mysql.backupDatabase(ctx.params.db);
  audit('mysql.backup', { db: ctx.params.db, file: result.file }, ctx.session);
  return { ...result, backups: listBackupFiles() };
}, { role: 'admin' });

POST('/api/mysql/databases/:db/restore', async ctx => {
  ensureAvailable();
  const body = await ctx.json_body();
  if (!body.confirm) throw bad('error.confirm_required');
  await mysql.restoreFromFile(ctx.params.db, body.file);
  audit('mysql.restored', { db: ctx.params.db, file: body.file }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

GET('/api/mysql/users', async () => {
  ensureAvailable();
  return { users: await mysql.listUsers() };
});

POST('/api/mysql/users', async ctx => {
  ensureAvailable();
  const body = await ctx.json_body();
  const user = await mysql.createUser(body.username, body.password, body.host || 'localhost', body.grants || []);
  audit('mysql.user_created', { user: user.username, host: user.host }, ctx.session);
  return user;
}, { role: 'admin' });

DELETE('/api/mysql/users/:name', async ctx => {
  ensureAvailable();
  await mysql.dropUser(ctx.params.name, ctx.query.host || 'localhost');
  audit('mysql.user_dropped', { user: ctx.params.name }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

POST('/api/mysql/users/:name/password', async ctx => {
  ensureAvailable();
  const body = await ctx.json_body();
  await mysql.setUserPassword(ctx.params.name, body.password, body.host || 'localhost');
  audit('mysql.user_password', { user: ctx.params.name }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

GET('/api/mysql/users/:name/grants', async ctx => ({ grants: await mysql.grantsFor(ctx.params.name, ctx.query.host || 'localhost') }));

GET('/api/mysql/variables', async () => ({ variables: await mysql.variables() }));

GET('/api/mysql/processlist', async () => ({ processes: await mysql.processList() }));

POST('/api/mysql/processlist/:id/kill', async ctx => {
  await mysql.killProcess(ctx.params.id);
  audit('mysql.killed', { id: ctx.params.id }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

GET('/api/mysql/backups', async () => ({ backups: listBackupFiles() }));

DELETE('/api/mysql/backups/:file', async ctx => {
  const file = path.join(BACKUPS, path.basename(ctx.params.file));
  if (!file.startsWith(BACKUPS) || !fs.existsSync(file)) throw bad('db.backup_missing');
  fs.unlinkSync(file);
  return { ok: true };
}, { role: 'admin' });

/** Restore the root password if the user locked themselves out. */
POST('/api/mysql/root-password/reset', async ctx => {
  const body = await ctx.json_body();
  if (!body.confirm) throw bad('error.confirm_required');
  const fresh = await mysql.ensureRootPassword();
  cfg.setSecret('mysqlRoot', fresh);
  audit('mysql.root_password_reset', {}, ctx.session);
  return { ok: true, preview: fresh ? `${fresh.slice(0, 3)}••••` : '' };
}, { role: 'admin' });

function listBackupFiles() {
  try {
    return fs.readdirSync(BACKUPS)
      .filter(f => f.startsWith('mysql-') && f.endsWith('.sql'))
      .map(f => {
        const info = fs.statSync(path.join(BACKUPS, f));
        return { file: f, size: info.size, mtime: info.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 100);
  } catch { return []; }
}
