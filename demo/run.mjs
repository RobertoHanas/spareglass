#!/usr/bin/env node
// Demo mode: runs Spareglass with made-up data so you can try every page without
// any API keys. Nothing is read from your own agent logs or accounts.
//
//   npm run demo                # http://localhost:8787/?t=demo
//   npm run demo -- --focus     # shows the full-screen focus takeover
//   npm run demo -- --port 9000
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { UsageCollector, dayKey } from '../src/usage.js';
import { DEFAULT_PRICING, DEFAULT_ACTIONS, DEFAULT_MACRO, FOCUS_MACRO_PAGE } from '../src/config.js';
import { computeFocus } from '../src/ikuna.js';
import { DEFAULT_SETTINGS } from '../src/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const focusMode = args.includes('--focus');
const portArg = args.indexOf('--port');
const PORT = portArg >= 0 ? Number(args[portArg + 1]) : 8787;
const HOST = args.includes('--lan') ? '0.0.0.0' : '127.0.0.1';
const TOKEN = 'demo';
const now = Date.now();
const MIN = 60000;
const DAY = 864e5;

// ---- Fake agent logs, written to a temp folder --------------------------------
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-demo-'));
const write = (rel, lines) => {
  const f = path.join(home, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  // Give the file the time of its newest line, as a real log would have.
  const last = Math.max(...lines.map((l) => Date.parse(l.timestamp || l.created_at) || 0));
  if (last) fs.utimesSync(f, new Date(last), new Date(last));
};
const iso = (t) => new Date(t).toISOString();
// Deterministic pseudo-random numbers so screenshots stay the same.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const claudeProjects = [
  ['marketing-site', 'claude-sonnet-4-5'],
  ['desktop-app', 'claude-opus-4-5-20251101'],
  ['api-server', 'claude-haiku-4-5'],
];
claudeProjects.forEach(([proj, model], pi) => {
  for (let d = 6; d >= 0; d--) {
    const lines = [];
    const calls = 20 + Math.round(rnd() * 40);
    for (let i = 0; i < calls; i++) {
      const ts = now - d * DAY - (calls - i) * 3 * MIN - pi * 40 * MIN;
      lines.push({ type: 'assistant', timestamp: iso(ts), cwd: '/Users/demo/code/' + proj, requestId: `r${pi}-${d}-${i}`,
        message: { id: `m${pi}-${d}-${i}`, model, usage: { input_tokens: 800 + Math.round(rnd() * 3000), output_tokens: 400 + Math.round(rnd() * 2500),
          cache_creation_input_tokens: Math.round(rnd() * 12000), cache_read_input_tokens: 40000 + Math.round(rnd() * 120000) } } });
    }
    write(`.claude/projects/-Users-demo-code-${proj}/${pi}-${d}.jsonl`, lines);
  }
});

['docs-site', 'cli'].forEach((proj, pi) => {
  for (let d = 6; d >= 0; d--) {
    const start = now - d * DAY - (pi + 1) * 95 * MIN;
    const lines = [{ timestamp: iso(start), type: 'session_meta', payload: { cwd: '/Users/demo/code/' + proj, model: 'gpt-5-codex' } }];
    let input = 0; let cached = 0; let output = 0;
    for (let i = 1; i <= 12; i++) {
      input += 9000 + Math.round(rnd() * 15000); cached += 6000 + Math.round(rnd() * 9000); output += 700 + Math.round(rnd() * 1500);
      lines.push({ timestamp: iso(start + i * 4 * MIN), type: 'event_msg', payload: { type: 'token_count',
        info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output } } } });
    }
    write(`.codex/sessions/${proj}-${d}.jsonl`, lines);
  }
});

for (let d = 6; d >= 0; d--) {
  const lines = [];
  for (let i = 0; i < 25; i++) {
    const input = 20000 + Math.round(rnd() * 60000);
    lines.push({ type: 'PLANNER_RESPONSE', created_at: iso(now - d * DAY - (25 - i) * 5 * MIN - 20 * MIN), model: i % 3 ? 'gemini-3-pro' : 'gemini-3-flash',
      input_tokens: input, cache_read_tokens: Math.round(input * 0.6), output_tokens: 500 + Math.round(rnd() * 2000) });
  }
  write(`.gemini/antigravity/brain/demo-${d}/transcript_full.jsonl`, lines);
}

const usage = new UsageCollector({
  claudeDirs: [path.join(home, '.claude/projects')],
  codexDir: path.join(home, '.codex/sessions'),
  antigravityDirs: [path.join(home, '.gemini/antigravity/brain')],
  pricing: DEFAULT_PRICING,
});

// ---- Fake PostHog -------------------------------------------------------------
const wave = (b, n = 14) => Array.from({ length: n }, (_, i) => Math.round(b + Math.sin(i / 1.7) * b * 0.35 + i * b * 0.02));
const series = (b) => Array.from({ length: 14 }, (_, i) => ({ date: dayKey(now - (13 - i) * DAY), pageviews: b * 3 + i * 7, visitors: Math.round(b + Math.sin(i) * b * 0.3 + i * 2) }));
const AVAILABLE = [
  { id: '101', name: 'Website', hasEvents: true },
  { id: '102', name: 'Desktop app', hasEvents: true },
  { id: '103', name: 'Docs', hasEvents: false },
];
const DASH = { projectId: '101', id: '501', name: 'Morning brief', url: 'https://eu.posthog.com', tiles: [
  { name: 'Activity by platform', kind: 'trend', series: [{ label: 'Web', data: wave(120), total: 1890, lastValue: 131 }, { label: 'Desktop', data: wave(40), total: 612, lastValue: 44 }] },
  { name: 'New installs per day', kind: 'trend', series: [{ label: 'first_open', data: wave(9), total: 142, lastValue: 11 }] },
  { name: 'Daily active users', kind: 'trend', series: [{ label: 'app_launched', data: wave(38), total: 560, lastValue: 41 }] },
  { name: 'Visit to download', kind: 'funnel', conversion: 0.046, steps: [{ name: '$pageview', count: 3120 }, { name: 'cta_clicked', count: 388 }, { name: 'download', count: 143 }] },
  { name: 'Traffic sources', kind: 'bars', items: [{ label: 'google', value: 820 }, { label: 'chatgpt.com', value: 410 }, { label: '(direct)', value: 388 }, { label: 'news.ycombinator.com', value: 121 }] },
  { name: 'Onboarding', kind: 'funnel', conversion: 0.61, steps: [{ name: 'welcome', count: 120 }, { name: 'permissions', count: 98 }, { name: 'first project', count: 73 }] },
  { name: 'Week 1 retention', kind: 'number', value: 38.5, unit: '% return next period' },
  { name: 'Acquisition', kind: 'table', columns: ['source', 'visits', 'downloads'], rows: [['organic', '1204', '61'], ['ai referrers', '410', '38'], ['social', '220', '9']] },
] };
const posthog = async () => ({
  configured: true, available: AVAILABLE, selectedIds: ['101', '102'], selectedDashboards: [{ project: '101', id: '501' }], dashboards: [DASH],
  projects: [
    { id: '101', name: 'Website', live: 4, today: { pageviews: 412, visitors: 137 }, yesterday: { pageviews: 520, visitors: 118 }, series: series(110),
      topPages: [{ path: '/', views: 180 }, { path: '/pricing', views: 74 }, { path: '/blog/launch', views: 51 }], events: [{ name: 'signup_completed', today: 23, yesterday: 19 }] },
    { id: '102', name: 'Desktop app', live: 1, today: { pageviews: 96, visitors: 41 }, yesterday: { pageviews: 80, visitors: 44 }, series: series(35),
      topPages: [{ path: 'app://home', views: 40 }, { path: 'app://settings', views: 22 }], events: [{ name: 'app_launched', today: 61, yesterday: 57 }] },
  ],
});
const posthogService = {
  configured: () => true,
  projects: async () => AVAILABLE,
  dashboards: async () => [{ id: '501', name: 'Morning brief', pinned: true }, { id: '502', name: 'Retention', pinned: false }, { id: '503', name: 'Revenue', pinned: false }],
  resolveProject: async () => '101',
};

// ---- Fake tickers -------------------------------------------------------------
const tick = (id, label, value, history, extra = {}) => ({ id, label, value, history, format: 'number', currency: 'EUR', updatedAt: now, changedAt: now - 2 * MIN, ...extra });
const tickers = { refresh: async () => [], results: [
  tick('mrr', 'MRR', 4280, [3900, 3950, 4010, 4100, 4100, 4180, 4280], { format: 'money', sub: '31 active subs' }),
  tick('rev', 'Revenue today', 312, [0, 49, 49, 129, 213, 312], { format: 'money', sub: '6 payments today' }),
  tick('signups', 'Website signups', 17, [3, 6, 9, 12, 17], { compare: { label: 'yesterday', value: 21 }, sub: 'today' }),
  tick('dau', 'App DAU', 41, [30, 33, 35, 38, 41], { compare: { label: 'yesterday', value: 38 }, sub: 'today' }),
  tick('tickets', 'Open tickets', 5, [1, 2, 2, 4, 5], { sub: 'support' }),
  tick('err', 'Errors 24h', 2, [0, 0, 1, 2, 2], { sub: 'edge functions' }),
] };

// ---- Fake ops integrations ----------------------------------------------------
const rel = (days) => new Date(now + days * DAY).toISOString();
const integrations = { refresh: async () => ({}), state: {
  searchConsole: { configured: true, data: { through: dayKey(now - DAY), properties: [{ name: 'example.com', siteUrl: 'sc-domain:example.com',
    d7: { clicks: 184, impressions: 9120, position: 11.2 }, prev7: { clicks: 151, impressions: 8000 }, d28: { clicks: 690, impressions: 35100, position: 12.4 },
    daily: Array.from({ length: 28 }, (_, i) => ({ date: dayKey(now - (28 - i) * DAY), clicks: Math.round(20 + Math.sin(i / 2) * 7 + i * 0.4) })),
    topQueries: [{ query: 'example app', clicks: 41, position: 1.4 }, { query: 'best dashboard for old phones', clicks: 28, position: 6.3 }, { query: 'tv dashboard mac', clicks: 14, position: 9.8 }] }] } },
  appStore: { configured: true, data: { agreement: 'ok', apps: [{ name: 'My iOS App', live: { version: '1.1' }, latest: { version: '1.2', state: 'WAITING_FOR_REVIEW' },
    rating: { average: 4.71, count: 17 }, downloads: { installs: 38, updates: 112, daysWithReports: 7 }, crashFree: { unread: 'not exposed by the API' } }] } },
  sparkle: { configured: true, data: { feeds: [{ name: 'Public', current: { version: '2.3.0', build: '98', date: rel(-11) }, builds: 3 }, { name: 'Beta', current: { version: '2.4.0-beta', build: '104', date: rel(-1) }, builds: 9 }],
    adoption: { days: 7, people: 212, latestBuild: '98', latestShare: 0.64, builds: [{ build: '98', share: 0.64 }, { build: '95', share: 0.27 }, { build: '91', share: 0.09 }] } } },
  release: { configured: true, data: { dates: [
    { name: 'Developer ID certificate', date: rel(44), daysLeft: 44, source: 'Keychain', subject: 'Developer ID Application: Example Ltd (ABCDE12345)' },
    { name: 'Developer Program membership', date: null, unread: true, expected: dayKey(now + 24 * DAY), expectedDaysLeft: 24, source: 'developer.apple.com/account (no API)' },
  ], reviews: [{ name: 'My iOS App', version: '1.2', state: 'WAITING_FOR_REVIEW' }], agreements: { state: 'ok' } } },
  github: { configured: true, data: { user: 'octocat', openTotal: 6,
    openByRepo: [{ repo: 'octocat/desktop-app', count: 3 }, { repo: 'octocat/marketing-site', count: 2 }, { repo: 'octocat/cli', count: 1 }],
    reviewRequests: [{ repo: 'octocat/marketing-site', number: 212, title: 'Pricing page copy', updatedAt: rel(-1) }],
    failing: [{ repo: 'octocat/desktop-app', number: 418, title: 'Window restore on wake', updatedAt: rel(0) }],
    releases: [{ repo: 'octocat/desktop-app', tag: 'v2.3.0', date: rel(-11) }, { repo: 'octocat/cli', tag: 'v0.4.1', date: rel(-40) }] } },
} };

// ---- Fake focus source ----------------------------------------------------------
const work = [];
const cats = ['development', 'browse', 'development', 'productivity', 'development', 'browse', 'communication', 'development'];
const appsUsed = ['Code', 'Safari', 'Code', 'Notes', 'Terminal', 'Safari', 'Slack', 'Code'];
for (let t = now - 4 * 3600e3, k = 0; t < now - MIN; k++) {
  const end = Math.min(t + (5 + ((k * 7) % 25)) * MIN, now - 10e3);
  work.push({ startedAt: iso(t), endedAt: iso(end), category: cats[k % 8], primaryApplication: appsUsed[k % 8], activeSeconds: (end - t) / 1000 });
  t = end + 2 * MIN;
}
const blocks = [{ startedAt: iso(now - 3.5 * 3600e3), endedAt: iso(now - 2.8 * 3600e3), activeSeconds: 2500 }, { startedAt: iso(now - 50 * MIN), endedAt: iso(now - 20e3), activeSeconds: 2900 }];
const shield = focusMode ? { startedAt: now - 18 * MIN, endsAt: now + 32 * MIN, minutes: 50 } : null;
const ikuna = {
  client: null,
  isFocusing: () => focusMode,
  collect: async () => ({ error: null, focus: computeFocus({ sessions: { workSessions: work, focusBlocks: blocks },
    recent: { recent: { summary: { focusScore: 64, averageAttentionSpanSeconds: 142 } } }, shield, now: Date.now() }) }),
  arm: async () => {}, cancel: async () => {},
};

// ---- Run ----------------------------------------------------------------------
let settings = { ...DEFAULT_SETTINGS, away: true, approveWaitSec: 90 };
const app = createApp({ root: ROOT, token: TOKEN, refreshSeconds: 300, actions: DEFAULT_ACTIONS, macro: { pages: [FOCUS_MACRO_PAGE, ...DEFAULT_MACRO.pages] } }, {
  tokens: () => usage.collect(),
  ikuna, tickers, integrations, posthog, posthogService,
  settingsStore: { get: () => settings, set: (s) => (settings = s) },
  system: async () => ({ host: 'demo-mac', battery: { percent: 84, charging: true }, load: 3.2, cpus: 10, memUsedPct: 71, uptimeSec: 412000 }),
  // Buttons only log in demo mode; nothing runs on your machine.
  run: async (cmd, a) => {
    if (/tailscale/i.test(cmd)) throw new Error('not in demo');
    console.log('[demo] would run:', cmd, (a || []).join(' ')); return { stdout: '', stderr: '' }; },
  log: () => {},
});
await app.listen(PORT, HOST);

const A = app.agents;
A.handleClaude({ session_id: 's1', cwd: '/Users/demo/code/marketing-site', hook_event_name: 'UserPromptSubmit', prompt: 'x' });
A.handleClaude({ session_id: 's1', cwd: '/Users/demo/code/marketing-site', hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: 'src/pages/blog/[slug].astro' } });
A.handleCodex({ type: 'agent-turn-complete', 'thread-id': 'c1', cwd: '/Users/demo/code/desktop-app', 'last-assistant-message': 'Refactored the window restore tests; all 212 pass.' });
if (!focusMode) A.permission({ session_id: 's2', cwd: '/Users/demo/code/api-server', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run db:migrate' } }).catch(() => {});
await app.refreshFocus();

const cleanup = () => { try { fs.rmSync(home, { recursive: true, force: true }); } catch {} process.exit(0); };
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
console.log(`Spareglass demo running with made-up data:
  phone  http://localhost:${PORT}/?t=${TOKEN}
  TV     http://localhost:${PORT}/?t=${TOKEN}&mode=tv
Add --lan to open it from other devices. Ctrl+C to stop.`);
