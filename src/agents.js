// Agent Watcher: live state of Claude Code and Codex sessions, fed by hooks.
// Permission requests can wait for a decision from a screen ("Away mode").
import path from 'node:path';
import crypto from 'node:crypto';

const ACTIVE = { attention: 0, working: 1, idle: 2, done: 3, ended: 4 };

export function summarizeTool(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  const pick = i.command || i.file_path || i.path || i.url || i.pattern || i.query || i.description || i.prompt;
  let s = pick != null ? String(pick) : (Object.keys(i).length ? JSON.stringify(i) : '');
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length > 160) s = s.slice(0, 157) + '…';
  return { tool: name || 'tool', detail: s };
}

function project(cwd, fallback) {
  return cwd ? path.basename(String(cwd)) || fallback : fallback;
}

function clip(s, n = 180) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export class AgentHub {
  constructor({ settings, events, isFocusing = () => false, now = () => Date.now() }) {
    this.settings = settings;   // () => settings object
    this.events = events;
    this.isFocusing = isFocusing;
    this.now = now;
    this.sessions = new Map();
    this.waiting = new Map();   // requestId -> finish(decision)
  }

  upsert(id, base) {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, startedAt: this.now(), status: 'idle', message: '', pending: null, ...base };
      this.sessions.set(id, s);
    }
    Object.assign(s, base);
    s.updatedAt = this.now();
    return s;
  }

  clearPending(s) {
    if (s.pending && this.waiting.has(s.pending.id)) this.waiting.get(s.pending.id)(null);
    s.pending = null;
  }

  alert(s, level, title, body) {
    const quiet = level === 'done' && this.settings().holdDuringFocus && this.isFocusing();
    this.events.alert({ kind: 'agent', level, quiet, title, body: clip(body, 140), sessionId: s.id });
  }

  handleClaude(evt) {
    if (!evt || !evt.session_id) return null;
    const s = this.upsert(`claude:${evt.session_id}`, {
      source: 'claude', cwd: evt.cwd || null, project: project(evt.cwd, 'Claude Code'),
    });
    switch (evt.hook_event_name) {
      case 'SessionStart':
        s.status = 'idle'; s.message = 'Session started'; break;
      case 'UserPromptSubmit':
        this.clearPending(s); s.status = 'working'; s.message = clip(evt.prompt) || 'Working'; break;
      case 'PreToolUse':
      case 'PostToolUse': {
        this.clearPending(s);
        const t = summarizeTool(evt.tool_name, evt.tool_input);
        s.status = 'working'; s.tool = t.tool; s.message = `${t.tool} ${t.detail}`.trim();
        break;
      }
      case 'Notification':
        s.status = 'attention'; s.message = clip(evt.message) || 'Needs your attention';
        this.alert(s, 'attention', `${s.project} needs you`, s.message);
        break;
      case 'Stop':
        this.clearPending(s); s.status = 'done'; s.message = 'Finished, waiting for your next prompt';
        this.alert(s, 'done', `${s.project} finished`, 'Claude Code is done');
        break;
      case 'SessionEnd':
        this.clearPending(s); s.status = 'ended'; s.message = 'Session ended'; break;
      default:
        break;
    }
    this.broadcast();
    return s;
  }

  // Resolves to {behavior:'allow'|'deny'} or null (let the terminal prompt handle it).
  permission(evt) {
    if (!evt || !evt.session_id) return Promise.resolve(null);
    const s = this.upsert(`claude:${evt.session_id}`, {
      source: 'claude', cwd: evt.cwd || null, project: project(evt.cwd, 'Claude Code'),
    });
    this.clearPending(s);
    const t = summarizeTool(evt.tool_name, evt.tool_input);
    const cfg = this.settings();
    const remote = !!cfg.away;
    const req = {
      id: crypto.randomUUID(), tool: t.tool, detail: t.detail, remote,
      createdAt: this.now(), expiresAt: remote ? this.now() + cfg.approveWaitSec * 1000 : null,
    };
    s.status = 'attention';
    s.pending = req;
    s.message = `Wants to use ${t.tool}`;
    this.alert(s, 'attention', `${s.project}: allow ${t.tool}?`, t.detail);
    this.broadcast();
    if (!remote) return Promise.resolve(null);

    return new Promise((resolve) => {
      const finish = (decision) => {
        if (!this.waiting.has(req.id)) return;
        clearTimeout(timer);
        this.waiting.delete(req.id);
        if (s.pending && s.pending.id === req.id) {
          s.pending = null;
          if (decision) { s.status = 'working'; s.message = decision.behavior === 'allow' ? `Allowed ${t.tool} from screen` : `Denied ${t.tool} from screen`; }
          else if (s.status === 'attention') { s.message = `Waiting in terminal: ${t.tool}`; }
          this.broadcast();
        }
        resolve(decision);
      };
      const timer = setTimeout(() => finish(null), cfg.approveWaitSec * 1000);
      this.waiting.set(req.id, finish);
    });
  }

  decide(sessionId, requestId, behavior) {
    const s = this.sessions.get(sessionId);
    if (!s || !s.pending || s.pending.id !== requestId || !this.waiting.has(requestId)) {
      const e = new Error('request is no longer waiting'); e.status = 409; throw e;
    }
    if (behavior !== 'allow' && behavior !== 'deny') {
      const e = new Error('behavior must be allow or deny'); e.status = 400; throw e;
    }
    this.waiting.get(requestId)(behavior === 'allow'
      ? { behavior: 'allow' }
      : { behavior: 'deny', message: 'Denied from Spareglass' });
    return { ok: true };
  }

  handleCodex(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const thread = payload['thread-id'] || payload.thread_id || payload['turn-id'] || 'codex';
    const s = this.upsert(`codex:${thread}`, {
      source: 'codex', cwd: payload.cwd || null, project: project(payload.cwd, 'Codex'),
    });
    if (payload.type === 'agent-turn-complete') {
      s.status = 'done';
      s.message = clip(payload['last-assistant-message']) || 'Turn complete';
      this.alert(s, 'done', `${s.project} finished`, s.message);
    }
    this.broadcast();
    return s;
  }

  dismiss(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    this.clearPending(s);
    this.sessions.delete(id);
    this.broadcast();
    return true;
  }

  get(id) { return this.sessions.get(id) || null; }

  list() {
    const keepMs = this.settings().keepFinishedMin * 60000;
    const now = this.now();
    for (const [id, s] of this.sessions) {
      const stale = (s.status === 'done' || s.status === 'ended' || s.status === 'idle') && now - s.updatedAt > keepMs;
      const forgotten = now - s.updatedAt > 12 * 3600000 && !s.pending;
      if (stale || forgotten) this.sessions.delete(id);
    }
    return [...this.sessions.values()]
      .sort((a, b) => (ACTIVE[a.status] - ACTIVE[b.status]) || (b.updatedAt - a.updatedAt))
      .map((s) => ({ ...s }));
  }

  counts() {
    const c = { attention: 0, working: 0, done: 0 };
    for (const s of this.sessions.values()) if (c[s.status] != null) c[s.status]++;
    return c;
  }

  broadcast() {
    this.events.send('agents', { sessions: this.list(), counts: this.counts() });
  }
}
