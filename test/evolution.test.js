import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLE_TEMPLATES, templateById, applyTemplate, quotaForecast,
  evaluateAutoRules, extractSignals, actionScopeFor, authorizeAction,
  validateMacroPages, validateTickers, editorPreviewModel,
  normalizeEvolutionConfig, screenProfileFor, checkModuleManifest,
  demoEvolution, evolutionSnapshot,
} from '../src/evolution.js';

const NOW = Date.parse('2026-12-28T12:00:00Z');

test('role templates include wall TV view-only and Ikuna Focus', () => {
  assert.equal(ROLE_TEMPLATES.length, 6);
  assert.deepEqual(ROLE_TEMPLATES.map((t) => t.id),
    ['ai-coder', 'indie-founder', 'desk-control', 'wall-tv', 'minimal', 'ikuna-focus']);
  assert.equal(templateById('wall-tv').scope, 'view');
  assert.equal(templateById('wall-tv').mode, 'tv');
  assert.deepEqual(templateById('ikuna-focus').pages, ['focus']);
  assert.equal(templateById('nope'), null);
  for (const t of ROLE_TEMPLATES) assert.ok(t.pages.length >= 1, t.id);
});

test('applyTemplate merge keeps user pages and buttons, adds template ones once', () => {
  const current = {
    macroPages: [{ name: 'Focus', buttons: [{ id: 'mine', label: 'Mine', type: 'url', value: 'https://example.com' }] },
      { name: 'Custom', buttons: [] }],
    tickers: [{ id: 'keep', label: 'Keep', type: 'json', url: 'https://example.com/x', path: 'a' }],
    evolution: {},
  };
  const once = applyTemplate('ai-coder', current);
  assert.equal(once.ok, true);
  const focus = once.macroPages.find((p) => p.name === 'Focus');
  assert.ok(focus.buttons.some((b) => b.id === 'mine'));
  assert.ok(focus.buttons.some((b) => b.id === 'tpl-focus-25'));
  assert.ok(once.macroPages.some((p) => p.name === 'Custom'));
  assert.equal(once.tickers.length, 1);
  const twice = applyTemplate('ai-coder', { macroPages: once.macroPages, tickers: once.tickers, evolution: once.evolution });
  const focus2 = twice.macroPages.find((p) => p.name === 'Focus');
  assert.equal(focus2.buttons.filter((b) => b.id === 'tpl-focus-25').length, 1);
  assert.equal(once.evolution.template, 'ai-coder');
});

test('applyTemplate replace and ticker opt-in', () => {
  const r = applyTemplate('indie-founder', { macroPages: [{ name: 'Old', buttons: [] }], tickers: [] },
    { mode: 'replace', addTickers: true });
  assert.equal(r.ok, true);
  assert.ok(!r.macroPages.some((p) => p.name === 'Old'));
  assert.ok(r.tickers.some((t) => t.id === 'mrr'));
  const noOpt = applyTemplate('indie-founder', { macroPages: [], tickers: [] });
  assert.equal(noOpt.tickers.length, 0);
  assert.ok(noOpt.tickerSuggestions.length >= 1);
  assert.equal(applyTemplate('bogus', {}).ok, false);
});

test('quota forecast burn, projection, eta and status', () => {
  const tokens = {
    bySource5h: { claude: { cost: 18, total: 100, resetsAt: NOW + 3600000 } },
    bySourceWeek: { claude: { cost: 60, total: 500 } },
  };
  const f = quotaForecast(tokens, { claude: { h5: 20, d7: 150 } }, NOW);
  const h5 = f.sources.claude.h5;
  assert.equal(h5.pct, 90);
  assert.ok(h5.burnPerHour > 4); // 18 over ~4 elapsed hours
  assert.ok(h5.projectedAtReset > 20);
  assert.ok(h5.etaToCapHours > 0 && h5.etaToCapHours < 1);
  assert.equal(h5.status, 'critical');
  assert.equal(f.worst, 'critical');
  const calm = quotaForecast({ bySource5h: { codex: { cost: 1, resetsAt: NOW + 4 * 3600000 } }, bySourceWeek: {} }, null, NOW);
  assert.equal(calm.sources.codex.status, 'ok');
  const over = quotaForecast({ bySource5h: { claude: { cost: 25 } }, bySourceWeek: {} }, null, NOW);
  assert.equal(over.sources.claude.h5.status, 'exceeded');
});

test('auto rules priority and quiet hours', () => {
  const cfg = { autoRules: ['approval-waiting', 'pr-failed', 'quota-critical', 'idle-numbers'] };
  const both = evaluateAutoRules({ approvalWaiting: true, prFailed: true, idle: false }, cfg, NOW);
  assert.equal(both.page, 'needs');
  const pr = evaluateAutoRules({ prFailed: true }, cfg, NOW);
  assert.equal(pr.page, 'github');
  const idle = evaluateAutoRules({ idle: true }, cfg, NOW);
  assert.equal(idle.page, 'costs');
  assert.equal(evaluateAutoRules({}, cfg, NOW), null);
  const night = Date.parse('2026-12-28T23:30:00');
  const quietCfg = { ...cfg, quietHours: { from: 23, to: 7 } };
  assert.equal(evaluateAutoRules({ quotaCritical: true }, quietCfg, night), null);
  assert.equal(evaluateAutoRules({ approvalWaiting: true }, quietCfg, night).page, 'needs');
  assert.equal(evaluateAutoRules({ approvalWaiting: true }, { enabled: false }, NOW), null);
});

test('extractSignals from snapshot shapes', () => {
  const s = extractSignals({
    agents: { counts: { attention: 1, working: 2 }, sessions: [] },
    integrations: { github: { data: { failing: [{ repo: 'a/b' }] } } },
    evolution: { forecast: { worst: 'critical' } },
    tickers: [{ changedAt: NOW - 60000, history: [1, 2] }],
  }, NOW);
  assert.deepEqual(
    [s.approvalWaiting, s.prFailed, s.quotaCritical, s.revenueMove, s.working],
    [true, true, true, true, true]);
});

test('action scopes: view never runs, overrides and admin defaults', () => {
  assert.equal(actionScopeFor({ id: 'x', type: 'exec', cmd: 'pmset' }, {}), 'act');
  assert.equal(actionScopeFor({ id: 'x', type: 'url', value: 'https://e.com' }, {}), 'act');
  assert.equal(actionScopeFor({ id: 'x', type: 'mystery' }, {}), 'admin');
  assert.equal(actionScopeFor({ id: 'lock', type: 'keys' }, { actionScopes: { lock: 'admin' } }), 'admin');
  assert.equal(actionScopeFor({ id: 'x', type: 'exec', scope: 'admin' }, {}), 'admin');
  assert.equal(authorizeAction({ id: 'x', type: 'exec' }, 'view', {}).ok, false);
  assert.equal(authorizeAction({ id: 'x', type: 'exec' }, 'act', {}).ok, true);
  assert.equal(authorizeAction({ id: 'x', type: 'exec' }, 'admin', {}).ok, true);
  assert.equal(authorizeAction({ id: 'lock', type: 'keys' }, 'act', { actionScopes: { lock: 'admin' } }).ok, false);
});

test('editor validation sanitizes, dedupes and rejects bad actions', () => {
  const r = validateMacroPages([
    { name: 'Desk', buttons: [
      { id: 'a', label: 'Site', type: 'url', value: 'https://example.com', color: 'pink' },
      { id: 'a', label: 'Dupe', type: 'focus', minutes: 25 },
      { id: 'bad', label: 'Bad', type: 'teleport' },
      { id: 'badurl', label: 'Bad URL', type: 'url', value: 'javascript:alert(1)' },
    ] },
  ]);
  assert.equal(r.ok, false);
  assert.equal(r.pages[0].buttons.length, 2);
  assert.equal(r.pages[0].buttons[0].color, 'gray');
  assert.notEqual(r.pages[0].buttons[0].id, r.pages[0].buttons[1].id);
  const t = validateTickers([
    { id: 'ok', label: 'OK', type: 'json', url: 'https://example.com', path: 'a.b' },
    { id: 'no', label: 'No', type: 'json', url: 'ftp://x' },
  ]);
  assert.equal(t.tickers.length, 1);
  assert.equal(t.ok, false);
});

test('editor preview carries scope per button', () => {
  const p = editorPreviewModel(
    [{ name: 'Desk', buttons: [{ id: 'lock', label: 'Lock', type: 'keys', key: 'q' }] }],
    [], { actionScopes: { lock: 'admin' } });
  assert.equal(p.macroPages[0].buttons[0].scope, 'admin');
  assert.deepEqual(p.errors, []);
});

test('per-screen profile resolution and config normalization', () => {
  const cfg = normalizeEvolutionConfig({
    template: 'wall-tv',
    autoRules: ['pr-failed', 'bogus', 'pr-failed'],
    screens: { tv1: { template: 'minimal' }, desk: { pages: ['macro', 'bogus', 'mac'], mode: 'phone' } },
    actionScopes: { lock: 'admin', bad: 'root' },
  });
  assert.deepEqual(cfg.autoRules, ['pr-failed']);
  assert.deepEqual(cfg.actionScopes, { lock: 'admin' });
  const tv = screenProfileFor({ id: 'tv1' }, cfg);
  assert.equal(tv.template, 'minimal');
  assert.equal(tv.source, 'screen');
  const desk = screenProfileFor({ id: 'desk' }, cfg);
  assert.deepEqual(desk.pages, ['macro', 'mac']);
  const other = screenProfileFor({ id: 'other' }, cfg);
  assert.equal(other.template, 'wall-tv');
  assert.equal(other.mode, 'tv');
});

test('module manifest must declare what leaves the Mac', () => {
  const good = checkModuleManifest({ id: 'weather', name: 'Weather', description: 'Local forecast', sendsOutsideMac: ['api.open-meteo.com'], env: [] });
  assert.equal(good.ok, true);
  assert.deepEqual(good.warnings, []);
  const vague = checkModuleManifest({ id: 'x', name: 'X' });
  assert.ok(vague.warnings.some((w) => w.includes('sendsOutsideMac')));
  const bad = checkModuleManifest({ id: 'Bad Id', name: 'X', env: ['secret-value'] });
  assert.equal(bad.ok, false);
});

test('demo and snapshot are self-contained', () => {
  const d = demoEvolution(NOW);
  assert.equal(d.demo, true);
  assert.equal(d.templates.length, 6);
  assert.ok(d.forecast.sources.claude.h5.used > 0);
  const snap = evolutionSnapshot({
    config: { evolution: { template: 'ai-coder' } },
    tokens: { bySource5h: { claude: { cost: 19, resetsAt: NOW + 1800000 } }, bySourceWeek: {} },
    auth: { id: 'phone1', scope: 'act' },
    snapshot: { agents: { counts: { attention: 0, working: 1 }, sessions: [] } },
    now: NOW,
  });
  assert.equal(snap.template, 'ai-coder');
  assert.equal(snap.screenProfile.role, 'desk-phone');
  assert.equal(snap.autoRule.page, 'limits');
});
