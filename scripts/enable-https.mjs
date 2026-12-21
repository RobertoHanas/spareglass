#!/usr/bin/env node
// Turns on HTTPS for Spareglass through Tailscale Serve, on macOS, Windows or
// Linux. Only devices signed in to your own Tailscale can open the https link;
// this is not Funnel, nothing is public. Undo with: tailscale serve reset
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createPlatform } from '../src/platform.js';

const execFileP = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function portFromEnv(text, fallback = 8787) {
  const m = String(text || '').match(/^\s*SPAREGLASS_PORT\s*=\s*(\d+)/m);
  return m ? Number(m[1]) : fallback;
}

export async function enableHttps({ port, plat = createPlatform(), run = execFileP } = {}) {
  let last = null;
  for (const bin of plat.tailscaleBins()) {
    try {
      await run(bin, ['serve', '--bg', String(port)], { timeout: 20000 });
      return { ok: true, bin };
    } catch (e) {
      last = e;
    }
  }
  return { ok: false, error: last ? last.message : 'tailscale not found' };
}

async function main() {
  const envFile = path.join(ROOT, '.env');
  const port = portFromEnv(fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '', Number(process.env.SPAREGLASS_PORT) || 8787);
  console.log(`Turning on HTTPS for Spareglass (port ${port})...`);
  const r = await enableHttps({ port });
  if (!r.ok) {
    console.log('Tailscale is not installed, or serve is not available.');
    console.log('Get it from https://tailscale.com/download and run this again.');
    // Only show the raw error when it says something the sentence above did not.
    if (r.error && !/ENOENT|EACCES/.test(r.error)) console.log(`(${r.error})`);
    return;
  }
  console.log('\nDone. Use the https link below on your phones (they need the Tailscale app, signed in):');
  spawnSync(process.execPath, [path.join(ROOT, 'server.js'), '--urls'], { stdio: 'inherit', cwd: ROOT });
  console.log('\nIf it says HTTPS certificates are off: open https://login.tailscale.com/admin/dns,');
  console.log('turn on MagicDNS and HTTPS Certificates, then run this again.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
