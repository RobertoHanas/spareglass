Spareglass.registerCard('linear', function (st, h) {
  var d = st && st.data;
  if (!d) return '';
  var list = d.issues || [];
  var out = '<div class="card"><div class="label">Linear<span class="meta">' + list.length + ' open</span></div>';
  if (!list.length) return out + '<div class="muted">All assigned issues clear.</div></div>';
  out += '<div class="list">';
  list.slice(0, 6).forEach(function (it) {
    out += '<a class="gh-pr" href="' + h.esc(it.url) + '" target="_blank" rel="noopener">' +
      '<span class="gh-repo">' + h.esc(it.identifier) + '</span>' +
      '<span class="gh-title">' + h.esc(it.title) + '</span>' +
      '<span class="gh-age">' + h.esc(it.state ? it.state.name : '') + '</span></a>';
  });
  return out + '</div></div>';
});
