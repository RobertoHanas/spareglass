// Remote actions and the macro pad. Only ids defined in config can run.
// Commands run via execFile (no shell), so nothing a screen sends is ever
// interpreted as a command.
//
// Which command an action turns into depends on the platform: see
// src/platform.js. A button this machine cannot run is reported to the screens
// as unavailable instead of failing when someone presses it.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPlatform, keysScript } from './platform.js';

const execFileP = promisify(execFile);

// The macOS plan for an action, kept as a plain function because that is what
// the configured defaults describe. Everything else asks a platform adapter.
const DARWIN = createPlatform({ platform: 'darwin' });

export { keysScript };

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function asString(v) { return String(v == null ? '' : v); }

export function resolveAction(def) {
  return DARWIN.actionPlan(def);
}

// The platform capability an action type depends on, or null when it runs
// everywhere (exec, http, and the Ikuna focus buttons).
export function actionFeature(def) {
  switch (asString(def && def.type)) {
    case 'keys': return 'keys';
    case 'shortcut': return 'shortcut';
    case 'open': return Array.isArray(def.args) && def.args[0] === '-a' ? 'openApp' : 'openPath';
    default: return null;
  }
}

// Why this machine cannot run an action, or null when it can. Two reasons:
// the type is macOS-only, or an `exec` command is not installed here.
export function actionNote(def, plat) {
  const byType = plat.missing(actionFeature(def));
  if (byType) return byType;
  if (asString(def && def.type) === 'exec' && def.cmd && !plat.hasCommand(def.cmd)) return 'not installed here';
  return null;
}

// Flatten macro pages into action definitions with stable ids.
export function normalizeMacro(macro) {
  const pages = (macro && Array.isArray(macro.pages) ? macro.pages : []).map((p, pi) => ({
    name: p.name || `Page ${pi + 1}`,
    buttons: (Array.isArray(p.buttons) ? p.buttons : []).map((b, bi) => ({ ...b, id: asString(b.id || `m${pi}-${bi}`) })),
  }));
  return pages;
}

export function createActions(defs = [], { run = execFileP, fetchImpl = fetch, custom = {}, cooldownMs = 1500, now = () => Date.now(), platform = createPlatform(), env = process.env } = {}) {
  const plat = typeof platform === 'string' ? createPlatform({ platform, run, env }) : platform;
  const map = new Map();
  for (const d of defs) if (d && d.id) map.set(asString(d.id), d);
  const last = new Map();
  return {
    has(id) { return map.has(asString(id)); },
    list() {
      return [...map.values()].filter((d) => !d.macroOnly).map((d) => {
        const out = { id: asString(d.id), label: d.label || d.id };
        if (d.icon) out.icon = d.icon;
        if (d.color) out.color = d.color;
        const note = actionNote(d, plat);
        if (note) out.unsupported = note;
        return out;
      });
    },
    async run(id) {
      const def = map.get(asString(id));
      if (!def) throw httpError(404, 'unknown action');
      const t = now();
      if (last.has(def.id) && t - last.get(def.id) < cooldownMs) throw httpError(429, 'slow down');
      last.set(def.id, t);
      if (custom[def.type]) {
        await custom[def.type](def);
      } else if (def.type === 'http') {
        const res = await fetchImpl(asString(def.url), {
          method: def.method || 'POST',
          headers: def.headers || (def.body ? { 'Content-Type': 'application/json' } : {}),
          body: def.body == null ? undefined : (typeof def.body === 'string' ? def.body : JSON.stringify(def.body)),
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw httpError(502, `HTTP ${res.status}`);
      } else {
        const [cmd, args] = plat.actionPlan(def);
        try {
          await run(cmd, args, { timeout: 15000 });
        } catch (e) {
          // A command this platform does not have (pmset on Linux, say) is a
          // platform gap, not a server fault: say so where the button is.
          // ENOENT is the usual answer; Node also reports EACCES when a PATH
          // lookup finds nothing it can execute. Both mean the same thing here.
          if (e && e.code === 'ENOENT') throw httpError(501, `${cmd} is not installed on this ${plat.name} machine`);
          if (e && e.code === 'EACCES') throw httpError(501, `${cmd} is not installed, or not executable, on this ${plat.name} machine`);
          throw e;
        }
      }
      return { ok: true, id: def.id };
    },
  };
}
