// Zero-build modular widget & plugin loader.
// Discovers built-in modules in <root>/modules/<id>/ and user modules in <root>/data/modules/<id>/.
// Each module folder can provide:
//   - manifest.json  { id, name, section, description, env, refreshSeconds, version }
//   - server.js      export async function collect(ctx) -> data object
//   - card.js        ES2017 client renderer calling Spareglass.registerCard(id, fn)
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkModuleManifest } from './evolution.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

async function readDirs(baseDir) {
  try {
    const entries = await fs.readdir(baseDir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && ID_RE.test(e.name)).map((e) => path.join(baseDir, e.name));
  } catch {
    return [];
  }
}

export class ModuleManager {
  constructor({ root, cfg = {}, env = process.env, fetchImpl = fetch, now = () => Date.now(), log = () => {} } = {}) {
    Object.assign(this, { root, cfg, env, fetchImpl, now, log });
    this.modules = new Map();
    this.state = { list: [], data: {} };
    this._clientJs = '';
  }

  async load() {
    this.modules.clear();
    const dirs = [
      ...(await readDirs(path.join(this.root, 'modules'))),
      ...(await readDirs(path.join(this.root, 'data', 'modules'))),
    ];
    const clientParts = [];
    for (const dir of dirs) {
      try {
        const raw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
        const m = JSON.parse(raw);
        if (!m || !ID_RE.test(String(m.id || ''))) continue;
        const manifestCheck = checkModuleManifest(m);
        if (!manifestCheck.ok) { this.log(`module ${m.id} manifest rejected:`, manifestCheck.errors.join('; ')); continue; }
        for (const w of manifestCheck.warnings) this.log(`module ${m.id} manifest warning:`, w);
        const mod = {
          id: m.id,
          name: String(m.name || m.id),
          section: String(m.section || 'now'),
          description: String(m.description || ''),
          env: Array.isArray(m.env) ? m.env.map(String) : [],
          refreshSeconds: Math.max(30, Number(m.refreshSeconds) || 300),
          version: String(m.version || '1.0.0'),
          sendsOutsideMac: Array.isArray(m.sendsOutsideMac) ? m.sendsOutsideMac.map(String) : null,
          manifestWarnings: manifestCheck.warnings,
          builtin: dir.startsWith(path.join(this.root, 'modules') + path.sep),
          dir,
          server: null,
          lastAt: 0,
        };
        for (const serverFile of ['server.mjs', 'server.js']) {
          const full = path.join(dir, serverFile);
          try {
            await fs.access(full);
            mod.server = await import(pathToFileURL(full).href);
            break;
          } catch (e) {
            if (e && e.code !== 'ENOENT') this.log(`module ${mod.id} server load failed:`, e.message);
          }
        }
        try {
          const js = await fs.readFile(path.join(dir, 'card.js'), 'utf8');
          clientParts.push(`/* module: ${mod.id} */\n(function(){\n${js}\n})();`);
        } catch { /* no client card */ }
        this.modules.set(mod.id, mod);
      } catch (e) {
        this.log('module manifest skipped:', dir, e.message);
      }
    }
    this._clientJs = clientParts.join('\n\n');
    this.state.list = [...this.modules.values()].map(({ id, name, section, description, env, version, builtin, sendsOutsideMac, manifestWarnings }) => ({
      id, name, section, description, env, version, builtin, sendsOutsideMac, manifestWarnings,
    }));
    return this.state.list;
  }

  clientBundle() {
    return this._clientJs || '/* no custom modules loaded */\n';
  }

  async refresh({ force = false } = {}) {
    const t = this.now();
    const tasks = [...this.modules.values()].map(async (mod) => {
      const modCfg = (this.cfg.modules && this.cfg.modules[mod.id]) || {};
      if (modCfg.enabled === false) {
        this.state.data[mod.id] = { configured: false, disabled: true };
        return;
      }
      const missing = mod.env.filter((k) => !this.env[k]);
      if (missing.length) {
        this.state.data[mod.id] = { configured: false, missing };
        return;
      }
      if (modCfg.enabled !== true && mod.env.length === 0 && Object.keys(modCfg).length === 0 && mod.id !== 'weather') {
        // Modules with no env keys that require config stay hidden until enabled/configured
        if (mod.server && mod.server.requiresConfig) {
          this.state.data[mod.id] = { configured: false };
          return;
        }
      }
      if (!force && mod.lastAt && (t - mod.lastAt) < mod.refreshSeconds * 1000) return;
      if (!mod.server || typeof mod.server.collect !== 'function') {
        this.state.data[mod.id] = { configured: true, data: modCfg, updatedAt: t };
        mod.lastAt = t;
        return;
      }
      try {
        const data = await mod.server.collect({ cfg: modCfg, env: this.env, fetchImpl: this.fetchImpl, now: t });
        if (data === null) {
          this.state.data[mod.id] = { configured: false };
        } else {
          this.state.data[mod.id] = { configured: true, data, error: null, updatedAt: t };
        }
        mod.lastAt = t;
      } catch (e) {
        const prev = this.state.data[mod.id] || {};
        this.state.data[mod.id] = { configured: true, data: prev.data || null, error: e.message, updatedAt: prev.updatedAt || null };
      }
    });
    await Promise.all(tasks);
    return this.state;
  }
}
