import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAPABILITIES, createPlatform, keysScript, missingNote, parseBattery, parseLinuxBattery,
  parseWindowsBattery, platformFamily, platformName, supports, unsupportedError,
} from '../src/platform.js';
import { actionFeature, actionNote, createActions, resolveAction } from '../src/actions.js';
import { createApp, lanUrls } from '../src/app.js';
import { collectRelease } from '../src/integrations.js';
import { DEFAULT_SETTINGS } from '../src/store.js';
import { schtasksCreate, servicePlan, systemdUnit, TASK } from '../scripts/install-service.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'test', 'fixtures');

// ------------------------------------------------------------------ selection

test('each platform gets the features it has, and no others', () => {
  const macOnly = ['keys', 'shortcut', 'openApp', 'keychain'];
  for (const f of macOnly) {
    assert.equal(supports(f, 'darwin'), true, `${f} on macOS`);
    assert.equal(supports(f, 'win32'), false, `${f} on Windows`);
    assert.equal(supports(f, 'linux'), false, `${f} on Linux`);
  }
  for (const f of ['openUrl', 'openPath', 'battery', 'loginService']) {
    assert.equal(supports(f, 'darwin'), true, `${f} on macOS`);
    assert.equal(supports(f, 'win32'), true, `${f} on Windows`);
    assert.equal(supports(f, 'linux'), true, `${f} on Linux`);
  }
  // Anything that is not macOS or Windows is handled as a Unix.
  assert.equal(platformFamily('freebsd'), 'linux');
  assert.equal(platformName('freebsd'), 'Linux');
  assert.equal(platformName('win32'), 'Windows');
  assert.equal(supports('keys', 'freebsd'), false);
  assert.equal(supports('openUrl', 'freebsd'), true);

  assert.equal(missingNote('keys', 'linux'), 'macOS only');
  assert.equal(missingNote('keys', 'darwin'), null);
  assert.equal(missingNote(null, 'linux'), null, 'types with no platform need never get a note');

  const report = createPlatform({ platform: 'win32' }).report();
  assert.equal(report.name, 'Windows');
  assert.equal(report.features.keys, false);
  assert.equal(report.features.battery, true);
  assert.equal(report.features.openUrl, true);
});

test('an unsupported feature explains itself as a 501, not a crash', () => {
  const e = unsupportedError('keys', 'linux');
  assert.equal(e.status, 501);
  assert.equal(e.code, 'unsupported-platform');
  assert.match(e.message, /Keystroke buttons: macOS only \(this is Linux\)/);
  assert.match(unsupportedError('shortcut', 'win32').message, /Shortcut buttons: macOS only \(this is Windows\)/);
});

// -------------------------------------------------------------- action plans

test('action plans follow the platform', () => {
  const mac = createPlatform({ platform: 'darwin' });
  const win = createPlatform({ platform: 'win32' });
  const lin = createPlatform({ platform: 'linux' });

  assert.deepEqual(mac.actionPlan({ type: 'keys', key: 'space', modifiers: ['command'] }),
    ['osascript', ['-e', 'tell application "System Events" to key code 49 using {command down}']]);
  assert.deepEqual(mac.actionPlan({ type: 'shortcut', value: 'Work Mode On' }), ['shortcuts', ['run', 'Work Mode On']]);
  assert.deepEqual(mac.actionPlan({ type: 'open', args: ['-a', 'iTerm'] }), ['open', ['-a', 'iTerm']]);
  assert.deepEqual(mac.actionPlan({ type: 'url', value: 'https://eu.posthog.com' }), ['open', ['https://eu.posthog.com']]);
  assert.deepEqual(mac.actionPlan({ type: 'open', value: '/Users/me/code' }), ['open', ['/Users/me/code']]);

  assert.deepEqual(win.actionPlan({ type: 'url', value: 'https://eu.posthog.com' }),
    ['rundll32.exe', ['url.dll,FileProtocolHandler', 'https://eu.posthog.com']]);
  assert.deepEqual(win.actionPlan({ type: 'open', value: 'C:\\Users\\me\\code' }), ['explorer.exe', ['C:\\Users\\me\\code']]);
  assert.deepEqual(lin.actionPlan({ type: 'url', value: 'https://eu.posthog.com' }), ['xdg-open', ['https://eu.posthog.com']]);
  assert.deepEqual(lin.actionPlan({ type: 'open', value: '/home/me/code' }), ['xdg-open', ['/home/me/code']]);
  assert.deepEqual(lin.actionPlan({ type: 'exec', cmd: 'node', args: ['x.mjs'] }), ['node', ['x.mjs']]);

  for (const plat of [win, lin]) {
    assert.throws(() => plat.actionPlan({ type: 'keys', key: 'k' }), (e) => e.status === 501 && /macOS only/.test(e.message));
    assert.throws(() => plat.actionPlan({ type: 'shortcut', value: 'x' }), (e) => e.status === 501);
    assert.throws(() => plat.actionPlan({ type: 'open', args: ['-a', 'iTerm'] }), (e) => e.status === 501 && /Opening an app by name/.test(e.message));
  }
  assert.throws(() => lin.actionPlan({ type: 'shell', cmd: 'rm' }), (e) => e.status === 400 && /unsupported action type/.test(e.message));

  // The macOS plan is what the configured defaults describe, unchanged.
  assert.deepEqual(resolveAction({ type: 'shortcut', value: 'Focus' }), ['shortcuts', ['run', 'Focus']]);
  assert.equal(actionFeature({ type: 'keys' }), 'keys');
  assert.equal(actionFeature({ type: 'open', args: ['-a', 'X'] }), 'openApp');
  assert.equal(actionFeature({ type: 'open', value: '/x' }), 'openPath');
  assert.equal(actionFeature({ type: 'exec', cmd: 'x' }), null);
  assert.equal(actionFeature({ type: 'http' }), null);
  assert.equal(actionFeature({ type: 'focus' }), null);
});

test('the action list marks macOS-only buttons and leaves the rest alone', () => {
  const defs = [
    { id: 'k', label: 'Key', type: 'keys', key: 'k' },
    { id: 's', label: 'Shortcut', type: 'shortcut', value: 'x' },
    { id: 'e', label: 'Exec', type: 'exec', cmd: 'node' },
    { id: 'u', label: 'URL', type: 'url', value: 'https://example.com' },
  ];
  const lin = createActions(defs, { platform: 'linux', run: async () => ({}) });
  assert.deepEqual(lin.list(), [
    { id: 'k', label: 'Key', unsupported: 'macOS only' },
    { id: 's', label: 'Shortcut', unsupported: 'macOS only' },
    { id: 'e', label: 'Exec' },
    { id: 'u', label: 'URL' },
  ]);
  assert.deepEqual(createActions(defs, { platform: 'darwin', run: async () => ({}) }).list().map((a) => a.id), ['k', 's', 'e', 'u']);
  assert.ok(!('unsupported' in createActions(defs, { platform: 'darwin', run: async () => ({}) }).list()[0]));

  const mac = createActions(defs, { platform: 'darwin', run: async () => ({}) });
  assert.equal(mac.list()[0].unsupported, undefined);

  // An `exec` button whose program is not installed here says so up front.
  const pmset = createActions([{ id: 'p', label: 'Sleep display', type: 'exec', cmd: 'pmset', args: ['displaysleepnow'] }], {
    platform: 'linux', run: async () => ({}), env: { PATH: '/nonexistent' },
  });
  assert.equal(pmset.list()[0].unsupported, 'not installed here');
  assert.equal(createActions([{ id: 'p', type: 'exec', cmd: 'node' }], { platform: 'linux', run: async () => ({}) }).list()[0].unsupported, undefined);
});

test('pressing an unavailable button says why; a missing command is not a crash', async () => {
  const calls = [];
  const lin = createActions([{ id: 'k', type: 'keys', key: 'k' }, { id: 'e', type: 'exec', cmd: 'pmset', args: ['displaysleepnow'] }], {
    platform: 'linux', cooldownMs: 0, run: async (cmd) => { calls.push(cmd); throw Object.assign(new Error('spawn failed'), { code: 'ENOENT' }); },
  });
  await assert.rejects(lin.run('k'), (e) => e.status === 501 && /macOS only/.test(e.message));
  assert.deepEqual(calls, [], 'nothing was spawned for a button this platform cannot run');
  await assert.rejects(lin.run('e'), (e) => e.status === 501 && /pmset is not installed on this Linux machine/.test(e.message));
  assert.deepEqual(calls, ['pmset']);
});

// ------------------------------------------------------------------ battery

test('battery reads are parsed for each platform', async () => {
  assert.deepEqual(parseBattery("-InternalBattery-0 (id=1)\t87%; charging; 0:40 remaining present: true"),
    { percent: 87, state: 'charging', charging: true });
  assert.equal(parseBattery('no battery'), null);

  assert.deepEqual(parseLinuxBattery([{ capacity: '87', status: 'Charging' }]), { percent: 87, state: 'charging', charging: true });
  assert.deepEqual(parseLinuxBattery([{ capacity: '41', status: 'Discharging' }]), { percent: 41, state: 'discharging', charging: false });
  assert.deepEqual(parseLinuxBattery([{ capacity: '50', status: 'Discharging' }, { capacity: '60', status: 'Charging' }]),
    { percent: 55, state: 'charging', charging: true });
  assert.equal(parseLinuxBattery([{ capacity: '', status: 'Charging' }]), null);
  assert.equal(parseLinuxBattery([]), null);

  assert.deepEqual(parseWindowsBattery('{"EstimatedChargeRemaining":92,"BatteryStatus":2}'), { percent: 92, state: 'charging', charging: true });
  assert.deepEqual(parseWindowsBattery('{"EstimatedChargeRemaining":55,"BatteryStatus":1}'), { percent: 55, state: 'on battery', charging: false });
  assert.equal(parseWindowsBattery('not json'), null);
  assert.equal(parseWindowsBattery(''), null);

  // macOS asks pmset, Linux reads sysfs, Windows asks WMI - through one call.
  const macRun = [];
  const mac = createPlatform({ platform: 'darwin', run: async (cmd) => { macRun.push(cmd); return { stdout: 'Now drawing from \'Battery Power\'\n -InternalBattery-0\t64%; discharging; 2:10 remaining' }; } });
  assert.deepEqual(await mac.battery(), { percent: 64, state: 'discharging', charging: false });
  assert.deepEqual(macRun, ['pmset']);

  const sysfs = {
    readdirSync: () => ['AC', 'BAT0'],
    readFileSync: (p) => (String(p).endsWith('capacity') ? '73\n' : 'Charging\n'),
  };
  const lin = createPlatform({ platform: 'linux', fsImpl: sysfs });
  assert.deepEqual(await lin.battery(), { percent: 73, state: 'charging', charging: true });

  const win = createPlatform({ platform: 'win32', run: async (cmd, args) => {
    assert.equal(cmd, 'powershell.exe');
    assert.ok(args.some((a) => a.includes('Win32_Battery')));
    return { stdout: '{"EstimatedChargeRemaining":88,"BatteryStatus":3}' };
  } });
  assert.deepEqual(await win.battery(), { percent: 88, state: 'charging', charging: true });

  // A desktop with no battery reads as "no battery", never as an error.
  const desktop = createPlatform({ platform: 'linux', fsImpl: { readdirSync: () => { throw new Error('ENOENT'); } } });
  assert.equal(await desktop.battery(), null);
  const noPmset = createPlatform({ platform: 'darwin', run: async () => { throw new Error('no pmset'); } });
  assert.equal(await noPmset.battery(), null);
});

// ------------------------------------------------------------ keychain cert

test('the Developer ID certificate comes from the keychain only on macOS', async () => {
  const pem = (await import('node:fs')).readFileSync(path.join(FIX, 'devid-cert.pem'), 'utf8');
  const calls = [];
  const mac = createPlatform({ platform: 'darwin', run: async (cmd, args) => { calls.push([cmd, ...args]); return { stdout: pem }; } });
  const r = await mac.certificatePem('Developer ID Application');
  assert.equal(r.source, 'Keychain');
  assert.match(r.pem, /BEGIN CERTIFICATE/);
  assert.deepEqual(calls, [['security', 'find-certificate', '-a', '-c', 'Developer ID Application', '-p']]);

  const lin = createPlatform({ platform: 'linux', run: async (cmd) => { calls.push([cmd]); return { stdout: pem }; } });
  const before = calls.length;
  await assert.rejects(lin.certificatePem('Developer ID Application'), (e) => e.code === 'unsupported-platform' && e.status === 501);
  assert.equal(calls.length, before, 'no security command is run off macOS');

  // The escape hatch that works everywhere: point it at a certificate file.
  const fromFile = await createPlatform({ platform: 'linux', fsImpl: { readFileSync: () => pem } }).certificatePem('Developer ID Application', { pemPath: '/tmp/devid.pem' });
  assert.equal(fromFile.source, 'Certificate file');
  assert.match(fromFile.pem, /BEGIN CERTIFICATE/);
});

test('release blockers degrade to "unread" with the reason, not an error', async () => {
  const calls = [];
  const lin = await collectRelease({ developerIdCert: { expected: '2027-06-30' }, membership: { expected: '2027-05-15' } }, {
    platform: 'linux', now: Date.parse('2026-12-20T00:00:00Z'), run: async (cmd) => { calls.push(cmd); return { stdout: '' }; },
  });
  assert.deepEqual(calls, [], 'nothing shelled out on Linux');
  assert.equal(lin.dates[0].unread, true);
  assert.match(lin.dates[0].note, /keychain is only read on macOS/);
  assert.match(lin.dates[0].note, /developerIdCert\.pem/);
  assert.equal(lin.dates[0].expectedDaysLeft, 192);
  assert.equal(lin.dates[1].unread, true, 'membership is never guessed');

  // With a certificate file configured, the same page fills in on Linux.
  const withPem = await collectRelease({ developerIdCert: { pem: path.join(FIX, 'devid-cert.pem') } }, {
    platform: 'linux', now: Date.parse('2026-12-20T00:00:00Z'), run: async () => { throw new Error('should not run'); },
  });
  assert.equal(withPem.dates[0].unread, undefined);
  assert.ok(withPem.dates[0].date);
  assert.equal(withPem.dates[0].source, 'Certificate file');
});

// -------------------------------------------------------- service + helpers

test('the login service is the right kind for each platform', () => {
  const darwin = servicePlan({ platform: 'darwin', home: '/Users/me', node: '/usr/local/bin/node', dir: '/Users/me/spareglass' });
  assert.equal(darwin.kind, 'launchd');
  assert.equal(darwin.path, '/Users/me/Library/LaunchAgents/com.spareglass.server.plist');

  const linux = servicePlan({ platform: 'linux', home: '/home/me', node: '/usr/bin/node', dir: '/home/me/spareglass' });
  assert.equal(linux.kind, 'systemd');
  assert.equal(linux.path, '/home/me/.config/systemd/user/spareglass.service');
  assert.match(linux.content, /ExecStart="\/usr\/bin\/node" "\/home\/me\/spareglass\/server.js"/);
  assert.match(linux.content, /Restart=always/);
  assert.match(linux.content, /WantedBy=default.target/);

  const win = servicePlan({ platform: 'win32', home: 'C:\\Users\\me', node: 'C:\\Program Files\\nodejs\\node.exe', dir: 'C:\\spareglass' });
  assert.equal(win.kind, 'schtasks');
  assert.equal(win.cmdPath, path.join('C:\\spareglass', 'Start Spareglass.cmd'));
  const args = schtasksCreate({ cmdPath: win.cmdPath });
  assert.ok(args.includes('ONLOGON'));
  assert.equal(args[args.indexOf('/TN') + 1], TASK);
  assert.match(args[args.indexOf('/TR') + 1], /Start Spareglass\.cmd/);

  assert.equal(platformFamily('darwin'), 'darwin');
  assert.match(systemdUnit({ node: '/usr/bin/node', dir: '/srv/spareglass' }), /Description=Spareglass/);
});

test('links and Tailscale are looked for where each platform keeps them', () => {
  assert.ok(createPlatform({ platform: 'darwin' }).tailscaleBins().includes('/Applications/Tailscale.app/Contents/MacOS/Tailscale'));
  assert.ok(createPlatform({ platform: 'win32', env: { ProgramFiles: 'C:\\Program Files' } }).tailscaleBins().includes('C:\\Program Files\\Tailscale\\tailscale.exe'));
  assert.ok(createPlatform({ platform: 'linux' }).tailscaleBins().includes('/usr/bin/tailscale'));

  assert.ok(lanUrls(8787, 'tok', 'darwin').some((u) => /\.local:8787\/\?t=tok$/.test(u)));
  assert.ok(!lanUrls(8787, 'tok', 'linux').some((u) => /\.local:8787/.test(u)), 'Linux gets IP links only');
  assert.ok(lanUrls(8787, 'tok', 'win32').some((u) => /^http:\/\/[^./]+:8787\/\?t=tok$/.test(u)), 'Windows gets the machine name');
});

test('keysScript is unchanged for the macOS path', () => {
  assert.equal(keysScript('k', ['command', 'shift']), 'tell application "System Events" to keystroke "k" using {command down, shift down}');
  assert.equal(keysScript('return'), 'tell application "System Events" to key code 36');
  assert.equal(keysScript('a"b'), 'tell application "System Events" to keystroke "a\\"b"');
  assert.ok(CAPABILITIES.keys.darwin);
});

// ------------------------------------------------------------------- server

function memSettings(init = {}) {
  let d = { ...DEFAULT_SETTINGS, ...init };
  return { get: () => d, set: (x) => { d = x; return d; } };
}

async function boot(platform) {
  const ran = [];
  const config = {
    root: ROOT, token: 'secret', refreshSeconds: 300, port: 0, host: '127.0.0.1',
    actions: [{ id: 'k', label: 'Key', type: 'keys', key: 'k' }, { id: 'e', label: 'Exec', type: 'exec', cmd: 'true' }],
    macro: { pages: [{ name: 'Keys', buttons: [{ id: 'mk', label: 'Mission', type: 'keys', key: 'up', modifiers: ['control'] }] }] },
  };
  const app = createApp(config, {
    platform, ikuna: null, agentStore: null, pairingStore: null, settingsStore: memSettings(),
    tickers: { results: [], refresh: async () => [] },
    posthog: async () => ({ configured: false, projects: [] }),
    tokens: async () => null,
    system: async () => ({ host: 'box', platform: 'Linux', battery: null }),
    run: async (cmd, args) => { ran.push([cmd, args]); return { stdout: '' }; },
    log: () => {},
  });
  const { port } = await app.listen(0, '127.0.0.1');
  return { app, base: `http://127.0.0.1:${port}`, ran };
}

test('the server reports its platform and refuses macOS-only buttons by name', async () => {
  const { app, base, ran } = await boot('linux');
  const h = { 'X-Spareglass-Token': 'secret' };
  try {
    const d = await (await fetch(base + '/api/data', { headers: h })).json();
    assert.equal(d.platform.id, 'linux');
    assert.equal(d.platform.name, 'Linux');
    assert.equal(d.platform.features.keys, false);
    assert.deepEqual(d.actions, [
      { id: 'k', label: 'Key', unsupported: 'macOS only' },
      { id: 'e', label: 'Exec' },
    ]);
    assert.equal(d.macro[0].buttons[0].unsupported, 'macOS only');
    assert.equal(d.macro[0].buttons[0].label, 'Mission');

    const key = await fetch(base + '/api/action/k', { method: 'POST', headers: h });
    assert.equal(key.status, 501);
    assert.match((await key.json()).error, /macOS only \(this is Linux\)/);
    assert.deepEqual(ran.filter((r) => !/tailscale/i.test(r[0])), [], 'nothing ran');

    assert.equal((await fetch(base + '/api/action/e', { method: 'POST', headers: h })).status, 200);
  } finally { await app.close(); }

  // On macOS the same config is fully runnable and unmarked.
  const mac = await boot('darwin');
  try {
    const d = await (await fetch(mac.base + '/api/data', { headers: h })).json();
    assert.equal(d.platform.name, 'macOS');
    assert.ok(!('unsupported' in d.actions[0]));
    assert.equal((await fetch(mac.base + '/api/action/k', { method: 'POST', headers: h })).status, 200);
    assert.deepEqual(mac.ran.filter((r) => !/tailscale/i.test(r[0]))[0][0], 'osascript');
  } finally { await mac.app.close(); }
});

test('a fresh install gets defaults this platform can actually run', async () => {
  const { loadConfig } = await import('../src/config.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-cfg-'));
  try {
    const mac = loadConfig({ root: dir, env: {}, platform: 'darwin' });
    assert.ok(mac.macro.pages.some((p) => p.buttons.some((b) => b.type === 'keys')), 'macOS keeps the AppleScript pad');
    assert.ok(mac.actions.some((a) => a.cmd === 'osascript'));

    for (const platform of ['win32', 'linux']) {
      const cfg = loadConfig({ root: dir, env: {}, platform });
      assert.deepEqual(cfg.actions, [], `${platform} starts with no macOS actions`);
      const buttons = cfg.macro.pages.flatMap((p) => p.buttons);
      assert.deepEqual(buttons.filter((b) => ['keys', 'shortcut', 'open'].includes(b.type)), [], `${platform} starts with no macOS buttons`);
      assert.ok(buttons.some((b) => b.type === 'url'), `${platform} still gets a working button`);
      // hasCommand is stubbed: this box is Linux, so a simulated Windows would
      // not find rundll32.exe on the real PATH.
      const plat = { ...createPlatform({ platform }), hasCommand: () => true };
      const notes = buttons.map((b) => actionNote(b, plat));
      assert.deepEqual(notes, notes.map(() => null), `${platform} defaults are all runnable`);
    }

    const win = loadConfig({ root: dir, env: {}, platform: 'win32' });
    const lock = win.macro.pages.flatMap((p) => p.buttons).find((b) => b.id === 'w-lock');
    assert.equal(lock.cmd, 'rundll32.exe');
    assert.equal(loadConfig({ root: dir, env: {}, platform: 'linux' }).macro.pages.flatMap((p) => p.buttons).some((b) => b.id === 'w-lock'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('budget caps are read from `budgets` and from the older `usageLimits`', async () => {
  const { loadConfig } = await import('../src/config.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spareglass-'));
  try {
    const load = (cfg) => {
      fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
      return loadConfig({ root: dir, env: { SPAREGLASS_TOKEN: 't' }, platform: 'linux' }).usageLimits;
    };
    assert.deepEqual(load({ usageLimits: { claude: { h5: 7 } } }).claude, { h5: 7, d7: 150 });
    assert.deepEqual(load({ budgets: { claude: { d7: 9 } } }).claude, { h5: 20, d7: 9 });
    assert.equal(load({ usageLimits: { codex: { h5: 1 } }, budgets: { codex: { h5: 2 } } }).codex.h5, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
