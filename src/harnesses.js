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

// Build a macOS AppleScript that finds the Terminal / iTerm tab of a folder.
// Without `input` it focuses the first match and returns "found", or "not_found"
// so callers can open cwd. With `input` ({ key } or { text }) it types into the
// matched tab only, and only when exactly one matching tab is running something
// other than a shell ("ambiguous", or "no_agent" when only shells match): text
// typed into a shell would run as a command.
const SHELL_NAMES = ['login', 'zsh', 'bash', 'fish', 'sh', 'tcsh', 'csh', 'ksh', 'dash'];
const NOT_AGENTS = `{"", ${SHELL_NAMES.flatMap((n) => [`"${n}"`, `"-${n}"`]).join(', ')}}`;

export async function findTmuxPane(cwd, run = execFileP) {
  const dir = cwd ? String(cwd).replace(/(.)\/+$/, '$1') : '';
  if (!dir) return { status: 'not_found' };
  let stdout = '';
  try {
    const r = await run('tmux', ['list-panes', '-a', '-F', '#{pane_id}\t#{pane_current_path}\t#{pane_current_command}'], { timeout: 4000 });
    stdout = String((r && r.stdout) || '');
  } catch {
    return { status: 'unavailable' };
  }
  const matches = [];
  let shellOnly = false;
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const [paneId, pPath, pCmd] = line.split('\t');
    const cleanPath = String(pPath || '').replace(/(.)\/+$/, '$1');
    if (cleanPath !== dir) continue;
    const cmd = String(pCmd || '').replace(/^-/, '').toLowerCase();
    if (!cmd || SHELL_NAMES.includes(cmd)) { shellOnly = true; continue; }
    matches.push(paneId);
  }
  if (matches.length === 1) return { status: 'found', paneId: matches[0] };
  if (matches.length > 1) return { status: 'ambiguous' };
  return { status: shellOnly ? 'no_agent' : 'not_found' };
}

export function focusTerminalScript(app, cwd, input = null) {
  const dir = cwd ? String(cwd).replace(/(.)\/+$/, '$1') : '';
  const name = String(app || 'iTerm');
  const iterm = /iterm/i.test(name);
  const ghostty = /ghostty/i.test(name);
  const warp = /warp/i.test(name);
  if ((ghostty || warp) && !input) {
    const targetApp = ghostty ? 'Ghostty' : 'Warp';
    return `tell application "${targetApp}" to activate\nreturn "found"`;
  }
  if (!iterm && !/terminal/i.test(name)) return null;
  const target = iterm ? 'iTerm' : 'Terminal';
  if (!dir) return input ? null : `tell application "${target}" to activate\nreturn "found"`;
  const none = input
    ? '  if (count of hits) is 0 then\n    if shellOnly then return "no_agent"\n    return "not_found"\n  end if\n'
      + '  if (count of hits) > 1 then return "ambiguous"\n'
    : '  if (count of hits) is 0 then return "not_found"\n';
  if (iterm) {
    // iTerm exposes each session's path, so match the whole folder and write
    // straight to that session, whatever window is in front.
    let act = '    select t\n    select w\n    select s\n    activate\n';
    if (input) {
      const write = (what) => `    tell s to write text ${what} newline NO\n`;
      act = input.key === 'escape' ? write('(character id 27)')
        : input.key === 'ctrl-c' ? write('(character id 3)')
          : write(appleEsc(input.text)) + '    delay 0.2\n' + write('(character id 13)');
    }
    // jobName is the session's foreground job; unreadable counts as not running.
    const keep = !input ? 'set end of hits to {w, t, s}'
      : 'set jobName to ""\n          try\n            tell s to set jobName to (variable named "jobName")\n          end try\n'
        + '          if jobName is missing value then set jobName to ""\n'
        + `          if ${NOT_AGENTS} does not contain jobName then\n            set end of hits to {w, t, s}\n`
        + '          else\n            set shellOnly to true\n          end if';
    return 'tell application "iTerm"\n  set hits to {}\n  set shellOnly to false\n  repeat with w in windows\n    repeat with t in tabs of w\n'
      + '      repeat with s in sessions of t\n        set p to ""\n        try\n          tell s to set p to (variable named "path")\n        end try\n'
      + `        if p is ${appleEsc(dir)} then\n          ${keep}\n        end if\n      end repeat\n    end repeat\n  end repeat\n`
      + none
      + '  set {w, t, s} to item 1 of hits\n' + act.replace(/^ {4}/gm, '  ') + '  return "found"\nend tell';
  }
  // Terminal has no path property: the title must name the folder exactly. The
  // window name only describes its selected tab.
  const folder = appleEsc(path.basename(dir));
  let keys = '';
  if (input) {
    const press = input.key === 'escape' ? [keysScript('escape')]
      : input.key === 'ctrl-c' ? [keysScript('c', ['control'])]
        : [keysScript(input.text), 'delay 0.2', keysScript('return')];
    keys = 'delay 0.3\ntell application "System Events" to set frontApp to name of first application process whose frontmost is true\n'
      + 'if frontApp is not "Terminal" then return "not_found"\n' + press.join('\n') + '\n';
  }
  // `processes` lists everything on the tty, background jobs included, so ps
  // also has to show a non-shell process in the foreground ("+").
  const fg = `/usr/bin/awk '$1 ~ /[+]/ && $2 !~ /^-?(${SHELL_NAMES.join('|')})$/'`;
  const keep = !input ? 'set end of hits to {id of w, i}'
    : 'set hasAgent to false\n        try\n          repeat with n in (processes of t)\n'
      + `            if ${NOT_AGENTS} does not contain (contents of n) then set hasAgent to true\n          end repeat\n`
      + '          if hasAgent then\n            set ttyName to text 6 thru -1 of (tty of t)\n'
      + `            set hasAgent to (do shell script "/bin/ps -t " & quoted form of ttyName & " -o stat=,ucomm= | ${fg}") is not ""\n`
      + '          end if\n        on error\n          set hasAgent to false\n        end try\n'
      + '        if hasAgent then\n          set end of hits to {id of w, i}\n        else\n          set shellOnly to true\n        end if';
  return 'tell application "Terminal"\n  set hits to {}\n  set shellOnly to false\n  repeat with w in windows\n    set i to 0\n    repeat with t in tabs of w\n      set i to i + 1\n'
    + `      if (custom title of t is ${folder}) or ((selected of t) and ((name of w is ${folder}) or (name of w starts with (${folder} & " — ")))) then\n        ${keep}\n      end if\n`
    + '    end repeat\n  end repeat\n' + none
    + '  set {wid, i} to item 1 of hits\n  set selected of tab i of window id wid to true\n  set index of window id wid to 1\n  activate\nend tell\n'
    + keys + 'return "found"';
}

function makeInteractiveAdapter({ id, name, defaultApp, plat, run }) {
  // Keystrokes need a terminal tab we can identify; the Codex app has none.
  const canType = plat.supports('keys') && (!defaultApp || focusTerminalScript(defaultApp, '/x') !== null);

  async function type(session, settings, verb, input) {
    const app = defaultApp || settings.agentApp || 'iTerm';
    // Its agent may be gone, leaving a shell in the tab.
    if (session && (session.status === 'ended' || session.lost)) {
      throw httpError(409, `This session ${session.lost ? 'was lost in a restart' : 'has ended'}, so nothing was sent`);
    }
    const cwd = session && session.cwd;
    if (!cwd || !path.isAbsolute(cwd)) throw httpError(409, 'No folder is known for this session, so nothing was sent');
    // Try tmux first when agentApp is tmux or on non-macOS (cross-platform Linux + macOS support!)
    if (/tmux/i.test(app) || !plat.supports('keys')) {
      const tm = await findTmuxPane(cwd, run);
      if (tm.status === 'found') {
        if (input.key === 'escape') await run('tmux', ['send-keys', '-t', tm.paneId, 'Escape'], { timeout: 5000 });
        else if (input.key === 'ctrl-c') await run('tmux', ['send-keys', '-t', tm.paneId, 'C-c'], { timeout: 5000 });
        else {
          await run('tmux', ['send-keys', '-t', tm.paneId, '-l', String(input.text || '')], { timeout: 5000 });
          await run('tmux', ['send-keys', '-t', tm.paneId, 'Enter'], { timeout: 5000 });
        }
        return { ok: true, action: verb, via: 'tmux' };
      }
      if (/tmux/i.test(app)) {
        if (tm.status === 'no_agent') throw httpError(409, 'that tmux pane is not running an agent, so nothing was sent');
        if (tm.status === 'ambiguous') throw httpError(409, `More than one tmux pane matches ${cwd}, so nothing was sent`);
        throw httpError(409, `No tmux pane found for ${cwd}, so nothing was sent`);
      }
    }
    if (!plat.supports('keys')) throw httpError(501, `${name} ${verb} requires macOS System Events or tmux`);
    const script = focusTerminalScript(app, cwd, input);
    if (!script) throw httpError(409, `Spareglass cannot pick a session's tab in ${app}, so nothing was sent`);
    let out;
    try {
      const r = await run('osascript', ['-e', script], { timeout: 10000 });
      out = String((r && r.stdout) || '').trim();
    } catch (e) {
      throw httpError(409, `Could not reach ${app}: ${String((e && e.message) || e).split('\n')[0].slice(0, 120)}`);
    }
    if (out === 'no_agent') throw httpError(409, 'that tab is not running an agent, so nothing was sent');
    if (out === 'ambiguous') throw httpError(409, `More than one ${app} tab matches ${cwd}, so nothing was sent`);
    if (out !== 'found') throw httpError(409, `No ${app} tab found for ${cwd}, so nothing was sent`);
    return { ok: true, action: verb };
  }

  return {
    id,
    name,
    readOnly: false,
    capabilities: {
      read: true,
      answer: true,
      interrupt: canType,
      stop: canType,
      focus: plat.supports('openApp') || plat.supports('openPath'),
      resume: id === 'claude',
      prompt: canType,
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
      return type(session, settings, 'interrupt', { key: 'escape' });
    },
    async stop(session, settings = {}) {
      return type(session, settings, 'stop', { key: 'ctrl-c' });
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
      // One line: an embedded newline or control key would act on its own.
      const line = String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ');
      return type(session, settings, 'prompt', { text: line });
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
