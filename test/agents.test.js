import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentHub, LEAVE_GRACE_MS, classifyActivity, projectIdentity, summarizeTool } from '../src/agents.js';
import { DEFAULT_SETTINGS, JsonStore } from '../src/store.js';
import { estimateContextPct, extractLastPrompt } from '../src/usage.js';
import { seedDemoFleet } from '../demo/fleet.mjs';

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

test('stable grid slots stay fixed while other sessions come and go', () => {
  const { h } = hub();
  h.handleClaude({ session_id: 'a', cwd: '/repo/a', hook_event_name: 'UserPromptSubmit', prompt: 'first' });
  h.handleClaude({ session_id: 'b', cwd: '/repo/b', hook_event_name: 'UserPromptSubmit', prompt: 'second' });
  h.handleClaude({ session_id: 'c', cwd: '/repo/c', hook_event_name: 'UserPromptSubmit', prompt: 'third' });
  assert.equal(h.get('claude:a').slot, 0);
  assert.equal(h.get('claude:b').slot, 1);
  assert.equal(h.get('claude:c').slot, 2);

  h.dismiss('claude:b');
  // Session c keeps slot 2 even though slot 1 freed up; a new session takes slot 1.
  assert.equal(h.get('claude:c').slot, 2);
  h.handleClaude({ session_id: 'd', cwd: '/repo/d', hook_event_name: 'UserPromptSubmit', prompt: 'fourth' });
  assert.equal(h.get('claude:d').slot, 1);
  assert.deepEqual(h.needsYou().map((s) => [s.id, s.slot]), [['claude:a', 0], ['claude:d', 1], ['claude:c', 2]]);
});

test('finished-unseen persists across restart and leaves Needs-you 5s after seen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-agents-'));
  try {
    const file = path.join(dir, 'agents.json');
    let t = 5_000_000;
    const events = { send: () => {}, alert: () => {} };
    const settings = () => ({ ...DEFAULT_SETTINGS });

    const h1 = new AgentHub({ settings, events, store: new JsonStore(file, { sessions: {} }), now: () => t });
    h1.handleClaude({ session_id: 's1', cwd: '/repo/app', hook_event_name: 'UserPromptSubmit', prompt: 'ship it' });
    h1.handleClaude({ session_id: 's2', cwd: '/repo/web', hook_event_name: 'UserPromptSubmit', prompt: 'fix css' });
    h1.handleClaude({ session_id: 's2', cwd: '/repo/web', hook_event_name: 'Stop' });
    assert.equal(h1.get('claude:s2').unseen, true);
    assert.equal(h1.get('claude:s2').slot, 1);

    // Simulate server restart reading the same JsonStore file.
    const h2 = new AgentHub({ settings, events, store: new JsonStore(file, { sessions: {} }), now: () => t });
    assert.equal(h2.get('claude:s2').unseen, true);
    assert.equal(h2.get('claude:s2').slot, 1);
    assert.equal(h2.needsYou().some((s) => s.id === 'claude:s2' && s.unseen), true);

    // Mark seen: stays for 5s grace (leaving: true), then drops out of needsYou().
    assert.equal(h2.markSeen('claude:s2'), true);
    assert.equal(h2.get('claude:s2').unseen, false);
    const duringGrace = h2.needsYou().find((s) => s.id === 'claude:s2');
    assert.ok(duringGrace && duringGrace.leaving === true);

    t += LEAVE_GRACE_MS + 100;
    assert.equal(h2.needsYou().some((s) => s.id === 'claude:s2'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('activity states, subagents keeping parent working, and error state', () => {
  assert.equal(classifyActivity('Read', 'PreToolUse'), 'reading');
  assert.equal(classifyActivity('Edit', 'PostToolUse'), 'editing');
  assert.equal(classifyActivity('Bash', 'PreToolUse'), 'running');
  assert.equal(classifyActivity('Grep', 'PreToolUse'), 'searching');
  assert.equal(classifyActivity('TodoWrite', 'PreToolUse'), 'planning');
  assert.equal(classifyActivity('Agent', 'PreToolUse'), 'delegating');
  assert.equal(classifyActivity(null, 'PreCompact'), 'compacting');
  assert.equal(classifyActivity('Bash', 'PostToolUseFailure'), 'error');

  const { h } = hub();
  h.handleClaude({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'run subagents' });
  h.handleClaude({ ...base, hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' });
  h.handleClaude({ ...base, hook_event_name: 'Stop' });
  // Active subagent keeps parent working instead of done.
  assert.equal(h.get('claude:s1').status, 'working');
  assert.equal(h.get('claude:s1').subagents, 1);
  h.handleClaude({ ...base, hook_event_name: 'SubagentStop' });
  h.handleClaude({ ...base, hook_event_name: 'Stop' });
  assert.equal(h.get('claude:s1').status, 'done');
  assert.equal(h.get('claude:s1').unseen, true);
});

test('projectIdentity is deterministic per folder and respects overrides', () => {
  const a = projectIdentity('/Users/me/code/app', 'app');
  const b = projectIdentity('/Users/me/code/app', 'app');
  assert.deepEqual(a, b);
  const custom = projectIdentity('/Users/me/code/app', 'app', { '/Users/me/code/app': { color: '#ff00aa', shape: '★' } });
  assert.equal(custom.color, '#ff00aa');
  assert.equal(custom.shape, '★');
});

test('usage helpers compute context percent and last prompt, and demo fleet covers all states', () => {
  assert.equal(estimateContextPct({ model: 'claude-sonnet-4-5', input: 10000, cacheWrite: 20000, cacheRead: 140000 }), 85);
  const log = [
    JSON.stringify({ type: 'user', message: { content: 'First prompt' } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'Latest   prompt\nhere' }] } }),
  ].join('\n');
  assert.equal(extractLastPrompt(log), 'Latest prompt here');

  const { h } = hub({ away: true, approveWaitSec: 0.05 });
  seedDemoFleet(h);
  const ny = h.needsYou();
  assert.equal(ny.length, 5);
  assert.ok(ny.some((s) => s.status === 'attention'));
  assert.ok(ny.some((s) => s.status === 'working' && s.contextPct >= 85 && s.subagents >= 2));
  assert.ok(ny.some((s) => s.status === 'done' && s.unseen === true));
  assert.ok(ny.some((s) => s.status === 'error'));
  h.dismiss('claude:s-api');
});

test('hook events use the documented fields: subagents, tool failures, compaction', () => {
  const { h } = hub();
  const ev = (name, extra) => h.handleClaude({ ...base, hook_event_name: name, ...extra });
  const s = () => h.get('claude:s1');
  ev('UserPromptSubmit', { prompt: 'go' });
  ev('SubagentStart', { agent_id: 'a1', agent_type: 'Explore' });
  ev('SubagentStop', { agent_id: 'other' });
  assert.equal(s().subagents, 1, 'an unknown agent_id stops nothing');
  ev('Stop', { background_tasks: [] });
  assert.equal(s().status, 'done', 'a missed SubagentStop is reconciled by Stop');
  ev('UserPromptSubmit', { prompt: 'again' });
  ev('PostToolUseFailure', { tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1' });
  assert.deepEqual([s().status, s().activity, s().message], ['error', 'error', 'Bash failed: Exit code 1']);
  assert.equal(h.preparePrompt('claude:s1', 'next').queued, true, 'the turn is still running');
  ev('PreCompact', { trigger: 'auto' });
  assert.equal(s().activity, 'compacting');
  ev('SessionStart', { source: 'compact' });
  assert.equal(s().status, 'working');
  ev('PreCompact', { trigger: 'manual' });
  ev('SessionStart', { source: 'compact' });
  assert.equal(s().status, 'idle');
});

test('other tool calls do not cancel a waiting permission', async () => {
  const { h } = hub({ away: true });
  const ev = (name, extra) => h.handleClaude({ ...base, hook_event_name: name, ...extra });
  const ask = { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } };
  const decision = h.permission({ ...base, hook_event_name: 'PermissionRequest', ...ask });
  ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'a' } });
  ev('PostToolUse', { tool_name: 'Read', tool_input: { file_path: 'a' } });
  ev('PreToolUse', { agent_id: 'a1', ...ask });
  assert.equal(h.get('claude:s1').status, 'attention');
  assert.ok(h.get('claude:s1').pending);
  ev('PostToolUse', ask);
  assert.equal(await decision, null);
  assert.equal(h.get('claude:s1').pending, null);
});

test('an idle_prompt notification leaves a finished session done and promptable', () => {
  const alerts = [];
  const hub = new AgentHub({
    settings: () => ({ away: false, approveWaitSec: 90, keepFinishedMin: 30 }),
    events: { send() {}, alert: (a) => alerts.push(a) },
  });
  const hook = (e) => hub.handleClaude({ session_id: 'idle1', cwd: '/x/app', ...e });
  hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' });
  hook({ hook_event_name: 'Stop' });
  const before = alerts.length;
  hook({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
  assert.equal(hub.get('claude:idle1').status, 'done');
  assert.equal(alerts.length, before);
  assert.equal(hub.preparePrompt('claude:idle1', 'next').queued, false);
  hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Needs permission' });
  assert.equal(hub.get('claude:idle1').status, 'attention');
});
