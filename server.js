#!/usr/bin/env node
import { loadConfig } from './src/config.js';
import { createApp, lanUrlEntries, tailscaleUrls } from './src/app.js';
import { qrAscii } from './src/qr.js';

const config = loadConfig();

if (process.argv.includes('--urls')) {
  const entries = lanUrlEntries(config.port, config.token);
  console.log('Open one of these on the phone or TV:\n');
  for (const e of entries) console.log(`  ${e.url}  (${e.label})`);
  const ts = await tailscaleUrls(config.port, config.token);
  if (ts.length) {
    console.log('\nFrom anywhere, on devices signed in to your Tailscale:\n');
    for (const u of ts) console.log('  ' + u);
  }
  if (process.argv.includes('--qr') && entries[0]) {
    console.log(`\nScan to open (${entries[0].label}):\n`);
    console.log(qrAscii(entries[0].url));
  }
  console.log(`\nTV layout: auto-detected on Smart TVs (or add &mode=tv).`);
  process.exit(0);
}

const app = createApp(config);
const { port, tailscale } = await app.listen();

const ph = config.posthog.apiKey && config.posthog.projects.length
  ? `${config.posthog.projects.length} project(s)` : 'not configured (see .env.example)';
console.log(`Spareglass running on port ${port}, refresh every ${config.refreshSeconds}s`);
console.log(`PostHog: ${ph}`);
console.log('Open on your devices:');
for (const e of lanUrlEntries(port, config.token)) console.log(`  ${e.url}  (${e.label})`);
if (tailscale.length) {
  console.log('Via Tailscale:');
  for (const u of tailscale) console.log('  ' + u);
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await app.close();
    process.exit(0);
  });
}
