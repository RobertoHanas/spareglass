import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  signJwt, matchSite, collectSearchConsole, parseSalesTsv, collectAppStore, parsePemCerts, collectRelease,
  collectGithub, parseAppcast, collectSparkle, IntegrationService, daysLeft, humanState,
} from '../src/integrations.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const NOW = Date.parse('2026-12-19T10:00:00Z');
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

function tmpFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-'));
  const f = path.join(dir, name);
  fs.writeFileSync(f, content);
  return f;
}

test('signJwt produces verifiable RS256 and ES256 (raw r||s) tokens', () => {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const t1 = signJwt({ alg: 'RS256' }, { a: 1 }, rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }), 'RS256');
  const [h1, p1, s1] = t1.split('.');
  assert.equal(JSON.parse(Buffer.from(p1, 'base64url')).a, 1);
  assert.ok(crypto.verify('sha256', Buffer.from(`${h1}.${p1}`), rsa.publicKey, Buffer.from(s1, 'base64url')));

  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const t2 = signJwt({ alg: 'ES256', kid: 'K' }, { iss: 'I' }, ec.privateKey.export({ type: 'pkcs8', format: 'pem' }), 'ES256');
  const [h2, p2, s2] = t2.split('.');
  const sig = Buffer.from(s2, 'base64url');
  assert.equal(sig.length, 64, 'JOSE ES256 signatures are 64 raw bytes');
  assert.ok(crypto.verify('sha256', Buffer.from(`${h2}.${p2}`), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, sig));
});

test('matchSite prefers domain properties, then URL prefixes', () => {
  const sites = [{ siteUrl: 'https://www.example.com/' }, { siteUrl: 'sc-domain:example.app' }, { siteUrl: 'https://example.org/' }];
  assert.equal(matchSite('example.app', sites), 'sc-domain:example.app');
  assert.equal(matchSite('www.example.com', sites), 'https://www.example.com/');
  assert.equal(matchSite('example.com', sites), 'https://www.example.com/');
  assert.equal(matchSite('example.org', sites), 'https://example.org/');
  assert.equal(matchSite('https://example.org/', sites), 'https://example.org/');
  assert.equal(matchSite('unknown.net', sites), null);
});

test('Search Console: service-account token, per-property totals, daily series, top queries', async () => {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const saFile = tmpFile('sa.json', JSON.stringify({ client_email: 'spareglass@proj.iam.gserviceaccount.com', private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const bodies = [];
  const fetchImpl = async (url, init = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.match(init.body, /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer/);
      return json({ access_token: 'ya29.x', expires_in: 3600 });
    }
    assert.equal(init.headers.Authorization, 'Bearer ya29.x');
    if (url.endsWith('/sites')) return json({ siteEntry: [{ siteUrl: 'sc-domain:example.app' }] });
    const b = JSON.parse(init.body);
    bodies.push(b);
    assert.equal(b.dataState, 'all');
    if (b.dimensions && b.dimensions[0] === 'date') return json({ rows: [{ keys: ['2026-12-17'], clicks: 3, impressions: 40 }, { keys: ['2026-12-18'], clicks: 5, impressions: 55 }] });
    if (b.dimensions && b.dimensions[0] === 'query') return json({ rows: [{ keys: ['workspace manager mac'], clicks: 9, impressions: 200, position: 4.2 }] });
    const sevenDay = b.endDate === '2026-12-18' && b.startDate === '2026-12-12';
    return json({ rows: [{ clicks: sevenDay ? 20 : 12, impressions: 500, ctr: 0.04, position: 8.1 }] });
  };
  const r = await collectSearchConsole({ properties: ['example.app', 'example.org'] }, { env: { GSC_SERVICE_ACCOUNT_FILE: saFile }, fetchImpl, now: NOW });
  assert.equal(r.through, '2026-12-18');
  const p = r.properties[0];
  assert.equal(p.siteUrl, 'sc-domain:example.app');
  assert.equal(p.d7.clicks, 20);
  assert.equal(p.prev7.clicks, 12);
  assert.equal(p.daily.length, 2);
  assert.deepEqual(p.topQueries[0], { query: 'workspace manager mac', clicks: 9, impressions: 200, position: 4.2 });
  assert.match(r.properties[1].error, /no access/);
  assert.ok(bodies.some((b) => b.startDate === '2026-11-21' && b.endDate === '2026-12-18'), '28-day window');
  await assert.rejects(collectSearchConsole({ properties: [] }, { env: {}, fetchImpl, now: NOW }), /GSC_SERVICE_ACCOUNT_FILE not set/);
});

test('sales report parsing counts installs and updates for one app', () => {
  const tsv = ['Provider\tSKU\tTitle\tProduct Type Identifier\tUnits\tApple Identifier',
    'APPLE\ttrig\tMy App\t1\t4\t555',
    'APPLE\ttrig\tMy App\t7\t9\t555',
    'APPLE\ttrig\tMy App\t3\t2\t555',
    'APPLE\tother\tOther\t1\t50\t999'].join('\n');
  assert.deepEqual(parseSalesTsv(tsv, '555'), { installs: 4, updates: 9 });
  assert.deepEqual(parseSalesTsv('', '555'), { installs: 0, updates: 0 });
});

test('App Store Connect: app lookup, review state, ratings, 7 days of sales, agreement detection', async () => {
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const keyFile = tmpFile('AuthKey.p8', ec.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const env = { ASC_KEY_ID: 'KEY1', ASC_ISSUER_ID: 'ISS', ASC_KEY_FILE: keyFile, ASC_VENDOR_NUMBER: '8800' };
  let salesCalls = 0;
  const report = zlib.gzipSync(Buffer.from('Product Type Identifier\tUnits\tApple Identifier\n1\t2\t555\n7\t3\t555\n'));
  const fetchImpl = async (url, init = {}) => {
    if (url.startsWith('https://itunes.apple.com/lookup')) {
      return json({ results: [url.includes('country=fi') ? { averageUserRating: 5, userRatingCount: 1 } : { averageUserRating: 4.5, userRatingCount: 3 }] });
    }
    assert.match(init.headers.Authorization, /^Bearer ey/);
    if (url.includes('/v1/apps?')) {
      assert.match(url, /filter\[name\]=My%20App/);
      return json({ data: [{ id: '555', attributes: { name: 'My App' } }] });
    }
    if (url.includes('/appStoreVersions')) {
      return json({ data: [
        { attributes: { versionString: '1.2', appVersionState: 'WAITING_FOR_REVIEW', createdDate: '2026-12-18T00:00:00Z' } },
        { attributes: { versionString: '1.1', appVersionState: 'READY_FOR_DISTRIBUTION', createdDate: '2026-11-01T00:00:00Z' } },
      ] });
    }
    if (url.includes('/salesReports')) {
      salesCalls++;
      assert.equal(init.headers.Accept, 'application/a-gzip');
      if (salesCalls === 1) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, arrayBuffer: async () => report.buffer.slice(report.byteOffset, report.byteOffset + report.byteLength) };
    }
    throw new Error('unexpected ' + url);
  };
  const r = await collectAppStore({ apps: [{ name: 'My App' }], countries: ['us', 'fi'] }, { env, fetchImpl, now: NOW });
  const a = r.apps[0];
  assert.equal(r.agreement, 'ok');
  assert.equal(a.id, '555');
  assert.deepEqual(a.latest, { version: '1.2', state: 'WAITING_FOR_REVIEW', created: '2026-12-18T00:00:00Z' });
  assert.equal(a.live.version, '1.1');
  assert.deepEqual(a.rating, { average: 4.63, count: 4, countries: ['us', 'fi'] });
  assert.deepEqual(a.downloads, { installs: 12, updates: 18, daysWithReports: 6 });
  assert.match(a.crashFree.unread, /Not exposed/);
  assert.equal(salesCalls, 7);

  const blocked = await collectAppStore({ apps: [{ name: 'My App', id: '555' }] }, {
    env, now: NOW, fetchImpl: async () => ({ ok: false, status: 403, text: async () => '{"errors":[{"code":"FORBIDDEN.REQUIRED_AGREEMENTS_MISSING_OR_EXPIRED"}]}' }),
  });
  assert.equal(blocked.agreement, 'pending');
  assert.match(blocked.apps[0].error, /agreement/);
});

test('release blockers: keychain certificate, membership never guessed, reviews and agreements', async () => {
  const pem = fs.readFileSync(path.join(FIX, 'devid-cert.pem'), 'utf8');
  const certs = parsePemCerts(pem + '\n' + pem);
  assert.equal(certs.length, 2);
  assert.match(certs[0].subject, /^Developer ID Application: Test Oy/);
  const validTo = certs[0].validTo.slice(0, 10);

  const calls = [];
  const run = async (cmd, args) => { calls.push([cmd, ...args]); return { stdout: pem }; };
  const r = await collectRelease({ developerIdCert: { expected: validTo }, membership: { expected: '2027-05-15' } }, {
    run, now: NOW, platform: 'darwin', appStore: { apps: [{ name: 'My App', latest: { version: '1.2', state: 'IN_REVIEW' } }], agreement: 'ok' },
  });
  assert.deepEqual(calls[0], ['security', 'find-certificate', '-a', '-c', 'Developer ID Application', '-p']);
  const [cert, membership] = r.dates;
  assert.equal(cert.date.slice(0, 10), validTo);
  assert.equal(cert.matchesExpected, true);
  assert.equal(cert.daysLeft, daysLeft(cert.date, NOW));
  assert.equal(membership.unread, true, 'membership cannot be read, so it stays unread');
  assert.equal(membership.date, null);
  assert.equal(membership.expectedDaysLeft, 147);
  assert.deepEqual(r.reviews, [{ name: 'My App', version: '1.2', state: 'IN_REVIEW', error: null }]);
  assert.deepEqual(r.agreements, { state: 'ok' });

  const mismatch = await collectRelease({ developerIdCert: { expected: '2027-06-30' } }, { run, now: NOW, platform: 'darwin' });
  assert.equal(mismatch.dates[0].matchesExpected, false);
  assert.equal(mismatch.agreements.state, 'unread');

  const broken = await collectRelease({ developerIdCert: { expected: '2027-06-30' } }, { run: async () => { throw new Error('no keychain'); }, now: NOW, platform: 'darwin' });
  assert.equal(broken.dates[0].unread, true);
  assert.equal(broken.dates[0].note, 'Keychain could not be read');
  assert.equal(broken.dates[0].expectedDaysLeft, 193);

  const verified = await collectRelease({ membership: { verified: '2027-05-15' } }, { run, now: NOW, platform: 'darwin' });
  assert.equal(verified.dates[1].daysLeft, 147);
});

test('GitHub: open PRs by repo, review requests, failing checks, latest releases', async () => {
  const urls = [];
  const item = (repo, n, title) => ({ repository_url: `https://api.github.com/repos/${repo}`, number: n, title, html_url: `https://github.com/${repo}/pull/${n}`, user: { login: 'x' }, updated_at: '2026-12-18T00:00:00Z' });
  const fetchImpl = async (url, init) => {
    urls.push(decodeURIComponent(url));
    assert.equal(init.headers.Authorization, 'Bearer ghp_x');
    if (url.includes('/search/issues')) {
      const q = decodeURIComponent(url);
      if (q.includes('review-requested:octocat')) return json({ items: [item('acme/api', 7, 'Fix auth')] });
      if (q.includes('status:failure')) return json({ items: [item('octocat/desktop-app', 3, 'Snap tests')] });
      return json({ items: [item('octocat/desktop-app', 3, 'a'), item('octocat/desktop-app', 4, 'b'), item('octocat/web-app', 1, 'c')] });
    }
    if (url.includes('/user/repos')) return json([{ full_name: 'octocat/desktop-app' }, { full_name: 'octocat/web-app' }, { full_name: 'octocat/old', archived: true }]);
    if (url.includes('desktop-app/releases/latest')) return json({ tag_name: 'v1.10.0', published_at: '2026-12-15T00:00:00Z', html_url: 'u' });
    if (url.includes('web-app/releases/latest')) return json({ message: 'Not Found' }, 404);
    if (url.includes('web-app/tags')) return json([{ name: 'web-2026.12.1' }]);
    throw new Error(url);
  };
  const g = await collectGithub({ user: 'octocat', maxRepos: 5 }, { env: { GITHUB_TOKEN: 'ghp_x' }, fetchImpl });
  assert.equal(g.openTotal, 3);
  assert.deepEqual(g.openByRepo[0], { repo: 'octocat/desktop-app', count: 2 });
  assert.equal(g.reviewRequests[0].repo, 'acme/api');
  assert.equal(g.failing[0].number, 3);
  assert.deepEqual(g.releases.map((r) => r.tag), ['v1.10.0', 'web-2026.12.1']);
  assert.ok(urls.some((u) => u.includes('is:pr is:open archived:false user:octocat')));
  await assert.rejects(collectGithub({ user: 'x' }, { env: {}, fetchImpl }), /GITHUB_TOKEN/);
});

test('Sparkle appcast parsing sorts by build number and reads both version styles', () => {
  const items = parseAppcast(fs.readFileSync(path.join(FIX, 'appcast.xml'), 'utf8'));
  assert.deepEqual(items.map((i) => i.build), ['1100', '190', '182']);
  assert.equal(items[0].version, '1.10.0');
  assert.equal(items[0].title, 'Version 1.10.0 & fixes');
  assert.equal(items[0].date, '2026-12-15T10:00:00.000Z');
  assert.equal(items[1].minimumSystemVersion, '14.0');
  assert.equal(items[1].url, 'https://downloads.example.com/MyApp-1.9.0.dmg');
  assert.deepEqual(parseAppcast('<rss></rss>'), []);
});

test('Sparkle feeds plus update adoption from PostHog', async () => {
  const xml = fs.readFileSync(path.join(FIX, 'appcast.xml'), 'utf8');
  let sql;
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('appcast.xml')) return { ok: true, status: 200, text: async () => xml };
    if (url.endsWith('appcast-dev.xml')) return { ok: false, status: 404, text: async () => '' };
    sql = JSON.parse(init.body).query.query;
    return json({ results: [['1100', 30], ['190', 10]] });
  };
  const r = await collectSparkle({
    feeds: [{ name: 'Public', url: 'https://downloads.example.com/appcast.xml' }, { name: 'Dev', url: 'https://downloads.example.com/dev/appcast-dev.xml' }],
    adoption: { project: 'Main', event: 'app_launched', buildProperty: 'app_build' },
  }, { fetchImpl, posthogCfg: { host: 'h', apiKey: 'k' }, resolveProject: async () => '10001' });
  assert.equal(r.feeds[0].current.version, '1.10.0');
  assert.equal(r.feeds[0].builds, 3);
  assert.match(r.feeds[1].error, /404/);
  assert.match(sql, /properties\.app_build/);
  assert.equal(r.adoption.latestShare, 0.75);
  assert.equal(r.adoption.people, 40);
});

test('IntegrationService reports missing secrets and alerts only on changes', async () => {
  const alerts = [];
  const sent = [];
  let reviews = [{ url: 'a', repo: 'r/x', number: 1, title: 't' }];
  let build = '1100';
  const svc = new IntegrationService({
    cfg: { searchConsole: { properties: ['example.app'] }, github: { user: 'u' }, sparkle: { feeds: [] } },
    env: { GITHUB_TOKEN: 't' },
    events: { alert: (a) => alerts.push(a), send: (t, d) => sent.push(t) },
    collectors: {
      github: async () => ({ user: 'u', openTotal: 0, openByRepo: [], reviewRequests: reviews, failing: [], releases: [] }),
      sparkle: async () => ({ feeds: [{ name: 'Public', current: { version: '1.10.0', build } }], adoption: null }),
    },
  });
  let st = await svc.refresh({ force: true });
  assert.deepEqual(st.searchConsole, { configured: false, missing: ['GSC_SERVICE_ACCOUNT_FILE'] });
  assert.equal(st.github.configured, true);
  assert.equal(st.appStore, undefined);
  assert.equal(alerts.length, 0, 'no alerts on first look');
  reviews = reviews.concat([{ url: 'b', repo: 'r/y', number: 2, title: 'New PR' }]);
  build = '1101';
  st = await svc.refresh({ force: true });
  assert.deepEqual(alerts.map((a) => a.title), ['Review requested: r/y#2', 'Public feed: 1.10.0 (1101)']);
  assert.ok(sent.includes('integrations'));
  assert.equal(humanState('WAITING_FOR_REVIEW'), 'Waiting for review');
});
