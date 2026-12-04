/**
 * MSweb — path layout.
 *
 * Code and web assets travel with the install folder, so the panel itself can
 * live anywhere. The bundled binaries are a different story: nginx, mysqld,
 * redis-server and frpc are ANSI (non-Unicode) Windows programs and cannot open
 * a single file under a path such as `C:\Users\张三\...` — they exit with
 * "No mapping for the Unicode character exists in the target multi-byte code page".
 *
 * So when the install root is not pure ASCII we keep the runtime state
 * (components/ + data/) on an ASCII-only directory instead of inside the app
 * folder. Set MSWEB_RUNTIME_ROOT to choose where that lives.
 *
 * Overrides for tests / advanced setups: MSWEB_HOME, MSWEB_COMPONENTS,
 * MSWEB_DATA, MSWEB_RUNTIME_ROOT.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** True when every character can be represented in the system ANSI code page. */
export function isAnsiSafe(p) {
  return /^[\x20-\x7E]*$/.test(String(p));
}

export const ROOT = path.resolve(process.env.MSWEB_HOME || path.join(here, '..'));

/** Components and data live here; equals ROOT unless ROOT is not ANSI-safe. */
export const RUNTIME_ROOT = path.resolve(
  process.env.MSWEB_RUNTIME_ROOT
    || (process.platform !== 'win32' || isAnsiSafe(ROOT) ? ROOT : path.join(process.env.SystemDrive || 'C:', 'MSwebData')),
);

/**
 * Set when the binaries had to move out of the install folder. The UI shows a
 * hint and the panel logs it once at startup. Explicit MSWEB_DATA /
 * MSWEB_COMPONENTS overrides mean the caller already decided, so stay quiet.
 */
export const RELOCATED = RUNTIME_ROOT !== ROOT && !process.env.MSWEB_DATA && !process.env.MSWEB_COMPONENTS;

export const APP = path.join(ROOT, 'app');
export const WEB = path.join(ROOT, 'web');
export const COMPONENTS = path.resolve(process.env.MSWEB_COMPONENTS || path.join(RUNTIME_ROOT, 'components'));
export const DATA = path.resolve(process.env.MSWEB_DATA || path.join(RUNTIME_ROOT, 'data'));
export const SITES = path.join(DATA, 'sites');
export const LOGS = path.join(DATA, 'logs');
export const BACKUPS = path.join(DATA, 'backups');
export const CERTS = path.join(DATA, 'certs');
export const TMP = path.join(DATA, 'tmp');
export const RUN = path.join(DATA, 'run');
export const TRASH = path.join(DATA, 'trash');
export const SNAPSHOTS = path.join(DATA, 'snapshots');
export const DBFILES = path.join(DATA, 'mysql');
export const CONF = path.join(DATA, 'conf');

export const CONFIG_FILE = path.join(DATA, 'config.json');
export const SECRET_FILE = path.join(DATA, 'secrets.enc');
export const KEY_FILE = path.join(DATA, '.secret.key');
export const INTEGRITY_FILE = path.join(DATA, 'integrity.json');

/** Sub-directories of components/. Order matters for UI listing. */
export const COMPONENT_NAMES = ['nginx', 'mysql', 'redis', 'php', 'frp', 'cloudflared'];

export const COMPONENT_PATHS = {
  nginx: path.join(COMPONENTS, 'nginx'),
  mysql: path.join(COMPONENTS, 'mysql'),
  redis: path.join(COMPONENTS, 'redis'),
  php: path.join(COMPONENTS, 'php'),
  frp: path.join(COMPONENTS, 'frp'),
  cloudflared: path.join(COMPONENTS, 'cloudflared'),
};

function copyIfMissing(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return false;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  return true;
}

function copyTreeIfMissing(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return false;
  // fs.cpSync throws EIO on Windows for some directory trees, so walk it by hand.
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyTreeIfMissing(src, dst);
    else fs.copyFileSync(src, dst);
  }
  return true;
}

/**
 * First run after the move: carry the account, sites and certs over from the
 * old in-folder `data/`, so an existing install keeps working. MySQL data is
 * left behind on purpose — it is re-initialised in the new location.
 */
export function migrateLegacyData() {
  if (!RELOCATED || process.env.MSWEB_DATA) return []; // explicit MSWEB_DATA = caller knows better
  const legacy = path.join(ROOT, 'data');
  if (!fs.existsSync(path.join(legacy, 'config.json')) || fs.existsSync(CONFIG_FILE)) return [];
  const moved = [];
  for (const file of ['config.json', 'secrets.enc', '.secret.key', 'integrity.json']) {
    try { if (copyIfMissing(path.join(legacy, file), path.join(DATA, file))) moved.push(file); } catch { /* best effort */ }
  }
  for (const dir of ['sites', 'certs', 'conf', 'backups']) {
    try { if (copyTreeIfMissing(path.join(legacy, dir), path.join(DATA, dir))) moved.push(`${dir}/`); } catch { /* best effort */ }
  }
  return moved;
}

/**
 * Components downloaded into a non-ASCII install folder are unusable, and
 * asking for a 200 MB re-download would be rude. Move the folder (rename is
 * instant on the same volume, copy is the fallback).
 */
export function relocateComponents() {
  if (!RELOCATED || process.env.MSWEB_COMPONENTS) return false;
  const from = path.join(ROOT, 'components');
  if (!fs.existsSync(from)) return false;
  try {
    if (fs.existsSync(COMPONENTS) && fs.readdirSync(COMPONENTS).length === 0) fs.rmdirSync(COMPONENTS);
    if (fs.existsSync(COMPONENTS)) return false; // already installed there
    fs.mkdirSync(path.dirname(COMPONENTS), { recursive: true });
    try {
      fs.renameSync(from, COMPONENTS);
    } catch {
      // Different volume: copy children one by one, then drop the originals.
      fs.mkdirSync(COMPONENTS, { recursive: true });
      for (const entry of fs.readdirSync(from)) {
        fs.cpSync(path.join(from, entry), path.join(COMPONENTS, entry), { recursive: true });
      }
      fs.rmSync(from, { recursive: true, force: true });
    }
  } catch {
    return false;
  }
  return true;
}

/**
 * Runs while this module is first imported — before any service module can
 * touch components/ or data/. Other modules only read the result.
 */
export const BOOT_MIGRATION = (() => {
  const moved = migrateLegacyData();
  const components = relocateComponents();
  return { moved, components };
})();

export function ensureDirs() {
  for (const dir of [DATA, SITES, LOGS, BACKUPS, CERTS, TMP, RUN, TRASH, SNAPSHOTS, DBFILES, CONF]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/** Resolve a case-insensitive executable inside a component folder. */
export function findExecutable(dir, names) {
  for (const name of names) {
    const direct = path.join(dir, name);
    if (fs.existsSync(direct)) return direct;
    const nested = path.join(dir, 'bin', name);
    if (fs.existsSync(nested)) return nested;
  }
  // Windows builds sometimes ship different case (NGINX.EXE).
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() && names.some(n => n.toLowerCase() === entry.name.toLowerCase())) {
        return path.join(dir, entry.name);
      }
    }
  } catch { /* folder missing */ }
  return null;
}

export function safeJoin(root, rel) {
  const target = path.resolve(root, rel || '.');
  const relCheck = path.relative(root, target);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw Object.assign(new Error('path escapes root'), { code: 'fs.escape' });
  }
  return target;
}

/** Human-readable explanation for the UI / logs. */
export const PATHS_INFO = {
  root: ROOT,
  runtimeRoot: RUNTIME_ROOT,
  relocated: RELOCATED,
  reason: RELOCATED
    ? '安装路径含非 ASCII 字符（例如中文用户名），nginx / mysqld / redis 无法在该路径下运行，组件与数据已放到 ASCII 目录。'
    : '',
};