Spareglass.registerCard('homeassistant', function (st, h) {
  var d = st && st.data;
  if (!d || !d.items || !d.items.length) return '';
  var out = '<div class="card"><div class="label">Home Assistant</div><div class="list">';
  d.items.forEach(function (it) {
    out += '<div class="item"><span class="name">' + h.esc(it.name) + '</span><span class="val">' + h.esc(it.state) + '</span></div>';
  });
  return out + '</div></div>';
});
