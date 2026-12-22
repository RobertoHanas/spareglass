import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseClaudeFile, parseCodexFile, aggregate, costOf, priceFor, dayKey, UsageCollector,
} from '../src/usage.js';
import { DEFAULT_PRICING } from '../src/config.js';

const NOW = new Date(2026, 11, 19, 12, 0, 0).getTime();
const H = 3600000;

function claudeLine(id, req, ts, usage, model = 'claude-opus-4-5-20251101') {
  return JSON.stringify({ type: 'assistant', timestamp: new Date(ts).toISOString(), requestId: req,
    message: { id, model, usage } });
}

test('parses Claude Code lines and skips noise', () => {
  const text = [
    claudeLine('m1', 'r1', NOW - H, { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 }),
    JSON.stringify({ type: 'user', timestamp: new Date(NOW).toISOString(), message: { content: 'hi' } }),
    'not json',
    claudeLine('m2', 'r2', NOW, { input_tokens: 0, output_tokens: 0 }),
    '',
  ].join('\n');
  const out = parseClaudeFile(text);
  assert.equal(out.length, 1);
  assert.deepEqual(
    { input: out[0].input, output: out[0].output, cw: out[0].cacheWrite, cr: out[0].cacheRead, key: out[0].key },
    { input: 10, output: 20, cw: 30, cr: 40, key: 'm1:r1' });
});

test('dedupes Claude entries repeated across resumed sessions', () => {
  const u = { input_tokens: 100, output_tokens: 50 };
  const a = parseClaudeFile(claudeLine('m1', 'r1', NOW - H, u));
  const b = parseClaudeFile(claudeLine('m1', 'r1', NOW - H, u));
  const agg = aggregate(a.concat(b), { pricing: DEFAULT_PRICING, now: NOW, days: 7 });
  assert.equal(agg.today.total, 150);
  assert.equal(agg.today.requests, 1);
});

test('parses Codex cumulative token_count events as deltas', () => {
  const ev = (ts, input, cached, output) => JSON.stringify({
    timestamp: new Date(ts).toISOString(), type: 'event_msg',
    payload: { type: 'token_count', info: { total_token_usage: {
      input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output } } },
  });
  const text = [
    JSON.stringify({ timestamp: new Date(NOW - 3 * H).toISOString(), type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
    ev(NOW - 2 * H, 1000, 400, 200),
    ev(NOW - 2 * H + 1, 1000, 400, 200), // duplicate, ignored
    JSON.stringify({ timestamp: new Date(NOW).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: null } }),
    ev(NOW - H, 1500, 900, 260),
  ].join('\n');
  const out = parseCodexFile(text);
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].input, out[0].cacheRead, out[0].output, out[0].model], [600, 400, 200, 'gpt-5-codex']);
  assert.deepEqual([out[1].input, out[1].cacheRead, out[1].output], [0, 500, 60]);
});

test('pricing matches by model substring and computes USD', () => {
  assert.equal(priceFor('claude-sonnet-4-5', DEFAULT_PRICING).match, 'sonnet');
  assert.equal(priceFor('mystery-model', DEFAULT_PRICING), null);
  const cost = costOf({ model: 'claude-opus-x', input: 1e6, output: 1e6, cacheWrite: 0, cacheRead: 1e6 }, DEFAULT_PRICING);
  assert.equal(cost, 5 + 25 + 0.5);
  assert.equal(costOf({ model: 'mystery', input: 5, output: 5, cacheWrite: 0, cacheRead: 0 }, DEFAULT_PRICING), 0);
});

test('aggregate buckets today, week, days, sources and models', () => {
  const e = (ts, source, model, total) => ({ source, ts, model, key: null, input: total, output: 0, cacheWrite: 0, cacheRead: 0 });
  const entries = [
    e(NOW - H, 'claude', 'claude-opus', 100),
    e(NOW - 2 * H, 'codex', 'gpt-5', 50),
    e(NOW - 3 * 86400000, 'claude', 'claude-opus', 1000),
    e(NOW - 30 * 86400000, 'claude', 'claude-opus', 99999), // outside window
  ];
  const a = aggregate(entries, { pricing: DEFAULT_PRICING, now: NOW, days: 14 });
  assert.equal(a.today.total, 150);
  assert.equal(a.week.total, 1150);
  assert.equal(a.byDay.length, 14);
  assert.equal(a.byDay[13].date, dayKey(NOW));
  assert.equal(a.byDay[13].total, 150);
  assert.equal(a.bySource.claude.total, 100);
  assert.equal(a.bySource.codex.total, 50);
  assert.equal(a.byModel[0].model, 'claude-opus');
  assert.equal(a.lastActivity, NOW - H);
});

test('UsageCollector reads directories and reuses unchanged files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-'));
  const proj = path.join(dir, 'claude', 'proj-a');
  fs.mkdirSync(proj, { recursive: true });
  const file = path.join(proj, 's.jsonl');
  const now = Date.now();
  fs.writeFileSync(file, claudeLine('m1', 'r1', now - 1000, { input_tokens: 5, output_tokens: 7 }) + '\n');
  const c = new UsageCollector({ claudeDirs: [path.join(dir, 'claude')], codexDir: path.join(dir, 'nope'), pricing: DEFAULT_PRICING });
  const first = await c.collect();
  assert.equal(first.today.total, 12);
  assert.equal(first.files, 1);
  const cached = c.cache.get(file);
  const second = await c.collect();
  assert.equal(second.today.total, 12);
  assert.equal(c.cache.get(file), cached, 'unchanged file is not re-parsed');
  fs.appendFileSync(file, claudeLine('m2', 'r2', now - 500, { input_tokens: 1, output_tokens: 1 }) + '\n');
  const third = await c.collect();
  assert.equal(third.today.total, 14);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Antigravity transcripts: planner responses only, cache reads split out of input', async () => {
  const { parseAntigravityFile, countAssistantTurns } = await import('../src/usage.js');
  const ts = new Date(NOW - H).toISOString();
  const text = [
    JSON.stringify({ type: 'USER_INPUT', created_at: ts }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: ts, model: 'gemini-4-hydrogen-high', input_tokens: 25000, cache_read_tokens: 20000, output_tokens: 300, step_index: 3 }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: ts, input_tokens: 1000, output_tokens: 50 }),
    JSON.stringify({ type: 'CHECKPOINT', created_at: ts, input_tokens: 999999, output_tokens: 999999 }),
    JSON.stringify({ type: 'GENERIC', created_at: ts }),
  ].join('\n');
  const e = parseAntigravityFile(text);
  assert.equal(e.length, 2);
  assert.deepEqual([e[0].input, e[0].cacheRead, e[0].output, e[0].model], [5000, 20000, 300, 'gemini-4-hydrogen-high']);
  assert.equal(e[1].model, 'gemini (Antigravity)');
  assert.equal(countAssistantTurns('{"role":"user"}\n{"role":"assistant"}\n{"role":"assistant"}\nnot json'), 2);
});

test('collector adds Antigravity tokens and Cursor/Grok activity from today', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-'));
  const ag = path.join(dir, 'brain', 'conv1', '.system_generated', 'logs');
  fs.mkdirSync(path.join(ag, 'chunks'), { recursive: true });
  const line = JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: new Date().toISOString(), model: 'gemini-3.8-flash-medium', input_tokens: 100, output_tokens: 10 });
  fs.writeFileSync(path.join(ag, 'transcript_full.jsonl'), line + '\n');
  fs.writeFileSync(path.join(ag, 'transcript.jsonl'), line + '\n');          // duplicate view, ignored
  fs.writeFileSync(path.join(ag, 'chunks', '00000000.jsonl'), line + '\n');  // chunk copy, ignored
  const cur = path.join(dir, 'cursor', 'proj', 'agent-transcripts', 's1');
  fs.mkdirSync(cur, { recursive: true });
  fs.writeFileSync(path.join(cur, 's1.jsonl'), '{"role":"user"}\n{"role":"assistant"}\n{"role":"assistant"}\n');
  const c = new UsageCollector({ antigravityDirs: [path.join(dir, 'brain')], activity: { cursor: path.join(dir, 'cursor'), grok: path.join(dir, 'nope') }, pricing: DEFAULT_PRICING });
  const r = await c.collect();
  assert.equal(r.today.total, 110);
  assert.equal(r.bySource.antigravity.total, 110);
  assert.ok(r.today.cost > 0, 'flash pricing applies');
  assert.deepEqual({ s: r.activity.cursor.sessions, t: r.activity.cursor.turns }, { s: 1, t: 2 });
  assert.deepEqual(r.activity.grok, { sessions: 0, turns: 0, lastActive: null, recent: [] });
  const ids = r.sessions.map((x) => x.source);
  assert.ok(ids.includes('antigravity') && ids.includes('cursor'), 'recent sessions from logs and activity');
  const agSess = r.sessions.find((x) => x.source === 'antigravity');
  assert.equal(agSess.id, 'antigravity:conv1');
  assert.equal(agSess.tokensToday, 110);
  assert.equal(r.sessions.find((x) => x.source === 'cursor').project, 'proj');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('GPT-6 Codex models are priced, unknown models are flagged instead of $0', () => {
  const p = (m) => priceFor(m, DEFAULT_PRICING);
  assert.equal(p('gpt-6.3-astra').input, 8);
  assert.equal(p('gpt-6-astra').output, 50);
  assert.equal(p('gpt-6.2-sol').input, 2);
  assert.equal(p('gpt-5.6-sol').input, 4);
  assert.equal(p('gpt-6.1-terra').output, 5);
  assert.equal(p('gpt-6-luna').cacheRead, 0.01);
  assert.equal(p('gpt-5.6-luna').output, 1.2);
  const cost = costOf({ model: 'gpt-6.3-astra', input: 1e6, output: 1e6, cacheWrite: 0, cacheRead: 1e6 }, DEFAULT_PRICING);
  assert.equal(cost, 8 + 40 + 0.4);
  const a = aggregate([{ source: 'codex', ts: NOW - H, model: 'mystery-9', key: null, input: 10, output: 0, cacheWrite: 0, cacheRead: 0 }], { pricing: DEFAULT_PRICING, now: NOW, days: 2 });
  assert.equal(a.byModel[0].priced, false);
});


test('sessions carry project from cwd; weekly cost by source and model', async () => {
  const { projectFromDir } = await import('../src/usage.js');
  assert.equal(projectFromDir('Users-jane-Documents-GitHub-DesktopApp'), 'DesktopApp');
  assert.equal(projectFromDir('Users-jane-Documents-CODE-APM-Tracker-Widget'), 'APM-Tracker-Widget');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-'));
  const proj = path.join(dir, 'claude', 'p');
  fs.mkdirSync(proj, { recursive: true });
  const now = Date.now();
  const line = (id, ts) => JSON.stringify({ type: 'assistant', timestamp: new Date(ts).toISOString(), requestId: id, cwd: '/Users/me/web-app', message: { id, model: 'claude-opus-4-5', usage: { input_tokens: 1000, output_tokens: 1000 } } });
  fs.writeFileSync(path.join(proj, 'sess-1.jsonl'), [line('a', now - 3 * 86400000), line('b', now - 1000)].join('\n'));
  const c = new UsageCollector({ claudeDirs: [path.join(dir, 'claude')], pricing: DEFAULT_PRICING });
  const r = await c.collect();
  assert.equal(r.sessions[0].project, 'web-app');
  assert.equal(r.sessions[0].id, 'claude:sess-1');
  assert.equal(r.sessions[0].tokensToday, 2000);
  assert.equal(r.bySourceWeek.claude.total, 4000);
  assert.equal(r.byModelWeek[0].model, 'claude-opus-4-5');
  assert.ok(Math.abs(r.bySourceWeek.claude.cost - 2 * (5 + 25) / 1000) < 1e-9);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sessionName gives each Antigravity conversation its own id', async () => {
  const { sessionName } = await import('../src/usage.js');
  assert.equal(sessionName('/h/.gemini/antigravity/brain/abc-123/transcript_full.jsonl'), 'abc-123');
  assert.equal(sessionName('/h/.gemini/antigravity/brain/def/.system_generated/logs/overview.jsonl'), 'def');
  assert.equal(sessionName('/h/.claude/projects/-Users-me-app/5f1c.jsonl'), '5f1c');
});

test('per-session tiles count a repeated log line once, like the totals', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-'));
  try {
    const line = claudeLine('m1', 'r1', Date.now(), { input_tokens: 1000, output_tokens: 100 });
    fs.writeFileSync(path.join(dir, 's1.jsonl'), [line, line, line].join('\n') + '\n');
    const t = await new UsageCollector({ claudeDirs: [dir], pricing: DEFAULT_PRICING }).collect();
    const s = t.sessions[0];
    assert.deepEqual([s.tokens, s.tokensToday, s.turns], [1100, 1100, 1]);
    assert.equal(s.tokens, t.today.total);
    assert.equal(s.cost, Math.round(t.today.cost * 100) / 100);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
