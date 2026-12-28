import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpStdioClient, computeFocus, IkunaSource } from '../src/ikuna.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-mcp.mjs');
const NOW = Date.parse('2026-12-19T10:00:00Z');
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const MIN = 60000;

test('MCP stdio client: handshake, text and structured results, errors', async () => {
  const c = new McpStdioClient({ command: process.execPath, args: [FAKE], timeoutMs: 5000 });
  try {
    const r = await c.callTool('echo', { a: 1 });
    assert.deepEqual(r, { got: { a: 1 }, client: 'spareglass' });
    assert.deepEqual(await c.callTool('structured'), { ok: 1 });
    await assert.rejects(c.callTool('needs_ok'), /AI Connections/);
    await assert.rejects(c.callTool('boom'), /not running/);
    await assert.rejects(c.callTool('die'), /bridge gone/);
    // restarts after the helper died
    assert.deepEqual((await c.callTool('echo', {})).got, {});
  } finally {
    c.close();
  }
});

test('MCP client reports a missing command', async () => {
  const c = new McpStdioClient({ command: '/nonexistent/helper', timeoutMs: 2000 });
  await assert.rejects(c.callTool('echo'), /cannot start|exited/);
  c.close();
});

function sessions(list, blocks = []) {
  return {
    workSessions: list.map(([startAgo, endAgo, category, app]) => ({ startedAt: iso(startAgo), endedAt: iso(endAgo), category, primaryApplication: app, activeSeconds: (startAgo - endAgo) / 1000 })),
    focusBlocks: blocks.map(([startAgo, endAgo]) => ({ startedAt: iso(startAgo), endedAt: iso(endAgo), activeSeconds: (startAgo - endAgo) / 1000, primaryApplication: 'Antigravity' })),
  };
}

test('focus state: working, drifting, deep, break, away', () => {
  const recent = { recent: { summary: { focusScore: 61, averageAttentionSpanSeconds: 72.4 } } };
  let f = computeFocus({ sessions: sessions([[20 * MIN, 0.5 * MIN, 'development', 'Antigravity']]), recent, now: NOW });
  assert.equal(f.state, 'working');
  assert.equal(f.current.app, 'Antigravity');
  assert.equal(f.focusScore, 61);
  assert.equal(f.attentionSpanSec, 72);

  const hop = [];
  for (let i = 10; i > 0; i--) hop.push([i * MIN, (i - 1) * MIN + 1000, i % 2 ? 'browse' : 'development', 'x']);
  f = computeFocus({ sessions: sessions(hop), recent, now: NOW, driftSwitches: 8 });
  assert.equal(f.state, 'drifting');
  assert.equal(f.switches15, 9);

  f = computeFocus({ sessions: sessions([[40 * MIN, 0, 'development', 'a']], [[40 * MIN, 1 * MIN]]), recent, now: NOW });
  assert.equal(f.state, 'deep');
  assert.equal(f.deepTodaySec, 39 * 60);

  f = computeFocus({ sessions: sessions([[30 * MIN, 8 * MIN, 'development', 'a']]), recent, now: NOW });
  assert.equal(f.state, 'break');
  f = computeFocus({ sessions: sessions([[90 * MIN, 60 * MIN, 'development', 'a']]), recent, now: NOW });
  assert.equal(f.state, 'away');
  f = computeFocus({ sessions: { workSessions: [], focusBlocks: [] }, recent: null, now: NOW });
  assert.equal(f.state, 'away');
  assert.equal(f.focusScore, null);
});

test('an armed shield means deep, or drifting on entertainment', () => {
  const shield = { startedAt: NOW - 10 * MIN, endsAt: NOW + 40 * MIN, minutes: 50 };
  let f = computeFocus({ sessions: sessions([[10 * MIN, 0, 'development', 'a']]), shield, now: NOW });
  assert.equal(f.state, 'deep');
  assert.equal(f.shield.minutes, 50);
  f = computeFocus({ sessions: sessions([[2 * MIN, 0, 'entertainment', 'YouTube']]), shield, now: NOW });
  assert.equal(f.state, 'drifting');
  f = computeFocus({ sessions: sessions([[10 * MIN, 0, 'development', 'a']]), shield: { ...shield, endsAt: NOW - 1 }, now: NOW });
  assert.equal(f.shield, null);
});

test('IkunaSource arms and cancels the shield with proper metadata', async () => {
  const calls = [];
  const client = {
    callTool: async (name, args) => {
      calls.push([name, args]);
      if (name === 'get_sessions') return sessions([[5 * MIN, 0, 'development', 'a']]);
      if (name === 'get_recent_activity') return { recent: { summary: { focusScore: 50 } } };
      return { ok: true };
    },
  };
  const src = new IkunaSource({ client, now: () => NOW });
  let r = await src.arm(500);
  const arm = calls.find((c) => c[0] === 'arm_focus_shield')[1];
  assert.equal(arm.durationMinutes, 240, 'clamped to Ikuna max');
  assert.equal(arm.metadata.confirmed, true);
  assert.match(arm.metadata.requestID, /^[0-9a-f-]{36}$/);
  assert.equal(r.focus.state, 'deep');
  assert.equal(src.isFocusing(), true);
  r = await src.cancel();
  assert.ok(calls.some((c) => c[0] === 'cancel_focus_shield'));
  assert.equal(r.focus.shield, null);
  const getSessions = calls.find((c) => c[0] === 'get_sessions')[1];
  assert.match(getSessions.localDate, /^\d{4}-\d{2}-\d{2}$/);
});

test('IkunaSource keeps the last good data and reports errors', async () => {
  let fail = false;
  const client = { callTool: async (n) => { if (fail) throw new Error('Ikuna is closed'); return n === 'get_sessions' ? sessions([]) : {}; } };
  const src = new IkunaSource({ client, now: () => NOW });
  await src.collect();
  fail = true;
  const r = await src.collect();
  assert.equal(r.error, 'Ikuna is closed');
  assert.ok(r.focus, 'previous focus data kept');
});

test('computeFocus aggregates byCategory, topApps, deepPct, blockCount, and distractionSec', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const f = computeFocus({
    now,
    sessions: {
      workSessions: [
        { startedAt: '2026-12-28T09:00:00Z', endedAt: '2026-12-28T10:30:00Z', category: 'development', primaryApplication: 'Antigravity', activeSeconds: 5400 },
        { startedAt: '2026-12-28T10:35:00Z', endedAt: '2026-12-28T11:05:00Z', category: 'communication', primaryApplication: 'Slack', activeSeconds: 1800 },
        { startedAt: '2026-12-28T11:10:00Z', endedAt: '2026-12-28T11:25:00Z', category: 'social', primaryApplication: 'Chrome', activeSeconds: 900 },
      ],
      focusBlocks: [
        { startedAt: '2026-12-28T09:00:00Z', endedAt: '2026-12-28T10:30:00Z', category: 'development', primaryApplication: 'Antigravity', activeSeconds: 5400 },
      ],
    },
    recent: { summary: { focusScore: 84, averageAttentionSpanSeconds: 1200 } },
  });
  assert.equal(f.blockCount, 1);
  assert.equal(f.distractionSec, 900);
  assert.equal(f.deepPct, 67);
  assert.equal(f.byCategory[0].category, 'development');
  assert.equal(f.byCategory[0].seconds, 5400);
  assert.equal(f.topApps[0].app, 'Antigravity');
  assert.equal(f.topApps.length, 3);
});
