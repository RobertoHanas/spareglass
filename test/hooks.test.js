import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeClaudeSettings, mergeCodexToml, codexNotifyLine, hookCommand, CLAUDE_EVENTS } from '../scripts/install-hooks.mjs';

const CMD = hookCommand('/usr/local/bin/node', '/Users/me/agent-tools/spareglass/hooks/spareglass-hook.mjs');

test('Claude settings: adds Spareglass hooks next to existing ones, idempotently', () => {
  const existing = {
    model: 'opus',
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'afplay done.aiff' }] }] },
  };
  const once = mergeClaudeSettings(existing, CMD);
  assert.equal(once.model, 'opus');
  for (const ev of Object.keys(CLAUDE_EVENTS)) assert.ok(once.hooks[ev], `${ev} installed`);
  assert.equal(once.hooks.Stop.length, 2, 'user hook kept');
  assert.equal(once.hooks.Stop[0].hooks[0].command, 'afplay done.aiff');
  assert.equal(once.hooks.PermissionRequest[0].matcher, '*');
  assert.equal(once.hooks.PermissionRequest[0].hooks[0].timeout, 120);
  const twice = mergeClaudeSettings(once, CMD);
  assert.deepEqual(twice, once, 'second install changes nothing');
  assert.equal(existing.hooks.Stop.length, 1, 'input not mutated');
});

test('Claude settings: uninstall removes only Spareglass entries', () => {
  const installed = mergeClaudeSettings({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }, CMD);
  const removed = mergeClaudeSettings(installed, CMD, true);
  assert.deepEqual(removed, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } });
  assert.deepEqual(mergeClaudeSettings(mergeClaudeSettings({}, CMD), CMD, true), {});
});

test('Codex config: inserts notify above the first table, keeps an existing notify', () => {
  const line = codexNotifyLine('/usr/local/bin/node', '/x/spareglass-hook.mjs');
  assert.equal(line, 'notify = ["/usr/local/bin/node", "/x/spareglass-hook.mjs", "codex"]');
  const toml = 'model = "gpt-5-codex"\n\n[mcp_servers.docs]\ncommand = "npx"\n';
  const r = mergeCodexToml(toml, line);
  assert.equal(r.status, 'added');
  assert.ok(r.text.indexOf('notify =') < r.text.indexOf('[mcp_servers.docs]'));
  assert.ok(r.text.includes('model = "gpt-5-codex"'));
  assert.equal(mergeCodexToml(r.text, line).status, 'unchanged');
  const removed = mergeCodexToml(r.text, line, true);
  assert.equal(removed.status, 'removed');
  assert.ok(!removed.text.includes('notify'));

  const theirs = 'notify = ["terminal-notifier"]\n';
  assert.equal(mergeCodexToml(theirs, line).status, 'chained');
  assert.equal(mergeCodexToml(theirs, line, true).status, 'unchanged');
  assert.equal(mergeCodexToml('', line).text.trim(), line);
  // a notify inside a table is not top-level
  assert.equal(mergeCodexToml('[profiles.x]\nnotify = ["a"]\n', line).status, 'added');
});

test('Codex config: chains an existing notify program instead of replacing it, and restores it on uninstall', async () => {
  const { parseNotify } = await import('../scripts/install-hooks.mjs');
  const theirs = 'notify = [ "/Apps/Other.app/bin/client", "turn-ended" ]\nmodel = "gpt-5"\n';
  const make = (chain) => codexNotifyLine('/n/node', '/x/spareglass-hook.mjs', chain);
  const r = mergeCodexToml(theirs, make);
  assert.equal(r.status, 'chained');
  assert.deepEqual(parseNotify(r.text.split('\n')[0]), ['/n/node', '/x/spareglass-hook.mjs', 'codex', '--then', '/Apps/Other.app/bin/client', 'turn-ended']);
  assert.equal(mergeCodexToml(r.text, make).status, 'unchanged', 'running the installer twice keeps one chain');
  const back = mergeCodexToml(r.text, make, true);
  assert.equal(back.status, 'removed');
  assert.deepEqual(parseNotify(back.text.split('\n')[0]), ['/Apps/Other.app/bin/client', 'turn-ended']);
  assert.ok(back.text.includes('model = "gpt-5"'));
  assert.equal(mergeCodexToml("notify = ['single quoted']\n", make).status, 'conflict', 'unreadable lines are left alone');
});

test('the Codex hook runs the chained program with the payload', async () => {
  const { runChained } = await import('../hooks/spareglass-hook.mjs');
  const calls = [];
  const ok = runChained(['/Apps/Other/client', 'turn-ended'], '{"type":"agent-turn-complete"}', (cmd, args, opts) => {
    calls.push([cmd, args, opts.detached]); return { on() {}, unref() {} };
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [['/Apps/Other/client', ['turn-ended', '{"type":"agent-turn-complete"}'], true]]);
});

test('Claude settings subscribe to the events behind every UI state, and to no invented one', () => {
  for (const ev of ['PreToolUse', 'PostToolUseFailure', 'PreCompact', 'SubagentStart', 'SubagentStop']) assert.ok(CLAUDE_EVENTS[ev], ev);
  assert.equal(CLAUDE_EVENTS.QuestionRequest, undefined);
});
