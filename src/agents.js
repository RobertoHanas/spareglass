// Agent Watcher: live state of Claude Code and Codex sessions, fed by hooks.
// Tracks stable server-assigned grid slots, activity states, finished-unseen
// persistence, project folder identity, and the Needs-you feed.
// Permission requests can wait for a decision from a screen ("Away mode").
import path from 'node:path';
import crypto from 'node:crypto';

const ACTIVE = { attention: 0, error: 1, working: 2, idle: 3, done: 4, ended: 5 };
export const LEAVE_GRACE_MS = 5000;

export const PROJECT_PALETTE = [
  '#7cc4ff', '#5fd39a', '#ffc861', '#e7926a',
  '#b79cff', '#ff7b9c', '#56d6d6', '#a9dc76',
];
export const PROJECT_SHAPES = ['●', '■', '▲', '◆', '⬟', '★'];

// Deterministic color + shape from a working folder (with optional config override).
export function projectIdentity(cwd, projectName, overrides = {}) {
  const key = String(cwd || projectName || 'agent').trim();
  const custom = (overrides && cwd && overrides[cwd]) || (overrides && projectName && overrides[projectName]) || null;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const color = (typeof custom === 'string' ? custom : custom && custom.color) || PROJECT_PALETTE[h % PROJECT_PALETTE.length];
  const shape = (custom && typeof custom === 'object' && custom.shape) || PROJECT_SHAPES[(h >>> 8) % PROJECT_SHAPES.length];
  return { color, shape, key };
}

// Classify a hook event or tool name into a canonical activity state.
export function classifyActivity(toolName, eventName, text = '') {
  const ev = String(eventName || '');
  const t = String(toolName || '').toLowerCase();
  const msg = String(text || '').toLowerCase();
  if (ev === 'PostToolUseFailure' || ev === 'Error') return 'error';
  if (ev === 'PreCompact' || /\bcompact(ing|ed)?\b/.test(msg)) return 'compacting';
  if (ev === 'SubagentStart') return 'delegating';
  if (t) {
    if (/^(agent|task|subagent|delegate)/.test(t)) return 'delegating';
    if (/^(edit|multiedit|write|notebookedit|replace|apply_patch)/.test(t)) return 'editing';
    if (/^(read|notebookread|webfetch|fetch|cat|view)/.test(t)) return 'reading';
    if (/^(bash|shell|terminal|exec|run)/.test(t)) return 'running';
    if (/^(grep|glob|websearch|search|find|ls)/.test(t)) return 'searching';
    if (/^(todowrite|enterplanmode|exitplanmode|plan)/.test(t)) return 'planning';
  }
  if (ev === 'UserPromptSubmit' || ev === 'PreToolUse' || ev === 'PostToolUse') return 'thinking';
  return null;
}

export function classifyPermissionRisk(tool, detail) {
  const t = String(tool || '').toLowerCase();
  const d = String(detail || '').toLowerCase();
  if (/\brm\s+-[a-z]*r[a-z]*f|\brm\s+-rf|git\s+push\s+.*--force|git\s+reset\s+--hard|drop\s+table|mkfs\.|\bsudo\b|chmod\s+777/.test(d)) {
    return 'destructive';
  }
  if (/^(bash|shell|terminal|exec|run)/.test(t)) return 'exec';
  if (/^(edit|multiedit|write|notebookedit|replace|apply_patch)/.test(t)) return 'edit';
  return 'read';
}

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
  s = String(s || '').replace(/<\/?scheduled-task\b[^>]*>/gi, ' ').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export class AgentHub {
  constructor({ settings, events, store = null, projectOverrides = {}, isFocusing = () => false, now = () => Date.now() }) {
    this.settings = settings;   // () => settings object
    this.events = events;
    this.store = store;         // optional JsonStore({ sessions: {} }) for slot + unseen persistence
    this.projectOverrides = projectOverrides || {};
    this.isFocusing = isFocusing;
    this.now = now;
    this.sessions = new Map();
    this.waiting = new Map();   // requestId -> finish(decision)
    this.leaveTimers = new Map();
    this._contextWarned = new Set();
    this._hydrate();
  }

  _hydrate() {
    if (!this.store) return;
    const saved = (this.store.get() && this.store.get().sessions) || {};
    for (const [id, raw] of Object.entries(saved)) {
      if (!raw || typeof raw !== 'object') continue;
      // Restore sessions that were finished-unseen or still active.
      const keep = raw.unseen || raw.status === 'working' || raw.status === 'attention' || raw.status === 'error';
      if (!keep) continue;
      const wasActive = raw.status === 'working' || raw.status === 'attention';
      const s = {
        id,
        source: raw.source || id.split(':')[0] || 'claude',
        cwd: raw.cwd || null,
        project: raw.project || project(raw.cwd, 'Agent'),
        startedAt: raw.startedAt || this.now(),
        updatedAt: raw.updatedAt || this.now(),
        finishedAt: raw.finishedAt || null,
        seenAt: raw.seenAt || null,
        status: wasActive ? 'idle' : (raw.status || 'done'),
        lost: wasActive || !!raw.lost,
        activity: null,
        message: wasActive ? 'Session interrupted by restart — click Resume to restore' : (raw.message || ''),
        lastPrompt: raw.lastPrompt || null,
        queuedPrompt: null,
        pending: null,
        unseen: !!raw.unseen,
        slot: Number.isInteger(raw.slot) && raw.slot >= 0 ? raw.slot : null,
        turns: Number(raw.turns) || 0,
        subagents: Number(raw.subagents) || 0,
        subagentList: Array.isArray(raw.subagentList) ? raw.subagentList.slice(0, 12) : [],
        hiddenUntilChange: !!raw.hiddenUntilChange,
        hiddenStateKey: raw.hiddenStateKey || null,
        model: raw.model || null,
        tokens: raw.tokens != null ? Number(raw.tokens) : null,
        cost: raw.cost != null ? Number(raw.cost) : null,
        contextPct: raw.contextPct != null ? Number(raw.contextPct) : null,
      };
      s.identity = projectIdentity(s.cwd, s.project, this.projectOverrides);
      this.sessions.set(id, s);
    }
    // Ensure every hydrated session has a unique non-negative slot.
    for (const s of this.sessions.values()) {
      if (s.slot == null) s.slot = this._nextSlot();
    }
  }

  _persist() {
    if (!this.store) return;
    const out = {};
    for (const [id, s] of this.sessions) {
      out[id] = {
        source: s.source,
        cwd: s.cwd,
        project: s.project,
        startedAt: s.startedAt,
        updatedAt: s.updatedAt,
        finishedAt: s.finishedAt || null,
        seenAt: s.seenAt || null,
        status: s.status,
        lost: !!s.lost,
        activity: s.activity || null,
        message: s.message || '',
        lastPrompt: s.lastPrompt || null,
        queuedPrompt: s.queuedPrompt || null,
        unseen: !!s.unseen,
        slot: s.slot,
        turns: s.turns || 0,
        subagents: s.subagents || 0,
        subagentList: Array.isArray(s.subagentList) ? s.subagentList.slice(0, 12) : [],
        hiddenUntilChange: !!s.hiddenUntilChange,
        hiddenStateKey: s.hiddenStateKey || null,
        model: s.model || null,
        tokens: s.tokens != null ? s.tokens : null,
        cost: s.cost != null ? s.cost : null,
        contextPct: s.contextPct != null ? s.contextPct : null,
      };
    }
    this.store.set({ sessions: out });
  }

  _nextSlot() {
    const used = new Set();
    for (const s of this.sessions.values()) if (Number.isInteger(s.slot) && s.slot >= 0) used.add(s.slot);
    let slot = 0;
    while (used.has(slot)) slot++;
    return slot;
  }

  _clearLeaveTimer(id) {
    const t = this.leaveTimers.get(id);
    if (t) { clearTimeout(t); this.leaveTimers.delete(id); }
  }

  _scheduleLeaveBroadcast(id) {
    this._clearLeaveTimer(id);
    const t = setTimeout(() => {
      this.leaveTimers.delete(id);
      this.broadcast();
    }, LEAVE_GRACE_MS + 50);
    if (t.unref) t.unref();
    this.leaveTimers.set(id, t);
  }

  upsert(id, base) {
    let s = this.sessions.get(id);
    if (!s) {
      s = {
        id,
        startedAt: this.now(),
        finishedAt: null,
        seenAt: null,
        status: 'idle',
        lost: false,
        activity: null,
        message: '',
        lastPrompt: null,
        queuedPrompt: null,
        pending: null,
        unseen: false,
        slot: this._nextSlot(),
        turns: 0,
        subagents: 0,
        subagentList: [],
        hiddenUntilChange: false,
        hiddenStateKey: null,
        model: null,
        tokens: null,
        cost: null,
        contextPct: null,
        ...base,
      };
      this.sessions.set(id, s);
    } else {
      Object.assign(s, base);
    }
    if (!Number.isInteger(s.slot) || s.slot < 0) s.slot = this._nextSlot();
    s.identity = projectIdentity(s.cwd, s.project, this.projectOverrides);
    s.updatedAt = this.now();
    return s;
  }

  clearPending(s) {
    if (s.pending && this.waiting.has(s.pending.id)) this.waiting.get(s.pending.id)(null);
    s.pending = null;
  }

  // Whether a tool event may change the session. Parallel tool calls and
  // subagents run on while a permission waits and must not cancel it.
  _settlePending(s, evt, t) {
    const p = s.pending;
    if (!p) return true;
    if ((p.agentId || null) !== (evt.agent_id || null)) return false;
    if (this.waiting.has(p.id) && (evt.hook_event_name === 'PreToolUse' || p.tool !== t.tool || p.detail !== t.detail)) return false;
    this.clearPending(s);
    return true;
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
    // Any event but its end shows a session lost in a restart is alive after all.
    if (evt.hook_event_name !== 'SessionEnd') s.lost = false;
    switch (evt.hook_event_name) {
      case 'SessionStart':
        // Compaction restarts the session mid-turn: an automatic one carries on.
        if (evt.source === 'compact' && s.compactTrigger === 'auto') {
          s.status = 'working'; s.activity = 'thinking'; s.message = 'Context compacted';
        } else {
          s.status = 'idle'; s.activity = null; s.message = 'Session started';
        }
        break;
      case 'UserPromptSubmit':
        this.clearPending(s);
        this._clearLeaveTimer(s.id);
        s.lost = false;
        s.unseen = false;
        s.seenAt = null;
        s.status = 'working';
        s.activity = classifyActivity(null, 'UserPromptSubmit', evt.prompt) || 'thinking';
        s.turns = (s.turns || 0) + 1;
        if (evt.prompt && !/^\s*\[Image:/i.test(String(evt.prompt))) s.lastPrompt = clip(evt.prompt, 140);
        s.message = (evt.prompt && !/^\s*\[Image:/i.test(String(evt.prompt))) ? clip(evt.prompt) : 'Working';
        break;
      case 'PreToolUse':
      case 'PostToolUse': {
        const t = summarizeTool(evt.tool_name, evt.tool_input);
        if (!this._settlePending(s, evt, t)) break;
        this._clearLeaveTimer(s.id);
        s.unseen = false;
        s.status = 'working';
        s.tool = t.tool;
        s.activity = classifyActivity(evt.tool_name, evt.hook_event_name, t.detail) || 'thinking';
        s.message = `${t.tool} ${t.detail}`.trim();
        break;
      }
      case 'PostToolUseFailure': {
        const t = summarizeTool(evt.tool_name, evt.tool_input);
        if (!this._settlePending(s, evt, t)) break;
        // A failed tool call is routine and the agent carries on: show it, no alarm.
        if (evt.is_interrupt) {
          s.status = 'idle'; s.activity = null; s.message = 'Interrupted';
        } else {
          s.status = 'error'; s.activity = 'error';
          s.message = clip(`${t.tool} failed: ${evt.error || t.detail}`);
        }
        break;
      }
      case 'PreCompact':
        s.compactTrigger = evt.trigger || null;
        s.status = 'working';
        s.activity = 'compacting';
        s.message = 'Compacting context';
        break;
      case 'SubagentStart': {
        const subId = evt.agent_id || `sub-${(s.subagentList || []).length + 1}`;
        const type = clip(evt.agent_type || 'subagent', 30);
        s.subagentList = (s.subagentList || []).filter((x) => x.id !== subId);
        s.subagentList.push({ id: subId, task: '', type, status: 'running', startedAt: this.now() });
        if (s.subagentList.length > 12) s.subagentList = s.subagentList.slice(-12);
        s.subagents = s.subagentList.filter((x) => x.status === 'running').length;
        s.status = 'working';
        s.activity = 'delegating';
        s.message = `Running ${s.subagents} subagent${s.subagents === 1 ? '' : 's'}`;
        break;
      }
      case 'SubagentStop': {
        const list = s.subagentList || [];
        const target = list.find((x) => x.status === 'running' && (!evt.agent_id || x.id === evt.agent_id));
        if (target) target.status = 'done';
        s.subagents = list.filter((x) => x.status === 'running').length;
        if (target && s.subagents > 0) {
          s.status = 'working';
          s.activity = 'delegating';
        }
        break;
      }
      case 'Notification':
        // "Waiting for your input" after a finished turn asks for nothing: the
        // session stays done, so it still takes prompts.
        if (evt.notification_type === 'idle_prompt' && !s.pending) break;
        s.status = 'attention';
        s.activity = null;
        s.message = clip(evt.message) || 'Needs your attention';
        this.alert(s, 'attention', `${s.project} needs you`, s.message);
        break;
      case 'Stop':
        this.clearPending(s);
        // Stop lists what is still in flight, which covers a missed SubagentStop.
        if (Array.isArray(evt.background_tasks) && !evt.background_tasks.some((x) => x && x.type === 'subagent')) {
          for (const x of s.subagentList || []) x.status = 'done';
          s.subagents = 0;
        }
        if (s.subagents > 0) {
          // Background subagents keep parent working until the last one ends.
          s.status = 'working';
          s.activity = 'delegating';
          s.message = `Waiting on ${s.subagents} subagent${s.subagents === 1 ? '' : 's'}`;
        } else {
          s.status = 'done';
          s.activity = null;
          s.unseen = true;
          s.finishedAt = this.now();
          const lastMsg = typeof evt.last_assistant_message === 'string' && evt.last_assistant_message.trim()
            ? clip(evt.last_assistant_message.replace(/\s+/g, ' ').trim(), 260) : null;
          if (lastMsg) s.lastAssistant = lastMsg;
          s.message = lastMsg || 'Finished, waiting for your next prompt';
          this.alert(s, 'done', `${s.project} finished`, lastMsg || 'Claude Code is done');
        }
        break;
      case 'SessionEnd':
        this.clearPending(s);
        s.subagents = 0;
        s.status = 'ended';
        s.activity = null;
        s.unseen = false;
        s.message = 'Session ended';
        break;
      default:
        break;
    }
    this._unhideIfChanged(s);
    this._persist();
    this.broadcast();
    if (evt.hook_event_name === 'Stop') this._turnDone(s);
    return s;
  }

  // Hands a queued prompt over once, when the turn is really finished.
  _turnDone(s) {
    const q = s.queuedPrompt;
    if (!q || q.sending || q.error || s.pending || s.status !== 'done' || !this.onTurnDone) return;
    q.sending = true;
    this.onTurnDone(s, q);
  }

  markQueueFailed(id, reason) {
    const s = this.sessions.get(id);
    if (!s || !s.queuedPrompt) return false;
    s.queuedPrompt.sending = false;
    s.queuedPrompt.error = clip(reason, 160);
    s.message = `Queued prompt not sent: ${s.queuedPrompt.error}`;
    this._unhideIfChanged(s);
    this._persist();
    this.broadcast();
    return true;
  }

  _unhideIfChanged(s) {
    if (!s || !s.hiddenUntilChange) return;
    const key = `${s.status}:${s.activity || ''}:${s.pending ? s.pending.id : ''}`;
    if (key !== s.hiddenStateKey) {
      s.hiddenUntilChange = false;
      s.hiddenStateKey = null;
    }
  }

  // Resolves to {behavior:'allow'|'deny'} or null (let the terminal prompt handle it).
  permission(evt) {
    if (!evt || !evt.session_id) return Promise.resolve(null);
    const s = this.upsert(`claude:${evt.session_id}`, {
      source: 'claude', cwd: evt.cwd || null, project: project(evt.cwd, 'Claude Code'),
    });
    this.clearPending(s);
    this._clearLeaveTimer(s.id);
    const t = summarizeTool(evt.tool_name, evt.tool_input);
    const cfg = this.settings();
    const remote = !!cfg.away;
    const req = {
      id: crypto.randomUUID(), kind: 'permission', tool: t.tool, detail: t.detail,
      risk: classifyPermissionRisk(t.tool, t.detail), remote,
      createdAt: this.now(), expiresAt: remote ? this.now() + cfg.approveWaitSec * 1000 : null,
      agentId: evt.agent_id || null,
    };
    s.status = 'attention';
    s.activity = null;
    s.unseen = false;
    s.hiddenUntilChange = false;
    s.hiddenStateKey = null;
    s.pending = req;
    s.message = `Wants to use ${t.tool}`;
    this.alert(s, 'attention', `${s.project}: allow ${t.tool}?`, t.detail);
    this._persist();
    this.broadcast();
    if (!remote) return Promise.resolve(null);

    return new Promise((resolve) => {
      const finish = (decision) => {
        if (!this.waiting.has(req.id)) return;
        clearTimeout(timer);
        this.waiting.delete(req.id);
        if (s.pending && s.pending.id === req.id) {
          s.pending = null;
          if (decision) {
            s.status = 'working';
            s.activity = classifyActivity(t.tool, 'PreToolUse', t.detail) || 'thinking';
            s.message = decision.behavior === 'allow' ? `Allowed ${t.tool} from screen` : `Denied ${t.tool} from screen`;
          } else if (s.status === 'attention') {
            s.message = `Waiting in terminal: ${t.tool}`;
          }
          this._persist();
          this.broadcast();
        }
        resolve(decision);
      };
      const timer = setTimeout(() => finish(null), cfg.approveWaitSec * 1000);
      this.waiting.set(req.id, finish);
    });
  }

  // Ask a multiple-choice or free-text question from an agent, waiting in Away mode.
  question(evt) {
    if (!evt || !evt.session_id) return Promise.resolve(null);
    const s = this.upsert(`claude:${evt.session_id}`, {
      source: evt.source || 'claude', cwd: evt.cwd || null, project: project(evt.cwd, 'Claude Code'),
    });
    this.clearPending(s);
    this._clearLeaveTimer(s.id);
    const cfg = this.settings();
    const remote = !!cfg.away;
    const options = Array.isArray(evt.options) ? evt.options.map((o) => clip(o, 80)).filter(Boolean).slice(0, 6) : [];
    const prompt = clip(evt.question || evt.message || 'Needs an answer', 200);
    const req = {
      id: crypto.randomUUID(),
      kind: 'question',
      tool: 'Question',
      detail: prompt,
      options,
      allowFreeText: evt.allowFreeText !== false,
      remote,
      createdAt: this.now(),
      expiresAt: remote ? this.now() + cfg.approveWaitSec * 1000 : null,
    };
    s.status = 'attention';
    s.activity = null;
    s.unseen = false;
    s.hiddenUntilChange = false;
    s.hiddenStateKey = null;
    s.pending = req;
    s.message = prompt;
    this.alert(s, 'attention', `${s.project} asks`, prompt);
    this._persist();
    this.broadcast();
    if (!remote) return Promise.resolve(null);

    return new Promise((resolve) => {
      const finish = (result) => {
        if (!this.waiting.has(req.id)) return;
        clearTimeout(timer);
        this.waiting.delete(req.id);
        if (s.pending && s.pending.id === req.id) {
          s.pending = null;
          if (result) {
            s.status = 'working';
            s.activity = 'thinking';
            s.message = clip(`Answered: ${result.answer}`);
          } else if (s.status === 'attention') {
            s.message = `Waiting in terminal: ${prompt}`;
          }
          this._persist();
          this.broadcast();
        }
        resolve(result);
      };
      const timer = setTimeout(() => finish(null), cfg.approveWaitSec * 1000);
      this.waiting.set(req.id, finish);
    });
  }

  // Answer a pending question or permission with prompt-id staleness check.
  answer(sessionId, promptId, response) {
    const s = this.sessions.get(sessionId);
    if (!s || !s.pending || s.pending.id !== promptId || !this.waiting.has(promptId)) {
      const e = new Error('prompt is stale or already answered'); e.status = 409; throw e;
    }
    const text = String(response == null ? '' : response).trim();
    if (!text) {
      const e = new Error('answer cannot be empty'); e.status = 400; throw e;
    }
    if (s.pending.kind === 'permission') {
      const b = text.toLowerCase();
      if (b !== 'allow' && b !== 'deny') {
        const e = new Error('permission answer must be allow or deny'); e.status = 400; throw e;
      }
      return this.decide(sessionId, promptId, b);
    }
    this.waiting.get(promptId)({ answer: text.slice(0, 500) });
    return { ok: true, answer: text.slice(0, 500) };
  }

  decide(sessionId, requestId, behavior, message) {
    const s = this.sessions.get(sessionId);
    if (!s || !s.pending || s.pending.id !== requestId || !this.waiting.has(requestId)) {
      const e = new Error('request is no longer waiting'); e.status = 409; throw e;
    }
    if (behavior !== 'allow' && behavior !== 'deny') {
      const e = new Error('behavior must be allow or deny'); e.status = 400; throw e;
    }
    const denyMsg = typeof message === 'string' && message.trim() ? message.trim().slice(0, 500) : 'Denied from Spareglass';
    this.waiting.get(requestId)(behavior === 'allow'
      ? { behavior: 'allow' }
      : { behavior: 'deny', message: denyMsg });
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
      s.activity = null;
      s.unseen = true;
      s.finishedAt = this.now();
      s.turns = (s.turns || 0) + 1;
      s.message = clip(payload['last-assistant-message']) || 'Turn complete';
      this.alert(s, 'done', `${s.project} finished`, s.message);
    }
    this._persist();
    this.broadcast();
    if (payload.type === 'agent-turn-complete') this._turnDone(s);
    return s;
  }

  // Mark a finished-unseen session as seen; keeps it in Needs-you for 5s grace.
  markSeen(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    if (!s.unseen) return true;
    s.unseen = false;
    s.seenAt = this.now();
    this._persist();
    this._scheduleLeaveBroadcast(id);
    this.broadcast();
    return true;
  }

  // Hide a tile until its state changes while the session keeps running.
  hide(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.hiddenUntilChange = true;
    s.hiddenStateKey = `${s.status}:${s.activity || ''}:${s.pending ? s.pending.id : ''}`;
    this._persist();
    this.broadcast();
    return true;
  }

  markInterrupted(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    this.clearPending(s);
    s.status = 'idle';
    s.activity = null;
    s.message = 'Interrupted (Esc) from screen';
    this._unhideIfChanged(s);
    this._persist();
    this.broadcast();
    return true;
  }

  markStopped(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    this.clearPending(s);
    s.subagents = 0;
    for (const sub of s.subagentList || []) sub.status = 'done';
    s.status = 'ended';
    s.lost = false;
    s.queuedPrompt = null;
    s.activity = null;
    s.unseen = false;
    s.message = 'Stopped from screen';
    this._unhideIfChanged(s);
    this._persist();
    this.broadcast();
    return true;
  }

  markResumed(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.lost = false;
    s.status = 'working';
    s.activity = 'thinking';
    s.unseen = false;
    s.message = 'Resumed in original folder & slot';
    this._unhideIfChanged(s);
    this._persist();
    this.broadcast();
    return true;
  }

  // Queue a prompt (max 1 while working) or prepare immediate send when idle/done.
  // Never auto-answers a pending permission or question.
  preparePrompt(id, text) {
    const s = this.sessions.get(id);
    if (!s) { const e = new Error('unknown session'); e.status = 404; throw e; }
    const clean = String(text == null ? '' : text).trim();
    if (!clean) { const e = new Error('prompt cannot be empty'); e.status = 400; throw e; }
    if (s.pending || s.status === 'attention') {
      const e = new Error('session is waiting for an answer; resolve the prompt first'); e.status = 409; throw e;
    }
    // A failed tool call leaves the turn running.
    if (s.status === 'working' || s.status === 'error') {
      if (s.queuedPrompt) {
        const e = new Error('a prompt is already queued for this session'); e.status = 409; throw e;
      }
      s.queuedPrompt = { text: clean.slice(0, 1000), queuedAt: this.now() };
      this._persist();
      this.broadcast();
      return { ok: true, queued: true, text: s.queuedPrompt.text };
    }
    return { ok: true, queued: false, text: clean.slice(0, 1000) };
  }

  markPromptSent(id, text) {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.lost = false;
    s.unseen = false;
    s.queuedPrompt = null;
    s.status = 'working';
    s.activity = 'thinking';
    s.turns = (s.turns || 0) + 1;
    s.lastPrompt = clip(text, 140);
    s.message = clip(text);
    this._unhideIfChanged(s);
    this._persist();
    this.broadcast();
    return true;
  }

  cancelQueuedPrompt(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    if (!s.queuedPrompt) return true;
    s.queuedPrompt = null;
    this._persist();
    this.broadcast();
    return true;
  }

  listLost() {
    this._prune();
    return [...this.sessions.values()]
      .filter((s) => s.lost)
      .sort((a, b) => (a.slot - b.slot) || (a.startedAt - b.startedAt))
      .map((s) => ({ ...s }));
  }

  dismiss(id) {
    const s = this.sessions.get(id);
    if (!s) return false;
    this.clearPending(s);
    this._clearLeaveTimer(id);
    this.sessions.delete(id);
    this._persist();
    this.broadcast();
    return true;
  }

  get(id) { return this.sessions.get(id) || null; }

  _prune() {
    const keepMs = this.settings().keepFinishedMin * 60000;
    const now = this.now();
    let changed = false;
    for (const [id, s] of this.sessions) {
      const stale = (s.status === 'done' || s.status === 'ended' || s.status === 'idle') && now - s.updatedAt > keepMs;
      const forgotten = now - s.updatedAt > 12 * 3600000 && !s.pending;
      if (stale || forgotten) {
        this._clearLeaveTimer(id);
        this.sessions.delete(id);
        changed = true;
      }
    }
    if (changed) this._persist();
  }

  list() {
    this._prune();
    return [...this.sessions.values()]
      .filter((s) => !s.hiddenUntilChange)
      .sort((a, b) => (ACTIVE[a.status] - ACTIVE[b.status]) || (b.updatedAt - a.updatedAt))
      .map((s) => ({ ...s }));
  }

  // Needs-you feed: only working, asking, error, and finished-unseen (plus a 5s
  // grace window after being seen), ordered by stable server-assigned slot.
  needsYou() {
    this._prune();
    const now = this.now();
    const out = [];
    for (const s of this.sessions.values()) {
      if (s.hiddenUntilChange) continue;
      const active = s.status === 'attention' || s.status === 'working' || s.status === 'error' || (s.status === 'done' && s.unseen);
      const leaving = !active && s.seenAt != null && (now - s.seenAt) < LEAVE_GRACE_MS;
      if (active || leaving) out.push({ ...s, leaving });
    }
    out.sort((a, b) => (a.slot - b.slot) || (a.startedAt - b.startedAt));
    return out;
  }

  counts() {
    const c = { attention: 0, working: 0, done: 0, error: 0, unseen: 0, needsYou: 0 };
    const now = this.now();
    for (const s of this.sessions.values()) {
      if (c[s.status] != null) c[s.status]++;
      if (s.status === 'done' && s.unseen) c.unseen++;
      const active = s.status === 'attention' || s.status === 'working' || s.status === 'error' || (s.status === 'done' && s.unseen);
      const leaving = !active && s.seenAt != null && (now - s.seenAt) < LEAVE_GRACE_MS;
      if (active || leaving) c.needsYou++;
    }
    return c;
  }

  // Merge log-derived metrics (contextPct, tokens, cost, turns, model, lastPrompt)
  // onto live hooked sessions without overwriting fresher live values.
  enrich(sessions, tokenSessions) {
    if (!tokenSessions || !tokenSessions.length) return sessions;
    const byId = new Map();
    const byKey = new Map();
    for (const p of tokenSessions) {
      if (p.id) byId.set(p.id, p);
      if (p.source && p.cwd) {
        const k = `${p.source}|${p.cwd}`;
        if (!byKey.has(k)) byKey.set(k, p);
      }
    }
    return sessions.map((s) => {
      const m = byId.get(s.id) || (s.cwd ? byKey.get(`${s.source}|${s.cwd}`) : null);
      if (!m) return s;
      const cleanLivePrompt = s.lastPrompt && !/^\s*\[Image:/i.test(String(s.lastPrompt)) ? s.lastPrompt : null;
      const lastAssistant = s.lastAssistant || m.lastAssistant || null;
      const genericDone = s.status === 'done' && s.message === 'Finished, waiting for your next prompt';
      return {
        ...s,
        title: s.title || m.title || null,
        lastAssistant,
        message: (genericDone && lastAssistant) ? lastAssistant : s.message,
        model: s.model || m.model || null,
        tokens: s.tokens != null ? s.tokens : (m.tokens != null ? m.tokens : m.tokensToday),
        cost: s.cost != null ? s.cost : (m.cost != null ? m.cost : null),
        contextPct: s.contextPct != null ? s.contextPct : (m.contextPct != null ? m.contextPct : null),
        turns: s.turns || m.turns || 0,
        lastPrompt: cleanLivePrompt || m.lastPrompt || null,
      };
    });
  }

  checkContextAlerts(usageData) {
    if (!usageData || !Array.isArray(usageData.sessions)) return;
    for (const s of usageData.sessions) {
      if (s.contextPct != null && s.contextPct >= 85 && !this._contextWarned.has(s.id)) {
        this._contextWarned.add(s.id);
        this.events.alert({
          level: 'warn',
          kind: 'context',
          title: `${s.project || s.source} at ${s.contextPct}% context`,
          body: 'Consider running /compact soon to preserve quality',
          sessionId: s.id,
        });
      }
    }
  }

  payload(tokens = this.latestTokens && this.latestTokens()) {
    const ts = tokens && tokens.sessions;
    return {
      sessions: this.enrich(this.list(), ts),
      needsYou: this.enrich(this.needsYou(), ts),
      lost: this.listLost(),
      counts: this.counts(),
    };
  }

  broadcast() {
    // payload() enriches like the snapshot, or live updates would drop the metrics.
    this.events.send('agents', this.payload());
  }
}
