// Per-screen pairing scopes (view / act / admin) and audit log.
// Replaces the single shared token when screens are paired, while keeping the
// host's master token working as `admin` so existing installs never break.
import crypto from 'node:crypto';

export const SCOPE_RANK = { view: 0, act: 1, admin: 2 };
const VALID_SCOPES = new Set(Object.keys(SCOPE_RANK));
const MAX_AUDIT = 200;
// Pairing codes are only 6 digits, so failed claims must be capped. After
// MAX_CLAIM_FAILURES failures from one address inside the window, that
// address is blocked for the cooldown and every live code is invalidated:
// guessing must never get anywhere near the 900,000-code space.
export const MAX_CLAIM_FAILURES = 10;
export const CLAIM_FAILURE_WINDOW_MS = 5 * 60 * 1000;
export const CLAIM_BLOCK_MS = 5 * 60 * 1000;
// The same cap over all addresses together, so many cannot guess in parallel.
export const MAX_GLOBAL_CLAIM_FAILURES = 30;
export const MAX_TRACKED_ADDRESSES = 256;

export function scopeAllows(actual, required) {
  const a = SCOPE_RANK[actual];
  const r = SCOPE_RANK[required];
  if (a == null || r == null) return false;
  return a >= r;
}

export function isLoopback(addr) {
  const s = String(addr || '');
  return s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1';
}

// Reject foreign browser Origin headers while allowing same-origin, Tizen/file
// apps ("null"), and non-browser clients (no Origin header).
export function isAllowedOrigin(origin, host) {
  if (!origin || origin === 'null') return true;
  try {
    const u = new URL(origin);
    if (!host) return false;
    return u.host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

export class PairingManager {
  constructor({ store = null, masterToken = '', now = () => Date.now() } = {}) {
    this.store = store;
    this.masterToken = String(masterToken || '');
    this.now = now;
    this.codes = new Map(); // code -> { code, name, scope, expiresAt }
    this.claimFailures = new Map(); // remoteAddress -> { count, firstAt, blockedUntil }
    this.allFailures = { count: 0, firstAt: 0, blockedUntil: 0 };
    const saved = (store && store.get()) || {};
    this.screens = Array.isArray(saved.screens) ? saved.screens.slice() : [];
    this.audit = Array.isArray(saved.audit) ? saved.audit.slice(0, MAX_AUDIT) : [];
  }

  _persist() {
    if (this.store) this.store.set({ screens: this.screens, audit: this.audit });
  }

  authenticate(token, { deviceKey = '' } = {}) {
    if (!token) return null;
    if (this.masterToken && safeEqual(token, this.masterToken)) {
      return { id: 'master', name: 'Host token', scope: 'admin', master: true };
    }
    const h = hashToken(token);
    const s = this.screens.find((x) => !x.revokedAt && safeEqual(x.tokenHash, h));
    if (!s) return null;
    if (s.deviceHash && (!deviceKey || !safeEqual(s.deviceHash, hashToken(deviceKey)))) return null;
    s.lastSeenAt = this.now();
    return { id: s.id, name: s.name, scope: s.scope, master: false, deviceBound: !!s.deviceHash };
  }

  createPairingCode({ name = 'Spare screen', scope = 'view', ttlSec = 300, profile = null } = {}) {
    if (!VALID_SCOPES.has(scope)) throw httpError(400, `invalid scope: ${scope}`);
    const cleanName = String(name || 'Spare screen').trim().slice(0, 60) || 'Spare screen';
    const ttl = Math.min(900, Math.max(30, Number(ttlSec) || 300));
    // Prune expired codes
    const now = this.now();
    for (const [k, v] of this.codes) if (v.expiresAt <= now) this.codes.delete(k);

    let code = '';
    for (let tries = 0; tries < 20; tries++) {
      const candidate = String(crypto.randomInt(100000, 1000000));
      if (!this.codes.has(candidate)) { code = candidate; break; }
    }
    const entry = { code, name: cleanName, scope, expiresAt: now + ttl * 1000, profile: profile || null };
    this.codes.set(code, entry);
    return { ...entry };
  }

  // Drop stale records and the oldest ones past the limit.
  _trackFailure(who, rec, now) {
    this.claimFailures.delete(who);
    for (const [k, v] of this.claimFailures) {
      if (v.blockedUntil <= now && now - v.firstAt > CLAIM_FAILURE_WINDOW_MS) this.claimFailures.delete(k);
    }
    while (this.claimFailures.size >= MAX_TRACKED_ADDRESSES) this.claimFailures.delete(this.claimFailures.keys().next().value);
    this.claimFailures.set(who, rec);
  }

  claimPairingCode(code, { name, deviceKey = '', remoteAddress = '' } = {}) {
    const now = this.now();
    const who = String(remoteAddress || 'unknown');
    const fails = this.claimFailures.get(who);
    if (this.allFailures.blockedUntil > now || (fails && fails.blockedUntil > now)) {
      throw httpError(429, 'Too many failed pairing attempts. Wait a few minutes and create a new code.');
    }
    const clean = String(code || '').replace(/\s+/g, '');
    const entry = this.codes.get(clean);
    if (!entry || entry.expiresAt <= now) {
      this.codes.delete(clean);
      const rec = fails && now - fails.firstAt <= CLAIM_FAILURE_WINDOW_MS
        ? fails
        : { count: 0, firstAt: now, blockedUntil: 0 };
      rec.count += 1;
      if (rec.count >= MAX_CLAIM_FAILURES) {
        rec.blockedUntil = now + CLAIM_BLOCK_MS;
        this.codes.clear();
      }
      this._trackFailure(who, rec, now);
      if (now - this.allFailures.firstAt > CLAIM_FAILURE_WINDOW_MS) this.allFailures = { count: 0, firstAt: now, blockedUntil: 0 };
      if (++this.allFailures.count >= MAX_GLOBAL_CLAIM_FAILURES) {
        this.allFailures = { count: 0, firstAt: 0, blockedUntil: now + CLAIM_BLOCK_MS };
        this.codes.clear();
      }
      throw httpError(400, 'Pairing code is invalid or expired');
    }
    this.claimFailures.delete(who);
    this.codes.delete(clean);
    const token = 'spg_' + crypto.randomBytes(24).toString('hex');
    const cleanDev = String(deviceKey || '').trim();
    const screen = {
      id: crypto.randomUUID(),
      name: String(name || entry.name || 'Spare screen').trim().slice(0, 60) || 'Spare screen',
      scope: entry.scope,
      tokenHash: hashToken(token),
      deviceHash: cleanDev ? hashToken(cleanDev) : null,
      createdAt: this.now(),
      lastSeenAt: this.now(),
      revokedAt: null,
    };
    this.screens.push(screen);
    this.recordAudit({
      screenId: screen.id,
      screenName: screen.name,
      scope: screen.scope,
      action: 'screen.paired',
      detail: `Paired with ${screen.scope} scope`,
    });
    this._persist();
    return {
      screen: { id: screen.id, name: screen.name, scope: screen.scope, createdAt: screen.createdAt },
      token,
      profile: entry.profile || null,
    };
  }

  listScreens() {
    return this.screens.map((s) => ({
      id: s.id,
      name: s.name,
      scope: s.scope,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      revokedAt: s.revokedAt || null,
    }));
  }

  revokeScreen(id, actor = null) {
    const s = this.screens.find((x) => x.id === id);
    if (!s) throw httpError(404, 'unknown screen');
    if (!s.revokedAt) {
      s.revokedAt = this.now();
      this.recordAudit({
        screenId: actor ? actor.id : 'master',
        screenName: actor ? actor.name : 'Host token',
        scope: actor ? actor.scope : 'admin',
        action: 'screen.revoked',
        detail: `Revoked ${s.name} (${s.scope})`,
      });
      this._persist();
      if (this.onRevoke) this.onRevoke(s.id);
    }
    return { ok: true, id: s.id };
  }

  recordAudit({ screenId = 'master', screenName = 'Host token', scope = 'admin', action = '', sessionId = null, detail = '' } = {}) {
    const entry = {
      ts: this.now(),
      screenId,
      screenName,
      scope,
      action: String(action),
      sessionId: sessionId || null,
      detail: String(detail || '').slice(0, 180),
    };
    this.audit.unshift(entry);
    if (this.audit.length > MAX_AUDIT) this.audit.length = MAX_AUDIT;
    this._persist();
    return entry;
  }

  auditLog(limit = 50) {
    return this.audit.slice(0, Math.max(1, Math.min(MAX_AUDIT, Number(limit) || 50)));
  }
}
