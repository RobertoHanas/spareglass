// Spareglass evolution layer: role templates, quota forecast, auto page
// rules, per-action scopes, editor validation, per-screen profiles and demo
// data. Pure functions, zero dependencies, no network, no telemetry.
// Patterns only, inspired by the spare-phone panel category; no third-party
// code, widgets, templates or assets are copied here.

export const SCOPE_RANK = { view: 0, act: 1, admin: 2 };
export const VALID_PAGES = [
  'needs', 'limits', 'agents', 'tokens', 'costs', 'sites', 'analytics',
  'dashboards', 'business', 'search', 'apps', 'release', 'github', 'focus',
  'macro', 'mac', 'mesh',
];
const PAGE_SET = new Set(VALID_PAGES);
const COLORS = new Set(['blue', 'green', 'amber', 'red', 'violet', 'gray']);
const ACTION_TYPES = new Set([
  'exec', 'http', 'url', 'open', 'keys', 'shortcut', 'focus', 'focus-cancel',
  'call-mode', 'caffeine',
]);
const TICKER_TYPES = new Set([
  'json', 'command', 'posthog-event', 'stripe', 'paddle', 'supabase',
]);

function str(v, max = 120) {
  return String(v == null ? '' : v).trim().slice(0, max);
}
function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function clone(v) {
  return JSON.parse(JSON.stringify(v == null ? null : v));
}
export function slugId(v, fallback = 'item') {
  const s = str(v, 64).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}

// ---------------------------------------------------------------- templates
// One tap first run: pages for this screen, macro pages to merge in, ticker
// suggestions (never auto-added with fake endpoints), auto rules and the
// pairing scope that fits the role. Wall TV is view-only by design.
export const ROLE_TEMPLATES = [
  {
    id: 'ai-coder', name: 'AI Coder', role: 'desk-phone', mode: 'phone', scope: 'act',
    desc: 'Agent deck, approvals, quota forecast and costs first. Macro pad for focus and media.',
    pages: ['needs', 'limits', 'agents', 'costs', 'tokens', 'github', 'macro', 'mac'],
    macroPages: [
      { name: 'Focus', buttons: [
        { id: 'tpl-focus-25', label: 'Focus 25', icon: '25', color: 'blue', type: 'focus', minutes: 25 },
        { id: 'tpl-focus-50', label: 'Focus 50', icon: '50', color: 'blue', type: 'focus', minutes: 50 },
        { id: 'tpl-focus-end', label: 'End focus', icon: '■', color: 'gray', type: 'focus-cancel' },
        { id: 'tpl-call', label: 'Call mode', icon: '☎', color: 'green', type: 'call-mode' },
      ] },
    ],
    tickerSuggestions: [],
    autoRules: ['approval-waiting', 'pr-failed', 'quota-critical', 'idle-numbers'],
  },
  {
    id: 'indie-founder', name: 'Indie Founder', role: 'desk-phone', mode: 'phone', scope: 'act',
    desc: 'Agents plus money and ship signals: business tickers, analytics, releases, GitHub.',
    pages: ['needs', 'business', 'sites', 'analytics', 'github', 'release', 'limits', 'macro'],
    macroPages: [
      { name: 'Founder', buttons: [
        { id: 'tpl-call', label: 'Call mode', icon: '☎', color: 'green', type: 'call-mode' },
        { id: 'tpl-caffeine', label: 'Keep awake', icon: '☕', color: 'amber', type: 'caffeine' },
        { id: 'tpl-focus-50', label: 'Focus 50', icon: '50', color: 'blue', type: 'focus', minutes: 50 },
      ] },
    ],
    tickerSuggestions: [
      { id: 'mrr', label: 'MRR', type: 'paddle', metric: 'mrr', currency: 'EUR' },
      { id: 'signups', label: 'Signups today', type: 'posthog-event', event: 'signup_completed' },
    ],
    autoRules: ['approval-waiting', 'pr-failed', 'revenue-move', 'quota-critical', 'idle-numbers'],
  },
  {
    id: 'desk-control', name: 'Desk Control', role: 'macro-pad', mode: 'phone', scope: 'act',
    desc: 'Macro pad and machine controls only. The phone becomes a desk deck.',
    pages: ['macro', 'mac', 'focus', 'needs'],
    macroPages: [
      { name: 'Desk', buttons: [
        { id: 'tpl-call', label: 'Call mode', icon: '☎', color: 'green', type: 'call-mode' },
        { id: 'tpl-caffeine', label: 'Keep awake', icon: '☕', color: 'amber', type: 'caffeine' },
        { id: 'tpl-focus-25', label: 'Focus 25', icon: '25', color: 'blue', type: 'focus', minutes: 25 },
      ] },
    ],
    tickerSuggestions: [],
    autoRules: ['approval-waiting', 'meeting-soon'],
  },
  {
    id: 'wall-tv', name: 'Wall TV', role: 'wall-tv', mode: 'tv', scope: 'view',
    desc: 'View-only wall board. Numbers and ship state, no approvals, no controls.',
    pages: ['needs', 'business', 'sites', 'github', 'release', 'limits', 'agents'],
    macroPages: [],
    tickerSuggestions: [
      { id: 'mrr', label: 'MRR', type: 'paddle', metric: 'mrr', currency: 'EUR' },
    ],
    autoRules: ['pr-failed', 'revenue-move', 'idle-numbers'],
  },
  {
    id: 'minimal', name: 'Minimal', role: 'glance', mode: 'phone', scope: 'view',
    desc: 'Needs-you, limits and machine. Nothing else competing for attention.',
    pages: ['needs', 'limits', 'mac'],
    macroPages: [],
    tickerSuggestions: [],
    autoRules: ['approval-waiting', 'quota-critical'],
  },
  {
    id: 'ikuna-focus', name: 'Ikuna Focus', role: 'focus', mode: 'phone', scope: 'act',
    desc: 'Dedicated Ikuna focus screen: time breakdown, top apps, deep-work goal and shield timers.',
    pages: ['focus'],
    macroPages: [],
    tickerSuggestions: [],
    autoRules: ['meeting-soon'],
  },
];

export function templateById(id) {
  return ROLE_TEMPLATES.find((t) => t.id === str(id, 40)) || null;
}

// --------------------------------------------------------------- auto rules
export const AUTO_RULES = [
  { id: 'approval-waiting', page: 'needs', priority: 100, label: 'Approval waiting switches to Agent deck' },
  { id: 'pr-failed', page: 'github', priority: 90, label: 'Failing PR or check switches to GitHub' },
  { id: 'quota-critical', page: 'limits', priority: 80, label: 'Quota forecast critical switches to Limits' },
  { id: 'meeting-soon', page: 'focus', priority: 70, label: 'Focus block or meeting soon switches to Focus' },
  { id: 'revenue-move', page: 'business', priority: 60, label: 'Fresh business ticker move switches to Business' },
  { id: 'idle-numbers', page: 'costs', priority: 10, label: 'Idle returns to Numbers (costs)' },
];
const RULE_BY_ID = new Map(AUTO_RULES.map((r) => [r.id, r]));

export function normalizeEvolutionConfig(raw = {}) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const ruleIds = Array.isArray(cfg.autoRules)
    ? cfg.autoRules.map((r) => (typeof r === 'string' ? r : r && r.id)).filter((id) => RULE_BY_ID.has(id))
    : AUTO_RULES.map((r) => r.id);
  const screens = {};
  if (cfg.screens && typeof cfg.screens === 'object') {
    for (const [id, p] of Object.entries(cfg.screens)) {
      if (!p || typeof p !== 'object') continue;
      screens[str(id, 80)] = normalizeScreenProfile(p);
    }
  }
  const actionScopes = {};
  if (cfg.actionScopes && typeof cfg.actionScopes === 'object') {
    for (const [id, scope] of Object.entries(cfg.actionScopes)) {
      if (scope in SCOPE_RANK) actionScopes[str(id, 80)] = scope;
    }
  }
  return {
    enabled: cfg.enabled !== false,
    template: templateById(cfg.template) ? cfg.template : null,
    autoRules: [...new Set(ruleIds)],
    quietHours: normalizeQuietHours(cfg.quietHours),
    screens,
    actionScopes,
    demo: !!cfg.demo,
  };
}

function normalizeQuietHours(q) {
  if (!q || typeof q !== 'object') return null;
  const from = Math.min(23, Math.max(0, Math.round(num(q.from, 23))));
  const to = Math.min(23, Math.max(0, Math.round(num(q.to, 7))));
  return { from, to };
}

export function normalizeScreenProfile(p = {}) {
  const tpl = templateById(p.template);
  const pages = Array.isArray(p.pages)
    ? p.pages.map((x) => str(x, 30)).filter((x) => PAGE_SET.has(x))
    : (tpl ? tpl.pages.slice() : []);
  return {
    template: tpl ? tpl.id : null,
    role: str(p.role || (tpl && tpl.role) || 'desk-phone', 40),
    mode: p.mode === 'tv' || (tpl && tpl.mode === 'tv' && p.mode == null) ? 'tv' : 'phone',
    pages: [...new Set(pages)],
  };
}

export function screenProfileFor(auth, evolutionCfg) {
  const cfg = normalizeEvolutionConfig(evolutionCfg);
  const id = auth && auth.id ? String(auth.id) : 'master';
  if (cfg.screens[id]) return { screenId: id, ...cfg.screens[id], source: 'screen' };
  if (cfg.template) {
    const tpl = templateById(cfg.template);
    return { screenId: id, ...normalizeScreenProfile({ template: tpl.id }), source: 'template' };
  }
  return { screenId: id, template: null, role: 'desk-phone', mode: 'phone', pages: [], source: 'default' };
}

// ------------------------------------------------------------ quota forecast
const DEFAULT_LIMITS = {
  claude: { h5: 20, d7: 150 },
  codex: { h5: 15, d7: 100 },
  antigravity: { h5: 20, d7: 150 },
};

function forecastWindow({ used, cap, windowHours, resetsAt, now }) {
  const u = Math.max(0, num(used));
  const c = Math.max(0, num(cap));
  const pct = c > 0 ? Math.round((u / c) * 1000) / 10 : 0;
  let elapsedHours = windowHours;
  if (resetsAt && resetsAt > now) {
    elapsedHours = windowHours - (resetsAt - now) / 3600000;
  }
  // A pace needs at least an hour of window behind it. From the first minutes
  // of a fresh window the rate is noise, and projecting it called a normal
  // burst critical, so below an hour there is no burn and no projection.
  const measured = elapsedHours >= 1;
  elapsedHours = Math.min(windowHours, Math.max(1, elapsedHours));
  const burnPerHour = measured && u > 0 ? u / elapsedHours : 0;
  const hoursLeft = resetsAt && resetsAt > now ? (resetsAt - now) / 3600000 : windowHours;
  const projectedAtReset = u + burnPerHour * hoursLeft;
  const etaToCapHours = c > u && burnPerHour > 0 ? (c - u) / burnPerHour : null;
  let status = 'ok';
  if (c > 0 && u >= c) status = 'exceeded';
  else if (c > 0 && (pct >= 90 || projectedAtReset >= c * 1.15)) status = 'critical';
  else if (c > 0 && (pct >= 75 || projectedAtReset >= c)) status = 'watch';
  return {
    used: Math.round(u * 100) / 100,
    cap: c,
    pct,
    burnPerHour: Math.round(burnPerHour * 100) / 100,
    projectedAtReset: Math.round(projectedAtReset * 100) / 100,
    etaToCapHours: etaToCapHours == null ? null : Math.round(etaToCapHours * 10) / 10,
    resetsAt: resetsAt || null,
    status,
  };
}

// tokens: usage collector output { bySource5h, bySourceWeek } where each
// bucket has cost and the 5h bucket may carry resetsAt.
export function quotaForecast(tokens, limits, now = Date.now()) {
  const cfg = limits && typeof limits === 'object' ? limits : DEFAULT_LIMITS;
  const b5 = (tokens && tokens.bySource5h) || {};
  const bw = (tokens && tokens.bySourceWeek) || {};
  const sources = [...new Set([...Object.keys(DEFAULT_LIMITS), ...Object.keys(b5), ...Object.keys(bw)])];
  const out = {};
  let worst = 'ok';
  const rank = { ok: 0, watch: 1, critical: 2, exceeded: 3 };
  for (const src of sources) {
    const lim = cfg[src] || DEFAULT_LIMITS[src] || {};
    const h5 = forecastWindow({
      used: b5[src] && b5[src].cost, cap: lim.h5, windowHours: 5,
      resetsAt: b5[src] && b5[src].resetsAt, now,
    });
    const d7 = forecastWindow({
      used: bw[src] && bw[src].cost, cap: lim.d7, windowHours: 24 * 7,
      resetsAt: null, now,
    });
    // 7d is a rolling window with no single reset; projection is 24h pace and
    // status reflects current fill or hitting cap within 24–48h.
    d7.projectedAtReset = Math.round((d7.used + d7.burnPerHour * 24) * 100) / 100;
    if (d7.cap > 0) {
      if (d7.used >= d7.cap) d7.status = 'exceeded';
      else if (d7.pct >= 90 || (d7.etaToCapHours != null && d7.etaToCapHours <= 24)) d7.status = 'critical';
      else if (d7.pct >= 75 || (d7.etaToCapHours != null && d7.etaToCapHours <= 48)) d7.status = 'watch';
      else d7.status = 'ok';
    }
    const status = rank[h5.status] >= rank[d7.status] ? h5.status : d7.status;
    if (rank[status] > rank[worst]) worst = status;
    out[src] = { h5, d7, status };
  }
  return { sources: out, worst, generatedAt: now };
}

// ------------------------------------------------------------- auto signals
export function extractSignals(snapshot = {}, now = Date.now()) {
  const agents = snapshot.agents || {};
  const counts = agents.counts || {};
  const sessions = Array.isArray(agents.sessions) ? agents.sessions : [];
  const approvalWaiting = num(counts.attention) > 0
    || sessions.some((s) => s && (s.status === 'attention' || s.pending || s.permission));
  const gh = snapshot.integrations && snapshot.integrations.github && snapshot.integrations.github.data;
  const prFailed = !!(gh && Array.isArray(gh.failing) && gh.failing.length);
  const forecast = snapshot.evolution && snapshot.evolution.forecast;
  const quotaCritical = !!(forecast && (forecast.worst === 'critical' || forecast.worst === 'exceeded'));
  const focus = snapshot.focus && snapshot.focus.focus;
  // The shield's end time lives at focus.shield.endsAt; focus.endsAt never
  // existed, so the "ends soon" half of the rule could never fire.
  const shieldEndsAt = num(focus && focus.shield && focus.shield.endsAt);
  const meetingSoon = !!(focus && (focus.state === 'deep' || focus.shield
    || (shieldEndsAt && shieldEndsAt > now && shieldEndsAt - now < 10 * 60000)));
  const tickers = Array.isArray(snapshot.tickers) ? snapshot.tickers : [];
  const revenueMove = tickers.some((t) => t && t.changedAt && now - t.changedAt < 10 * 60000
    && Array.isArray(t.history) && t.history.length > 1);
  const working = num(counts.working) > 0 || sessions.some((s) => s && s.status === 'working');
  return { approvalWaiting, prFailed, quotaCritical, meetingSoon, revenueMove, working, idle: !working && !approvalWaiting };
}

const RULE_MATCH = {
  'approval-waiting': (s) => s.approvalWaiting,
  'pr-failed': (s) => s.prFailed,
  'quota-critical': (s) => s.quotaCritical,
  'meeting-soon': (s) => s.meetingSoon,
  'revenue-move': (s) => s.revenueMove,
  'idle-numbers': (s) => s.idle,
};

export function inQuietHours(now, quiet) {
  if (!quiet) return false;
  const h = new Date(now).getHours();
  if (quiet.from === quiet.to) return false;
  return quiet.from < quiet.to ? (h >= quiet.from && h < quiet.to) : (h >= quiet.from || h < quiet.to);
}

// Returns the page a screen should show now, or null to stay. Approval and
// failing PR always break quiet hours; the rest respect them.
export function evaluateAutoRules(signals, evolutionCfg, now = Date.now()) {
  const cfg = normalizeEvolutionConfig(evolutionCfg);
  if (!cfg.enabled) return null;
  const quiet = inQuietHours(now, cfg.quietHours);
  const active = cfg.autoRules
    .map((id) => RULE_BY_ID.get(id))
    .filter((r) => r && RULE_MATCH[r.id](signals || {}))
    .filter((r) => !quiet || r.id === 'approval-waiting' || r.id === 'pr-failed')
    .sort((a, b) => b.priority - a.priority);
  if (!active.length) return null;
  const r = active[0];
  return { rule: r.id, page: r.page, priority: r.priority, label: r.label, quiet };
}

// ------------------------------------------------------------- action scopes
// The phone sends only an action id. Commands, keys and credentials stay on
// the host. Each action also carries a minimum scope: view screens can never
// run anything, act screens run desk actions, admin-only actions stay admin.
// The macro pad repeats a few host actions under its own ids. A scope set on
// the canonical action applies to its pad twin too, so an act screen cannot
// lock the Mac through the pad while the same action is admin-only above it.
const ACTION_ALIASES = { 'm-lock': 'lock-screen', 'm-sleep': 'display-sleep' };

export function actionScopeFor(def, evolutionCfg) {
  const cfg = normalizeEvolutionConfig(evolutionCfg);
  if (!def) return 'admin';
  if (def.id && cfg.actionScopes[def.id]) return cfg.actionScopes[def.id];
  const twin = def.id ? ACTION_ALIASES[str(def.id, 80)] : null;
  if (twin && cfg.actionScopes[twin]) return cfg.actionScopes[twin];
  if (def.scope in SCOPE_RANK) return def.scope;
  if (def.minScope in SCOPE_RANK) return def.minScope;
  switch (str(def.type, 30)) {
    case 'url': return 'act'; // opens on the host, not on the phone
    case 'focus':
    case 'focus-cancel':
    case 'call-mode':
    case 'caffeine':
    case 'open':
    case 'keys':
    case 'shortcut':
    case 'http':
    case 'exec':
      return 'act';
    default:
      return 'admin';
  }
}

export function authorizeAction(def, authScope, evolutionCfg) {
  const required = actionScopeFor(def, evolutionCfg);
  const actual = SCOPE_RANK[authScope];
  const ok = actual != null && actual >= SCOPE_RANK[required];
  return { ok, required, actual: authScope || null };
}

// --------------------------------------------------------- editor validation
// Hard caps on what a pad can hold. Overflow is reported as an error: the
// editor used to cut the extra pages, buttons and tickers off the save and
// report success, which deleted them on the next round trip.
export const EDITOR_LIMITS = { pages: 12, buttonsPerPage: 24, tickers: 20 };

export function validateMacroPages(pages) {
  const errors = [];
  const seen = new Set();
  const out = [];
  const list = Array.isArray(pages) ? pages.slice(0, EDITOR_LIMITS.pages) : [];
  if (!Array.isArray(pages)) errors.push('macro pages must be a list');
  if (Array.isArray(pages) && pages.length > EDITOR_LIMITS.pages) {
    errors.push(`${pages.length} macro pages saved, the limit is ${EDITOR_LIMITS.pages}: nothing was cut off, remove ${pages.length - EDITOR_LIMITS.pages} and save again`);
  }
  list.forEach((p, pi) => {
    const name = str(p && p.name, 40) || `Page ${pi + 1}`;
    const buttons = [];
    const rawButtons = p && Array.isArray(p.buttons) ? p.buttons.slice(0, EDITOR_LIMITS.buttonsPerPage) : [];
    if (p && Array.isArray(p.buttons) && p.buttons.length > EDITOR_LIMITS.buttonsPerPage) {
      errors.push(`${name}: ${p.buttons.length} buttons saved, the limit is ${EDITOR_LIMITS.buttonsPerPage}: nothing was cut off, remove ${p.buttons.length - EDITOR_LIMITS.buttonsPerPage} and save again`);
    }
    rawButtons.forEach((b, bi) => {
      if (!b || typeof b !== 'object') { errors.push(`${name} button ${bi + 1}: not an object`); return; }
      const type = str(b.type, 30);
      if (!ACTION_TYPES.has(type)) { errors.push(`${name} button ${bi + 1}: unsupported type ${type || '(empty)'}`); return; }
      let id = slugId(b.id || `${name}-${b.label || bi + 1}`, `m${pi}-${bi}`);
      if (seen.has(id)) id = `${id}-${pi}-${bi}`;
      seen.add(id);
      const btn = { ...clone(b), id, label: str(b.label, 48) || id, type };
      if (btn.icon != null) btn.icon = str(btn.icon, 8);
      if (btn.color != null) btn.color = COLORS.has(btn.color) ? btn.color : 'gray';
      if (btn.scope != null && !(btn.scope in SCOPE_RANK)) delete btn.scope;
      if (type === 'url' && !/^https?:\/\//i.test(str(btn.value, 500))) {
        errors.push(`${name} / ${btn.label}: url actions need an http(s) value`); return;
      }
      if (type === 'http' && !/^https?:\/\//i.test(str(btn.url, 500))) {
        errors.push(`${name} / ${btn.label}: http actions need an http(s) url`); return;
      }
      if (type === 'exec' && !str(btn.cmd, 200)) {
        errors.push(`${name} / ${btn.label}: exec actions need a cmd`); return;
      }
      buttons.push(btn);
    });
    out.push({ name, buttons });
  });
  return { ok: errors.length === 0, errors, pages: out };
}

export function validateTickers(tickers) {
  const errors = [];
  const seen = new Set();
  const out = [];
  const list = Array.isArray(tickers) ? tickers.slice(0, EDITOR_LIMITS.tickers) : [];
  if (!Array.isArray(tickers)) errors.push('tickers must be a list');
  if (Array.isArray(tickers) && tickers.length > EDITOR_LIMITS.tickers) {
    errors.push(`${tickers.length} tickers saved, the limit is ${EDITOR_LIMITS.tickers}: nothing was cut off, remove ${tickers.length - EDITOR_LIMITS.tickers} and save again`);
  }
  list.forEach((t, i) => {
    if (!t || typeof t !== 'object') { errors.push(`ticker ${i + 1}: not an object`); return; }
    const type = str(t.type, 30);
    if (!TICKER_TYPES.has(type)) { errors.push(`ticker ${i + 1}: unsupported type ${type || '(empty)'}`); return; }
    let id = slugId(t.id || t.label || `ticker-${i + 1}`, `t${i}`);
    if (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    const tk = { ...clone(t), id, label: str(t.label, 48) || id, type };
    if (type === 'json' && !/^https?:\/\//i.test(str(tk.url, 500))) {
      errors.push(`${tk.label}: json tickers need an http(s) url`); return;
    }
    out.push(tk);
  });
  return { ok: errors.length === 0, errors, tickers: out };
}

// Live preview model for the editor: exactly what the macro pad will render,
// with the scope each button needs, so preview and reality cannot drift.
export function editorPreviewModel(macroPages, tickers, evolutionCfg) {
  const macro = validateMacroPages(macroPages || []);
  const ticks = validateTickers(tickers || []);
  return {
    macroPages: macro.pages.map((p) => ({
      name: p.name,
      buttons: p.buttons.map((b) => ({
        id: b.id, label: b.label, icon: b.icon || '', color: b.color || 'gray',
        type: b.type, scope: actionScopeFor(b, evolutionCfg),
      })),
    })),
    tickers: ticks.tickers.map((t) => ({ id: t.id, label: t.label, type: t.type })),
    errors: [...macro.errors, ...ticks.errors],
  };
}

// ------------------------------------------------------------ template apply
// Merge mode (default) never deletes the user's pages or tickers: template
// macro pages merge by name and button id, ticker suggestions are reported
// but only added when the user opts in, because they need real endpoints.
export function applyTemplate(templateId, current = {}, { mode = 'merge', addTickers = false } = {}) {
  const tpl = templateById(templateId);
  if (!tpl) return { ok: false, error: `unknown template: ${templateId}` };
  const curPages = validateMacroPages(current.macroPages || []).pages;
  const curTickers = validateTickers(current.tickers || []).tickers;
  let macroPages;
  if (mode === 'replace') {
    macroPages = validateMacroPages(clone(tpl.macroPages)).pages;
  } else {
    macroPages = clone(curPages);
    for (const tp of tpl.macroPages) {
      let page = macroPages.find((p) => p.name.toLowerCase() === tp.name.toLowerCase());
      if (!page) { page = { name: tp.name, buttons: [] }; macroPages.push(page); }
      const ids = new Set(page.buttons.map((b) => b.id));
      for (const b of tp.buttons) if (!ids.has(b.id)) page.buttons.push(clone(b));
    }
  }
  let tickers = clone(curTickers);
  const suggested = tpl.tickerSuggestions.filter((t) => !tickers.some((x) => x.id === t.id));
  if (addTickers) tickers = validateTickers([...tickers, ...clone(suggested)]).tickers;
  const evolution = normalizeEvolutionConfig({
    ...(current.evolution || {}),
    template: tpl.id,
    autoRules: tpl.autoRules,
  });
  return {
    ok: true,
    template: { id: tpl.id, name: tpl.name, role: tpl.role, mode: tpl.mode, scope: tpl.scope, pages: tpl.pages.slice() },
    macroPages,
    tickers,
    tickerSuggestions: suggested,
    evolution,
  };
}

// ------------------------------------------------------------ module manifest
// Community modules must declare what leaves the Mac before they load.
export function checkModuleManifest(manifest) {
  const m = manifest && typeof manifest === 'object' ? manifest : {};
  const errors = [];
  const warnings = [];
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(str(m.id, 50))) errors.push('manifest id must be lowercase slug');
  // Neither a missing name nor a missing privacy declaration refuses a
  // module. The loader has always fallen back to the id for the name, and for
  // this release an absent sendsOutsideMac warns and still loads, so modules
  // written before the field existed keep working; both are named in the log.
  if (!str(m.name, 80)) warnings.push('manifest name missing: the module id is used as its name');
  if (!str(m.description, 240)) warnings.push('manifest description missing: users cannot judge this module');
  if (!Array.isArray(m.sendsOutsideMac)) {
    warnings.push('manifest sendsOutsideMac not declared: list every host or data type this module sends out, or [] for none');
  }
  if (m.env != null && !Array.isArray(m.env)) errors.push('manifest env must be a list of key names');
  if (Array.isArray(m.env) && m.env.some((k) => !/^[A-Z][A-Z0-9_]*$/.test(String(k)))) {
    errors.push('manifest env entries must be ENV_KEY names, never values');
  }
  return { ok: errors.length === 0, errors, warnings };
}

// ------------------------------------------------------------------- demo
export function demoEvolution(now = Date.now()) {
  const tokens = {
    bySource5h: {
      claude: { cost: 14.2, total: 4200000, resetsAt: now + 95 * 60000 },
      codex: { cost: 6.1, total: 1800000, resetsAt: now + 170 * 60000 },
      antigravity: { cost: 3.4, total: 900000, resetsAt: now + 240 * 60000 },
    },
    bySourceWeek: {
      claude: { cost: 96, total: 28000000 },
      codex: { cost: 41, total: 12000000 },
      antigravity: { cost: 22, total: 6000000 },
    },
  };
  return {
    demo: true,
    note: 'Demo data only. Nothing here reads your logs, accounts or keys.',
    templates: ROLE_TEMPLATES.map(({ id, name, role, mode, scope, desc, pages }) => ({ id, name, role, mode, scope, desc, pages })),
    forecast: quotaForecast(tokens, DEFAULT_LIMITS, now),
    autoRules: AUTO_RULES,
    preview: editorPreviewModel(ROLE_TEMPLATES[0].macroPages, ROLE_TEMPLATES[1].tickerSuggestions, {}),
  };
}

export function evolutionSnapshot({ config = {}, tokens = null, limits = null, auth = null, snapshot = {}, now = Date.now() } = {}) {
  const cfg = normalizeEvolutionConfig(config.evolution || {});
  const forecast = quotaForecast(tokens, limits || config.usageLimits, now);
  const signals = extractSignals({ ...snapshot, evolution: { forecast } }, now);
  return {
    enabled: cfg.enabled,
    demo: cfg.demo || !!config.demo,
    template: cfg.template,
    templates: ROLE_TEMPLATES.map(({ id, name, role, mode, scope, desc, pages }) => ({ id, name, role, mode, scope, desc, pages })),
    forecast,
    signals,
    autoRule: evaluateAutoRules(signals, cfg, now),
    autoRules: AUTO_RULES.filter((r) => cfg.autoRules.includes(r.id)),
    quietHours: cfg.quietHours,
    screenProfile: screenProfileFor(auth, cfg),
  };
}
