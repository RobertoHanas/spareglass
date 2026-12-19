#!/usr/bin/env node
// Bridge from Claude Code hooks and Codex `notify` to Spareglass.
//
// Claude Code:  node spareglass-hook.mjs            (hook JSON on stdin)
// Codex:        node spareglass-hook.mjs codex '{…}' (JSON as last argument)
//
// Never breaks the agent: any failure exits 0 with no output, so the agent
// behaves exactly as if the hook were not installed.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readConfig() {
  let token = process.env.SPAREGLASS_TOKEN || '';
  let port = Number(process.env.SPAREGLASS_PORT) || 0;
  try {
    const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    const m = env.match(/^\s*SPAREGLASS_PORT\s*=\s*(\d+)/m);
    if (!port && m) port = Number(m[1]);
    const t = env.match(/^\s*SPAREGLASS_TOKEN\s*=\s*(\S+)/m);
    if (!token && t) token = t[1].replace(/^["']|["']$/g, '');
  } catch { /* no .env */ }
  if (!token) {
    try { token = fs.readFileSync(path.join(ROOT, 'data', 'token'), 'utf8').trim(); } catch { /* not started yet */ }
  }
  return { token, port: port || 8787 };
}

function readStdin() {
  return new Promise((resolve) => {
    let s = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { s += c; });
    process.stdin.on('end', () => resolve(s));
    process.stdin.on('error', () => resolve(s));
  });
}

export function runChained(cmd, payload, spawnImpl = spawn) {
  try {
    const child = spawnImpl(cmd[0], [...cmd.slice(1), payload], { detached: true, stdio: 'ignore' });
    if (child && child.on) child.on('error', () => {});
    if (child && child.unref) child.unref();
    return true;
  } catch { return false; }
}

async function post(route, body, timeoutMs) {
  const { token, port } = readConfig();
  if (!token) return null;
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Spareglass-Token': token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return res.ok ? res.json() : null;
}

export async function main(argv = process.argv.slice(2)) {
  if (argv[0] === 'codex') {
    // Another tool's notify program, kept by the installer: run it first with
    // the same payload so it works whether or not Spareglass is up.
    const then = argv.indexOf('--then');
    if (then > 0 && argv.length > then + 2) runChained(argv.slice(then + 1, -1), argv[argv.length - 1]);
    const payload = JSON.parse(argv[argv.length - 1] || '{}');
    await post('/api/hooks/codex', payload, 1500);
    return '';
  }
  const evt = JSON.parse((await readStdin()) || '{}');
  if (evt.hook_event_name === 'PermissionRequest') {
    // Spareglass answers immediately unless Away mode is on; then it waits for a
    // tap on a screen (up to the configured wait, below the hook timeout).
    const r = await post('/api/hooks/claude', evt, 118000);
    if (r && r.decision && (r.decision.behavior === 'allow' || r.decision.behavior === 'deny')) {
      return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: r.decision } });
    }
    return '';
  }
  await post('/api/hooks/claude', evt, 1500);
  return '';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((out) => { if (out) process.stdout.write(out); process.exit(0); }, () => process.exit(0));
}
