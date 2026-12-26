// Multi-host Spareglass Mesh aggregator (over LAN or Tailscale).
// Polls configured peer Spareglass instances (`config.peers: [{ name, url, token }]`)
// and summarizes their host vitals, agent counts, and today's spend.

export class MeshService {
  constructor({ peers = [], fetchImpl = fetch, now = () => Date.now(), log = () => {} } = {}) {
    this.peers = Array.isArray(peers) ? peers.filter((p) => p && p.url && p.token).slice(0, 8) : [];
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.log = log;
    this.state = { configured: this.peers.length > 0, peers: [] };
  }

  async refresh() {
    if (!this.peers.length) {
      this.state = { configured: false, peers: [] };
      return this.state;
    }
    const t = this.now();
    const results = await Promise.all(this.peers.map(async (p) => {
      const base = String(p.url).replace(/\/+$/, '');
      try {
        const res = await this.fetchImpl(`${base}/api/data`, {
          headers: { 'X-Spareglass-Token': p.token },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        return {
          name: p.name || (d.system && d.system.host) || base,
          url: base,
          online: true,
          updatedAt: t,
          platform: d.system && d.system.platform,
          load: d.system && d.system.load,
          cpus: d.system && d.system.cpus,
          memUsedPct: d.system && d.system.memUsedPct,
          agents: (d.agents && d.agents.counts) || { attention: 0, working: 0, unseen: 0 },
          costToday: d.tokens && d.tokens.today ? d.tokens.today.cost : 0,
        };
      } catch (e) {
        return { name: p.name || base, url: base, online: false, error: e.message, updatedAt: t };
      }
    }));
    this.state = { configured: true, peers: results };
    return this.state;
  }
}
