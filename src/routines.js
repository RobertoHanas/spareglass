// Cross-signal "Founder Pulse" local routine engine.
// Connects signals that only Spareglass sees together:
//   - Auto-Caffeine while AI agents are actively working
//   - One-tap Call Mode (pause music, end focus shield, surface mic status)
import { spawn } from 'node:child_process';

export class RoutineEngine {
  constructor({ platform = process.platform, settings = () => ({}), run, spawnImpl = spawn, ikuna = null, events = null, log = () => {} } = {}) {
    Object.assign(this, { platform, settings, run, spawnImpl, ikuna, events, log });
    this._caffeineChild = null;
  }

  async syncAgentCaffeine(counts) {
    if (this.platform !== 'darwin') return false;
    const enabled = !!(this.settings() && this.settings().autoCaffeineAgents);
    const working = !!(counts && counts.working > 0);
    if (enabled && working) {
      if (!this._caffeineChild) {
        try {
          const child = this.spawnImpl('caffeinate', ['-d', '-i'], { detached: true, stdio: 'ignore' });
          child.unref();
          this._caffeineChild = child;
          this.log('routine: auto-caffeine engaged (agents working)');
        } catch { /* ignore */ }
      }
      return true;
    }
    if (this._caffeineChild) {
      try { process.kill(this._caffeineChild.pid, 'SIGTERM'); } catch { /* already exited */ }
      this._caffeineChild = null;
      this.log('routine: auto-caffeine released (agents idle)');
    }
    return false;
  }

  async runCallMode() {
    const steps = [];
    if (this.platform === 'darwin' && this.run) {
      try {
        await this.run('osascript', ['-e',
          'if application "Spotify" is running then tell application "Spotify" to pause\n' +
          'if application "Music" is running then tell application "Music" to pause'], { timeout: 4000 });
        steps.push('media paused');
      } catch { /* ignore */ }
    }
    if (this.ikuna) {
      try { await this.ikuna.cancel(); steps.push('focus shield ended'); } catch { /* ignore */ }
    }
    if (this.events) {
      this.events.alert({ level: 'info', kind: 'routine', title: 'Call Mode active', body: steps.join(' · ') || 'Ready for your call' });
    }
    return { ok: true, steps };
  }

  stop() {
    if (this._caffeineChild) {
      try { process.kill(this._caffeineChild.pid, 'SIGTERM'); } catch { /* ignore */ }
      this._caffeineChild = null;
    }
  }
}
