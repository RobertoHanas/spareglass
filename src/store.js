// Small JSON persistence for settings and ticker history in data/.
import fs from 'node:fs';
import path from 'node:path';

export class JsonStore {
  constructor(file, defaults = {}) {
    this.file = file;
    this.defaults = defaults;
    this.data = { ...defaults };
    try {
      if (fs.existsSync(file)) this.data = { ...defaults, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch { /* corrupt file: start from defaults */ }
  }

  get() { return this.data; }

  set(next) {
    this.data = next;
    this.save();
    return this.data;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

export const DEFAULT_SETTINGS = {
  away: false,            // Away mode: permission requests wait for a decision from a screen
  approveWaitSec: 90,     // how long a request waits before falling back to the terminal prompt
  holdDuringFocus: true,  // during deep focus, "finished" alerts arrive silently
  keepFinishedMin: 30,    // finished sessions stay listed this long
  agentApp: 'iTerm',      // "Open" on a session brings this app forward
  editorApp: 'Antigravity', // "Editor" opens the session's folder in this app
  posthogProjects: null,  // null = use config.json, else list of project ids to show
  posthogDashboards: null, // null = use config.json, else [{project, id}] (max 4)
  pinnedApps: null,       // null = use Macro pad Apps page, else list of macOS app names (max 24)
  autoCaffeineAgents: false, // automatically keep Mac awake while AI agents are working
};

const RULES = {
  away: 'boolean',
  holdDuringFocus: 'boolean',
  autoCaffeineAgents: 'boolean',
  approveWaitSec: [10, 115],
  keepFinishedMin: [5, 240],
  agentApp: 'string',
  editorApp: 'string',
};

export function validateSettings(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  for (const [k, rule] of Object.entries(RULES)) {
    if (!(k in patch)) continue;
    const v = patch[k];
    if (rule === 'boolean' && typeof v === 'boolean') out[k] = v;
    else if (rule === 'string' && typeof v === 'string' && v.trim() && v.length <= 60) out[k] = v.trim();
    else if (Array.isArray(rule) && Number.isFinite(Number(v))) out[k] = Math.min(rule[1], Math.max(rule[0], Math.round(Number(v))));
  }
  if ('posthogProjects' in patch) {
    const v = patch.posthogProjects;
    if (v === null) out.posthogProjects = null;
    else if (Array.isArray(v)) out.posthogProjects = v.filter((x) => /^\d+$/.test(String(x))).slice(0, 20).map(String);
  }
  if ('posthogDashboards' in patch) {
    const v = patch.posthogDashboards;
    if (v === null) out.posthogDashboards = null;
    else if (Array.isArray(v)) {
      out.posthogDashboards = v.filter((d) => d && /^\d+$/.test(String(d.project)) && /^\d+$/.test(String(d.id)))
        .slice(0, 4).map((d) => ({ project: String(d.project), id: String(d.id) }));
    }
  }
  if ('pinnedApps' in patch) {
    const v = patch.pinnedApps;
    if (v === null) out.pinnedApps = null;
    else if (Array.isArray(v)) {
      const seen = new Set();
      out.pinnedApps = v
        .map((x) => String(x || '').trim())
        .filter((x) => x && x.length <= 80 && !/[\\/\0]/.test(x) && !seen.has(x) && seen.add(x))
        .slice(0, 24);
    }
  }
  return out;
}
