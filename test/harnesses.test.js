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
    app.agents.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'SubagentStart', subagent_id: 'sub1', agent_type: 'research', description: 'Scan CSS' });
    assert.equal(app.agents.get('claude:s1').subagentList.length, 1);
    assert.equal(app.agents.get('claude:s1').subagentList[0].task, 'Scan CSS');

    // Hide tile until state changes
    assert.equal((await fetch(base + '/api/agents/claude%3As1/hide', { method: 'POST', headers: h })).status, 200);
    assert.equal(app.agents.needsYou().some((s) => s.id === 'claude:s1'), false);
    // State change unhides automatically
    app.agents.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'SubagentStop', subagent_id: 'sub1' });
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
