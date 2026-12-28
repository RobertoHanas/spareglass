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

const MEDIA_SCRIPT = [
  'set d to ASCII character 9',
  'if application "Spotify" is running then',
  '  tell application "Spotify"',
  '    set st to player state as string',
  '    if st is "stopped" then return "Spotify" & d & st',
  '    set tName to name of current track',
  '    set tArtist to artist of current track',
  '    set tAlbum to album of current track',
  '    set tArt to ""',
  '    try',
  '      set tArt to artwork url of current track',
  '    end try',
  '    set tDur to duration of current track',
  '    set tPos to player position',
  '    set tVol to sound volume',
  '    return "Spotify" & d & st & d & tName & d & tArtist & d & tAlbum & d & tArt & d & tDur & d & tPos & d & tVol',
  '  end tell',
  'else if application "Music" is running then',
  '  tell application "Music"',
  '    set st to player state as string',
  '    if st is "stopped" then return "Music" & d & st',
  '    set tName to name of current track',
  '    set tArtist to artist of current track',
  '    set tAlbum to album of current track',
  '    set tDur to duration of current track',
  '    set tPos to player position',
  '    set tVol to sound volume',
  '    return "Music" & d & st & d & tName & d & tArtist & d & tAlbum & d & "" & d & tDur & d & tPos & d & tVol',
  '  end tell',
  'end if',
  'return ""',
].join('\n');

export function parseMediaOutput(text, now = Date.now()) {
  const line = String(text || '').trim();
  if (!line) return null;
  const parts = line.split('\t');
  const app = (parts[0] || '').trim();
  const rawState = (parts[1] || '').trim().toLowerCase();
  if (!app || !rawState) return null;
  const state = rawState === 'playing' ? 'playing' : (rawState === 'paused' ? 'paused' : 'stopped');
  const track = (parts[2] || '').trim();
  const artist = (parts[3] || '').trim();
  const album = (parts[4] || '').trim();
  const rawArt = (parts[5] || '').trim();
  const artworkUrl = /^https?:\/\//i.test(rawArt) ? rawArt : '';
  const rawDur = Number(parts[6]);
  // Spotify reports duration in milliseconds; Music reports seconds.
  const durationSec = Number.isFinite(rawDur) && rawDur > 0
    ? Math.round(app === 'Spotify' && rawDur > 10000 ? rawDur / 1000 : rawDur)
    : 0;
  const rawPos = Number(parts[7]);
  const positionSec = Number.isFinite(rawPos) && rawPos >= 0 ? Math.round(rawPos) : 0;
  const rawVol = Number(parts[8]);
  const volume = Number.isFinite(rawVol) ? Math.max(0, Math.min(100, Math.round(rawVol))) : null;
  return {
    app,
    state,
    playing: state === 'playing',
    track,
    artist,
    album,
    artworkUrl,
    durationSec,
    positionSec,
    volume,
    sampledAt: now,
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
  let media = null;
  if (p.family === 'darwin') {
    try {
      const { stdout } = await exec('osascript', ['-e', 'get volume settings'], { timeout: 2500 });
      audio = parseVolumeSettings(stdout);
    } catch { /* no audio device or non-macOS test stub */ }
    try {
      await exec('pgrep', ['-x', 'caffeinate'], { timeout: 1500 });
      caffeine = true;
    } catch { caffeine = false; }
    try {
      const { stdout } = await exec('osascript', ['-e', MEDIA_SCRIPT], { timeout: 2000 });
      media = parseMediaOutput(stdout);
    } catch { /* Spotify / Music not running or osascript unavailable */ }
  }
  const total = os.totalmem();
  return {
    host: os.hostname(),
    platform: p.name,
    platformId: p.id,
    battery,
    audio,
    caffeine,
    media,
    // Windows has no load average; null shows a dash instead of a fake 0.0.
    load: p.family === 'win32' ? null : os.loadavg()[0],
    cpus: os.cpus().length,
    memUsedPct: Math.round(((total - os.freemem()) / total) * 100),
    uptimeSec: Math.round(os.uptime()),
  };
}
