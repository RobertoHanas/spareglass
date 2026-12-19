#!/usr/bin/env node
import { loadConfig } from './src/config.js';
import { createApp, lanUrls, tailscaleUrls } from './src/app.js';

const config = loadConfig();

if (process.argv.includes('--urls')) {
  console.log('Open one of these on the phone or TV:\n');
  for (const u of lanUrls(config.port, config.token)) console.log('  ' + u);
  const ts = await tailscaleUrls(config.port, config.token);
  if (ts.length) {
    console.log('\nFrom anywhere, on devices signed in to your Tailscale:\n');
    for (const u of ts) console.log('  ' + u);
  }
  console.log(`\nTV layout: add &mode=tv to the URL.`);
  process.exit(0);
}

const app = createApp(config);
const { port, urls, tailscale } = await app.listen();

const ph = config.posthog.apiKey && config.posthog.projects.length
  ? `${config.posthog.projects.length} project(s)` : 'not configured (see .env.example)';
console.log(`Spareglass running on port ${port}, refresh every ${config.refreshSeconds}s`);
console.log(`PostHog: ${ph}`);
console.log('Open on your devices:');
for (const u of urls) console.log('  ' + u);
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
