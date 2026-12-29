// Ikuna focus data through Ikuna's own MCP helper (npx ikuna-mcp), the same
// signed bridge Claude uses. Spareglass keeps one helper process alive.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { dayKey } from './usage.js';

export class McpStdioClient {
  constructor({ command, args = [], env = {}, timeoutMs = 20000, spawnImpl = spawn, clientName = 'spareglass' }) {
    Object.assign(this, { command, args, env, timeoutMs, spawnImpl, clientName });
    this.proc = null;
    this.ready = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buf = '';
    this.stderr = '';
  }

  start() {
    if (this.ready) return this.ready;
    this.stderr = '';
    const proc = this.spawnImpl(this.command, this.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, IKUNA_MCP_CLIENT_ID: this.clientName, ...this.env },
    });
    this.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => this.onData(chunk));
    proc.stderr.on('data', (c) => { this.stderr = (this.stderr + c).slice(-2000); });
    const fail = (err) => {
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.proc = null;
      this.ready = null;
    };
    proc.on('error', (e) => fail(new Error(`cannot start ${this.command}: ${e.message}`)));
    proc.on('exit', (code) => fail(new Error(this.stderr.trim().split('\n').pop() || `helper exited (${code})`)));

    this.ready = this.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: this.clientName, version: '1.1.0' },
    }).then((r) => {
      this.notify('notifications/initialized');
      return r;
    });
    this.ready.catch(() => {});
    return this.ready;
  }

  onData(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id != null && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
        else p.resolve(msg.result);
      }
    }
  }

  write(obj) {
    if (!this.proc) throw new Error('helper not running');
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  notify(method, params) {
    try { this.write({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }); } catch { /* closed */ }
  }

  request(method, params) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, this.timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try { this.write({ jsonrpc: '2.0', id, method, params }); } catch (e) {
        this.pending.delete(id); clearTimeout(timer); reject(e);
      }
    });
  }

  async callTool(name, args = {}) {
    await this.start();
    const r = await this.request('tools/call', { name, arguments: args });
    let data = r && r.structuredContent;
    const text = r && Array.isArray(r.content) ? r.content.filter((c) => c.type === 'text').map((c) => c.text).join('') : '';
    if (!data && text) {
      try { data = JSON.parse(text); } catch { data = { text }; }
    }
    if (r && r.isError) throw new Error((data && (data.message || data.error || data.text)) || text || `${name} failed`);
    const blob = JSON.stringify(data || {});
    if (/confirmation_required/.test(blob)) {
      throw new Error('Approve "spareglass" in Ikuna > Settings > AI Connections');
    }
    return data;
  }

  close() {
    if (this.proc) { try { this.proc.kill(); } catch { /* gone */ } }
    this.proc = null;
    this.ready = null;
  }
}

const DISTRACTING = new Set(['entertainment', 'social', 'games']);

// Pure: turn Ikuna data into what the focus display shows.
// Accepts either `daySummary` (from `get_activity_summary`, exact full-day
// totals matching the Ikuna app) or legacy `sessions` + `recent` objects.
export function computeFocus({ daySummary, dayRange, contextTimeline, sessions, recent, shield, now = Date.now(), goalMinutes = 240, driftSwitches = 8 }) {
  const ds = (daySummary && daySummary.summary) || daySummary || null;
  const rawWork = (ds && Array.isArray(ds.workSessions) ? ds.workSessions : null)
    || ((sessions && sessions.workSessions) || []);
  const rawBlocks = (ds && Array.isArray(ds.focusBlocks) ? ds.focusBlocks : null)
    || ((sessions && sessions.focusBlocks) || []);

  const work = rawWork.map((w) => ({
    start: Date.parse(w.startedAt), end: Date.parse(w.endedAt), category: w.category || 'other',
    app: w.primaryApplication || '', activeSeconds: w.activeSeconds || 0,
  })).filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end)).sort((a, b) => a.start - b.start);
  const blocks = rawBlocks.map((b) => ({
    start: Date.parse(b.startedAt), end: Date.parse(b.endedAt), category: b.category || 'other',
    app: b.primaryApplication || '', activeSeconds: b.activeSeconds || 0,
  })).filter((b) => Number.isFinite(b.start)).sort((a, b) => a.start - b.start);

  const LIVE_MS = 3 * 60000;
  const last = work[work.length - 1] || null;
  const live = last && now - last.end <= LIVE_MS ? last : null;
  const lastBlock = blocks[blocks.length - 1] || null;
  const inBlock = !!(lastBlock && now - lastBlock.end <= LIVE_MS);
  const switches15 = Math.max(0, work.filter((w) => w.start >= now - 15 * 60000).length - 1);
  const deepTodaySec = ds && ds.deepWorkSeconds != null
    ? Number(ds.deepWorkSeconds)
    : blocks.reduce((a, b) => a + b.activeSeconds, 0);
  const activeTodaySec = ds && ds.activeSeconds != null
    ? Number(ds.activeSeconds)
    : work.reduce((a, w) => a + w.activeSeconds, 0);
  const breakTodaySec = ds && ds.breakSeconds != null ? Number(ds.breakSeconds) : 0;
  const breakCount = ds && ds.breakCount != null ? Number(ds.breakCount) : 0;
  const switchesToday = ds && ds.contextSwitchCount != null ? Number(ds.contextSwitchCount) : null;
  const shieldOn = !!(shield && shield.endsAt > now);
  const distracted = !!(live && DISTRACTING.has(live.category));

  // Prefer authoritative full-day categories & topApplications from get_activity_summary;
  // fall back to aggregating workSessions when only sessions were passed.
  const denom = Math.max(1, activeTodaySec);
  let byCategory;
  let topApps;
  let distractionSec = 0;
  if (ds && Array.isArray(ds.categories) && ds.categories.length) {
    byCategory = ds.categories
      .map((c) => {
        const sec = Math.max(0, Math.round(Number(c.activeSeconds) || 0));
        const name = String(c.name || 'Other');
        const key = name.toLowerCase().includes('brows') ? 'browse'
          : (name.toLowerCase().includes('dev') ? 'development'
            : (name.toLowerCase().includes('prod') ? 'productivity'
              : (name.toLowerCase().includes('design') ? 'design'
                : (name.toLowerCase().includes('comm') ? 'communication'
                  : (name.toLowerCase().includes('social') ? 'social'
                    : (name.toLowerCase().includes('entertain') ? 'entertainment' : 'other'))))));
        return { category: key, label: name, seconds: sec, pct: Math.round((sec / denom) * 100) };
      })
      .filter((c) => c.seconds > 0)
      .sort((a, b) => b.seconds - a.seconds);
  } else {
    const catMap = new Map();
    for (const w of work) {
      const sec = Math.max(0, Number(w.activeSeconds) || 0);
      if (!sec) continue;
      const cat = w.category || 'other';
      catMap.set(cat, (catMap.get(cat) || 0) + sec);
      if (DISTRACTING.has(cat)) distractionSec += sec;
    }
    byCategory = [...catMap.entries()]
      .map(([category, seconds]) => ({ category, label: category, seconds: Math.round(seconds), pct: Math.round((seconds / denom) * 100) }))
      .sort((a, b) => b.seconds - a.seconds);
  }
  if (ds && Array.isArray(ds.topApplications) && ds.topApplications.length) {
    topApps = ds.topApplications
      .map((a) => {
        const sec = Math.max(0, Math.round(Number(a.activeSeconds) || 0));
        if (a.isDistracting) distractionSec += sec;
        return { app: String(a.name || ''), category: String(a.category || 'other'), seconds: sec, pct: Math.round((sec / denom) * 100) };
      })
      .filter((a) => a.app && a.seconds > 0)
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 6);
  } else {
    const appMap = new Map();
    for (const w of work) {
      const sec = Math.max(0, Number(w.activeSeconds) || 0);
      if (!sec || !w.app) continue;
      const cat = w.category || 'other';
      const prev = appMap.get(w.app) || { app: w.app, category: cat, seconds: 0 };
      prev.seconds += sec;
      appMap.set(w.app, prev);
    }
    topApps = [...appMap.values()]
      .map((a) => ({ app: a.app, category: a.category, seconds: Math.round(a.seconds), pct: Math.round((a.seconds / denom) * 100) }))
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 6);
  }

  let state;
  if (shieldOn) state = (switches15 >= driftSwitches || distracted) ? 'drifting' : 'deep';
  else if (inBlock) state = 'deep';
  else if (live) state = (switches15 >= driftSwitches || distracted) ? 'drifting' : 'working';
  else if (last && now - last.end < 15 * 60000) state = 'break';
  else state = 'away';

  const summary = ds || (recent && recent.recent && recent.recent.summary) || (recent && recent.summary) || {};
  // 7-day history + yesterday / 7-day average comparisons from get_activity_range.
  const rawDays = (dayRange && dayRange.range && Array.isArray(dayRange.range.days) ? dayRange.range.days : null)
    || (dayRange && Array.isArray(dayRange.days) ? dayRange.days : []);
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const week = rawDays.slice(-7).map((d) => {
    const dt = new Date(`${d.localDate}T12:00:00`);
    return {
      date: String(d.localDate || ''),
      label: Number.isFinite(dt.getTime()) ? DAY_NAMES[dt.getDay()] : String(d.localDate || '').slice(-2),
      focusScore: d.focusScore != null ? Math.round(Number(d.focusScore)) : null,
      activeSec: Math.round(Number(d.activeSeconds) || 0),
      deepSec: Math.round(Number(d.deepWorkSeconds) || 0),
      switches: d.contextSwitchCount != null ? Math.round(Number(d.contextSwitchCount)) : 0,
    };
  });
  const priorDays = week.length > 1 ? week.slice(0, -1) : [];
  const prevDay = priorDays.length ? priorDays[priorDays.length - 1] : null;
  const avg7 = priorDays.length ? {
    focusScore: Math.round(priorDays.reduce((a, d) => a + (d.focusScore || 0), 0) / priorDays.length),
    activeSec: Math.round(priorDays.reduce((a, d) => a + d.activeSec, 0) / priorDays.length),
    deepSec: Math.round(priorDays.reduce((a, d) => a + d.deepSec, 0) / priorDays.length),
    switches: Math.round(priorDays.reduce((a, d) => a + d.switches, 0) / priorDays.length),
  } : null;

  // Build 15-minute Performance Overview buckets from midnight to now using
  // full-day get_context_timeline events (falling back to workSessions).
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const startMs = dayStart.getTime();
  const BUCKET_MS = 15 * 60000;
  const rawEvents = (contextTimeline && contextTimeline.timeline && Array.isArray(contextTimeline.timeline.events)
    ? contextTimeline.timeline.events
    : (contextTimeline && Array.isArray(contextTimeline.events) ? contextTimeline.events : null));
  const bucketCount = Math.max(4, Math.min(96, Math.ceil((now - startMs) / BUCKET_MS)));
  const buckets = Array.from({ length: bucketCount }, (_, i) => ({
    ts: startMs + i * BUCKET_MS,
    switches: 0,
    activeSec: 0,
  }));
  if (rawEvents && rawEvents.length) {
    for (const ev of rawEvents) {
      const t = Date.parse(ev.occurredAt);
      if (!Number.isFinite(t) || t < startMs || t > now + BUCKET_MS) continue;
      const bi = Math.min(bucketCount - 1, Math.max(0, Math.floor((t - startMs) / BUCKET_MS)));
      if (ev.kind === 'context_switch') buckets[bi].switches += 1;
      const sec = Math.max(0, Number(ev.creditedForegroundSeconds != null ? ev.creditedForegroundSeconds : ev.activeSeconds) || 0);
      if (ev.kind !== 'break') buckets[bi].activeSec = Math.min(900, buckets[bi].activeSec + sec);
    }
  } else {
    for (const w of work) {
      if (w.start < startMs || w.start > now + BUCKET_MS) continue;
      const bi = Math.min(bucketCount - 1, Math.max(0, Math.floor((w.start - startMs) / BUCKET_MS)));
      buckets[bi].switches += 1;
      buckets[bi].activeSec = Math.min(900, buckets[bi].activeSec + Math.max(0, Number(w.activeSeconds) || 0));
    }
  }
  const activeBuckets = buckets.filter((b) => b.switches > 0 || b.activeSec > 0);
  const avgSwitches15 = activeBuckets.length
    ? Math.round(activeBuckets.reduce((a, b) => a + b.switches, 0) / activeBuckets.length)
    : 0;
  // Trim leading empty hours only if the user started after 06:00, keeping clean hour boundary.
  let trimFrom = 0;
  if (buckets.length > 24) {
    const firstActive = buckets.findIndex((b) => b.switches > 0 || b.activeSec > 0);
    if (firstActive > 4) trimFrom = Math.floor((firstActive - 1) / 4) * 4;
  }
  const perfBuckets = buckets.slice(trimFrom).map((b) => ({
    ts: b.ts,
    switches: b.switches,
    activePct: Math.min(100, Math.round((b.activeSec / 900) * 100)),
  }));

  return {
    state,
    shield: shieldOn ? { startedAt: shield.startedAt, endsAt: shield.endsAt, minutes: shield.minutes } : null,
    current: live ? { app: live.app, category: live.category, since: live.start } : null,
    block: inBlock ? { since: lastBlock.start, app: lastBlock.app } : null,
    switches15,
    switchesToday,
    avgSwitches15,
    driftSwitches,
    deepTodaySec: Math.round(deepTodaySec),
    activeTodaySec: Math.round(activeTodaySec),
    breakTodaySec: Math.round(breakTodaySec),
    breakCount,
    distractionSec: Math.round(distractionSec),
    deepPct: activeTodaySec > 0 ? Math.min(100, Math.round((deepTodaySec / activeTodaySec) * 100)) : 0,
    blockCount: blocks.length,
    byCategory,
    topApps,
    week,
    prevDay,
    avg7,
    perfBuckets,
    goalSec: goalMinutes * 60,
    focusScore: summary.focusScore != null ? summary.focusScore : null,
    attentionSpanSec: summary.averageAttentionSpanSeconds != null ? Math.round(summary.averageAttentionSpanSeconds) : null,
    timeline: work.map((w) => ({ start: w.start, end: w.end, category: w.category })),
    blocks: blocks.map((b) => ({ start: b.start, end: b.end })),
    lastActivity: last ? last.end : null,
  };
}

export class IkunaSource {
  constructor({ client, goalMinutes = 240, driftSwitches = 8, now = () => Date.now() }) {
    Object.assign(this, { client, goalMinutes, driftSwitches, now });
    this.shield = null;
    this.focus = null;
    this.error = null;
    this._rangeCache = null;
    this._rangeAt = 0;
  }

  async collect() {
    try {
      const now = this.now();
      const today = dayKey(now);
      let daySummary = null;
      let contextTimeline = null;
      let sessions = null;
      let recent = null;
      try {
        const res = await this.client.callTool('get_activity_summary', { localDate: today });
        if (res && (res.summary || res.activeSeconds != null)) daySummary = res;
      } catch { /* fall back to get_sessions + get_recent_activity */ }
      if (daySummary) {
        try {
          const tl = await this.client.callTool('get_context_timeline', { localDate: today });
          if (tl && ((tl.timeline && Array.isArray(tl.timeline.events)) || Array.isArray(tl.events))) {
            contextTimeline = tl;
          }
        } catch { /* optional context timeline */ }
        if (!this._rangeCache || now - this._rangeAt > 5 * 60000) {
          try {
            const r = await this.client.callTool('get_activity_range', { days: 7 });
            if (r && ((r.range && Array.isArray(r.range.days)) || Array.isArray(r.days))) {
              this._rangeCache = r;
              this._rangeAt = now;
            }
          } catch { /* optional 7-day range */ }
        }
      }
      if (!daySummary) {
        [sessions, recent] = await Promise.all([
          this.client.callTool('get_sessions', { localDate: today, limit: 100 }),
          this.client.callTool('get_recent_activity', {}),
        ]);
      }
      if (this.shield && this.shield.endsAt <= now) this.shield = null;
      this.focus = computeFocus({
        daySummary, dayRange: this._rangeCache, contextTimeline, sessions, recent, shield: this.shield, now,
        goalMinutes: this.goalMinutes, driftSwitches: this.driftSwitches,
      });
      this.error = null;
    } catch (e) {
      this.error = e.message;
    }
    return { focus: this.focus, error: this.error };
  }

  isFocusing() {
    return !!(this.focus && (this.focus.state === 'deep' || this.focus.state === 'drifting'));
  }

  meta() {
    const id = crypto.randomUUID();
    return { requestID: id, idempotencyKey: id, confirmed: true };
  }

  async arm(minutes) {
    const m = Math.min(240, Math.max(5, Math.round(Number(minutes) || 50)));
    await this.client.callTool('arm_focus_shield', { durationMinutes: m, metadata: this.meta() });
    const t = this.now();
    this.shield = { startedAt: t, endsAt: t + m * 60000, minutes: m };
    return this.collect();
  }

  async cancel() {
    await this.client.callTool('cancel_focus_shield', { metadata: this.meta() });
    this.shield = null;
    return this.collect();
  }
}
