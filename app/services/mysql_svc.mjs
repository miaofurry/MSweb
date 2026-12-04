/**
 * MySQL integration through the bundled command line tools.
 *
 * Passwords never appear on the command line (MYSQL_PWD in the environment),
 * output is parsed from `--batch` (tab separated) and every helper degrades to a
 * clear error when the component is not installed.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { COMPONENT_PATHS, DBFILES, BACKUPS, findExecutable, CONF } from '../paths.mjs';
import { cfg } from '../store.mjs';
import { randomPassword } from '../crypto.mjs';
import { logbus } from '../logbus.mjs';

const IS_WIN = process.platform === 'win32';

const MYSQL_FILES = IS_WIN ? ['mysql.exe'] : ['mysql', 'mariadb'];
const ADMIN_FILES = IS_WIN ? ['mysqladmin.exe'] : ['mysqladmin', 'mariadb-admin'];
const DUMP_FILES = IS_WIN ? ['mysqldump.exe'] : ['mysqldump', 'mariadb-dump'];
const DAEMON_FILES = IS_WIN ? ['mysqld.exe'] : ['mysqld', 'mariadbd'];

export const mysqlBin = () => findExecutable(COMPONENT_PATHS.mysql, MYSQL_FILES);
export const adminBin = () => findExecutable(COMPONENT_PATHS.mysql, ADMIN_FILES);
export const dumpBin = () => findExecutable(COMPONENT_PATHS.mysql, DUMP_FILES);
export const daemonBin = () => findExecutable(COMPONENT_PATHS.mysql, DAEMON_FILES);

export const available = () => Boolean(mysqlBin());

function baseArgs({ password, database } = {}) {
  const args = ['--host=127.0.0.1', `--port=${cfg.get('mysql.port', 3306)}`, '-uroot'];
  args.push('--default-character-set=utf8mb4', '--connect-timeout=8');
  if (database) args.push(`--database=${database}`);
  return { args, env: { ...process.env, MYSQL_PWD: password ?? cfg.secret('mysqlRoot') ?? '' } };
}

function run(bin, args, { input, timeout = 30000, password } = {}) {
  if (!bin) return Promise.reject(Object.assign(new Error('mysql binary missing'), { code: 'db.mysql_unavailable' }));
  const env = { ...process.env, MYSQL_PWD: password ?? cfg.secret('mysqlRoot') ?? '' };
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { env, timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || stdout || err.message).trim();
        reject(Object.assign(new Error(detail || 'mysql command failed'), { code: 'db.query_failed', params: { detail } }));
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
    if (input !== undefined && child.stdin) child.stdin.end(input);
  });
}

/* ------------------------------------------------------------------ status */

export async function version() {
  const { args } = baseArgs();
  const { stdout } = await run(mysqlBin(), [...args, '--batch', '--skip-column-names', '-e', 'SELECT VERSION()']);
  return stdout.trim();
}

export async function ping() {
  if (!available()) return { ok: false, reason: 'binary missing' };
  try {
    const { args } = baseArgs();
    await run(mysqlBin(), [...args, '--batch', '-e', 'SELECT 1'], { timeout: 6000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

/* ------------------------------------------------------------------- query */

/** Parse `--batch` output (header + tab separated rows). */
export function parseTabular(stdout) {
  const lines = stdout.replace(/\r/g, '').split('\n').filter(l => l.length);
  if (!lines.length) return { columns: [], rows: [], affected: 0 };
  const columns = lines[0].split('\t');
  const rows = lines.slice(1).map(line => {
    const cells = line.split('\t');
    const row = {};
    columns.forEach((col, i) => { row[col] = cells[i] === 'NULL' ? null : (cells[i] ?? null); });
    return row;
  });
  return { columns, rows, affected: rows.length };
}

export async function query(sql, { database } = {}) {
  const { args } = baseArgs({ database });
  const { stdout, stderr } = await run(mysqlBin(), [...args, '--batch', '--raw', '-e', sql], { timeout: 60000 });
  const parsed = parseTabular(stdout);
  return { ...parsed, info: stderr.trim() || null, sql };
}

export async function execute(sql, { database } = {}) {
  const { args } = baseArgs({ database });
  const { stdout, stderr } = await run(mysqlBin(), [...args, '--batch', '-e', sql], { timeout: 120000 });
  return { output: stdout.trim(), warnings: stderr.trim() || null };
}

/* -------------------------------------------------------------- databases */

const SYSTEM_DB = new Set(['information_schema', 'performance_schema', 'mysql', 'sys']);

export async function listDatabases() {
  const { rows } = await query(`SELECT schema_name AS db, default_character_set_name AS charset,
      default_collation_name AS collation FROM information_schema.schemata ORDER BY schema_name`);
  const sizes = await query(`SELECT table_schema AS db, ROUND(SUM(data_length+index_length)/1024/1024,2) AS mb,
      COUNT(*) AS tables FROM information_schema.tables GROUP BY table_schema`);
  const sizeMap = Object.fromEntries(sizes.rows.map(r => [r.db, r]));
  return rows
    .filter(r => !SYSTEM_DB.has(r.db))
    .map(r => ({ name: r.db, charset: r.charset, collation: r.collation, mb: Number(sizeMap[r.db]?.mb || 0), tables: Number(sizeMap[r.db]?.tables || 0) }));
}

export function assertIdent(name) {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(String(name || ''))) {
    throw Object.assign(new Error('bad identifier'), { code: 'db.bad_ident' });
  }
  return name;
}

export async function createDatabase(name, { charset = 'utf8mb4', collation = 'utf8mb4_unicode_ci' } = {}) {
  assertIdent(name);
  await execute(`CREATE DATABASE \`${name}\` CHARACTER SET ${charset} COLLATE ${collation}`);
  return { name, charset, collation };
}

export async function dropDatabase(name) {
  assertIdent(name);
  await execute(`DROP DATABASE \`${name}\``);
  return { ok: true };
}

export async function listTables(db) {
  assertIdent(db);
  const { rows } = await query(`SELECT table_name AS name, engine, table_rows AS rows_estimate,
      ROUND((data_length+index_length)/1024,1) AS kb, table_collation AS collation
      FROM information_schema.tables WHERE table_schema = '${db}' ORDER BY table_name`);
  return rows.map(r => ({ ...r, rows_estimate: Number(r.rows_estimate || 0), kb: Number(r.kb || 0) }));
}

export async function describeTable(db, table) {
  assertIdent(db); assertIdent(table);
  const columns = await query(`SELECT column_name AS name, column_type AS type, is_nullable AS nullable,
      column_default AS def, column_key AS key, extra FROM information_schema.columns
      WHERE table_schema='${db}' AND table_name='${table}' ORDER BY ordinal_position`);
  const indexes = await query(`SELECT index_name AS name, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns,
      non_unique AS non_unique FROM information_schema.statistics
      WHERE table_schema='${db}' AND table_name='${table}' GROUP BY index_name, non_unique`);
  return { columns: columns.rows, indexes: indexes.rows };
}

/* ------------------------------------------------------------------ users */

export async function listUsers() {
  const base = 'SELECT user AS name, host, plugin';
  try {
    const { rows } = await query(`${base}, account_locked AS locked FROM mysql.user ORDER BY user, host`);
    return rows.map(r => ({ ...r, isRoot: r.name === 'root' }));
  } catch {
    // MariaDB has no account_locked column — retry without it.
    const { rows } = await query(`${base}, 0 AS locked FROM mysql.user ORDER BY user, host`);
    return rows.map(r => ({ ...r, isRoot: r.name === 'root' }));
  }
}

export async function createUser(username, password, host = 'localhost', grants = []) {
  assertIdent(username);
  const safePass = String(password).replace(/'/g, "''");
  await execute(`CREATE USER '${username}'@'${host}' IDENTIFIED BY '${safePass}'`);
  for (const grant of grants) {
    await execute(`GRANT ${grant} ON *.* TO '${username}'@'${host}'`);
  }
  await execute('FLUSH PRIVILEGES');
  return { username, host };
}

export async function dropUser(username, host = 'localhost') {
  await execute(`DROP USER '${username}'@'${host}'`);
  return { ok: true };
}

export async function setUserPassword(username, password, host = 'localhost') {
  const safePass = String(password).replace(/'/g, "''");
  await execute(`ALTER USER '${username}'@'${host}' IDENTIFIED BY '${safePass}'`);
  return { ok: true };
}

export async function grantsFor(username, host = 'localhost') {
  const { rows } = await query(`SHOW GRANTS FOR '${username}'@'${host}'`);
  return rows.map(r => Object.values(r)[0]);
}

/* ------------------------------------------------------------- import/export */

export async function dumpDatabase(db, { includeData = true } = {}) {
  const bin = dumpBin();
  if (!bin) throw Object.assign(new Error('mysqldump missing'), { code: 'db.mysql_unavailable' });
  const args = [
    '--host=127.0.0.1', `--port=${cfg.get('mysql.port', 3306)}`, '-uroot',
    '--default-character-set=utf8mb4', '--single-transaction', '--quick',
    '--routines', '--events', '--triggers', ...(includeData ? [] : ['--no-data']), db,
  ];
  const { stdout } = await run(bin, args, { timeout: 600000 });
  return stdout;
}

export async function backupDatabase(db) {
  assertIdent(db);
  const sql = await dumpDatabase(db);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(BACKUPS, `mysql-${db}-${stamp}.sql`);
  fs.mkdirSync(BACKUPS, { recursive: true });
  fs.writeFileSync(file, sql, 'utf8');
  return { file: path.basename(file), size: fs.statSync(file).size, db };
}

export async function importSql(db, sqlText) {
  assertIdent(db);
  const { args } = baseArgs({ database: db });
  await run(mysqlBin(), [...args, '--batch'], { input: sqlText, timeout: 600000 });
  return { ok: true, bytes: Buffer.byteLength(sqlText) };
}

export async function restoreFromFile(db, file) {
  const full = path.isAbsolute(file) ? file : path.join(BACKUPS, file);
  if (!fs.existsSync(full)) throw Object.assign(new Error('backup missing'), { code: 'db.backup_missing' });
  return importSql(db, fs.readFileSync(full, 'utf8'));
}

/* --------------------------------------------------------------- lifecycle */

/** Locate a helper script shipped by the distro package (mariadb-install-db). */
function findSystemScript(names) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      try { if (fs.existsSync(candidate)) return candidate; } catch { /* ignore */ }
    }
  }
  return null;
}

/** First run: create the data directory (insecure root, locked down right after). */
export async function prepareDatadir() {
  const daemon = daemonBin();
  if (!daemon) return { ok: false, reason: 'mysqld missing' };
  fs.mkdirSync(DBFILES, { recursive: true });

  const hasSystemSchema = fs.existsSync(path.join(DBFILES, 'mysql'))
    && fs.existsSync(path.join(DBFILES, 'ibdata1'));
  if (hasSystemSchema) return { ok: true, initialized: true };

  // A half-finished earlier attempt (auto.cnf, empty binlog.index …) makes
  // mysqld refuse to initialise: "--initialize specified but the data directory
  // has files in it". Without the system schema there is nothing to keep.
  const leftovers = fs.readdirSync(DBFILES);
  for (const entry of leftovers) {
    fs.rmSync(path.join(DBFILES, entry), { recursive: true, force: true });
  }
  if (leftovers.length) logbus.warn('mysql', `cleared ${leftovers.length} leftover item(s) from an unfinished data directory`);

  const before = Number(cfg.get('meta.resetCount', 0));

  // MariaDB has no --initialize-insecure; it ships mariadb-install-db instead.
  if (process.platform !== 'win32' && /mariadb/i.test(path.basename(daemon))) {
    const script = findSystemScript(['mariadb-install-db', 'mysql_install_db']);
    if (!script) {
      throw Object.assign(new Error('找不到 mariadb-install-db，请先安装 mariadb-server 软件包'), { code: 'db.init_failed' });
    }
    const user = process.env.USER || process.env.LOGNAME || os.userInfo().username;
    logbus.info('mysql', `initialising MariaDB data directory via ${path.basename(script)}`);
    await new Promise((resolve, reject) => {
      execFile(script, [
        `--datadir=${DBFILES}`,
        '--auth-root-authentication-method=normal',
        '--skip-test-db',
        `--user=${user}`,
      ], { timeout: 180000 }, err => (err ? reject(err) : resolve()));
    }).catch(err => {
      logbus.error('mysql', `initialise failed: ${err.message}`);
      throw Object.assign(new Error('MySQL 数据目录初始化失败，详见日志'), { code: 'db.init_failed' });
    });
    if (!fs.existsSync(path.join(DBFILES, 'mysql'))) {
      throw Object.assign(new Error('MySQL 数据目录初始化后仍不完整'), { code: 'db.init_incomplete' });
    }
    logbus.info('mysql', `data directory ready (resetCount=${before})`);
    return { ok: true, initialized: false, flavour: 'mariadb' };
  }

  logbus.info('mysql', 'initialising data directory (first run)');
  await new Promise((resolve, reject) => {
    execFile(daemon, [
      `--defaults-file=${path.join(CONF, 'my.ini')}`,
      '--initialize-insecure',
      `--datadir=${DBFILES}`,
      `--basedir=${COMPONENT_PATHS.mysql}`,
    ], { timeout: 180000, windowsHide: true }, err => (err ? reject(err) : resolve()));
  }).catch(err => {
    logbus.error('mysql', `initialise failed: ${err.message}`);
    throw Object.assign(new Error('MySQL 数据目录初始化失败，详见日志'), { code: 'db.init_failed' });
  });

  if (!fs.existsSync(path.join(DBFILES, 'mysql'))) {
    throw Object.assign(new Error('MySQL 数据目录初始化后仍不完整'), { code: 'db.init_incomplete' });
  }
  logbus.info('mysql', `data directory ready (resetCount=${before})`);
  return { ok: true, initialized: false };
}

/**
 * Ensure a root password exists: on a fresh datadir root has none, so we set a
 * random one and store it encrypted. Returns the effective password.
 */
export async function ensureRootPassword() {
  if (!available()) return '';
  const stored = cfg.secret('mysqlRoot');
  if (stored) {
    try {
      await run(mysqlBin(), [...baseArgs({ password: stored }).args, '--batch', '-e', 'SELECT 1'], { timeout: 8000 });
      return stored;
    } catch { /* fall through and try empty password */ }
  }
  try {
    await run(mysqlBin(), [...baseArgs({ password: '' }).args, '--batch', '-e', 'SELECT 1'], { timeout: 8000 });
  } catch (err) {
    if (stored) return stored; // server unreachable; keep old secret
    throw Object.assign(new Error(err.message), { code: 'db.mysql_unavailable' });
  }
  const fresh = randomPassword(24);
  await run(mysqlBin(), [...baseArgs({ password: '' }).args, '--batch', '-e',
    `ALTER USER 'root'@'localhost' IDENTIFIED BY '${fresh.replace(/'/g, "''")}'`], { timeout: 15000 });
  cfg.setSecret('mysqlRoot', fresh);
  logbus.info('mysql', 'root password rotated and stored encrypted');
  return fresh;
}

export async function variables() {
  const { rows } = await query('SHOW VARIABLES');
  return Object.fromEntries(rows.map(r => [r.Variable_name, r.Value]));
}

export async function processList() {
  const { rows } = await query('SHOW FULL PROCESSLIST');
  return rows;
}

export async function killProcess(id) {
  await execute(`KILL ${Number(id)}`);
  return { ok: true };
}

export default {
  available, version, ping, query, execute, listDatabases, createDatabase, dropDatabase,
  listTables, describeTable, listUsers, createUser, dropUser, setUserPassword, grantsFor,
  dumpDatabase, backupDatabase, importSql, restoreFromFile, prepareDatadir, ensureRootPassword,
  variables, processList, killProcess, mysqlBin, adminBin, dumpBin, daemonBin,
};
