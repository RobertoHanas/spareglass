#!/usr/bin/env node
// Zero-dependency local MCP stdio server for Spareglass.
// Lets Claude Code, Antigravity, or Codex inspect agents, check host vitals,
// push ambient notifications to screens, or trigger allowlisted actions.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = (process.env.SPAREGLASS_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');

function getToken() {
  if (process.env.SPAREGLASS_TOKEN) return process.env.SPAREGLASS_TOKEN.trim();
  try { return fs.readFileSync(path.join(root, 'data', 'token'), 'utf8').trim(); } catch { return ''; }
}

async function sgApi(endpoint, method = 'GET', body = null) {
  const token = getToken();
  if (!token) throw new Error('SPAREGLASS_TOKEN not set and data/token not found');
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: { 'X-Spareglass-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

export const TOOLS = [
  {
    name: 'spareglass_list_agents',
    description: 'List active and recent AI agent sessions and attention counts on Spareglass',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'spareglass_notify',
    description: 'Push an ambient notification toast to all connected Spareglass phones and TVs',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short notification title' },
        body: { type: 'string', description: 'Notification message' },
        level: { type: 'string', enum: ['info', 'warn', 'error'] },
      },
      required: ['title'],
    },
  },
  {
    name: 'spareglass_system',
    description: 'Read host machine vitals (CPU, memory, battery, live mic/audio state, caffeine)',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'spareglass_run_action',
    description: 'Trigger an allowlisted Spareglass control or macro action by id (e.g. mic-mute, call-mode, caffeine)',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Action ID from Spareglass' } },
      required: ['id'],
    },
  },
];

export async function handleRpc(msg, apiImpl = sgApi) {
  const { id, method, params } = msg || {};
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'spareglass-mcp', version: '1.0.0' },
      },
    };
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    try {
      let data;
      if (name === 'spareglass_list_agents') {
        const snap = await apiImpl('/api/data');
        data = snap.agents || {};
      } else if (name === 'spareglass_notify') {
        data = await apiImpl('/api/notify', 'POST', { title: args.title, body: args.body || '', level: args.level || 'info' });
      } else if (name === 'spareglass_system') {
        const snap = await apiImpl('/api/data');
        data = snap.system || {};
      } else if (name === 'spareglass_run_action') {
        data = await apiImpl(`/api/action/${encodeURIComponent(args.id || '')}`, 'POST', {});
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] } };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: e.message }] } };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const s = line.trim();
    if (!s) return;
    try {
      const msg = JSON.parse(s);
      const reply = await handleRpc(msg);
      if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
    } catch (e) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: e.message } }) + '\n');
    }
  });
}
