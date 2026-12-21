import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentHub } from '../src/agents.js';
import { HarnessRegistry } from '../src/harnesses.js';
import { PairingManager, isAllowedOrigin, isLoopback } from '../src/pairing.js';
import { createApp } from '../src/app.js';
import { DEFAULT_SETTINGS, JsonStore } from '../src/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function memSettings(init = {}) {
  let d = { ...DEFAULT_SETTINGS, ...init };
  return { get: () => d, set: (x) => { d = x; return d; } };
}

test('Origin and loopback helpers reject foreign origins and recognize loopback', () => {
  assert.equal(isAllowedOrigin(undefined, 'localhost:8787'), true);
  assert.equal(isAllowedOrigin('null', 'localhost:8787'), true);
  assert.equal(isAllowedOrigin('http://localhost:8787', 'localhost:8787'), true);
  assert.equal(isAllowedOrigin('https://evil.example', 'localhost:8787'), false);
  assert.equal(isLoopback('127.0.0.1'), true);
  assert.equal(isLoopback('::1'), true);
  assert.equal(isLoopback('::ffff:127.0.0.1'), true);
  assert.equal(isLoopback('192.168.1.42'), false);
});

test('device identity binding rejects mismatched or missing device keys', () => {
  const pm = new PairingManager({ masterToken: 'host' });
  const c = pm.createPairingCode({ name: 'Bound phone', scope: 'act' });
  const { token } = pm.claimPairingCode(c.code, { deviceKey: 'cert-fp-abc123' });

  assert.equal(pm.authenticate(token), null);
  assert.equal(pm.authenticate(token, { deviceKey: 'wrong-fp' }), null);
  const ok = pm.authenticate(token, { deviceKey: 'cert-fp-abc123' });
  assert.equal(ok.scope, 'act');
  assert.equal(ok.deviceBound, true);
});

test('crash restore lists interrupted sessions without auto-resuming, and resume restores in original slot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-restore-'));
  try {
    const file = path.join(dir, 'agents.json');
    const events = { send: () => {}, alert: () => {} };
    const settings = () => ({ ...DEFAULT_SETTINGS });

    const h1 = new AgentHub({ settings, events, store: new JsonStore(file, { sessions: {} }) });
    h1.handleClaude({ session_id: 's-lost', cwd: '/repo/api', hook_event_name: 'UserPromptSubmit', prompt: 'migrate db' });
    assert.equal(h1.get('claude:s-lost').slot, 0);

    // Restart: previously working session is listed as lost (not auto-resumed)
    const h2 = new AgentHub({ settings, events, store: new JsonStore(file, { sessions: {} }) });
    assert.equal(h2.listLost().length, 1);
    assert.equal(h2.listLost()[0].slot, 0);
    assert.equal(h2.get('claude:s-lost').status, 'idle');

    h2.markResumed('claude:s-lost');
    assert.equal(h2.listLost().length, 0);
    assert.equal(h2.get('claude:s-lost').status, 'working');
    assert.equal(h2.get('claude:s-lost').slot, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 4 HTTP: foreign Origin 403, resume, prompt & queue (admin-only, never drains over pending)', async () => {
  const calls = [];
  const harnesses = new HarnessRegistry({
    adapters: [{
      id: 'claude', name: 'Claude Code', readOnly: false,
      capabilities: { read: true, answer: true, interrupt: true, stop: true, focus: true, resume: true, prompt: true },
      async focus() { return { ok: true }; },
      async interrupt() { return { ok: true }; },
      async stop() { return { ok: true }; },
      async resume(s) { calls.push(['resume', s.id, s.cwd]); return { ok: true }; },
      async sendPrompt(s, text) { calls.push(['prompt', s.id, text]); return { ok: true }; },
    }],
  });

  const config = { root: ROOT, token: 'admin-tok', refreshSeconds: 300, port: 0, host: '127.0.0.1', actions: [] };
  const app = createApp(config, {
    ikuna: null,
    agentStore: null,
    pairingStore: null,
    harnesses,
    settingsStore: memSettings({ away: true, approveWaitSec: 30 }),
    tickers: { results: [], refresh: async () => [] },
    posthog: async () => ({ configured: false, projects: [] }),
    tokens: async () => null,
    system: async () => ({ host: 'box' }),
    run: async () => ({ stdout: '' }),
    log: () => {},
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const adminH = { 'X-Spareglass-Token': 'admin-tok', 'Content-Type': 'application/json' };
  try {
    // Foreign Origin rejected with 403
    assert.equal((await fetch(base + '/api/data', { headers: { ...adminH, Origin: 'https://evil.example' } })).status, 403);

    // Pair an act-only phone: cannot send admin prompts (403)
    const c = await (await fetch(base + '/api/screens/pair', { method: 'POST', headers: adminH, body: JSON.stringify({ name: 'Phone', scope: 'act' }) })).json();
    const { token: phoneTok } = await (await fetch(base + '/api/pair/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: c.code }) })).json();
    const phoneH = { 'X-Spareglass-Token': phoneTok, 'Content-Type': 'application/json' };

    // Idle session: admin sends prompt immediately
    app.agents.handleClaude({ session_id: 'p1', cwd: '/repo/app', hook_event_name: 'SessionStart' });
    assert.equal((await fetch(base + '/api/agents/claude%3Ap1/prompt', { method: 'POST', headers: phoneH, body: JSON.stringify({ prompt: 'hi' }) })).status, 403);

    const sent = await (await fetch(base + '/api/agents/claude%3Ap1/prompt', { method: 'POST', headers: adminH, body: JSON.stringify({ prompt: 'run lint' }) })).json();
    assert.equal(sent.queued, false);
    assert.equal(app.agents.get('claude:p1').status, 'working');

    // Working session: next prompt is queued (max 1)
    const q1 = await (await fetch(base + '/api/agents/claude%3Ap1/prompt', { method: 'POST', headers: adminH, body: JSON.stringify({ prompt: 'then build' }) })).json();
    assert.equal(q1.queued, true);
    assert.equal((await fetch(base + '/api/agents/claude%3Ap1/prompt', { method: 'POST', headers: adminH, body: JSON.stringify({ prompt: 'third' }) })).status, 409);

    // Cancel queued prompt
    assert.equal((await fetch(base + '/api/agents/claude%3Ap1/prompt/cancel', { method: 'POST', headers: adminH })).status, 200);
    assert.equal(app.agents.get('claude:p1').queuedPrompt, null);

    // Pending question blocks prompting (never auto-answers)
    const qP = app.agents.question({ session_id: 'p1', cwd: '/repo/app', question: 'Continue?' });
    assert.equal((await fetch(base + '/api/agents/claude%3Ap1/prompt', { method: 'POST', headers: adminH, body: JSON.stringify({ prompt: 'override' }) })).status, 409);
    app.agents.dismiss('claude:p1');
    await qP;

    // Resume route invokes harness resume
    app.agents.handleClaude({ session_id: 'r1', cwd: '/repo/app', hook_event_name: 'SessionStart' });
    assert.equal((await fetch(base + '/api/agents/claude%3Ar1/resume', { method: 'POST', headers: phoneH })).status, 200);

    assert.deepEqual(calls, [
      ['prompt', 'claude:p1', 'run lint'],
      ['resume', 'claude:r1', '/repo/app'],
    ]);
  } finally {
    await app.close();
  }
});
