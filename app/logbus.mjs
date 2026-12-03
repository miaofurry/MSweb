/**
 * Log hub: every component, the panel and the AI agent write through here.
 *
 * - ring buffer per channel (for the UI / API)
 * - append to data/logs/<channel>.log with size-based rotation
 * - live subscribers (SSE) get new entries immediately
 * - all text is scrubbed for passwords / tokens before it is stored
 */
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { LOGS } from './paths.mjs';
import { scrub } from './crypto.mjs';

export const CHANNELS = ['app', 'panel', 'nginx', 'mysql', 'redis', 'php', 'frpc', 'cloudflared', 'ai', 'backup'];

const CAPACITY = 800;
const MAX_LOG_BYTES = 4 * 1024 * 1024;

class LogBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
    this.buffers = Object.fromEntries(CHANNELS.map(c => [c, []]));
    this.seq = 0;
    this.files = Object.fromEntries(CHANNELS.map(c => [c, path.join(LOGS, `${c}.log`)]));
    fs.mkdirSync(LOGS, { recursive: true });
  }

  log(channel, level, text, extra = {}) {
    const ch = CHANNELS.includes(channel) ? channel : 'app';
    const entry = {
      id: ++this.seq,
      ts: Date.now(),
      channel: ch,
      level,
      text: scrub(String(text ?? '')).slice(0, 8000),
      ...extra,
    };
    const buf = this.buffers[ch];
    buf.push(entry);
    if (buf.length > CAPACITY) buf.splice(0, buf.length - CAPACITY);
    this.appendFile(ch, entry);
    this.emit('entry', entry);
    return entry;
  }

  appendFile(channel, entry) {
    const line = `${new Date(entry.ts).toISOString()} [${entry.level.toUpperCase()}] ${entry.text}\n`;
    const file = this.files[channel];
    try {
      const st = fs.statSync(file, { throwIfNoEntry: false });
      if (st && st.size > MAX_LOG_BYTES) {
        fs.renameSync(file, `${file}.1`);
      }
      fs.appendFileSync(file, line);
    } catch { /* logging must never break the app */ }
  }

  info(channel, text, extra) { return this.log(channel, 'info', text, extra); }
  warn(channel, text, extra) { return this.log(channel, 'warn', text, extra); }
  error(channel, text, extra) { return this.log(channel, 'error', text, extra); }
  debug(channel, text, extra) { return this.log(channel, 'debug', text, extra); }

  /** History for the UI. `after` returns only newer entries (SSE resume). */
  history({ channels, levels, after = 0, limit = 400 } = {}) {
    const wanted = channels && channels.length ? channels : CHANNELS;
    const rows = [];
    for (const ch of wanted) {
      for (const entry of this.buffers[ch] || []) {
        if (entry.id <= after) continue;
        if (levels && levels.length && !levels.includes(entry.level)) continue;
        rows.push(entry);
      }
    }
    rows.sort((a, b) => a.id - b.id);
    return rows.slice(-limit);
  }

  clear(channels) {
    const targets = channels && channels.length ? channels : CHANNELS;
    for (const ch of targets) {
      if (this.buffers[ch]) this.buffers[ch].length = 0;
      try { fs.writeFileSync(this.files[ch], ''); } catch { /* ignore */ }
    }
    this.emit('cleared', targets);
  }

  dump(channels) {
    const targets = channels && channels.length ? channels : CHANNELS;
    return targets.map(ch => {
      const body = (this.buffers[ch] || []).map(e => `${new Date(e.ts).toISOString()} [${e.level}] ${e.text}`).join('\n');
      return `===== ${ch} =====\n${body || '(empty)'}\n`;
    }).join('\n');
  }

  counts() {
    return Object.fromEntries(CHANNELS.map(c => [c, (this.buffers[c] || []).length]));
  }

  stats() {
    const all = this.history({ limit: 100000 });
    return {
      total: all.length,
      errors: all.filter(e => e.level === 'error').length,
      warns: all.filter(e => e.level === 'warn').length,
      byChannel: this.counts(),
    };
  }
}

export const logbus = new LogBus();
export default logbus;
