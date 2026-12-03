/**
 * MSweb Pro — path layout.
 *
 * Everything is resolved from the install root so the whole folder stays
 * portable: copy it anywhere (even with CJK characters in the path) and it
 * keeps working. Set MSWEB_HOME to override for tests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(process.env.MSWEB_HOME || path.join(here, '..'));
export const APP = path.join(ROOT, 'app');
export const WEB = path.join(ROOT, 'web');
export const COMPONENTS = path.resolve(process.env.MSWEB_COMPONENTS || path.join(ROOT, 'components'));
export const DATA = path.resolve(process.env.MSWEB_DATA || path.join(ROOT, 'data'));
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
