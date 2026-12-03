/**
 * In-memory sessions. A panel restart invalidates every session, which is the
 * safest default for a local tool (and avoids stale file-based cookies).
 */
import crypto from 'node:crypto';

class Sessions {
  constructor() {
    this.map = new Map();
    this.ttlMs = 12 * 3600 * 1000;
    this.sweeper = setInterval(() => this.sweep(), 5 * 60 * 1000);
    this.sweeper.unref?.();
  }

  setTtlHours(hours) {
    const value = Number(hours);
    if (Number.isFinite(value) && value > 0) this.ttlMs = Math.min(24 * 30, value) * 3600 * 1000;
  }

  create(user) {
    const sid = crypto.randomBytes(24).toString('base64url');
    const now = Date.now();
    const session = {
      sid,
      csrf: crypto.randomBytes(18).toString('base64url'),
      userId: user.id,
      username: user.username,
      role: user.role,
      mustChange: Boolean(user.mustChange),
      created: now,
      lastSeen: now,
      ip: '',
    };
    this.map.set(sid, session);
    return session;
  }

  get(sid) {
    if (!sid) return null;
    const session = this.map.get(sid);
    if (!session) return null;
    if (Date.now() - session.lastSeen > this.ttlMs) {
      this.map.delete(sid);
      return null;
    }
    session.lastSeen = Date.now();
    return session;
  }

  destroy(sid) { this.map.delete(sid); }

  destroyUser(userId) {
    for (const [sid, s] of this.map) if (s.userId === userId) this.map.delete(sid);
  }

  update(session, patch) { Object.assign(session, patch); }

  list() {
    return [...this.map.values()].map(s => ({
      sid: s.sid.slice(0, 6) + '…',
      username: s.username,
      role: s.role,
      created: s.created,
      lastSeen: s.lastSeen,
      ageMs: Date.now() - s.created,
    }));
  }

  sweep() {
    const cutoff = Date.now() - this.ttlMs;
    for (const [sid, s] of this.map) if (s.lastSeen < cutoff) this.map.delete(sid);
  }
}

export const sessions = new Sessions();
export default sessions;
