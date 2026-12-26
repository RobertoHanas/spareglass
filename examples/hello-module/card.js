Spareglass.registerCard('hello-module', function (st, helpers) {
  var d = st && st.data;
  if (!d) return '';
  return '<div class="card"><div class="label">Hello Module</div>' +
    '<div class="hero"><span class="big">' + helpers.esc(d.greeting) + '</span></div></div>';
});
