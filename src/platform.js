// Platform adapters: the one place that knows what macOS, Windows and Linux
// can actually do.
//
// Everything that exists on only one OS (AppleScript keystrokes, `open -a`, the
// keychain, `pmset`) is asked for here instead of being spawned directly. A
// platform that cannot do something gets a clear, visible answer: the server
// marks the button as unavailable on the screens, and the data tiles that work
// everywhere keep working.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

export const PLATFORM_NAMES = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };

// The command set a platform follows. Anything that is not macOS or Windows is
// treated as a Unix (Linux, FreeBSD, WSL): the same tools, best effort.
export function platformFamily(platform = process.platform) {
  if (platform === 'darwin' || platform === 'win32') return platform;
  return 'linux';
}

export function platformName(platform = process.platform) {
  return PLATFORM_NAMES[platform] || PLATFORM_NAMES[platformFamily(platform)] || String(platform);
}

// What each platform can do, and what it uses to do it. `null` means the
// platform does not have the feature at all.
export const CAPABILITIES = {
  keys: { label: 'Keystroke buttons', needs: 'macOS', darwin: 'osascript (System Events)', win32: null, linux: null },
  shortcut: { label: 'Shortcut buttons', needs: 'macOS', darwin: 'shortcuts run', win32: null, linux: null },
  openApp: { label: 'Opening an app by name', needs: 'macOS', darwin: 'open -a', win32: null, linux: null },
  openUrl: { label: 'Opening a link', needs: 'a browser', darwin: 'open', win32: 'rundll32 url.dll,FileProtocolHandler', linux: 'xdg-open' },
  openPath: { label: 'Opening a folder', needs: 'a file manager', darwin: 'open', win32: 'explorer', linux: 'xdg-open' },
  battery: { label: 'Battery level', needs: 'a battery API', darwin: 'pmset', win32: 'WMI Win32_Battery', linux: '/sys/class/power_supply' },
  keychain: { label: 'The keychain certificate', needs: 'macOS', darwin: 'security find-certificate', win32: null, linux: null },
  loginService: { label: 'Starting at login', needs: 'a service manager', darwin: 'LaunchAgent', win32: 'Task Scheduler', linux: 'systemd user unit' },
};

export function supports(feature, platform = process.platform) {
  const cap = CAPABILITIES[feature];
  return !!cap && !!cap[platformFamily(platform)];
}

// The note a screen shows next to a button this platform cannot run.
export function missingNote(feature, platform = process.platform) {
  const cap = CAPABILITIES[feature];
  if (!cap || supports(feature, platform)) return null;
  return `${cap.needs} only`;
}

export function unsupportedError(feature, platform = process.platform) {
  const cap = CAPABILITIES[feature] || { label: String(feature), needs: 'another platform' };
  const why = cap.needs === 'macOS' ? 'macOS only' : `needs ${cap.needs}`;
  const e = new Error(`${cap.label}: ${why} (this is ${platformName(platform)})`);
  e.status = 501;
  e.code = 'unsupported-platform';
  e.feature = feature;
  return e;
}

// Is this command on PATH? Used to mark a configured `exec` button that this
// machine cannot run, so the pad says why instead of failing on a tap.
export function commandOnPath(cmd, { platform = process.platform, env = process.env, fsImpl = fs } = {}) {
  const c = String(cmd || '');
  if (!c) return false;
  const family = platformFamily(platform);
  if (/[\\/]/.test(c)) {
    try { return fsImpl.existsSync(c); } catch { return false; }
  }
  const exts = family === 'win32' ? ['', ...String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)] : [''];
  const dirs = String(env.PATH || '').split(family === 'win32' ? ';' : ':').filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      try { if (fsImpl.existsSync(path.join(dir, c + ext))) return true; } catch { /* unreadable dir */ }
    }
  }
  return false;
}

// ---------------------------------------------------------------- battery

export function parseBattery(text) {
  const t = String(text || '');
  const pct = t.match(/(\d+)%/);
  if (!pct) return null;
  const state = (t.match(/%;\s*([a-zA-Z ]+?);/) || [])[1] || '';
  return {
    percent: Number(pct[1]),
    state: state.trim(),
    charging: /charging|charged|AC attached/i.test(t) && !/discharging/i.test(t),
  };
}

// "Discharging" contains "charging", so match the words, not the substring.
export function isChargingStatus(status) {
  const s = String(status || '').trim().toLowerCase();
  if (!s || s === 'discharging') return false;
  return /charging|charged|full/.test(s);
}

// Linux: /sys/class/power_supply/BAT*/{capacity,status}
export function parseLinuxBattery(entries) {
  const usable = (entries || []).filter((e) => e && Number.isFinite(Number(e.capacity)) && String(e.capacity).trim() !== '');
  if (!usable.length) return null;
  const percent = Math.round(usable.reduce((a, e) => a + Number(e.capacity), 0) / usable.length);
  const picked = usable.find((e) => isChargingStatus(e.status)) || usable[0];
  const status = String(picked.status || '').trim();
  return { percent, state: status.toLowerCase() || 'unknown', charging: isChargingStatus(status) };
}

// Windows: one Win32_Battery record as JSON from PowerShell.
// BatteryStatus 2 is "on AC" (not necessarily charging), 3 is full, 6-9 charging.
export function parseWindowsBattery(text) {
  let j;
  try { j = JSON.parse(String(text || '').trim() || '{}'); } catch { return null; }
  const pct = Number(j && j.EstimatedChargeRemaining);
  if (!Number.isFinite(pct)) return null;
  const code = Number(j.BatteryStatus);
  const charging = [2, 3, 6, 7, 8, 9].includes(code);
  return { percent: Math.round(pct), state: charging ? 'charging' : 'on battery', charging };
}

// ------------------------------------------------------------ AppleScript

export const KEY_CODES = { return: 36, enter: 76, tab: 48, space: 49, escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126, delete: 51 };

function appleString(s) {
  return '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

export function keysScript(key, modifiers = []) {
  const mods = (modifiers || []).map((m) => `${String(m).toLowerCase().replace(/[^a-z]/g, '')} down`);
  const using = mods.length ? ` using {${mods.join(', ')}}` : '';
  const code = KEY_CODES[String(key).toLowerCase()];
  const press = code != null ? `key code ${code}` : `keystroke ${appleString(key)}`;
  return `tell application "System Events" to ${press}${using}`;
}

// ---------------------------------------------------------------- adapter

function asString(v) { return String(v == null ? '' : v); }

function argList(v) { return Array.isArray(v) ? v.map(asString) : []; }

export function createPlatform({
  platform = process.platform,
  run = execFileP,
  env = process.env,
  fsImpl = fs,
  now = () => Date.now(),
  cacheMs = 30000,
} = {}) {
  const family = platformFamily(platform);
  const name = platformName(platform);
  const mac = family === 'darwin';
  let batteryCache = null;

  function missing(feature) { return missingNote(feature, platform); }

  function hasCommand(cmd) { return commandOnPath(cmd, { platform, env, fsImpl }); }

  function openUrl(url) {
    if (mac) return ['open', [asString(url)]];
    if (family === 'win32') return ['rundll32.exe', ['url.dll,FileProtocolHandler', asString(url)]];
    return ['xdg-open', [asString(url)]];
  }

  function openApp(app) {
    if (!mac) throw unsupportedError('openApp', platform);
    return ['open', ['-a', asString(app)]];
  }

  // Open a folder, in `app` when the platform can pick one.
  function openFolder(app, dir) {
    const d = asString(dir);
    if (mac) return ['open', app ? ['-a', asString(app), d] : [d]];
    if (family === 'win32') return ['explorer.exe', [d]];
    return ['xdg-open', [d]];
  }

  // The command for one configured action, or a 501 explaining why this
  // platform cannot run it.
  function actionPlan(def) {
    const type = asString(def && def.type);
    switch (type) {
      case 'shortcut':
        if (!mac) throw unsupportedError('shortcut', platform);
        return ['shortcuts', ['run', asString(def.value)]];
      case 'keys':
        if (!mac) throw unsupportedError('keys', platform);
        return ['osascript', ['-e', keysScript(def.key, def.modifiers)]];
      case 'url':
        return openUrl(def.value || def.url);
      case 'open': {
        const args = argList(def.args);
        if (args[0] === '-a') {
          if (!mac) throw unsupportedError('openApp', platform);
          return ['open', ['-a', args[1] || '', ...args.slice(2)]];
        }
        return openFolder(null, args.length ? args[0] : def.value);
      }
      case 'exec':
        return [asString(def.cmd), argList(def.args)];
      default: {
        const e = new Error(`unsupported action type: ${type}`);
        e.status = 400;
        throw e;
      }
    }
  }

  async function battery() {
    if (cacheMs > 0 && batteryCache && now() - batteryCache.at < cacheMs) return batteryCache.value;
    let value = null;
    if (mac) {
      try {
        const { stdout } = await run('pmset', ['-g', 'batt'], { timeout: 3000 });
        value = parseBattery(stdout);
      } catch { value = null; } // desktop Mac, or pmset missing
    } else if (family === 'linux') {
      value = readLinuxBattery();
    } else {
      try {
        const { stdout } = await run('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-Command',
          'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress',
        ], { timeout: 8000 });
        value = parseWindowsBattery(stdout);
      } catch { value = null; }
    }
    if (cacheMs > 0) batteryCache = { at: now(), value };
    return value;
  }

  function readLinuxBattery() {
    const base = '/sys/class/power_supply';
    let names = [];
    try { names = fsImpl.readdirSync(base).filter((n) => /^BAT/i.test(String(n))); } catch { return null; }
    const entries = names.map((n) => {
      const read = (f) => { try { return fsImpl.readFileSync(path.join(base, n, f), 'utf8').trim(); } catch { return ''; } };
      return { capacity: read('capacity'), status: read('status') };
    });
    return parseLinuxBattery(entries);
  }

  // The PEM text of the Developer ID certificate(s). macOS reads the login
  // keychain; other platforms can only read a certificate file you point at.
  async function certificatePem(search, { pemPath } = {}) {
    if (mac) {
      const { stdout } = await run('security', ['find-certificate', '-a', '-c', asString(search), '-p'], { timeout: 10000, maxBuffer: 4 << 20 });
      return { pem: stdout, source: 'Keychain' };
    }
    if (pemPath) {
      try { return { pem: fsImpl.readFileSync(asString(pemPath), 'utf8'), source: 'Certificate file' }; }
      catch { throw new Error(`Certificate file could not be read: ${pemPath}`); }
    }
    throw unsupportedError('keychain', platform);
  }

  // Tailscale's CLI, in the places each platform installs it.
  function tailscaleBins() {
    if (mac) return ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'tailscale'];
    if (family === 'win32') {
      // Built with backslashes even when this runs on a Mac or Linux box.
      const programFiles = String(env.ProgramFiles || 'C:\\Program Files').replace(/[\\/]+$/, '');
      return [`${programFiles}\\Tailscale\\tailscale.exe`, 'tailscale.exe', 'tailscale'];
    }
    return ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/snap/bin/tailscale', 'tailscale'];
  }

  function report() {
    const features = {};
    for (const f of Object.keys(CAPABILITIES)) features[f] = supports(f, platform);
    return { id: String(platform), name, family, features };
  }

  return {
    id: String(platform),
    name,
    family,
    supports: (f) => supports(f, platform),
    missing,
    hasCommand,
    actionPlan,
    openUrl,
    openApp,
    openFolder,
    battery,
    certificatePem,
    tailscaleBins,
    report,
  };
}
