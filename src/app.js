import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { UsageCollector } from './usage.js';
import { PosthogService } from './posthog.js';
import { collectSystem } from './system.js';
import { createActions, normalizeMacro } from './actions.js';
import { EventHub } from './events.js';
import { AgentHub } from './agents.js';
import { JsonStore, DEFAULT_SETTINGS, validateSettings } from './store.js';
import { TickerService } from './tickers.js';
import { McpStdioClient, IkunaSource } from './ikuna.js';
import { IntegrationService } from './integrations.js';

const execFileP = promisify(execFile);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// Name, version, license and source link, shown in Options on every screen
// (the AGPL asks that people using the software over a network can get its source).
// Set "sourceUrl" in config.json if you run a modified copy from your own repo.
export function aboutInfo(root, sourceUrl) {
  let pkg = {};
  try { pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { /* defaults */ }
  const repo = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository && pkg.repository.url) || '';
  const source = sourceUrl || repo.replace(/^git\+/, '').replace(/\.git$/, '') || null;
  return { name: 'Spareglass', version: pkg.version || null, license: pkg.license || 'AGPL-3.0-only', source };
}

export function readCookie(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function lanUrls(port, token) {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      // 169.254.x.x is a self-assigned address on a cable link (iPhone USB,
      // Thunderbolt bridge) that other devices on the Wi-Fi can't reach.
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) urls.push(`http://${a.address}:${port}/?t=${token}`);
    }
  }
  const host = os.hostname().replace(/\.local$/, '');
  urls.push(`http://${host}.local:${port}/?t=${token}`);
  return urls;
}

function readJson(req, limit = 1 << 20) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(Object.assign(new Error('invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// Tailscale's own address and MagicDNS name, if the Tailscale app is installed.
// Reads `tailscale serve status --json` and returns the https:// origins that
// proxy to this port.
export function serveHttpsUrls(status, port) {
  const out = [];
  for (const [hostPort, site] of Object.entries((status && status.Web) || {})) {
    const handlers = Object.values((site && site.Handlers) || {});
    if (!handlers.some((h) => h && typeof h.Proxy === 'string' && new RegExp(`:${port}(/|$)`).test(h.Proxy))) continue;
    const [host, p] = hostPort.split(':');
    out.push(`https://${host}${p && p !== '443' ? ':' + p : ''}`);
  }
  return out;
}

export async function tailscaleUrls(port, token, run = execFileP) {
  const cli = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'tailscale'];
  for (const bin of cli) {
    try {
      const { stdout } = await run(bin, ['status', '--json'], { timeout: 4000 });
      const self = JSON.parse(stdout).Self || {};
      const out = [];
      const ip = (self.TailscaleIPs || []).find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
      if (ip) out.push(`http://${ip}:${port}/?t=${token}`);
      if (self.DNSName) out.push(`http://${self.DNSName.replace(/\.$/, '')}:${port}/?t=${token}`);
      // HTTPS through Tailscale Serve (see "Enable HTTPS.command"): this is the
      // link that installs as a real app and can keep the screen awake.
      try {
        const { stdout: sv } = await run(bin, ['serve', 'status', '--json'], { timeout: 4000 });
        for (const u of serveHttpsUrls(JSON.parse(sv || '{}'), port)) out.unshift(`${u}/?t=${token}`);
      } catch { /* serve not set up */ }
      return out;
    } catch { /* try next */ }
  }
  return [];
}

export function createApp(config, deps = {}) {
  const dataDir = path.join(config.root, 'data');
  const publicDir = deps.publicDir || path.join(config.root, 'public');
  const log = deps.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const run = deps.run || execFileP;
  const about = aboutInfo(config.root, config.sourceUrl);

  const events = deps.events || new EventHub();
  const settingsStore = deps.settingsStore || new JsonStore(path.join(dataDir, 'settings.json'), DEFAULT_SETTINGS);
  const settings = () => settingsStore.get();

  // ---- Ikuna focus ----
  const ikunaCfg = config.ikuna || {};
  const ikuna = deps.ikuna !== undefined ? deps.ikuna : (ikunaCfg.enabled === false ? null : new IkunaSource({
    client: new McpStdioClient({ command: ikunaCfg.command || 'npx', args: ikunaCfg.args || ['-y', 'ikuna-mcp'] }),
    goalMinutes: ikunaCfg.goalMinutes, driftSwitches: ikunaCfg.driftSwitches,
  }));
  const focusState = { focus: null, error: null };
  async function refreshFocus() {
    if (!ikuna) return;
    const before = focusState.focus && focusState.focus.state;
    const r = await ikuna.collect();
    focusState.focus = r.focus;
    focusState.error = r.error;
    const after = r.focus && r.focus.state;
    if (before && after && before !== after && (after === 'deep' || before === 'deep')) {
      events.alert({ kind: 'focus', level: 'info', quiet: true, title: after === 'deep' ? 'Deep focus' : 'Focus ended', body: '' });
    }
    events.send('focus', focusState);
  }

  // ---- Agents ----
  const agents = deps.agents || new AgentHub({ settings, events, isFocusing: () => !!(ikuna && ikuna.isFocusing()) });

  // ---- Actions + macro pad ----
  const macroPages = normalizeMacro(config.macro);
  const actionDefs = (config.actions || []).concat(
    ...macroPages.map((p) => p.buttons.map((b) => ({ ...b, macroOnly: true }))));
  const actions = deps.actions || createActions(actionDefs, {
    run,
    custom: {
      focus: async (def) => { if (!ikuna) throw new Error('Ikuna disabled'); await ikuna.arm(def.minutes); await refreshFocus(); },
      'focus-cancel': async () => { if (!ikuna) throw new Error('Ikuna disabled'); await ikuna.cancel(); await refreshFocus(); },
    },
  });
  const macro = macroPages.map((p) => ({
    name: p.name,
    buttons: p.buttons.map((b) => ({ id: b.id, label: b.label || b.id, icon: b.icon || '', color: b.color || '' })),
  }));

  // ---- PostHog ----
  const posthog = deps.posthogService || new PosthogService({ cfg: config.posthog || {}, settings, days: config.lookbackDays });

  // ---- Tickers ----
  const tickers = deps.tickers || new TickerService({
    defs: config.tickers || [],
    store: new JsonStore(path.join(dataDir, 'tickers.json'), {}),
    events,
    env: config.env || process.env,
    posthog: config.posthog,
    resolveProject: (ref) => posthog.resolveProject(ref),
  });

  // ---- Ops integrations ----
  const integrations = deps.integrations || new IntegrationService({
    cfg: config.integrations || {},
    env: config.env || process.env,
    events,
    posthogCfg: config.posthog,
    resolveProject: (ref) => posthog.resolveProject(ref),
    run,
  });

  // ---- Heavy sources ----
  const usage = deps.usage || new UsageCollector({
    claudeDirs: config.claude && config.claude.enabled ? config.claude.dirs : [],
    codexDir: config.codex && config.codex.enabled ? config.codex.dir : null,
    antigravityDirs: config.antigravity && config.antigravity.enabled !== false ? config.antigravity.dirs || [] : [],
    activity: config.activity || {},
    lookbackDays: config.lookbackDays,
    pricing: config.pricing,
  });
  const getPosthog = deps.posthog || (() => posthog.collect());
  const getTokens = deps.tokens || (() => usage.collect());
  const getSystem = deps.system || (() => collectSystem());

  const state = { posthog: null, tokens: null, errors: {}, generatedAt: null };
  let inflight = null;
  const timers = [];

  function refresh() {
    if (inflight) return inflight;
    inflight = (async () => {
      const [ph, tk] = await Promise.allSettled([getPosthog(), getTokens()]);
      const errors = {};
      if (ph.status === 'fulfilled') state.posthog = ph.value; else errors.posthog = ph.reason && ph.reason.message;
      if (tk.status === 'fulfilled') state.tokens = tk.value; else errors.tokens = tk.reason && tk.reason.message;
      state.errors = errors;
      state.generatedAt = Date.now();
      if (Object.keys(errors).length) log('refresh errors', errors);
      events.send('refreshed', { generatedAt: state.generatedAt });
    })().finally(() => { inflight = null; });
    return inflight;
  }

  async function snapshot() {
    let system = null;
    try { system = await getSystem(); } catch (e) { system = { error: e.message }; }
    return {
      about,
      serverTime: Date.now(),
      generatedAt: state.generatedAt,
      refreshSeconds: config.refreshSeconds,
      posthog: state.posthog,
      tokens: state.tokens,
      errors: state.errors,
      system,
      actions: actions.list(),
      macro,
      agents: { sessions: agents.list(), counts: agents.counts() },
      focus: ikuna ? focusState : null,
      tickers: tickers.results,
      integrations: integrations.state,
      alerts: events.alerts.slice(0, 10),
      settings: settings(),
    };
  }

  function send(res, status, body, type = 'application/json; charset=utf-8') {
    const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(data);
  }

  // The page itself. When it is opened with a valid ?t= (or the device already
  // has the token cookie), the manifest link carries the token, so an installed
  // app (Android "Install app", iPhone "Add to Home Screen") starts signed in,
  // even though installed apps get their own empty storage on some platforms.
  async function serveIndex(req, res, params) {
    let html;
    try { html = await fs.readFile(path.join(publicDir, 'index.html'), 'utf8'); } catch { return send(res, 404, { error: 'not found' }); }
    const fromQuery = params.get('t');
    const fromCookie = readCookie(req.headers.cookie, 'sg_t');
    const token = fromQuery && safeEqual(fromQuery, config.token) ? fromQuery
      : fromCookie && safeEqual(fromCookie, config.token) ? fromCookie : null;
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
    if (token) {
      const q = new URLSearchParams({ t: token });
      for (const k of ['mode', 'pages']) if (params.get(k) && /^[\w,-]{1,80}$/.test(params.get(k))) q.set(k, params.get(k));
      html = html.replace('href="manifest.webmanifest"', `href="manifest.webmanifest?${q.toString().replace(/&/g, '&amp;')}"`);
      const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
      headers['Set-Cookie'] = `sg_t=${encodeURIComponent(token)}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
    }
    res.writeHead(200, headers);
    res.end(html);
  }

  async function serveStatic(res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(publicDir, rel);
    if (file !== publicDir && !file.startsWith(publicDir + path.sep)) return send(res, 403, { error: 'forbidden' });
    try {
      const buf = await fs.readFile(file);
      return send(res, 200, buf, TYPES[path.extname(file)] || 'application/octet-stream');
    } catch {
      return send(res, 404, { error: 'not found' });
    }
  }

  // A home-screen app (iOS especially) starts from the manifest's start_url with
  // its own empty storage, so the token rides along when the page asked for it.
  async function serveManifest(res, params) {
    let manifest = {};
    try { manifest = JSON.parse(await fs.readFile(path.join(publicDir, 'manifest.webmanifest'), 'utf8')); } catch { /* defaults */ }
    const t = params.get('t');
    const q = new URLSearchParams();
    if (t && safeEqual(t, config.token)) q.set('t', t);
    for (const k of ['mode', 'pages']) if (params.get(k) && /^[\w,-]{1,80}$/.test(params.get(k))) q.set(k, params.get(k));
    const qs = q.toString();
    manifest.start_url = qs ? `./?${qs}` : './';
    manifest.id = './';
    return send(res, 200, JSON.stringify(manifest), 'application/manifest+json');
  }

  async function openFor(session, target) {
    const cfg = settings();
    if (target === 'editor') {
      if (!session.cwd || !path.isAbsolute(session.cwd)) throw Object.assign(new Error('no folder for this session'), { status: 400 });
      await run('open', ['-a', cfg.editorApp, session.cwd], { timeout: 10000 });
    } else {
      const app = session.source === 'codex' && target !== 'terminal' ? 'Codex' : cfg.agentApp;
      await run('open', ['-a', app], { timeout: 10000 });
    }
  }

  const routes = [
    ['POST', /^\/api\/client-error$/, async (req) => {
      const b = await readJson(req).catch(() => ({}));
      log('screen error:', String(b.message || '').slice(0, 300), '|', String(b.ua || '').slice(0, 160), '\n', String(b.stack || '').slice(0, 1500));
      return { ok: true };
    }],
    ['GET', /^\/api\/data$/, async () => { if (!state.generatedAt) await refresh(); return snapshot(); }],
    ['GET', /^\/api\/stream$/, (req, res) => { events.attach(req, res); return undefined; }],
    ['POST', /^\/api\/refresh$/, async () => {
      await Promise.all([refresh(), tickers.refresh(), refreshFocus(), integrations.refresh({ force: true })]);
      return { ok: true, generatedAt: state.generatedAt };
    }],
    ['POST', /^\/api\/action\/([\w.-]+)$/, async (req, res, m) => { const r = await actions.run(m[1]); log('action', m[1]); return r; }],
    ['GET', /^\/api\/settings$/, async () => settings()],
    ['POST', /^\/api\/settings$/, async (req) => {
      const patch = validateSettings(await readJson(req));
      const next = settingsStore.set({ ...settings(), ...patch });
      events.send('settings', next);
      if ('posthogProjects' in patch || 'posthogDashboards' in patch) refresh().catch(() => {});
      return next;
    }],
    ['GET', /^\/api\/posthog\/catalog$/, async () => {
      if (!posthog.configured()) return { configured: false, projects: [] };
      const projects = await posthog.projects(true);
      return { configured: true, projects, error: posthog.discoveryError };
    }],
    ['GET', /^\/api\/posthog\/dashboards$/, async (req) => {
      const project = new URL(req.url, 'http://x').searchParams.get('project');
      if (!/^\d+$/.test(String(project))) throw Object.assign(new Error('project id required'), { status: 400 });
      return { project, dashboards: await posthog.dashboards(project) };
    }],
    ['POST', /^\/api\/hooks\/claude$/, async (req) => {
      const evt = await readJson(req);
      if (evt.hook_event_name === 'PermissionRequest') {
        const decision = await agents.permission(evt);
        return { decision };
      }
      agents.handleClaude(evt);
      return { ok: true };
    }],
    ['POST', /^\/api\/hooks\/codex$/, async (req) => { agents.handleCodex(await readJson(req)); return { ok: true }; }],
    ['POST', /^\/api\/agents\/([^/]+)\/decide$/, async (req, res, m) => {
      const b = await readJson(req);
      return agents.decide(decodeURIComponent(m[1]), b.requestId, b.behavior);
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/dismiss$/, async (req, res, m) => ({ ok: agents.dismiss(decodeURIComponent(m[1])) })],
    ['POST', /^\/api\/agents\/([^/]+)\/open$/, async (req, res, m) => {
      const s = agents.get(decodeURIComponent(m[1]));
      if (!s) throw Object.assign(new Error('unknown session'), { status: 404 });
      await openFor(s, (await readJson(req)).target);
      return { ok: true };
    }],
    ['POST', /^\/api\/focus\/start$/, async (req) => {
      if (!ikuna) throw Object.assign(new Error('Ikuna disabled'), { status: 400 });
      await ikuna.arm((await readJson(req)).minutes);
      await refreshFocus();
      return focusState;
    }],
    ['POST', /^\/api\/focus\/stop$/, async () => {
      if (!ikuna) throw Object.assign(new Error('Ikuna disabled'), { status: 400 });
      await ikuna.cancel();
      await refreshFocus();
      return focusState;
    }],
  ];

  async function handle(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'X-Spareglass-Token, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
      if (p === '/manifest.webmanifest') return serveManifest(res, url.searchParams);
      if (p === '/' || p === '/index.html') return serveIndex(req, res, url.searchParams);
      return serveStatic(res, p);
    }
    if (p === '/api/health') return send(res, 200, { ok: true, time: Date.now() });

    const token = req.headers['x-spareglass-token'] || url.searchParams.get('t');
    if (!safeEqual(token, config.token)) return send(res, 401, { error: 'bad token' });

    for (const [method, re, fn] of routes) {
      const m = p.match(re);
      if (!m || method !== req.method) continue;
      try {
        const out = await fn(req, res, m);
        if (out !== undefined) send(res, 200, out);
      } catch (e) {
        send(res, e.status || 500, { error: e.message });
      }
      return undefined;
    }
    return send(res, 404, { error: 'not found' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log('request error', e);
      if (!res.headersSent) send(res, 500, { error: 'internal' });
      else res.end();
    });
  });
  server.requestTimeout = 0; // SSE and held permission requests stay open

  function every(ms, fn) {
    const t = setInterval(() => { Promise.resolve().then(fn).catch(() => {}); }, ms);
    timers.push(t);
  }

  return {
    server,
    state,
    events,
    agents,
    tickers,
    integrations,
    refresh,
    refreshFocus,
    async listen(port = config.port, host = config.host) {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, resolve);
      });
      const actual = server.address().port;
      refresh().catch(() => {});
      tickers.refresh().catch(() => {});
      refreshFocus().catch(() => {});
      integrations.refresh().catch(() => {});
      every(60000, () => integrations.refresh());
      every(config.refreshSeconds * 1000, refresh);
      every((config.tickerSeconds || 120) * 1000, () => tickers.refresh());
      if (ikuna) every(((ikunaCfg.pollSeconds) || 60) * 1000, refreshFocus);
      every(60000, () => agents.broadcast()); // prunes finished sessions on screens
      const ts = await tailscaleUrls(actual, config.token, run).catch(() => []);
      return { port: actual, urls: lanUrls(actual, config.token), tailscale: ts };
    },
    async close() {
      for (const t of timers) clearInterval(t);
      if (inflight) await inflight.catch(() => {});
      events.close();
      if (ikuna && ikuna.client && ikuna.client.close) ikuna.client.close();
      server.closeAllConnections && server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
