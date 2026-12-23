// PostHog via the HogQL query API with a personal API key (scope: query:read).
import { dayKey } from './usage.js';

const DAY = 86400000;

export function sqlString(s) {
  return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

export function localTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

export async function hogql(cfg, projectId, query, fetchImpl = fetch) {
  const url = `${cfg.host}/api/projects/${encodeURIComponent(projectId)}/query/`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    let body = '';
    try { body = await res.text(); } catch { /* ignore */ }
    throw new Error(`PostHog ${res.status}: ${body.slice(0, 160)}`);
  }
  const json = await res.json();
  return Array.isArray(json.results) ? json.results : [];
}

function tzExpr(tz) {
  const safe = sqlString(tz || localTimezone());
  return {
    ts: `toTimeZone(timestamp, ${safe})`,
    today: `toStartOfDay(toTimeZone(now(), ${safe}))`,
    yday: `toStartOfDay(toTimeZone(now(), ${safe})) - INTERVAL 1 DAY`,
  };
}

export const QUERIES = {
  summary: (tz) => {
    const { ts, today, yday } = tzExpr(tz);
    return `SELECT countIf(event = '$pageview' AND ${ts} >= ${today}) AS pv_today, ` +
      `uniqIf(person_id, ${ts} >= ${today}) AS u_today, ` +
      `countIf(event = '$pageview' AND ${ts} < ${today}) AS pv_yday, ` +
      `uniqIf(person_id, ${ts} < ${today}) AS u_yday, ` +
      'uniqIf(distinct_id, timestamp >= now() - INTERVAL 5 MINUTE) AS live ' +
      `FROM events WHERE ${ts} >= ${yday}`;
  },
  series: (days, tz) => {
    const { ts, today } = tzExpr(tz);
    return `SELECT toString(toDate(${ts})) AS d, countIf(event = '$pageview') AS pv, uniq(person_id) AS u ` +
      `FROM events WHERE ${ts} >= ${today} - INTERVAL ${days - 1} DAY GROUP BY d ORDER BY d`;
  },
  topPages: (tz) => {
    const { ts, today } = tzExpr(tz);
    return 'SELECT properties.$pathname AS p, count() AS c FROM events ' +
      `WHERE event = '$pageview' AND ${ts} >= ${today} GROUP BY p ORDER BY c DESC LIMIT 5`;
  },
  events: (names, tz) => {
    const { ts, today, yday } = tzExpr(tz);
    return `SELECT event, countIf(${ts} >= ${today}) AS t, countIf(${ts} < ${today}) AS y FROM events ` +
      `WHERE event IN (${names.map(sqlString).join(', ')}) AND ${ts} >= ${yday} GROUP BY event`;
  },
};

export async function fetchProject(cfg, project, { fetchImpl = fetch, now = Date.now(), days = 14, timezone = localTimezone() } = {}) {
  const q = (sql) => hogql(cfg, project.id, sql, fetchImpl);
  const names = Array.isArray(project.events) ? project.events.filter(Boolean) : [];
  const [summary, series, pages, events] = await Promise.all([
    q(QUERIES.summary(timezone)),
    q(QUERIES.series(days, timezone)),
    q(QUERIES.topPages(timezone)),
    names.length ? q(QUERIES.events(names, timezone)) : Promise.resolve([]),
  ]);

  const s = summary[0] || [0, 0, 0, 0, 0];
  const byDate = new Map(series.map((r) => [String(r[0]), { pageviews: Number(r[1]) || 0, visitors: Number(r[2]) || 0 }]));
  const filled = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(now - i * DAY);
    filled.push({ date: k, ...(byDate.get(k) || { pageviews: 0, visitors: 0 }) });
  }
  const evMap = new Map(events.map((r) => [String(r[0]), { today: Number(r[1]) || 0, yesterday: Number(r[2]) || 0 }]));

  return {
    id: String(project.id),
    name: project.name || `Project ${project.id}`,
    live: Number(s[4]) || 0,
    today: { pageviews: Number(s[0]) || 0, visitors: Number(s[1]) || 0 },
    yesterday: { pageviews: Number(s[2]) || 0, visitors: Number(s[3]) || 0 },
    series: filled,
    topPages: pages.map((r) => ({ path: r[0] == null ? '(none)' : String(r[0]), views: Number(r[1]) || 0 })),
    events: names.map((n) => ({ name: n, ...(evMap.get(n) || { today: 0, yesterday: 0 }) })),
  };
}

export async function collectPosthog(cfg, opts = {}) {
  if (!cfg || !cfg.apiKey || !Array.isArray(cfg.projects) || cfg.projects.length === 0) {
    return { configured: false, projects: [] };
  }
  const projects = await Promise.all(cfg.projects.map((p) =>
    fetchProject(cfg, p, opts).catch((err) => ({
      id: String(p.id), name: p.name || `Project ${p.id}`, error: err.message,
    }))));
  return { configured: true, projects };
}

// ---------------------------------------------------------------------------
// Project discovery, project selection and dashboards.

async function getJson(cfg, pathOrUrl, fetchImpl, timeoutMs = 25000) {
  const url = /^https?:/.test(pathOrUrl) ? pathOrUrl : `${cfg.host}${pathOrUrl}`;
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${cfg.apiKey}` }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    let body = '';
    try { body = await res.text(); } catch { /* ignore */ }
    throw new Error(`PostHog ${res.status}: ${body.slice(0, 160)}`);
  }
  return res.json();
}

async function listAll(cfg, path, fetchImpl) {
  const out = [];
  let next = path;
  for (let i = 0; next && i < 20; i++) {
    const j = await getJson(cfg, next, fetchImpl);
    out.push(...(j.results || []));
    next = j.next || null;
  }
  return out;
}

export async function listProjects(cfg, fetchImpl = fetch) {
  const rows = await listAll(cfg, '/api/projects/?limit=100', fetchImpl);
  return rows.map((p) => ({ id: String(p.id), name: p.name || `Project ${p.id}`, hasEvents: p.ingested_event !== false }));
}

export async function listDashboards(cfg, projectId, fetchImpl = fetch) {
  const rows = await listAll(cfg, `/api/projects/${encodeURIComponent(projectId)}/dashboards/?limit=200`, fetchImpl);
  return rows.filter((d) => !d.deleted).map((d) => ({ id: String(d.id), name: d.name || `Dashboard ${d.id}`, pinned: !!d.pinned, description: d.description || '' }))
    .sort((a, b) => (b.pinned - a.pinned) || a.name.localeCompare(b.name));
}

// Which projects to show: the screen setting, else the ids in config.json,
// else every project that has received events.
export function selectProjects(available, configured, setting) {
  const overrides = new Map((configured || []).map((p) => [String(p.id), p]));
  const base = available && available.length ? available : (configured || []).map((p) => ({ id: String(p.id), name: p.name, hasEvents: true }));
  let ids;
  if (Array.isArray(setting)) ids = setting.map(String);
  else if (overrides.size) ids = [...overrides.keys()];
  else ids = base.filter((p) => p.hasEvents).map((p) => p.id);
  const wanted = new Set(ids);
  return base.filter((p) => wanted.has(p.id)).map((p) => {
    const o = overrides.get(p.id) || {};
    return { id: p.id, name: o.name || p.name, events: Array.isArray(o.events) ? o.events : [] };
  });
}

const last = (a, n) => (a.length > n ? a.slice(a.length - n) : a);
const numOr0 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// Turns an insight's query response into something a small tile can draw.
export function normalizeResult(query, response) {
  const q = query || {};
  const src = q.source || q;
  const kind = src.kind || q.kind || '';
  const res = response && response.results !== undefined ? response.results : response && response.result;
  if (res == null) return { kind: 'empty' };

  if (kind === 'TrendsQuery' || kind === 'StickinessQuery' || kind === 'LifecycleQuery') {
    const display = (src.trendsFilter && src.trendsFilter.display) || '';
    const series = (Array.isArray(res) ? res : []).map((s) => {
      const data = (s.data || []).map(numOr0);
      const rawLabels = Array.isArray(s.days) && s.days.length ? s.days : (Array.isArray(s.labels) ? s.labels : []);
      return {
        label: String(s.label || (s.action && s.action.name) || s.status || ''),
        data: last(data, 30),
        labels: rawLabels.length ? last(rawLabels.map(String), 30) : [],
        total: s.aggregated_value != null ? numOr0(s.aggregated_value) : (s.count != null ? numOr0(s.count) : data.reduce((a, b) => a + b, 0)),
        lastValue: data.length ? data[data.length - 1] : null,
      };
    });
    if (!series.length) return { kind: 'empty' };
    if (display === 'BoldNumber') return { kind: 'number', value: series[0].total };
    if (/Pie|BarValue|ActionsTable|WorldMap/.test(display)) {
      return { kind: 'bars', items: series.map((s) => ({ label: s.label, value: s.total })).sort((a, b) => b.value - a.value).slice(0, 10) };
    }
    return {
      kind: 'trend',
      series: series.slice(0, 4).map((s) => (s.labels.length
        ? { label: s.label, data: s.data, labels: s.labels, total: s.total, lastValue: s.lastValue }
        : { label: s.label, data: s.data, total: s.total, lastValue: s.lastValue })),
    };
  }

  if (kind === 'FunnelsQuery') {
    const steps = Array.isArray(res) && Array.isArray(res[0]) ? res[0] : (Array.isArray(res) ? res : []);
    const out = steps.map((s) => ({ name: String(s.custom_name || s.name || ''), count: numOr0(s.count) }));
    if (!out.length) return { kind: 'empty' };
    return { kind: 'funnel', steps: out.slice(0, 6), conversion: out[0].count ? out[out.length - 1].count / out[0].count : 0 };
  }

  if (kind === 'RetentionQuery') {
    const rows = (Array.isArray(res) ? res : []).filter((r) => r.values && r.values.length > 1 && r.values[0].count);
    if (!rows.length) return { kind: 'empty' };
    const day1 = rows.map((r) => numOr0(r.values[1].count) / r.values[0].count);
    return { kind: 'number', value: Math.round((day1.reduce((a, b) => a + b, 0) / day1.length) * 1000) / 10, unit: '% return next period' };
  }

  if (kind === 'HogQLQuery' || kind === 'EventsQuery') {
    const rows = Array.isArray(res) ? res : [];
    const columns = (response && response.columns) || [];
    if (!rows.length) return { kind: 'empty' };
    const display = q.display || '';
    if (display === 'BoldNumber' || (rows.length === 1 && rows[0].length === 1)) return { kind: 'number', value: numOr0(rows[0][0]) };
    if (/Line|Bar|Area/.test(display) && rows[0].length >= 2) {
      const numericCols = rows[0].map((v, i) => i).filter((i) => i > 0 && rows.every((r) => Number.isFinite(Number(r[i]))));
      if (numericCols.length) {
        return { kind: 'trend', series: numericCols.slice(0, 3).map((i) => {
          const data = last(rows.map((r) => numOr0(r[i])), 30);
          return { label: String(columns[i] || ''), data, total: data.reduce((a, b) => a + b, 0), lastValue: data[data.length - 1] };
        }) };
      }
    }
    return { kind: 'table', columns: columns.slice(0, 3).map(String), rows: rows.slice(0, 10).map((r) => r.slice(0, 3).map((c) => (c == null ? '' : String(c)))) };
  }

  return { kind: 'other' };
}

export function queryPayload(query) {
  if (!query) return null;
  if (['InsightVizNode', 'DataVisualizationNode', 'DataTableNode'].includes(query.kind)) return query.source || null;
  return query;
}

export async function runQuery(cfg, projectId, query, fetchImpl = fetch) {
  const res = await fetchImpl(`${cfg.host}/api/projects/${encodeURIComponent(projectId)}/query/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    let body = '';
    try { body = await res.text(); } catch { /* ignore */ }
    throw new Error(`PostHog ${res.status}: ${body.slice(0, 120)}`);
  }
  return res.json();
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function loadDashboard(cfg, projectId, dashboardId, { fetchImpl = fetch, maxTiles = 12 } = {}) {
  const d = await getJson(cfg, `/api/projects/${encodeURIComponent(projectId)}/dashboards/${encodeURIComponent(dashboardId)}/`, fetchImpl, 30000);
  const allTiles = (d.tiles || [])
    .filter((t) => !t.deleted && t.insight && !t.insight.deleted)
    .sort((a, b) => {
      const la = (a.layouts && (a.layouts.sm || a.layouts.lg)) || {};
      const lb = (b.layouts && (b.layouts.sm || b.layouts.lg)) || {};
      return ((la.y || 0) - (lb.y || 0)) || ((la.x || 0) - (lb.x || 0));
    });
  const tiles = allTiles.slice(0, maxTiles);
  const omitted = allTiles.slice(maxTiles).map((t) => t.insight.name || t.insight.derived_name || 'Untitled insight');
  const base = `${cfg.host}/project/${projectId}`;
  const out = await mapLimit(tiles, 3, async (t) => {
    const ins = t.insight;
    const tile = {
      id: String(t.id),
      name: ins.name || ins.derived_name || 'Untitled insight',
      description: ins.description || '',
      url: `${base}/insights/${ins.short_id}`,
    };
    try {
      const payload = queryPayload(ins.query);
      if (!payload) return { ...tile, kind: 'other' };
      const fresh = ins.result != null ? { results: ins.result, columns: ins.columns } : await runQuery(cfg, projectId, payload, fetchImpl);
      return { ...tile, ...normalizeResult(ins.query, fresh) };
    } catch (e) {
      return { ...tile, kind: 'error', error: e.message };
    }
  });
  return {
    projectId: String(projectId),
    id: String(dashboardId),
    name: d.name || `Dashboard ${dashboardId}`,
    url: `${base}/dashboard/${dashboardId}`,
    tiles: out,
    total: allTiles.length,
    ...(omitted.length ? { omitted } : {}),
  };
}

export class PosthogService {
  constructor({ cfg, settings = () => ({}), fetchImpl = fetch, now = () => Date.now(), days = 14 }) {
    Object.assign(this, { cfg, settings, fetchImpl, now, days });
    this.available = null;
    this.availableAt = 0;
    this.discoveryError = null;
    this.dashCache = new Map();
  }

  configured() { return !!(this.cfg && this.cfg.apiKey); }

  async projects(force = false) {
    if (!this.configured()) return [];
    if (!force && this.available && this.now() - this.availableAt < 3600000) return this.available;
    try {
      this.available = await listProjects(this.cfg, this.fetchImpl);
      this.availableAt = this.now();
      this.discoveryError = null;
    } catch (e) {
      this.discoveryError = e.message;
      if (!this.available) this.available = [];
    }
    return this.available;
  }

  async dashboards(projectId) {
    const hit = this.dashCache.get(projectId);
    if (hit && this.now() - hit.at < 600000) return hit.list;
    const list = await listDashboards(this.cfg, projectId, this.fetchImpl);
    this.dashCache.set(projectId, { at: this.now(), list });
    return list;
  }

  async resolveProject(ref) {
    if (ref == null || ref === '') {
      const sel = selectProjects(await this.projects(), this.cfg.projects, this.settings().posthogProjects);
      return sel[0] ? sel[0].id : null;
    }
    if (/^\d+$/.test(String(ref))) return String(ref);
    const found = (await this.projects()).find((p) => p.name.toLowerCase() === String(ref).toLowerCase());
    if (!found) throw new Error(`PostHog project "${ref}" not found`);
    return found.id;
  }

  selectedDashboards() {
    const s = this.settings().posthogDashboards;
    const list = Array.isArray(s) ? s : (this.cfg.dashboards || []);
    return list.slice(0, 4).map((d) => ({ project: String(d.project), id: String(d.id) }));
  }

  async collect() {
    if (!this.configured()) return { configured: false, projects: [], available: [], dashboards: [] };
    const available = await this.projects();
    const chosen = selectProjects(available, this.cfg.projects, this.settings().posthogProjects);
    const projectNames = new Map(available.map((p) => [String(p.id), p.name]));
    for (const p of (this.cfg.projects || [])) {
      if (p && p.id != null && p.name) projectNames.set(String(p.id), p.name);
    }
    const opts = { fetchImpl: this.fetchImpl, now: this.now(), days: this.days };
    const [projects, dashboards] = await Promise.all([
      Promise.all(chosen.map((p) => fetchProject(this.cfg, p, opts).catch((err) => ({ id: p.id, name: p.name, error: err.message })))),
      Promise.all(this.selectedDashboards().map((d) => loadDashboard(this.cfg, d.project, d.id, { fetchImpl: this.fetchImpl })
        .then((res) => ({ ...res, projectName: projectNames.get(String(d.project)) || '' }))
        .catch((err) => ({ projectId: d.project, projectName: projectNames.get(String(d.project)) || '', id: d.id, name: 'Dashboard', error: err.message, tiles: [] })))),
    ]);
    return {
      configured: true,
      projects,
      selectedIds: chosen.map((p) => p.id),
      available,
      discoveryError: this.discoveryError,
      dashboards,
      selectedDashboards: this.selectedDashboards(),
    };
  }
}
