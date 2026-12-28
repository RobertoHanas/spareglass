// Agent token usage from local logs: Claude Code (~/.claude/projects/**/*.jsonl)
// and Codex CLI (~/.codex/sessions/**/*.jsonl). Files are re-parsed only when
// their size or mtime changes, so a 5 minute refresh stays cheap.
import fs from 'node:fs/promises';
import path from 'node:path';
import { expandHome } from './config.js';

const DAY = 86400000;
const SESSION_WINDOW = 12 * 3600000; // sessions touched in the last 12 hours show on the Agents page

// "Users-jane-Documents-GitHub-DesktopApp" -> "DesktopApp"
export function projectFromDir(name) {
  const s = String(name || '');
  const m = s.match(/(?:GitHub|CODE|Code|Projects|repos|src)-(.+)$/);
  if (m) return m[1];
  const parts = s.split('-').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : s;
}

export function dayKey(ts) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function eachJsonLine(text, fn) {
  for (const line of String(text).split('\n')) {
    if (!line || line[0] !== '{') continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    fn(obj);
  }
}

export function parseClaudeLine(obj) {
  if (!obj || obj.type !== 'assistant' || !obj.message || !obj.message.usage) return null;
  const ts = Date.parse(obj.timestamp);
  if (!Number.isFinite(ts)) return null;
  const m = obj.message;
  const u = m.usage;
  const entry = {
    source: 'claude',
    ts,
    model: m.model || 'unknown',
    key: m.id ? `${m.id}:${obj.requestId || ''}` : null,
    cwd: obj.cwd || null,
    input: u.input_tokens || 0,
    output: u.output_tokens || 0,
    cacheWrite: u.cache_creation_input_tokens || 0,
    cacheRead: u.cache_read_input_tokens || 0,
  };
  if (entry.input + entry.output + entry.cacheWrite + entry.cacheRead === 0) return null;
  return entry;
}

export function parseClaudeFile(text) {
  const out = [];
  eachJsonLine(text, (obj) => {
    const e = parseClaudeLine(obj);
    if (e) out.push(e);
  });
  return out;
}

// Codex writes cumulative `total_token_usage` in token_count events. We count
// the positive delta between consecutive events, which ignores the repeated
// events Codex sometimes emits. OpenAI input_tokens include cached tokens.
export function parseCodexFile(text) {
  const out = [];
  let model = 'unknown';
  let cwd = null;
  let prev = null;
  eachJsonLine(text, (obj) => {
    const p = obj.payload || {};
    if ((obj.type === 'turn_context' || obj.type === 'session_meta') && p.model) model = p.model;
    if ((obj.type === 'turn_context' || obj.type === 'session_meta') && p.cwd) cwd = p.cwd;
    if (obj.type !== 'event_msg' || p.type !== 'token_count' || !p.info || !p.info.total_token_usage) return;
    const t = p.info.total_token_usage;
    const total = t.total_tokens || 0;
    if (prev && total <= (prev.total_tokens || 0)) return;
    const z = prev || {};
    const input = (t.input_tokens || 0) - (z.input_tokens || 0);
    const cached = (t.cached_input_tokens || 0) - (z.cached_input_tokens || 0);
    const output = (t.output_tokens || 0) - (z.output_tokens || 0);
    prev = t;
    const ts = Date.parse(obj.timestamp);
    if (!Number.isFinite(ts)) return;
    out.push({
      source: 'codex', ts, model, key: null, cwd,
      input: Math.max(0, input - cached),
      cacheRead: Math.max(0, cached),
      cacheWrite: 0,
      output: Math.max(0, output),
    });
  });
  return out;
}

// Antigravity (IDE and CLI) writes one transcript_full.jsonl per conversation.
// PLANNER_RESPONSE lines carry per-call usage; CHECKPOINT lines are summaries
// and are skipped so nothing is counted twice. Gemini-style input counts
// include cached tokens, so cache reads are split out of input.
export function parseAntigravityFile(text) {
  const out = [];
  eachJsonLine(text, (o) => {
    if (o.type !== 'PLANNER_RESPONSE') return;
    if (o.input_tokens == null && o.output_tokens == null) return;
    const ts = Date.parse(o.created_at);
    if (!Number.isFinite(ts)) return;
    const cacheRead = o.cache_read_tokens || 0;
    const e = {
      source: 'antigravity', ts, model: o.model || 'gemini (Antigravity)', key: null,
      input: Math.max(0, (o.input_tokens || 0) - cacheRead), output: o.output_tokens || 0, cacheWrite: 0, cacheRead,
    };
    if (e.input + e.output + e.cacheRead > 0) out.push(e);
  });
  return out;
}

// Grok and Cursor agent transcripts hold no token counts or timestamps, so
// they report activity: conversations touched today and their agent turns.
export function countAssistantTurns(text) {
  let n = 0;
  eachJsonLine(text, (o) => { if (o.role === 'assistant' || o.type === 'assistant') n++; });
  return n;
}

export function priceFor(model, pricing) {
  const id = String(model || '').toLowerCase();
  return (pricing || []).find((r) => id.includes(String(r.match).toLowerCase())) || null;
}

export function contextWindowFor(model) {
  const id = String(model || '').toLowerCase();
  if (id.includes('gemini')) return 1_000_000;
  if (id.includes('gpt-4o') || id.includes('o1') || id.includes('o3')) return 128_000;
  return 200_000;
}

export function estimateContextPct(entry) {
  if (!entry) return null;
  const used = (entry.input || 0) + (entry.cacheWrite || 0) + (entry.cacheRead || 0);
  if (used <= 0) return null;
  return Math.min(100, Math.round((used / contextWindowFor(entry.model)) * 100));
}

export function extractLastPrompt(text) {
  let prompt = null;
  eachJsonLine(text, (obj) => {
    if (obj.type === 'last-prompt' && typeof obj.lastPrompt === 'string') {
      const lp = obj.lastPrompt.replace(/\s+/g, ' ').trim();
      if (lp && !/^\[Image:/i.test(lp)) prompt = lp.length > 140 ? lp.slice(0, 139) + '…' : lp;
      return;
    }
    if (obj.type !== 'user' || !obj.message) return;
    const c = obj.message.content;
    let s = '';
    if (typeof c === 'string') s = c;
    else if (Array.isArray(c)) {
      const part = c.find((x) => x && x.type === 'text' && typeof x.text === 'string'
        && !/^\s*(<(system-reminder|command-|local-command|task-notification)|\[Image:)/i.test(x.text));
      if (part) s = part.text;
    }
    s = s.replace(/<\/?scheduled-task\b[^>]*>/gi, ' ').replace(/\s+/g, ' ').trim();
    if (!s || /^(<(system-reminder|command-|local-command|task-notification)|\[Image:)/i.test(s)) return;
    prompt = s.length > 140 ? s.slice(0, 139) + '…' : s;
  });
  return prompt;
}

export function extractClaudeMeta(text) {
  let title = null;
  let lastAssistant = null;
  eachJsonLine(text, (obj) => {
    if (obj.type === 'custom-title' && typeof obj.customTitle === 'string' && obj.customTitle.trim()) {
      title = obj.customTitle.trim().slice(0, 80);
    } else if (obj.type === 'agent-name' && typeof obj.agentName === 'string' && obj.agentName.trim() && !title) {
      title = obj.agentName.trim().slice(0, 80);
    } else if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
      const texts = obj.message.content
        .filter((x) => x && x.type === 'text' && typeof x.text === 'string' && x.text.trim())
        .map((x) => x.text.trim());
      if (texts.length) {
        const joined = texts.join(' ').replace(/\s+/g, ' ').trim();
        lastAssistant = joined.length > 260 ? joined.slice(0, 259) + '…' : joined;
      }
    }
  });
  return { title, lastAssistant };
}

export function costOf(e, pricing) {
  const r = priceFor(e.model, pricing);
  if (!r) return 0;
  return ((r.input || 0) * e.input + (r.output || 0) * e.output +
    (r.cacheWrite || 0) * e.cacheWrite + (r.cacheRead || 0) * e.cacheRead) / 1e6;
}

function bucket() {
  return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0, cost: 0, unpriced: 0, requests: 0 };
}

function addTo(b, e, cost, priced = true) {
  const toks = e.input + e.output + e.cacheWrite + e.cacheRead;
  b.input += e.input;
  b.output += e.output;
  b.cacheWrite += e.cacheWrite;
  b.cacheRead += e.cacheRead;
  b.total += toks;
  b.cost += cost;
  if (!priced) b.unpriced += toks;
  b.requests += 1;
}

// Claude Code logs one response on several lines (same message and request id):
// keep the earliest of each.
export function dedupe(entries) {
  const seen = new Set();
  return entries.slice().sort((a, b) => a.ts - b.ts).filter((e) => {
    if (!e.key) return true;
    if (seen.has(e.key)) return false;
    seen.add(e.key);
    return true;
  });
}

export function aggregate(entries, { pricing, now = Date.now(), days = 14 } = {}) {
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(dayKey(now - i * DAY));
  const byDay = new Map(keys.map((k) => [k, bucket()]));
  const weekKeys = new Set(keys.slice(-7));
  const todayKey = keys[keys.length - 1];

  const today = bucket();
  const week = bucket();
  const h5 = bucket();
  const bySource = {};
  const byModel = {};
  const bySource5h = {};
  const bySourceWeek = {};
  const byModelWeek = {};
  const oldest5h = {};
  const since5h = now - 5 * 3600000;
  let lastActivity = null;

  for (const e of dedupe(entries)) {
    const k = dayKey(e.ts);
    const day = byDay.get(k);
    if (!day) continue;
    const priced = !!priceFor(e.model, pricing);
    const cost = priced ? costOf(e, pricing) : 0;
    addTo(day, e, cost, priced);
    if (e.ts >= since5h && e.ts <= now + 60000) {
      addTo(h5, e, cost, priced);
      addTo(bySource5h[e.source] || (bySource5h[e.source] = bucket()), e, cost, priced);
      if (!oldest5h[e.source] || e.ts < oldest5h[e.source]) oldest5h[e.source] = e.ts;
    }
    if (weekKeys.has(k)) {
      addTo(week, e, cost, priced);
      addTo(bySourceWeek[e.source] || (bySourceWeek[e.source] = bucket()), e, cost, priced);
      addTo(byModelWeek[e.model] || (byModelWeek[e.model] = bucket()), e, cost, priced);
    }
    if (k === todayKey) {
      addTo(today, e, cost, priced);
      addTo(bySource[e.source] || (bySource[e.source] = bucket()), e, cost, priced);
      addTo(byModel[e.model] || (byModel[e.model] = bucket()), e, cost, priced);
    }
    if (!lastActivity || e.ts > lastActivity) lastActivity = e.ts;
  }

  for (const [src, b] of Object.entries(bySource5h)) {
    b.resetsAt = oldest5h[src] ? oldest5h[src] + 5 * 3600000 : null;
  }

  return {
    today,
    h5,
    week,
    byDay: keys.map((k) => ({ date: k, ...byDay.get(k) })),
    bySource,
    bySource5h,
    byModel: Object.entries(byModel)
      .map(([model, b]) => ({ model, ...b, priced: !!priceFor(model, pricing) }))
      .sort((a, b) => b.total - a.total),
    bySourceWeek,
    byModelWeek: Object.entries(byModelWeek)
      .map(([model, b]) => ({ model, ...b, priced: !!priceFor(model, pricing) }))
      .sort((a, b) => b.cost - a.cost || b.total - a.total),
    lastActivity,
  };
}

export async function listJsonl(dir, sinceMs, out = [], match = null) {
  let items;
  try { items = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    const p = path.join(dir, it.name);
    if (it.isDirectory()) {
      await listJsonl(p, sinceMs, out, match);
    } else if (it.isFile() && it.name.endsWith('.jsonl') && (!match || match.test(p))) {
      try {
        const st = await fs.stat(p);
        if (st.mtimeMs >= sinceMs) out.push({ path: p, mtimeMs: st.mtimeMs, size: st.size });
      } catch { /* vanished */ }
    }
  }
  return out;
}

// A readable, unique id for a log file. Antigravity keeps one transcript per
// conversation folder (brain/<id>/transcript_full.jsonl or .../logs/...), so
// the folder name is the session; other tools name the file after the session.
export function sessionName(file) {
  const base = path.basename(file, '.jsonl');
  const dir = path.dirname(file);
  if (path.basename(dir) === 'logs') return path.basename(path.resolve(dir, '../..'));
  if (base === 'transcript_full' || base === 'transcript') return path.basename(dir);
  return base;
}

export function inferLogSessionState(text, mtimeMs, now = Date.now()) {
  const age = now - mtimeMs;
  if (age < 45000) return 'working';
  // Inspect the last non-empty JSON line to see if a tool call is still in flight vs completed assistant turn.
  const lines = String(text || '').trim().split('\n');
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) {
    const s = lines[i].trim();
    if (!s) continue;
    try {
      const j = JSON.parse(s);
      const t = String(j.type || '').toLowerCase();
      const role = String((j.message && j.message.role) || j.role || '').toLowerCase();
      if (t === 'user' || role === 'user' || t === 'tool_use' || t === 'function_call') {
        return age < 180000 ? 'working' : 'idle';
      }
      if (t === 'assistant' || role === 'assistant' || t === 'task_complete' || t === 'turn_complete') {
        const content = j.message && j.message.content;
        const hasToolUse = Array.isArray(content) && content.some((c) => c && c.type === 'tool_use');
        if (hasToolUse) return age < 180000 ? 'working' : 'idle';
        return 'idle';
      }
    } catch { /* skip malformed */ }
  }
  return age < 90000 ? 'working' : 'idle';
}

export function extractAntigravityTitle(filePath, text) {
  // Try first user message in transcript or nearby task.md heading.
  const lines = String(text || '').split('\n').slice(0, 60);
  for (const line of lines) {
    if (!line.includes('USER_REQUEST') && !line.includes('"role":"user"')) continue;
    try {
      const j = JSON.parse(line);
      const raw = JSON.stringify(j);
      const m = raw.match(/<USER_REQUEST>\\n?([^<]{3,100})/);
      if (m && m[1]) return m[1].replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    } catch { /* ignore */ }
  }
  return null;
}

export function extractTimeline(text, limit = 12) {
  const items = [];
  for (const line of String(text || '').split('\n')) {
    if (!line) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const ts = Date.parse(j.timestamp || j.ts || '') || null;
    if (j.type === 'user' && j.message && !j.isMeta) {
      let s = typeof j.message.content === 'string' ? j.message.content : '';
      if (!s && Array.isArray(j.message.content)) {
        const p = j.message.content.find((x) => x && x.type === 'text' && x.text);
        if (p) s = p.text;
      }
      s = s.replace(/<\/?scheduled-task\b[^>]*>/gi, ' ').replace(/\s+/g, ' ').trim();
      if (s && !/^<(system-reminder|command-|local-command|task-notification)/i.test(s)) {
        items.push({ kind: 'prompt', text: s.slice(0, 140), ts });
      }
    } else if (j.type === 'assistant' && j.message && Array.isArray(j.message.content)) {
      for (const blk of j.message.content) {
        if (blk && blk.type === 'tool_use') {
          const inp = blk.input || {};
          const detail = inp.command || inp.file_path || inp.path || inp.pattern || inp.query || '';
          items.push({ kind: 'tool', tool: blk.name || 'tool', text: String(detail).replace(/\s+/g, ' ').trim().slice(0, 140), ts });
        }
      }
    } else if (j.type === 'event_msg' && j.payload && j.payload.type === 'user_message' && j.payload.message) {
      items.push({ kind: 'prompt', text: String(j.payload.message).replace(/\s+/g, ' ').trim().slice(0, 140), ts });
    }
  }
  return items.slice(-limit).reverse();
}

export class UsageCollector {
  constructor({ claudeDirs = [], codexDir = null, antigravityDirs = [], activity = {}, lookbackDays = 14, pricing = [], now = () => Date.now() } = {}) {
    this.claudeDirs = claudeDirs.map(expandHome);
    this.codexDir = codexDir ? expandHome(codexDir) : null;
    this.antigravityDirs = antigravityDirs.map(expandHome);
    this.activity = Object.fromEntries(Object.entries(activity || {}).filter(([, d]) => d).map(([k, d]) => [k, expandHome(d)]));
    this.turnCache = new Map();
    this.days = lookbackDays;
    this.pricing = pricing;
    this.now = now;
    this.cache = new Map();
  }

  async collect() {
    const now = this.now();
    const since = now - (this.days + 1) * DAY;
    const jobs = [];
    for (const d of this.claudeDirs) jobs.push({ dir: d, parse: parseClaudeFile });
    if (this.codexDir) jobs.push({ dir: this.codexDir, parse: parseCodexFile });
    for (const d of this.antigravityDirs) jobs.push({ dir: d, parse: parseAntigravityFile, match: /transcript_full\.jsonl$/ });

    const live = new Set();
    const entries = [];
    const sessions = [];
    const todayKey = dayKey(now);
    for (const job of jobs) {
      const files = await listJsonl(job.dir, since, [], job.match || null);
      for (const f of files) {
        live.add(f.path);
        let c = this.cache.get(f.path);
        if (!c || c.mtimeMs !== f.mtimeMs || c.size !== f.size) {
          let text;
          try { text = await fs.readFile(f.path, 'utf8'); } catch { continue; }
          const claudeMeta = job.parse === parseClaudeFile ? extractClaudeMeta(text) : null;
          c = {
            mtimeMs: f.mtimeMs,
            size: f.size,
            entries: job.parse(text),
            lastPrompt: job.parse === parseClaudeFile ? extractLastPrompt(text) : null,
            lastAssistant: claudeMeta ? claudeMeta.lastAssistant : null,
            title: job.parse === parseAntigravityFile ? extractAntigravityTitle(f.path, text) : (claudeMeta ? claudeMeta.title : null),
            stateHint: inferLogSessionState(text, f.mtimeMs, now),
          };
          this.cache.set(f.path, c);
        }
        for (const e of c.entries) if (e.ts >= since) entries.push(e);
        if (now - f.mtimeMs < SESSION_WINDOW && c.entries.length) {
          const last = c.entries[c.entries.length - 1];
          const cwd = [...c.entries].reverse().find((e) => e.cwd);
          const own = dedupe(c.entries);
          const today = own.filter((e) => dayKey(e.ts) === todayKey);
          const totalTokens = own.reduce((a, e) => a + e.input + e.output + e.cacheWrite + e.cacheRead, 0);
          const totalCost = own.reduce((a, e) => a + costOf(e, this.pricing), 0);
          const sessionState = (now - f.mtimeMs < 45000) ? 'working' : (c.stateHint === 'working' && now - f.mtimeMs < 180000 ? 'working' : 'idle');
          sessions.push({
            id: `${last.source}:${sessionName(f.path)}`,
            source: last.source,
            project: cwd ? path.basename(cwd.cwd) : (last.source === 'antigravity' ? 'Antigravity' : null),
            title: c.title || null,
            lastAssistant: c.lastAssistant || null,
            cwd: cwd ? cwd.cwd : null,
            model: last.model,
            lastActive: Math.max(f.mtimeMs, last.ts),
            sessionState,
            filePath: f.path,
            tokens: totalTokens,
            tokensToday: today.reduce((a, e) => a + e.input + e.output + e.cacheWrite + e.cacheRead, 0),
            cost: Math.round(totalCost * 100) / 100,
            turns: own.length,
            contextPct: estimateContextPct(last),
            lastPrompt: c.lastPrompt || null,
          });
        }
      }
    }
    for (const p of this.cache.keys()) if (!live.has(p)) this.cache.delete(p);
    const activity = await this.collectActivity(now);
    for (const [name, a] of Object.entries(activity)) for (const sess of a.recent || []) sessions.push({ ...sess, source: name });
    sessions.sort((a, b) => b.lastActive - a.lastActive);
    this._sessionFiles = new Map(sessions.filter((s) => s.filePath).map((s) => [s.id, s.filePath]));
    return {
      ...aggregate(entries, { pricing: this.pricing, now, days: this.days }),
      files: live.size,
      activity,
      sessions: sessions.slice(0, 16).map(({ filePath, ...rest }) => rest),
    };
  }

  async readSessionTimeline(sessionId, limit = 12) {
    const filePath = this._sessionFiles && this._sessionFiles.get(sessionId);
    if (!filePath) return [];
    try {
      const text = await fs.readFile(filePath, 'utf8');
      return extractTimeline(text, limit);
    } catch { return []; }
  }

  async collectActivity(now) {
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    const out = {};
    for (const [name, dir] of Object.entries(this.activity)) {
      const files = await listJsonl(dir, Math.min(startOfDay.getTime(), now - SESSION_WINDOW), [], /agent-transcripts/);
      let turns = 0, last = null, sessions = 0;
      const recent = [];
      for (const f of files) {
        let c = this.turnCache.get(f.path);
        if (!c || c.mtimeMs !== f.mtimeMs || c.size !== f.size) {
          let text = '';
          try { text = await fs.readFile(f.path, 'utf8'); } catch { continue; }
          c = { mtimeMs: f.mtimeMs, size: f.size, turns: countAssistantTurns(text) };
          this.turnCache.set(f.path, c);
        }
        if (f.mtimeMs >= startOfDay.getTime()) {
          turns += c.turns;
          sessions++;
          if (!last || f.mtimeMs > last) last = f.mtimeMs;
        }
        if (now - f.mtimeMs < SESSION_WINDOW) {
          const proj = path.basename(path.resolve(f.path, '../../..'));
          recent.push({ id: `${name}:${path.basename(f.path, '.jsonl')}`, project: projectFromDir(proj), cwd: null, model: null, lastActive: f.mtimeMs, tokensToday: null, turns: c.turns });
        }
      }
      out[name] = { sessions, turns, lastActive: last, recent };
    }
    return out;
  }
}
