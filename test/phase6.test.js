import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ModuleManager } from '../src/modules.js';

test('ModuleManager discovers built-in and custom modules, collects data, and bundles ES2017 card.js', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-mod-'));
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  const customDir = path.join(root, 'data', 'modules', 'ping-box');
  await fs.mkdir(customDir, { recursive: true });
  await fs.writeFile(path.join(customDir, 'manifest.json'), JSON.stringify({
    id: 'ping-box', name: 'Ping Box', section: 'now', env: [], refreshSeconds: 60, sendsOutsideMac: [],
  }));
  await fs.writeFile(path.join(customDir, 'server.js'), 'export async function collect() { return { ok: true, ms: 12 }; }\n');
  await fs.writeFile(path.join(customDir, 'card.js'), 'Spareglass.registerCard("ping-box", function(){ return "<div>ok</div>"; });\n');

  const mm = new ModuleManager({ root, env: {} });
  const list = await mm.load();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'ping-box');
  assert.equal(list[0].builtin, false);
  await mm.refresh({ force: true });
  assert.equal(mm.state.data['ping-box'].configured, true);
  assert.deepEqual(mm.state.data['ping-box'].data, { ok: true, ms: 12 });
  assert.match(mm.clientBundle(), /registerCard\("ping-box"/);
});

test('ModuleManager loads server.mjs without a parent package.json (Node 18 compatible)', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-mod-mjs-'));
  const dir = path.join(root, 'data', 'modules', 'mjs-box');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
    id: 'mjs-box', name: 'MJS Box', section: 'now', env: [], refreshSeconds: 60, sendsOutsideMac: [],
  }));
  await fs.writeFile(path.join(dir, 'server.mjs'), 'export async function collect() { return { via: "mjs" }; }\n');

  const mm = new ModuleManager({ root, env: {} });
  await mm.load();
  await mm.refresh({ force: true });
  assert.equal(mm.state.data['mjs-box'].configured, true);
  assert.deepEqual(mm.state.data['mjs-box'].data, { via: 'mjs' });
});

test('ModuleManager reports missing env keys without crashing', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-mod-env-'));
  const dir = path.join(root, 'modules', 'needs-key');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
    id: 'needs-key', name: 'Needs Key', section: 'growth', env: ['SECRET_XYZ'], sendsOutsideMac: [],
  }));
  const mm = new ModuleManager({ root, env: {} });
  await mm.load();
  await mm.refresh({ force: true });
  assert.equal(mm.state.data['needs-key'].configured, false);
  assert.deepEqual(mm.state.data['needs-key'].missing, ['SECRET_XYZ']);
});
