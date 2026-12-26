import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inferLogSessionState, extractAntigravityTitle, extractTimeline } from '../src/usage.js';
import { inspectHooks, installHooks } from '../scripts/install-hooks.mjs';
import { findTmuxPane, focusTerminalScript, HarnessRegistry } from '../src/harnesses.js';

test('inferLogSessionState detects completed assistant turns vs active tool calls', () => {
  const now = Date.now();
  const completed = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Done!' }] } });
  assert.equal(inferLogSessionState(completed, now - 60000, now), 'idle');
  const toolInFlight = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash' }] } });
  assert.equal(inferLogSessionState(toolInFlight, now - 60000, now), 'working');
  assert.equal(inferLogSessionState(completed, now - 10000, now), 'working');
});

test('extractAntigravityTitle and extractTimeline read prompts and tools cleanly', () => {
  const txt = [
    JSON.stringify({ type: 'user', timestamp: '2026-12-26T10:00:00Z', message: { content: 'Fix the login bug' } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-26T10:00:05Z', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'src/auth.js' } }] } }),
  ].join('\n');
  const tl = extractTimeline(txt, 10);
  assert.equal(tl.length, 2);
  assert.equal(tl[0].kind, 'tool');
  assert.equal(tl[0].tool, 'Edit');
  assert.equal(tl[1].kind, 'prompt');
  assert.equal(extractAntigravityTitle('x', '{"text":"<USER_REQUEST>\\nBuild dashboard</USER_REQUEST>"}'), 'Build dashboard');
});

test('inspectHooks and installHooks install & report Claude + Codex hooks in a temp home', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-hooks-'));
  await fs.mkdir(path.join(home, '.codex'), { recursive: true });
  assert.equal(inspectHooks(home).claude.installed, false);
  assert.equal(inspectHooks(home).codex.installed, false);
  installHooks({ home });
  const after = inspectHooks(home);
  assert.equal(after.claude.installed, true);
  assert.equal(after.codex.installed, true);
});

test('harnesses support Ghostty/Warp focus and tmux pane matching with ambiguity refusal', async () => {
  assert.match(focusTerminalScript('Ghostty', '/tmp/proj'), /tell application "Ghostty" to activate/);
  assert.match(focusTerminalScript('Warp', '/tmp/proj'), /tell application "Warp" to activate/);

  const calls = [];
  const fakeRun = async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'tmux' && args[0] === 'list-panes') {
      return { stdout: '%1\t/tmp/proj\tclaude\n%2\t/tmp/other\tzsh\n' };
    }
    return { stdout: '' };
  };
  const pane = await findTmuxPane('/tmp/proj', fakeRun);
  assert.deepEqual(pane, { status: 'found', paneId: '%1' });

  const reg = new HarnessRegistry({ platform: 'linux', run: fakeRun });
  const r = await reg.interrupt({ source: 'claude', cwd: '/tmp/proj', status: 'working' }, { agentApp: 'tmux' });
  assert.equal(r.via, 'tmux');
  assert.ok(calls.some(([c, a]) => c === 'tmux' && a.includes('Escape')));
});
