// Ops integrations: Google Search Console, App Store Connect, Apple release
// blockers, GitHub and Sparkle appcasts. No dependencies: JWTs are signed
// with node:crypto, gzip reports read with node:zlib, XML parsed by regex.
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expandHome } from './config.js';
import { createPlatform } from './platform.js';
import { dayKey } from './usage.js';
import { hogql, sqlString } from './posthog.js';

const execFileP = promisify(execFile);
const DAY = 86400000;

// ---------------------------------------------------------------- helpers

const b64u = (b) => Buffer.from(b).toString('base64url');

export function signJwt(header, payload, key, alg) {
  const data = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const sig = alg === 'ES256'
    ? crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' })
    : crypto.sign('sha256', Buffer.from(data), key);
  return `${data}.${b64u(sig)}`;
}

export function daysLeft(date, now) {
  return Math.ceil((Date.parse(date) - now) / DAY);
}

function isoDay(ts) { return dayKey(ts); }

async function okJson(res, label) {
  if (!res.ok) {
    let body = '';
    try { body = await res.text(); } catch { /* ignore */ }
    const e = new Error(`${label} ${res.status}: ${body.slice(0, 160)}`);
    e.status = res.status;
    e.body = body;
    throw e;
  }
  return res.json();
}

function readSecretFile(p, label) {
  if (!p) throw new Error(`${label} not set in .env`);
  const file = expandHome(p);
  try { return fs.readFileSync(file, 'utf8'); } catch { throw new Error(`${label}: cannot read ${p}`); }
}

// ---------------------------------------------------------- Search Console

const tokenCache = new Map();

export async function googleToken(sa, { fetchImpl = fetch, now = Date.now() } = {}) {
  const hit = tokenCache.get(sa.client_email);
  if (hit && hit.exp - 60000 > now) return hit.token;
  const iat = Math.floor(now / 1000);
  const aud = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const assertion = signJwt({ alg: 'RS256', typ: 'JWT' }, {
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud, iat, exp: iat + 3600,
  }, sa.private_key, 'RS256');
  const res = await fetchImpl(aud, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const j = await okJson(res, 'Google token');
  tokenCache.set(sa.client_email, { token: j.access_token, exp: now + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}

// Matches "example.app" or "www.example.com" to a verified property:
// a domain property (sc-domain:) first, then a URL-prefix property.
export function matchSite(name, sites) {
  const urls = sites.map((s) => s.siteUrl);
  if (urls.includes(name)) return name;
  const host = String(name).replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
  const bare = host.replace(/^www\./, '');
  const domain = urls.find((u) => u === `sc-domain:${bare}`);
  if (domain) return domain;
  const prefix = (h) => urls.find((u) => /^https?:\/\//.test(u) && u.replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase() === h);
  return prefix(host) || prefix(bare) || prefix(`www.${bare}`) || null;
}

export async function collectSearchConsole(cfg, { env, fetchImpl = fetch, now = Date.now() }) {
  const sa = JSON.parse(readSecretFile(env.GSC_SERVICE_ACCOUNT_FILE, 'GSC_SERVICE_ACCOUNT_FILE'));
  const token = await googleToken(sa, { fetchImpl, now });
  const auth = { Authorization: `Bearer ${token}` };
  const base = 'https://searchconsole.googleapis.com/webmasters/v3';
  const sites = (await okJson(await fetchImpl(`${base}/sites`, { headers: auth, signal: AbortSignal.timeout(15000) }), 'Search Console')).siteEntry || [];

  const end = now - DAY;
  const range = (fromDaysBack, toDaysBack) => ({ startDate: isoDay(end - fromDaysBack * DAY), endDate: isoDay(end - toDaysBack * DAY) });
  const query = async (siteUrl, body) => {
    const res = await fetchImpl(`${base}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataState: 'all', ...body }), signal: AbortSignal.timeout(20000),
    });
    return (await okJson(res, 'Search Console query')).rows || [];
  };
  const totals = (rows) => {
    const r = rows[0] || {};
    return { clicks: r.clicks || 0, impressions: r.impressions || 0, ctr: r.ctr || 0, position: r.position || null };
  };

  const properties = await Promise.all((cfg.properties || []).map(async (name) => {
    const siteUrl = matchSite(name, sites);
    if (!siteUrl) return { name, error: 'The service account has no access to this property' };
    try {
      const [d7, prev7, d28, daily, top] = await Promise.all([
        query(siteUrl, range(6, 0)),
        query(siteUrl, range(13, 7)),
        query(siteUrl, range(27, 0)),
        query(siteUrl, { ...range(27, 0), dimensions: ['date'] }),
        query(siteUrl, { ...range(27, 0), dimensions: ['query'], rowLimit: 5 }),
      ]);
      return {
        name, siteUrl,
        d7: totals(d7), prev7: totals(prev7), d28: totals(d28),
        daily: daily.map((r) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions })),
        topQueries: top.map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position })),
      };
    } catch (e) {
      return { name, siteUrl, error: e.message };
    }
  }));
  return { properties, through: isoDay(end) };
}

// --------------------------------------------------------- App Store Connect

const ASC = 'https://api.appstoreconnect.apple.com';
let ascCache = null;

export function ascToken(env, now = Date.now()) {
  if (ascCache && ascCache.exp - 60000 > now && ascCache.kid === env.ASC_KEY_ID) return ascCache.token;
  if (!env.ASC_KEY_ID || !env.ASC_ISSUER_ID) throw new Error('ASC_KEY_ID / ASC_ISSUER_ID not set in .env');
  const key = readSecretFile(env.ASC_KEY_FILE, 'ASC_KEY_FILE');
  const iat = Math.floor(now / 1000);
  const token = signJwt({ alg: 'ES256', kid: env.ASC_KEY_ID, typ: 'JWT' },
    { iss: env.ASC_ISSUER_ID, iat, exp: iat + 1200, aud: 'appstoreconnect-v1' }, key, 'ES256');
  ascCache = { token, exp: now + 1200000, kid: env.ASC_KEY_ID };
  return token;
}

export class AgreementError extends Error {}

async function ascFetch(path, { env, fetchImpl, now, accept }) {
  const res = await fetchImpl(`${ASC}${path}`, {
    headers: { Authorization: `Bearer ${ascToken(env, now)}`, ...(accept ? { Accept: accept } : {}) },
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 403) {
    let body = '';
    try { body = await res.text(); } catch { /* ignore */ }
    if (/REQUIRED_AGREEMENTS?_MISSING|AGREEMENT/i.test(body)) throw new AgreementError('A required agreement is missing or has expired');
    throw new Error(`App Store Connect 403: ${body.slice(0, 160)}`);
  }
  return res;
}

const INSTALL_TYPES = new Set(['1', '1F', '1T', '1E', '1EP', '1EU', 'F1']);
const UPDATE_TYPES = new Set(['7', '7F', '7T', 'F7']);

export function parseSalesTsv(tsv, appleId) {
  const lines = String(tsv).trim().split(/\r?\n/);
  if (lines.length < 2) return { installs: 0, updates: 0 };
  const head = lines[0].split('\t');
  const col = (n) => head.indexOf(n);
  const iId = col('Apple Identifier'), iType = col('Product Type Identifier'), iUnits = col('Units');
  let installs = 0, updates = 0;
  for (const line of lines.slice(1)) {
    const c = line.split('\t');
    if (appleId && String(c[iId]) !== String(appleId)) continue;
    const units = Number(c[iUnits]) || 0;
    if (INSTALL_TYPES.has(c[iType])) installs += units;
    else if (UPDATE_TYPES.has(c[iType])) updates += units;
  }
  return { installs, updates };
}

export async function collectAppStore(cfg, { env, fetchImpl = fetch, now = Date.now() }) {
  const ctx = { env, fetchImpl, now };
  let agreement = 'ok';
  const apps = [];
  for (const app of cfg.apps || []) {
    const out = { name: app.name || app.bundleId || 'App', platform: app.platform || 'IOS' };
    try {
      let id = app.id ? String(app.id) : null;
      if (!id) {
        const filter = app.bundleId ? `filter[bundleId]=${encodeURIComponent(app.bundleId)}` : `filter[name]=${encodeURIComponent(app.name)}`;
        const j = await okJson(await ascFetch(`/v1/apps?${filter}&limit=5`, ctx), 'App Store Connect');
        const hit = (j.data || []).find((a) => !app.name || (a.attributes && a.attributes.name === app.name)) || (j.data || [])[0];
        if (!hit) throw new Error(`no app named ${app.name || app.bundleId}`);
        id = hit.id;
      }
      out.id = id;

      const vj = await okJson(await ascFetch(`/v1/apps/${id}/appStoreVersions?filter[platform]=${out.platform}&limit=5`, ctx), 'App Store Connect');
      const versions = (vj.data || []).map((v) => ({
        version: v.attributes.versionString,
        state: v.attributes.appVersionState || v.attributes.appStoreState,
        created: v.attributes.createdDate,
      })).sort((a, b) => Date.parse(b.created || 0) - Date.parse(a.created || 0));
      out.latest = versions[0] || null;
      out.live = versions.find((v) => /READY_FOR_(SALE|DISTRIBUTION)/.test(v.state)) || null;

      const countries = cfg.countries || ['us'];
      const ratings = await Promise.all(countries.map(async (c) => {
        try {
          const r = await okJson(await fetchImpl(`https://itunes.apple.com/lookup?id=${id}&country=${c}`, { signal: AbortSignal.timeout(10000) }), 'iTunes');
          const x = (r.results || [])[0] || {};
          return { count: x.userRatingCount || 0, avg: x.averageUserRating || 0 };
        } catch { return { count: 0, avg: 0 }; }
      }));
      const count = ratings.reduce((a, r) => a + r.count, 0);
      out.rating = count ? { average: Math.round((ratings.reduce((a, r) => a + r.avg * r.count, 0) / count) * 100) / 100, count, countries } : { average: null, count: 0, countries };

      const vendor = cfg.vendorNumber || env.ASC_VENDOR_NUMBER;
      if (vendor) {
        let installs = 0, updates = 0, days = 0;
        for (let i = 1; i <= 7; i++) {
          const date = isoDay(now - i * DAY);
          const q = `filter[frequency]=DAILY&filter[reportType]=SALES&filter[reportSubType]=SUMMARY&filter[vendorNumber]=${encodeURIComponent(vendor)}&filter[reportDate]=${date}&filter[version]=1_0`;
          const res = await ascFetch(`/v1/salesReports?${q}`, { ...ctx, accept: 'application/a-gzip' });
          if (res.status === 404) continue; // no units that day, or not published yet
          if (!res.ok) throw new Error(`Sales report ${res.status}`);
          const tsv = zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8');
          const r = parseSalesTsv(tsv, id);
          installs += r.installs; updates += r.updates; days++;
        }
        out.downloads = { installs, updates, daysWithReports: days };
      } else {
        out.downloads = { unread: 'Set vendorNumber (Payments and Financial Reports) to read installs' };
      }
      out.crashFree = { unread: 'Not exposed by the App Store Connect API' };
    } catch (e) {
      if (e instanceof AgreementError) agreement = 'pending';
      out.error = e.message;
    }
    apps.push(out);
  }
  return { apps, agreement };
}

// ------------------------------------------------------ Apple release blockers

export function parsePemCerts(pemText) {
  const blocks = String(pemText).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  return blocks.map((pem) => {
    try {
      const c = new crypto.X509Certificate(pem);
      const cn = (c.subject.match(/CN=([^\n]+)/) || [])[1] || c.subject;
      return { subject: cn.trim(), validTo: new Date(c.validTo).toISOString() };
    } catch { return null; }
  }).filter(Boolean);
}

export async function collectRelease(cfg, { run = execFileP, now = Date.now(), appStore = null, platform = process.platform } = {}) {
  const plat = typeof platform === 'string' ? createPlatform({ platform, run }) : platform;
  const certCfg = cfg.developerIdCert || {};
  const search = certCfg.search || 'Developer ID Application';
  const item = (name, read, expected, source, extra = {}) => {
    const out = { name, source, ...extra };
    if (read) { out.date = read; out.daysLeft = daysLeft(read, now); } else { out.date = null; out.unread = true; }
    if (expected) {
      out.expected = expected;
      out.expectedDaysLeft = daysLeft(expected, now);
      if (read) out.matchesExpected = read.slice(0, 10) === String(expected).slice(0, 10);
    }
    return out;
  };

  let cert;
  try {
    const read = await plat.certificatePem(search, { pemPath: certCfg.pem ? expandHome(certCfg.pem) : null });
    const certs = parsePemCerts(read.pem).filter((c) => Date.parse(c.validTo) > now - 365 * DAY).sort((a, b) => Date.parse(b.validTo) - Date.parse(a.validTo));
    const where = read.source === 'Keychain' ? 'the keychain' : read.source.toLowerCase();
    cert = certs.length
      ? item('Developer ID certificate', certs[0].validTo, certCfg.expected, read.source, { subject: certs[0].subject, others: certs.length - 1 })
      : item('Developer ID certificate', null, certCfg.expected, read.source, { note: `No "${search}" certificate in ${where}` });
  } catch (e) {
    const note = e && e.code === 'unsupported-platform'
      ? 'The keychain is only read on macOS. Set integrations.apple.developerIdCert.pem to a certificate file to read one on this platform.'
      : 'Keychain could not be read';
    cert = item('Developer ID certificate', null, certCfg.expected, 'Keychain', { note });
  }

  const mem = cfg.membership || {};
  const membership = item('Developer Program membership', mem.verified || null, mem.expected, mem.verified ? 'set by you after checking developer.apple.com/account' : 'developer.apple.com/account (no API)', { link: 'https://developer.apple.com/account' });

  const reviews = appStore && appStore.apps ? appStore.apps.map((a) => ({
    name: a.name, version: a.latest ? a.latest.version : null, state: a.latest ? a.latest.state : null, error: a.error || null,
  })) : [];
  const agreements = appStore ? { state: appStore.agreement } : { state: 'unread', note: 'Needs the App Store Connect key' };
  return { dates: [cert, membership], reviews, agreements };
}

// ------------------------------------------------------------------- GitHub

export async function collectGithub(cfg, { env, fetchImpl = fetch }) {
  const token = env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN not set in .env');
  const user = cfg.user;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'spareglass-dashboard' };
  const gh = async (path) => okJson(await fetchImpl(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(20000) }), 'GitHub');
  const owners = [user, ...(cfg.owners || [])].map((o) => `user:${o}`).join(' ');
  const search = async (q) => (await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=100&sort=updated`)).items || [];
  const repoOf = (it) => it.repository_url.split('/').slice(-2).join('/');
  const pr = (it) => ({ repo: repoOf(it), number: it.number, title: it.title, url: it.html_url, author: it.user && it.user.login, updatedAt: it.updated_at });

  const [open, review, failing, repos] = await Promise.all([
    search(`is:pr is:open archived:false ${owners}`),
    search(`is:pr is:open archived:false review-requested:${user}`),
    search(`is:pr is:open archived:false status:failure ${owners}`),
    gh(`/user/repos?affiliation=owner,organization_member&sort=pushed&per_page=${Math.min(50, cfg.maxRepos || 12)}`),
  ]);
  const byRepo = {};
  for (const it of open) byRepo[repoOf(it)] = (byRepo[repoOf(it)] || 0) + 1;

  const active = repos.filter((r) => !r.archived && !r.fork).slice(0, cfg.maxRepos || 12);
  const releases = await Promise.all(active.map(async (r) => {
    try {
      const rel = await gh(`/repos/${r.full_name}/releases/latest`);
      return { repo: r.full_name, tag: rel.tag_name, date: rel.published_at, url: rel.html_url, kind: 'release' };
    } catch (e) {
      if (e.status !== 404) return { repo: r.full_name, error: e.message };
      try {
        const tags = await gh(`/repos/${r.full_name}/tags?per_page=1`);
        return tags[0] ? { repo: r.full_name, tag: tags[0].name, date: null, kind: 'tag' } : { repo: r.full_name, tag: null };
      } catch { return { repo: r.full_name, tag: null }; }
    }
  }));

  return {
    user,
    openTotal: open.length,
    openByRepo: Object.entries(byRepo).map(([repo, count]) => ({ repo, count })).sort((a, b) => b.count - a.count),
    openPrs: open.map(pr),
    reviewRequests: review.map(pr),
    failing: failing.map(pr),
    releases,
  };
}

// ------------------------------------------------------------------ Sparkle

function decode(s) {
  return String(s).replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
}

export function parseAppcast(xml) {
  const items = [...String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].map((m) => {
    const body = m[1];
    const tag = (n) => { const r = body.match(new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`)); return r ? decode(r[1]) : null; };
    const enclosure = (body.match(/<enclosure\b[^>]*>/) || [''])[0];
    const attr = (n) => { const r = enclosure.match(new RegExp(`${n.replace(':', '\\:')}="([^"]*)"`)); return r ? decode(r[1]) : null; };
    const build = tag('sparkle:version') || attr('sparkle:version');
    return {
      title: tag('title'),
      version: tag('sparkle:shortVersionString') || attr('sparkle:shortVersionString') || build,
      build,
      date: tag('pubDate') ? new Date(tag('pubDate')).toISOString() : null,
      channel: tag('sparkle:channel'),
      minimumSystemVersion: tag('sparkle:minimumSystemVersion'),
      url: attr('url'),
      length: Number(attr('length')) || null,
    };
  });
  const num = (b) => (b && /^\d+(\.\d+)*$/.test(b) ? b.split('.').map(Number) : null);
  const cmp = (a, b) => {
    const x = num(a.build), y = num(b.build);
    if (x && y) {
      for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
      return 0;
    }
    return Date.parse(b.date || 0) - Date.parse(a.date || 0);
  };
  return items.sort(cmp);
}

export async function collectSparkle(cfg, { fetchImpl = fetch, posthogCfg = null, resolveProject = null }) {
  const feeds = await Promise.all((cfg.feeds || []).map(async (f) => {
    try {
      const res = await fetchImpl(f.url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'spareglass-dashboard' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseAppcast(await res.text());
      return { name: f.name || f.url, url: f.url, current: items[0] || null, builds: items.length, recent: items.slice(0, 4) };
    } catch (e) {
      return { name: f.name || f.url, url: f.url, error: e.message };
    }
  }));

  let adoption = null;
  const a = cfg.adoption;
  if (a && posthogCfg && posthogCfg.apiKey) {
    try {
      const project = resolveProject ? await resolveProject(a.project) : a.project;
      const prop = String(a.buildProperty || 'app_build').replace(/[^\w$]/g, '');
      const rows = await hogql(posthogCfg, project,
        `SELECT toString(properties.${prop}) AS b, uniq(person_id) AS n FROM events WHERE event = ${sqlString(a.event || 'app_launched')} ` +
        `AND timestamp >= now() - INTERVAL ${Math.max(1, Number(a.days) || 7)} DAY GROUP BY b ORDER BY n DESC LIMIT 12`, fetchImpl);
      const total = rows.reduce((s, r) => s + (Number(r[1]) || 0), 0);
      const latest = feeds[0] && feeds[0].current ? String(feeds[0].current.build) : null;
      const onLatest = latest ? rows.filter((r) => String(r[0]) === latest).reduce((s, r) => s + (Number(r[1]) || 0), 0) : 0;
      adoption = {
        days: Math.max(1, Number(a.days) || 7),
        people: total,
        latestBuild: latest,
        latestShare: total ? onLatest / total : null,
        builds: rows.map((r) => ({ build: r[0] || '(none)', people: Number(r[1]) || 0, share: total ? (Number(r[1]) || 0) / total : 0 })),
      };
    } catch (e) {
      adoption = { error: e.message };
    }
  }
  return { feeds, adoption };
}

// ----------------------------------------------------------------- service

const NEEDS = {
  searchConsole: ['GSC_SERVICE_ACCOUNT_FILE'],
  appStore: ['ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_FILE'],
  github: ['GITHUB_TOKEN'],
  sparkle: [],
  release: [],
};
const EVERY = { searchConsole: 30, appStore: 30, release: 30, github: 5, sparkle: 15 }; // minutes

export class IntegrationService {
  constructor({ cfg = {}, env = process.env, events, posthogCfg = null, resolveProject = null, fetchImpl = fetch, run = execFileP, now = () => Date.now(), platform = process.platform, collectors = {} }) {
    Object.assign(this, { cfg, env, events, posthogCfg, resolveProject, fetchImpl, now, platform });
    this.exec = run;
    this.state = {};
    this.lastRun = {};
    this.seen = { reviews: null, failing: null, build: null, appState: {} };
    this.collectors = {
      searchConsole: () => collectSearchConsole(cfg.searchConsole, { env, fetchImpl, now: now() }),
      appStore: () => collectAppStore(cfg.appStore, { env, fetchImpl, now: now() }),
      github: () => collectGithub(cfg.github, { env, fetchImpl }),
      sparkle: () => collectSparkle(cfg.sparkle, { fetchImpl, posthogCfg, resolveProject }),
      release: () => collectRelease(cfg.apple || {}, { run: this.exec, now: now(), appStore: this.state.appStore && this.state.appStore.data, platform: this.platform }),
      ...collectors,
    };
  }

  enabled(name) {
    if (name === 'release') return !!(this.cfg.apple || this.cfg.appStore);
    return !!this.cfg[name];
  }

  missing(name) { return NEEDS[name].filter((k) => !this.env[k]); }

  async run(name) {
    if (!this.enabled(name)) { delete this.state[name]; return; }
    const missing = this.missing(name);
    if (missing.length) { this.state[name] = { configured: false, missing }; return; }
    try {
      const data = await this.collectors[name]();
      this.state[name] = { configured: true, data, updatedAt: this.now() };
      this.notice(name, data);
    } catch (e) {
      this.state[name] = { configured: true, error: e.message, data: this.state[name] && this.state[name].data, updatedAt: this.now() };
    }
    this.lastRun[name] = this.now();
  }

  async refresh({ force = false } = {}) {
    const due = (n) => force || !this.lastRun[n] || this.now() - this.lastRun[n] >= EVERY[n] * 60000;
    await Promise.all(['searchConsole', 'appStore', 'github', 'sparkle'].filter(due).map((n) => this.run(n)));
    if (due('release') || force) await this.run('release'); // reads App Store review state from the run above
    if (this.events) this.events.send('integrations', this.state);
    return this.state;
  }

  // Alerts for things that changed since the last look (none on first run).
  notice(name, data) {
    const alert = (a) => this.events && this.events.alert({ kind: 'ops', level: 'info', ...a });
    if (name === 'github') {
      const reviews = new Set(data.reviewRequests.map((p) => p.url));
      const failing = new Set(data.failing.map((p) => p.url));
      if (this.seen.reviews) {
        for (const p of data.reviewRequests) if (!this.seen.reviews.has(p.url)) alert({ title: `Review requested: ${p.repo}#${p.number}`, body: p.title });
        for (const p of data.failing) if (!this.seen.failing.has(p.url)) alert({ level: 'attention', title: `Checks failing: ${p.repo}#${p.number}`, body: p.title });
      }
      this.seen.reviews = reviews;
      this.seen.failing = failing;
    }
    if (name === 'sparkle') {
      const cur = data.feeds[0] && data.feeds[0].current;
      if (cur) {
        if (this.seen.build && this.seen.build !== cur.build) alert({ title: `${data.feeds[0].name} feed: ${cur.version} (${cur.build})`, body: 'New build published' });
        this.seen.build = cur.build;
      }
    }
    if (name === 'appStore') {
      for (const a of data.apps) {
        const st = a.latest && `${a.latest.version}:${a.latest.state}`;
        if (st && this.seen.appState[a.name] && this.seen.appState[a.name] !== st) {
          alert({ level: /REJECTED/.test(st) ? 'attention' : 'info', title: `${a.name} ${a.latest.version}: ${humanState(a.latest.state)}`, body: 'App Store review' });
        }
        if (st) this.seen.appState[a.name] = st;
      }
    }
  }
}

export function humanState(s) {
  return String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}
