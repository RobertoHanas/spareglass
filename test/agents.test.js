import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentHub, summarizeTool } from '../src/agents.js';
import { DEFAULT_SETTINGS } from '../src/store.js';

function hub(over = {}, focusing = false) {
  const sent = [];
  const alerts = [];
  const settings = { ...DEFAULT_SETTINGS, ...over };
  let t = 1_000_000;
  const events = { send: (type, d) => sent.push([type, d]), alert: (a) => alerts.push(a) };
  const h = new AgentHub({ settings: () => settings, events, isFocusing: () => focusing, now: () => t });
  return { h, sent, alerts, settings, advance: (ms) => { t += ms; } };
}

const base = { session_id: 's1', cwd: '/Users/me/web-app' };

test('tracks a Claude session through its lifecycle', () => {
  const { h, alerts } = hub();
  h.handleClaude({ ...base, hook_event_name: 'SessionStart' });
  assert.equal(h.get('claude:s1').project, 'web-app');
  h.handleClaude({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'fix the tests' });
  assert.equal(h.get('claude:s1').status, 'working');
  h.handleClaude({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } });
  assert.equal(h.get('claude:s1').message, 'Bash npm test');
  h.handleClaude({ ...base, hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash' });
  assert.equal(h.get('claude:s1').status, 'attention');
  h.handleClaude({ ...base, hook_event_name: 'Stop' });
  assert.equal(h.get('claude:s1').status, 'done');
  assert.deepEqual(alerts.map((a) => a.level), ['attention', 'done']);
  assert.equal(h.counts().done, 1);
});

test('finished alerts go quiet during focus, attention alerts never do', () => {
  const { h, alerts } = hub({}, true);
  h.handleClaude({ ...base, hook_event_name: 'Notification', message: 'x' });
  h.handleClaude({ ...base, hook_event_name: 'Stop' });
  assert.equal(alerts[0].quiet, false);
  assert.equal(alerts[1].quiet, true);
});

test('permission without Away mode resolves immediately to null', async () => {
  const { h } = hub({ away: false });
  const d = await h.permission({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf dist' } });
  assert.equal(d, null);
  const s = h.get('claude:s1');
  assert.equal(s.pending.remote, false);
  assert.equal(s.pending.detail, 'rm -rf dist');
});

test('Away mode waits for a decision from a screen', async () => {
  const { h } = hub({ away: true, approveWaitSec: 30 });
  const p = h.permission({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Edit', tool_input: { file_path: '/a.js' } });
  const s = h.get('claude:s1');
  assert.equal(s.pending.remote, true);
  assert.throws(() => h.decide('claude:s1', 'wrong-id', 'allow'), (e) => e.status === 409);
  assert.throws(() => h.decide('claude:s1', s.pending.id, 'maybe'), (e) => e.status === 400);
  h.decide('claude:s1', s.pending.id, 'allow');
  assert.deepEqual(await p, { behavior: 'allow' });
  assert.equal(h.get('claude:s1').pending, null);
  assert.equal(h.get('claude:s1').status, 'working');
});

test('a deny carries a message, and new activity releases a waiting request', async () => {
  const { h } = hub({ away: true, approveWaitSec: 30 });
  const p1 = h.permission({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} });
  h.decide('claude:s1', h.get('claude:s1').pending.id, 'deny');
  assert.equal((await p1).behavior, 'deny');
  const p2 = h.permission({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} });
  h.handleClaude({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: {} }); // answered in terminal
  assert.equal(await p2, null);
});

test('Away mode falls back to the terminal after the wait', async () => {
  const { h } = hub({ away: true, approveWaitSec: 0.05 });
  const d = await h.permission({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} });
  assert.equal(d, null);
  assert.match(h.get('claude:s1').message, /Waiting in terminal/);
});

test('Codex turn-complete marks done; old finished sessions are pruned', () => {
  const { h, advance } = hub({ keepFinishedMin: 30 });
  h.handleCodex({ type: 'agent-turn-complete', 'thread-id': 't9', cwd: '/x/marketing-site', 'last-assistant-message': 'All tests pass' });
  const s = h.get('codex:t9');
  assert.equal(s.status, 'done');
  assert.equal(s.project, 'marketing-site');
  assert.equal(h.list().length, 1);
  advance(31 * 60000);
  assert.equal(h.list().length, 0);
});

test('sorting puts sessions needing attention first, and dismiss removes', () => {
  const { h } = hub();
  h.handleClaude({ session_id: 'a', hook_event_name: 'Stop' });
  h.handleClaude({ session_id: 'b', hook_event_name: 'UserPromptSubmit', prompt: 'x' });
  h.handleClaude({ session_id: 'c', hook_event_name: 'Notification', message: 'y' });
  assert.deepEqual(h.list().map((s) => s.id), ['claude:c', 'claude:b', 'claude:a']);
  assert.equal(h.dismiss('claude:c'), true);
  assert.equal(h.dismiss('nope'), false);
  assert.equal(h.list().length, 2);
});

test('summarizeTool picks the meaningful field and clips', () => {
  assert.deepEqual(summarizeTool('Bash', { command: 'ls   -la' }), { tool: 'Bash', detail: 'ls -la' });
  assert.equal(summarizeTool('Read', { file_path: '/x' }).detail, '/x');
  assert.equal(summarizeTool('X', { command: 'a'.repeat(400) }).detail.length, 158);
  assert.equal(summarizeTool(undefined, null).tool, 'tool');
});
