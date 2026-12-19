import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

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

export async function collectSystem({ run = execFileP, platform = process.platform } = {}) {
  let battery = null;
  if (platform === 'darwin') {
    try {
      const { stdout } = await run('pmset', ['-g', 'batt'], { timeout: 3000 });
      battery = parseBattery(stdout);
    } catch { /* desktop Mac or pmset missing */ }
  }
  const total = os.totalmem();
  return {
    host: os.hostname(),
    battery,
    load: os.loadavg()[0],
    cpus: os.cpus().length,
    memUsedPct: Math.round(((total - os.freemem()) / total) * 100),
    uptimeSec: Math.round(os.uptime()),
  };
}
