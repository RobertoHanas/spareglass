import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectPosthog, sqlString, QUERIES } from '../src/posthog.js';
import { dayKey } from '../src/usage.js';

const NOW = new Date(2026, 11, 19, 12, 0, 0).getTime();

function fakeFetch(calls) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, auth: init.headers.Authorization, sql: body.query.query });
    const sql = body.query.query;
    let results = [];
    if (sql.includes('AS live')) results = [[120, 40, 300, 90, 3]];
    else if (sql.includes('toDate(timestamp)')) results = [[dayKey(NOW), 120, 40], [dayKey(NOW - 86400000), 300, 90]];
    else if (sql.includes('$pathname')) results = [['/', 80], [null, 5]];
    else if (sql.includes('event IN')) results = [['signup', 4, 6]];
    return { ok: true, status: 200, json: async () => ({ results }) };
  };
}

test('unconfigured PostHog returns configured:false without network', async () => {
  const r = await collectPosthog({ apiKey: '', projects: [] }, { fetchImpl: () => { throw new Error('no'); } });
  assert.deepEqual(r, { configured: false, projects: [] });
});

test('maps HogQL results into dashboard shape', async () => {
  const calls = [];
  const cfg = { host: 'https://eu.posthog.com', apiKey: 'phx_1', projects: [{ id: 42, name: 'Website', events: ['signup', 'trial'] }] };
  const r = await collectPosthog(cfg, { fetchImpl: fakeFetch(calls), now: NOW, days: 7 });
  assert.equal(r.configured, true);
  const p = r.projects[0];
  assert.equal(calls.length, 4);
  assert.equal(calls[0].url, 'https://eu.posthog.com/api/projects/42/query/');
  assert.equal(calls[0].auth, 'Bearer phx_1');
  assert.deepEqual(p.today, { pageviews: 120, visitors: 40 });
  assert.deepEqual(p.yesterday, { pageviews: 300, visitors: 90 });
  assert.equal(p.live, 3);
  assert.equal(p.series.length, 7);
  assert.equal(p.series[6].visitors, 40);
  assert.equal(p.series[5].visitors, 90);
  assert.equal(p.series[0].visitors, 0, 'missing days are filled with zero');
  assert.deepEqual(p.topPages[1], { path: '(none)', views: 5 });
  assert.deepEqual(p.events, [{ name: 'signup', today: 4, yesterday: 6 }, { name: 'trial', today: 0, yesterday: 0 }]);
});

test('a failing project reports its error without breaking others', async () => {
  const cfg = { host: 'h', apiKey: 'k', projects: [{ id: 1, name: 'A' }] };
  const r = await collectPosthog(cfg, { fetchImpl: async () => ({ ok: false, status: 403, text: async () => 'forbidden' }) });
  assert.match(r.projects[0].error, /403/);
});

test('event names are escaped for HogQL', () => {
  assert.equal(sqlString("it's"), "'it\\'s'");
  assert.equal(sqlString('a\\b'), "'a\\\\b'");
  assert.ok(QUERIES.events(["x'); DROP"]).includes("'x\\'); DROP'"));
});
