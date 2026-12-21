import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PairingManager, scopeAllows } from '../src/pairing.js';
import { createApp } from '../src/app.js';
import { DEFAULT_SETTINGS, JsonStore } from '../src/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function memSettings(init = {}) {
  let d = { ...DEFAULT_SETTINGS, ...init };
  return { get: () => d, set: (x) => { d = x; return d; } };
}

test('scopeAllows enforces view < act < admin hierarchy', () => {
  assert.equal(scopeAllows('view', 'view'), true);
  assert.equal(scopeAllows('view', 'act'), false);
  assert.equal(scopeAllows('view', 'admin'), false);
  assert.equal(scopeAllows('act', 'view'), true);
  assert.equal(scopeAllows('act', 'act'), true);
  assert.equal(scopeAllows('act', 'admin'), false);
  assert.equal(scopeAllows('admin', 'admin'), true);
});

test('PairingManager issues one-time codes, hashes tokens at rest, revokes, and audits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-pair-'));
  try {
    const file = path.join(dir, 'screens.json');
    let t = 1_000_000;
    const pm = new PairingManager({ store: new JsonStore(file, { screens: [], audit: [] }), masterToken: 'host-secret', now: () => t });

    assert.equal(pm.authenticate('host-secret').scope, 'admin');
    assert.equal(pm.authenticate('wrong'), null);

    const code = pm.createPairingCode({ name: 'Wall TV', scope: 'view', ttlSec: 120 });
    assert.match(code.code, /^\d{6}$/);

    const claimed = pm.claimPairingCode(code.code);
    assert.equal(claimed.screen.scope, 'view');
    assert.equal(claimed.screen.name, 'Wall TV');
    assert.match(claimed.token, /^spg_/);

    // Code is one-time only
    assert.throws(() => pm.claimPairingCode(code.code), (e) => e.status === 400);

    // Raw token is never persisted to disk
    const disk = fs.readFileSync(file, 'utf8');
    assert.equal(disk.includes(claimed.token), false);

    // Token authenticates with view scope
    const auth = pm.authenticate(claimed.token);
    assert.equal(auth.scope, 'view');
    assert.equal(auth.name, 'Wall TV');

    // Revoking immediately invalidates token and logs audit
    pm.revokeScreen(claimed.screen.id, { id: 'master', name: 'Host token', scope: 'admin' });
    assert.equal(pm.authenticate(claimed.token), null);
    assert.ok(pm.auditLog().some((e) => e.action === 'screen.revoked'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server enforces view / act / admin scopes and prompt-id conflict check on answer', async () => {
  const config = { root: ROOT, token: 'admin-tok', refreshSeconds: 300, port: 0, host: '127.0.0.1', actions: [] };
  const app = createApp(config, {
    ikuna: null,
    agentStore: null,
    pairingStore: null,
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
    // Pair a view-only TV and an act-scoped desk phone
    const tvCode = await (await fetch(base + '/api/screens/pair', { method: 'POST', headers: adminH, body: JSON.stringify({ name: 'Wall TV', scope: 'view' }) })).json();
    const tvClaim = await (await fetch(base + '/api/pair/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: tvCode.code }) })).json();
    const tvH = { 'X-Spareglass-Token': tvClaim.token, 'Content-Type': 'application/json' };

    const phoneCode = await (await fetch(base + '/api/screens/pair', { method: 'POST', headers: adminH, body: JSON.stringify({ name: 'Desk phone', scope: 'act' }) })).json();
    const phoneClaim = await (await fetch(base + '/api/pair/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: phoneCode.code }) })).json();
    const phoneH = { 'X-Spareglass-Token': phoneClaim.token, 'Content-Type': 'application/json' };

    // TV can read /api/data and sees scope: 'view', but cannot act or change settings
    const tvData = await (await fetch(base + '/api/data', { headers: tvH })).json();
    assert.equal(tvData.auth.scope, 'view');
    assert.equal((await fetch(base + '/api/settings', { method: 'POST', headers: tvH, body: JSON.stringify({ away: false }) })).status, 403);
    assert.equal((await fetch(base + '/api/screens', { headers: tvH })).status, 403);

    // Phone cannot access admin endpoints
    assert.equal((await fetch(base + '/api/settings', { method: 'POST', headers: phoneH, body: JSON.stringify({ away: false }) })).status, 403);
    assert.equal((await fetch(base + '/api/screens', { headers: phoneH })).status, 403);

    // Ask a question from an agent; TV is blocked (403), stale promptId is 409, valid phone answer resolves & audits
    const qPromise = app.agents.question({
      session_id: 'q1', cwd: '/repo/app', question: 'Deploy to staging?', options: ['Yes', 'No'],
    });
    const promptId = app.agents.get('claude:q1').pending.id;

    assert.equal((await fetch(base + '/api/agents/claude%3Aq1/answer', {
      method: 'POST', headers: tvH, body: JSON.stringify({ promptId, answer: 'Yes' }),
    })).status, 403);

    assert.equal((await fetch(base + '/api/agents/claude%3Aq1/answer', {
      method: 'POST', headers: phoneH, body: JSON.stringify({ promptId: 'stale-id', answer: 'Yes' }),
    })).status, 409);

    const okRes = await fetch(base + '/api/agents/claude%3Aq1/answer', {
      method: 'POST', headers: phoneH, body: JSON.stringify({ promptId, answer: 'Yes' }),
    });
    assert.equal(okRes.status, 200);
    assert.deepEqual(await qPromise, { answer: 'Yes' });

    // Audit log records who answered what
    const screens = await (await fetch(base + '/api/screens', { headers: adminH })).json();
    assert.ok(screens.audit.some((e) => e.action === 'agent.answer' && e.screenName === 'Desk phone' && e.detail === 'Yes'));
  } finally {
    await app.close();
  }
});
