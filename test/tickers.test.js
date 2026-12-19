import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES, TickerService, substitute, getPath, monthlyAmount } from '../src/tickers.js';

function memStore(init = {}) { let d = init; return { get: () => d, set: (x) => { d = x; return d; } }; }
function events() { const alerts = []; const sent = []; return { alerts, sent, alert: (a) => alerts.push(a), send: (t, d) => sent.push([t, d]) }; }
const json = (body, init = {}) => ({ ok: true, status: 200, headers: new Map(Object.entries(init.headers || {})), json: async () => body });

test('substitute and getPath', () => {
  assert.equal(substitute('Bearer ${K}', { K: 'abc' }), 'Bearer abc');
  assert.deepEqual(substitute({ a: ['${X}'] }, {}), { a: [''] });
  assert.equal(getPath({ data: { items: [{ n: 5 }] } }, 'data.items.0.n'), 5);
  assert.equal(getPath({ a: 1 }, 'b.c'), undefined);
});

test('stripe MRR normalizes intervals and paginates', async () => {
  assert.equal(monthlyAmount({ price: { unit_amount: 12000, recurring: { interval: 'year', interval_count: 1 } }, quantity: 1 }), 10);
  assert.equal(monthlyAmount({ price: { unit_amount: 1000, recurring: { interval: 'month', interval_count: 3 } }, quantity: 3 }), 10);
  const pages = [
    { data: [{ id: 's1', items: { data: [{ price: { unit_amount: 2900, recurring: { interval: 'month' } }, quantity: 1 }] } }], has_more: true },
    { data: [{ id: 's2', items: { data: [{ price: { unit_amount: 24000, recurring: { interval: 'year' } }, quantity: 1 }] } }], has_more: false },
  ];
  const urls = [];
  const fetchImpl = async (url, init) => { urls.push(url); assert.equal(init.headers.Authorization, 'Bearer sk_test'); return json(pages.shift()); };
  const r = await SOURCES.stripe({ metric: 'mrr' }, { env: { STRIPE_SECRET_KEY: 'sk_test' }, fetchImpl, now: Date.now() });
  assert.equal(r.value, 49);
  assert.equal(r.sub, '2 active subs');
  assert.match(urls[1], /starting_after=s1/);
  await assert.rejects(SOURCES.stripe({ metric: 'mrr' }, { env: {}, fetchImpl, now: 0 }), /STRIPE_SECRET_KEY/);
});

test('stripe revenue today subtracts refunds and skips failures', async () => {
  const fetchImpl = async () => json({ data: [
    { status: 'succeeded', paid: true, amount: 5000, amount_refunded: 1000 },
    { status: 'failed', paid: false, amount: 9999 },
  ], has_more: false });
  const r = await SOURCES.stripe({ metric: 'revenue_today' }, { env: { STRIPE_SECRET_KEY: 'k' }, fetchImpl, now: Date.now() });
  assert.equal(r.value, 40);
});

test('supabase counts via content-range', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, status: 206, headers: new Map([['content-range', '0-0/37']]) }; };
  const r = await SOURCES.supabase({ table: 'profiles', since: 'today' }, { env: { SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SERVICE_KEY: 'svc' }, fetchImpl, now: Date.now() });
  assert.equal(r.value, 37);
  assert.match(seen.url, /^https:\/\/x\.supabase\.co\/rest\/v1\/profiles\?select=id&created_at=gte\./);
  assert.equal(seen.init.headers.Prefer, 'count=exact');
});

test('json and command sources', async () => {
  const fetchImpl = async (url, init) => { assert.equal(init.headers.Authorization, 'Bearer t0k'); return json({ data: { replies: 4 } }); };
  const r = await SOURCES.json({ url: 'https://api.example.com', path: 'data.replies', headers: { Authorization: 'Bearer ${TOKEN}' } }, { env: { TOKEN: 't0k' }, fetchImpl });
  assert.equal(r.value, 4);
  const run = async () => ({ stdout: '{"value": 7, "sub": "unread"}\n' });
  assert.deepEqual(await SOURCES.command({ cmd: 'x' }, { run, env: {} }), { value: 7, sub: 'unread', compare: undefined });
  const run2 = async () => ({ stdout: '12\n' });
  assert.equal((await SOURCES.command({ cmd: 'x' }, { run: run2, env: {} })).value, 12);
  await assert.rejects(SOURCES.command({ cmd: 'x' }, { run: async () => ({ stdout: 'oops' }), env: {} }), /not a number/);
});

test('posthog-event compares with yesterday', async () => {
  const fetchImpl = async (url, init) => {
    assert.match(JSON.parse(init.body).query.query, /event = 'signup_completed'/);
    return json({ results: [[3, 1]] });
  };
  const r = await SOURCES['posthog-event']({ event: 'signup_completed', project: '9' }, { posthog: { host: 'h', apiKey: 'k', projects: [] }, fetchImpl });
  assert.deepEqual(r, { value: 3, compare: { label: 'yesterday', value: 1 }, sub: 'today' });
});

test('TickerService alerts on increases within a day, keeps history, survives errors', async () => {
  let value = 2;
  let broken = false;
  const run = async () => { if (broken) throw new Error('script failed'); return { stdout: String(value) }; };
  const ev = events();
  const store = memStore();
  const svc = new TickerService({ defs: [{ id: 'leads', label: 'Leads', type: 'command', cmd: 'x' }, { id: 'bad', type: 'nope' }], store, events: ev, run, env: {} });
  let r = await svc.refresh();
  assert.equal(r[0].value, 2);
  assert.match(r[1].error, /unknown ticker type/);
  assert.equal(ev.alerts.length, 0, 'no alert on first sample');
  value = 5;
  r = await svc.refresh();
  assert.equal(ev.alerts.length, 1);
  assert.equal(ev.alerts[0].title, 'Leads +3');
  assert.deepEqual(r[0].history, [2, 5]);
  value = 4;
  await svc.refresh();
  assert.equal(ev.alerts.length, 1, 'no alert on decrease');
  broken = true;
  r = await svc.refresh();
  assert.equal(r[0].value, 4, 'last value kept on error');
  assert.equal(r[0].error, 'script failed');
  assert.ok(ev.sent.some(([t]) => t === 'tickers'));
});

test('paddle MRR normalizes billing cycles, filters currency, paginates', async () => {
  const sub = (id, cur, amount, interval, frequency = 1, quantity = 1) => ({
    id, currency_code: cur, items: [{ status: 'active', quantity, price: { unit_price: { amount: String(amount) }, billing_cycle: { interval, frequency } } }],
  });
  const pages = [
    { data: [sub('a', 'EUR', 2900, 'month'), sub('b', 'EUR', 24000, 'year')], meta: { pagination: { has_more: true, next: 'https://api.paddle.com/subscriptions?after=b' } } },
    { data: [sub('c', 'EUR', 3000, 'month', 3, 2), sub('d', 'USD', 9900, 'month')], meta: { pagination: { has_more: false } } },
  ];
  const urls = [];
  const fetchImpl = async (url, init) => { urls.push(url); assert.equal(init.headers.Authorization, 'Bearer pdl_live_apikey_x'); return json(pages.shift()); };
  const env = { PADDLE_API_KEY: 'pdl_live_apikey_x' };
  const r = await SOURCES.paddle({ metric: 'mrr', currency: 'EUR' }, { env, fetchImpl, now: Date.now() });
  assert.equal(r.value, 69); // 29 + 20 + (30*2/3)
  assert.equal(r.sub, '3 active subs · +1 in other currencies');
  assert.match(urls[0], /^https:\/\/api\.paddle\.com\/subscriptions\?per_page=200&status=active/);
  assert.equal(urls[1], 'https://api.paddle.com/subscriptions?after=b');
  await assert.rejects(SOURCES.paddle({ metric: 'mrr' }, { env: {}, fetchImpl, now: 0 }), /PADDLE_API_KEY/);
});

test('paddle revenue today sums completed transactions excluding tax; sandbox keys use the sandbox API', async () => {
  let seen;
  const fetchImpl = async (url) => { seen = url; return json({ data: [
    { currency_code: 'EUR', details: { totals: { total: '12100', tax: '2100' } } },
    { currency_code: 'EUR', details: { totals: { total: '5000', tax: '0' } } },
    { currency_code: 'GBP', details: { totals: { total: '9999', tax: '0' } } },
  ], meta: { pagination: { has_more: false } } }); };
  const r = await SOURCES.paddle({ metric: 'revenue_today', currency: 'EUR' }, { env: { PADDLE_API_KEY: 'pdl_sdbx_apikey_y' }, fetchImpl, now: Date.now() });
  assert.equal(r.value, 150);
  assert.equal(r.sub, '2 payments today, excl. tax · +1 in other currencies');
  assert.match(seen, /^https:\/\/sandbox-api\.paddle\.com\/transactions\?/);
  assert.match(decodeURIComponent(seen), /status=completed&billed_at\[GTE\]=\d{4}-/);
  const n = await SOURCES.paddle({ metric: 'active_subscriptions' }, { env: { PADDLE_API_KEY: 'k', PADDLE_ENVIRONMENT: 'production' }, fetchImpl: async () => json({ data: [{}, {}], meta: {} }), now: 0 });
  assert.deepEqual(n, { value: 2, sub: 'active now' });
});
