import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MeshService } from '../src/mesh.js';
import { handleRpc, TOOLS } from '../scripts/mcp-server.mjs';

test('MeshService aggregates peer Spareglass instances and tolerates offline peers', async () => {
  const mesh = new MeshService({
    peers: [
      { name: 'Mac Mini', url: 'http://100.64.0.2:8787', token: 'tok1' },
      { name: 'Build Box', url: 'http://100.64.0.3:8787', token: 'tok2' },
    ],
    fetchImpl: async (url) => {
      if (url.includes('100.64.0.2')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            system: { host: 'mac-mini', platform: 'macOS', load: 1.5, cpus: 10, memUsedPct: 48 },
            agents: { counts: { attention: 1, working: 2, unseen: 0 } },
            tokens: { today: { cost: 4.25 } },
          }),
        };
      }
      throw new Error('connect ETIMEDOUT');
    },
  });
  const st = await mesh.refresh();
  assert.equal(st.configured, true);
  assert.equal(st.peers.length, 2);
  assert.equal(st.peers[0].online, true);
  assert.equal(st.peers[0].agents.working, 2);
  assert.equal(st.peers[0].costToday, 4.25);
  assert.equal(st.peers[1].online, false);
  assert.match(st.peers[1].error, /ETIMEDOUT/);
});

test('MCP server handles initialize, tools/list, and tools/call cleanly', async () => {
  const init = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(init.result.serverInfo.name, 'spareglass-mcp');
  const list = await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(list.result.tools.length, TOOLS.length);
  const notified = [];
  const call = await handleRpc(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'spareglass_notify', arguments: { title: 'Deploy OK', body: 'v2.0 live' } } },
    async (ep, method, body) => { notified.push({ ep, method, body }); return { ok: true }; },
  );
  assert.equal(call.result.isError, undefined);
  assert.equal(notified[0].ep, '/api/notify');
  assert.equal(notified[0].body.title, 'Deploy OK');
});
