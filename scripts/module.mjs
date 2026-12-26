#!/usr/bin/env node
// CLI helper for Spareglass's zero-build local Plugin SDK.
// Usage:
//   node scripts/module.mjs list
//   node scripts/module.mjs init <module-id>
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleManager } from '../src/modules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, arg] = process.argv.slice(2);

if (cmd === 'list') {
  const mm = new ModuleManager({ root });
  const list = await mm.load();
  if (!list.length) {
    console.log('No modules installed yet.');
  } else {
    for (const m of list) {
      console.log(`  ${m.id.padEnd(18)} [${m.section}] ${m.name} (${m.builtin ? 'built-in' : 'custom'})`);
    }
  }
  process.exit(0);
}

if (cmd === 'init') {
  const id = String(arg || '').toLowerCase().trim();
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id)) {
    console.error('Usage: node scripts/module.mjs init <lowercase-id>');
    process.exit(1);
  }
  const dir = path.join(root, 'data', 'modules', id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
    id,
    name: id.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()),
    section: 'now',
    description: 'Custom Spareglass module',
    env: [],
    refreshSeconds: 300,
    version: '1.0.0',
  }, null, 2) + '\n');
  await fs.writeFile(path.join(dir, 'server.js'), `export async function collect({ cfg, now }) {
  return { message: 'Hello from ${id}', updatedAt: now };
}\n`);
  await fs.writeFile(path.join(dir, 'card.js'), `Spareglass.registerCard('${id}', function (st, helpers) {
  var d = st && st.data;
  if (!d) return '';
  return '<div class="card"><div class="label">' + helpers.esc('${id}') + '</div>' +
    '<div class="hero"><span class="big">' + helpers.esc(d.message || 'OK') + '</span></div></div>';
});\n`);
  console.log(`Created custom module in ${dir}`);
  console.log('Restart Spareglass to load it automatically.');
  process.exit(0);
}

console.log('Usage:\n  node scripts/module.mjs list\n  node scripts/module.mjs init <module-id>');
