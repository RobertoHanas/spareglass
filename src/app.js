import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { UsageCollector } from './usage.js';
import { PosthogService } from './posthog.js';
import { collectSystem, listInstalledApps } from './system.js';
import { qrSvg } from './qr.js';
import { readEnvStatus, writeEnvPatch, testIntegrationConnection, SETUP_PRESETS } from './setup.js';
import { checkUpdate, applyUpdate } from './updater.js';
import { ModuleManager } from './modules.js';
import { RoutineEngine } from './routines.js';
import { MeshService } from './mesh.js';
import { inspectHooks, installHooks } from '../scripts/install-hooks.mjs';
import { createActions, normalizeMacro, actionNote } from './actions.js';
import { createPlatform, platformFamily } from './platform.js';
import { EventHub } from './events.js';
import { AgentHub } from './agents.js';
import { HarnessRegistry } from './harnesses.js';
import { PairingManager, isAllowedOrigin, isLoopback, scopeAllows } from './pairing.js';
import { JsonStore, DEFAULT_SETTINGS, validateSettings } from './store.js';
import { TickerService } from './tickers.js';
import { McpStdioClient, IkunaSource } from './ikuna.js';
import { IntegrationService } from './integrations.js';
import {
  ROLE_TEMPLATES, templateById, applyTemplate, validateMacroPages, validateTickers,
  editorPreviewModel, authorizeAction, actionScopeFor, normalizeEvolutionConfig,
  normalizeScreenProfile, demoEvolution, evolutionSnapshot,
} from './evolution.js';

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

function classifyInterface(iface, address) {
  const n = String(iface || '').toLowerCase();
  const isCgnat = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address);
  if (isCgnat || /tailscale|^utun|^wg|^tun|^tap/.test(n)) return { label: isCgnat ? `Tailscale (${iface})` : `VPN (${iface})`, rank: 3 };
  if (/^(docker|br-|bridge|veth|vmnet|vbox|virbr|anpi|awdl|llw)/.test(n)) return { label: `Virtual (${iface})`, rank: 4 };
  if (/^(en0|wi-fi|wlan|wlp)/.test(n)) return { label: `Wi-Fi (${iface})`, rank: 0 };
  if (/^(en\d|eth|enp|ethernet)/.test(n)) return { label: `LAN (${iface})`, rank: 1 };
  return { label: iface || 'Network', rank: 2 };
}

export function lanUrlEntries(port, token, platform = process.platform, ifaces = os.networkInterfaces()) {
  const entries = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const a of list || []) {
      // 169.254.x.x is a self-assigned address on a cable link (iPhone USB,
      // Thunderbolt bridge) that other devices on the Wi-Fi can't reach.
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) {
        const cls = classifyInterface(name, a.address);
        entries.push({ url: `http://${a.address}:${port}/?t=${token}`, iface: name, label: cls.label, rank: cls.rank });
      }
    }
  }
  entries.sort((a, b) => a.rank - b.rank || a.iface.localeCompare(b.iface));
  // A name link only where one resolves by default: Bonjour on macOS, the
  // machine name on a Windows network. Everywhere else the IP is the link.
  const host = os.hostname().replace(/\.local$/, '');
  const family = platformFamily(platform);
  if (family === 'darwin') entries.push({ url: `http://${host}.local:${port}/?t=${token}`, iface: 'mdns', label: 'Bonjour (.local)', rank: 2 });
  else if (family === 'win32') entries.push({ url: `http://${host}:${port}/?t=${token}`, iface: 'host', label: 'Hostname', rank: 2 });
  return entries;
}

export function lanUrls(port, token, platform = process.platform) {
  return lanUrlEntries(port, token, platform).map((e) => e.url);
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

export async function tailscaleUrls(port, token, run = execFileP, platform = process.platform) {
  const plat = typeof platform === 'string' ? createPlatform({ platform, run }) : platform;
  const cli = plat.tailscaleBins();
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
  // Everything OS-specific goes through this adapter (see src/platform.js).
  const plat = !deps.platform ? createPlatform({ platform: process.platform, run })
    : (typeof deps.platform === 'string' ? createPlatform({ platform: deps.platform, run }) : deps.platform);

  const events = deps.events || new EventHub();
  const settingsStore = deps.settingsStore || new JsonStore(path.join(dataDir, 'settings.json'), DEFAULT_SETTINGS);
  const settings = () => settingsStore.get();
  const pairingStore = deps.pairingStore !== undefined ? deps.pairingStore : new JsonStore(path.join(dataDir, 'screens.json'), { screens: [], audit: [] });
  const pairing = deps.pairing || new PairingManager({ store: pairingStore, masterToken: config.token });
  pairing.onRevoke = (id) => events.disconnect(id);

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

  // ---- Agents & Harnesses ----
  const harnesses = deps.harnesses || new HarnessRegistry({ plat, run });
  const agentStore = deps.agentStore !== undefined ? deps.agentStore : new JsonStore(path.join(dataDir, 'agents.json'), { sessions: {} });
  const agents = deps.agents || new AgentHub({
    settings,
    events,
    store: agentStore,
    projectOverrides: config.projectColors || {},
    isFocusing: () => !!(ikuna && ikuna.isFocusing()),
  });

  agents.latestTokens = () => state.tokens;

  // A queued prompt goes out when its turn ends: one attempt, then it stays
  // queued with the reason until someone cancels it.
  agents.onTurnDone = async (s, q) => {
    const by = q.by || { id: 'master', name: 'Host token', scope: 'admin' };
    const audit = (action, detail) => pairing.recordAudit({ screenId: by.id, screenName: by.name, scope: by.scope, action, sessionId: s.id, detail });
    try {
      if (by.id !== 'master' && !pairing.listScreens().some((x) => x.id === by.id && !x.revokedAt)) {
        throw new Error('the screen that queued it was revoked');
      }
      await harnesses.sendPrompt(s, q.text, settings());
      agents.markPromptSent(s.id, q.text);
      audit('agent.queue.sent', q.text.slice(0, 100));
    } catch (e) {
      log('queued prompt not sent', s.id, e.message);
      agents.markQueueFailed(s.id, e.message);
      audit('agent.queue.failed', e.message);
    }
  };

  const routines = deps.routines || new RoutineEngine({ platform: plat.id, settings, run, ikuna, events, log });

  // ---- Actions + macro pad ----
  let macroPages = normalizeMacro(config.macro);
  const customActions = {
    focus: async (def) => { if (!ikuna) throw new Error('Ikuna disabled'); await ikuna.arm(def.minutes); await refreshFocus(); },
    'focus-cancel': async () => { if (!ikuna) throw new Error('Ikuna disabled'); await ikuna.cancel(); await refreshFocus(); },
    'call-mode': async () => routines.runCallMode(),
    caffeine: async () => {
      if (plat.family !== 'darwin') throw Object.assign(new Error('macOS only'), { status: 501 });
      let running = false;
      try { await run('pgrep', ['-x', 'caffeinate'], { timeout: 1500 }); running = true; } catch { running = false; }
      if (running) {
        await run('pkill', ['-x', 'caffeinate'], { timeout: 2000 }).catch(() => {});
      } else {
        const child = spawn('caffeinate', ['-d', '-i'], { detached: true, stdio: 'ignore' });
        child.unref();
      }
    },
  };
  const buildActions = () => createActions(
    (config.actions || []).concat(...macroPages.map((p) => p.buttons.map((b) => ({ ...b, macroOnly: true })))),
    { run, platform: plat, custom: customActions },
  );
  const buildMacroView = () => macroPages.map((p) => ({
    name: p.name,
    buttons: p.buttons.map((b) => {
      const out = { id: b.id, label: b.label || b.id, icon: b.icon || '', color: b.color || '', scope: actionScopeFor(b, config.evolution || {}) };
      const note = actionNote(b, plat);
      if (note) out.unsupported = note;
      return out;
    }),
  }));
  let actions = deps.actions || buildActions();
  let macro = buildMacroView();
  // Per-action scopes: a screen sends only an id; the host resolves the
  // definition and checks the screen scope against the action minimum.
  const actionDefs = () => new Map(
    (config.actions || []).concat(...macroPages.map((p) => p.buttons))
      .filter((d) => d && d.id).map((d) => [String(d.id), d]));
  const evolutionCfg = () => normalizeEvolutionConfig(config.evolution || {});
  // A QR minted from a role template carries that screen's profile. Saving it
  // when the code is claimed is what makes the profile exist on the host, not
  // only in the pairing URL, so the screen keeps its pages without the query
  // string and shows up in evolution.screens like an assigned one.
  async function adoptScreenProfile(claimed) {
    if (!claimed || !claimed.profile || !claimed.screen || !claimed.screen.id) return;
    try {
      const next = evolutionCfg();
      next.screens[claimed.screen.id] = normalizeScreenProfile(claimed.profile);
      await patchConfigFile((raw) => { raw.evolution = next; });
      config.evolution = next;
    } catch (e) {
      log('pair', `profile not saved for ${claimed.screen.id}: ${e.message}`);
    }
  }

  async function patchConfigFile(mutator) {
    const cfgPath = path.join(config.root, 'config.json');
    let raw = {};
    try { raw = JSON.parse(await fs.readFile(cfgPath, 'utf8')); } catch { /* new file */ }
    mutator(raw);
    const tmp = `${cfgPath}.tmp.${process.pid}`;
    await fs.writeFile(tmp, JSON.stringify(raw, null, 2) + '\n');
    await fs.rename(tmp, cfgPath);
  }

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
    platform: plat.id,
  });

  // ---- Modular plugins (built-in modules/ + user data/modules/) ----
  const modules = deps.modules || new ModuleManager({
    root: config.root,
    cfg: config,
    env: config.env || process.env,
    log,
  });

  // ---- Multi-host Mesh (over LAN / Tailscale) ----
  const mesh = deps.mesh || new MeshService({ peers: config.peers || [], log });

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
  const getSystem = deps.system || (() => collectSystem({ run, plat }));

  const state = { posthog: null, tokens: null, errors: {}, generatedAt: null };
  let inflight = null;
  const timers = [];

  let lastTokensSig = '';
  const budgetWarned = new Set();
  function checkBudgetAlerts(tk) {
    if (!tk) return;
    const limits = config.usageLimits || { claude: { h5: 20, d7: 150 }, codex: { h5: 15, d7: 100 }, antigravity: { h5: 20, d7: 150 } };
    const b5 = tk.bySource5h || {};
    const bw = tk.bySourceWeek || {};
    const day = new Date().toISOString().slice(0, 10);
    for (const [src, lim] of Object.entries(limits)) {
      if (!lim) continue;
      if (lim.h5 && b5[src] && b5[src].cost / lim.h5 >= 0.8) {
        const k = `${src}:5h:${day}:${Math.floor(Date.now() / (5 * 3600000))}`;
        if (!budgetWarned.has(k)) {
          budgetWarned.add(k);
          events.alert({ level: 'warn', kind: 'budget', title: `${src} at ${Math.round(b5[src].cost / lim.h5 * 100)}% of 5h cap`, body: `$${b5[src].cost.toFixed(2)} / $${lim.h5}` });
        }
      }
      if (lim.d7 && bw[src] && bw[src].cost / lim.d7 >= 0.8) {
        const k = `${src}:7d:${day}`;
        if (!budgetWarned.has(k)) {
          budgetWarned.add(k);
          events.alert({ level: 'warn', kind: 'budget', title: `${src} at ${Math.round(bw[src].cost / lim.d7 * 100)}% of 7d cap`, body: `$${bw[src].cost.toFixed(2)} / $${lim.d7}` });
        }
      }
    }
  }
  async function refreshAgentLogs() {
    try {
      const tk = await getTokens();
      const sig = `${tk && tk.lastActivity || 0}:${tk && tk.today && tk.today.total || 0}:${tk && tk.sessions ? tk.sessions.length : 0}`;
      if (sig !== lastTokensSig) {
        lastTokensSig = sig;
        state.tokens = tk;
        if (agents.checkContextAlerts) agents.checkContextAlerts(tk);
        checkBudgetAlerts(tk);
        events.send('agents', agents.payload ? agents.payload(state.tokens) : { sessions: agents.list(), counts: agents.counts() });
      }
    } catch { /* ignore transient log read errors */ }
  }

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

  async function snapshot(auth = null) {
    let system = null;
    try { system = await getSystem(); } catch (e) { system = { error: e.message }; }
    return {
      about,
      serverTime: Date.now(),
      generatedAt: state.generatedAt,
      refreshSeconds: config.refreshSeconds,
      auth: auth ? { id: auth.id, name: auth.name, scope: auth.scope } : { id: 'master', name: 'Host token', scope: 'admin' },
      posthog: state.posthog,
      tokens: state.tokens,
      usageLimits: config.usageLimits || null,
      errors: state.errors,
      system,
      platform: plat.report(),
      harnesses: harnesses.list(),
      actions: actions.list(),
      macro,
      agents: agents.payload ? agents.payload(state.tokens) : { sessions: agents.list(), counts: agents.counts() },
      focus: ikuna ? focusState : null,
      tickers: tickers.results,
      integrations: integrations.state,
      modules: modules.state,
      mesh: mesh.state,
      alerts: events.alerts.slice(0, 10),
      settings: settings(),
      evolution: evolutionSnapshot({
        config, tokens: state.tokens, limits: config.usageLimits, auth,
        snapshot: {
          agents: agents.payload ? agents.payload(state.tokens) : { sessions: agents.list(), counts: agents.counts() },
          integrations: integrations.state, tickers: tickers.results,
          focus: ikuna ? focusState : null,
        },
      }),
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
  const recentPairClaims = new Map();

  async function serveIndex(req, res, params) {
    let html;
    try { html = await fs.readFile(path.join(publicDir, 'index.html'), 'utf8'); } catch { return send(res, 404, { error: 'not found' }); }
    const pairCode = params.get('pair');
    const isPrefetch = /prefetch|prerender/i.test(String(req.headers['sec-purpose'] || req.headers.purpose || ''));
    if (pairCode && /^\d{6}$/.test(pairCode) && req.method === 'GET' && !isPrefetch) {
      const ip = String((req.socket && req.socket.remoteAddress) || '');
      const now = Date.now();
      for (const [k, v] of recentPairClaims) if (v.until <= now) recentPairClaims.delete(k);
      let claimedToken = null;
      const hit = recentPairClaims.get(pairCode);
      if (hit && hit.ip === ip && hit.until > now) {
        claimedToken = hit.token;
      } else {
        try {
          const ua = String(req.headers['user-agent'] || '');
          const devName = /iPad/.test(ua) ? 'iPad' : (/iPhone/.test(ua) ? 'iPhone' : (/Android/.test(ua) ? 'Android' : (/Tizen|SMART-TV|Web0S|BRAVIA/i.test(ua) ? 'Smart TV' : undefined)));
          const claimed = pairing.claimPairingCode(pairCode, { name: devName, remoteAddress: ip });
          claimedToken = claimed.token;
          await adoptScreenProfile(claimed);
          recentPairClaims.set(pairCode, { token: claimedToken, ip, until: now + 15000 });
        } catch { /* fall through to normal index/setup if code expired or invalid */ }
      }
      if (claimedToken) {
        const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
        const q = new URLSearchParams();
        for (const k of ['mode', 'pages']) if (params.get(k) && /^[\w,-]{1,80}$/.test(params.get(k))) q.set(k, params.get(k));
        const dest = q.toString() ? `/?${q.toString()}` : '/';
        res.writeHead(302, {
          Location: dest,
          'Cache-Control': 'no-store',
          'Set-Cookie': `sg_t=${encodeURIComponent(claimedToken)}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`,
        });
        return res.end();
      }
    }
    const fromQuery = params.get('t');
    const fromCookie = readCookie(req.headers.cookie, 'sg_t');
    // Host token or a paired screen's own token; a revoked one gets nothing.
    const token = [fromQuery, fromCookie].find((t) => t && pairing.authenticate(t)) || null;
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
    if (t && pairing.authenticate(t)) q.set('t', t);
    for (const k of ['mode', 'pages']) if (params.get(k) && /^[\w,-]{1,80}$/.test(params.get(k))) q.set(k, params.get(k));
    const qs = q.toString();
    manifest.start_url = qs ? `./?${qs}` : './';
    manifest.id = './';
    return send(res, 200, JSON.stringify(manifest), 'application/manifest+json');
  }

  async function openFor(session, target) {
    return harnesses.focus(session, target, settings());
  }

  const routes = [
    ['POST', /^\/api\/client-error$/, 'view', async (req) => {
      const b = await readJson(req).catch(() => ({}));
      log('screen error:', String(b.message || '').slice(0, 300), '|', String(b.ua || '').slice(0, 160), '\n', String(b.stack || '').slice(0, 1500));
      return { ok: true };
    }],
    ['GET', /^\/api\/data$/, 'view', async (req, res, m, auth) => { if (!state.generatedAt) await refresh(); return snapshot(auth); }],
    ['GET', /^\/api\/stream$/, 'view', (req, res, m, auth) => { events.attach(req, res, auth.id); return undefined; }],
    ['POST', /^\/api\/refresh$/, 'act', async () => {
      await Promise.all([refresh(), tickers.refresh(), refreshFocus(), integrations.refresh({ force: true }), modules.refresh({ force: true }), mesh.refresh()]);
      return { ok: true, generatedAt: state.generatedAt };
    }],
    ['POST', /^\/api\/notify$/, 'act', async (req, res, m, auth) => {
      const b = await readJson(req);
      const title = String(b && b.title || '').trim().slice(0, 120);
      if (!title) throw Object.assign(new Error('title required'), { status: 400 });
      const body = String(b && b.body || '').trim().slice(0, 240);
      const level = ['info', 'warn', 'error'].includes(b && b.level) ? b.level : 'info';
      events.alert({ level, kind: 'mcp', title, body });
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'notify', detail: title });
      return { ok: true };
    }],
    ['POST', /^\/api\/action\/([\w.-]+)$/, 'act', async (req, res, m, auth) => {
      const def = actionDefs().get(m[1]);
      if (!def && (!actions.has || !actions.has(m[1]))) {
        throw Object.assign(new Error('unknown action'), { status: 404 });
      }
      const verdict = authorizeAction(def, auth.scope, config.evolution || {});
      if (!verdict.ok) {
        pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'macro.denied', detail: `${m[1]} needs ${verdict.required}` });
        throw Object.assign(new Error(`This action needs ${verdict.required} scope`), { status: 403 });
      }
      const r = await actions.run(m[1]);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'macro.run', detail: m[1] });
      log('action', m[1]);
      if (/^(vol-|mic-mute|caffeine|play-pause|prev-track|next-track|dark-mode)/.test(m[1])) {
        const delay = /^(play-pause|prev-track|next-track)$/.test(m[1]) ? 260 : 60;
        setTimeout(() => { events.send('refreshed', { generatedAt: Date.now() }); }, delay);
      }
      return r;
    }],
    ['GET', /^\/api\/apps$/, 'view', async () => {
      if (plat.family !== 'darwin') return { supported: false, apps: [] };
      const apps = await (deps.listApps ? deps.listApps() : listInstalledApps(plat.id));
      return { supported: true, apps };
    }],
    ['POST', /^\/api\/apps\/open$/, 'act', async (req, res, m, auth) => {
      if (plat.family !== 'darwin') throw Object.assign(new Error('App launcher is macOS only'), { status: 501 });
      const b = await readJson(req);
      const name = String(b && b.name || '').trim();
      const installed = await (deps.listApps ? deps.listApps() : listInstalledApps(plat.id));
      if (!name || !installed.includes(name)) throw Object.assign(new Error('App not found in /Applications'), { status: 404 });
      await run('open', ['-a', name], { timeout: 10000 });
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'app.open', detail: name });
      log('open app', name);
      return { ok: true, name };
    }],
    ['GET', /^\/api\/settings$/, 'view', async () => settings()],
    ['POST', /^\/api\/settings$/, 'admin', async (req, res, m, auth) => {
      const patch = validateSettings(await readJson(req));
      const next = settingsStore.set({ ...settings(), ...patch });
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'settings.update', detail: Object.keys(patch).join(', ') });
      events.send('settings', next);
      if ('posthogProjects' in patch || 'posthogDashboards' in patch) refresh().catch(() => {});
      return next;
    }],
    ['GET', /^\/api\/screens$/, 'admin', async () => ({ screens: pairing.listScreens(), audit: pairing.auditLog(30) })],
    ['POST', /^\/api\/screens\/pair$/, 'admin', async (req) => {
      const b = await readJson(req);
      const tpl = b && b.templateId ? templateById(b.templateId) : null;
      if (b && b.templateId && !tpl) throw Object.assign(new Error(`unknown template: ${b.templateId}`), { status: 400 });
      // Template scope is a ceiling: a Wall TV QR can never mint an act screen.
      const scope = tpl ? tpl.scope : (b && b.scope);
      const created = pairing.createPairingCode({
        ...(b || {}), scope, name: (b && b.name) || (tpl && tpl.name),
        profile: tpl ? normalizeScreenProfile({ template: tpl.id }) : null,
      });
      const port = (server.address() && server.address().port) || config.port;
      const primary = lanUrlEntries(port, '', plat.id)[0];
      const baseHost = primary ? primary.url.replace(/\/\?t=.*$/, '') : `http://127.0.0.1:${port}`;
      const q = new URLSearchParams({ pair: created.code });
      const pages = tpl ? tpl.pages.join(',') : (b && typeof b.pages === 'string' && /^[\w,-]{1,120}$/.test(b.pages) ? b.pages : '');
      const mode = tpl ? tpl.mode : (b && b.mode === 'tv' ? 'tv' : '');
      if (pages) q.set('pages', pages);
      if (mode) q.set('mode', mode);
      const pairUrl = `${baseHost}/?${q.toString()}`;
      return { ...created, template: tpl ? tpl.id : null, pages: pages || null, mode: mode || null, pairUrl, qrSvg: qrSvg(pairUrl, { size: 176 }) };
    }],
    ['POST', /^\/api\/screens\/([^/]+)\/revoke$/, 'admin', async (req, res, m, auth) => pairing.revokeScreen(decodeURIComponent(m[1]), auth)],
    ['GET', /^\/api\/setup\/status$/, 'admin', async () => ({
      env: await readEnvStatus(config.root, config.env || process.env),
      presets: SETUP_PRESETS,
      templates: ROLE_TEMPLATES,
      evolution: evolutionCfg(),
    })],
    ['POST', /^\/api\/setup\/env$/, 'admin', async (req, res, m, auth) => {
      const b = await readJson(req);
      const updated = await writeEnvPatch(config.root, b && b.values ? b.values : b, config.env || process.env);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'setup.env', detail: updated.join(', ') });
      integrations.refresh({ force: true }).catch(() => {});
      refresh().catch(() => {});
      return { ok: true, updated, env: await readEnvStatus(config.root, config.env || process.env) };
    }],
    ['POST', /^\/api\/setup\/test$/, 'admin', async (req) => {
      const b = await readJson(req);
      return testIntegrationConnection(String(b && b.name || ''), { env: config.env || process.env, cfg: config });
    }],
    ['GET', /^\/api\/update\/check$/, 'admin', async () => checkUpdate({ root: config.root, run })],
    ['POST', /^\/api\/update\/apply$/, 'admin', async (req, res, m, auth) => {
      const out = await applyUpdate({ root: config.root, run });
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'system.update', detail: out.output.slice(0, 80) });
      return out;
    }],
    ['GET', /^\/api\/config\/editors$/, 'admin', async () => ({
      macroPages: macroPages.map((p) => ({ name: p.name, buttons: p.buttons })),
      tickers: Array.isArray(config.tickers) ? config.tickers : [],
      templates: ROLE_TEMPLATES,
      evolution: evolutionCfg(),
      preview: editorPreviewModel(macroPages, config.tickers || [], config.evolution || {}),
    })],
    ['GET', /^\/api\/evolution$/, 'view', async (req, res, m, auth) => evolutionSnapshot({
      config, tokens: state.tokens, limits: config.usageLimits, auth,
      snapshot: { agents: agents.payload ? agents.payload(state.tokens) : { sessions: agents.list(), counts: agents.counts() }, integrations: integrations.state, tickers: tickers.results, focus: ikuna ? focusState : null },
    })],
    ['GET', /^\/api\/evolution\/templates$/, 'view', async () => ({ templates: ROLE_TEMPLATES })],
    ['GET', /^\/api\/evolution\/demo$/, 'view', async () => demoEvolution()],
    ['POST', /^\/api\/evolution\/template$/, 'admin', async (req, res, m, auth) => {
      const b = await readJson(req);
      const applied = applyTemplate(b && b.templateId, {
        macroPages, tickers: config.tickers || [], evolution: config.evolution || {},
      }, { mode: b && b.mode === 'replace' ? 'replace' : 'merge', addTickers: !!(b && b.addTickers) });
      if (!applied.ok) throw Object.assign(new Error(applied.error), { status: 400 });
      await patchConfigFile((raw) => {
        raw.macro = { pages: applied.macroPages };
        raw.tickers = applied.tickers;
        raw.evolution = applied.evolution;
      });
      config.macro = { pages: applied.macroPages };
      config.tickers = applied.tickers;
      config.evolution = applied.evolution;
      macroPages = applied.macroPages;
      if (!deps.actions) actions = buildActions();
      macro = buildMacroView();
      tickers.defs = applied.tickers;
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'evolution.template', detail: applied.template.id });
      events.send('refreshed', { generatedAt: Date.now() });
      return { ok: true, ...applied, macro };
    }],
    ['POST', /^\/api\/evolution\/rules$/, 'admin', async (req, res, m, auth) => {
      const b = await readJson(req);
      const next = normalizeEvolutionConfig({ ...(config.evolution || {}), ...(b || {}) });
      await patchConfigFile((raw) => { raw.evolution = next; });
      config.evolution = next;
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'evolution.rules', detail: next.autoRules.join(',') });
      events.send('refreshed', { generatedAt: Date.now() });
      return { ok: true, evolution: next };
    }],
    ['POST', /^\/api\/screens\/([^/]+)\/profile$/, 'admin', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      const profile = normalizeScreenProfile(await readJson(req));
      const next = evolutionCfg();
      next.screens[id] = profile;
      await patchConfigFile((raw) => { raw.evolution = next; });
      config.evolution = next;
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'screen.profile', detail: `${id} ${profile.template || profile.role}` });
      events.send('refreshed', { generatedAt: Date.now() });
      return { ok: true, screenId: id, profile };
    }],
    ['POST', /^\/api\/config\/macro$/, 'admin', async (req, res, m, auth) => {
      const b = await readJson(req);
      const checked = validateMacroPages(Array.isArray(b && b.pages) ? b.pages : []);
      if (!checked.ok) throw Object.assign(new Error(checked.errors.join('; ')), { status: 400 });
      const pages = normalizeMacro({ pages: checked.pages });
      await patchConfigFile((raw) => { raw.macro = { pages }; });
      config.macro = { pages };
      macroPages = pages;
      if (!deps.actions) actions = buildActions();
      macro = buildMacroView();
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'config.macro', detail: `${pages.length} pages` });
      events.send('refreshed', { generatedAt: Date.now() });
      return { ok: true, macro };
    }],
    ['POST', /^\/api\/config\/tickers$/, 'admin', async (req, res, m, auth) => {
      const b = await readJson(req);
      const checked = validateTickers(Array.isArray(b && b.tickers) ? b.tickers : []);
      if (!checked.ok) throw Object.assign(new Error(checked.errors.join('; ')), { status: 400 });
      const list = checked.tickers;
      await patchConfigFile((raw) => { raw.tickers = list; });
      config.tickers = list;
      tickers.defs = list;
      await tickers.refresh();
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'config.tickers', detail: `${list.length} tickers` });
      events.send('refreshed', { generatedAt: Date.now() });
      return { ok: true, tickers: tickers.results };
    }],
    ['GET', /^\/api\/posthog\/catalog$/, 'admin', async () => {
      if (!posthog.configured()) return { configured: false, projects: [] };
      const projects = await posthog.projects(true);
      return { configured: true, projects, error: posthog.discoveryError };
    }],
    ['GET', /^\/api\/posthog\/dashboards$/, 'admin', async (req) => {
      const project = new URL(req.url, 'http://x').searchParams.get('project');
      if (!/^\d+$/.test(String(project))) throw Object.assign(new Error('project id required'), { status: 400 });
      return { project, dashboards: await posthog.dashboards(project) };
    }],
    ['GET', /^\/api\/hooks\/status$/, 'admin', async () => inspectHooks()],
    ['POST', /^\/api\/hooks\/install$/, 'admin', async (req, res, m, auth) => {
      const b = await readJson(req).catch(() => ({}));
      const result = installHooks({ uninstall: !!(b && b.uninstall) });
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: b && b.uninstall ? 'hooks.uninstall' : 'hooks.install' });
      return { ok: true, result, status: inspectHooks() };
    }],
    ['GET', /^\/api\/agents\/([^/]+)\/timeline$/, 'view', async (req, res, m) => {
      const id = decodeURIComponent(m[1]);
      const items = usage.readSessionTimeline ? await usage.readSessionTimeline(id, 12) : [];
      const live = agents.get(id);
      return { id, items, session: live || null };
    }],
    ['POST', /^\/api\/hooks\/claude$/, 'admin', async (req) => {
      const evt = await readJson(req);
      if (evt.hook_event_name === 'PermissionRequest') {
        const decision = await agents.permission(evt);
        return { decision };
      }
      if (evt.hook_event_name === 'QuestionRequest') {
        const result = await agents.question(evt);
        return { result };
      }
      agents.handleClaude(evt);
      return { ok: true };
    }],
    ['POST', /^\/api\/hooks\/codex$/, 'admin', async (req) => { agents.handleCodex(await readJson(req)); return { ok: true }; }],
    ['POST', /^\/api\/agents\/([^/]+)\/decide$/, 'act', async (req, res, m, auth) => {
      const b = await readJson(req);
      const id = decodeURIComponent(m[1]);
      const msg = typeof b.message === 'string' && b.message.trim() ? b.message.trim().slice(0, 500) : undefined;
      const r = agents.decide(id, b.requestId, b.behavior, msg);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.decide', sessionId: id, detail: msg ? `${b.behavior}: ${msg.slice(0, 80)}` : b.behavior });
      return r;
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/answer$/, 'act', async (req, res, m, auth) => {
      const b = await readJson(req);
      const id = decodeURIComponent(m[1]);
      const r = agents.answer(id, b.promptId || b.requestId, b.answer);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.answer', sessionId: id, detail: String(b.answer || '').slice(0, 100) });
      return r;
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/dismiss$/, 'act', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.dismiss', sessionId: id });
      return { ok: agents.dismiss(id) };
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/seen$/, 'act', async (req, res, m) => ({ ok: agents.markSeen(decodeURIComponent(m[1])) })],
    ['POST', /^\/api\/agents\/([^/]+)\/hide$/, 'act', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.hide', sessionId: id });
      return { ok: agents.hide(id) };
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/interrupt$/, 'act', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      const s = agents.get(id);
      if (!s) throw Object.assign(new Error('unknown session'), { status: 404 });
      await harnesses.interrupt(s, settings());
      agents.markInterrupted(id);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.interrupt', sessionId: id });
      return { ok: true };
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/stop$/, 'act', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      const s = agents.get(id);
      if (!s) throw Object.assign(new Error('unknown session'), { status: 404 });
      const b = await readJson(req).catch(() => ({}));
      if (!b.confirm) throw Object.assign(new Error('stop requires confirm: true'), { status: 400 });
      await harnesses.stop(s, settings());
      agents.markStopped(id);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.stop', sessionId: id });
      return { ok: true };
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/resume$/, 'act', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      const s = agents.get(id);
      if (!s) throw Object.assign(new Error('unknown session'), { status: 404 });
      await harnesses.resume(s, settings());
      agents.markResumed(id);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.resume', sessionId: id });
      return { ok: true };
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/prompt$/, 'admin', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      const s = agents.get(id);
      if (!s) throw Object.assign(new Error('unknown session'), { status: 404 });
      const b = await readJson(req);
      const h = harnesses.list().find((x) => x.id === s.source);
      if (h && h.capabilities.prompt === false) throw Object.assign(new Error(`${h.name} does not accept prompts from Spareglass`), { status: 409 });
      const r = agents.preparePrompt(id, b.prompt || b.text);
      if (r.queued) s.queuedPrompt.by = { id: auth.id, name: auth.name, scope: auth.scope };
      if (!r.queued) {
        await harnesses.sendPrompt(s, r.text, settings());
        agents.markPromptSent(id, r.text);
      }
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: r.queued ? 'agent.queue' : 'agent.prompt', sessionId: id, detail: r.text.slice(0, 100) });
      return r;
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/prompt\/cancel$/, 'admin', async (req, res, m, auth) => {
      const id = decodeURIComponent(m[1]);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.queue.cancel', sessionId: id });
      return { ok: agents.cancelQueuedPrompt(id) };
    }],
    ['POST', /^\/api\/agents\/([^/]+)\/open$/, 'act', async (req, res, m, auth) => {
      const rawId = decodeURIComponent(m[1]);
      const target = (await readJson(req).catch(() => ({}))).target;
      let s = agents.get(rawId);
      if (!s && rawId.startsWith('log:')) {
        const logId = rawId.slice(4);
        const p = ((state.tokens && state.tokens.sessions) || []).find((x) => x && x.id === logId);
        if (p) {
          s = { id: rawId, source: p.source, cwd: p.cwd || '', project: p.project || p.title || p.source };
        }
      }
      if (!s) throw Object.assign(new Error('unknown session'), { status: 404 });
      if (s.source === 'antigravity' && plat.family === 'darwin' && target !== 'editor') {
        await run('open', ['-a', 'Antigravity'], { timeout: 6000 });
      } else {
        await openFor(s, target);
      }
      if (agents.markSeen && !rawId.startsWith('log:')) agents.markSeen(s.id);
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'agent.open', sessionId: s.id, detail: target || 'app' });
      return { ok: true };
    }],
    ['POST', /^\/api\/focus\/start$/, 'act', async (req, res, m, auth) => {
      if (!ikuna) throw Object.assign(new Error('Ikuna disabled'), { status: 400 });
      const minutes = (await readJson(req)).minutes;
      await ikuna.arm(minutes);
      await refreshFocus();
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'focus.start', detail: `${minutes}m` });
      return focusState;
    }],
    ['POST', /^\/api\/focus\/stop$/, 'act', async (req, res, m, auth) => {
      if (!ikuna) throw Object.assign(new Error('Ikuna disabled'), { status: 400 });
      await ikuna.cancel();
      await refreshFocus();
      pairing.recordAudit({ screenId: auth.id, screenName: auth.name, scope: auth.scope, action: 'focus.stop' });
      return focusState;
    }],
  ];

  async function handle(req, res) {
    // No wildcard CORS: the dashboard is same-origin, so only echo an Origin
    // that isAllowedOrigin accepts (same host). Foreign origins get no CORS
    // headers at all, and /api also rejects them below.
    // "null" is the Tizen/file app talking to the server on another host; it is
    // echoed on /api only and still needs a token.
    const origin = req.headers.origin;
    if (origin && req.url.startsWith('/api/') && isAllowedOrigin(origin, req.headers.host)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'X-Spareglass-Token, X-Spareglass-Device-Key, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
      if (p === '/manifest.webmanifest') return serveManifest(res, url.searchParams);
      if (p === '/modules.js') return send(res, 200, modules.clientBundle(), 'application/javascript; charset=utf-8');
      if (p === '/' || p === '/index.html') return serveIndex(req, res, url.searchParams);
      return serveStatic(res, p);
    }
    if (!isAllowedOrigin(req.headers.origin, req.headers.host)) {
      return send(res, 403, { error: 'foreign origin rejected' });
    }
    if (p === '/api/health') return send(res, 200, { ok: true, time: Date.now() });
    const deviceKey = req.headers['x-spareglass-device-key'] || '';
    if (p === '/api/pair/claim' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        const claimed = pairing.claimPairingCode(b.code, { name: b.name, deviceKey: b.deviceKey || deviceKey, remoteAddress: req.socket && req.socket.remoteAddress });
        await adoptScreenProfile(claimed);
        const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
        res.setHeader('Set-Cookie', `sg_t=${encodeURIComponent(claimed.token)}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`);
        return send(res, 200, claimed);
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    }

    const token = req.headers['x-spareglass-token'] || url.searchParams.get('t');
    const auth = pairing.authenticate(token, { deviceKey });
    if (!auth) return send(res, 401, { error: 'bad token' });

    for (const [method, re, scope, fn] of routes) {
      const m = p.match(re);
      if (!m || method !== req.method) continue;
      if (!scopeAllows(auth.scope, scope)) {
        return send(res, 403, { error: `This screen is ${auth.scope}-only (needs ${scope} scope)` });
      }
      if (scope === 'admin' && config.adminLoopbackOnly && !isLoopback(req.socket && req.socket.remoteAddress)) {
        return send(res, 403, { error: 'admin routes require loopback' });
      }
      try {
        const out = await fn(req, res, m, auth);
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
    harnesses,
    pairing,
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
      await modules.load().catch(() => {});
      refresh().catch(() => {});
      tickers.refresh().catch(() => {});
      refreshFocus().catch(() => {});
      integrations.refresh().catch(() => {});
      modules.refresh().catch(() => {});
      mesh.refresh().catch(() => {});
      every(60000, () => integrations.refresh());
      every(60000, () => modules.refresh());
      every(30000, () => mesh.refresh());
      every(15000, () => refreshAgentLogs());
      every(config.refreshSeconds * 1000, refresh);
      every((config.tickerSeconds || 120) * 1000, () => tickers.refresh());
      if (ikuna) every(((ikunaCfg.pollSeconds) || 60) * 1000, refreshFocus);
      every(60000, () => { agents.broadcast(); routines.syncAgentCaffeine(agents.counts()).catch(() => {}); }); // prunes finished sessions on screens
      const ts = await tailscaleUrls(actual, config.token, run, plat).catch(() => []);
      return { port: actual, urls: lanUrls(actual, config.token, plat.id), tailscale: ts };
    },
    async close() {
      for (const t of timers) clearInterval(t);
      routines.stop();
      if (inflight) await inflight.catch(() => {});
      events.close();
      if (ikuna && ikuna.client && ikuna.client.close) ikuna.client.close();
      server.closeAllConnections && server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
