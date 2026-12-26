#!/usr/bin/env node
// Installs Spareglass's Agent Watcher hooks.
//   npm run install-hooks              Claude Code + Codex
//   npm run install-hooks -- --uninstall
// Backs up each file it changes (…spareglass-backup-<time>) and only touches
// Spareglass's own entries, so your other hooks and settings stay as they are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(ROOT, 'hooks', 'spareglass-hook.mjs');
const MARK = 'spareglass-hook.mjs';

export const CLAUDE_EVENTS = {
  SessionStart: { timeout: 5 },
  UserPromptSubmit: { timeout: 5 },
  PreToolUse: { timeout: 5, matcher: '*' },
  PostToolUse: { timeout: 5, matcher: '*' },
  PostToolUseFailure: { timeout: 5, matcher: '*' },
  PreCompact: { timeout: 5 },
  SubagentStart: { timeout: 5 },
  SubagentStop: { timeout: 5 },
  Notification: { timeout: 5 },
  Stop: { timeout: 5 },
  SessionEnd: { timeout: 5 },
  PermissionRequest: { timeout: 120, matcher: '*' },
};

function quote(p) { return /\s/.test(p) ? `"${p}"` : p; }

export function hookCommand(node = process.execPath, hook = HOOK) {
  return `${quote(node)} ${quote(hook)}`;
}

function isOurs(group) {
  return Array.isArray(group && group.hooks) && group.hooks.some((h) => String(h.command || '').includes(MARK));
}

export function mergeClaudeSettings(settings, command, uninstall = false) {
  const out = settings && typeof settings === 'object' ? JSON.parse(JSON.stringify(settings)) : {};
  out.hooks = out.hooks && typeof out.hooks === 'object' ? out.hooks : {};
  for (const [event, opts] of Object.entries(CLAUDE_EVENTS)) {
    const groups = (Array.isArray(out.hooks[event]) ? out.hooks[event] : []).filter((g) => !isOurs(g));
    if (!uninstall) {
      const group = { hooks: [{ type: 'command', command, timeout: opts.timeout }] };
      if (opts.matcher) group.matcher = opts.matcher;
      groups.push(group);
    }
    if (groups.length) out.hooks[event] = groups; else delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

// Reads the array on a `notify = [...]` line, or null if it can't be read.
export function parseNotify(line) {
  const m = String(line).match(/^\s*notify\s*=\s*(\[.*\])\s*(#.*)?$/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]);
    return Array.isArray(arr) && arr.length && arr.every((x) => typeof x === 'string') ? arr : null;
  } catch { return null; }
}

// Codex runs a single `notify` program. When another tool already uses it,
// Spareglass goes first and then runs that program with the same arguments
// ("--then"), so both keep working. Uninstalling puts the original line back.
// Returns { text, status: 'added' | 'chained' | 'removed' | 'unchanged' | 'conflict' }
export function mergeCodexToml(text, makeLine, uninstall = false) {
  const build = typeof makeLine === 'function' ? makeLine : () => makeLine;
  const lines = String(text || '').split('\n');
  const firstTable = lines.findIndex((l) => /^\s*\[/.test(l));
  const top = firstTable < 0 ? lines.length : firstTable;
  const idx = lines.slice(0, top).findIndex((l) => /^\s*notify\s*=/.test(l));
  if (idx >= 0) {
    const arr = parseNotify(lines[idx]);
    const ours = lines[idx].includes(MARK);
    if (!ours) {
      if (uninstall) return { text, status: 'unchanged' };
      if (!arr) return { text, status: 'conflict' };
      lines[idx] = build(arr);
      return { text: lines.join('\n'), status: 'chained' };
    }
    const then = arr ? arr.indexOf('--then') : -1;
    const chain = then >= 0 ? arr.slice(then + 1) : [];
    if (uninstall) {
      if (chain.length) lines[idx] = `notify = [${chain.map((c) => JSON.stringify(c)).join(', ')}]`;
      else lines.splice(idx, 1);
      return { text: lines.join('\n'), status: 'removed' };
    }
    const line = build(chain);
    if (lines[idx] === line) return { text, status: 'unchanged' };
    lines[idx] = line;
    return { text: lines.join('\n'), status: 'added' };
  }
  if (uninstall) return { text, status: 'unchanged' };
  lines.splice(top, 0, build([]), ...(top < lines.length ? [''] : []));
  return { text: lines.join('\n').replace(/^\n+/, ''), status: 'added' };
}

export function codexNotifyLine(node = process.execPath, hook = HOOK, chain = []) {
  const parts = [node, hook, 'codex', ...(chain.length ? ['--then', ...chain] : [])];
  return `notify = [${parts.map((p) => JSON.stringify(p)).join(', ')}]`;
}

function backup(file) {
  if (!fs.existsSync(file)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = `${file}.spareglass-backup-${stamp}`;
  fs.copyFileSync(file, dest);
  return dest;
}

export function inspectHooks(home = os.homedir()) {
  const claudeFile = path.join(home, '.claude', 'settings.json');
  let claude = { installed: false, file: claudeFile, exists: fs.existsSync(claudeFile), events: 0 };
  if (claude.exists) {
    try {
      const s = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
      const hooks = (s && s.hooks) || {};
      const count = Object.keys(CLAUDE_EVENTS).filter((ev) => Array.isArray(hooks[ev]) && hooks[ev].some(isOurs)).length;
      claude.events = count;
      claude.installed = count === Object.keys(CLAUDE_EVENTS).length;
    } catch { claude.error = 'invalid json'; }
  }

  const codexFile = path.join(home, '.codex', 'config.toml');
  const codexDirExists = fs.existsSync(path.dirname(codexFile));
  let codex = { installed: false, file: codexFile, exists: fs.existsSync(codexFile), dirExists: codexDirExists };
  if (codex.exists) {
    try {
      const txt = fs.readFileSync(codexFile, 'utf8');
      codex.installed = txt.includes(MARK);
    } catch { codex.error = 'unreadable'; }
  }
  return { claude, codex };
}

export function installHooks({ home = os.homedir(), uninstall = false } = {}) {
  const claudeFile = path.join(home, '.claude', 'settings.json');
  let current = {};
  if (fs.existsSync(claudeFile)) current = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  const next = mergeClaudeSettings(current, hookCommand(), uninstall);
  const b1 = backup(claudeFile);
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(claudeFile, JSON.stringify(next, null, 2) + '\n');
  const out = {
    claude: { status: uninstall ? 'removed' : 'installed', file: claudeFile, backup: b1 ? path.basename(b1) : null },
    codex: { status: 'skipped', file: path.join(home, '.codex', 'config.toml'), backup: null },
  };

  const codexFile = path.join(home, '.codex', 'config.toml');
  if (fs.existsSync(path.dirname(codexFile))) {
    const text = fs.existsSync(codexFile) ? fs.readFileSync(codexFile, 'utf8') : '';
    const r = mergeCodexToml(text, (chain) => codexNotifyLine(process.execPath, HOOK, chain), uninstall);
    out.codex.status = r.status;
    if (r.status === 'chained' || (r.status !== 'conflict' && r.status !== 'unchanged')) {
      const b2 = backup(codexFile);
      fs.writeFileSync(codexFile, r.text.endsWith('\n') ? r.text : r.text + '\n');
      out.codex.backup = b2 ? path.basename(b2) : null;
    }
  }
  return out;
}

function main() {
  const uninstall = process.argv.includes('--uninstall');
  const res = installHooks({ uninstall });
  console.log(`Claude Code: ${res.claude.status} hooks in ${res.claude.file}${res.claude.backup ? ` (backup ${res.claude.backup})` : ''}`);
  if (res.codex.status === 'conflict') {
    console.log(`Codex: ${res.codex.file} has a "notify" line Spareglass can't read, left untouched.`);
    console.log(`  To use Spareglass, replace that line with:\n  ${codexNotifyLine()}`);
  } else if (res.codex.status === 'chained') {
    console.log(`Codex: another program already used "notify"; Spareglass now runs first and then calls it, so both work${res.codex.backup ? ` (backup ${res.codex.backup})` : ''}`);
  } else if (res.codex.status !== 'skipped' && res.codex.status !== 'unchanged') {
    console.log(`Codex: ${res.codex.status} notify in ${res.codex.file}${res.codex.backup ? ` (backup ${res.codex.backup})` : ''}`);
  } else {
    console.log('Codex: nothing to change');
  }
  if (!uninstall) console.log('Restart running Claude Code / Codex sessions to pick up the hooks.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
