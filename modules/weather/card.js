Spareglass.registerCard('weather', function (st, h) {
  var d = st && st.data;
  if (!d) return '';
  return '<div class="card"><div class="label">' + h.esc(d.city) + '<span class="meta">Open-Meteo</span></div>' +
    '<div class="hero"><span class="big">' + h.esc(d.temp) + '°</span><span class="unit">' + h.esc(d.condition) + '</span></div>' +
    '<div class="row">' +
    h.stat(d.feels + '°', 'feels like') +
    (d.high != null ? h.stat(d.low + '° / ' + d.high + '°', 'low / high') : '') +
    h.stat(d.wind + ' km/h', 'wind') +
    '</div></div>';
});
