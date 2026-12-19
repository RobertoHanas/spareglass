// Business tickers: small numbers worth glancing at, with change alerts and
// a value history for sparklines. Sources: posthog-event, stripe, supabase,
// json, command. Secrets come from .env and can be referenced as ${VAR}.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { hogql, sqlString } from './posthog.js';

const execFileP = promisify(execFile);

export function substitute(value, env) {
  if (typeof value === 'string') return value.replace(/\$\{(\w+)\}/g, (_, k) => (env[k] != null ? env[k] : ''));
  if (Array.isArray(value)) return value.map((v) => substitute(v, env));
  if (value && typeof value === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = substitute(v, env);
    return o;
  }
  return value;
}

export function getPath(obj, p) {
  if (!p) return obj;
  return String(p).split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
}

function startOfDay(now) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function num(v, what) {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${what} is not a number`);
  return n;
}

export function monthlyAmount(item) {
  const price = item.price || item.plan || {};
  const unit = price.unit_amount != null ? price.unit_amount : (price.amount || 0);
  const qty = item.quantity || 1;
  const rec = price.recurring || { interval: price.interval, interval_count: price.interval_count };
  const every = rec.interval_count || 1;
  const perMonth = { day: 30, week: 52 / 12, month: 1, year: 1 / 12 }[rec.interval] || 1;
  return (unit * qty * perMonth) / every / 100;
}

async function stripeList(path, params, key, fetchImpl) {
  const items = [];
  let after = null;
  for (let page = 0; page < 50; page++) {
    const q = new URLSearchParams({ limit: '100', ...params });
    if (after) q.set('starting_after', after);
    const res = await fetchImpl(`https://api.stripe.com/v1/${path}?${q}`, {
      headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`Stripe ${res.status}`);
    const j = await res.json();
    items.push(...j.data);
    if (!j.has_more || !j.data.length) break;
    after = j.data[j.data.length - 1].id;
  }
  return items;
}

// Paddle Billing: amounts are strings in the currency's lowest unit.
export function paddleBase(env) {
  const key = env.PADDLE_API_KEY || '';
  const sandbox = env.PADDLE_ENVIRONMENT === 'sandbox' || (!env.PADDLE_ENVIRONMENT && key.startsWith('pdl_sdbx_'));
  return sandbox ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com';
}

export function paddleMonthly(item) {
  const price = item.price || {};
  const amount = Number((price.unit_price && price.unit_price.amount) || 0);
  const cycle = price.billing_cycle || {};
  const perMonth = { day: 30, week: 52 / 12, month: 1, year: 1 / 12 }[cycle.interval];
  if (!perMonth) return 0; // one-time charge, not recurring
  return (amount * (item.quantity || 1) * perMonth) / (cycle.frequency || 1) / 100;
}

async function paddleList(path, params, env, fetchImpl) {
  const key = env.PADDLE_API_KEY;
  const items = [];
  let url = `${paddleBase(env)}/${path}?${new URLSearchParams({ per_page: '200', ...params })}`;
  for (let page = 0; url && page < 50; page++) {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`Paddle ${res.status}`);
    const j = await res.json();
    items.push(...(j.data || []));
    const pg = j.meta && j.meta.pagination;
    url = pg && pg.has_more && pg.next ? pg.next : null;
  }
  return items;
}

export const SOURCES = {
  async paddle(def, { env, fetchImpl, now }) {
    if (!env.PADDLE_API_KEY) throw new Error('PADDLE_API_KEY missing');
    const cur = def.currency ? String(def.currency).toUpperCase() : null;
    const other = (n) => (n ? ` · +${n} in other currencies` : '');
    if (def.metric === 'mrr' || def.metric === 'active_subscriptions') {
      const subs = await paddleList('subscriptions', { status: 'active' }, env, fetchImpl);
      if (def.metric === 'active_subscriptions') return { value: subs.length, sub: 'active now' };
      let mrr = 0, skipped = 0;
      for (const s of subs) {
        if (cur && s.currency_code && s.currency_code !== cur) { skipped++; continue; }
        mrr += (s.items || []).filter((it) => it.status !== 'inactive').reduce((a, it) => a + paddleMonthly(it), 0);
      }
      return { value: Math.round(mrr * 100) / 100, sub: `${subs.length - skipped} active subs${other(skipped)}` };
    }
    if (def.metric === 'revenue_today') {
      const since = new Date(startOfDay(now)).toISOString();
      const txs = await paddleList('transactions', { status: 'completed', 'billed_at[GTE]': since }, env, fetchImpl);
      let sum = 0, n = 0, skipped = 0;
      for (const t of txs) {
        if (cur && t.currency_code && t.currency_code !== cur) { skipped++; continue; }
        const tot = (t.details && t.details.totals) || {};
        sum += (Number(tot.total || 0) - Number(tot.tax || 0)) / 100;
        n++;
      }
      return { value: Math.round(sum * 100) / 100, sub: `${n} payments today, excl. tax${other(skipped)}` };
    }
    throw new Error(`unknown paddle metric ${def.metric}`);
  },

  async 'posthog-event'(def, { posthog, fetchImpl, resolveProject }) {
    if (!posthog || !posthog.apiKey) throw new Error('PostHog key missing');
    const project = resolveProject ? await resolveProject(def.project) : (def.project || (posthog.projects[0] && posthog.projects[0].id));
    if (!project) throw new Error('no PostHog project for this ticker');
    const week = def.period === '7d';
    const agg = (cond) => (def.unique ? `uniqIf(person_id, ${cond})` : `countIf(${cond})`);
    const sql = week
      ? `SELECT ${agg('timestamp >= today() - INTERVAL 6 DAY')}, ${agg('timestamp < today() - INTERVAL 6 DAY')} FROM events WHERE event = ${sqlString(def.event)} AND timestamp >= today() - INTERVAL 13 DAY`
      : `SELECT ${agg('timestamp >= today()')}, ${agg('timestamp < today()')} FROM events WHERE event = ${sqlString(def.event)} AND timestamp >= yesterday()`;
    const rows = await hogql(posthog, project, sql, fetchImpl);
    const r = rows[0] || [0, 0];
    const what = def.unique ? 'people' : '';
    return { value: Number(r[0]) || 0, compare: { label: week ? 'prev 7d' : 'yesterday', value: Number(r[1]) || 0 }, sub: [week ? 'last 7 days' : 'today', what].filter(Boolean).join(' · ') };
  },

  async stripe(def, { env, fetchImpl, now }) {
    const key = env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY missing');
    const since = String(Math.floor(startOfDay(now) / 1000));
    if (def.metric === 'mrr') {
      const subs = await stripeList('subscriptions', { status: 'active' }, key, fetchImpl);
      const mrr = subs.reduce((a, s) => a + ((s.items && s.items.data) || []).reduce((b, it) => b + monthlyAmount(it), 0), 0);
      return { value: Math.round(mrr * 100) / 100, sub: `${subs.length} active subs` };
    }
    if (def.metric === 'revenue_today') {
      const ch = await stripeList('charges', { 'created[gte]': since }, key, fetchImpl);
      const ok = ch.filter((c) => c.status === 'succeeded' && c.paid);
      const sum = ok.reduce((a, c) => a + (c.amount - (c.amount_refunded || 0)), 0) / 100;
      return { value: sum, sub: `${ok.length} payments today` };
    }
    if (def.metric === 'customers_today') {
      const cs = await stripeList('customers', { 'created[gte]': since }, key, fetchImpl);
      return { value: cs.length, sub: 'new today' };
    }
    throw new Error(`unknown stripe metric ${def.metric}`);
  },

  async supabase(def, { env, fetchImpl, now }) {
    const url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
    const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_KEY missing');
    const q = new URLSearchParams({ select: def.select || 'id' });
    const col = def.column || 'created_at';
    if (def.since === 'today') q.append(col, `gte.${new Date(startOfDay(now)).toISOString()}`);
    if (def.since === '24h') q.append(col, `gte.${new Date(now - 86400000).toISOString()}`);
    for (const [k, v] of Object.entries(def.filter || {})) q.append(k, v);
    const res = await fetchImpl(`${url}/rest/v1/${encodeURIComponent(def.table)}?${q}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'count=exact', Range: '0-0' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok && res.status !== 206) throw new Error(`Supabase ${res.status}`);
    const range = res.headers.get('content-range') || '';
    const total = range.split('/')[1];
    return { value: num(total, 'Supabase count'), sub: def.since ? (def.since === 'today' ? 'today' : 'last 24h') : 'total' };
  },

  async json(def, { env, fetchImpl }) {
    const d = substitute(def, env);
    const res = await fetchImpl(d.url, {
      method: d.method || 'GET',
      headers: d.headers || {},
      body: d.body ? JSON.stringify(d.body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    return { value: num(getPath(j, d.path), d.path || 'response'), sub: d.subPath ? String(getPath(j, d.subPath)) : d.sub };
  },

  async command(def, { run, env }) {
    const d = substitute(def, env);
    const { stdout } = await run(d.cmd, d.args || [], { timeout: 30000, cwd: d.cwd });
    const out = String(stdout).trim();
    if (out.startsWith('{')) {
      const j = JSON.parse(out);
      return { value: num(j.value, 'command value'), sub: j.sub, compare: j.compare };
    }
    return { value: num(out, 'command output'), sub: d.sub };
  },
};

export class TickerService {
  constructor({ defs = [], store, events, env = process.env, posthog = null, resolveProject = null, fetchImpl = fetch, run = execFileP, now = () => Date.now() }) {
    Object.assign(this, { defs, store, events, env, posthog, resolveProject, fetchImpl, run, now });
    this.results = [];
  }

  async refresh() {
    const state = this.store.get();
    const ctx = { env: this.env, posthog: this.posthog, resolveProject: this.resolveProject, fetchImpl: this.fetchImpl, run: this.run, now: this.now() };
    const results = await Promise.all(this.defs.map(async (def, i) => {
      const id = String(def.id || `ticker-${i}`);
      const prev = state[id] || { history: [] };
      const base = { id, label: def.label || id, format: def.format || (def.metric === 'mrr' || def.metric === 'revenue_today' ? 'money' : 'number'), currency: def.currency || 'EUR' };
      try {
        const src = SOURCES[def.type];
        if (!src) throw new Error(`unknown ticker type ${def.type}`);
        const r = await src(def, ctx);
        const t = this.now();
        const history = (prev.history || []).concat([{ t, v: r.value }]).slice(-48);
        if (def.alert !== false && prev.value != null && r.value > prev.value && prev.day === dayOf(t)) {
          const diff = Math.round((r.value - prev.value) * 100) / 100;
          this.events.alert({ kind: 'ticker', level: 'info', title: `${base.label} +${diff}`, body: `now ${r.value}` });
        }
        state[id] = { value: r.value, day: dayOf(t), history, changedAt: r.value !== prev.value ? t : (prev.changedAt || t) };
        return { ...base, ...r, history: history.map((h) => h.v), updatedAt: t, changedAt: state[id].changedAt };
      } catch (e) {
        return { ...base, value: prev.value != null ? prev.value : null, history: (prev.history || []).map((h) => h.v), error: e.message };
      }
    }));
    this.store.set(state);
    this.results = results;
    this.events.send('tickers', results);
    return results;
  }
}

function dayOf(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
