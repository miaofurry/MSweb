/**
 * Local-only secret storage.
 *
 * Master key: data/.secret.key (32 random bytes, 0600). It never leaves the
 * folder, so moving the install directory keeps the secrets readable while a
 * copy of data/secrets.enc alone is useless.
 *
 * AES-256-GCM for confidentiality + integrity; scrypt for password hashing.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { KEY_FILE, DATA } from './paths.mjs';

let masterKey = null;

function loadKey() {
  if (masterKey) return masterKey;
  try {
    masterKey = fs.readFileSync(KEY_FILE);
    if (masterKey.length !== 32) throw new Error('bad key length');
  } catch {
    masterKey = crypto.randomBytes(32);
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(KEY_FILE, masterKey, { mode: 0o600 });
    if (process.platform === 'win32') {
      // Hidden + system-ish attribute; the file still travels with the folder.
      try { execFileSync('attrib', ['+H', KEY_FILE], { stdio: 'ignore' }); } catch { /* cosmetic */ }
    }
  }
  return masterKey;
}

export function encrypt(plain) {
  if (plain == null || plain === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decrypt(payload) {
  if (!payload) return '';
  const parts = String(payload).split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith('v1.') && value.split('.').length === 4;
}

/* ---------------------------------------------------------------- passwords */

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  const actual = crypto.scryptSync(String(password), salt, expected.length, { N: 16384, r: 8, p: 1 });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** Password policy shared by the API and the UI checklist. */
export function passwordIssues(password, username) {
  const issues = [];
  const pw = String(password || '');
  if (pw.length < 10) issues.push('auth.pw_len');
  if (!/[a-z]/.test(pw)) issues.push('auth.pw_lower');
  if (!/[A-Z]/.test(pw)) issues.push('auth.pw_upper');
  if (!/[0-9]/.test(pw)) issues.push('auth.pw_digit');
  if (!/[^A-Za-z0-9]/.test(pw)) issues.push('auth.pw_symbol');
  if (/(.)\1{3,}/.test(pw)) issues.push('auth.pw_repeat');
  if (/^(password|123456|qwerty|admin|msweb)/i.test(pw)) issues.push('auth.pw_common');
  if (username && pw.toLowerCase().includes(String(username).toLowerCase())) issues.push('auth.pw_username');
  return issues;
}

/* ------------------------------------------------------------------- random */

const PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#%+=?';
export function randomPassword(len = 8) {
  const bytes = crypto.randomBytes(len * 4);
  let out = '';
  for (let i = 0; out.length < len && i < bytes.length; i++) {
    out += PW_ALPHABET[bytes[i] % PW_ALPHABET.length];
  }
  // Guarantee the classes so the generated password always satisfies the policy.
  const must = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '@#%+=?'];
  const chars = out.split('');
  must.forEach((set, idx) => {
    if (!chars.some(c => set.includes(c))) {
      chars[idx] = set[crypto.randomInt(set.length)];
    }
  });
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export const token = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');

export function shortId(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

/** Mask a secret for logs / API responses: keep 2 head + 2 tail chars. */
export function mask(value) {
  if (!value) return '';
  const s = String(value);
  if (s.length <= 6) return '••••';
  return `${s.slice(0, 2)}${'•'.repeat(Math.min(8, s.length - 4))}${s.slice(-2)}`;
}

const SENSITIVE_RE = /(pass(word)?|pwd|token|secret|api[_-]?key|authorization|credential)(["']?\s*[:=]\s*)(["']?)([^\s"',;}]{3,})/gi;

/** Scrub secrets before anything reaches a log sink. */
export function scrub(text) {
  if (typeof text !== 'string') {
    try { text = JSON.stringify(text); } catch { return String(text); }
  }
  return text.replace(SENSITIVE_RE, (m, key, sep, q) => `${key}${sep}${q}${mask(m.slice(m.length - 8))}`);
}

export function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}
