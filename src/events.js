// Server-Sent Events hub: pushes agent, focus, ticker and alert updates to
// every screen instantly. Screens still poll /api/data as a fallback.
export class EventHub {
  constructor({ now = () => Date.now(), heartbeatMs = 20000 } = {}) {
    this.clients = new Map(); // response -> screen id
    this.alerts = [];
    this.seq = 0;
    this.now = now;
    this.timer = setInterval(() => this.raw(': ping\n\n'), heartbeatMs);
    if (this.timer.unref) this.timer.unref();
  }

  attach(req, res, screenId = null) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 5000\n\n');
    this.clients.set(res, screenId);
    req.on('close', () => this.clients.delete(res));
  }

  raw(chunk) {
    for (const res of this.clients.keys()) {
      try { res.write(chunk); } catch { this.clients.delete(res); }
    }
  }

  send(type, data) {
    this.raw(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  // Ends every open stream of one screen, e.g. when it is revoked.
  disconnect(screenId) {
    for (const [res, id] of this.clients) {
      if (id !== screenId) continue;
      this.clients.delete(res);
      try { res.end(); } catch { /* gone */ }
    }
  }

  alert(a) {
    const alert = { id: ++this.seq, at: this.now(), level: 'info', quiet: false, ...a };
    this.alerts.unshift(alert);
    if (this.alerts.length > 50) this.alerts.length = 50;
    this.send('alert', alert);
    return alert;
  }

  close() {
    clearInterval(this.timer);
    for (const res of this.clients.keys()) { try { res.end(); } catch { /* gone */ } }
    this.clients.clear();
  }
}
