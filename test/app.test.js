import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, safeEqual } from '../src/app.js';
import { spawn } from 'node:child_process';
import { createActions, resolveAction, keysScript, normalizeMacro } from '../src/actions.js';
import { DEFAULT_SETTINGS } from '../src/store.js';
import { parseBattery } from '../src/system.js';
import { parseEnv, deepMerge } from '../src/config.js';
import { launcherHtml } from '../tizen/build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function memSettings(init = {}) {
  let d = { ...DEFAULT_SETTINGS, ...init };
  return { get: () => d, set: (x) => { d = x; return d; } };
}

async function boot(overrides = {}, configOver = {}) {
  const ran = [];
  const config = { root: ROOT, token: 'secret', refreshSeconds: 300, port: 0, host: '127.0.0.1', actions: [], macro: { pages: [] }, ...configOver };
  const app = createApp(config, {
    ikuna: null,
    agentStore: null,
    pairingStore: null,
    settingsStore: memSettings(),
    tickers: { results: [{ id: 't', value: 1 }], refresh: async () => [] },
    posthog: async () => ({ configured: true, projects: [] }),
    tokens: async () => ({ today: { total: 7 } }),
    system: async () => ({ host: 'mac' }),
    actions: createActions([{ id: 'beep', label: 'Beep', type: 'exec', cmd: 'node', args: ['hi'] }], {
      run: async (cmd, args) => { ran.push([cmd, args]); }, cooldownMs: 0,
    }),
    log: () => {},
    ...overrides,
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  return { app, base, ran, port };
}

test('health is public, data requires the token', async () => {
  const { app, base } = await boot();
  try {
    assert.equal((await fetch(base + '/api/health')).status, 200);
    assert.equal((await fetch(base + '/api/data')).status, 401);
    assert.equal((await fetch(base + '/api/data?t=wrong')).status, 401);
    const r = await fetch(base + '/api/data', { headers: { 'X-Spareglass-Token': 'secret' } });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.tokens.today.total, 7);
    assert.equal(d.system.host, 'mac');
    assert.deepEqual(d.actions, [{ id: 'beep', label: 'Beep' }]);
    assert.ok(d.generatedAt);
  } finally { await app.close(); }
});

test('source failures are reported, not fatal', async () => {
  const { app, base } = await boot({ posthog: async () => { throw new Error('boom'); } });
  try {
    const d = await (await fetch(base + '/api/data?t=secret')).json();
    assert.equal(d.errors.posthog, 'boom');
    assert.equal(d.tokens.today.total, 7);
  } finally { await app.close(); }
});

test('actions run only when whitelisted and via POST', async () => {
  const { app, base, ran } = await boot();
  try {
    const h = { 'X-Spareglass-Token': 'secret' };
    assert.equal((await fetch(base + '/api/action/beep', { method: 'POST', headers: h })).status, 200);
    assert.deepEqual(ran, [['node', ['hi']]]);
    assert.equal((await fetch(base + '/api/action/rm-rf', { method: 'POST', headers: h })).status, 404);
    assert.equal((await fetch(base + '/api/action/beep', { headers: h })).status, 404);
    assert.equal((await fetch(base + '/api/action/beep', { method: 'POST' })).status, 401);
  } finally { await app.close(); }
});

test('static files are served and traversal is blocked', async () => {
  const { app, base } = await boot();
  try {
    const r = await fetch(base + '/');
    assert.equal(r.status, 200);
    assert.match(await r.text(), /<title>Spareglass<\/title>/);
    assert.equal((await fetch(base + '/app.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.notEqual((await fetch(base + '/%2e%2e/package.json')).status, 200);
    assert.equal((await fetch(base + '/missing.png')).status, 404);
  } finally { await app.close(); }
});

test('action cooldown and resolution', async () => {
  let t = 1000;
  const a = createActions([{ id: 'x', type: 'exec', cmd: 'true' }], { run: async () => {}, now: () => t, cooldownMs: 1500 });
  await a.run('x');
  await assert.rejects(a.run('x'), (e) => e.status === 429);
  t += 2000;
  await a.run('x');
  assert.deepEqual(resolveAction({ type: 'shortcut', value: 'Focus' }), ['shortcuts', ['run', 'Focus']]);
  assert.deepEqual(resolveAction({ type: 'open', args: ['-a', 'Ikuna'] }), ['open', ['-a', 'Ikuna']]);
  assert.throws(() => resolveAction({ type: 'shell' }), /unsupported/);
});

test('helpers: battery, env, merge, token compare, tizen launcher', () => {
  assert.deepEqual(parseBattery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t87%; charging; 0:40 remaining present: true"),
    { percent: 87, state: 'charging', charging: true });
  assert.equal(parseBattery("-InternalBattery-0\t41%; discharging; 3:10 remaining").charging, false);
  assert.equal(parseBattery('no battery'), null);
  assert.equal(keysScript('k', ['command', 'shift']), 'tell application "System Events" to keystroke "k" using {command down, shift down}');
  assert.equal(keysScript('return'), 'tell application "System Events" to key code 36');
  assert.equal(keysScript('a"b'), 'tell application "System Events" to keystroke "a\\"b"');
  assert.deepEqual(normalizeMacro({ pages: [{ buttons: [{ label: 'x' }, { id: 'y' }] }] })[0], { name: 'Page 1', buttons: [{ label: 'x', id: 'm0-0' }, { id: 'y' }] });
  assert.deepEqual(parseEnv('# c\nA=1\nexport B="two words"\nC=\'x\'\nbad'), { A: '1', B: 'two words', C: 'x' });
  assert.deepEqual(deepMerge({ a: { b: 1, c: 2 }, l: [1] }, { a: { c: 3 }, l: [9] }), { a: { b: 1, c: 3 }, l: [9] });
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual(undefined, 'abc'), false);
  const html = launcherHtml('http://10.0.0.5:8787/', 'tok en');
  assert.ok(html.includes('"http://10.0.0.5:8787/?mode=tv&t=tok%20en"'));
  assert.ok(html.includes('/api/health'));
});


const HOOK = path.join(ROOT, 'hooks', 'spareglass-hook.mjs');
function runHook(port, payload, args = []) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [HOOK, ...args], { env: { ...process.env, SPAREGLASS_TOKEN: 'secret', SPAREGLASS_PORT: String(port) } });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.on('exit', (code) => resolve({ code, out }));
    if (!args.length) { p.stdin.end(JSON.stringify(payload)); } else { p.stdin.end(); }
  });
}
async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); }
}

test('hook script feeds the Agent Watcher and Away mode approves from a screen', async () => {
  const { app, base, port } = await boot();
  const h = { 'X-Spareglass-Token': 'secret', 'Content-Type': 'application/json' };
  try {
    const r1 = await runHook(port, { session_id: 'abc', cwd: '/w/web-app', hook_event_name: 'UserPromptSubmit', prompt: 'ship it' });
    assert.deepEqual(r1, { code: 0, out: '' });
    let d = await (await fetch(base + '/api/data', { headers: h })).json();
    assert.equal(d.agents.sessions[0].status, 'working');
    assert.equal(d.agents.sessions[0].project, 'web-app');

    // Away mode off: the permission hook returns immediately with no output
    const r2 = await runHook(port, { session_id: 'abc', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } });
    assert.deepEqual(r2, { code: 0, out: '' });

    // Away mode on: the hook waits for a tap
    const s = await (await fetch(base + '/api/settings', { method: 'POST', headers: h, body: JSON.stringify({ away: true, approveWaitSec: 30, bogus: 1 }) })).json();
    assert.equal(s.away, true);
    assert.equal('bogus' in s, false);
    const pending = runHook(port, { session_id: 'abc', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm publish' } });
    const req = await waitFor(async () => {
      const x = await (await fetch(base + '/api/data', { headers: h })).json();
      const p = x.agents.sessions[0].pending;
      return p && p.remote ? p : null;
    });
    assert.equal(req.detail, 'npm publish');
    const dec = await fetch(base + '/api/agents/claude%3Aabc/decide', { method: 'POST', headers: h, body: JSON.stringify({ requestId: req.id, behavior: 'allow' }) });
    assert.equal(dec.status, 200);
    const r3 = await pending;
    assert.equal(r3.code, 0);
    assert.deepEqual(JSON.parse(r3.out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    const again = await fetch(base + '/api/agents/claude%3Aabc/decide', { method: 'POST', headers: h, body: JSON.stringify({ requestId: req.id, behavior: 'allow' }) });
    assert.equal(again.status, 409);

    // Codex notify
    await runHook(port, null, ['codex', JSON.stringify({ type: 'agent-turn-complete', 'thread-id': 't1', 'last-assistant-message': 'done!' })]);
    d = await (await fetch(base + '/api/data', { headers: h })).json();
    assert.ok(d.agents.sessions.some((x) => x.id === 'codex:t1' && x.status === 'done'));
    assert.ok(d.alerts.length >= 2);
  } finally { await app.close(); }
});

test('hook script is silent and harmless when Spareglass is down', async () => {
  const r = await runHook(1, { session_id: 'x', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} });
  assert.deepEqual(r, { code: 0, out: '' });
});

test('SSE stream pushes agent updates and alerts', async () => {
  const { app, base } = await boot();
  try {
    const res = await fetch(base + '/api/stream?t=secret');
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    const reader = res.body.getReader();
    await fetch(base + '/api/hooks/claude', { method: 'POST', headers: { 'X-Spareglass-Token': 'secret' }, body: JSON.stringify({ session_id: 'q', hook_event_name: 'Notification', message: 'needs input' }) });
    let text = '';
    const dec = new TextDecoder();
    while (!(text.includes('event: alert') && text.includes('event: agents'))) {
      const { value, done } = await reader.read();
      if (done) break;
      text += dec.decode(value);
    }
    assert.match(text, /needs input/);
    await reader.cancel();
  } finally { await app.close(); }
});

test('macro buttons are runnable but not listed as Mac actions; focus buttons use Ikuna', async () => {
  const calls = [];
  const ikuna = {
    client: null,
    isFocusing: () => false,
    collect: async () => ({ focus: { state: 'deep' }, error: null }),
    arm: async (m) => { calls.push(['arm', m]); },
    cancel: async () => { calls.push(['cancel']); },
  };
  const ran = [];
  const config = { root: ROOT, token: 'secret', refreshSeconds: 300, actions: [{ id: 'a1', label: 'A1', type: 'exec', cmd: 'true' }],
    macro: { pages: [{ name: 'Focus', buttons: [{ id: 'f25', label: 'Focus 25', type: 'focus', minutes: 25 }, { id: 'say', type: 'exec', cmd: 'say', args: ['hi'] }] }] } };
  const app = createApp(config, {
    ikuna, agentStore: null, pairingStore: null, settingsStore: memSettings(), tickers: { results: [], refresh: async () => [] }, run: async (c, a) => { ran.push([c, a]); return { stdout: '' }; },
    posthog: async () => ({ configured: false, projects: [] }), tokens: async () => null, system: async () => ({}), log: () => {},
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const h = { 'X-Spareglass-Token': 'secret' };
  try {
    const d = await (await fetch(base + '/api/data', { headers: h })).json();
    assert.deepEqual(d.actions.map((a) => a.id), ['a1']);
    assert.deepEqual(d.macro[0].buttons.map((b) => b.id), ['f25', 'say']);
    assert.equal(d.focus.focus.state, 'deep');
    assert.equal((await fetch(base + '/api/action/f25', { method: 'POST', headers: h })).status, 200);
    assert.equal((await fetch(base + '/api/action/say', { method: 'POST', headers: h })).status, 200);
    assert.deepEqual(calls, [['arm', 25]]);
    assert.deepEqual(ran.filter((r) => !/tailscale/i.test(r[0])), [['say', ['hi']]]);
    const r = await fetch(base + '/api/focus/stop', { method: 'POST', headers: h });
    assert.equal(r.status, 200);
    assert.deepEqual(calls[1], ['cancel']);
  } finally { await app.close(); }
});

test('manifest carries the token into the home-screen start URL only when it is valid', async () => {
  const { app, base } = await boot();
  try {
    const good = await (await fetch(base + '/manifest.webmanifest?t=secret&mode=tv&pages=macro,agents')).json();
    assert.equal(good.start_url, './?t=secret&mode=tv&pages=macro%2Cagents');
    assert.equal(good.display, 'fullscreen');
    const bad = await (await fetch(base + '/manifest.webmanifest?t=nope&mode=<script>')).json();
    assert.equal(bad.start_url, './');
    const res = await fetch(base + '/manifest.webmanifest');
    assert.equal(res.headers.get('content-type'), 'application/manifest+json');
  } finally { await app.close(); }
});

test('serveHttpsUrls finds the Tailscale Serve address that proxies to Spareglass', async () => {
  const { serveHttpsUrls } = await import('../src/app.js');
  const status = { TCP: { 443: { HTTPS: true } }, Web: {
    'mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8787' } } },
    'mac.tail1234.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } },
  } };
  assert.deepEqual(serveHttpsUrls(status, 8787), ['https://mac.tail1234.ts.net']);
  assert.deepEqual(serveHttpsUrls({}, 8787), []);
  assert.deepEqual(serveHttpsUrls({ Web: { 'h.ts.net:10000': { Handlers: { '/': { Proxy: 'http://localhost:8787/' } } } } }, 8787), ['https://h.ts.net:10000']);
});

test('screen errors are logged on the Mac, and the service worker is served', async () => {
  const lines = [];
  const { app, base } = await boot({ log: (...a) => lines.push(a.join(' ')) });
  try {
    const r = await fetch(base + '/api/client-error', { method: 'POST', headers: { 'X-Spareglass-Token': 'secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'x is undefined', ua: 'Android 10', stack: 'at render' }) });
    assert.equal(r.status, 200);
    assert.ok(lines.some((l) => l.includes('screen error: x is undefined') && l.includes('Android 10')));
    assert.equal((await fetch(base + '/api/client-error', { method: 'POST', body: '{}' })).status, 401);
    const sw = await fetch(base + '/sw.js');
    assert.equal(sw.status, 200);
    assert.match(sw.headers.get('content-type'), /javascript/);
  } finally { await app.close(); }
});

test('installed apps start signed in: the page puts the token in the manifest link and a cookie', async () => {
  const { readCookie } = await import('../src/app.js');
  assert.equal(readCookie('a=1; sg_t=abc%20d; b=2', 'sg_t'), 'abc d');
  assert.equal(readCookie('', 'sg_t'), null);
  const { app, base } = await boot();
  try {
    const r1 = await fetch(base + '/?t=secret&mode=tv');
    const html = await r1.text();
    assert.match(html, /href="manifest\.webmanifest\?t=secret&amp;mode=tv"/);
    assert.match(r1.headers.get('set-cookie'), /^sg_t=secret; Max-Age=31536000; Path=\/; SameSite=Lax/);

    const r2 = await fetch(base + '/', { headers: { Cookie: 'sg_t=secret' } });
    assert.match(await r2.text(), /manifest\.webmanifest\?t=secret"/, 'a launch without ?t= still gets the token from the cookie');

    const r3 = await fetch(base + '/?t=wrong', { headers: { Cookie: 'sg_t=nope' } });
    assert.match(await r3.text(), /href="manifest\.webmanifest"/);
    assert.equal(r3.headers.get('set-cookie'), null);

    const m = await (await fetch(base + '/manifest.webmanifest?t=secret&mode=tv')).json();
    assert.equal(m.start_url, './?t=secret&mode=tv');
  } finally { await app.close(); }
});

test('a paired screen token also starts signed in, until the screen is revoked', async () => {
  const { app, base } = await boot();
  try {
    const { code } = app.pairing.createPairingCode({ scope: 'view' });
    const { token, screen } = app.pairing.claimPairingCode(code);
    const r1 = await fetch(base + '/?t=' + token);
    assert.match(await r1.text(), new RegExp(`manifest\\.webmanifest\\?t=${token}"`));
    assert.match(r1.headers.get('set-cookie'), new RegExp(`^sg_t=${token};`));
    app.pairing.revokeScreen(screen.id);
    const r2 = await fetch(base + '/', { headers: { Cookie: 'sg_t=' + token } });
    assert.match(await r2.text(), /href="manifest\.webmanifest"/);
    assert.equal(r2.headers.get('set-cookie'), null);
  } finally { await app.close(); }
});

test('every screen gets the name, license and source link (AGPL section 13)', async () => {
  const { aboutInfo } = await import('../src/app.js');
  const a = aboutInfo(ROOT);
  assert.equal(a.license, 'AGPL-3.0-only');
  assert.equal(a.source, 'https://github.com/RobertoHanas/spareglass');
  assert.equal(aboutInfo(ROOT, 'https://example.com/my-fork').source, 'https://example.com/my-fork');
  const { app, base } = await boot();
  try {
    const d = await (await fetch(base + '/api/data', { headers: { 'X-Spareglass-Token': 'secret' } })).json();
    assert.equal(d.about.name, 'Spareglass');
    assert.equal(d.about.license, 'AGPL-3.0-only');
  } finally { await app.close(); }
});

test('live agent updates keep the metrics from the logs', async () => {
  const app = createApp({ root: ROOT, token: 'secret', refreshSeconds: 300, actions: [] }, {
    ikuna: null, agentStore: null, pairingStore: null,
    tickers: { results: [], refresh: async () => [] }, posthog: async () => ({ configured: false, projects: [] }),
    tokens: async () => ({ sessions: [{ id: 'claude:s1', source: 'claude', cwd: '/x/app', contextPct: 42, tokens: 1000 }] }),
  });
  try {
    await app.refresh();
    const sent = [];
    app.events.send = (type, data) => sent.push([type, data]);
    app.agents.handleClaude({ session_id: 's1', cwd: '/x/app', hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    const [, data] = sent.filter(([type]) => type === 'agents').pop();
    assert.equal(data.sessions[0].contextPct, 42);
    assert.equal(data.needsYou[0].tokens, 1000);
  } finally { app.events.close(); }
});
