// Harness adapter contract: one small interface per AI coding tool so
// Spareglass can read state, focus terminals, interrupt (Esc), and stop
// sessions without hardcoding tool quirks into the server.
// Read-only adapters (Antigravity, Cursor, Grok) are first-class and clearly
// labelled as readOnly.
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPlatform, keysScript } from './platform.js';

const execFileP = promisify(execFile);

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function appleEsc(s) {
  return '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

// Build a macOS AppleScript that focuses a Terminal / iTerm tab matching a folder.
// Returns "found" if an existing tab matched, or "not_found" so callers can open cwd.
export function focusTerminalScript(app, cwd) {
  const folder = cwd ? path.basename(String(cwd)) : '';
  const name = String(app || 'iTerm');
  if (/iterm/i.test(name)) {
    return folder
      ? `tell application "iTerm"\n  activate\n  repeat with w in windows\n    repeat with t in tabs of w\n      set s to current session of t\n      set p to ""\n      try\n        set p to (variable named "path" of s)\n      end try\n      if (name of s contains ${appleEsc(folder)}) or (p contains ${appleEsc(folder)}) then\n        select t\n        select w\n        return "found"\n      end if\n    end repeat\n  end repeat\n  return "not_found"\nend tell`
      : 'tell application "iTerm" to activate\nreturn "found"';
  }
  if (/terminal/i.test(name)) {
    return folder
      ? `tell application "Terminal"\n  activate\n  repeat with w in windows\n    repeat with t in tabs of w\n      if (custom title of t contains ${appleEsc(folder)}) or (name of w contains ${appleEsc(folder)}) then\n        set selected of t to true\n        set index of w to 1\n        return "found"\n      end if\n    end repeat\n  end repeat\n  return "not_found"\nend tell`
      : 'tell application "Terminal" to activate\nreturn "found"';
  }
  return null;
}

function makeInteractiveAdapter({ id, name, defaultApp, plat, run }) {
  return {
    id,
    name,
    readOnly: false,
    capabilities: {
      read: true,
      answer: true,
      interrupt: plat.supports('keys'),
      stop: plat.supports('keys'),
      focus: plat.supports('openApp') || plat.supports('openPath'),
      resume: id === 'claude',
      prompt: plat.supports('keys'),
    },
    async focus(session, target, settings = {}) {
      if (target === 'editor') {
        if (!session.cwd || !path.isAbsolute(session.cwd)) throw httpError(400, 'no folder for this session');
        const [cmd, args] = plat.openFolder(settings.editorApp, session.cwd);
        await run(cmd, args, { timeout: 10000 });
        return { ok: true, target: 'editor' };
      }
      const app = defaultApp || settings.agentApp || 'iTerm';
      if (plat.family === 'darwin') {
        const script = focusTerminalScript(app, session.cwd);
        if (script) {
          try {
            const out = await run('osascript', ['-e', script], { timeout: 10000 });
            if (String((out && out.stdout) || '').trim() === 'found') {
              return { ok: true, target: 'terminal', app };
            }
          } catch { /* fall back to open */ }
        }
      }
      const [cmd, args] = session.cwd && path.isAbsolute(session.cwd)
        ? plat.openFolder(app, session.cwd)
        : plat.openApp(app);
      await run(cmd, args, { timeout: 10000 });
      return { ok: true, target: 'app', app };
    },
    async interrupt(session, settings = {}) {
      if (!plat.supports('keys')) throw httpError(501, `${name} interrupt requires macOS System Events`);
      const app = defaultApp || settings.agentApp || 'iTerm';
      const script = focusTerminalScript(app, session.cwd);
      if (script) await run('osascript', ['-e', script], { timeout: 10000 }).catch(() => {});
      await run('osascript', ['-e', keysScript('escape')], { timeout: 10000 });
      return { ok: true, action: 'interrupt' };
    },
    async stop(session, settings = {}) {
      if (!plat.supports('keys')) throw httpError(501, `${name} stop requires macOS System Events`);
      const app = defaultApp || settings.agentApp || 'iTerm';
      const script = focusTerminalScript(app, session.cwd);
      if (script) await run('osascript', ['-e', script], { timeout: 10000 }).catch(() => {});
      await run('osascript', ['-e', keysScript('c', ['control'])], { timeout: 10000 });
      return { ok: true, action: 'stop' };
    },
    async resume(session) {
      if (id !== 'claude') throw httpError(501, `${name} resume is not supported`);
      const rawId = String(session.id || '').replace(/^claude:/, '');
      if (!rawId) throw httpError(400, 'missing session id');
      const opts = { timeout: 15000 };
      if (session.cwd) opts.cwd = session.cwd;
      await run('claude', ['--resume', rawId], opts);
      return { ok: true, action: 'resume', id: rawId };
    },
    async sendPrompt(session, text, settings = {}) {
      if (!plat.supports('keys')) throw httpError(501, `${name} prompt requires macOS System Events`);
      const app = defaultApp || settings.agentApp || 'iTerm';
      const script = focusTerminalScript(app, session.cwd);
      if (script) await run('osascript', ['-e', script], { timeout: 10000 }).catch(() => {});
      await run('osascript', ['-e', keysScript(text)], { timeout: 10000 });
      await run('osascript', ['-e', keysScript('return')], { timeout: 10000 });
      return { ok: true, action: 'prompt' };
    },
  };
}

function makeReadOnlyAdapter({ id, name, plat, run }) {
  return {
    id,
    name,
    readOnly: true,
    capabilities: { read: true, answer: false, interrupt: false, stop: false, focus: plat.supports('openPath'), resume: false, prompt: false },
    async focus(session, target, settings = {}) {
      if (target === 'editor' && session.cwd && path.isAbsolute(session.cwd)) {
        const [cmd, args] = plat.openFolder(settings.editorApp, session.cwd);
        await run(cmd, args, { timeout: 10000 });
        return { ok: true, target: 'editor' };
      }
      throw httpError(501, `${name} is a read-only adapter`);
    },
    async interrupt() { throw httpError(501, `${name} is a read-only adapter (interrupt unsupported)`); },
    async stop() { throw httpError(501, `${name} is a read-only adapter (stop unsupported)`); },
    async resume() { throw httpError(501, `${name} is a read-only adapter (resume unsupported)`); },
    async sendPrompt() { throw httpError(501, `${name} is a read-only adapter (prompt unsupported)`); },
  };
}

export class HarnessRegistry {
  constructor({ plat = createPlatform(), run = execFileP, adapters = null } = {}) {
    this.plat = plat;
    this.run = run;
    this.map = new Map();
    const list = adapters || [
      makeInteractiveAdapter({ id: 'claude', name: 'Claude Code', defaultApp: null, plat, run }),
      makeInteractiveAdapter({ id: 'codex', name: 'Codex', defaultApp: 'Codex', plat, run }),
      makeReadOnlyAdapter({ id: 'antigravity', name: 'Antigravity', plat, run }),
      makeReadOnlyAdapter({ id: 'cursor', name: 'Cursor', plat, run }),
      makeReadOnlyAdapter({ id: 'grok', name: 'Grok', plat, run }),
    ];
    for (const a of list) this.register(a);
  }

  register(adapter) {
    if (!adapter || !adapter.id) throw new Error('adapter requires an id');
    this.map.set(String(adapter.id), adapter);
  }

  get(source) {
    return this.map.get(String(source || '')) || null;
  }

  list() {
    return [...this.map.values()].map((a) => ({
      id: a.id,
      name: a.name,
      readOnly: !!a.readOnly,
      capabilities: { ...a.capabilities },
    }));
  }

  async focus(session, target, settings) {
    const a = this.get(session && session.source);
    if (!a) throw httpError(501, `No harness adapter for ${session && session.source}`);
    return a.focus(session, target, settings);
  }

  async interrupt(session, settings) {
    const a = this.get(session && session.source);
    if (!a) throw httpError(501, `No harness adapter for ${session && session.source}`);
    return a.interrupt(session, settings);
  }

  async stop(session, settings) {
    const a = this.get(session && session.source);
    if (!a) throw httpError(501, `No harness adapter for ${session && session.source}`);
    return a.stop(session, settings);
  }

  async resume(session, settings) {
    const a = this.get(session && session.source);
    if (!a) throw httpError(501, `No harness adapter for ${session && session.source}`);
    return a.resume(session, settings);
  }

  async sendPrompt(session, text, settings) {
    const a = this.get(session && session.source);
    if (!a) throw httpError(501, `No harness adapter for ${session && session.source}`);
    return a.sendPrompt(session, text, settings);
  }
}
