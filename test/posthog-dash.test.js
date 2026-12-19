import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  selectProjects, normalizeResult, queryPayload, loadDashboard, PosthogService, listProjects,
} from '../src/posthog.js';
import { validateSettings } from '../src/store.js';
import { SOURCES } from '../src/tickers.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const AVAILABLE = [
  { id: '10001', name: 'Main', hasEvents: true },
  { id: '10003', name: 'Desktop', hasEvents: false },
  { id: '10002', name: 'Website', hasEvents: true },
];

test('project selection: setting, then config.json, then every project with events', () => {
  assert.deepEqual(selectProjects(AVAILABLE, [], null).map((p) => p.id), ['10001', '10002']);
  const cfg = [{ id: 10002, name: 'Website', events: ['signup_started'] }];
  const viaCfg = selectProjects(AVAILABLE, cfg, null);
  assert.deepEqual(viaCfg, [{ id: '10002', name: 'Website', events: ['signup_started'] }]);
  const viaSetting = selectProjects(AVAILABLE, cfg, ['10003', '10002']);
  assert.deepEqual(viaSetting.map((p) => p.name), ['Desktop', 'Website'], 'overrides still apply, order follows PostHog');
  assert.deepEqual(selectProjects(AVAILABLE, cfg, []), []);
  assert.deepEqual(selectProjects([], cfg, null).map((p) => p.id), ['10002'], 'falls back to config when discovery fails');
});

test('listProjects paginates and maps ingested_event', async () => {
  const pages = [
    { results: [{ id: 1, name: 'A', ingested_event: true }], next: 'https://eu.posthog.com/api/projects/?offset=1' },
    { results: [{ id: 2, name: 'B', ingested_event: false }], next: null },
  ];
  const urls = [];
  const r = await listProjects({ host: 'https://eu.posthog.com', apiKey: 'k' }, async (u) => { urls.push(u); return json(pages.shift()); });
  assert.deepEqual(r, [{ id: '1', name: 'A', hasEvents: true }, { id: '2', name: 'B', hasEvents: false }]);
  assert.equal(urls[1], 'https://eu.posthog.com/api/projects/?offset=1');
});

test('normalizeResult covers trends, numbers, breakdowns, funnels, retention and SQL', () => {
  const trendsQ = { kind: 'InsightVizNode', source: { kind: 'TrendsQuery', trendsFilter: { display: 'ActionsLineGraph' } } };
  const t = normalizeResult(trendsQ, { results: [{ label: 'DAU', data: [1, 2, 3], count: 6 }, { label: 'WAU', data: [5, 5, 5], count: 15 }] });
  assert.equal(t.kind, 'trend');
  assert.deepEqual(t.series[0], { label: 'DAU', data: [1, 2, 3], total: 6, lastValue: 3 });
  assert.equal(normalizeResult({ source: { kind: 'TrendsQuery', trendsFilter: { display: 'BoldNumber' } } }, { results: [{ aggregated_value: 42 }] }).value, 42);
  const pie = normalizeResult({ source: { kind: 'TrendsQuery', trendsFilter: { display: 'ActionsPie' } } },
    { results: [{ label: 'google', aggregated_value: 3 }, { label: 'chatgpt.com', aggregated_value: 9 }] });
  assert.deepEqual(pie.items[0], { label: 'chatgpt.com', value: 9 });
  const f = normalizeResult({ source: { kind: 'FunnelsQuery' } }, { results: [{ name: 'visit', count: 200 }, { custom_name: 'download', name: 'x', count: 20 }] });
  assert.equal(f.kind, 'funnel');
  assert.equal(f.conversion, 0.1);
  assert.equal(f.steps[1].name, 'download');
  const fb = normalizeResult({ source: { kind: 'FunnelsQuery' } }, { results: [[{ name: 'a', count: 4 }, { name: 'b', count: 1 }]] });
  assert.equal(fb.conversion, 0.25, 'breakdown funnels use the first breakdown');
  const ret = normalizeResult({ source: { kind: 'RetentionQuery' } }, { results: [
    { values: [{ count: 10 }, { count: 5 }] }, { values: [{ count: 4 }, { count: 1 }] }, { values: [{ count: 0 }] },
  ] });
  assert.deepEqual(ret, { kind: 'number', value: 37.5, unit: '% return next period' });
  const sqlLine = normalizeResult({ kind: 'DataVisualizationNode', display: 'ActionsLineGraph', source: { kind: 'HogQLQuery' } },
    { results: [['2026-12-17', 4, 'x'], ['2026-12-18', 6, 'y']], columns: ['day', 'clicks', 'note'] });
  assert.deepEqual(sqlLine.series, [{ label: 'clicks', data: [4, 6], total: 10, lastValue: 6 }]);
  const sqlTable = normalizeResult({ kind: 'DataVisualizationNode', display: 'ActionsTable', source: { kind: 'HogQLQuery' } },
    { results: [['organic', 12, 0.4, 'extra']], columns: ['source', 'n', 'rate', 'x'] });
  assert.deepEqual(sqlTable, { kind: 'table', columns: ['source', 'n', 'rate'], rows: [['organic', '12', '0.4']] });
  assert.equal(normalizeResult({ source: { kind: 'HogQLQuery' } }, { results: [[7]] }).value, 7);
  assert.equal(normalizeResult(trendsQ, { results: null }).kind, 'empty');
  assert.equal(normalizeResult({ source: { kind: 'PathsQuery' } }, { results: [1] }).kind, 'other');
});

test('queryPayload unwraps insight nodes', () => {
  assert.deepEqual(queryPayload({ kind: 'InsightVizNode', source: { kind: 'TrendsQuery' } }), { kind: 'TrendsQuery' });
  assert.deepEqual(queryPayload({ kind: 'HogQLQuery', query: 'select 1' }), { kind: 'HogQLQuery', query: 'select 1' });
  assert.equal(queryPayload(null), null);
});

test('loadDashboard orders tiles by layout and runs each insight query', async () => {
  const dash = {
    name: 'Morning brief',
    tiles: [
      { id: 2, layouts: { sm: { x: 0, y: 5 } }, insight: { short_id: 'B', name: 'Funnel', query: { kind: 'InsightVizNode', source: { kind: 'FunnelsQuery' } }, result: null } },
      { id: 1, layouts: { sm: { x: 0, y: 0 } }, insight: { short_id: 'A', name: 'DAU', query: { kind: 'InsightVizNode', source: { kind: 'TrendsQuery' } }, result: null } },
      { id: 3, layouts: { sm: { x: 6, y: 0 } }, text: { body: 'note' } },
      { id: 4, deleted: true, insight: { short_id: 'C', name: 'Gone' } },
      { id: 5, layouts: { sm: { x: 6, y: 5 } }, insight: { short_id: 'D', name: 'Broken', query: { kind: 'InsightVizNode', source: { kind: 'TrendsQuery', bad: true } } } },
    ],
  };
  const posted = [];
  const fetchImpl = async (url, init) => {
    if (!init || !init.method) return json(dash);
    const q = JSON.parse(init.body).query;
    posted.push(q.kind);
    if (q.bad) return json({ detail: 'nope' }, 400);
    return json(q.kind === 'FunnelsQuery' ? { results: [{ name: 'a', count: 10 }, { name: 'b', count: 5 }] } : { results: [{ label: 'x', data: [1, 4], count: 5 }] });
  };
  const d = await loadDashboard({ host: 'https://eu.posthog.com', apiKey: 'k' }, '10001', '20001', { fetchImpl });
  assert.equal(d.name, 'Morning brief');
  assert.equal(d.url, 'https://eu.posthog.com/project/10001/dashboard/20001');
  assert.deepEqual(d.tiles.map((t) => t.name), ['DAU', 'Funnel', 'Broken']);
  assert.equal(d.tiles[0].kind, 'trend');
  assert.equal(d.tiles[0].url, 'https://eu.posthog.com/project/10001/insights/A');
  assert.equal(d.tiles[1].conversion, 0.5);
  assert.equal(d.tiles[2].kind, 'error');
  assert.match(d.tiles[2].error, /400/);
  assert.equal(posted.length, 3);
});

test('PosthogService collects selected projects and dashboards, resolves names', async () => {
  let settings = { posthogProjects: null, posthogDashboards: null };
  const cfg = { host: 'https://h', apiKey: 'k', projects: [], dashboards: [{ project: 10001, id: 1 }] };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    if (url.includes('/api/projects/?')) return json({ results: [{ id: 10001, name: 'Main', ingested_event: true }, { id: 10002, name: 'Website', ingested_event: true }] });
    if (url.includes('/dashboards/1/')) return json({ name: 'Brief', tiles: [] });
    if (url.endsWith('/query/')) return json({ results: [[1, 1, 1, 1, 1]] });
    return json({ results: [] });
  };
  const svc = new PosthogService({ cfg, settings: () => settings, fetchImpl });
  let r = await svc.collect();
  assert.deepEqual(r.selectedIds, ['10001', '10002']);
  assert.equal(r.projects.length, 2);
  assert.equal(r.dashboards[0].name, 'Brief');
  assert.deepEqual(r.selectedDashboards, [{ project: '10001', id: '1' }]);
  settings = { posthogProjects: ['10002'], posthogDashboards: [] };
  r = await svc.collect();
  assert.deepEqual(r.projects.map((p) => p.name), ['Website']);
  assert.equal(r.dashboards.length, 0);
  assert.equal(await svc.resolveProject('website'), '10002');
  assert.equal(await svc.resolveProject(10001), '10001');
  assert.equal(await svc.resolveProject(), '10002', 'defaults to the first selected project');
  await assert.rejects(svc.resolveProject('Nope'), /not found/);
  const listCalls = calls.filter((u) => u.includes('/api/projects/?')).length;
  assert.equal(listCalls, 1, 'project list is cached');
  assert.deepEqual(await new PosthogService({ cfg: { apiKey: '' } }).collect(), { configured: false, projects: [], available: [], dashboards: [] });
});

test('settings validation for PostHog selections', () => {
  assert.deepEqual(validateSettings({ posthogProjects: ['10001', 'x', 10002] }), { posthogProjects: ['10001', '10002'] });
  assert.deepEqual(validateSettings({ posthogProjects: null }), { posthogProjects: null });
  const many = Array.from({ length: 6 }, (_, i) => ({ project: '1', id: String(i) }));
  assert.equal(validateSettings({ posthogDashboards: many }).posthogDashboards.length, 4);
  assert.deepEqual(validateSettings({ posthogDashboards: [{ project: 'a', id: '1' }, { project: '2', id: '3' }] }), { posthogDashboards: [{ project: '2', id: '3' }] });
  assert.deepEqual(validateSettings({ posthogProjects: 'nope' }), {});
});

test('posthog-event ticker resolves a project by name and can count unique people', async () => {
  let sql;
  const fetchImpl = async (url, init) => { sql = JSON.parse(init.body).query.query; assert.match(url, /projects\/10001\//); return json({ results: [[12, 10]] }); };
  const r = await SOURCES['posthog-event']({ event: 'daily_active_user', project: 'Main', unique: true },
    { posthog: { host: 'h', apiKey: 'k', projects: [] }, fetchImpl, resolveProject: async (ref) => (ref === 'Main' ? '10001' : null) });
  assert.match(sql, /uniqIf\(person_id, timestamp >= today\(\)\)/);
  assert.deepEqual(r, { value: 12, compare: { label: 'yesterday', value: 10 }, sub: 'today · people' });
});
