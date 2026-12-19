// Minimal stdio MCP server used by tests to exercise McpStdioClient.
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, serverInfo: { name: 'fake' }, capabilities: {} } });
  if (m.method === 'notifications/initialized') return undefined;
  if (m.method === 'tools/call') {
    const { name, arguments: args } = m.params;
    if (name === 'echo') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ got: args, client: process.env.IKUNA_MCP_CLIENT_ID }) }] } });
    if (name === 'structured') return send({ jsonrpc: '2.0', id: m.id, result: { structuredContent: { ok: 1 }, content: [] } });
    if (name === 'needs_ok') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: '{"status":"confirmation_required"}' }] } });
    if (name === 'boom') return send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'Ikuna is not running' }] } });
    if (name === 'die') { process.stderr.write('fatal: bridge gone\n'); process.exit(3); }
  }
  return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method' } });
});
