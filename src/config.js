import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { platformFamily } from './platform.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function expandHome(p) {
  if (typeof p !== 'string') return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function parseEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const key = line.slice(0, i).trim().replace(/^export\s+/, '');
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

// USD per million tokens. These are editable estimates: override in config.json.
// First rule whose `match` is contained in the model id (lowercase) wins.
export const DEFAULT_USAGE_LIMITS = {
  claude: { h5: 20, d7: 150 },
  codex: { h5: 15, d7: 100 },
  antigravity: { h5: 20, d7: 150 },
};

export const DEFAULT_PRICING = [
  { match: 'opus', input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  { match: 'sonnet', input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  { match: 'haiku', input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
  // OpenAI GPT-6 family (Codex), standard short-context rates, Dec 2026
  { match: 'gpt-6-astra', input: 10, output: 50, cacheWrite: 0, cacheRead: 1 },
  { match: 'astra', input: 8, output: 40, cacheWrite: 0, cacheRead: 0.4 },
  { match: 'gpt-5.6-sol', input: 4, output: 20, cacheWrite: 0, cacheRead: 0.4 },
  { match: 'gpt-5.6-luna', input: 0.2, output: 1.2, cacheWrite: 0, cacheRead: 0.02 },
  { match: 'sol', input: 2, output: 10, cacheWrite: 0, cacheRead: 0.2 },
  { match: 'terra', input: 1, output: 5, cacheWrite: 0, cacheRead: 0.05 },
  { match: 'luna', input: 0.1, output: 0.5, cacheWrite: 0, cacheRead: 0.01 },
  { match: 'gpt-5', input: 1.25, output: 10, cacheWrite: 0, cacheRead: 0.125 },
  { match: 'flash', input: 0.3, output: 2.5, cacheWrite: 0, cacheRead: 0.03 },
  { match: 'gemini', input: 2, output: 12, cacheWrite: 0, cacheRead: 0.2 },
  { match: 'codex', input: 1.25, output: 10, cacheWrite: 0, cacheRead: 0.125 },
];

const MEDIA = (verb) => 'if application "Spotify" is running then\ntell application "Spotify" to ' + verb +
  '\nelse\ntell application "Music" to ' + verb + '\nend if';

export const DEFAULT_ACTIONS = [
  { id: 'play-pause', label: 'Play / Pause', color: 'green', type: 'exec', cmd: 'osascript', args: ['-e', MEDIA('playpause')] },
  { id: 'prev-track', label: 'Previous track', color: 'green', macroOnly: true, type: 'exec', cmd: 'osascript', args: ['-e', MEDIA('previous track')] },
  { id: 'next-track', label: 'Next track', color: 'green', macroOnly: true, type: 'exec', cmd: 'osascript', args: ['-e', MEDIA('next track')] },
  { id: 'vol-down', label: 'Vol −', color: 'blue', type: 'exec', cmd: 'osascript',
    args: ['-e', 'set volume output volume ((output volume of (get volume settings)) - 10)'] },
  { id: 'vol-mute', label: 'Mute', color: 'amber', type: 'exec', cmd: 'osascript',
    args: ['-e', 'set volume output muted (not (output muted of (get volume settings)))'] },
  { id: 'vol-up', label: 'Vol +', color: 'blue', type: 'exec', cmd: 'osascript',
    args: ['-e', 'set volume output volume ((output volume of (get volume settings)) + 10)'] },
  { id: 'mic-mute', label: 'Mic', color: 'red', type: 'exec', cmd: 'osascript',
    args: ['-e', 'if (input volume of (get volume settings)) > 0 then\nset volume input volume 0\nelse\nset volume input volume 100\nend if'] },
  { id: 'caffeine', label: 'Keep awake', color: 'amber', type: 'caffeine' },
  { id: 'call-mode', label: 'Call mode', color: 'green', type: 'call-mode' },
  { id: 'dark-mode', label: 'Dark / Light', color: 'gray', type: 'exec', cmd: 'osascript',
    args: ['-e', 'tell application "System Events" to tell appearance preferences to set dark mode to not dark mode'] },
  { id: 'bright-down', label: 'Dim Mac', color: 'gray', type: 'exec', cmd: 'osascript',
    args: ['-e', 'tell application "System Events" to key code 145'] },
  { id: 'bright-up', label: 'Brighter', color: 'gray', type: 'exec', cmd: 'osascript',
    args: ['-e', 'tell application "System Events" to key code 144'] },
  { id: 'activity-monitor', label: 'Activity Mon', color: 'blue', type: 'open', args: ['-a', 'Activity Monitor'] },
  { id: 'lock-screen', label: 'Lock screen', color: 'violet', type: 'keys', key: 'q', modifiers: ['command', 'control'] },
  { id: 'display-sleep', label: 'Sleep display', color: 'red', type: 'exec', cmd: 'pmset', args: ['displaysleepnow'] },
];

// Macro pad pages. `color` is one of: blue, green, amber, red, violet, gray.
export const DEFAULT_MACRO = {
  pages: [
    { name: 'Media', buttons: [
      { id: 'm-prev', label: 'Previous', icon: '⏮', type: 'exec', cmd: 'osascript', args: ['-e', MEDIA('previous track')] },
      { id: 'm-play', label: 'Play / Pause', icon: '⏯', color: 'green', type: 'exec', cmd: 'osascript', args: ['-e', MEDIA('playpause')] },
      { id: 'm-next', label: 'Next', icon: '⏭', type: 'exec', cmd: 'osascript', args: ['-e', MEDIA('next track')] },
      { id: 'm-vdown', label: 'Vol −', icon: '−', type: 'exec', cmd: 'osascript', args: ['-e', 'set volume output volume ((output volume of (get volume settings)) - 10)'] },
      { id: 'm-mute', label: 'Mute', icon: '∅', color: 'amber', type: 'exec', cmd: 'osascript', args: ['-e', 'set volume output muted (not (output muted of (get volume settings)))'] },
      { id: 'm-vup', label: 'Vol +', icon: '+', type: 'exec', cmd: 'osascript', args: ['-e', 'set volume output volume ((output volume of (get volume settings)) + 10)'] },
    ] },
    { name: 'Apps', buttons: [
      { id: 'm-term', label: 'iTerm', icon: '›_', type: 'open', args: ['-a', 'iTerm'] },
      { id: 'm-ag', label: 'Antigravity', icon: '△', type: 'open', args: ['-a', 'Antigravity'] },
      { id: 'm-claude', label: 'Claude', icon: '✳', color: 'amber', type: 'open', args: ['-a', 'Claude'] },
      { id: 'm-codex', label: 'Codex', icon: '◇', type: 'open', args: ['-a', 'Codex'] },
      { id: 'm-chrome', label: 'Chrome', icon: '◉', type: 'open', args: ['-a', 'Google Chrome'] },
      { id: 'm-posthog', label: 'PostHog', icon: '▲', color: 'violet', type: 'url', value: 'https://eu.posthog.com' },
    ] },
    { name: 'Mac', buttons: [
      { id: 'm-mission', label: 'Mission Ctrl', icon: '▦', type: 'keys', key: 'up', modifiers: ['control'] },
      { id: 'm-shot', label: 'Screenshot', icon: '◫', type: 'keys', key: '4', modifiers: ['command', 'shift'] },
      { id: 'm-lock', label: 'Lock screen', icon: '⏻', color: 'gray', type: 'keys', key: 'q', modifiers: ['command', 'control'] },
      { id: 'm-sleep', label: 'Sleep display', icon: '☾', type: 'exec', cmd: 'pmset', args: ['displaysleepnow'] },
    ] },
  ],
};

// Windows and Linux defaults: only buttons every platform can run. The macOS
// defaults above drive AppleScript, `open -a` and `pmset`, which do not exist
// there, so a fresh install there starts with a pad that works and you add your
// own `exec`, `http` and `url` buttons in config.json.
export const PORTABLE_ACTIONS = [];

const POSTHOG_BUTTON = { id: 'm-posthog', label: 'PostHog', icon: '▲', color: 'violet', type: 'url', value: 'https://eu.posthog.com' };

export const PORTABLE_MACRO = { pages: [
  { name: 'Apps', buttons: [{ ...POSTHOG_BUTTON }] },
] };

// Windows can lock the screen with no dependency, which is the closest thing to
// the Mac's "Sleep display" button. Media and volume keys would need SendKeys
// and only work when the focused app handles them, so they stay out.
export const WINDOWS_MACRO = { pages: [
  { name: 'Apps', buttons: [{ ...POSTHOG_BUTTON }] },
  { name: 'Windows', buttons: [
    { id: 'w-lock', label: 'Lock screen', icon: '⏻', color: 'gray', type: 'exec', cmd: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] },
  ] },
] };

// Added in front of the macro pages when the Ikuna focus source is enabled and
// the pages don't already have focus buttons.
export const FOCUS_MACRO_PAGE = { name: 'Focus', buttons: [
  { id: 'focus-25', label: 'Focus', icon: '25', color: 'blue', type: 'focus', minutes: 25 },
  { id: 'focus-50', label: 'Focus', icon: '50', color: 'blue', type: 'focus', minutes: 50 },
  { id: 'focus-90', label: 'Focus', icon: '90', color: 'violet', type: 'focus', minutes: 90 },
  { id: 'focus-end', label: 'End focus', icon: '■', color: 'gray', type: 'focus-cancel' },
] };

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Objects merge recursively; arrays and scalars from `over` replace `base`.
export function deepMerge(base, over) {
  if (!isPlainObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

export function loadOrCreateToken(root) {
  const dir = path.join(root, 'data');
  const file = path.join(dir, 'token');
  if (fs.existsSync(file)) {
    const t = fs.readFileSync(file, 'utf8').trim();
    if (t) return t;
  }
  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomBytes(12).toString('base64url');
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  return token;
}

export function loadConfig({ root = ROOT, env = process.env, platform = process.platform } = {}) {
  const envPath = path.join(root, '.env');
  const fileEnv = fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, 'utf8')) : {};
  const e = { ...fileEnv, ...env };

  const cfgPath = path.join(root, 'config.json');
  const user = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};

  // macOS keeps the AppleScript and `open -a` defaults; other platforms start
  // with the portable ones and get their own buttons in config.json.
  const family = platformFamily(platform);
  const mac = family === 'darwin';

  const base = {
    port: Number(e.SPAREGLASS_PORT) || 8787,
    host: e.SPAREGLASS_HOST || '0.0.0.0',
    refreshSeconds: 300,
    lookbackDays: 14,
    posthog: {
      host: e.POSTHOG_HOST || 'https://eu.posthog.com',
      apiKey: e.POSTHOG_PERSONAL_API_KEY || '',
      projects: e.POSTHOG_PROJECT_ID
        ? [{ id: e.POSTHOG_PROJECT_ID, name: e.POSTHOG_PROJECT_NAME || 'Analytics', events: [] }]
        : [],
    },
    claude: { enabled: true, dirs: ['~/.claude/projects', '~/.config/claude/projects'] },
    codex: { enabled: true, dir: '~/.codex/sessions' },
    antigravity: { enabled: true, dirs: ['~/.gemini/antigravity/brain', '~/.gemini/antigravity-cli/brain'] },
    activity: { cursor: '~/.cursor/projects', grok: '~/.grok/agent-host-daemon/projects' },
    pricing: DEFAULT_PRICING,
    usageLimits: DEFAULT_USAGE_LIMITS,
    actions: mac ? DEFAULT_ACTIONS : PORTABLE_ACTIONS,
    macro: mac ? DEFAULT_MACRO : (family === 'win32' ? WINDOWS_MACRO : PORTABLE_MACRO),
    tickers: [],
    tickerSeconds: 120,
    ikuna: { enabled: false, command: 'npx', args: ['-y', 'ikuna-mcp'], goalMinutes: 240, driftSwitches: 8, pollSeconds: 60 },
  };

  const cfg = deepMerge(base, user);
  // `budgets` is the current name of `usageLimits`; both work, `budgets` wins.
  if (user.budgets) cfg.usageLimits = deepMerge(cfg.usageLimits, user.budgets);
  if (!cfg.posthog.apiKey) cfg.posthog.apiKey = e.POSTHOG_PERSONAL_API_KEY || '';
  cfg.posthog.host = String(cfg.posthog.host).replace(/\/+$/, '');
  cfg.refreshSeconds = Math.max(30, Number(cfg.refreshSeconds) || 300);
  cfg.token = e.SPAREGLASS_TOKEN || cfg.token || loadOrCreateToken(root);
  if (cfg.ikuna && cfg.ikuna.enabled !== false && cfg.macro && Array.isArray(cfg.macro.pages)) {
    const hasFocus = cfg.macro.pages.some((pg) => (pg.buttons || []).some((b) => b.type === 'focus'));
    if (!hasFocus) cfg.macro = { ...cfg.macro, pages: [FOCUS_MACRO_PAGE, ...cfg.macro.pages] };
  }
  cfg.root = root;
  cfg.env = e;
  return cfg;
}
