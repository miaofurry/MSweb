/**
 * Persistent configuration.
 *
 * config.json  — non-secret settings (safe to read, included in exports)
 * secrets.enc  — AES-GCM blob: DB password, FRP token, AI key, CF token
 *
 * Writes are atomic (tmp + rename) so a crash mid-save never leaves a broken
 * config behind, and a .bak of the previous version is kept for recovery.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG_FILE, SECRET_FILE, DATA } from './paths.mjs';
import { encrypt, decrypt, hashPassword, randomPassword } from './crypto.mjs';

const VERSION = 1;

const SECRET_KEYS = ['mysqlRoot', 'redisPassword', 'frpToken', 'aiKey', 'cfToken'];

function defaults() {
  return {
    meta: { version: VERSION, createdAt: new Date().toISOString(), initialized: false, resetCount: 0 },
    panel: {
      // Linux normally runs headless behind a tunnel, so it listens on all
      // interfaces out of the box; Windows keeps the loopback default.
      host: process.platform === 'win32' ? '127.0.0.1' : '0.0.0.0',
      port: 8080,
      autoOpen: true,
      sessionHours: 12,
      lang: 'zh',
      theme: 'dark',
      allowLan: false,
      trustProxy: false,
    },
    nginx: { enabled: true, port: 80, sslPort: 443 },
    mysql: { enabled: true, port: 3306, bufferPoolMb: 128 },
    redis: { enabled: true, port: 6379, maxMemoryMb: 256 },
    php: { enabled: true, version: '8.3', port: 9000 },
    frp: { enabled: false, provider: 'custom', autoRestart: true, tunnels: [], server: '', serverPort: 7000, user: '' },
    cf: { enabled: false, mode: 'quick', hostname: '', autoRestart: true },
    ai: {
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      temperature: 0.3,
      maxTokens: 4096,
      timeoutMs: 180000,
      permissionMode: 'confirm', // confirm | allow_all
      allowAllUntil: 0,
      snapshotKeep: 20,
      autoRepairNginx: true,
    },
    backup: { enabled: true, cron: '0 3 * * *', keep: 14, includeDb: true },
    stats: { enabled: true, keepDays: 30 },
    sites: [],
    users: [],
  };
}

class Store {
  constructor() {
    this.data = defaults();
    this.secrets = Object.fromEntries(SECRET_KEYS.map(k => [k, '']));
    this.loaded = false;
    this.dirty = false;
    this._timer = null;
  }

  /* ------------------------------------------------------------- lifecycle */

  load() {
    fs.mkdirSync(DATA, { recursive: true });
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    } catch {
      const bak = `${CONFIG_FILE}.bak`;
      if (fs.existsSync(bak)) {
        try { raw = JSON.parse(fs.readFileSync(bak, 'utf8')); } catch { raw = null; }
      }
    }
    if (raw && typeof raw === 'object') {
      this.data = this.migrate(raw);
    } else {
      this.data = defaults();
      this.save();
    }

    try {
      const blob = fs.readFileSync(SECRET_FILE, 'utf8');
      const parsed = JSON.parse(decrypt(blob) || '{}');
      for (const key of SECRET_KEYS) {
        if (typeof parsed[key] === 'string' && parsed[key]) this.secrets[key] = parsed[key];
      }
    } catch { /* first run: no secrets yet */ }

    this.loaded = true;
    return this;
  }

  migrate(raw) {
    const base = defaults();
    const merged = deepMerge(base, raw);
    merged.meta = { ...base.meta, ...(raw.meta || {}) };
    merged.meta.version = VERSION;
    // Repair arrays that must exist.
    if (!Array.isArray(merged.sites)) merged.sites = [];
    if (!Array.isArray(merged.users)) merged.users = [];
    if (!Array.isArray(merged.frp.tunnels)) merged.frp.tunnels = [];
    return merged;
  }

  save() {
    fs.mkdirSync(DATA, { recursive: true });
    const json = JSON.stringify(this.data, null, 2);
    try {
      if (fs.existsSync(CONFIG_FILE)) fs.copyFileSync(CONFIG_FILE, `${CONFIG_FILE}.bak`);
    } catch { /* best effort */ }
    atomicWrite(CONFIG_FILE, json);
    this.saveSecrets();
    this.dirty = false;
  }

  saveSecrets() {
    const blob = encrypt(JSON.stringify(this.secrets));
    atomicWrite(SECRET_FILE, blob);
  }

  /** Coalesce rapid writes (UI toggles) into one disk flush. */
  scheduleSave() {
    this.dirty = true;
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this.dirty) this.save();
    }, 250);
    if (this._timer.unref) this._timer.unref();
  }

  /* ------------------------------------------------------------------- get */

  get(dotted, fallback = undefined) {
    const value = dotted.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), this.data);
    return value === undefined ? fallback : value;
  }

  set(dotted, value) {
    const keys = dotted.split('.');
    let node = this.data;
    for (const key of keys.slice(0, -1)) {
      if (typeof node[key] !== 'object' || node[key] === null) node[key] = {};
      node = node[key];
    }
    node[keys.at(-1)] = value;
    this.scheduleSave();
    return value;
  }

  all() { return this.data; }
  sites() { return this.data.sites; }
  users() { return this.data.users; }

  site(id) { return this.data.sites.find(s => s.id === id); }
  siteByName(name) { return this.data.sites.find(s => s.name === name); }

  newSiteId() {
    let id;
    do { id = crypto.randomBytes(5).toString('hex'); } while (this.data.sites.some(s => s.id === id));
    return id;
  }

  /* --------------------------------------------------------------- secrets */

  secret(key) { return this.secrets[key] || ''; }
  hasSecret(key) { return Boolean(this.secrets[key]); }
  setSecret(key, value) {
    this.secrets[key] = value == null ? '' : String(value);
    this.saveSecrets();
    return true;
  }

  secretSummary() {
    return Object.fromEntries(SECRET_KEYS.map(k => [k, { set: Boolean(this.secrets[k]), preview: previewOf(this.secrets[k]) }]));
  }

  /* ------------------------------------------------------------------ auth */

  isInitialized() { return Boolean(this.data.meta.initialized) && this.data.users.length > 0; }
  markInitialized() { this.data.meta.initialized = true; this.save(); }

  createUser({ username, password, role = 'admin', mustChange = false }) {
    const user = {
      id: crypto.randomBytes(6).toString('hex'),
      username,
      password: hashPassword(password),
      role,
      mustChange,
      createdAt: new Date().toISOString(),
      lastLogin: null,
    };
    this.data.users.push(user);
    this.scheduleSave();
    return user;
  }

  /** First-run account: fixed name MSweb + random 8 char password. */
  bootstrapUser() {
    if (this.data.users.length > 0) return { created: false };
    const username = 'MSweb';
    const password = randomPassword(8);
    this.createUser({ username, password, role: 'admin', mustChange: true });
    this.markInitialized();
    return { created: true, username, password };
  }

  /* ---------------------------------------------------------------- resets */

  /** keepSites=true → keep website files + site records, wipe everything else. */
  reset({ keepSites = true } = {}) {
    const sites = keepSites ? this.data.sites : [];
    const resetCount = Number(this.data.meta.resetCount || 0) + 1;
    this.data = defaults();
    this.data.meta.resetCount = resetCount;
    this.data.sites = keepSites ? sites : [];
    this.secrets = Object.fromEntries(SECRET_KEYS.map(k => [k, '']));
    this.save();
    return this.data;
  }

  /** Keep secrets out of exports. */
  export({ includeSites = true } = {}) {
    const clone = JSON.parse(JSON.stringify(this.data));
    delete clone.users;
    delete clone.meta.initialized;
    if (!includeSites) delete clone.sites;
    return clone;
  }

  import(obj) {
    if (!obj || typeof obj !== 'object') throw Object.assign(new Error('bad config'), { code: 'config.invalid' });
    const current = { users: this.data.users, meta: this.data.meta, sites: this.data.sites };
    const merged = this.migrate({ ...obj, sites: current.sites, users: current.users, meta: current.meta });
    merged.meta.initialized = this.data.meta.initialized;
    this.data = merged;
    this.save();
    return this.data;
  }
}

function previewOf(secret) {
  if (!secret) return '';
  if (secret.length <= 8) return '••••';
  return `${secret.slice(0, 3)}••••${secret.slice(-2)}`;
}

function deepMerge(base, override) {
  if (Array.isArray(base) || Array.isArray(override)) return override === undefined ? base : override;
  if (typeof base !== 'object' || base === null) return override === undefined ? base : override;
  const out = { ...base };
  for (const [key, value] of Object.entries(override || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value) && typeof base[key] === 'object' && base[key] !== null) {
      out[key] = deepMerge(base[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function atomicWrite(file, content) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export const cfg = new Store();
export { SECRET_KEYS, defaults as defaultConfig };
export const dataDir = DATA;
export const configPath = path.join(DATA, 'config.json');
