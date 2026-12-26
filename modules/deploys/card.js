Spareglass.registerCard('deploys', function (st, h) {
  var d = st && st.data;
  if (!d) return '';
  var list = d.deployments || [];
  var out = '<div class="card"><div class="label">Deployments<span class="meta">Vercel</span></div><div class="list">';
  list.slice(0, 5).forEach(function (dep) {
    var bad = dep.state === 'ERROR' || dep.state === 'CANCELED';
    out += '<div class="item"><span class="name">' + h.esc(dep.name) + '</span>' +
      '<span class="val ' + (bad ? 'badtxt' : '') + '">' + h.esc(dep.state) + ' · ' + h.ago(dep.created) + '</span></div>';
  });
  return out + '</div></div>';
});
