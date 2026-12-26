import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { qrMatrix, qrSvg, qrAscii } from '../src/qr.js';
import { readEnvStatus, writeEnvPatch, testIntegrationConnection } from '../src/setup.js';
import { checkUpdate } from '../src/updater.js';

test('QR encoder generates valid square matrices, SVG, and ASCII blocks', () => {
  const m = qrMatrix('http://192.168.1.201:8787/?pair=123456');
  assert.ok(m.length >= 21 && m.length === m[0].length);
  // Top-left finder pattern corner is dark
  assert.equal(m[0][0], 1);
  assert.equal(m[0][6], 1);
  assert.equal(m[3][3], 1);
  const svg = qrSvg('http://192.168.1.201:8787/?pair=123456');
  assert.match(svg, /^<svg /);
  assert.match(svg, /<path d="M/);
  const ascii = qrAscii('https://example.com');
  assert.ok(ascii.split('\n').length >= 10);
});

test('Setup env status masks secrets and writes .env atomically with mode 0600', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-setup-'));
  const live = {};
  await writeEnvPatch(dir, { GITHUB_TOKEN: 'ghp_secret123456789', POSTHOG_HOST: 'https://eu.posthog.com', UNKNOWN_KEY: 'ignored' }, live);
  assert.equal(live.GITHUB_TOKEN, 'ghp_secret123456789');
  assert.equal(live.UNKNOWN_KEY, undefined);
  const status = await readEnvStatus(dir, live);
  const gh = status.find((s) => s.key === 'GITHUB_TOKEN');
  assert.equal(gh.configured, true);
  assert.ok(!gh.hint.includes('secret123456'), 'secret value must be masked');
  const ph = status.find((s) => s.key === 'POSTHOG_HOST');
  assert.equal(ph.hint, 'https://eu.posthog.com');
  const stat = await fs.stat(path.join(dir, '.env'));
  assert.equal(stat.mode & 0o777, 0o600);
});

test('testIntegrationConnection verifies GitHub with fake fetch', async () => {
  const res = await testIntegrationConnection('github', {
    env: { GITHUB_TOKEN: 'ghp_test' },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ login: 'RobertoHanas' }) }),
  });
  assert.deepEqual(res, { ok: true, detail: 'Signed in as RobertoHanas' });
});

test('checkUpdate compares local and remote SHAs safely', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-upd-'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ version: '1.1.0' }));
  const res = await checkUpdate({
    root: dir,
    run: async (cmd, args) => {
      if (args.includes('rev-parse')) return { stdout: 'abc1234\n' };
      return { stdout: '' };
    },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ sha: 'def56789999', commit: { committer: { date: '2026-12-26T00:00:00Z' } } }) }),
  });
  assert.equal(res.updateAvailable, true);
  assert.equal(res.localSha, 'abc1234');
  assert.equal(res.remoteSha, 'def5678');
  assert.equal(res.dirty, false);
});
