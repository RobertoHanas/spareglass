// Host vitals for the Mac / Windows / Linux page. The battery is the only
// platform-specific part and comes from the platform adapter.
import os from 'node:os';
import { createPlatform, parseBattery } from './platform.js';

export { parseBattery };

export async function collectSystem({ run, platform = process.platform, plat = null } = {}) {
  const p = plat || createPlatform({ platform, ...(run ? { run } : {}) });
  let battery = null;
  try { battery = await p.battery(); } catch { /* no battery, or no tool to read it */ }
  const total = os.totalmem();
  return {
    host: os.hostname(),
    platform: p.name,
    platformId: p.id,
    battery,
    // Windows has no load average; null shows a dash instead of a fake 0.0.
    load: p.family === 'win32' ? null : os.loadavg()[0],
    cpus: os.cpus().length,
    memUsedPct: Math.round(((total - os.freemem()) / total) * 100),
    uptimeSec: Math.round(os.uptime()),
  };
}
