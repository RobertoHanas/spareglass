// Host vitals for the Mac / Windows / Linux page. The battery, audio, caffeine,
// and installed app discovery degrade cleanly to null/empty on other platforms.
import os from 'node:os';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPlatform, parseBattery } from './platform.js';

const execFileP = promisify(execFile);

export { parseBattery };

export function parseVolumeSettings(text) {
  const s = String(text || '');
  const num = (re) => {
    const m = s.match(re);
    return m ? Number(m[1]) : null;
  };
  const outputVolume = num(/output volume:(\d+)/i);
  const inputVolume = num(/input volume:(\d+)/i);
  const mutedMatch = s.match(/output muted:(true|false)/i);
  if (outputVolume == null && inputVolume == null && !mutedMatch) return null;
  return {
    outputVolume,
    outputMuted: mutedMatch ? mutedMatch[1].toLowerCase() === 'true' : false,
    inputVolume,
    micMuted: inputVolume != null ? inputVolume === 0 : false,
  };
}

export async function listInstalledApps(platform = process.platform) {
  if (platform !== 'darwin') return [];
  const dirs = ['/Applications', '/Applications/Utilities', '/System/Applications'];
  const names = new Set();
  for (const dir of dirs) {
    try {
      const entries = await fs.readdir(dir);
      for (const e of entries) {
        if (e.endsWith('.app') && !e.startsWith('.')) names.add(e.slice(0, -4));
      }
    } catch { /* directory absent or unreadable */ }
  }
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

export async function collectSystem({ run, platform = process.platform, plat = null } = {}) {
  const p = plat || createPlatform({ platform, ...(run ? { run } : {}) });
  const exec = run || execFileP;
  let battery = null;
  try { battery = await p.battery(); } catch { /* no battery, or no tool to read it */ }
  let audio = null;
  let caffeine = false;
  if (p.family === 'darwin') {
    try {
      const { stdout } = await exec('osascript', ['-e', 'get volume settings'], { timeout: 2500 });
      audio = parseVolumeSettings(stdout);
    } catch { /* no audio device or non-macOS test stub */ }
    try {
      await exec('pgrep', ['-x', 'caffeinate'], { timeout: 1500 });
      caffeine = true;
    } catch { caffeine = false; }
  }
  const total = os.totalmem();
  return {
    host: os.hostname(),
    platform: p.name,
    platformId: p.id,
    battery,
    audio,
    caffeine,
    // Windows has no load average; null shows a dash instead of a fake 0.0.
    load: p.family === 'win32' ? null : os.loadavg()[0],
    cpus: os.cpus().length,
    memUsedPct: Math.round(((total - os.freemem()) / total) * 100),
    uptimeSec: Math.round(os.uptime()),
  };
}
