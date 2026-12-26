Spareglass.registerCard('calendar', function (st, h) {
  var d = st && st.data;
  if (!d) return '';
  var evs = d.events || [];
  var out = '<div class="card"><div class="label">Calendar<span class="meta">' + evs.length + ' upcoming</span></div>';
  if (!evs.length) return out + '<div class="muted">No upcoming meetings today.</div></div>';
  var nx = evs[0];
  var mins = Math.round((nx.start - Date.now()) / 60000);
  var badge = mins <= 0 ? 'Now' : (mins < 60 ? 'in ' + mins + 'm' : 'in ' + Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm');
  out += '<div class="hero"><span class="big">' + h.esc(badge) + '</span><span class="unit">' + h.esc(nx.summary) + '</span></div>';
  out += '<div class="actions" style="margin-bottom:8px">';
  if (nx.joinUrl) out += '<a class="btn approve" href="' + h.esc(nx.joinUrl) + '" target="_blank" rel="noopener">Join ↗</a>';
  out += '<button class="btn" data-action="mic-mute">Toggle Mic</button><button class="btn" data-action="call-mode">Call Mode</button></div>';
  out += '<div class="list">';
  evs.slice(0, 4).forEach(function (ev) {
    out += '<div class="item"><span class="name">' + h.esc(ev.summary) + '</span><span class="val">' + h.hm(ev.start) + '</span></div>';
  });
  return out + '</div></div>';
});
