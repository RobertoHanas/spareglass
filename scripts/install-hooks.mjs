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
  PostToolUse: { timeout: 5, matcher: '*' },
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

// Returns { text, status: 'added' | 'removed' | 'unchanged' | 'conflict' }
export function mergeCodexToml(text, notifyLine, uninstall = false) {
  const lines = String(text || '').split('\n');
  const firstTable = lines.findIndex((l) => /^\s*\[/.test(l));
  const top = firstTable < 0 ? lines.length : firstTable;
  const idx = lines.slice(0, top).findIndex((l) => /^\s*notify\s*=/.test(l));
  if (idx >= 0) {
    const ours = lines[idx].includes(MARK);
    if (!ours) return { text, status: uninstall ? 'unchanged' : 'conflict' };
    if (uninstall) { lines.splice(idx, 1); return { text: lines.join('\n'), status: 'removed' }; }
    if (lines[idx] === notifyLine) return { text, status: 'unchanged' };
    lines[idx] = notifyLine;
    return { text: lines.join('\n'), status: 'added' };
  }
  if (uninstall) return { text, status: 'unchanged' };
  lines.splice(top, 0, notifyLine, ...(top < lines.length ? [''] : []));
  return { text: lines.join('\n').replace(/^\n+/, ''), status: 'added' };
}

export function codexNotifyLine(node = process.execPath, hook = HOOK) {
  return `notify = [${JSON.stringify(node)}, ${JSON.stringify(hook)}, "codex"]`;
}

function backup(file) {
  if (!fs.existsSync(file)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = `${file}.spareglass-backup-${stamp}`;
  fs.copyFileSync(file, dest);
  return dest;
}

function main() {
  const uninstall = process.argv.includes('--uninstall');
  const home = os.homedir();

  const claudeFile = path.join(home, '.claude', 'settings.json');
  let current = {};
  if (fs.existsSync(claudeFile)) current = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  const next = mergeClaudeSettings(current, hookCommand(), uninstall);
  const b1 = backup(claudeFile);
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(claudeFile, JSON.stringify(next, null, 2) + '\n');
  console.log(`Claude Code: ${uninstall ? 'removed' : 'installed'} hooks in ${claudeFile}${b1 ? ` (backup ${path.basename(b1)})` : ''}`);

  const codexFile = path.join(home, '.codex', 'config.toml');
  if (fs.existsSync(path.dirname(codexFile))) {
    const text = fs.existsSync(codexFile) ? fs.readFileSync(codexFile, 'utf8') : '';
    const r = mergeCodexToml(text, codexNotifyLine(), uninstall);
    if (r.status === 'conflict') {
      console.log(`Codex: ${codexFile} already has its own "notify" program, left untouched.`);
      console.log(`  To use Spareglass instead, replace that line with:\n  ${codexNotifyLine()}`);
    } else if (r.status !== 'unchanged') {
      const b2 = backup(codexFile);
      fs.writeFileSync(codexFile, r.text.endsWith('\n') ? r.text : r.text + '\n');
      console.log(`Codex: ${r.status} notify in ${codexFile}${b2 ? ` (backup ${path.basename(b2)})` : ''}`);
    } else {
      console.log('Codex: nothing to change');
    }
  }
  if (!uninstall) console.log('Restart running Claude Code / Codex sessions to pick up the hooks.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
