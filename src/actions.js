// Remote actions and the macro pad. Only ids defined in config can run.
// Commands run via execFile (no shell), so nothing a screen sends is ever
// interpreted as a command.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function asString(v) { return String(v == null ? '' : v); }

function appleString(s) {
  return '"' + asString(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

const KEY_CODES = { return: 36, enter: 76, tab: 48, space: 49, escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126, delete: 51 };

export function keysScript(key, modifiers = []) {
  const mods = (modifiers || []).map((m) => `${String(m).toLowerCase().replace(/[^a-z]/g, '')} down`);
  const using = mods.length ? ` using {${mods.join(', ')}}` : '';
  const code = KEY_CODES[String(key).toLowerCase()];
  const press = code != null ? `key code ${code}` : `keystroke ${appleString(key)}`;
  return `tell application "System Events" to ${press}${using}`;
}

export function resolveAction(def) {
  switch (def.type) {
    case 'shortcut': return ['shortcuts', ['run', asString(def.value)]];
    case 'open': return ['open', Array.isArray(def.args) ? def.args.map(asString) : [asString(def.value)]];
    case 'url': return ['open', [asString(def.value || def.url)]];
    case 'exec': return [asString(def.cmd), Array.isArray(def.args) ? def.args.map(asString) : []];
    case 'keys': return ['osascript', ['-e', keysScript(def.key, def.modifiers)]];
    default: throw httpError(400, `unsupported action type: ${def.type}`);
  }
}

// Flatten macro pages into action definitions with stable ids.
export function normalizeMacro(macro) {
  const pages = (macro && Array.isArray(macro.pages) ? macro.pages : []).map((p, pi) => ({
    name: p.name || `Page ${pi + 1}`,
    buttons: (Array.isArray(p.buttons) ? p.buttons : []).map((b, bi) => ({ ...b, id: asString(b.id || `m${pi}-${bi}`) })),
  }));
  return pages;
}

export function createActions(defs = [], { run = execFileP, fetchImpl = fetch, custom = {}, cooldownMs = 1500, now = () => Date.now() } = {}) {
  const map = new Map();
  for (const d of defs) if (d && d.id) map.set(asString(d.id), d);
  const last = new Map();
  return {
    has(id) { return map.has(asString(id)); },
    list() {
      return [...map.values()].filter((d) => !d.macroOnly).map((d) => ({ id: asString(d.id), label: d.label || d.id }));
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
        const [cmd, args] = resolveAction(def);
        await run(cmd, args, { timeout: 15000 });
      }
      return { ok: true, id: def.id };
    },
  };
}
