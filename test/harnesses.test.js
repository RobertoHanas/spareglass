import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HarnessRegistry, focusTerminalScript } from '../src/harnesses.js';
import { createPlatform } from '../src/platform.js';
import { createApp } from '../src/app.js';
import { DEFAULT_SETTINGS } from '../src/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function memSettings(init = {}) {
  let d = { ...DEFAULT_SETTINGS, ...init };
  return { get: () => d, set: (x) => { d = x; return d; } };
}

test('HarnessRegistry exposes capabilities, supports fake adapters, and blocks read-only control', async () => {
  const calls = [];
  const reg = new HarnessRegistry({
    plat: createPlatform({ platform: 'darwin' }),
    run: async (cmd, args) => { calls.push([cmd, args]); return { stdout: '' }; },
  });
  const list = reg.list();
  assert.equal(list.find((h) => h.id === 'claude').readOnly, false);
  assert.equal(list.find((h) => h.id === 'cursor').readOnly, true);

  await assert.rejects(reg.interrupt({ source: 'cursor' }), (e) => e.status === 501 && /read-only/.test(e.message));
  await assert.rejects(reg.stop({ source: 'grok' }), (e) => e.status === 501 && /read-only/.test(e.message));

  assert.match(focusTerminalScript('iTerm', '/Users/me/code/spareglass'), /tell application "iTerm"/);
  assert.match(focusTerminalScript('Terminal', '/Users/me/code/spareglass'), /tell application "Terminal"/);

  // Register a fake harness adapter
  const fakeCalls = [];
  reg.register({
    id: 'fake', name: 'FakeTool', readOnly: false,
    capabilities: { read: true, answer: true, interrupt: true, stop: true, focus: true },
    async focus(s, t) { fakeCalls.push(['focus', s.id, t]); return { ok: true }; },
    async interrupt(s) { fakeCalls.push(['interrupt', s.id]); return { ok: true }; },
    async stop(s) { fakeCalls.push(['stop', s.id]); return { ok: true }; },
  });
  await reg.interrupt({ id: 'fake:1', source: 'fake' });
  await reg.stop({ id: 'fake:1', source: 'fake' });
  await reg.focus({ id: 'fake:1', source: 'fake' }, 'app');
  assert.deepEqual(fakeCalls, [['interrupt', 'fake:1'], ['stop', 'fake:1'], ['focus', 'fake:1', 'app']]);
});

test('Phase 3 routes: subagent list, interrupt, stop with confirm, focus clears unseen, hide until state change', async () => {
  const fakeActions = [];
  const harnesses = new HarnessRegistry({
    adapters: [{
      id: 'claude', name: 'Claude Code', readOnly: false,
      capabilities: { read: true, answer: true, interrupt: true, stop: true, focus: true },
      async focus(s, t) { fakeActions.push(['focus', s.id, t]); return { ok: true }; },
      async interrupt(s) { fakeActions.push(['interrupt', s.id]); return { ok: true }; },
      async stop(s) { fakeActions.push(['stop', s.id]); return { ok: true }; },
    }],
  });

  const config = { root: ROOT, token: 'admin-tok', refreshSeconds: 300, port: 0, host: '127.0.0.1', actions: [] };
  const app = createApp(config, {
    ikuna: null,
    agentStore: null,
    pairingStore: null,
    harnesses,
    settingsStore: memSettings(),
    tickers: { results: [], refresh: async () => [] },
    posthog: async () => ({ configured: false, projects: [] }),
    tokens: async () => null,
    system: async () => ({ host: 'box' }),
    run: async () => ({ stdout: '' }),
    log: () => {},
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const h = { 'X-Spareglass-Token': 'admin-tok', 'Content-Type': 'application/json' };
  try {
    // Subagents detail list
    app.agents.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'UserPromptSubmit', prompt: 'build' });
    app.agents.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'SubagentStart', agent_id: 'sub1', agent_type: 'research' });
    assert.equal(app.agents.get('claude:s1').subagentList.length, 1);
    assert.equal(app.agents.get('claude:s1').subagentList[0].type, 'research');

    // Hide tile until state changes
    assert.equal((await fetch(base + '/api/agents/claude%3As1/hide', { method: 'POST', headers: h })).status, 200);
    assert.equal(app.agents.needsYou().some((s) => s.id === 'claude:s1'), false);
    // State change unhides automatically
    app.agents.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'SubagentStop', agent_id: 'sub1' });
    app.agents.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'Stop' });
    assert.equal(app.agents.needsYou().some((s) => s.id === 'claude:s1' && s.unseen), true);

    // Open focuses via harness and clears unseen
    assert.equal((await fetch(base + '/api/agents/claude%3As1/open', { method: 'POST', headers: h, body: JSON.stringify({ target: 'app' }) })).status, 200);
    assert.equal(app.agents.get('claude:s1').unseen, false);

    // Interrupt (Esc)
    app.agents.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'UserPromptSubmit', prompt: 'run' });
    assert.equal((await fetch(base + '/api/agents/claude%3As1/interrupt', { method: 'POST', headers: h })).status, 200);
    assert.equal(app.agents.get('claude:s1').status, 'idle');

    // Stop requires confirm: true
    assert.equal((await fetch(base + '/api/agents/claude%3As1/stop', { method: 'POST', headers: h, body: JSON.stringify({}) })).status, 400);
    assert.equal((await fetch(base + '/api/agents/claude%3As1/stop', { method: 'POST', headers: h, body: JSON.stringify({ confirm: true }) })).status, 200);
    assert.equal(app.agents.get('claude:s1').status, 'ended');

    assert.deepEqual(fakeActions, [
      ['focus', 'claude:s1', 'app'],
      ['interrupt', 'claude:s1'],
      ['stop', 'claude:s1'],
    ]);
  } finally {
    await app.close();
  }
});

const MAC = createPlatform({ platform: 'darwin' });
const SES = { id: 'claude:s1', source: 'claude', cwd: '/x/app' };
function scripted(answer) {
  const calls = [];
  const reg = new HarnessRegistry({
    plat: MAC,
    run: async (cmd, args) => { calls.push(args[1]); if (answer instanceof Error) throw answer; return { stdout: answer + '\n' }; },
  });
  return { reg, calls };
}

test('nothing is typed unless the session tab was found: not found, ambiguous, or a failing script give 409', async () => {
  for (const answer of ['not_found', 'ambiguous', new Error('boom')]) {
    const { reg, calls } = scripted(answer);
    for (const op of [() => reg.interrupt(SES, {}), () => reg.stop(SES, {}), () => reg.sendPrompt(SES, 'hi', {})]) {
      await assert.rejects(op, (e) => e.status === 409);
    }
    assert.equal(calls.length, 3, 'one find-and-send script each, no separate keystrokes');
  }
});

test('input goes to the matched tab: exact path in iTerm, exact title in Terminal', async () => {
  const { reg, calls } = scripted('found');
  await reg.sendPrompt(SES, 'run "tests"\nnow', {});
  assert.match(calls[0], /if p is "\/x\/app" then/);
  assert.doesNotMatch(calls[0], /contains|System Events/);
  assert.match(calls[0], /tell s to write text "run \\"tests\\" now" newline NO/);
  assert.match(calls[0], /\(count of hits\) > 1 then return "ambiguous"/);
  await reg.interrupt(SES, { agentApp: 'Terminal' });
  assert.doesNotMatch(calls[1], /contains/);
  assert.ok(calls[1].indexOf('return "not_found"') < calls[1].indexOf('key code 53'));
});

test('sessions without a folder, unknown terminals and Codex are refused without running anything', async () => {
  const { reg, calls } = scripted('found');
  await assert.rejects(reg.stop({ source: 'claude', cwd: null }, {}), (e) => e.status === 409);
  await assert.rejects(reg.stop(SES, { agentApp: 'Ghostty' }), (e) => e.status === 409);
  await assert.rejects(reg.sendPrompt({ source: 'codex', cwd: '/x/y' }, 'hi', {}), (e) => e.status === 409);
  assert.equal(calls.length, 0);
  const codex = reg.list().find((h) => h.id === 'codex').capabilities;
  assert.deepEqual([codex.interrupt, codex.stop, codex.prompt], [false, false, false]);
});

test('a refused send leaves the session and the audit log untouched', async () => {
  const { reg } = scripted('not_found');
  const app = createApp({ root: ROOT, token: 'admin-tok', refreshSeconds: 300, port: 0, host: '127.0.0.1', actions: [] }, {
    ikuna: null, agentStore: null, pairingStore: null, harnesses: reg, settingsStore: memSettings(),
    tickers: { results: [], refresh: async () => [] }, posthog: async () => ({ configured: false, projects: [] }),
    tokens: async () => null, system: async () => ({}), run: async () => ({ stdout: '' }), log: () => {},
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const post = (p, body) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'X-Spareglass-Token': 'admin-tok' }, body: JSON.stringify(body || {}) });
  try {
    app.agents.handleClaude({ session_id: 's1', cwd: '/x/app', hook_event_name: 'SessionStart' });
    assert.equal((await post('/api/agents/claude%3As1/prompt', { prompt: 'rm old files' })).status, 409);
    assert.equal((await post('/api/agents/claude%3As1/stop', { confirm: true })).status, 409);
    assert.equal((await post('/api/agents/claude%3As1/interrupt')).status, 409);
    assert.equal(app.agents.get('claude:s1').status, 'idle');
    assert.deepEqual(app.pairing.auditLog(10), []);
    app.agents.handleCodex({ type: 'agent-turn-complete', 'thread-id': 'c1', cwd: '/x/y' });
    assert.equal((await post('/api/agents/codex%3Ac1/prompt', { prompt: 'hi' })).status, 409);
  } finally { await app.close(); }
});

async function queueApp(answer) {
  const { reg, calls } = scripted(answer);
  const app = createApp({ root: ROOT, token: 'admin-tok', refreshSeconds: 300, port: 0, host: '127.0.0.1', actions: [] }, {
    ikuna: null, agentStore: null, pairingStore: null, harnesses: reg, settingsStore: memSettings(),
    tickers: { results: [], refresh: async () => [] }, posthog: async () => ({ configured: false, projects: [] }),
    tokens: async () => null, system: async () => ({}), run: async () => ({ stdout: '' }), log: () => {},
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const hook = (e) => app.agents.handleClaude({ session_id: 's1', cwd: '/x/app', ...e });
  hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' });
  await fetch(`http://127.0.0.1:${port}/api/agents/claude%3As1/prompt`, { method: 'POST', headers: { 'X-Spareglass-Token': 'admin-tok' }, body: JSON.stringify({ prompt: 'run the tests' }) });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return { app, calls, hook, settle, session: () => app.agents.get('claude:s1') };
}

test('a queued prompt is sent once when the turn ends, not while subagents run', async () => {
  const t = await queueApp('found');
  try {
    t.hook({ hook_event_name: 'SubagentStart', agent_id: 'a1' });
    t.hook({ hook_event_name: 'Stop' });
    await t.settle();
    assert.equal(t.calls.length, 0);
    t.hook({ hook_event_name: 'SubagentStop', agent_id: 'a1' });
    t.hook({ hook_event_name: 'Stop' });
    t.hook({ hook_event_name: 'Stop' });
    await t.settle();
    assert.equal(t.calls.length, 1);
    assert.equal(t.session().queuedPrompt, null);
    assert.equal(t.session().status, 'working');
    assert.equal(t.app.pairing.auditLog(1)[0].action, 'agent.queue.sent');
  } finally { await t.app.close(); }
});

test('a queued prompt that cannot be sent stays queued with the reason and is not retried', async () => {
  const t = await queueApp('not_found');
  try {
    t.hook({ hook_event_name: 'Stop' });
    await t.settle();
    t.hook({ hook_event_name: 'Stop' });
    await t.settle();
    assert.equal(t.calls.length, 1);
    assert.equal(t.session().queuedPrompt.text, 'run the tests');
    assert.match(t.session().queuedPrompt.error, /No iTerm tab/);
    assert.equal(t.app.pairing.auditLog(1)[0].action, 'agent.queue.failed');
  } finally { await t.app.close(); }
});

test('ended and lost sessions get nothing typed', async () => {
  const { reg, calls } = scripted('found');
  for (const gone of [{ ...SES, status: 'ended' }, { ...SES, status: 'idle', lost: true }]) {
    for (const op of [() => reg.interrupt(gone, {}), () => reg.stop(gone, {}), () => reg.sendPrompt(gone, 'ls', {})]) {
      await assert.rejects(op, (e) => e.status === 409);
    }
  }
  assert.equal(calls.length, 0);
});

test('a tab that only runs a shell is refused, and does not count towards ambiguity', async () => {
  const shell = scripted('no_agent');
  await assert.rejects(shell.reg.sendPrompt(SES, 'ls', {}), (e) => e.status === 409 && e.message === 'that tab is not running an agent, so nothing was sent');
  for (const [app, probe] of [['iTerm', 'variable named "jobName"'], ['Terminal', 'processes of t']]) {
    const script = focusTerminalScript(app, '/x/app', { text: 'hi' });
    assert.ok(script.includes(probe));
    for (const n of ['""', '"login"', '"-zsh"', '"zsh"', '"bash"', '"fish"', '"sh"', '"tcsh"']) assert.ok(script.includes(n), n);
    // The check filters the hits, before they are counted and typed into.
    assert.ok(script.indexOf(probe) < script.indexOf('set end of hits'));
    assert.ok(script.indexOf('set end of hits') < script.indexOf('> 1 then return "ambiguous"'));
    assert.ok(script.includes('if shellOnly then return "no_agent"'));
    assert.ok(!focusTerminalScript(app, '/x/app').includes(probe), 'focusing needs no agent');
  }
});

test('a hook event shows a lost session is alive again', () => {
  const app = createApp({ root: ROOT, token: 't', actions: [] }, { ikuna: null, agentStore: null, pairingStore: null, settingsStore: memSettings() });
  app.agents.upsert('claude:s1', { source: 'claude', cwd: '/x/app', lost: true });
  app.agents.handleClaude({ session_id: 's1', cwd: '/x/app', hook_event_name: 'PreToolUse', tool_name: 'Read' });
  assert.equal(app.agents.get('claude:s1').lost, false);
  app.events.close();
});
