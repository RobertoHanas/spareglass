/* Spareglass client. ES2017, no optional chaining or object spread, flexbox only,
   so it runs on 2018-era Android browsers and Samsung Tizen TVs. */
(function () {
  'use strict';

  var POLL_MS = 30000;
  var ROTATE_MS = 15000;
  var PAUSE_AFTER_TOUCH = 60000;
  var SHIFT_MS = 120000;
  var NIGHT_FROM = 23, NIGHT_TO = 7;
  var TV_ROTATE_MS = 30000;
  var SECTIONS = [
    { id: 'now', name: 'Now', keys: ['agents', 'sites', 'business'] },
    { id: 'agents', name: 'Agents', keys: ['needs', 'limits', 'costs', 'tokens'] },
    { id: 'ikuna', name: 'Ikuna', keys: ['focus'] },
    { id: 'growth', name: 'Growth', keys: ['analytics', 'dashboards', 'search'] },
    { id: 'ship', name: 'Ship', keys: ['apps', 'release', 'github'] },
    { id: 'control', name: 'Control', keys: ['macro', 'mac', 'mesh'] },
  ];
  var SECTION_OF = {};
  var KEY_ORDER = {};
  SECTIONS.forEach(function (sec, i) {
    sec.keys.forEach(function (k, ki) { SECTION_OF[k] = i; KEY_ORDER[k] = ki; });
  });

  var qs = parseQuery(location.search);
  var store = safeStorage();
  // Screens set up before the rename to Spareglass keep their token and settings.
  ['token', 'server', 'mode', 'pages', 'prefs', 'last'].forEach(function (k) {
    var legacy = store.get('gl' + 'ance.' + k);
    if (legacy != null && store.get('spareglass.' + k) == null) store.set('spareglass.' + k, legacy);
  });
  var token = qs.t || readCookie('sg_t') || store.get('spareglass.token');
  // A page served by Spareglass talks to the server it came from: that address
  // demonstrably works on this device. A saved server address is only used
  // where the page is not served by Spareglass (the Tizen TV app) or with ?server=.
  var servedBySpareglass = /^https?:$/.test(location.protocol);
  var base = (qs.server || (servedBySpareglass ? '' : store.get('spareglass.server')) || '').replace(/\/+$/, '');
  if (servedBySpareglass && !qs.server) store.del('spareglass.server');
  if (token) store.set('spareglass.token', token);
  if (qs.t && window.history && history.replaceState) {
    try {
      var cleanParts = [];
      location.search.replace(/^\?/, '').split('&').forEach(function (kv) {
        if (!kv) return;
        var eq = kv.indexOf('=');
        var k = decodeURIComponent(eq < 0 ? kv : kv.slice(0, eq));
        if (k !== 't') cleanParts.push(kv);
      });
      var cleanUrl = location.pathname + (cleanParts.length ? '?' + cleanParts.join('&') : '') + (location.hash || '');
      history.replaceState(null, '', cleanUrl);
    } catch (e) { /* ignore */ }
  }
  var pendingPairCode = qs.pair || '';
  if (qs.server) store.set('spareglass.server', qs.server);
  if (qs.mode) store.set('spareglass.mode', qs.mode);
  if (qs.pages) store.set('spareglass.pages', qs.pages === 'all' ? '' : qs.pages);
  var isSmartTv = /Tizen|SMART-TV|Web0S|BRAVIA|AppleTV|CrKey|HbbTV/i.test(navigator.userAgent || '');
  var isTablet = /iPad/i.test(navigator.userAgent || '') || (Math.min(window.innerWidth, window.innerHeight) >= 700 && ('ontouchstart' in window || navigator.maxTouchPoints > 1));
  var mode = qs.mode || store.get('spareglass.mode') || (isSmartTv || isTablet ? 'tv' : '');

  var prefs = loadPrefs();
  var $ = function (id) { return document.getElementById(id); };
  var state = {
    data: null, lastOk: 0, page: 0, pageIds: [], pausedUntil: 0, failing: false,
    macroPage: 0, peekUntil: 0, sheet: false, detailTile: null, detailGithub: null, appPicker: false, setupWizard: false, editorSheet: false, editorData: null, setupData: null, setupTests: {}, hookStatus: null, agentTimeline: null, agentFilter: 'all', updateInfo: null, installedApps: null, appFilter: '', expandedPage: null, audio: null, toastTimer: null, live: false,
    dashProject: null, dashLists: {}, dashLoading: {},
    screens: null, pairCode: null, stopConfirm: null, selectedTile: null, lastAutoRule: '', editorPreview: null, optTab: 'quick',
  };
  function authScope() { return (state.data && state.data.auth && state.data.auth.scope) || 'admin'; }
  function canAct() { return authScope() !== 'view' && !(mode === 'tv' && authScope() === 'view'); }
  function canApprove() { return canAct() && !!prefs.approveHere; }
  function isAdmin() { return authScope() === 'admin'; }

  // ---------- utilities ----------
  function parseQuery(s) {
    var out = {};
    s.replace(/^\?/, '').split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      var k = decodeURIComponent(i < 0 ? kv : kv.slice(0, i));
      out[k] = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
    });
    return out;
  }
  function readCookie(name) {
    var parts = String(document.cookie || '').split(';');
    for (var i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=');
      if (kv[0].replace(/^\s+|\s+$/g, '') === name && kv.length > 1) {
        try { return decodeURIComponent(kv.slice(1).join('=')); } catch (e) { return null; }
      }
    }
    return null;
  }
  function safeStorage() {
    return {
      get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
      set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
      del: function (k) { try { window.localStorage.removeItem(k); } catch (e) { /* private mode */ } },
    };
  }
  function loadPrefs() {
    var d = { keepAwake: true, nightDim: true, brightness: 100, approveHere: mode !== 'tv', ambient: false, autoPage: true, sound: true, soundDone: false, soundTicker: true, flash: true, jump: true, takeover: true, marquee: true, notify: false, notifyDone: false };
    try {
      var p = JSON.parse(store.get('spareglass.prefs') || '{}');
      for (var k in p) if (k in d) d[k] = (k === 'brightness') ? (Number(p[k]) || 100) : !!p[k];
    } catch (e) { /* defaults */ }
    return d;
  }
  function applyLuminosity() {
    var h = new Date().getHours();
    var isNight = prefs.nightDim && (h >= NIGHT_FROM || h < NIGHT_TO);
    document.body.classList.toggle('night', isNight);
    var sh = $('shift');
    if (sh) sh.style.opacity = String((isNight ? Math.min(prefs.brightness, 40) : prefs.brightness) / 100);
  }
  function savePrefs() { store.set('spareglass.prefs', JSON.stringify(prefs)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function hm(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmt(n) {
    n = Number(n) || 0;
    var a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e4) return (n / 1e3).toFixed(0) + 'k';
    if (a >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return String(Math.round(n * 100) / 100);
  }
  function money(n, cur) {
    n = Number(n) || 0;
    var sym = { EUR: '€', USD: '$', GBP: '£' }[cur || 'USD'] || (cur + ' ');
    var v = n >= 100000 ? fmt(n) : (n >= 100 ? group(Math.round(n)) : n.toFixed(2));
    return sym + v;
  }
  function group(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function dur(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h ? h + 'h ' + pad(m) + 'm' : m + 'm';
  }
  function ago(ts) {
    var s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    return Math.floor(s / 3600) + 'h ago';
  }
  function mmss(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return Math.floor(s / 60) + ':' + pad(s % 60);
  }
  function delta(now, prev) {
    if (prev == null) return '';
    if (!prev) return now ? '<span class="delta up">new</span>' : '';
    var p = Math.round(((now - prev) / prev) * 100);
    return '<span class="delta ' + (p >= 0 ? 'up' : 'down') + '">' + (p >= 0 ? '▲' : '▼') + ' ' + Math.abs(p) + '%</span>';
  }
  function shortModel(m) { return String(m || '').replace(/^claude-/, '').replace(/-\d{8}$/, ''); }
  function shortDate(k) { var p = String(k).split('-'); return p.length === 3 ? Number(p[2]) + '.' + Number(p[1]) + '.' : k; }
  function stat(v, k) { return '<div class="stat"><b>' + esc(v) + '</b><i>' + esc(k) + '</i></div>'; }

  function spark(values, color, caption, cls) {
    var w = 300, h = 60, n = values.length;
    if (!n) return '';
    var max = Math.max.apply(null, values.concat([1]));
    var min = cls ? Math.min.apply(null, values) : 0; // tickers scale to their own range
    var pts = values.map(function (v, i) {
      var x = n === 1 ? w : (i / (n - 1)) * w;
      var y = h - 4 - ((v - min) / (max - min || 1)) * (h - 10);
      return x.toFixed(1) + ',' + y.toFixed(1);
    });
    var last = pts[pts.length - 1].split(',');
    var svg = '<svg class="' + (cls || 'spark') + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<polygon points="0,' + h + ' ' + pts.join(' ') + ' ' + w + ',' + h + '" fill="' + color + '" opacity="0.12"/>' +
      '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>' +
      '<circle cx="' + last[0] + '" cy="' + last[1] + '" r="3" fill="' + color + '"/></svg>';
    if (caption) svg += '<div class="spark-caption"><span>' + esc(caption[0]) + '</span><span>' + esc(caption[1]) + '</span></div>';
    return svg;
  }

  // ---------- page: tokens ----------
  function renderTokens(t, errors) {
    if (!t) {
      return '<div class="card"><div class="label">Agent tokens</div><div class="muted">' +
        esc(errors && errors.tokens ? errors.tokens : 'Waiting for data…') + '</div></div>';
    }
    var today = t.today, src = t.bySource || {};
    var SRC = [['claude', 'Claude', 'var(--claude)'], ['codex', 'Codex', 'var(--codex)'], ['antigravity', 'Antigravity', 'var(--good)']];
    var present = SRC.filter(function (x) { return src[x[0]] && src[x[0]].total; });
    var sum = present.reduce(function (a, x) { return a + src[x[0]].total; }, 0) || 1;
    var days = t.byDay || [];
    var h = '<div class="card"><div class="label">Agent tokens · today' +
      (t.lastActivity ? '<span class="meta">active ' + hm(t.lastActivity) + '</span>' : '') + '</div>';
    h += '<div class="hero"><span class="big">' + fmt(today.total) + '</span><span class="unit">' + money(today.cost, 'USD') + ' est.' +
      (today.unpriced ? ' · ' + fmt(today.unpriced) + ' unpriced' : '') + '</span></div>';
    h += '<div class="row">' + stat(fmt(today.input), 'in') + stat(fmt(today.output), 'out') +
      stat(fmt(today.cacheRead), 'cache rd') + stat(fmt(today.cacheWrite), 'cache wr') +
      stat(fmt(t.week.total), '7 days') + stat(money(t.week.cost, 'USD'), '7d cost') + '</div>';
    if (present.length) {
      h += '<div class="split">' + present.map(function (x) {
        return '<div style="width:' + (src[x[0]].total / sum * 100) + '%;background:' + x[2] + '"></div>';
      }).join('') + '</div><div class="legend">' + present.map(function (x) {
        return '<span style="color:' + x[2] + '">' + x[1] + ' ' + fmt(src[x[0]].total) + ' · ' + money(src[x[0]].cost, 'USD') + '</span>';
      }).join('') + '</div>';
    }
    var act = t.activity || {};
    var actNames = { cursor: 'Cursor', grok: 'Grok' };
    var actText = Object.keys(act).filter(function (k) { return act[k].sessions; }).map(function (k) {
      return (actNames[k] || k) + ' ' + act[k].sessions + (act[k].sessions === 1 ? ' session' : ' sessions') + ' · ' + fmt(act[k].turns) + ' turns';
    });
    if (actText.length) h += '<div class="actline">' + esc(actText.join('   ')) + '<span> today, no token data locally</span></div>';
    h += spark(days.map(function (d) { return d.total; }), '#e7926a', days.length ? [shortDate(days[0].date), 'today'] : null);
    var models = (t.byModel || []).slice(0, 3);
    if (models.length) {
      var top = models[0].total || 1;
      h += '<div class="list">';
      models.forEach(function (m) {
        h += '<div class="item"><span class="name">' + esc(shortModel(m.model)) + '</span><span class="val">' +
          fmt(m.total) + ' · ' + (m.priced === false ? 'no price' : money(m.cost, 'USD')) + '</span></div><div class="bar" style="width:' + (m.total / top * 100) + '%"></div>';
      });
      h += '</div>';
    }
    return h + '</div>';
  }

  // ---------- page: analytics ----------
  function renderProject(p) {
    var h = '<div class="card"><div class="label">' + esc(p.name);
    if (p.error) return h + '</div><div class="error">' + esc(p.error) + '</div></div>';
    h += '<span class="live">' + p.live + ' live</span></div>';
    h += '<div class="hero"><span class="big">' + fmt(p.today.visitors) + '</span><span class="unit">visitors</span>' +
      delta(p.today.visitors, p.yesterday.visitors) + '</div>';
    h += '<div class="row">' + stat(fmt(p.today.pageviews), 'pageviews') + stat(fmt(p.yesterday.visitors), 'yesterday') + '</div>';
    if (p.events && p.events.length) {
      h += '<div class="chips">';
      p.events.forEach(function (e) {
        h += '<span class="chip">' + esc(e.name) + ' <b>' + fmt(e.today) + '</b><em>/ ' + fmt(e.yesterday) + '</em></span>';
      });
      h += '</div>';
    }
    var s = p.series || [];
    h += spark(s.map(function (d) { return d.visitors; }), '#7cc4ff', s.length ? [shortDate(s[0].date), 'today'] : null);
    var pages = (p.topPages || []).slice(0, mode === 'tv' ? 5 : 3);
    if (pages.length) {
      var top = pages[0].views || 1;
      h += '<div class="list">';
      pages.forEach(function (pg) {
        h += '<div class="item"><span class="name">' + esc(pg.path) + '</span><span class="val">' + fmt(pg.views) +
          '</span></div><div class="bar" style="width:' + (pg.views / top * 100) + '%;background:var(--good)"></div>';
      });
      h += '</div>';
    }
    return h + '</div>';
  }

  function renderSitesSummary(ph) {
    var projects = (ph && ph.projects) || [];
    var totalLive = 0, totalVis = 0, prevVis = 0;
    projects.forEach(function (p) {
      totalLive += Number(p.live) || 0;
      totalVis += (p.today && p.today.visitors) || 0;
      prevVis += (p.yesterday && p.yesterday.visitors) || 0;
    });
    var h = '<div class="card"><div class="label">Websites' +
      '<span class="live">' + (totalLive ? '● ' + totalLive + ' live' : '● 0 live') + '</span></div>' +
      '<div class="hero"><span class="big">' + fmt(totalVis) + '</span><span class="unit">visitors ' + delta(totalVis, prevVis) + '</span></div>';
    h += '<div class="list">';
    projects.slice(0, 4).forEach(function (p) {
      var v = (p.today && p.today.visitors) || 0;
      var y = (p.yesterday && p.yesterday.visitors) || 0;
      var pv = (p.today && p.today.pageviews) || 0;
      h += '<div class="site-row"><div class="site-top"><span class="name">' + esc(p.name) + '</span>' +
        '<span class="val">' + fmt(v) + ' ' + delta(v, y) + '</span></div>' +
        '<div class="site-sub">' + (p.live ? '<span class="live">● ' + p.live + ' live</span> · ' : '') +
        fmt(pv) + ' views · ' + fmt(y) + ' yday</div></div>';
    });
    h += '</div>';
    if (projects[0] && projects[0].series && projects[0].series.length) {
      h += spark(projects[0].series.map(function (x) { return x.visitors; }), '#7cc4ff');
    }
    return h + '</div>';
  }

  function renderPosthogEmpty(errors) {
    var msg = errors && errors.posthog ? errors.posthog :
      'Add POSTHOG_PERSONAL_API_KEY and a project id to .env where Spareglass runs to show analytics here.';
    return '<div class="card"><div class="label">Analytics</div><div class="muted">' + esc(msg) + '</div></div>';
  }

  // ---------- page: PostHog dashboards ----------
  var TILE_COLORS = ['#7cc4ff', '#5fd39a', '#e7926a', '#b79cff'];
  function renderDashTile(t, d) {
    var key = (d ? String(d.projectId || '') + '|' + String(d.id || '') + '|' : '||') + String(t.id || '');
    var h = '<div class="dtile clickable" role="button" tabindex="0" data-dash-tile="' + esc(key) + '"><div class="dname">' + esc(t.name) + '</div>';
    if (t.kind === 'number') {
      h += '<div class="dval">' + esc(fmt(t.value)) + (t.unit ? '<span class="dunit">' + esc(t.unit) + '</span>' : '') + '</div>';
    } else if (t.kind === 'trend') {
      var s0 = t.series[0];
      h += '<div class="dval">' + esc(fmt(s0.total)) + '<span class="dunit">' + (t.series.length > 1 ? esc(s0.label) : 'total') +
        (s0.lastValue != null ? ' · latest ' + esc(fmt(s0.lastValue)) : '') + '</span></div>';
      h += spark(s0.data, TILE_COLORS[0], null, 'dspark');
      if (t.series.length > 1) {
        h += '<div class="dlegend">';
        t.series.slice(1).forEach(function (s, i) {
          h += '<span style="color:' + TILE_COLORS[(i + 1) % 4] + '">' + esc(s.label) + ' ' + esc(fmt(s.total)) + '</span>';
        });
        h += '</div>';
      }
    } else if (t.kind === 'funnel') {
      var top = (t.steps[0] && t.steps[0].count) || 1;
      h += '<div class="dval">' + Math.round(t.conversion * 1000) / 10 + '%<span class="dunit">conversion</span></div><div class="dfunnel">';
      t.steps.forEach(function (st) {
        h += '<div class="fstep"><div class="fbar" style="width:' + Math.max(2, st.count / top * 100).toFixed(1) + '%"></div>' +
          '<span class="fname">' + esc(st.name) + '</span><span class="fcount">' + esc(fmt(st.count)) + '</span></div>';
      });
      h += '</div>';
    } else if (t.kind === 'bars') {
      var max = (t.items[0] && t.items[0].value) || 1;
      h += '<div class="list">';
      t.items.slice(0, 4).forEach(function (it) {
        h += '<div class="item"><span class="name">' + esc(it.label || '(none)') + '</span><span class="val">' + esc(fmt(it.value)) + '</span></div>' +
          '<div class="bar" style="width:' + (it.value / max * 100).toFixed(1) + '%"></div>';
      });
      h += '</div>';
    } else if (t.kind === 'table') {
      h += '<table class="dtable">';
      if (t.columns.length) h += '<tr>' + t.columns.slice(0, 3).map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>';
      t.rows.slice(0, 4).forEach(function (r) { h += '<tr>' + r.slice(0, 3).map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; });
      h += '</table>';
    } else if (t.kind === 'error') {
      h += '<div class="error">' + esc(t.error) + '</div>';
    } else if (t.kind === 'empty') {
      h += '<div class="muted">No data in this range</div>';
    } else {
      h += '<div class="muted">This chart type shows in PostHog only</div>';
    }
    return h + '</div>';
  }

  function renderDashPage(d, tiles, part, parts) {
    var appTag = d.projectName ? '<span class="dapp">' + esc(d.projectName) + '</span>' : '';
    var shown = (d.tiles && d.tiles.length) || tiles.length;
    var total = d.total || shown;
    var capNote = total > shown ? ' · ' + shown + ' of ' + total + ' tiles' : '';
    var meta = 'PostHog' + capNote + (parts > 1 ? ' · ' + (part + 1) + '/' + parts : '');
    var h = '<div class="card dash"><div class="label">' + appTag +
      (d.url ? '<a class="dlink" href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(d.name) + '</a>' : esc(d.name)) +
      '<span class="meta">' + esc(meta) + '</span></div>';
    if (d.error) return h + '<div class="error">' + esc(d.error) + '</div></div>';
    if (!tiles.length) return h + '<div class="muted">This dashboard has no insights.</div></div>';
    h += '<div class="dgrid">';
    tiles.forEach(function (t) { h += renderDashTile(t, d); });
    h += '</div>';
    if (part === parts - 1 && total > shown) {
      var extra = total - shown;
      var names = (d.omitted || []).slice(0, 4).join(', ');
      h += '<div class="domitted"><span>+' + extra + ' more insight' + (extra === 1 ? '' : 's') +
        (names ? ': ' + esc(names) + (extra > 4 ? '…' : '') : '') + '</span>' +
        (d.url ? '<a href="' + esc(d.url) + '" target="_blank" rel="noopener">Open in PostHog ↗</a>' : '') + '</div>';
    }
    return h + '</div>';
  }

  function findDashTile(key) {
    if (!key || !state.data || !state.data.posthog || !state.data.posthog.dashboards) return null;
    var p = String(key).split('|');
    var projId = p[0], dashId = p[1], tileId = p[2];
    var list = state.data.posthog.dashboards;
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (String(d.projectId || '') === projId && String(d.id || '') === dashId) {
        var tiles = d.tiles || [];
        for (var j = 0; j < tiles.length; j++) {
          if (String(tiles[j].id || '') === tileId) return { dash: d, tile: tiles[j] };
        }
      }
    }
    return null;
  }

  function renderDashTileSheet(key) {
    var found = findDashTile(key);
    if (!found) { closeSheet(); return; }
    var d = found.dash, t = found.tile;
    var head = (d.projectName ? d.projectName + ' · ' : '') + (d.name || 'PostHog');
    var h = '<div class="sheet-inner detail-sheet"><div class="sheet-head"><span>' + esc(head) + '</span>' +
      '<div class="sheet-actions">' +
      (t.url ? '<a class="btn small" href="' + esc(t.url) + '" target="_blank" rel="noopener">PostHog ↗</a>' : '') +
      '<button class="btn small" data-close-sheet="1">Done</button></div></div>';
    h += '<div class="detail-title">' + esc(t.name) + '</div>';
    if (t.description) h += '<div class="detail-desc">' + esc(t.description) + '</div>';

    if (t.kind === 'number') {
      h += '<div class="detail-big">' + esc(fmt(t.value)) + (t.unit ? '<span>' + esc(t.unit) + '</span>' : '') + '</div>';
    } else if (t.kind === 'trend') {
      t.series.forEach(function (s, idx) {
        var col = TILE_COLORS[idx % 4];
        var vals = s.data || [];
        var min = vals.length ? Math.min.apply(null, vals) : 0;
        var max = vals.length ? Math.max.apply(null, vals) : 0;
        var avg = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : 0;
        h += '<div class="detail-series">';
        if (s.label) h += '<div class="detail-sname" style="color:' + col + '">' + esc(s.label) + '</div>';
        h += '<div class="detail-stats">' +
          '<div class="dstat"><b>' + esc(fmt(s.total)) + '</b><span>Total</span></div>' +
          (s.lastValue != null ? '<div class="dstat"><b>' + esc(fmt(s.lastValue)) + '</b><span>Latest</span></div>' : '') +
          '<div class="dstat"><b>' + esc(fmt(Math.round(avg * 10) / 10)) + '</b><span>Avg</span></div>' +
          '<div class="dstat"><b>' + esc(fmt(max)) + '</b><span>Peak</span></div>' +
          '<div class="dstat"><b>' + esc(fmt(min)) + '</b><span>Low</span></div>' +
          '</div>';
        h += spark(vals, col, null, 'detail-spark');
        if (vals.length) {
          var labels = s.labels || [];
          var startIdx = Math.max(0, vals.length - 10);
          h += '<table class="detail-table"><tr><th>Period</th><th class="num">Value</th></tr>';
          for (var k = vals.length - 1; k >= startIdx; k--) {
            var lbl = labels[k] ? labels[k] : ('#' + (k + 1));
            h += '<tr><td>' + esc(lbl) + '</td><td class="num">' + esc(fmt(vals[k])) + '</td></tr>';
          }
          h += '</table>';
        }
        h += '</div>';
      });
    } else if (t.kind === 'funnel') {
      var top = (t.steps[0] && t.steps[0].count) || 1;
      h += '<div class="detail-big">' + Math.round(t.conversion * 1000) / 10 + '%<span>overall conversion</span></div>';
      h += '<div class="detail-funnel">';
      t.steps.forEach(function (st, i) {
        var pctTop = Math.round((st.count / top) * 1000) / 10;
        var prev = i > 0 ? t.steps[i - 1].count : st.count;
        var pctPrev = prev ? Math.round((st.count / prev) * 1000) / 10 : 0;
        h += '<div class="dfrow"><div class="dfhead"><span>' + (i + 1) + '. ' + esc(st.name) + '</span>' +
          '<b>' + esc(fmt(st.count)) + ' <em>(' + pctTop + '%' + (i > 0 ? ' · ' + pctPrev + '% of prev' : '') + ')</em></b></div>' +
          '<div class="bar" style="width:' + Math.max(2, st.count / top * 100).toFixed(1) + '%"></div></div>';
      });
      h += '</div>';
    } else if (t.kind === 'bars') {
      var maxB = (t.items[0] && t.items[0].value) || 1;
      var sumB = t.items.reduce(function (a, b) { return a + (b.value || 0); }, 0) || 1;
      h += '<div class="list">';
      t.items.forEach(function (it) {
        var pct = Math.round((it.value / sumB) * 1000) / 10;
        h += '<div class="item"><span class="name">' + esc(it.label || '(none)') + '</span>' +
          '<span class="val">' + esc(fmt(it.value)) + ' <em class="muted">(' + pct + '%)</em></span></div>' +
          '<div class="bar" style="width:' + (it.value / maxB * 100).toFixed(1) + '%"></div>';
      });
      h += '</div>';
    } else if (t.kind === 'table') {
      h += '<table class="detail-table">';
      if (t.columns.length) h += '<tr>' + t.columns.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>';
      t.rows.forEach(function (r) { h += '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; });
      h += '</table>';
    } else if (t.kind === 'error') {
      h += '<div class="error">' + esc(t.error) + '</div>';
    } else if (t.kind === 'empty') {
      h += '<div class="muted">No data in this range.</div>';
    } else {
      h += '<div class="muted">This chart type renders in PostHog only. Tap "PostHog ↗" above to view it directly.</div>';
    }
    h += '</div>';
    $('sheet').innerHTML = h;
    $('sheet').hidden = false;
  }

  // ---------- pages: ops integrations ----------
  function opsMissing(title, st, hint) {
    return '<div class="card"><div class="label">' + esc(title) + '</div><div class="muted">Add ' +
      st.missing.map(function (m) { return '<code>' + esc(m) + '</code>'; }).join(', ') + ' to .env where Spareglass runs' + (hint ? '. ' + esc(hint) : '') + '.</div></div>';
  }
  function opsError(title, st) {
    return '<div class="card"><div class="label">' + esc(title) + '</div><div class="error">' + esc(st.error) + '</div></div>';
  }
  function agoDays(iso) {
    if (!iso) return '';
    var d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
    return d <= 0 ? 'today' : (d === 1 ? 'yesterday' : d + 'd ago');
  }
  function stateWord(s) { return String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, function (c) { return c.toUpperCase(); }); }

  function renderSearchProperty(p, through) {
    var h = '<div class="card"><div class="label">Search · ' + esc(p.name) + '<span class="meta">through ' + esc(shortDate(through || '')) + '</span></div>';
    if (p.error) return h + '<div class="error">' + esc(p.error) + '</div></div>';
    h += '<div class="hero"><span class="big">' + fmt(p.d7.clicks) + '</span><span class="unit">clicks 7d</span>' + delta(p.d7.clicks, p.prev7.clicks) + '</div>';
    h += '<div class="row">' + stat(fmt(p.d7.impressions), 'impr. 7d') + stat(fmt(p.d28.clicks), 'clicks 28d') +
      stat(fmt(p.d28.impressions), 'impr. 28d') + stat(p.d28.position ? p.d28.position.toFixed(1) : '–', 'avg position') + '</div>';
    var daily = p.daily || [];
    h += spark(daily.map(function (d) { return d.clicks; }), '#5fd39a', daily.length ? [shortDate(daily[0].date), 'clicks per day'] : null);
    if (p.topQueries && p.topQueries.length) {
      var top = p.topQueries[0].clicks || 1;
      h += '<div class="list">';
      p.topQueries.slice(0, mode === 'tv' ? 5 : 4).forEach(function (q) {
        h += '<div class="item"><span class="name">' + esc(q.query) + '</span><span class="val">' + fmt(q.clicks) + ' · #' + (q.position ? q.position.toFixed(1) : '–') +
          '</span></div><div class="bar" style="width:' + Math.max(2, q.clicks / top * 100).toFixed(1) + '%;background:var(--good)"></div>';
      });
      h += '</div>';
    }
    return h + '</div>';
  }

  function renderApps(ig) {
    var as = ig.appStore, sp = ig.sparkle;
    var h = '<div class="card"><div class="label">Apps · releases</div>';
    if (as) {
      if (!as.configured) h += '<div class="muted">App Store Connect: add ' + as.missing.map(function (m) { return '<code>' + esc(m) + '</code>'; }).join(', ') + ' to .env.</div>';
      else if (as.error && !as.data) h += '<div class="error">' + esc(as.error) + '</div>';
      else (as.data.apps || []).forEach(function (a) {
        h += '<div class="opsrow"><div class="opsname">' + esc(a.name) + (a.live ? ' <em>v' + esc(a.live.version) + ' live</em>' : '') + '</div>';
        if (a.error) { h += '<div class="error">' + esc(a.error) + '</div></div>'; return; }
        var dl = a.downloads || {};
        h += '<div class="row">' +
          stat(dl.unread ? '–' : fmt(dl.installs), 'installs 7d') + stat(dl.unread ? '–' : fmt(dl.updates), 'updates 7d') +
          stat(a.rating && a.rating.average ? '★ ' + a.rating.average.toFixed(2) : '–', a.rating && a.rating.count ? a.rating.count + ' ratings' : 'rating') +
          stat('unread', 'crash-free') + '</div>';
        if (dl.unread) h += '<div class="sh">' + esc(dl.unread) + '</div>';
        h += '</div>';
      });
    }
    if (sp && sp.data) {
      (sp.data.feeds || []).forEach(function (f) {
        h += '<div class="opsrow"><div class="opsname">Sparkle · ' + esc(f.name) + '</div>';
        if (f.error) { h += '<div class="error">' + esc(f.error) + '</div></div>'; return; }
        var c = f.current || {};
        h += '<div class="row">' + stat(c.version || '–', 'version') + stat(c.build || '–', 'build') +
          stat(c.date ? agoDays(c.date) : '–', 'published') + stat(f.builds, 'builds listed') + '</div></div>';
      });
      var ad = sp.data.adoption;
      if (ad && !ad.error && ad.people) {
        var pct = ad.latestShare != null ? Math.round(ad.latestShare * 100) : null;
        h += '<div class="opsrow"><div class="opsname">Update adoption · ' + ad.days + 'd, ' + fmt(ad.people) + ' people</div>' +
          '<div class="goal"><div class="goal-bar"><div style="width:' + (pct || 0) + '%;background:var(--good)"></div></div>' +
          '<div class="goal-text">' + (pct != null ? pct + '% on latest build ' + esc(ad.latestBuild) : 'latest build unknown') + ' · ' +
          ad.builds.slice(0, 4).map(function (b) { return esc(b.build) + ' ' + Math.round(b.share * 100) + '%'; }).join(' · ') + '</div></div></div>';
      } else if (ad && ad.error) {
        h += '<div class="error">Adoption: ' + esc(ad.error) + '</div>';
      }
    } else if (sp && sp.error) {
      h += '<div class="error">' + esc(sp.error) + '</div>';
    }
    return h + '</div>';
  }

  function daysClass(n) { return n == null ? '' : (n <= 14 ? 'bad' : (n <= 45 ? 'warn' : 'ok')); }
  function renderRelease(ig) {
    var st = ig.release;
    var h = '<div class="card"><div class="label">Release blockers · Apple</div>';
    if (!st || !st.data) return h + '<div class="muted">' + esc(st && st.error ? st.error : 'Waiting…') + '</div></div>';
    var d = st.data;
    d.dates.forEach(function (x) {
      var n = x.unread ? x.expectedDaysLeft : x.daysLeft;
      h += '<div class="relrow ' + daysClass(n) + '"><div class="reldays">' + (n == null ? '?' : n) + '<i>days</i></div><div class="relbody">' +
        '<div class="opsname">' + esc(x.name) + '</div>';
      if (x.unread) {
        h += '<div class="relval">unread' + (x.expected ? ' · expected ~' + esc(x.expected) : '') + '</div>';
      } else {
        h += '<div class="relval">' + esc(x.date.slice(0, 10)) + (x.expected ? (x.matchesExpected ? ' · matches expected' : ' · expected ' + esc(x.expected) + ', differs') : '') + '</div>';
      }
      h += '<div class="sh">' + esc(x.note ? x.note + ' · ' : '') + esc(x.source) + (x.subject ? ' · ' + esc(x.subject) : '') + '</div></div></div>';
    });
    (d.reviews || []).forEach(function (r) {
      h += '<div class="relrow"><div class="reldays small">' + (/REJECT/.test(r.state || '') ? '✕' : (/READY/.test(r.state || '') ? '✓' : '…')) + '</div><div class="relbody">' +
        '<div class="opsname">' + esc(r.name) + (r.version ? ' ' + esc(r.version) : '') + '</div><div class="relval">' +
        esc(r.error ? r.error : (r.state ? stateWord(r.state) : 'No versions')) + '</div><div class="sh">App Store review</div></div></div>';
    });
    var ag = d.agreements || {};
    h += '<div class="relrow ' + (ag.state === 'pending' ? 'bad' : '') + '"><div class="reldays small">' + (ag.state === 'ok' ? '✓' : (ag.state === 'pending' ? '!' : '?')) + '</div><div class="relbody">' +
      '<div class="opsname">Agreements</div><div class="relval">' + (ag.state === 'ok' ? 'None pending' : (ag.state === 'pending' ? 'Pending: accept in App Store Connect' : 'unread')) +
      '</div><div class="sh">' + esc(ag.note || 'App Store Connect API') + '</div></div></div>';
    return h + '</div>';
  }

  function renderGithub(st) {
    var h = '<div class="card gh-card"><div class="label">GitHub' + (st.data ? '<span class="meta">' + esc(st.data.user) + '</span>' : '') + '</div>';
    if (!st.data) return h + '<div class="error">' + esc(st.error || 'Waiting…') + '</div></div>';
    var g = st.data;
    var revN = g.reviewRequests.length;
    var failN = g.failing.length;
    h += '<div class="gh-kpis">' +
      '<button class="gh-kpi" data-gh-view="open"><b>' + esc(fmt(g.openTotal)) + '</b><span>Open PRs</span></button>' +
      '<button class="gh-kpi' + (revN ? ' warn' : '') + '" data-gh-view="review"><b>' + esc(fmt(revN)) + '</b><span>Review</span></button>' +
      '<button class="gh-kpi' + (failN ? ' bad' : ' ok') + '" data-gh-view="failing"><b>' + esc(fmt(failN)) + '</b><span>Failing</span></button>' +
      '</div>';

    var isExp = state.expandedPage === 'github';
    var prLim = isExp ? 8 : 3;
    function prSection(title, list, viewKey, cls) {
      if (!list.length) return '';
      var o = '<div class="gh-sec"><div class="gh-sechead ' + (cls || '') + '"><span>' + esc(title) + '</span>' +
        '<button class="gh-more" data-gh-view="' + esc(viewKey) + '">' + (list.length > prLim ? 'All ' + list.length + ' ↗' : list.length) + '</button></div>';
      list.slice(0, prLim).forEach(function (p) {
        var shortRepo = p.repo.split('/')[1] || p.repo;
        o += '<a class="gh-pr" href="' + esc(p.url) + '" target="_blank" rel="noopener">' +
          '<span class="gh-repo">' + esc(shortRepo) + '</span>' +
          '<span class="gh-num">#' + p.number + '</span>' +
          '<span class="gh-title">' + esc(p.title) + '</span>' +
          '<span class="gh-age">' + esc(agoDays(p.updatedAt)) + '</span></a>';
      });
      return o + '</div>';
    }

    h += prSection('Needs your review', g.reviewRequests, 'review', 'warntxt');
    h += prSection('Failing checks', g.failing, 'failing', 'badtxt');

    if (g.openByRepo.length) {
      h += '<div class="gh-sec"><div class="gh-sechead"><span>Open PRs by repo</span>' +
        '<button class="gh-more" data-gh-view="open">All ' + g.openTotal + ' ↗</button></div><div class="chips">';
      g.openByRepo.slice(0, 8).forEach(function (r) {
        h += '<button class="chip gh-rchip" data-gh-view="repo|' + esc(r.repo) + '">' + esc(r.repo.split('/')[1]) + ' <b>' + r.count + '</b></button>';
      });
      h += '</div></div>';
    }

    var rel = (g.releases || []).filter(function (r) { return r.tag; });
    if (rel.length) {
      h += '<div class="gh-sec"><div class="gh-sechead"><span>Latest releases</span>' +
        (rel.length > 3 ? '<button class="gh-more" data-gh-view="releases">All ' + rel.length + ' ↗</button>' : '') + '</div>';
      rel.slice(0, mode === 'tv' ? 5 : 3).forEach(function (r) {
        var shortRepo = r.repo.split('/')[1] || r.repo;
        var tag = '<span class="gh-tag">' + esc(r.tag) + '</span>';
        var inner = '<span class="gh-relname">' + esc(shortRepo) + '</span>' + tag +
          (r.date ? '<span class="gh-age">' + esc(agoDays(r.date)) + '</span>' : '');
        h += r.url
          ? '<a class="gh-rel" href="' + esc(r.url) + '" target="_blank" rel="noopener">' + inner + '</a>'
          : '<div class="gh-rel">' + inner + '</div>';
      });
      h += '</div>';
    }
    return h + '</div>';
  }

  function renderGithubSheet(view) {
    var g = state.data && state.data.integrations && state.data.integrations.github && state.data.integrations.github.data;
    if (!g) { closeSheet(); return; }
    var parts = String(view || 'open').split('|');
    var kind = parts[0], repoFilter = parts[1] || '';
    var title = 'GitHub';
    var items = [];
    var failMap = {}, revMap = {};
    (g.failing || []).forEach(function (p) { failMap[p.repo + '#' + p.number] = true; });
    (g.reviewRequests || []).forEach(function (p) { revMap[p.repo + '#' + p.number] = true; });

    if (kind === 'review') { title = 'Needs your review (' + g.reviewRequests.length + ')'; items = g.reviewRequests; }
    else if (kind === 'failing') { title = 'Failing checks (' + g.failing.length + ')'; items = g.failing; }
    else if (kind === 'repo') {
      var shortR = repoFilter.split('/')[1] || repoFilter;
      items = (g.openPrs || []).filter(function (p) { return p.repo === repoFilter; });
      title = shortR + ' · ' + items.length + ' open PR' + (items.length === 1 ? '' : 's');
    } else if (kind === 'releases') {
      title = 'Latest releases';
    } else {
      items = g.openPrs || [];
      title = 'All open PRs (' + g.openTotal + ')';
    }

    var h = '<div class="sheet-inner detail-sheet"><div class="sheet-head"><span>GitHub · ' + esc(g.user || '') + '</span>' +
      '<div class="sheet-actions">' +
      '<a class="btn small" href="https://github.com/pulls" target="_blank" rel="noopener">GitHub ↗</a>' +
      '<button class="btn small" data-close-sheet="1">Done</button></div></div>';
    h += '<div class="detail-title">' + esc(title) + '</div>';

    // Quick filter tabs inside the sheet
    h += '<div class="gh-tabs">' +
      '<button class="gh-tab' + (kind === 'open' ? ' on' : '') + '" data-gh-view="open">Open (' + g.openTotal + ')</button>' +
      '<button class="gh-tab' + (kind === 'review' ? ' on' : '') + '" data-gh-view="review">Review (' + g.reviewRequests.length + ')</button>' +
      '<button class="gh-tab' + (kind === 'failing' ? ' on' : '') + '" data-gh-view="failing">Failing (' + g.failing.length + ')</button>' +
      '<button class="gh-tab' + (kind === 'releases' ? ' on' : '') + '" data-gh-view="releases">Releases</button>' +
      '</div>';

    if (kind === 'releases') {
      var rels = (g.releases || []).filter(function (r) { return r.tag; });
      if (!rels.length) h += '<div class="muted">No releases or tags found.</div>';
      rels.forEach(function (r) {
        var inner = '<span class="gh-relname">' + esc(r.repo) + '</span><span class="gh-tag">' + esc(r.tag) + '</span>' +
          (r.date ? '<span class="gh-age">' + esc(agoDays(r.date)) + '</span>' : '');
        h += r.url
          ? '<a class="gh-rel detail" href="' + esc(r.url) + '" target="_blank" rel="noopener">' + inner + '</a>'
          : '<div class="gh-rel detail">' + inner + '</div>';
      });
    } else {
      if (!items.length) h += '<div class="muted">No pull requests here.</div>';
      items.forEach(function (p) {
        var shortRepo = p.repo.split('/')[1] || p.repo;
        var k = p.repo + '#' + p.number;
        var badges = '';
        if (failMap[k]) badges += '<span class="gh-badge bad">failing</span>';
        if (revMap[k]) badges += '<span class="gh-badge warn">review</span>';
        h += '<a class="gh-pr detail" href="' + esc(p.url) + '" target="_blank" rel="noopener">' +
          '<div class="gh-pr-top"><span class="gh-repo">' + esc(shortRepo) + '</span><span class="gh-num">#' + p.number + '</span>' +
          badges + '<span class="gh-age">' + esc(agoDays(p.updatedAt)) + '</span></div>' +
          '<div class="gh-pr-full">' + esc(p.title) + '</div>' +
          (p.author ? '<div class="gh-pr-meta">by ' + esc(p.author) + '</div>' : '') +
          '</a>';
      });
    }
    h += '</div>';
    $('sheet').innerHTML = h;
    $('sheet').hidden = false;
  }

  // ---------- page: business ----------
  function tickerValue(t) {
    if (t.value == null) return '–';
    if (t.format === 'money') return money(t.value, t.currency);
    if (t.format === 'percent') return Math.round(t.value * 10) / 10 + '%';
    return fmt(t.value);
  }
  function renderBusiness(tickers) {
    var h = '<div class="card"><div class="label">Business</div>';
    if (!tickers || !tickers.length) {
      return h + '<div class="muted">Add tickers to config.json: PostHog events, Stripe MRR and revenue, Supabase row counts, any JSON endpoint or a local script.</div></div>';
    }
    h += '<div class="tiles">';
    tickers.forEach(function (t) {
      var fresh = t.changedAt && Date.now() - t.changedAt < 10 * 60000 && t.history && t.history.length > 1;
      h += '<div class="tile' + (fresh ? ' fresh' : '') + '"><div class="tlabel">' + esc(t.label) + '</div>' +
        '<div class="tval">' + esc(tickerValue(t)) + (t.compare ? delta(t.value, t.compare.value) : '') + '</div>' +
        '<div class="tsub">' + esc(t.error ? t.error : (t.sub || '')) + (t.compare && !t.error ? ' · ' + esc(t.compare.label) + ' ' + esc(fmt(t.compare.value)) : '') + '</div>' +
        (t.history && t.history.length > 2 ? spark(t.history, t.error ? '#ffc861' : '#5fd39a', null, 'tspark') : '') + '</div>';
    });
    return h + '</div></div>';
  }

  // ---------- page: costs ----------
  var SOURCE_INFO = {
    claude: { name: 'Claude Code', color: 'var(--claude)' },
    codex: { name: 'Codex', color: 'var(--codex)' },
    antigravity: { name: 'Gemini · Antigravity', color: 'var(--good)' },
  };
  function renderCosts(t) {
    var h = '<div class="card"><div class="label">Agent costs<span class="meta">estimates at API list prices</span></div>';
    if (!t) return h + '<div class="muted">Waiting for data…</div></div>';
    var bs = t.bySource || {}, bw = t.bySourceWeek || {};
    h += '<div class="hero"><span class="big">' + money(t.today.cost, 'USD') + '</span><span class="unit">today' +
      (t.today.unpriced ? ' · ' + fmt(t.today.unpriced) + ' unpriced' : '') + '</span>' +
      '<span class="unit">' + money(t.week.cost, 'USD') + ' · 7 days' +
      (t.week.unpriced ? ' · ' + fmt(t.week.unpriced) + ' unpriced' : '') + '</span></div>';
    var keys = Object.keys(SOURCE_INFO).filter(function (k) { return (bw[k] && bw[k].total) || (bs[k] && bs[k].total); });
    var maxW = Math.max.apply(null, keys.map(function (k) { return bw[k] ? bw[k].cost : 0; }).concat([0.0001]));
    h += '<div class="costrows">';
    keys.forEach(function (k) {
      var d = bs[k] || { total: 0, cost: 0 }, w = bw[k] || { total: 0, cost: 0 };
      h += '<div class="costrow"><div class="costname" style="color:' + SOURCE_INFO[k].color + '">' + SOURCE_INFO[k].name + '</div>' +
        '<div class="costnums"><span><b>' + money(d.cost, 'USD') + '</b> today · ' + fmt(d.total) + '</span><span><b>' + money(w.cost, 'USD') + '</b> 7d · ' + fmt(w.total) + '</span></div>' +
        '<div class="bar" style="width:' + Math.max(1, w.cost / maxW * 100).toFixed(1) + '%;background:' + SOURCE_INFO[k].color + '"></div></div>';
    });
    h += '</div>';
    var models = (t.byModelWeek || []).slice(0, mode === 'tv' ? 6 : 4);
    if (models.length) {
      h += '<div class="opsname">Top models · 7 days</div><div class="list">';
      models.forEach(function (m) {
        h += '<div class="item"><span class="name">' + esc(shortModel(m.model)) + '</span><span class="val">' + fmt(m.total) + ' · ' +
          (m.priced === false ? 'no price' : money(m.cost, 'USD')) + '</span></div>';
      });
      h += '</div>';
    }
    var act = t.activity || {};
    var names = Object.keys(act).filter(function (k) { return act[k].sessions; });
    h += '<div class="sh">' + (names.length ? names.map(function (k) { return k.charAt(0).toUpperCase() + k.slice(1); }).join(' and ') + ' bill on their own dashboards; no token data locally.' :
      'Cursor and Grok bill on their own dashboards; no token data locally.') + ' Subscriptions are not per token, so these are API-equivalent values.</div>';
    return h + '</div>';
  }

  function inTime(ts) {
    var ms = Math.max(0, ts - Date.now());
    var m = Math.round(ms / 60000);
    if (m < 60) return m + 'm';
    return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
  }
  function quotaDial(pct, color, paceFrac, title, sub, statusTxt, statusCls) {
    var r = 38, C = 2 * Math.PI * r;
    var actual = Math.max(0, Math.round(pct));
    var arc = Math.min(100, actual);
    var dash = (arc / 100) * C;
    var tick = '';
    if (paceFrac != null && paceFrac > 0.02 && paceFrac < 0.99) {
      var ang = (paceFrac * 360) - 90;
      var rad = ang * Math.PI / 180;
      var x1 = 50 + Math.cos(rad) * (r - 6), y1 = 50 + Math.sin(rad) * (r - 6);
      var x2 = 50 + Math.cos(rad) * (r + 6), y2 = 50 + Math.sin(rad) * (r + 6);
      tick = '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="#e6edf3" stroke-width="2.2" stroke-linecap="round" opacity=".85"/>';
    }
    var pctCls = actual >= 1000 ? 'qdial-pct sm' : (actual >= 100 ? 'qdial-pct md' : 'qdial-pct');
    return '<div class="qdial">' +
      '<svg class="qdial-svg" viewBox="0 0 100 100">' +
      '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="7"/>' +
      (arc > 0 ? '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="7" stroke-linecap="round" stroke-dasharray="' + dash.toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 50 50)"/>' : '') +
      tick +
      '<text x="50" y="55" text-anchor="middle" class="' + pctCls + '">' + actual + '<tspan class="qdial-sym">%</tspan></text>' +
      '</svg>' +
      '<div class="qdial-t">' + esc(title) + '</div>' +
      '<div class="qdial-sub">' + esc(sub) + '</div>' +
      (statusTxt ? '<div class="qdial-st ' + esc(statusCls || 'ok') + '">' + esc(statusTxt) + '</div>' : '') +
      '</div>';
  }
  function dialStatus(win, pct) {
    if (pct > 100) return { text: '+' + (pct - 100) + '% over base cap', cls: 'warn' };
    if (!win) return { text: pct < 50 ? 'Plenty left' : 'On pace', cls: pct < 50 ? 'good' : 'muted' };
    if (win.status === 'exceeded') return { text: 'At base cap', cls: 'bad' };
    if (win.status === 'critical') return { text: win.etaToCapHours != null ? ('At this pace: full in ~' + win.etaToCapHours + 'h') : 'Near cap', cls: 'bad' };
    if (win.status === 'watch') return { text: win.etaToCapHours != null ? ('Full in ~' + win.etaToCapHours + 'h') : 'Watch pace', cls: 'warn' };
    return { text: pct < 50 ? 'Plenty left' : 'On pace', cls: pct < 50 ? 'good' : 'muted' };
  }
  function renderLimits(t, limits) {
    if (!t) return '<div class="card"><div class="label">AI Quotas</div><div class="muted">No local agent logs yet.</div></div>';
    var b5 = t.bySource5h || {}, bw = t.bySourceWeek || {};
    var fc = (state.data && state.data.evolution && state.data.evolution.forecast && state.data.evolution.forecast.sources) || {};
    var defaults = { claude: { h5: 20, d7: 150 }, codex: { h5: 15, d7: 100 }, antigravity: { h5: 20, d7: 150 } };
    var cfg = limits || defaults;
    var glyphs = { claude: '✳', codex: '◎', antigravity: '◈' };
    var dialColors = { claude: '#ff7a45', codex: '#e6edf3', antigravity: '#7cc4ff' };
    var h = '<div class="card"><div class="label">AI Quotas<span class="meta">5h &amp; 7d rolling · pace dials</span></div>';
    h += '<div class="qprov-grid">';
    ['claude', 'codex', 'antigravity'].forEach(function (k) {
      var info = SOURCE_INFO[k];
      var d5 = b5[k] || { total: 0, cost: 0 }, w = bw[k] || { total: 0, cost: 0 };
      var cap = cfg[k] || defaults[k];
      var mult = Math.max(0.1, Number(cap && cap.multiplier) || 1);
      var c5 = (Number(cap && cap.h5) || defaults[k].h5) * mult;
      var c7 = (Number(cap && cap.d7) || defaults[k].d7) * mult;
      var p5 = Math.round(((d5.cost || 0) / c5) * 100);
      var p7 = Math.round(((w.cost || 0) / c7) * 100);
      var f = fc[k] || {};
      var baseCol = dialColors[k] || info.color;
      var col5 = p5 >= 95 ? 'var(--bad)' : (p5 >= 80 ? '#ff9f43' : baseCol);
      var col7 = p7 >= 95 ? 'var(--bad)' : (p7 >= 80 ? '#ff9f43' : baseCol);
      var pace5 = null;
      var sub5 = money(d5.cost, 'USD') + ' / ' + money(c5, 'USD');
      if (d5.resetsAt && d5.resetsAt > Date.now()) {
        pace5 = Math.max(0, Math.min(1, 1 - (d5.resetsAt - Date.now()) / (5 * 3600000)));
        sub5 = hm(d5.resetsAt) + ' · in ' + inTime(d5.resetsAt);
      }
      var st5 = dialStatus(f.h5, p5);
      var st7 = dialStatus(f.d7, p7);
      var sub7 = money(w.cost, 'USD') + ' / ' + money(c7, 'USD');
      h += '<div class="qprov-card">' +
        '<div class="qprov-head"><span class="qprov-name"><span class="qprov-g" style="color:' + baseCol + '">' + (glyphs[k] || '●') + '</span>' + info.name + '</span>' +
        '<span class="qprov-tok">' + fmt(w.total || 0) + ' tok · 7d</span></div>' +
        '<div class="qdial-row">' +
        quotaDial(p5, col5, pace5, '5-hour session', sub5, st5.text, st5.cls) +
        quotaDial(p7, col7, null, 'Weekly', sub7, st7.text, st7.cls) +
        '</div></div>';
    });
    h += '</div><div class="sh">API-equivalent estimates from local logs. Customize caps under <code>usageLimits</code> in <code>config.json</code>.</div></div>';
    return h;
  }

  // ---------- page: agents + needs-you ----------
  var STATUS_LABEL = { attention: 'Needs you', error: 'Error', working: 'Working', idle: 'Idle', done: 'Done', ended: 'Ended' };
  var SRC_LABEL = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', grok: 'Grok' };
  var ACTIVITY_INFO = {
    thinking: { icon: '◐', label: 'Thinking' },
    reading: { icon: '📖', label: 'Reading' },
    editing: { icon: '✎', label: 'Editing' },
    running: { icon: '▶', label: 'Running' },
    searching: { icon: '⌕', label: 'Searching' },
    planning: { icon: '☰', label: 'Planning' },
    delegating: { icon: '❖', label: 'Delegating' },
    compacting: { icon: '▤', label: 'Compacting' },
    error: { icon: '✕', label: 'Error' },
  };
  function renderProjectMark(s) {
    var st = s && s.status;
    var needs = st === 'attention';
    var err = st === 'error' || (s && s.activity === 'error');
    var unseen = st === 'done' && s && s.unseen;
    var working = st === 'working';
    var cls = 'pmark' + (needs ? ' p-warn' : (err ? ' p-err' : (unseen ? ' p-unseen' : (working ? ' p-work' : ' p-idle'))));
    var filled = needs || err || unseen;
    return '<span class="' + cls + '"><svg viewBox="0 0 12 12" width="10" height="10">' +
      '<circle cx="6" cy="6" r="4.2" fill="' + (filled ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.6"/>' +
      '</svg></span>';
  }
  function renderActivityBadge(s) {
    if (s.status === 'attention') return '<span class="act-pill warn">! Asking</span>';
    if (s.status === 'error' || s.activity === 'error') return '<span class="act-pill err">✕ Error</span>';
    if (s.status === 'done' && s.unseen) return '<span class="act-pill unseen">★ Unseen</span>';
    var info = s.activity && ACTIVITY_INFO[s.activity];
    if (!info) return '';
    return '<span class="act-pill">' + info.icon + ' ' + info.label + '</span>';
  }
  function renderAgentMeta(s) {
    var parts = [];
    if (s.contextPct != null) parts.push(s.contextPct + '% ctx');
    if (s.tokens != null && s.tokens > 0) parts.push(fmt(s.tokens) + ' tok');
    if (s.cost != null && s.cost > 0) parts.push('est. ' + money(s.cost, 'USD'));
    if (s.turns) parts.push(s.turns + (s.turns === 1 ? ' turn' : ' turns'));
    var h = '';
    if (s.contextPct != null) {
      var pct = Math.max(0, Math.min(100, Math.round(s.contextPct)));
      h += '<div class="ctx-bar"><div class="ctx-fill' + (pct >= 85 ? ' warn' : '') + '" style="width:' + pct + '%"></div></div>';
    }
    if (parts.length) h += '<div class="ameta">' + esc(parts.join(' · ')) + '</div>';
    return h;
  }
  function renderSubagents(s) {
    var list = s.subagentList;
    if (!list || !list.length) return '';
    var h = '<details class="sub-list"><summary>' + list.length + (list.length === 1 ? ' subagent' : ' subagents') + '</summary><ul>';
    list.forEach(function (sub) {
      h += '<li class="sub-item ' + esc(sub.status) + '"><span class="sub-type">' + esc(sub.type) + '</span> ' +
        esc(sub.task) + ' <span class="sub-st">' + esc(sub.status) + '</span></li>';
    });
    return h + '</ul></details>';
  }
  function pinnedAgentIds() {
    try { var a = JSON.parse(store.get('spareglass.pinnedAgents') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function togglePinAgent(id) {
    var list = pinnedAgentIds();
    var i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1); else list.unshift(id);
    store.set('spareglass.pinnedAgents', JSON.stringify(list.slice(0, 12)));
  }
  function matchesAgentFilter(s) {
    var f = state.agentFilter || 'all';
    if (f === 'all') return true;
    if (f === 'working') return s.status === 'working' || s.status === 'attention';
    return s.source === f;
  }
  function renderAgentFilterBar() {
    var f = state.agentFilter || 'all';
    var opts = [['all', 'All'], ['working', 'Active'], ['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'AGY']];
    return '<div class="afbar">' + opts.map(function (o) {
      return '<button class="afchip' + (f === o[0] ? ' on' : '') + '" data-agent-filter="' + o[0] + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  function renderRiskBadge(risk) {
    if (!risk) return '';
    var map = { read: ['Safe read', 'ok'], edit: ['File edit', 'info'], exec: ['Shell exec', 'warn'], destructive: ['Destructive', 'bad'] };
    var m = map[risk];
    return m ? '<span class="risk-b r-' + m[1] + '">' + m[0] + '</span>' : '';
  }
  function friendlyToolTitle(tool) {
    var t = String(tool || '').toLowerCase();
    if (t === 'bash' || t === 'run_command' || t === 'shell') return 'Run a command';
    if (t === 'edit' || t === 'multiedit' || t === 'edit_file') return 'Edit a file';
    if (t === 'write' || t === 'write_file') return 'Write a file';
    if (t === 'read' || t === 'read_file') return 'Read a file';
    return tool || 'Permission request';
  }
  function renderPendingBar() {
    var el = $('pending-bar');
    if (!el) return;
    var a = state.data && state.data.agents;
    var list = (a && a.sessions) || [];
    var waiting = list.filter(function (s) { return s.status === 'attention' && s.pending && s.pending.remote && s.pending.expiresAt > Date.now(); });
    if (!waiting.length || !canApprove() || state.sheet) { el.hidden = true; return; }
    var s = waiting[0], p = s.pending;
    var k = esc(s.id) + '|' + esc(p.id);
    var glyphs = { claude: '✳', codex: '◎', antigravity: '◈' };
    var srcName = s.source === 'claude' ? 'Claude Code' : (SRC_LABEL[s.source] || s.source);
    var h = '<div class="pbar-modal">';
    h += '<div class="pbar-top"><span class="pbar-src"><span class="pbar-g">' + (glyphs[s.source] || '●') + '</span>' +
      esc(srcName) + ' · <b>' + esc(s.project) + '</b></span>' + renderRiskBadge(p.risk) +
      (waiting.length > 1 ? '<span class="pbar-more">+' + (waiting.length - 1) + ' more</span>' : '') + '</div>';
    h += '<div class="pbar-title">' + esc(p.kind === 'question' ? 'Question from agent' : friendlyToolTitle(p.tool)) + '</div>';
    if (p.detail) h += '<pre class="pbar-code">' + esc(p.detail) + '</pre>';
    if (p.kind === 'question') {
      if (p.options && p.options.length) {
        h += '<div class="qopts">';
        p.options.forEach(function (opt) {
          h += '<button class="btn small qopt" data-answer-option="' + k + '|' + esc(opt) + '">' + esc(opt) + '</button>';
        });
        h += '</div>';
      }
      h += '<div class="pbar-foot"><span class="pbar-eta">otherwise asked in the terminal in <span data-countdown="' + p.expiresAt + '">' + mmss(p.expiresAt - Date.now()) + '</span></span>' +
        '<div class="pbar-acts"><input class="pbar-reply" type="text" placeholder="Type a reply…" data-qinput="' + k + '" />' +
        '<button class="btn pbar-allow" data-answer-send="' + k + '">Reply</button></div></div>';
    } else {
      h += '<div class="pbar-reply-row"><input class="pbar-reply" type="text" placeholder="Optional message / reply if denying…" data-dreply="' + k + '" /></div>';
      h += '<div class="pbar-foot"><span class="pbar-eta">otherwise asked in the terminal in <span data-countdown="' + p.expiresAt + '">' + mmss(p.expiresAt - Date.now()) + '</span></span>' +
        '<div class="pbar-acts">' +
        '<button class="btn pbar-deny" data-decide="' + k + '|deny">Deny</button>' +
        '<button class="btn pbar-allow" data-decide="' + k + '|allow">Allow</button>' +
        '</div></div>';
    }
    h += '</div>';
    el.innerHTML = h;
    el.hidden = false;
  }

  function renderAgentActions(s) {
    if (s.passive) {
      var pinned = pinnedAgentIds().indexOf(s.id) >= 0;
      var rawId = String(s.id || '').replace(/^log:/, '');
      return '<div class="aacts"><button class="link" data-agent-timeline="' + esc(rawId) + '">Timeline</button>' +
        '<button class="link" data-agent-pin="' + esc(s.id) + '">' + (pinned ? '★ Pinned' : '☆ Pin') + '</button></div>';
    }
    if (!canAct()) return '';
    var confirming = state.stopConfirm && state.stopConfirm.id === s.id && state.stopConfirm.until > Date.now();
    var h = '<div class="aacts">';
    if (s.status === 'done' && s.unseen) h += '<button class="link seen-btn" data-agent-seen="' + esc(s.id) + '">Mark seen</button>';
    h += '<button class="link" data-agent-open="' + esc(s.id) + '|app">Open</button>';
    h += '<button class="link" data-agent-timeline="' + esc(s.id) + '">Timeline</button>';
    var isPin = pinnedAgentIds().indexOf(s.id) >= 0;
    h += '<button class="link" data-agent-pin="' + esc(s.id) + '">' + (isPin ? '★ Pinned' : '☆ Pin') + '</button>';
    if (isAdmin() && s.contextPct != null && s.contextPct >= 85) {
      h += '<button class="link" data-agent-compact="' + esc(s.id) + '">Send /compact</button>';
    }
    if (s.cwd) h += '<button class="link" data-agent-open="' + esc(s.id) + '|editor">Editor</button>';
    if (s.status === 'working' || s.status === 'attention') {
      h += '<button class="link" data-agent-interrupt="' + esc(s.id) + '">Esc</button>';
      h += '<button class="link stop-btn" data-agent-stop="' + esc(s.id) + '">' + (confirming ? 'Confirm stop?' : 'Stop') + '</button>';
    }
    h += '<button class="link" data-agent-hide="' + esc(s.id) + '">Hide</button>';
    h += '<button class="link" data-agent-dismiss="' + esc(s.id) + '">Dismiss</button></div>';
    return h;
  }
  function renderLostBanner(a) {
    var lost = a && a.lost;
    if (!lost || !lost.length || !canAct()) return '';
    var h = '<div class="lost-box"><div class="lost-head">Interrupted by restart (' + lost.length + ')</div>';
    lost.forEach(function (s) {
      h += '<div class="lost-row"><span>' + esc(s.project) + ' <span class="badge ' + esc(s.source) + '">' + esc(SRC_LABEL[s.source] || s.source) + '</span></span>' +
        '<span><button class="link seen-btn" data-agent-resume="' + esc(s.id) + '">Resume</button>' +
        '<button class="link" data-agent-dismiss="' + esc(s.id) + '">Dismiss</button></span></div>';
    });
    return h + '</div>';
  }
  function renderPromptQueue(s) {
    if (!isAdmin() || s.passive || s.pending || s.status === 'ended') return '';
    if (s.queuedPrompt) {
      return '<div class="qbar"><span class="qtag">Queued: ' + esc(s.queuedPrompt.text) + '</span>' +
        '<button class="link stop-btn" data-prompt-cancel="' + esc(s.id) + '">Cancel</button></div>';
    }
    var btnLabel = s.status === 'working' ? 'Queue' : 'Send';
    return '<div class="qreply"><input class="qinput" type="text" placeholder="' + (s.status === 'working' ? 'Queue next prompt…' : 'Send prompt…') + '" data-pinput="' + esc(s.id) + '" />' +
      '<button class="btn small" data-prompt-send="' + esc(s.id) + '">' + btnLabel + '</button></div>';
  }
  function renderPending(s, away) {
    var p = s.pending;
    if (!p) return '';
    var h = '<div class="pending"><div class="ptool">' + esc(p.tool) + ' ' + renderRiskBadge(p.risk) + '</div><div class="pdetail">' + esc(p.detail) + '</div>';
    if (!canAct()) {
      return h + '<div class="phint">View-only screen · answer from an act-scoped phone or browser.</div></div>';
    }
    if (!canApprove()) {
      return h + '<div class="phint">Approvals are off on this screen · enable "Allow approvals on this screen" in Options to answer here.</div></div>';
    }
    if (p.remote && p.expiresAt > Date.now()) {
      var k = esc(s.id) + '|' + esc(p.id);
      if (p.kind === 'question') {
        if (p.options && p.options.length) {
          h += '<div class="qopts">';
          p.options.forEach(function (opt) {
            h += '<button class="btn small qopt" data-answer-option="' + k + '|' + esc(opt) + '">' + esc(opt) + '</button>';
          });
          h += '</div>';
        }
        if (p.allowFreeText !== false) {
          h += '<div class="qreply"><input class="qinput" type="text" placeholder="Type an answer…" data-qinput="' + k + '" />' +
            '<button class="btn small approve" data-answer-send="' + k + '">Send</button>' +
            '<span class="pcount" data-countdown="' + p.expiresAt + '">' + mmss(p.expiresAt - Date.now()) + '</span></div>';
        } else {
          h += '<div class="pbtns"><span class="pcount" data-countdown="' + p.expiresAt + '">' + mmss(p.expiresAt - Date.now()) + '</span></div>';
        }
      } else {
        h += '<div class="pbtns"><button class="btn approve" data-decide="' + k + '|allow">Allow</button>' +
          '<button class="btn deny" data-decide="' + k + '|deny">Deny</button>' +
          '<span class="pcount" data-countdown="' + p.expiresAt + '">' + mmss(p.expiresAt - Date.now()) + '</span></div>';
      }
    } else if (!p.remote) {
      h += '<div class="phint">Answer in terminal' + (away ? '' : ', or turn on Away mode to answer from here next time') + '.</div>';
    }
    return h + '</div>';
  }
  // 100% original Spareglass optical prism / glass-lens emblem per agent state.
  // Pure inline SVG, ES2017, zero external assets, crisp on old phones & TVs.
  function renderGlassGlyph(s) {
    var col = (s.identity && s.identity.color) || '#7cc4ff';
    var pct = s.contextPct != null ? Math.max(0, Math.min(100, Math.round(s.contextPct))) : 0;
    var r = 27, C = Math.round(2 * Math.PI * r * 10) / 10;
    var dash = Math.round((pct / 100) * C * 10) / 10;
    var isAsk = s.status === 'attention';
    var isErr = s.status === 'error' || s.activity === 'error';
    var isUnseen = s.status === 'done' && s.unseen;
    var ringCol = isAsk ? '#1a1204' : (isErr ? '#ff6b6b' : (pct >= 85 ? '#ff9f43' : (isUnseen ? '#5fd39a' : col)));
    var trackCol = isAsk ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.09)';
    var inner = '';

    if (isAsk) {
      inner = '<polygon points="32,12 52,32 32,52 12,32" fill="rgba(0,0,0,0.16)" stroke="#140e04" stroke-width="2.4" class="glass-beacon"/>' +
        '<text x="32" y="39" text-anchor="middle" fill="#140e04" font-size="22" font-weight="700" font-family="ui-monospace,Menlo,monospace">' +
        (s.pending && s.pending.kind === 'question' ? '?' : '!') + '</text>';
    } else if (isErr) {
      inner = '<circle cx="32" cy="32" r="18" fill="rgba(255,107,107,0.14)" stroke="#ff6b6b" stroke-width="2" class="glass-pulse"/>' +
        '<path d="M24 24 L40 40 M40 24 L24 40" stroke="#ff6b6b" stroke-width="2.8" stroke-linecap="round"/>';
    } else if (isUnseen) {
      inner = '<polygon points="32,13 49,32 32,51 15,32" fill="rgba(95,211,154,0.16)" stroke="#5fd39a" stroke-width="2" class="glass-pulse"/>' +
        '<path d="M24 32 L30 38 L41 25" fill="none" stroke="#5fd39a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>';
    } else {
      var act = s.activity || (s.status === 'working' ? 'thinking' : 'idle');
      var ringCls = s.status === 'working' ? 'glass-pulse' : 'glass-breathe';
      inner = '<circle cx="32" cy="32" r="18" fill="rgba(255,255,255,0.03)" stroke="' + esc(col) + '" stroke-width="1.6" stroke-opacity="0.75" class="' + ringCls + '"/>';
      if (act === 'editing') {
        inner += '<path d="M23 39 L37 25 M34 22 L40 28 M21 41 L25 40 L22 37 Z" fill="none" stroke="' + esc(col) + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
      } else if (act === 'running') {
        inner += '<path d="M22 26 L29 32 L22 38 M32 38 L42 38" fill="none" stroke="' + esc(col) + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
      } else if (act === 'searching') {
        inner += '<circle cx="30" cy="30" r="7" fill="none" stroke="' + esc(col) + '" stroke-width="2.2"/>' +
          '<path d="M35 35 L42 42" stroke="' + esc(col) + '" stroke-width="2.4" stroke-linecap="round"/>';
      } else if (act === 'reading') {
        inner += '<path d="M22 25 H31 V40 H22 Z M33 25 H42 V40 H33 Z" fill="none" stroke="' + esc(col) + '" stroke-width="1.8" stroke-linejoin="round"/>';
      } else if (act === 'planning') {
        inner += '<path d="M23 26 H41 M23 32 H37 M23 38 H33" stroke="' + esc(col) + '" stroke-width="2.2" stroke-linecap="round"/>';
      } else if (act === 'delegating') {
        inner += '<circle cx="32" cy="32" r="5" fill="' + esc(col) + '"/>' +
          '<g class="glass-spin"><circle cx="21" cy="24" r="3" fill="#b79cff"/><circle cx="43" cy="24" r="3" fill="#b79cff"/>' +
          '<circle cx="32" cy="44" r="3" fill="#b79cff"/></g>';
      } else if (act === 'compacting') {
        inner += '<path d="M20 32 H28 M25 28 L29 32 L25 36 M44 32 H36 M39 28 L35 32 L39 36" fill="none" stroke="#ffc861" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="glass-pulse"/>';
      } else if (act === 'thinking') {
        inner += '<circle cx="32" cy="32" r="10" fill="none" stroke="' + esc(col) + '" stroke-width="2" stroke-dasharray="14 8" class="glass-spin"/>' +
          '<circle cx="32" cy="32" r="3.5" fill="' + esc(col) + '" class="glass-pulse"/>';
      } else {
        inner += '<circle cx="32" cy="32" r="9" fill="none" stroke="' + esc(col) + '" stroke-width="1.6" stroke-dasharray="8 6" class="glass-spin-slow"/>' +
          '<circle cx="32" cy="32" r="3" fill="' + esc(col) + '" fill-opacity="0.7"/>';
      }
    }

    return '<svg class="glass-svg" viewBox="0 0 64 64" aria-hidden="true">' +
      '<circle cx="32" cy="32" r="' + r + '" fill="none" stroke="' + trackCol + '" stroke-width="3"/>' +
      (pct > 0 ? '<circle cx="32" cy="32" r="' + r + '" fill="none" stroke="' + esc(ringCol) + '" stroke-width="3" stroke-linecap="round" stroke-dasharray="' + dash + ' ' + C + '" transform="rotate(-90 32 32)"/>' : '') +
      inner + '</svg>';
  }
  var PALETTE_CLI = ['#7cc4ff', '#5fd39a', '#ffc861', '#e7926a', '#b79cff', '#ff7b9c', '#56d6d6', '#a9dc76'];
  var SHAPES_CLI = ['●', '■', '▲', '◆', '⬟', '★'];
  function clientIdentity(key) {
    var s = String(key || 'agent'), h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return { color: PALETTE_CLI[h % PALETTE_CLI.length], shape: SHAPES_CLI[(h >>> 8) % SHAPES_CLI.length], key: s };
  }
  function tileSubtitle(s) {
    if (s.status === 'attention') {
      if (s.pending && s.pending.kind === 'question') return s.pending.detail || 'needs answer';
      return s.pending ? ('allow ' + s.pending.tool + '?') : 'needs you';
    }
    if (s.status === 'error') return s.message || 'error';
    if (s.status === 'done' && s.unseen) return 'finished · unseen' + (s.contextPct != null ? ' · ' + s.contextPct + '% ctx' : '');
    if (s.passive && s.status === 'idle') return ago(s.updatedAt) + (s.contextPct != null ? ' · ' + s.contextPct + '% ctx' : '');
    var act = s.activity || (s.status === 'working' ? 'working' : s.status);
    return act + (s.contextPct != null ? ' · ' + s.contextPct + '% ctx' : '');
  }
  function renderNeedsYou(a, settings, tokens) {
    var list = ((a && a.needsYou) || []).slice();
    var counts = (a && a.counts) || {};
    var away = settings && settings.away;
    var scopeNote = !canAct() ? ' · view-only' : '';

    // Build fixed-slot map: hooked sessions keep their server-assigned slots,
    // and recent log sessions fill open slots so the deck always shows live agents.
    var bySlot = {};
    var hookedKeys = {};
    var seenLogIds = {};
    var maxSlot = -1;
    list.forEach(function (s) {
      var sl = s.slot != null ? s.slot : 0;
      bySlot[sl] = s;
      hookedKeys[s.source + '|' + (s.project || '')] = true;
      if (sl > maxSlot) maxSlot = sl;
    });
    var gridSize = Math.max(mode === 'tv' ? 8 : 6, maxSlot + 1);
    var logList = (tokens && tokens.sessions) || [];
    var nextFree = 0;
    logList.forEach(function (p) {
      var hkey = p.source + '|' + (p.project || '');
      if (hookedKeys[hkey] || seenLogIds[p.id]) return;
      while (bySlot[nextFree]) nextFree++;
      if (nextFree >= gridSize) return;
      seenLogIds[p.id] = true;
      var active = p.sessionState ? (p.sessionState === 'working') : (Date.now() - p.lastActive < 90000);
      var shortId = String(p.id || '').split(':').pop().slice(0, 6);
      var proj = p.title || p.project || SRC_LABEL[p.source] || p.source;
      if (!p.title && p.source === 'antigravity' && proj === 'Antigravity' && shortId) proj = 'Antigravity · ' + shortId;
      var s = {
        id: 'log:' + p.id, source: p.source, project: proj, cwd: p.cwd,
        slot: nextFree, status: active ? 'working' : 'idle', activity: active ? 'thinking' : null,
        passive: true, updatedAt: p.lastActive, identity: clientIdentity(p.cwd || p.id || proj),
        model: p.model, tokens: p.tokens != null ? p.tokens : p.tokensToday,
        cost: p.cost, turns: p.turns, contextPct: p.contextPct, lastPrompt: p.lastPrompt,
        message: (active ? 'Active now' : 'Last active ' + ago(p.lastActive)) +
          (p.model ? ' · ' + shortModel(p.model) : ''),
      };
      bySlot[nextFree] = s;
      list.push(s);
      if (nextFree > maxSlot) maxSlot = nextFree;
    });

    var askN = list.filter(function (s) { return s.status === 'attention'; }).length;
    var wrkN = list.filter(function (s) { return s.status === 'working'; }).length;
    var unsN = list.filter(function (s) { return s.status === 'done' && s.unseen; }).length;
    var h = '<div class="card agents needs-page"><div class="label">Agent deck' +
      '<span class="meta">' + askN + ' asking · ' + wrkN + ' working' +
      (unsN ? ' · ' + unsN + ' unseen' : '') +
      (list.length ? ' · ' + list.length + ' total' : '') + scopeNote + '</span></div>';
    if (canAct()) {
      h += '<div class="agent-bar"><button class="toggle' + (away ? ' on' : '') + '" data-setting="away">' +
        '<span class="knob"></span>Away mode</button>' + renderAgentFilterBar() + '</div>';
    } else {
      h += '<div class="agent-bar">' + renderAgentFilterBar() + '</div>';
    }
    h += renderLostBanner(a);
    if (!list.length) {
      h += '<div class="muted">All clear — no agents waiting, working, or unseen.</div>';
      return h + '</div>';
    }

    var selected = null;
    if (state.selectedTile) {
      selected = list.filter(function (x) { return x.id === state.selectedTile; })[0] || null;
    }
    if (!selected && canAct() && mode !== 'tv') {
      selected = list.filter(function (x) { return x.status === 'attention' && x.pending; })[0] || null;
    }

    var DECK_SRC = { claude: 'CLAUDE', codex: 'CODEX', antigravity: 'AGY', cursor: 'CURSOR', grok: 'GROK' };
    function deckTitle(s) {
      var p = String(s.project || 'Session');
      if (s.source === 'antigravity') {
        if (s.lastPrompt) return s.lastPrompt.length > 26 ? s.lastPrompt.slice(0, 25) + '…' : s.lastPrompt;
        return p.replace(/^Antigravity\s*·\s*/i, '#');
      }
      return p;
    }
    function deckMetrics(s) {
      var parts = [];
      if (s.contextPct != null) parts.push(s.contextPct + '%');
      if (s.cost != null && s.cost > 0) parts.push(money(s.cost, 'USD'));
      else if (s.turns) parts.push(s.turns + 't');
      return parts.join(' · ');
    }

    var pins = pinnedAgentIds();
    var filteredList = list.filter(matchesAgentFilter).sort(function (x, y) {
      var px = pins.indexOf(x.id) >= 0 ? 0 : 1, py = pins.indexOf(y.id) >= 0 ? 0 : 1;
      return (px - py) || ((x.slot || 0) - (y.slot || 0));
    });
    h += '<div class="lens-grid">';
    var displayCount = state.agentFilter && state.agentFilter !== 'all' ? filteredList.length : gridSize;
    for (var slot = 0; slot < displayCount; slot++) {
      var s = (state.agentFilter && state.agentFilter !== 'all') || pins.length ? filteredList[slot] : bySlot[slot];
      if (!s) {
        h += '<div class="lens-tile empty"><span class="slot-tag">#' + (slot + 1) + '</span></div>';
        continue;
      }
      var isSel = selected && selected.id === s.id;
      var cls = 'lens-tile st-' + s.status +
        (s.status === 'done' && s.unseen ? ' unseen' : '') +
        (s.leaving ? ' leaving' : '') +
        (isSel ? ' sel' : '');
      var metaLine = deckMetrics(s);
      h += '<button type="button" class="' + cls + '" data-tile-select="' + esc(s.id) + '">' +
        '<div class="lens-top">' +
        (s.subagents ? '<span class="sub-pill">+' + s.subagents + ' sub</span>' : '<span class="lens-src ' + esc(s.source) + '">' + esc(DECK_SRC[s.source] || s.source) + '</span>') +
        '<span class="slot-tag">#' + (slot + 1) + '</span>' +
        '</div>' +
        '<div class="lens-mid">' + renderGlassGlyph(s) + '</div>' +
        '<div class="lens-foot">' +
        '<div class="lens-name">' + esc(deckTitle(s)) + '</div>' +
        '<div class="lens-sub">' + esc(s.status === 'working' ? (s.activity || 'Working') : (s.status === 'attention' ? 'Needs you' : ago(s.updatedAt))) + '</div>' +
        (metaLine ? '<div class="lens-meta">' + esc(metaLine) + '</div>' : '') +
        '</div>' +
        '</button>';
    }
    h += '</div>';

    // Detail & action drawer for the selected tile (kept compact below the grid).
    if (selected) {
      h += '<div class="lens-drawer st-' + selected.status + '">' +
        '<div class="agent-top">' + renderProjectMark(selected) +
        '<span class="aname">' + esc(selected.project) + '</span>' +
        '<span class="badge ' + esc(selected.source) + '">' + esc(SRC_LABEL[selected.source] || selected.source) + '</span>' +
        renderActivityBadge(selected) +
        '<span class="aago">' + ago(selected.updatedAt) + '</span>' +
        '</div>';
      if (selected.lastPrompt) h += '<div class="aprompt">“' + esc(selected.lastPrompt) + '”</div>';
      if (selected.message) h += '<div class="amsg">' + esc(selected.message) + '</div>';
      h += renderAgentMeta(selected);
      h += renderSubagents(selected);
      h += renderPending(selected, away);
      h += renderPromptQueue(selected);
      h += renderAgentActions(selected);
      h += '</div>';
    }
    return h + '</div>';
  }
  function mergeSessions(a, tokens) {
    var live = ((a && a.sessions) || []).slice();
    var hooked = {};
    var seenId = {};
    live.forEach(function (s) { hooked[s.source + '|' + (s.project || '')] = true; });
    ((tokens && tokens.sessions) || []).forEach(function (p) {
      var key = p.source + '|' + (p.project || '');
      if (hooked[key] || seenId[p.id]) return;
      seenId[p.id] = true;
      var active = p.sessionState ? (p.sessionState === 'working') : (Date.now() - p.lastActive < 90000);
      var shortId = String(p.id || '').split(':').pop().slice(0, 6);
      var proj = p.title || p.project || SRC_LABEL[p.source] || p.source;
      if (!p.title && p.source === 'antigravity' && proj === 'Antigravity' && shortId) proj = 'Antigravity · ' + shortId;
      live.push({
        id: 'log:' + p.id, source: p.source, project: proj, title: p.title || null, cwd: p.cwd,
        status: active ? 'working' : 'idle', passive: true, updatedAt: p.lastActive,
        identity: clientIdentity(p.cwd || p.id || proj),
        model: p.model, tokens: p.tokens != null ? p.tokens : p.tokensToday, cost: p.cost, turns: p.turns, contextPct: p.contextPct, lastPrompt: p.lastPrompt, lastAssistant: p.lastAssistant || null,
        message: (!active && p.lastAssistant) ? p.lastAssistant
          : ((active ? 'Active now' : 'Last active ' + ago(p.lastActive)) +
            (p.tokensToday ? ' · ' + fmt(p.tokensToday) + ' tokens today' : (p.turns ? ' · ' + p.turns + ' turns' : '')) +
            (p.model ? ' · ' + shortModel(p.model) : '')),
      });
    });
    return live;
  }
  function agentsActive(d) {
    if (!d) return false;
    var c = d.agents && d.agents.counts;
    if (c && (c.attention || c.working || c.unseen || c.error)) return true;
    return ((d.tokens && d.tokens.sessions) || []).some(function (p) { return Date.now() - p.lastActive < 10 * 60000; });
  }
  function needsActive(d) {
    if (!d) return false;
    if (d.agents && d.agents.needsYou && d.agents.needsYou.length) return true;
    return !!((d.tokens && d.tokens.sessions) || []).length;
  }

  function renderAgents(a, settings, tokens) {
    var sessions = mergeSessions(a, tokens);
    var workingN = sessions.filter(function (s) { return s.status === 'working'; }).length;
    var waitingN = sessions.filter(function (s) { return s.status === 'attention'; }).length;
    var unseenN = sessions.filter(function (s) { return s.status === 'done' && s.unseen; }).length;
    var away = settings && settings.away;
    var h = '<div class="card agents"><div class="label">Agents' +
      '<span class="meta">' + workingN + ' working · ' + waitingN + ' waiting' +
      (unseenN ? ' · ' + unseenN + ' unseen' : '') + '</span></div>';
    h += '<div class="agent-bar"><button class="toggle' + (away ? ' on' : '') + '" data-setting="away">' +
      '<span class="knob"></span>Away mode</button>' + renderAgentFilterBar() + '</div>';
    if (away) h += '<div class="away-note">Permission requests wait here for up to ' + settings.approveWaitSec + 's before falling back to the terminal.</div>';
    if (!sessions.length) {
      h += '<div class="muted">No agent activity in the last 12 hours.</div>';
      return h + '</div>';
    }
    var hooked = ((a && a.sessions) || []).length > 0;
    var pins2 = pinnedAgentIds();
    var visSessions = sessions.filter(matchesAgentFilter).sort(function (x, y) {
      var px = pins2.indexOf(x.id) >= 0 ? 0 : 1, py = pins2.indexOf(y.id) >= 0 ? 0 : 1;
      return px - py;
    });
    // Compact 2-column Sessions overview — tap any session to focus/open it on the Mac.
    var glyphs = { claude: '✳', codex: '◎', antigravity: '◈' };
    h += '<div class="sess-grid">';
    visSessions.slice(0, 8).forEach(function (s) {
      var isWait = s.status === 'attention';
      var isWork = s.status === 'working';
      var rightTxt = isWait ? ('waiting · ' + ago(s.updatedAt)) : ago(s.updatedAt);
      var tag = canAct() ? 'button' : 'div';
      var openAttr = canAct() ? ' type="button" data-agent-open="' + esc(s.id) + '|app" title="Tap to open on Mac"' : '';
      h += '<' + tag + ' class="sess-pill st-' + esc(s.status) + '"' + openAttr + '>' +
        '<span class="sdot"></span>' +
        '<span class="sglyph ' + esc(s.source) + '">' + (glyphs[s.source] || '●') + '</span>' +
        '<span class="sname">' + esc(s.project) + '</span>' +
        '<span class="stime' + (isWait ? ' warn' : (isWork ? ' live' : '')) + '">' + esc(rightTxt) + '</span>' +
        '</' + tag + '>';
    });
    h += '</div>';
    h += '<div class="agent-list">';
    var maxAg = (state.expandedPage === 'agents') ? 12 : (mode === 'tv' ? 5 : 8);
    visSessions.slice(0, maxAg).forEach(function (s) {
      var ucls = s.status === 'done' && s.unseen ? ' unseen' : '';
      var dispTitle = s.title && s.title !== s.project ? (s.title + ' · ' + s.project) : s.project;
      h += '<div class="agent st-' + s.status + ucls + '"><div class="agent-top">' + renderProjectMark(s) +
        '<span class="aname">' + esc(dispTitle) + '</span><span class="badge ' + s.source + '">' + (SRC_LABEL[s.source] || s.source) + '</span>' +
        renderActivityBadge(s) +
        (s.subagents ? '<span class="sub-pill">+' + s.subagents + ' sub</span>' : '') +
        '<span class="aago">' + esc(STATUS_LABEL[s.status] || s.status) + ' · ' + ago(s.updatedAt) + '</span></div>';
      if (s.lastPrompt) h += '<div class="aprompt">“' + esc(s.lastPrompt) + '”</div>';
      h += '<div class="amsg">' + esc(s.message) + '</div>';
      h += renderAgentMeta(s);
      h += renderSubagents(s);
      h += renderPending(s, away);
      h += renderPromptQueue(s);
      h += renderAgentActions(s);
      h += '</div>';
    });
    h += '</div>';
    if (!hooked) h += '<div class="sh">From logs. Run <code>npm run install-hooks</code> where Spareglass runs for "needs you" alerts and Away mode.</div>';
    return h + '</div>';
  }

  // ---------- page: macro ----------
  function appGlyph(name) {
    var n = String(name || '').toLowerCase();
    if (/iterm|terminal/.test(n)) return { icon: ctrlSvg('m-term'), color: 'gray' };
    if (/chrome|safari|firefox|arc|opera|tor/.test(n)) return { icon: ctrlSvg('m-chrome'), color: 'blue' };
    if (/spotify|music|vlc/.test(n)) return { icon: ctrlSvg('play-pause'), color: 'green' };
    if (/activity monitor/.test(n)) return { icon: ctrlSvg('activity-monitor'), color: 'blue' };
    if (/claude/.test(n)) return { icon: '<span class="kicon">✳</span>', color: 'amber' };
    if (/antigravity/.test(n)) return { icon: '<span class="kicon">△</span>', color: 'blue' };
    if (/cursor|code|zed|xcode/.test(n)) return { icon: '<span class="kicon">&lt;/&gt;</span>', color: 'violet' };
    if (/figma|blender|pencil/.test(n)) return { icon: '<span class="kicon">◈</span>', color: 'violet' };
    if (/slack|whatsapp|telegram|zoom|messages|mail/.test(n)) return { icon: '<span class="kicon">◎</span>', color: 'green' };
    if (/obsidian|notes|pages|clickup/.test(n)) return { icon: '<span class="kicon">▤</span>', color: 'amber' };
    if (/docker|postman|github/.test(n)) return { icon: '<span class="kicon">⬡</span>', color: 'blue' };
    if (/ikuna/.test(n)) return { icon: '<span class="kicon">◑</span>', color: 'blue' };
    var ch = String(name || '?').trim().charAt(0).toUpperCase() || '?';
    return { icon: '<span class="kicon kinit">' + esc(ch) + '</span>', color: '' };
  }

  function renderMacro(pages) {
    pages = pages || [];
    var s = (state.data && state.data.settings) || {};
    var pinned = Array.isArray(s.pinnedApps) ? s.pinnedApps : null;
    var isMac = state.data && state.data.system && state.data.system.platformId === 'darwin';
    if (!pages.length && !pinned) return '<div class="card"><div class="label">Macro pad</div><div class="muted">Add macro pages in config.json.</div></div>';
    if (state.macroPage >= pages.length) state.macroPage = 0;
    var cur = pages[state.macroPage];
    var isAppsPage = cur && /^apps$/i.test(cur.name || '');
    var isMediaPage = cur && /^media$/i.test(cur.name || '');
    var h = '<div class="card macro"><div class="tabs">';
    pages.forEach(function (p, i) {
      h += '<button class="tab' + (i === state.macroPage ? ' on' : '') + '" data-macro-page="' + i + '">' + esc(p.name) + '</button>';
    });
    if (isAppsPage && isMac && isAdmin()) {
      h += '<button class="tab tab-add" data-open-apps="1" title="Customize pinned Mac apps">+ Apps</button>';
    }
    h += '</div>';
    if (isMediaPage) {
      return h + renderMediaDeck(state.data && state.data.system, isMac) + '</div>';
    }
    h += '<div class="pad">';
    if (isAppsPage && pinned && pinned.length) {
      pinned.forEach(function (appName) {
        var g = appGlyph(appName);
        h += '<button class="key ' + g.color + '" data-open-app="' + esc(appName) + '">' +
          g.icon + '<span class="klabel">' + esc(appName) + '</span></button>';
      });
    } else if (cur) {
      cur.buttons.forEach(function (b) {
        var note = b.unsupported ? '<span class="knote">' + esc(b.unsupported) + '</span>' : '';
        var ico = ctrlSvg(b.id) || (b.icon ? '<span class="kicon">' + esc(b.icon) + '</span>' : '');
        h += '<button class="key ' + esc(b.color || '') + (b.unsupported ? ' off' : '') + '"' +
          (b.unsupported ? ' disabled title="' + esc(b.unsupported) + '"' : '') + ' data-action="' + esc(b.id) + '">' +
          ico +
          '<span class="klabel">' + esc(b.label) + note + '</span></button>';
      });
    }
    return h + '</div></div>';
  }

  function renderAppPickerSheet() {
    var s = (state.data && state.data.settings) || {};
    var pinned = Array.isArray(s.pinnedApps) ? s.pinnedApps : [];
    var pinnedMap = {};
    pinned.forEach(function (a) { pinnedMap[a] = true; });
    var h = '<div class="sheet-inner detail-sheet"><div class="sheet-head"><span>App Launcher · Customize</span>' +
      '<div class="sheet-actions">' +
      (pinned.length ? '<button class="btn small" data-app-reset="1">Reset default</button>' : '') +
      '<button class="btn small" data-close-sheet="1">Done</button></div></div>';
    h += '<div class="sh" style="margin-bottom:10px">Tap any installed Mac app to pin or unpin it on the <b>Apps</b> tab (' + pinned.length + ' / 24 pinned).</div>';
    h += '<input class="app-search" type="search" placeholder="Filter installed apps…" value="' + esc(state.appFilter || '') + '" data-app-filter="1" />';
    if (state.installedApps === null) {
      h += '<div class="muted" style="margin-top:12px">Scanning /Applications…</div>';
    } else if (!state.installedApps.length) {
      h += '<div class="muted" style="margin-top:12px">No installed apps found (macOS only).</div>';
    } else {
      var q = String(state.appFilter || '').toLowerCase().trim();
      var list = state.installedApps.filter(function (a) { return !q || a.toLowerCase().indexOf(q) >= 0; });
      list.sort(function (a, b) {
        var pa = pinnedMap[a] ? 0 : 1, pb = pinnedMap[b] ? 0 : 1;
        return (pa - pb) || a.localeCompare(b);
      });
      h += '<div class="schips app-chips">';
      list.forEach(function (a) {
        h += '<button class="schip' + (pinnedMap[a] ? ' on' : '') + '" data-app-toggle="' + esc(a) + '">' + esc(a) + '</button>';
      });
      if (!list.length) h += '<div class="muted">No apps match "' + esc(q) + '".</div>';
      h += '</div>';
    }
    h += '</div>';
    $('sheet').innerHTML = h;
    $('sheet').hidden = false;
  }

  // ---------- page: focus ----------
  var FOCUS = {
    deep: { word: 'Deep focus', color: '#7cc4ff' },
    drifting: { word: 'Drifting', color: '#ffc861' },
    working: { word: 'Working', color: '#5fd39a' },
    break: { word: 'On a break', color: '#b79cff' },
    away: { word: 'Away', color: '#7d8794' },
  };
  var CAT_COLORS = { development: '#7cc4ff', productivity: '#5fd39a', browse: '#56606c', communication: '#b79cff', entertainment: '#ff7a7a', social: '#ff7a7a', design: '#e7926a' };

  function ring(f, size, withText) {
    var r = 46, c = 2 * Math.PI * r;
    var sh = f.shield, blk = f.block;
    var frac = 1, txt = '', sub = '';
    if (sh && withText === 'today') {
      frac = Math.max(0, Math.min(1, (sh.endsAt - Date.now()) / (sh.endsAt - sh.startedAt)));
      txt = dur(f.deepTodaySec || 0); sub = 'deep today';
    } else if (sh) {
      frac = Math.max(0, Math.min(1, (sh.endsAt - Date.now()) / (sh.endsAt - sh.startedAt)));
      txt = '<tspan data-countdown="' + sh.endsAt + '">' + mmss(sh.endsAt - Date.now()) + '</tspan>'; sub = 'left';
    } else if (blk) {
      var el = Date.now() - blk.since;
      frac = Math.min(1, el / (90 * 60000));
      txt = dur(el / 1000); sub = 'in block';
    } else {
      frac = Math.min(1, (f.deepTodaySec || 0) / (f.goalSec || 1));
      txt = Math.round(frac * 100) + '%'; sub = 'of goal';
    }
    var col = (FOCUS[f.state] || FOCUS.away).color;
    var h = '<svg class="ring" width="' + size + '" height="' + size + '" viewBox="0 0 100 100">' +
      '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="#1c2026" stroke-width="5"/>' +
      '<circle class="ring-arc" cx="50" cy="50" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="5" stroke-linecap="round"' +
      ' stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - frac)).toFixed(1) + '" transform="rotate(-90 50 50)"' +
      (sh ? ' data-ring-start="' + sh.startedAt + '" data-ring-end="' + sh.endsAt + '" data-ring-c="' + c.toFixed(1) + '"' : '') + '/>';
    if (withText !== false) {
      h += '<text x="50" y="52" text-anchor="middle" class="ring-t">' + txt + '</text>' +
        '<text x="50" y="66" text-anchor="middle" class="ring-s">' + sub + '</text>';
    }
    return h + '</svg>';
  }

  function timeline(f) {
    var items = f.timeline || [];
    var now = Date.now();
    var d = new Date(now); d.setHours(7, 0, 0, 0);
    var start = Math.min(d.getTime(), items.length ? items[0].start : now);
    var span = Math.max(1, now - start);
    var h = '<div class="tl">';
    items.forEach(function (w) {
      var l = (w.start - start) / span * 100, wd = Math.max(0.4, (w.end - w.start) / span * 100);
      h += '<i style="left:' + l.toFixed(2) + '%;width:' + wd.toFixed(2) + '%;background:' + (CAT_COLORS[w.category] || '#3a424d') + '"></i>';
    });
    (f.blocks || []).forEach(function (b) {
      var l = (b.start - start) / span * 100, wd = Math.max(0.4, (b.end - b.start) / span * 100);
      h += '<b style="left:' + l.toFixed(2) + '%;width:' + wd.toFixed(2) + '%"></b>';
    });
    return h + '</div><div class="spark-caption"><span>' + hm(start) + '</span><span>deep work underlined</span><span>now</span></div>';
  }

  function focusButtons(f) {
    var on = f && f.shield;
    return '<div class="actions">' + (on ? '<button class="btn" data-focus-stop="1">End focus</button>' :
      '<button class="btn" data-focus-start="15">15m</button><button class="btn" data-focus-start="25">25m</button>' +
      '<button class="btn" data-focus-start="50">50m</button><button class="btn" data-focus-start="90">90m</button>') + '</div>';
  }

  function renderFocusWeekChart(week) {
    if (!week || !week.length) return '';
    var W = 340, H = 136, padL = 8, padR = 8, padT = 18, padB = 22;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var maxSec = 3600;
    week.forEach(function (d) { if (d.activeSec > maxSec) maxSec = d.activeSec; });
    var step = plotW / week.length;
    var bw = Math.min(28, step * 0.56);
    var bars = '', pts = [], labels = '';
    week.forEach(function (d, i) {
      var cx = padL + step * i + step / 2;
      var bx = cx - bw / 2;
      var ah = Math.max(2, (d.activeSec / maxSec) * plotH);
      var dh = Math.max(d.deepSec ? 2 : 0, (d.deepSec / maxSec) * plotH);
      var isToday = i === week.length - 1;
      bars += '<rect x="' + bx.toFixed(1) + '" y="' + (padT + plotH - ah).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + ah.toFixed(1) + '" rx="4" fill="rgba(255,255,255,.11)"/>';
      if (dh > 0) {
        bars += '<rect x="' + bx.toFixed(1) + '" y="' + (padT + plotH - dh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + dh.toFixed(1) + '" rx="4" fill="' + (isToday ? '#5fd39a' : '#7cc4ff') + '" opacity="' + (isToday ? '.95' : '.75') + '"/>';
      }
      if (d.focusScore != null) {
        var sy = padT + plotH - (Math.max(0, Math.min(100, d.focusScore)) / 100) * plotH;
        pts.push(cx.toFixed(1) + ',' + sy.toFixed(1));
        labels += '<text x="' + cx.toFixed(1) + '" y="' + Math.max(11, sy - 6).toFixed(1) + '" text-anchor="middle" class="fk-cval">' + d.focusScore + '</text>';
      }
      labels += '<text x="' + cx.toFixed(1) + '" y="' + (H - 5) + '" text-anchor="middle" class="fk-clbl' + (isToday ? ' on' : '') + '">' + esc(isToday ? 'Today' : d.label) + '</text>';
    });
    var line = pts.length > 1 ? '<polyline fill="none" stroke="#ffc861" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' + pts.join(' ') + '"/>' : '';
    var dots = pts.map(function (pt) {
      var xy = pt.split(',');
      return '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="3" fill="#ffc861"/>';
    }).join('');
    return '<div class="fk-panel fk-chart-panel"><div class="fk-ptitle">7-Day Deep Work &amp; Focus Score' +
      '<span class="fk-leg"><i style="background:#5fd39a"></i>Deep <i style="background:rgba(255,255,255,.22)"></i>Active <i style="background:#ffc861"></i>Score</span></div>' +
      '<svg class="fk-svg" viewBox="0 0 ' + W + ' ' + H + '">' + bars + line + dots + labels + '</svg></div>';
  }

  function renderCategoryDonut(cats, totalSec) {
    if (!cats || !cats.length) return '';
    var r = 36, C = 2 * Math.PI * r, off = 0, segs = '';
    cats.slice(0, 5).forEach(function (c) {
      var frac = Math.max(0.01, (c.pct || 0) / 100);
      var len = frac * C;
      var col = CAT_COLORS[c.category] || '#7d8794';
      segs += '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="11" stroke-dasharray="' + len.toFixed(1) + ' ' + C.toFixed(1) + '" stroke-dashoffset="' + (-off).toFixed(1) + '" transform="rotate(-90 50 50)"/>';
      off += len;
    });
    return '<svg class="fk-donut" viewBox="0 0 100 100">' +
      '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="11"/>' +
      segs +
      '<text x="50" y="53" text-anchor="middle" class="fk-dt">' + dur(totalSec) + '</text>' +
      '<text x="50" y="64" text-anchor="middle" class="fk-ds">active</text>' +
      '</svg>';
  }

  function smoothPath(pts) {
    if (!pts.length) return '';
    if (pts.length === 1) return 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
    var d = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)];
      var p1 = pts[i];
      var p2 = pts[i + 1];
      var p3 = pts[Math.min(pts.length - 1, i + 2)];
      var c1x = p1[0] + (p2[0] - p0[0]) / 6;
      var c1y = p1[1] + (p2[1] - p0[1]) / 6;
      var c2x = p2[0] - (p3[0] - p1[0]) / 6;
      var c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ' C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
    }
    return d;
  }

  function renderPerfChart(f) {
    var b = f.perfBuckets || [];
    if (b.length < 2) return '';
    var W = 820, H = 200, padL = 34, padR = 14, padT = 16, padB = 26;
    var plotW = W - padL - padR, plotH = H - padT - padB, baseY = padT + plotH;
    var maxSw = 10;
    b.forEach(function (x) { if (x.switches > maxSw) maxSw = x.switches; });
    maxSw = Math.ceil(maxSw / 5) * 5;
    var swPts = [], actPts = [];
    b.forEach(function (x, i) {
      var px = padL + (i / (b.length - 1)) * plotW;
      var sy = baseY - (Math.min(maxSw, x.switches) / maxSw) * plotH;
      var ay = baseY - (Math.min(100, x.activePct) / 100) * plotH;
      swPts.push([px, sy]);
      actPts.push([px, ay]);
    });
    var grid = '';
    [0, 0.33, 0.66, 1].forEach(function (fr) {
      var gy = baseY - fr * plotH;
      var val = Math.round(fr * maxSw);
      grid += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" stroke="rgba(255,255,255,.07)" stroke-dasharray="3 4"/>' +
        '<text x="' + (padL - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" class="fk-axis">' + val + '</text>';
    });
    var xLabels = '';
    var labelStep = Math.max(1, Math.round(b.length / 8));
    b.forEach(function (x, i) {
      if (i % labelStep !== 0 && i !== b.length - 1) return;
      var px = padL + (i / (b.length - 1)) * plotW;
      xLabels += '<text x="' + px.toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" class="fk-axis">' + (i === b.length - 1 ? 'now' : hm(x.ts)) + '</text>';
    });
    var swLine = smoothPath(swPts);
    var actLine = smoothPath(actPts);
    var swArea = swLine + ' L' + swPts[swPts.length - 1][0].toFixed(1) + ',' + baseY + ' L' + swPts[0][0].toFixed(1) + ',' + baseY + ' Z';
    var actArea = actLine + ' L' + actPts[actPts.length - 1][0].toFixed(1) + ',' + baseY + ' L' + actPts[0][0].toFixed(1) + ',' + baseY + ' Z';
    var avgLine = '';
    if (f.avgSwitches15 > 0) {
      var avY = baseY - (Math.min(maxSw, f.avgSwitches15) / maxSw) * plotH;
      avgLine = '<line x1="' + padL + '" y1="' + avY.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + avY.toFixed(1) + '" stroke="rgba(255,107,107,.45)" stroke-dasharray="4 4"/>' +
        '<text x="' + (W - padR - 4) + '" y="' + Math.max(12, avY - 5).toFixed(1) + '" text-anchor="end" class="fk-avg-tag">' + f.avgSwitches15 + ' avg / 15m</text>';
    }
    var swTotal = f.switchesToday != null ? f.switchesToday : f.switches15;
    return '<div class="fk-perf-card"><div class="fk-perf-head">' +
      '<div><div class="fk-perf-title">Performance Overview</div>' +
      '<div class="fk-perf-sub"><span class="fk-dot-r"></span><b>' + swTotal + '</b> context shifts' +
      ' &nbsp;·&nbsp; <span class="fk-dot-b"></span><b>' + dur(f.activeTodaySec) + '</b> active today</div></div>' +
      '<div class="fk-perf-note">15-min trend · switches (red) &amp; activity (blue)</div></div>' +
      '<svg class="fk-perf-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
      '<defs>' +
      '<linearGradient id="sgAct" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3b82f6" stop-opacity=".34"/><stop offset="100%" stop-color="#3b82f6" stop-opacity=".02"/></linearGradient>' +
      '<linearGradient id="sgSw" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ff5c5c" stop-opacity=".32"/><stop offset="100%" stop-color="#ff5c5c" stop-opacity=".02"/></linearGradient>' +
      '</defs>' +
      grid +
      '<path d="' + actArea + '" fill="url(#sgAct)"/>' +
      '<path d="' + swArea + '" fill="url(#sgSw)"/>' +
      '<path d="' + actLine + '" fill="none" stroke="#4f9cff" stroke-width="2.4" stroke-linecap="round"/>' +
      '<path d="' + swLine + '" fill="none" stroke="#ff5c5c" stroke-width="2.4" stroke-linecap="round"/>' +
      avgLine + xLabels +
      '</svg></div>';
  }

  function renderFocus(fs) {
    var h = '<div class="card focus"><div class="label">Focus · Ikuna<span class="meta">' +
      (fs && fs.focus && fs.focus.blockCount ? fs.focus.blockCount + ' deep blocks today' : 'Productivity & time') + '</span></div>';
    if (!fs || (!fs.focus && fs.error)) {
      return h + '<div class="muted">' + esc(fs && fs.error ? fs.error : 'Waiting for Ikuna…') + '</div>' + focusButtons(null) + '</div>';
    }
    var f = fs.focus;
    if (!f) return h + '<div class="muted">Waiting for Ikuna…</div></div>';
    var st = FOCUS[f.state] || FOCUS.away;
    var pct = Math.min(100, f.deepTodaySec / (f.goalSec || 1) * 100);
    var shieldOn = !!(f && f.shield);

    // 1. Bold, scannable KPI strip (Focus Score, Deep Work, Context Switches, Active & Breaks)
    var scoreCol = f.focusScore != null ? (f.focusScore >= 75 ? 'var(--good)' : (f.focusScore >= 50 ? 'var(--warn)' : 'var(--bad)')) : 'var(--text)';
    var swVal = f.switchesToday != null ? f.switchesToday : f.switches15;
    var swCol = (f.avg7 && swVal > f.avg7.switches) ? 'var(--bad)' : (swVal > 200 ? 'var(--warn)' : 'var(--text)');
    var scoreDelta = (f.prevDay && f.prevDay.focusScore != null && f.focusScore != null) ? (f.focusScore - f.prevDay.focusScore) : null;
    var scoreSub = scoreDelta != null ? ((scoreDelta >= 0 ? '▲ +' : '▼ ') + scoreDelta + ' vs yesterday') : (f.avg7 ? ('7d avg ' + f.avg7.focusScore) : '');
    var swSub = (f.avgSwitches15 ? (f.avgSwitches15 + '/15m · ') : '') + (f.avg7 ? ('7d avg ' + f.avg7.switches) : 'today');
    var activeSub = f.breakTodaySec ? (dur(f.breakTodaySec) + ' breaks (' + (f.breakCount || 0) + ')') : (f.avg7 ? ('7d avg ' + dur(f.avg7.activeSec)) : '');

    h += '<div class="fk-kpis fk-kpis-lg">' +
      '<div class="fk-kpi fk-kpi-hero"><div class="fk-krow">' + ring(f, 76) +
      '<div class="fk-kmeta"><div class="fk-klbl">' + esc(st.word) + '</div>' +
      '<div class="fk-kval-lg" style="color:' + st.color + '">' + dur(f.deepTodaySec) + '</div>' +
      '<div class="fk-ksub">' + Math.round(pct) + '% of ' + dur(f.goalSec) + ' · ' + f.deepPct + '% deep</div></div></div></div>' +
      '<div class="fk-kpi"><div class="fk-klbl">Focus score</div><div class="fk-kval-lg" style="color:' + scoreCol + '">' + (f.focusScore != null ? f.focusScore : '–') + '</div>' +
      (scoreSub ? '<div class="fk-ksub' + (scoreDelta != null ? (scoreDelta >= 0 ? ' goodtxt' : ' badtxt') : '') + '">' + esc(scoreSub) + '</div>' : '') + '</div>' +
      '<div class="fk-kpi"><div class="fk-klbl">Context switches</div><div class="fk-kval-lg" style="color:' + swCol + '">' + swVal + '</div>' +
      '<div class="fk-ksub">' + esc(swSub) + '</div></div>' +
      '<div class="fk-kpi"><div class="fk-klbl">Active time</div><div class="fk-kval-lg">' + dur(f.activeTodaySec) + '</div>' +
      (activeSub ? '<div class="fk-ksub">' + esc(activeSub) + '</div>' : '') + '</div>' +
      '</div>';

    // 2. Hero Full-Width Performance Overview Dual-Area Spline Chart (00:00 -> now)
    h += renderPerfChart(f);

    // 3. Bottom 2-column spacious split: Left = Categories Donut + Top Apps, Right = 7-Day Trend + Focus Shield
    var cats = f.byCategory || [];
    var apps = f.topApps || [];
    h += '<div class="fk-panels">';
    if (cats.length || apps.length) {
      h += '<div class="fk-panel fk-wide"><div class="fk-ptitle">Where time went &amp; Top apps</div><div class="fk-donut-wrap">' +
        renderCategoryDonut(cats, f.activeTodaySec) + '<div class="fk-donut-list">';
      cats.slice(0, 4).forEach(function (c) {
        var col = CAT_COLORS[c.category] || '#7d8794';
        h += '<div class="fk-row"><div class="fk-rhead"><span class="fk-lbl"><i class="fk-dot" style="background:' + col + '"></i>' +
          esc(c.label || c.category) + '</span><span class="fk-val">' + dur(c.seconds) + ' · ' + c.pct + '%</span></div>' +
          '<div class="fk-track"><div class="fk-fill" style="width:' + Math.max(3, c.pct) + '%;background:' + col + '"></div></div></div>';
      });
      if (apps.length) {
        h += '<div class="fk-app-pills">';
        apps.slice(0, 5).forEach(function (a) {
          h += '<span class="fk-apill"><b>' + esc(a.app) + '</b> ' + dur(a.seconds) + '</span>';
        });
        h += '</div>';
      }
      h += '</div></div></div>';
    }
    var weekHtml = renderFocusWeekChart(f.week);
    h += '<div class="fk-col-r">';
    if (weekHtml) h += weekHtml;
    h += '<div class="fk-shield-bar"><div class="fk-sb-info"><div class="fk-ptitle">Focus Shield</div>' +
      '<div class="fk-sb-sub">' + (shieldOn ? ('Ends at ' + hm(f.shield.endsAt) + ' · <span data-countdown="' + f.shield.endsAt + '">' + mmss(f.shield.endsAt - Date.now()) + '</span>') : (f.current ? (esc(f.current.app) + ' · ' + esc(f.current.category)) : 'Start a distraction-free block')) + '</div></div>' +
      '<div class="fk-timers">' + (shieldOn
        ? '<button class="fk-tbtn stop" data-focus-stop="1">End focus</button>'
        : '<button class="fk-tbtn" data-focus-start="15">15m</button>' +
          '<button class="fk-tbtn" data-focus-start="25">25m</button>' +
          '<button class="fk-tbtn" data-focus-start="50">50m</button>' +
          '<button class="fk-tbtn" data-focus-start="90">90m</button>') +
      '</div></div></div>';
    h += '</div>';

    if (fs.error) h += '<div class="error">' + esc(fs.error) + '</div>';
    return h + '</div>';
  }

  function renderTakeover() {
    var el = $('takeover');
    var fs = state.data && state.data.focus;
    var f = fs && fs.focus;
    var counts = state.data && state.data.agents && state.data.agents.counts;
    var show = prefs.takeover && mode !== 'tv' && f && (f.state === 'deep' || f.state === 'drifting') && (f.shield || f.block) &&
      Date.now() > state.peekUntil && pageAllowed('focus') && !(counts && counts.attention);
    if (!show) { el.hidden = true; return; }
    var st = FOCUS[f.state];
    var h = '<div class="to-inner">' + ring(f, 220, 'today') + '<div class="to-text">' +
      '<div class="to-word" style="color:' + st.color + '">' + st.word + '</div>';
    if (f.shield) h += '<div class="to-time"><span data-countdown="' + f.shield.endsAt + '">' + mmss(f.shield.endsAt - Date.now()) + '</span></div>' +
      '<div class="to-sub">Back at ' + hm(f.shield.endsAt) + '</div>';
    else h += '<div class="to-sub">In a deep work block since ' + hm(f.block.since) + '</div>';
    if (f.state === 'drifting') h += '<div class="to-drift">' + f.switches15 + ' switches in 15 min. Back to it?</div>';
    else if (f.current) h += '<div class="to-sub dim">' + esc(f.current.app) + '</div>';
    h += '<div class="to-sign">Do not disturb</div>';
    if (f.shield) h += '<button class="btn small" data-focus-stop="1">End focus</button>';
    h += '</div></div><div class="to-clock" id="to-clock"></div>';
    el.innerHTML = h;
    el.hidden = false;
  }

  function renderMesh(m) {
    if (!m || !m.configured || !m.peers || !m.peers.length) return '';
    var h = '<div class="card"><div class="label">Mesh · Peers<span class="meta">' + m.peers.filter(function (p) { return p.online; }).length + '/' + m.peers.length + ' online</span></div><div class="list">';
    m.peers.forEach(function (p) {
      var right = p.online
        ? ((p.agents && p.agents.working ? p.agents.working + ' working · ' : '') + (p.memUsedPct != null ? p.memUsedPct + '% mem · ' : '') + money(p.costToday || 0, 'USD'))
        : ('offline · ' + (p.error || 'unreachable'));
      h += '<div class="item"><span class="name">' + esc(p.name) + '</span><span class="val ' + (p.online ? '' : 'badtxt') + '">' + esc(right) + '</span></div>';
    });
    return h + '</div></div>';
  }

  function renderAmbient() {
    var el = $('ambient');
    if (!el) return;
    var c = state.data && state.data.agents && state.data.agents.counts;
    var hasAttention = !!(c && c.attention);
    if (!state.ambientOn || hasAttention) {
      el.hidden = true;
      return;
    }
    var now = new Date();
    var working = c && c.working ? c.working : 0;
    var cal = state.data && state.data.modules && state.data.modules.data && state.data.modules.data.calendar && state.data.modules.data.calendar.data;
    var nextEv = cal && cal.next ? ('Next: ' + esc(cal.next.summary) + ' at ' + hm(cal.next.start)) : '';
    var sx = Math.round(Math.random() * 24 - 12), sy = Math.round(Math.random() * 24 - 12);
    el.innerHTML = '<div class="amb-inner" style="transform:translate(' + sx + 'px,' + sy + 'px)">' +
      '<div class="amb-clock">' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + '</div>' +
      '<div class="amb-date">' + esc(now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })) + '</div>' +
      (working ? '<div class="amb-pulse">● ' + working + ' agent' + (working === 1 ? '' : 's') + ' working</div>' : '') +
      (nextEv ? '<div class="amb-sub">' + nextEv + '</div>' : '') +
      '<div class="amb-hint">Tap anywhere to wake</div></div>';
    el.hidden = false;
  }

  // ---------- page: mac ----------
  function ctrlSvg(id) {
    var s = '<svg class="csvg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
    var map = {
      'play': '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>',
      'pause': '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
      'play-pause': '<polygon points="5 4 14 12 5 20 5 4"/><line x1="17" y1="5" x2="17" y2="19"/><line x1="20" y1="5" x2="20" y2="19"/>',
      'm-play': '<polygon points="5 4 14 12 5 20 5 4"/><line x1="17" y1="5" x2="17" y2="19"/><line x1="20" y1="5" x2="20" y2="19"/>',
      'm-prev': '<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/>',
      'm-next': '<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>',
      'vol-down': '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
      'm-vdown': '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
      'vol-up': '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/>',
      'm-vup': '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/>',
      'vol-mute': '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
      'm-mute': '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
      'mic-on': '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
      'mic-mute': '<line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
      'caffeine': '<path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/>',
      'call-mode': '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>',
      'dark-mode': '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none"/>',
      'activity-monitor': '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
      'bright-down': '<circle cx="12" cy="12" r="4"/><line x1="12" y1="3" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="21"/><line x1="3" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="21" y2="12"/>',
      'bright-up': '<circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22"/><line x1="4.9" y1="4.9" x2="6.3" y2="6.3"/><line x1="17.7" y1="17.7" x2="19.1" y2="19.1"/><line x1="2" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22" y2="12"/><line x1="4.9" y1="19.1" x2="6.3" y2="17.7"/><line x1="17.7" y1="6.3" x2="19.1" y2="4.9"/>',
      'lock-screen': '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
      'm-lock': '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
      'display-sleep': '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
      'm-sleep': '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
      'm-shot': '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
      'm-mission': '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
      'm-term': '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
      'm-chrome': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="21.2" y1="8" x2="12" y2="8"/><line x1="3.9" y1="6.1" x2="8.5" y2="14"/><line x1="10.9" y1="21.9" x2="15.5" y2="14"/>',
      'refresh': '<polyline points="23 4 23 10 17 10"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10"/>',
      'options': '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
    };
    return map[id] ? s + map[id] + '</svg>' : '';
  }

  function fmtClock(sec) {
    var n = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(n / 60), s = n % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function renderMediaDeck(sys, isMac) {
    var m = sys && sys.media;
    var aud = sys && sys.audio;
    var hasTrack = !!(m && m.track);
    var isSpotify = !hasTrack || m.app === 'Spotify';
    var playing = !!(hasTrack && m.playing);
    var elapsed = hasTrack ? (m.positionSec || 0) : 0;
    if (playing && m.sampledAt) elapsed = Math.min(m.durationSec || 99999, elapsed + Math.max(0, Math.floor((Date.now() - m.sampledAt) / 1000)));
    var pct = hasTrack && m.durationSec > 0 ? Math.min(100, Math.round((elapsed / m.durationSec) * 100)) : 0;
    var art = (hasTrack && m.artworkUrl)
      ? '<img class="md-art" src="' + esc(m.artworkUrl) + '" alt="" referrerpolicy="no-referrer" />'
      : '<div class="md-art md-art-fb' + (playing ? ' spin' : '') + '">' + (isSpotify ? '♫' : '♪') + '</div>';
    var badge = hasTrack
      ? '<span class="mp-badge' + (playing ? ' live' : '') + (isSpotify ? ' sp' : '') + '"><span class="mp-dot"></span>' + esc(m.app) + (playing ? ' · Playing' : ' · Paused') + '</span>'
      : '<span class="mp-badge sp"><span class="mp-dot"></span>Spotify · Ready</span>';
    var title = hasTrack ? esc(m.track) : 'Nothing playing';
    var sub = hasTrack
      ? esc([m.artist, m.album].filter(Boolean).join(' · '))
      : 'Start a track in Spotify or Apple Music on your Mac';
    var openBtn = (!hasTrack && isMac && canAct())
      ? '<button class="md-open" data-open-app="Spotify">Open Spotify</button>'
      : '';
    var prog = hasTrack && m.durationSec > 0
      ? '<div class="mp-prog"><span class="mp-t">' + fmtClock(elapsed) + '</span>' +
      '<div class="mp-bar"><div class="mp-fill" style="width:' + pct + '%"></div></div>' +
      '<span class="mp-t">' + fmtClock(m.durationSec) + '</span></div>'
      : '<div class="mp-prog"><span class="mp-t">0:00</span><div class="mp-bar"><div class="mp-fill" style="width:0%"></div></div><span class="mp-t">–:––</span></div>';
    var volPct = aud && aud.outputVolume != null ? Math.max(0, Math.min(100, aud.outputVolume)) : 0;
    var muted = !!(aud && aud.outputMuted);
    var transport = canAct()
      ? '<div class="md-transport">' +
      '<button class="md-tbtn" data-action="prev-track" title="Previous track">' + ctrlSvg('m-prev') + '</button>' +
      '<button class="md-tbtn md-play' + (playing ? ' on' : '') + (isSpotify ? ' sp' : '') + '" data-action="play-pause" title="' + (playing ? 'Pause' : 'Play') + '">' +
      ctrlSvg(playing ? 'pause' : 'play') + '</button>' +
      '<button class="md-tbtn" data-action="next-track" title="Next track">' + ctrlSvg('m-next') + '</button>' +
      '</div>'
      : '';
    var volRow = canAct()
      ? '<div class="md-vol">' +
      '<button class="md-vbtn' + (muted ? ' muted' : '') + '" data-action="vol-mute" title="Mute">' + ctrlSvg('vol-mute') + '</button>' +
      '<button class="md-vbtn" data-action="vol-down" title="Volume down">' + ctrlSvg('vol-down') + '</button>' +
      '<div class="md-vtrack"><div class="md-vfill' + (muted ? ' muted' : '') + '" style="width:' + (muted ? 0 : volPct) + '%"></div>' +
      '<span class="md-vlbl">' + (muted ? 'Muted' : ('Vol ' + volPct + '%')) + '</span></div>' +
      '<button class="md-vbtn" data-action="vol-up" title="Volume up">' + ctrlSvg('vol-up') + '</button>' +
      '</div>'
      : '';
    return '<div class="md-deck' + (isSpotify ? ' sp' : '') + (playing ? ' playing' : '') + '">' +
      '<div class="md-hero">' + art + '<div class="md-meta">' + badge +
      '<div class="md-title">' + title + '</div><div class="md-sub">' + sub + '</div>' + openBtn +
      '</div></div>' + prog + transport + volRow + '</div>';
  }

  function renderMediaPlayer(m) {
    if (!m || !m.track) return '';
    var isSpotify = m.app === 'Spotify';
    var elapsed = m.positionSec || 0;
    if (m.playing && m.sampledAt) elapsed = Math.min(m.durationSec || 99999, elapsed + Math.max(0, Math.floor((Date.now() - m.sampledAt) / 1000)));
    var pct = m.durationSec > 0 ? Math.min(100, Math.round((elapsed / m.durationSec) * 100)) : 0;
    var art = m.artworkUrl
      ? '<img class="mp-art" src="' + esc(m.artworkUrl) + '" alt="" referrerpolicy="no-referrer" />'
      : '<div class="mp-art mp-art-fb">' + (isSpotify ? '♫' : '♪') + '</div>';
    var sub = [m.artist, m.album].filter(Boolean).join(' · ');
    var badge = '<span class="mp-badge' + (m.playing ? ' live' : '') + (isSpotify ? ' sp' : '') + '">' +
      '<span class="mp-dot"></span>' + esc(m.app) + (m.playing ? ' · Playing' : ' · Paused') + '</span>';
    var ctrls = canAct()
      ? '<div class="mp-ctrls">' +
      '<button class="mp-btn" data-action="prev-track" title="Previous track">' + ctrlSvg('m-prev') + '</button>' +
      '<button class="mp-btn mp-play' + (m.playing ? ' on' : '') + (isSpotify ? ' sp' : '') + '" data-action="play-pause" title="' + (m.playing ? 'Pause' : 'Play') + '">' +
      ctrlSvg(m.playing ? 'pause' : 'play') + '</button>' +
      '<button class="mp-btn" data-action="next-track" title="Next track">' + ctrlSvg('m-next') + '</button>' +
      '</div>'
      : '';
    var prog = m.durationSec > 0
      ? '<div class="mp-prog"><span class="mp-t">' + fmtClock(elapsed) + '</span>' +
      '<div class="mp-bar"><div class="mp-fill" style="width:' + pct + '%"></div></div>' +
      '<span class="mp-t">' + fmtClock(m.durationSec) + '</span></div>'
      : '';
    return '<div class="mp-card' + (isSpotify ? ' sp' : '') + (m.playing ? ' playing' : ' paused') + '">' +
      '<div class="mp-top">' + art +
      '<div class="mp-info">' + badge +
      '<div class="mp-track">' + esc(m.track) + '</div>' +
      (sub ? '<div class="mp-sub">' + esc(sub) + '</div>' : '') +
      '</div>' + ctrls + '</div>' + prog + '</div>';
  }

  function renderMac(d) {
    var s = d.system || {};
    var b = s.battery;
    var up = s.uptimeSec || 0;
    var loadPct = (s.load != null && s.cpus) ? Math.min(100, Math.round(s.load / s.cpus * 100)) : null;
    var memPct = s.memUsedPct != null ? Math.min(100, Math.round(s.memUsedPct)) : null;
    var batPct = b ? Math.min(100, Math.round(b.percent)) : 100;
    var batCol = !b ? 'var(--accent)' : (b.charging ? 'var(--good)' : (batPct <= 20 ? 'var(--bad)' : (batPct <= 40 ? 'var(--warn)' : 'var(--good)')));
    var memCol = memPct != null && memPct >= 90 ? 'var(--warn)' : 'var(--accent)';
    var loadCol = loadPct != null && loadPct >= 80 ? 'var(--warn)' : 'var(--good)';

    var h = '<div class="card mac-card"><div class="label">' + esc(s.host || 'This machine') +
      (s.platform ? '<span class="meta">' + esc(s.platform) + ' · up ' + Math.floor(up / 86400) + 'd ' + Math.floor((up % 86400) / 3600) + 'h</span>' : '') + '</div>';

    h += '<div class="mac-meters">';
    h += '<div class="mmeter"><div class="mmhead"><span>Power</span><b>' + (b ? batPct + '%' + (b.charging ? ' ⚡' : '') : 'AC') + '</b></div>' +
      '<div class="mmtrack"><div class="mmfill" style="width:' + batPct + '%;background:' + batCol + '"></div></div></div>';
    h += '<div class="mmeter"><div class="mmhead"><span>CPU Load</span><b>' + (s.load != null ? s.load.toFixed(1) + ' / ' + s.cpus : '–') + '</b></div>' +
      '<div class="mmtrack"><div class="mmfill" style="width:' + (loadPct != null ? loadPct : 0) + '%;background:' + loadCol + '"></div></div></div>';
    h += '<div class="mmeter"><div class="mmhead"><span>Memory</span><b>' + (memPct != null ? memPct + '%' : '–') + '</b></div>' +
      '<div class="mmtrack"><div class="mmfill" style="width:' + (memPct != null ? memPct : 0) + '%;background:' + memCol + '"></div></div></div>';
    h += '</div>';

    h += renderMediaPlayer(s.media);

    h += '<div class="mac-grid">';
    var aud = s.audio || null;
    (d.actions || []).forEach(function (a) {
      var label = a.label;
      var col = a.color ? ' ' + esc(a.color) : '';
      var activeCls = '';
      var iconId = a.id;
      if (a.id === 'mic-mute' && aud) {
        if (aud.micMuted) { label = 'Mic OFF'; col = ' red'; activeCls = ' live-on'; iconId = 'mic-mute'; }
        else { label = 'Mic ON'; col = ' green'; iconId = 'mic-on'; }
      } else if (a.id === 'vol-mute' && aud) {
        if (aud.outputMuted) { label = 'Muted'; col = ' amber'; activeCls = ' live-on'; }
        else if (aud.outputVolume != null) { label = 'Vol ' + aud.outputVolume + '%'; }
      } else if (a.id === 'caffeine') {
        if (s.caffeine) { label = 'Awake ON'; col = ' amber'; activeCls = ' live-on'; }
      }
      var ico = ctrlSvg(iconId) || (a.icon ? '<span class="kicon">' + esc(a.icon) + '</span>' : '');
      var note = a.unsupported ? '<span class="knote">' + esc(a.unsupported) + '</span>' : '';
      h += '<button class="key mac-key' + col + activeCls + (a.unsupported ? ' off' : '') + '"' +
        (a.unsupported ? ' disabled title="' + esc(a.unsupported) + '"' : ' data-action="' + esc(a.id) + '"') + '>' +
        ico + '<span class="klabel">' + esc(label) + note + '</span></button>';
    });
    h += '<button class="key mac-key blue" data-refresh="1">' + ctrlSvg('refresh') + '<span class="klabel">Refresh now</span></button>';
    h += '<button class="key mac-key gray" data-open-sheet="1">' + ctrlSvg('options') + '<span class="klabel">Screen options</span></button>';
    h += '</div></div>';
    return h;
  }

  // ---------- page registry ----------
  // A profile saved on the host for this screen is the page list it renders;
  // the local selection stays the fallback for screens without one.
  function screenProfile() {
    var sp = state.data && state.data.evolution && state.data.evolution.screenProfile;
    return sp && sp.source === 'screen' && sp.pages && sp.pages.length ? sp : null;
  }
  function allowedList() {
    var sp = screenProfile();
    if (sp) return sp.pages.slice();
    var raw = store.get('spareglass.pages');
    if (!raw) return null;
    return raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function pageAllowed(id, group) {
    var list = allowedList();
    if (!list) return true;
    return list.indexOf(id) >= 0 || (group && list.indexOf(group) >= 0);
  }

  var MODULE_CARDS = {};
  window.Spareglass = {
    registerCard: function (id, fn) {
      MODULE_CARDS[id] = fn;
      if (state.data) safeRender();
    },
    esc: esc, fmt: fmt, money: money, stat: stat, spark: spark, ago: ago, hm: hm,
  };

  function buildPages(d) {
    var pages = [];
    function add(id, group, html) {
      if (!pageAllowed(id, group)) return;
      var k = group || id;
      var sec = SECTION_OF[k];
      var ki = KEY_ORDER[k];
      pages.push({ id: id, html: html, section: sec == null ? 0 : sec, keyOrder: ki == null ? 99 : ki, order: pages.length });
    }
    var mods = d.modules && d.modules.list ? d.modules.list : [];
    var modData = d.modules && d.modules.data ? d.modules.data : {};
    mods.forEach(function (m) {
      var st = modData[m.id];
      if (!st || !st.configured) return;
      var fn = MODULE_CARDS[m.id];
      if (!fn) return;
      var html = '';
      try { html = fn(st, window.Spareglass); } catch (e) { html = '<div class="card"><div class="label">' + esc(m.name) + '</div><div class="error">' + esc(e.message) + '</div></div>'; }
      if (!html) return;
      var secIdx = 0;
      for (var si = 0; si < SECTIONS.length; si++) if (SECTIONS[si].id === m.section) { secIdx = si; break; }
      if (!pageAllowed('mod-' + m.id, m.id)) return;
      pages.push({ id: 'mod-' + m.id, html: html, section: secIdx, keyOrder: 50, order: pages.length });
    });
    add('tokens', null, renderTokens(d.tokens, d.errors));
    add('costs', null, renderCosts(d.tokens));
    add('limits', null, renderLimits(d.tokens, d.usageLimits));
    var ph = d.posthog;
    if (ph && ph.configured && ph.projects.length) {
      add('sites', null, renderSitesSummary(ph));
      ph.projects.forEach(function (p) { add('ph-' + p.id, 'analytics', renderProject(p)); });
    }
    if (ph && ph.configured && ph.dashboards) {
      var per = mode === 'tv' ? 6 : 4;
      ph.dashboards.forEach(function (db) {
        var tiles = db.tiles || [];
        var parts = Math.max(1, Math.ceil(tiles.length / per));
        for (var i = 0; i < parts; i++) {
          add('dash-' + db.projectId + '-' + db.id + '-' + i, 'dashboards', renderDashPage(db, tiles.slice(i * per, (i + 1) * per), i, parts));
        }
      });
    }
    if (d.tickers && d.tickers.length) add('business', null, renderBusiness(d.tickers));
    var ig = d.integrations || {};
    if (ig.searchConsole && ig.searchConsole.configured) {
      var sc = ig.searchConsole;
      if (!sc.data) add('search-0', 'search', opsError('Search Console', sc));
      else sc.data.properties.forEach(function (p, i) { add('search-' + i, 'search', renderSearchProperty(p, sc.data.through)); });
    }
    if ((ig.appStore && ig.appStore.configured) || (ig.sparkle && ig.sparkle.configured)) add('apps', null, renderApps(ig));
    if (ig.release && ig.release.configured) add('release', null, renderRelease(ig));
    if (ig.github && ig.github.configured) add('github', null, renderGithub(ig.github));
    if (d.focus && (d.focus.focus || (allowedList() && allowedList().indexOf('focus') >= 0))) add('focus', null, renderFocus(d.focus));
    add('needs', null, renderNeedsYou(d.agents, d.settings, d.tokens));
    add('agents', null, renderAgents(d.agents, d.settings, d.tokens));
    if (d.macro && d.macro.length) add('macro', null, renderMacro(d.macro));
    if (d.mesh && d.mesh.configured) add('mesh', null, renderMesh(d.mesh));
    add('mac', null, renderMac(d));
    if (!pages.length) pages.push({ id: 'tokens', html: renderTokens(d.tokens, d.errors), section: 0, order: 0 });
    pages.sort(function (a, b) { return (a.section - b.section) || (a.keyOrder - b.keyOrder) || (a.order - b.order); });
    return pages;
  }

  function render() {
    var d = state.data;
    if (!d) return;
    var currentId = state.pageIds[state.page];
    var pages = buildPages(d);
    state.allPages = pages;
    var secs = [];
    pages.forEach(function (p) { if (secs.indexOf(p.section) < 0) secs.push(p.section); });
    state.sectionsPresent = secs;
    if (mode === 'tv') {
      if (secs.indexOf(state.tvSection) < 0) state.tvSection = secs[0];
      pages = pages.filter(function (p) { return p.section === state.tvSection; });
      if (state.expandedPage) {
        var exp = pages.filter(function (p) { return p.id === state.expandedPage; });
        if (exp.length) pages = exp;
        else state.expandedPage = null;
      }
    }
    state.pageIds = pages.map(function (p) { return p.id; });
    state.pageSections = pages.map(function (p) { return p.section; });
    var idx = currentId ? state.pageIds.indexOf(currentId) : -1;
    state.page = idx >= 0 ? idx : Math.min(state.page, pages.length - 1);
    // Auto page rules: approval, failing PR, quota, meeting, revenue, idle.
    // One jump per rule change, never while a sheet is open or after a touch.
    var auto = d.evolution && d.evolution.autoRule;
    if (auto && prefs.autoPage && !state.sheet && Date.now() > state.pausedUntil
      && state.lastAutoRule !== auto.rule + ':' + auto.page
      && state.pageIds.indexOf(auto.page) >= 0) {
      state.lastAutoRule = auto.rule + ':' + auto.page;
      var autoIdx = state.pageIds.indexOf(auto.page);
      if (autoIdx >= 0 && mode !== 'tv') state.page = autoIdx;
    }
    if (!auto) state.lastAutoRule = '';
    var n = pages.length;
    var pagesEl = $('pages');
    var prevGridScroll = pagesEl.scrollTop;
    var savedScroll = {};
    var prevPages = pagesEl.querySelectorAll('[data-page-id]');
    for (var si = 0; si < prevPages.length; si++) {
      var pe = prevPages[si], pid = pe.getAttribute('data-page-id');
      var rec = { page: pe.scrollTop };
      var cEl = pe.querySelector('.card'); if (cEl) rec.card = cEl.scrollTop;
      var aEl = pe.querySelector('.agent-list'); if (aEl) rec.alist = aEl.scrollTop;
      var dEl = pe.querySelector('.deck-grid'); if (dEl) rec.dgrid = dEl.scrollTop;
      var lEl = pe.querySelector('.list'); if (lEl) rec.list = lEl.scrollTop;
      savedScroll[pid] = rec;
    }
    pagesEl.className = state.expandedPage ? 'rows-1 expanded-wrap' : (n > 8 ? 'rows-3' : (n > 4 ? 'rows-2' : 'rows-1'));
    pagesEl.innerHTML = pages.map(function (p, i) {
      var expBtn = mode === 'tv'
        ? '<button class="card-expand" data-expand-page="' + esc(p.id) + '" title="' + (state.expandedPage === p.id ? 'Back to overview grid' : 'Expand card') + '">' +
        (state.expandedPage === p.id ? '⤡ Overview' : '⤢') + '</button>'
        : '';
      return '<section class="page' + (i === state.page ? ' active' : '') + (state.expandedPage === p.id ? ' expanded' : '') + '" data-page-id="' + p.id + '">' + expBtn + p.html + '</section>';
    }).join('');
    var nextPages = pagesEl.querySelectorAll('[data-page-id]');
    for (var ri = 0; ri < nextPages.length; ri++) {
      var ne = nextPages[ri], npid = ne.getAttribute('data-page-id'), sr = savedScroll[npid];
      if (!sr) continue;
      if (sr.page) ne.scrollTop = sr.page;
      var ncEl = ne.querySelector('.card'); if (ncEl && sr.card) ncEl.scrollTop = sr.card;
      var naEl = ne.querySelector('.agent-list'); if (naEl && sr.alist) naEl.scrollTop = sr.alist;
      var ndEl = ne.querySelector('.deck-grid'); if (ndEl && sr.dgrid) ndEl.scrollTop = sr.dgrid;
      var nlEl = ne.querySelector('.list'); if (nlEl && sr.list) nlEl.scrollTop = sr.list;
    }
    if (prevGridScroll) pagesEl.scrollTop = prevGridScroll;
    renderSections();
    renderDots();
    renderBadges();
    renderMarquee();
    renderTakeover();
    renderAmbient();
    renderPendingBar();
    if (state.sheet) {
      var actEl = document.activeElement;
      var editingSheet = actEl && $('sheet').contains(actEl) && (actEl.tagName === 'INPUT' || actEl.tagName === 'TEXTAREA' || actEl.tagName === 'SELECT');
      if (!editingSheet) {
        if (state.detailTile) renderDashTileSheet(state.detailTile);
        else if (state.detailGithub) renderGithubSheet(state.detailGithub);
        else if (state.appPicker) renderAppPickerSheet();
        else if (state.setupWizard) renderSetupWizardSheet();
        else if (state.editorSheet) renderEditorSheet();
        else if (state.agentTimeline) renderAgentTimelineSheet();
        else renderSheet();
      }
    }
  }

  function currentSection() {
    return mode === 'tv' ? state.tvSection : state.pageSections[state.page];
  }

  function renderSections() {
    var cur = currentSection();
    var secs = state.sectionsPresent || [];
    if (secs.length < 2) { $('sections').innerHTML = ''; return; }
    $('sections').innerHTML = secs.map(function (i) {
      return '<button class="sec' + (i === cur ? ' on' : '') + '" data-section="' + i + '">' + SECTIONS[i].name + '</button>';
    }).join('');
  }

  function goSection(i) {
    state.expandedPage = null;
    if (mode === 'tv') { state.tvSection = i; state.page = 0; render(); return; }
    var j = state.pageSections.indexOf(i);
    if (j >= 0) setPage(j);
  }

  function renderDots() {
    var h = '', cur = state.pageSections[state.page];
    for (var i = 0; i < state.pageIds.length; i++) {
      if (mode !== 'tv' && state.pageSections[i] !== cur) continue;
      h += '<span class="' + (i === state.page ? 'on' : '') + '" data-dot="' + i + '"></span>';
    }
    $('dots').innerHTML = h;
  }

  function setPage(i) {
    var n = state.pageIds.length;
    if (!n) return;
    state.page = (i + n) % n;
    var els = document.querySelectorAll('.page');
    for (var k = 0; k < els.length; k++) els[k].className = 'page' + (k === state.page ? ' active' : '');
    renderDots();
    renderSections();
  }
  function goTo(id) {
    var i = state.pageIds.indexOf(id);
    if (i >= 0) return setPage(i);
    if (mode === 'tv' && state.allPages) {
      var p = state.allPages.filter(function (x) { return x.id === id; })[0];
      if (p) { state.tvSection = p.section; state.tvSwitchAt = Date.now() + TV_ROTATE_MS * 2; render(); }
    }
  }

  function rotate() {
    if (state.sheet || Date.now() < state.pausedUntil) return;
    if (mode === 'tv') {
      var secs = (state.sectionsPresent || []).filter(function (i) { return SECTIONS[i].id !== 'control'; });
      if (secs.length < 2) return;
      if (!state.tvSwitchAt || Date.now() >= state.tvSwitchAt) {
        state.tvSwitchAt = Date.now() + TV_ROTATE_MS;
        var k = secs.indexOf(state.tvSection);
        if (state.tvSwitchedOnce) { state.tvSection = secs[(k + 1) % secs.length]; render(); }
        state.tvSwitchedOnce = true;
      }
      return;
    }
    var n = state.pageIds.length;
    var agentsOn = agentsActive(state.data);
    var needsOn = needsActive(state.data);
    for (var step = 1; step <= n; step++) {
      var j = (state.page + step) % n;
      var id = state.pageIds[j];
      if (SECTIONS[state.pageSections[j]].id === 'control') continue;
      if (id === 'needs' && !needsOn) continue;
      if (id === 'agents' && !agentsOn) continue;
      setPage(j);
      return;
    }
  }

  function renderBadges() {
    var d = state.data, h = '';
    var merged = d ? mergeSessions(d.agents, d.tokens) : [];
    var att = merged.filter(function (s) { return s.status === 'attention'; }).length;
    var uns = merged.filter(function (s) { return s.status === 'done' && s.unseen; }).length;
    var wrk = merged.filter(function (s) { return s.status === 'working'; }).length;
    if (att) h += '<span class="pill warn" data-goto="needs">● ' + att + (att > 1 ? ' agents need' : ' agent needs') + ' you</span>';
    else if (uns) h += '<span class="pill" data-goto="needs">★ ' + uns + ' unseen</span>';
    else if (wrk) h += '<span class="pill" data-goto="needs">' + wrk + ' working</span>';
    var f = d && d.focus && d.focus.focus;
    if (f && f.shield) h += '<span class="pill focus" data-goto="focus">◑ <span data-countdown="' + f.shield.endsAt + '">' + mmss(f.shield.endsAt - Date.now()) + '</span></span>';
    $('badges').innerHTML = h;
  }

  function renderMarquee() {
    var el = $('marquee');
    var t = state.data && state.data.tickers;
    if (mode !== 'tv' || !prefs.marquee || !t || !t.length) { el.hidden = true; document.body.classList.remove('has-marquee'); return; }
    var items = t.map(function (x) {
      return '<span class="mq"><b>' + esc(x.label) + '</b> ' + esc(tickerValue(x)) + (x.compare ? ' ' + delta(x.value, x.compare.value) : '') + '</span>';
    }).join('');
    var key = items;
    if (el.getAttribute('data-key') !== key) {
      el.innerHTML = '<div class="mq-track">' + items + items + '</div>';
      el.setAttribute('data-key', key);
    }
    el.hidden = false;
    document.body.classList.add('has-marquee');
  }

  // ---------- options sheet ----------
  function toggleRow(label, on, attr, hint) {
    return '<div class="srow"><div><div class="sl">' + esc(label) + '</div>' + (hint ? '<div class="sh">' + esc(hint) + '</div>' : '') + '</div>' +
      '<button class="toggle' + (on ? ' on' : '') + '" ' + attr + '><span class="knob"></span></button></div>';
  }
  function chips(label, current, values, key, labels) {
    var h = '<div class="srow"><div class="sl">' + esc(label) + '</div><div class="schips">';
    values.forEach(function (v, i) {
      h += '<button class="schip' + (String(current) === String(v) ? ' on' : '') + '" data-setting-value="' + key + '|' + esc(v) + '">' + esc(labels ? labels[i] : v) + '</button>';
    });
    return h + '</div></div>';
  }
  function setSheetHtml(html, resetScroll) {
    var sh = $('sheet');
    var prevInner = sh.querySelector('.sheet-inner');
    var st = (!resetScroll && prevInner) ? prevInner.scrollTop : 0;
    var outerSt = !resetScroll ? sh.scrollTop : 0;
    sh.innerHTML = html;
    sh.hidden = false;
    if (!resetScroll) {
      var nextInner = sh.querySelector('.sheet-inner');
      if (nextInner && st) nextInner.scrollTop = st;
      if (outerSt) sh.scrollTop = outerSt;
    }
  }
  function renderSheet(resetScroll) {
    var d = state.data || {};
    var s = d.settings || {};
    var tab = state.optTab || 'quick';
    if (tab === 'admin' && !isAdmin()) tab = 'quick';
    var tabs = [['quick', 'Quick'], ['agents', 'Agents'], ['pages', 'Pages & Alerts']];
    if (isAdmin()) tabs.push(['admin', 'Devices & Setup']);
    var h = '<div class="sheet-inner"><div class="sheet-head"><span>Settings</span><button class="btn small" data-close-sheet="1">Done</button></div>';
    h += '<div class="opt-tabs">';
    tabs.forEach(function (tb) {
      h += '<button class="opt-tab' + (tab === tb[0] ? ' on' : '') + '" data-opt-tab="' + tb[0] + '">' + tb[1] + '</button>';
    });
    h += '</div>';

    if (tab === 'quick') {
      h += '<div class="sgroup">Screen</div>';
      h += toggleRow('Keep screen on', prefs.keepAwake, 'data-pref="keepAwake"', awakeHint());
      h += toggleRow('Dim at night', prefs.nightDim, 'data-pref="nightDim"', 'Automatically dim between 23:00 and 07:00');
      h += toggleRow('OLED Ambient standby', prefs.ambient, 'data-pref="ambient"', 'Ultra-dim clock with pixel shift when idle (wakes on tap or agent alert)');
      h += '<div class="srow"><div><div class="sl">Standby clock</div><div class="sh">Enter ultra-dim OLED/TV standby now</div></div>' +
        '<button class="btn small" data-enter-ambient="1">Standby</button></div>';
      if (canAct()) {
        h += toggleRow('Allow approvals on this screen', prefs.approveHere, 'data-pref="approveHere"', 'Off by default on TVs so shared screens cannot approve agent tool calls');
      }
      h += '<div class="srow"><div class="sl">Layout mode</div><div class="schips">' +
        '<button class="schip' + (mode === 'tv' ? ' on' : '') + '" data-layout-mode="tv">Grid (iPad / TV)</button>' +
        '<button class="schip' + (mode !== 'tv' ? ' on' : '') + '" data-layout-mode="phone">Single card</button>' +
        '</div></div>';
      h += '<div class="srow"><div class="sl">Luminosity</div><div class="lum-wrap">' +
        '<input class="lum-slider" type="range" min="15" max="100" step="5" value="' + esc(prefs.brightness) + '" data-pref-range="brightness" aria-label="Screen luminosity" />' +
        '<span class="lum-val" id="lum-val">' + esc(prefs.brightness) + '%</span></div></div>';
      if (!window.isSecureContext && /Android/.test(navigator.userAgent)) {
        h += '<div class="srow"><div><div class="sl">Install as an app</div><div class="sh">Chrome only installs apps from https:// links; this one is http, so it adds a shortcut. ' +
          'Run "npm run https" where Spareglass runs and open the https link it prints (needs the Tailscale app on this phone).</div></div></div>';
      }
      if (canFullscreen()) {
        h += '<div class="srow"><div><div class="sl">Full screen</div><div class="sh">Hides the browser bars on this device</div></div>' +
          '<button class="btn small" data-fullscreen="1">' + (document.fullscreenElement || document.webkitFullscreenElement ? 'Exit' : 'Enter') + '</button></div>';
      } else if (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone) {
        h += '<div class="srow"><div><div class="sl">Full screen</div><div class="sh">On iPhone: Share > Add to Home Screen, then open Spareglass from that icon</div></div></div>';
      }
    } else if (tab === 'agents') {
      h += '<div class="sgroup">Agent Watcher · every screen</div>';
      h += toggleRow('Away mode', s.away, 'data-setting="away"', 'Approve or deny Claude Code permission requests from a screen');
      h += toggleRow('Auto-Caffeine while agents work', !!s.autoCaffeineAgents, 'data-setting="autoCaffeineAgents"', 'Keeps Mac awake automatically whenever an AI agent is actively working');
      h += chips('Wait for a decision', s.approveWaitSec, [30, 60, 90, 115], 'approveWaitSec', ['30s', '60s', '90s', '115s']);
      if (d.focus) h += toggleRow('Quiet "finished" alerts during focus', s.holdDuringFocus, 'data-setting="holdDuringFocus"', '"Needs you" alerts always come through');
      h += chips('Keep finished sessions', s.keepFinishedMin, [15, 30, 60, 120], 'keepFinishedMin', ['15m', '30m', '1h', '2h']);
      h += chips('Open sessions in', s.agentApp, ['iTerm', 'Terminal', 'Ghostty', 'Warp', 'tmux'], 'agentApp');
      h += chips('Editor', s.editorApp, ['Antigravity', 'Cursor', 'Visual Studio Code', 'Zed'], 'editorApp', ['Antigravity', 'Cursor', 'VS Code', 'Zed']);
      if (isAdmin()) {
        var hs = state.hookStatus;
        var hkHint = hs
          ? ('Claude: ' + (hs.claude && hs.claude.installed ? 'installed ✓' : 'missing') + ' · Codex: ' + (hs.codex && hs.codex.installed ? 'installed ✓' : (hs.codex && hs.codex.dirExists ? 'missing' : 'not found')))
          : 'Check or install Claude Code & Codex hooks for live alerts';
        h += '<div class="sgroup">Hooks</div>';
        h += '<div class="srow"><div><div class="sl">Agent Hooks (Claude &amp; Codex)</div><div class="sh">' + esc(hkHint) + '</div></div>' +
          '<button class="btn small" data-install-hooks="1">Install / Repair</button></div>';
      }
    } else if (tab === 'pages') {
      h += '<div class="sgroup">Role presets · this screen</div><div class="schips wrap">' +
        '<button class="schip" data-setup-preset="all">Wall TV (All)</button>' +
        '<button class="schip" data-setup-preset="needs,limits,macro,mac,focus">Desk Phone</button>' +
        '<button class="schip" data-setup-preset="focus">Ikuna Focus</button>' +
        '<button class="schip" data-setup-preset="macro,mac">Macro Pad Only</button>' +
        '<button class="schip" data-setup-preset="agents,sites,business,analytics,dashboards,github,apps">Founder Brief</button>' +
        '<button class="schip" data-setup-preset="needs,costs,mac">Minimal</button>' +
        '</div>';
      h += '<div class="sgroup">Pages on this screen</div><div class="schips wrap">';
      var ig = d.integrations || {};
      var phOn = !!(d.posthog && d.posthog.configured);
      var groups = [['needs', 'Agent deck'], ['limits', 'AI Quotas'], ['agents', 'Agents'], ['tokens', 'Tokens'], ['costs', 'Costs']];
      if (phOn) { groups.push(['sites', 'Websites (Now)']); groups.push(['analytics', 'Analytics']); groups.push(['dashboards', 'Dashboards']); }
      if (d.tickers && d.tickers.length) groups.push(['business', 'Business']);
      if (ig.searchConsole && ig.searchConsole.configured) groups.push(['search', 'Search Console']);
      if ((ig.appStore && ig.appStore.configured) || (ig.sparkle && ig.sparkle.configured)) groups.push(['apps', 'Apps']);
      if (ig.release && ig.release.configured) groups.push(['release', 'Release']);
      if (ig.github && ig.github.configured) groups.push(['github', 'GitHub']);
      if (d.focus && d.focus.focus) groups.push(['focus', 'Focus']);
      if (d.macro && d.macro.length) groups.push(['macro', 'Macro pad']);
      groups.push(['mac', 'Mac']);
      groups.forEach(function (g) {
        var on = pageAllowed(g[0], g[0]);
        h += '<button class="schip' + (on ? ' on' : '') + '" data-page-toggle="' + g[0] + '">' + g[1] + '</button>';
      });
      h += '</div><div class="sh">Tip: open this screen with <code>&amp;pages=macro,agents</code> to make it a dedicated macro pad.</div>';
      h += renderPosthogOptions(d);
      h += '<div class="sgroup">Alerts &amp; behavior · this screen</div>';
      h += toggleRow('Sound when an agent needs you', prefs.sound, 'data-pref="sound"');
      h += toggleRow('Sound when an agent finishes', prefs.soundDone, 'data-pref="soundDone"');
      if (typeof Notification !== 'undefined') {
        h += toggleRow('Desktop notifications (needs you)', prefs.notify, 'data-pref="notify"', 'Opt-in; click opens the agent card');
        h += toggleRow('Desktop notifications (finished)', prefs.notifyDone, 'data-pref="notifyDone"');
      }
      if (d.tickers && d.tickers.length) h += toggleRow('Sound on business ticks', prefs.soundTicker, 'data-pref="soundTicker"');
      h += toggleRow('Flash the screen', prefs.flash, 'data-pref="flash"');
      h += toggleRow('Jump to Agents on requests', prefs.jump, 'data-pref="jump"');
      h += toggleRow('Auto page rules', prefs.autoPage, 'data-pref="autoPage"', 'Approval, failing PR, quota forecast, meeting, revenue move, then idle back to numbers');
      if (d.focus) h += toggleRow('Full-screen focus display', prefs.takeover, 'data-pref="takeover"', 'Takes over while Focus Shield or a deep block runs');
      if (mode === 'tv' && d.tickers && d.tickers.length) h += toggleRow('Ticker crawl', prefs.marquee, 'data-pref="marquee"');
    } else if (tab === 'admin' && isAdmin()) {
      h += renderPairingOptions();
      h += '<div class="sgroup">Setup &amp; Editors · admin</div>' +
        '<div class="srow"><div><div class="sl">Setup &amp; Integrations Wizard</div><div class="sh">Configure API keys, test connections, or apply a starter preset</div></div>' +
        '<button class="btn small" data-open-setup="1">Open wizard</button></div>' +
        '<div class="srow"><div><div class="sl">Macro Pad &amp; Tickers Editor</div><div class="sh">Add or remove macro buttons and business tickers without editing JSON</div></div>' +
        '<button class="btn small" data-open-editor="1">Edit</button></div>';
      var ui = state.updateInfo;
      h += '<div class="srow"><div><div class="sl">Spareglass updates' + (ui && ui.updateAvailable ? ' <span class="badge">update available</span>' : '') + '</div>' +
        '<div class="sh">' + (ui ? (ui.error ? esc(ui.error) : (ui.updateAvailable ? 'Local ' + esc(ui.localSha) + ' → Remote ' + esc(ui.remoteSha) : 'Up to date (' + esc(ui.localSha || ui.version || 'main') + ')')) : 'Checks GitHub main without touching .env or config.json') + '</div></div>' +
        '<div class="schips"><button class="btn small" data-check-update="1">Check</button>' +
        (ui && ui.updateAvailable && !ui.dirty ? '<button class="btn small approve" data-apply-update="1">Update</button>' : '') + '</div></div>';
    }
    var ab = d.about || {};
    if (ab.name) {
      // AGPL-3.0 section 13: people using Spareglass over the network can get its source.
      h += '<div class="about">' + esc(ab.name) + (ab.version ? ' ' + esc(ab.version) : '') + ' · ' + esc(ab.license || '') +
        (ab.source ? ' · <a href="' + esc(ab.source) + '" target="_blank" rel="noopener">Source code</a>' : '') + '</div>';
    }
    h += '</div>';
    setSheetHtml(h, resetScroll);
  }
  function renderPairingOptions() {
    var h = '<div class="sgroup">Paired screens &amp; audit · admin</div>';
    h += '<div class="srow"><div><div class="sl">Pair a new screen</div><div class="sh">TV gets view-only; desk phone gets act scope</div></div>' +
      '<div class="schips wrap"><button class="schip" data-pair-create="view|TV board">Pair TV (view)</button>' +
      '<button class="schip" data-pair-create="act|Desk phone">Pair Phone (act)</button>' +
      '<button class="schip" data-pair-template="ai-coder">QR AI Coder</button>' +
      '<button class="schip" data-pair-template="indie-founder">QR Indie Founder</button>' +
      '<button class="schip" data-pair-template="desk-control">QR Desk Control</button>' +
      '<button class="schip" data-pair-template="wall-tv">QR Wall TV (view)</button>' +
      '<button class="schip" data-pair-template="ikuna-focus">QR Ikuna Focus</button>' +
      '<button class="schip" data-pair-template="minimal">QR Minimal (view)</button></div></div>';
    if (state.pairCode && state.pairCode.expiresAt > Date.now()) {
      h += '<div class="srow pair-qr-row"><div class="pair-qr-box">' + (state.pairCode.qrSvg || '') + '</div>' +
        '<div><div class="sl">Scan QR or enter code: <code>' + esc(state.pairCode.code) + '</code></div>' +
        '<div class="sh">' + esc(state.pairCode.name) + ' (' + esc(state.pairCode.scope) + ')' +
        (state.pairCode.template ? ' · template ' + esc(state.pairCode.template) : '') + ' · one-time code</div>' +
        (state.pairCode.pairUrl ? '<div class="sh"><code>' + esc(state.pairCode.pairUrl) + '</code></div>' : '') + '</div></div>';
    }
    var sc = state.screens && state.screens.screens;
    if (sc && sc.length) {
      sc.forEach(function (x) {
        if (x.revokedAt) return;
        h += '<div class="srow"><div><div class="sl">' + esc(x.name) + ' <span class="badge">' + esc(x.scope) + '</span></div>' +
          '<div class="sh">Last seen ' + ago(x.lastSeenAt) + '</div></div>' +
          '<button class="btn small deny" data-revoke-screen="' + esc(x.id) + '">Revoke</button></div>';
      });
    } else {
      h += '<div class="sh">No paired screens yet. Screens using the host link have admin scope.</div>';
    }
    var au = state.screens && state.screens.audit;
    if (au && au.length) {
      h += '<div class="sh">Recent audit: ' + au.slice(0, 4).map(function (e) {
        return esc(e.screenName + ' → ' + e.action + (e.detail ? ' (' + e.detail + ')' : ''));
      }).join(' · ') + '</div>';
    }
    return h;
  }
  function renderPosthogOptions(d) {
    var ph = d.posthog;
    if (!ph || !ph.configured) return '';
    if (!pageAllowed('analytics', 'analytics') && !pageAllowed('dashboards', 'dashboards')) return '';
    var h = '<div class="sgroup">PostHog projects · every screen</div>';
    var sel = ph.selectedIds || [];
    if (ph.available && ph.available.length) {
      h += '<div class="schips wrap">';
      ph.available.forEach(function (p) {
        h += '<button class="schip' + (sel.indexOf(p.id) >= 0 ? ' on' : '') + '" data-ph-project="' + esc(p.id) + '">' + esc(p.name) +
          (p.hasEvents ? '' : ' <em>no events</em>') + '</button>';
      });
      h += '</div>';
    } else {
      h += '<div class="sh">' + esc(ph.discoveryError || 'Could not list projects. Give the API key the "Project: Read" scope.') + '</div>';
    }
    h += '<div class="sgroup">PostHog dashboards · every screen (up to 4)</div>';
    var browse = state.dashProject || sel[0] || (ph.available && ph.available[0] && ph.available[0].id);
    if (ph.available && ph.available.length) {
      h += '<div class="schips wrap">';
      ph.available.forEach(function (p) {
        h += '<button class="schip small' + (p.id === browse ? ' on' : '') + '" data-ph-browse="' + esc(p.id) + '">' + esc(p.name) + '</button>';
      });
      h += '</div>';
    }
    var chosen = ph.selectedDashboards || [];
    var list = state.dashLists[browse];
    if (!browse) return h;
    if (!list) {
      loadDashList(browse);
      return h + '<div class="sh">Loading dashboards…</div>';
    }
    if (list.error) return h + '<div class="error">' + esc(list.error) + '</div>';
    h += '<div class="schips wrap">';
    list.forEach(function (db) {
      var on = chosen.some(function (c) { return c.project === browse && c.id === db.id; });
      h += '<button class="schip' + (on ? ' on' : '') + '" data-ph-dash="' + esc(browse) + '|' + esc(db.id) + '">' + (db.pinned ? '★ ' : '') + esc(db.name) + '</button>';
    });
    return h + '</div>';
  }

  function loadDashList(project) {
    if (state.dashLoading[project]) return;
    state.dashLoading[project] = true;
    api('/api/posthog/dashboards?project=' + encodeURIComponent(project)).then(function (r) {
      state.dashLists[project] = r.dashboards || [];
    }).catch(function (e) {
      state.dashLists[project] = { error: e.message };
    }).then(function () { state.dashLoading[project] = false; if (state.sheet) renderSheet(); });
  }

  function togglePhProject(id) {
    var ph = state.data.posthog;
    var sel = (ph.selectedIds || []).slice();
    var i = sel.indexOf(id);
    if (i >= 0) sel.splice(i, 1); else sel.push(id);
    ph.selectedIds = sel;
    renderSheet();
    return setSetting('posthogProjects', sel);
  }

  function togglePhDash(project, id) {
    var ph = state.data.posthog;
    var cur = (ph.selectedDashboards || []).slice();
    var idx = -1;
    cur.forEach(function (c, k) { if (c.project === project && c.id === id) idx = k; });
    if (idx >= 0) cur.splice(idx, 1);
    else {
      if (cur.length >= 4) { toast({ level: 'error', kind: 'error', title: 'Up to 4 dashboards', body: 'Turn one off first' }); return undefined; }
      cur.push({ project: project, id: id });
    }
    ph.selectedDashboards = cur;
    renderSheet();
    return setSetting('posthogDashboards', cur);
  }

  function canFullscreen() {
    var el = document.documentElement;
    return !!(el.requestFullscreen || el.webkitRequestFullscreen);
  }
  function toggleFullscreen() {
    var el = document.documentElement;
    var on = document.fullscreenElement || document.webkitFullscreenElement;
    try {
      if (on) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
      else {
        var p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
        if (p && p.then) p.then(function () {
          if (screen.orientation && screen.orientation.lock && mode !== 'tv') screen.orientation.lock('landscape').catch(function () { });
        }).catch(function () { });
      }
    } catch (e) { /* not allowed here */ }
    setTimeout(function () { if (state.sheet) renderSheet(); }, 400);
  }

  function loadScreens() {
    if (!isAdmin()) return Promise.resolve();
    api('/api/hooks/status').then(function (r) { state.hookStatus = r; if (state.sheet) renderSheet(); }).catch(function () { });
    return api('/api/screens').then(function (r) { state.screens = r; if (state.sheet) renderSheet(); }).catch(function () { });
  }
  function renderSetupWizardSheet() {
    var sd = state.setupData;
    var h = '<div class="sheet-inner detail-sheet"><div class="sheet-head"><span>Setup &amp; Integrations Wizard</span>' +
      '<button class="btn small" data-close-sheet="1">Done</button></div>';
    if (!sd) {
      h += '<div class="muted">Loading setup status…</div></div>';
      $('sheet').innerHTML = h;
      $('sheet').hidden = false;
      return;
    }
    h += '<div class="sgroup">1. Starter screen preset</div><div class="schips wrap">';
    (sd.presets || []).forEach(function (pr) {
      h += '<button class="schip" data-setup-preset="' + esc(pr.pages == null ? 'all' : pr.pages) + '" title="' + esc(pr.desc) + '">' + esc(pr.name) + '</button>';
    });
    h += '</div><div class="sgroup">Role templates · one tap, merge keeps your pages</div><div class="tpl-grid">';
    ((sd.templates) || []).forEach(function (tpl) {
      h += '<div class="tpl-card"><div class="sl">' + esc(tpl.name) + ' <span class="badge">' + esc(tpl.scope) + '</span></div>' +
        '<div class="sh">' + esc(tpl.desc) + '</div>' +
        '<div class="schips"><button class="schip" data-apply-template="' + esc(tpl.id) + '">Apply here</button>' +
        '<button class="schip" data-pair-template="' + esc(tpl.id) + '">QR pair</button></div></div>';
    });
    h += '</div><div class="sgroup">2. Integration keys (.env · saved with chmod 600)</div>';
    h += '<form id="setup-env-form">';
    (sd.env || []).forEach(function (item) {
      h += '<div class="setup-field"><label>' + esc(item.label) +
        (item.configured ? ' <span class="badge ok">set · ' + esc(item.hint) + '</span>' : ' <span class="badge">unset</span>') + '</label>' +
        '<input type="' + (item.secret ? 'password' : 'text') + '" name="' + esc(item.key) + '" placeholder="' + esc(item.configured ? 'Leave blank to keep current' : item.placeholder) + '" autocomplete="off" /></div>';
    });
    h += '<div class="setup-btns"><button class="btn approve" type="button" data-setup-save="1">Save keys &amp; refresh</button></div></form>';
    h += '<div class="sgroup">3. Test live connections</div><div class="schips wrap">';
    ['posthog', 'github', 'appStore', 'stripe'].forEach(function (k) {
      var res = state.setupTests[k];
      var cls = res ? (res.ok ? ' on' : '') : '';
      h += '<button class="schip' + cls + '" data-setup-test="' + k + '">Test ' + k + (res ? (res.ok ? ' ✓' : ' ✗') : '') + '</button>';
    });
    h += '</div>';
    Object.keys(state.setupTests).forEach(function (k) {
      var r = state.setupTests[k];
      h += '<div class="sh ' + (r.ok ? '' : 'badtxt') + '">' + esc(k) + ': ' + esc(r.ok ? r.detail : r.error) + '</div>';
    });
    h += '</div>';
    $('sheet').innerHTML = h;
    $('sheet').hidden = false;
  }

  function renderEditorSheet() {
    var ed = state.editorData;
    var h = '<div class="sheet-inner detail-sheet"><div class="sheet-head"><span>Macro Pad &amp; Tickers Editor</span>' +
      '<button class="btn small" data-close-sheet="1">Done</button></div>';
    if (!ed) {
      h += '<div class="muted">Loading config…</div></div>';
      $('sheet').innerHTML = h;
      $('sheet').hidden = false;
      return;
    }
    h += '<div class="sgroup">Live preview · exactly what the pad renders</div><div class="ed-preview">';
    var preview = ed.preview || { macroPages: ed.macroPages || [], tickers: ed.tickers || [], errors: [] };
    (preview.macroPages || []).forEach(function (pg) {
      h += '<div class="sl">' + esc(pg.name) + '</div><div class="ed-keys">';
      (pg.buttons || []).forEach(function (b) {
        h += '<span class="key ed-key ' + esc(b.color || 'gray') + '"><span class="kicon">' + esc(b.icon || '◎') + '</span>' +
          '<span class="klabel">' + esc(b.label) + '<span class="knote">' + esc(b.scope || 'act') + '</span></span></span>';
      });
      if (!(pg.buttons || []).length) h += '<span class="muted">No buttons</span>';
      h += '</div>';
    });
    (preview.errors || []).forEach(function (e) { h += '<div class="sh badtxt">' + esc(e) + '</div>'; });
    h += '</div>';
    h += '<div class="sgroup">Macro Pad buttons · reorder, duplicate, test, remove</div>';
    (ed.macroPages || []).forEach(function (pg, pi) {
      h += '<div class="sl" style="margin-top:8px">' + esc(pg.name) + '</div><div class="schips wrap">';
      (pg.buttons || []).forEach(function (b, bi) {
        h += '<span class="ed-btn"><button class="schip" data-ed-move-macro="' + pi + '|' + bi + '|-1" title="Move earlier">←</button>' +
          '<button class="schip" data-ed-test-macro="' + esc(b.id) + '" title="Test run on host">' + esc(b.label) + ' ▶</button>' +
          '<button class="schip" data-ed-move-macro="' + pi + '|' + bi + '|1" title="Move later">→</button>' +
          '<button class="schip" data-ed-dupe-macro="' + pi + '|' + bi + '" title="Duplicate">⧉</button>' +
          '<button class="schip" data-ed-del-macro="' + pi + '|' + bi + '" title="Remove">×</button></span>';
      });
      h += '</div>';
    });
    h += '<form id="ed-macro-form" class="setup-field">' +
      '<input name="page" placeholder="Page name (e.g. Apps)" value="' + esc((ed.macroPages[0] && ed.macroPages[0].name) || 'Custom') + '" />' +
      '<input name="label" placeholder="Button label (e.g. Linear)" style="margin-top:6px" />' +
      '<input name="url" placeholder="URL (https://...) or macOS App name" style="margin-top:6px" />' +
      '<input name="icon" placeholder="Icon (one symbol, optional)" maxlength="4" style="margin-top:6px" />' +
      '<input name="color" placeholder="Color: blue green amber red violet gray" style="margin-top:6px" />' +
      '<input name="scope" placeholder="Minimum scope: act or admin (optional)" style="margin-top:6px" />' +
      '<div class="setup-btns"><button class="btn small approve" type="button" data-ed-add-macro="1">Add macro button</button></div></form>';

    h += '<div class="sgroup">Business Tickers</div><div class="schips wrap">';
    (ed.tickers || []).forEach(function (tk, ti) {
      h += '<button class="schip" data-ed-del-ticker="' + ti + '" title="Tap to remove">' + esc(tk.label || tk.id) + ' (' + esc(tk.type) + ') ×</button>';
    });
    if (!(ed.tickers || []).length) h += '<div class="muted">No tickers yet.</div>';
    h += '</div><form id="ed-ticker-form" class="setup-field">' +
      '<input name="label" placeholder="Ticker label (e.g. Active Users)" />' +
      '<input name="url" placeholder="JSON endpoint URL (https://...)" style="margin-top:6px" />' +
      '<input name="path" placeholder="JSON dot path (e.g. data.count)" style="margin-top:6px" />' +
      '<div class="setup-btns"><button class="btn small approve" type="button" data-ed-add-ticker="1">Add JSON ticker</button></div></form>';
    h += '</div>';
    $('sheet').innerHTML = h;
    $('sheet').hidden = false;
  }

  function saveMacroPages(el, pages) {
    return feedback(el, api('/api/config/macro', 'POST', { pages: pages }).then(function () {
      state.editorData.macroPages = pages;
      return api('/api/config/editors');
    }).then(function (r) {
      state.editorData = r;
      if (state.sheet && state.editorSheet) renderEditorSheet();
    }), true);
  }
  function openEditorSheet() {
    state.detailTile = null; state.detailGithub = null; state.appPicker = false; state.setupWizard = false; state.editorSheet = true; state.sheet = true;
    renderEditorSheet();
    api('/api/config/editors').then(function (r) {
      state.editorData = r;
      if (state.sheet && state.editorSheet) renderEditorSheet();
    }).catch(function () { });
  }

  function openSheet() { state.detailTile = null; state.detailGithub = null; state.appPicker = false; state.setupWizard = false; state.editorSheet = false; state.sheet = true; renderSheet(); loadScreens(); }
  function openDashTile(key) { state.detailGithub = null; state.appPicker = false; state.setupWizard = false; state.editorSheet = false; state.detailTile = key; state.sheet = true; renderDashTileSheet(key); }
  function openGithubView(view) { state.detailTile = null; state.appPicker = false; state.setupWizard = false; state.editorSheet = false; state.detailGithub = view; state.sheet = true; renderGithubSheet(view); }
  function openSetupWizard() {
    state.detailTile = null; state.detailGithub = null; state.appPicker = false; state.editorSheet = false; state.setupWizard = true; state.setupTests = {}; state.sheet = true;
    renderSetupWizardSheet();
    api('/api/setup/status').then(function (r) {
      state.setupData = r;
      if (state.sheet && state.setupWizard) renderSetupWizardSheet();
    }).catch(function () { });
  }
  function openAppPicker() {
    state.detailTile = null; state.detailGithub = null; state.setupWizard = false; state.editorSheet = false; state.appPicker = true; state.appFilter = ''; state.sheet = true;
    renderAppPickerSheet();
    api('/api/apps').then(function (r) {
      state.installedApps = (r && r.apps) ? r.apps : [];
      if (state.sheet && state.appPicker) renderAppPickerSheet();
    }).catch(function () {
      state.installedApps = [];
      if (state.sheet && state.appPicker) renderAppPickerSheet();
    });
  }
  function renderAgentTimelineSheet() {
    var tl = state.agentTimeline;
    var h = '<div class="sheet-inner detail-sheet"><div class="sheet-head"><span>Agent Timeline</span>' +
      '<button class="btn small" data-close-sheet="1">Done</button></div>';
    if (!tl || tl.loading) {
      h += '<div class="muted">Loading recent turns &amp; tool calls…</div></div>';
      $('sheet').innerHTML = h;
      $('sheet').hidden = false;
      return;
    }
    var items = tl.items || [];
    if (!items.length) {
      h += '<div class="muted">No local transcript turns recorded for this session yet.</div></div>';
    } else {
      h += '<div class="tl-list">';
      items.forEach(function (it) {
        h += '<div class="tl-row ' + esc(it.kind) + '"><div class="tl-top"><span class="tl-kind">' +
          esc(it.kind === 'tool' ? (it.tool || 'tool') : 'Prompt') + '</span>' +
          (it.ts ? '<span class="gh-age">' + esc(ago(it.ts)) + '</span>' : '') + '</div>' +
          '<div class="tl-text">' + esc(it.text || '—') + '</div></div>';
      });
      h += '</div></div>';
    }
    $('sheet').innerHTML = h;
    $('sheet').hidden = false;
  }

  function openAgentTimeline(id) {
    state.detailTile = null; state.detailGithub = null; state.appPicker = false; state.setupWizard = false; state.editorSheet = false;
    state.agentTimeline = { id: id, loading: true, items: [] };
    state.sheet = true;
    renderAgentTimelineSheet();
    api('/api/agents/' + encodeURIComponent(id) + '/timeline').then(function (r) {
      state.agentTimeline = { id: id, loading: false, items: (r && r.items) || [] };
      if (state.sheet && state.agentTimeline) renderAgentTimelineSheet();
    }).catch(function () {
      state.agentTimeline = { id: id, loading: false, items: [] };
      if (state.sheet && state.agentTimeline) renderAgentTimelineSheet();
    });
  }

  function closeSheet() { state.sheet = false; state.detailTile = null; state.detailGithub = null; state.appPicker = false; state.setupWizard = false; state.editorSheet = false; state.agentTimeline = null; $('sheet').hidden = true; renderPendingBar(); }

  function togglePage(id) {
    var all = ['needs', 'limits', 'sites', 'tokens', 'costs', 'analytics', 'dashboards', 'business', 'search', 'apps', 'release', 'github', 'focus', 'agents', 'macro', 'mac'];
    var sp = screenProfile();
    if (sp && !isAdmin()) {
      toast({ level: 'info', kind: 'info', title: 'Pages are set by this screen profile', body: 'Change it from Devices & Setup on the host' });
      return;
    }
    var current = allowedList() || all.filter(function (g) { return !(mode === 'tv' && g === 'macro'); });
    var i = current.indexOf(id);
    if (i >= 0) current.splice(i, 1); else current.push(id);
    if (!current.length) current = ['tokens'];
    if (sp) {
      // Keep the host profile and the screen in step instead of writing a
      // local list the profile would override on the next render.
      api('/api/screens/' + encodeURIComponent(sp.screenId) + '/profile', 'POST', { template: sp.template, pages: current.slice() })
        .then(function () { return poll(); })
        .catch(function (e) { toast({ level: 'warn', kind: 'info', title: 'Profile not saved', body: e.message }); });
      return;
    }
    store.set('spareglass.pages', current.length === all.length ? '' : current.join(','));
    render();
  }

  // ---------- alerts: toast, sound, flash ----------
  function unlockAudio() {
    if (state.audio) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try { state.audio = new Ctx(); if (state.audio.resume) state.audio.resume(); } catch (e) { state.audio = null; }
  }
  function tone(freqs, step, vol) {
    var ctx = state.audio;
    if (!ctx) return;
    var t0 = ctx.currentTime + 0.02;
    freqs.forEach(function (f, i) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + i * step);
      g.gain.exponentialRampToValueAtTime(vol, t0 + i * step + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * step + step * 1.6);
      o.connect(g); g.connect(ctx.destination);
      o.start(t0 + i * step); o.stop(t0 + i * step + step * 1.8);
    });
  }
  function flash(level) {
    var el = $('flash');
    el.className = 'flash ' + level;
    el.hidden = false;
    setTimeout(function () { el.hidden = true; }, 2600);
  }
  function toast(a) {
    var el = $('toast');
    el.className = 'toast ' + a.level;
    el.setAttribute('data-goto', a.kind === 'agent' ? 'agents' : (a.kind === 'ticker' ? 'business' : 'focus'));
    el.innerHTML = '<b>' + esc(a.title) + '</b>' + (a.body ? '<span>' + esc(a.body) + '</span>' : '');
    el.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.hidden = true; }, a.level === 'attention' ? 12000 : 6000);
  }
  function sendNotification(a) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      var n = new Notification(a.title || 'Spareglass', { body: a.body || '' });
      n.onclick = function () { window.focus(); goTo('needs'); n.close(); };
    } catch (e) { /* ignore */ }
  }
  function onAlert(a) {
    if (!a || Date.now() - a.at > 60000) return;
    toast(a);
    if (a.quiet) return;
    if (a.level === 'attention') {
      if (prefs.sound) tone([660, 880, 660, 880], 0.14, 0.25);
      if (prefs.flash) flash('attention');
      if (prefs.notify) sendNotification(a);
      if (prefs.jump && state.pageIds.indexOf('needs') >= 0 && mode !== 'tv') {
        state.peekUntil = Date.now() + 120000;
        goTo('needs'); state.pausedUntil = Date.now() + 120000;
        renderTakeover();
        renderAmbient();
      }
    } else if (a.level === 'done') {
      if (prefs.notifyDone) sendNotification(a);
      if (prefs.soundDone) tone([523, 784], 0.18, 0.18);
    } else if (a.kind === 'ticker') {
      if (prefs.soundTicker) tone([784, 988, 1319], 0.09, 0.15);
      if (prefs.flash) flash('info');
    }
  }

  // ---------- status + clock ----------
  function tick() {
    var now = new Date();
    var t = pad(now.getHours()) + ':' + pad(now.getMinutes());
    $('clock').textContent = t;
    var tc = $('to-clock'); if (tc) tc.textContent = t;
    $('date').textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    applyLuminosity();

    var cds = document.querySelectorAll('[data-countdown]');
    for (var i = 0; i < cds.length; i++) cds[i].textContent = mmss(Number(cds[i].getAttribute('data-countdown')) - Date.now());
    var arcs = document.querySelectorAll('[data-ring-end]');
    for (var j = 0; j < arcs.length; j++) {
      var s = Number(arcs[j].getAttribute('data-ring-start')), e = Number(arcs[j].getAttribute('data-ring-end')), c = Number(arcs[j].getAttribute('data-ring-c'));
      var frac = Math.max(0, Math.min(1, (e - Date.now()) / (e - s)));
      arcs[j].setAttribute('stroke-dashoffset', (c * (1 - frac)).toFixed(1));
    }
    if (!$('takeover').hidden && Date.now() < state.peekUntil) $('takeover').hidden = true;

    var st = $('status'), txt = $('status-text');
    if (state.failing) {
      st.className = 'offline';
      var who = (state.data && state.data.platform && state.data.platform.name) || 'Server';
      txt.textContent = (state.lastOk ? who + ' offline · last ' + hm(state.lastOk) : who + ' unreachable') +
        (state.netError ? ' (' + state.netError + ' · ' + (base || location.host) + ')' : '');
    } else if (state.renderError) {
      st.className = 'offline';
      txt.textContent = 'Screen error: ' + state.renderError;
    } else if (state.data && state.data.generatedAt) {
      st.className = state.live ? 'ok live' : 'ok';
      var next = state.data.generatedAt + state.data.refreshSeconds * 1000;
      txt.textContent = 'Updated ' + hm(state.data.generatedAt) + ' · next ' + hm(next);
    }
  }

  // ---------- network ----------
  function api(path, method, body) {
    var opt = { method: method || 'GET', headers: { 'X-Spareglass-Token': token }, cache: 'no-store' };
    if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch(base + path, opt).then(function (r) {
      if (r.status === 401) { showSetup(); throw new Error('unauthorized'); }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
        return j;
      });
    });
  }

  function poll() {
    return api('/api/data').then(function (d) {
      state.data = d;
      state.lastOk = Date.now();
      state.failing = false;
      state.netError = '';
      try { store.set('spareglass.last', JSON.stringify(d)); } catch (e) { /* quota */ }
      safeRender();
      tick();
    }, function (err) {
      state.failing = true;
      state.netError = err && err.message ? String(err.message) : 'network error';
      tick();
    });
  }

  // A bug in one page must not look like the Mac is down: show it, report it
  // to the Mac's log, and keep the rest of the screen working.
  function safeRender() {
    try { render(); state.renderError = ''; }
    catch (e) {
      var msg = (e && e.message) || String(e);
      if (msg !== state.renderError) {
        state.renderError = msg;
        try { api('/api/client-error', 'POST', { message: msg, stack: String((e && e.stack) || '').slice(0, 1500), ua: navigator.userAgent }); } catch (e2) { /* ignore */ }
      }
    }
  }

  function connectStream() {
    if (!window.EventSource) return;
    var es = new EventSource(base + '/api/stream?t=' + encodeURIComponent(token));
    function on(type, fn) {
      es.addEventListener(type, function (ev) {
        var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
        if (!state.data) return;
        fn(d);
        safeRender();
      });
    }
    es.onopen = function () { state.live = true; state.failing = false; tick(); };
    es.onerror = function () { state.live = false; };
    on('agents', function (d) { state.data.agents = d; });
    on('focus', function (d) { state.data.focus = d; });
    on('tickers', function (d) { state.data.tickers = d; });
    on('settings', function (d) { state.data.settings = d; });
    on('integrations', function (d) { state.data.integrations = d; });
    on('alert', function (a) { onAlert(a); });
    es.addEventListener('refreshed', function () { poll(); });
  }

  function showSetup() {
    $('setup').hidden = false;
    var form = $('setup-form');
    if (form.getAttribute('data-wired')) return;
    form.setAttribute('data-wired', '1');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var raw = String($('setup-input').value || '').trim();
      var err = $('setup-err');
      if (/^\d{6}$/.test(raw)) {
        err.hidden = true;
        fetch((base || '') + '/api/pair/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: raw }),
        }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Pairing failed'); return j; }); })
          .then(function (j) {
            store.set('spareglass.token', j.token);
            location.replace('/?t=' + encodeURIComponent(j.token) + (mode ? '&mode=' + encodeURIComponent(mode) : ''));
          })
          .catch(function (ex) { err.textContent = ex.message; err.hidden = false; });
        return;
      }
      var m = raw.match(/[?&]t=([^&#\s]+)/);
      var t = m ? decodeURIComponent(m[1]) : (/^[\w-]{8,64}$/.test(raw) ? raw : '');
      if (!t) { err.textContent = 'Enter a ?t= link or a 6-digit pairing code.'; err.hidden = false; return; }
      var origin = '';
      var o = raw.match(/^(https?:\/\/[^\/?#]+)/);
      if (o && o[1] !== location.origin) origin = o[1];
      store.set('spareglass.token', t);
      if (origin && !servedBySpareglass) store.set('spareglass.server', origin);
      location.replace((origin || '') + '/?t=' + encodeURIComponent(t) + (mode ? '&mode=' + encodeURIComponent(mode) : ''));
    });
  }

  // Lets "Add to Home Screen" carry the token into the icon's start URL.
  function linkManifest() {
    var el = $('manifest');
    if (!el || !token) return;
    var q = '?t=' + encodeURIComponent(token) + (mode ? '&mode=' + encodeURIComponent(mode) : '');
    var pages = store.get('spareglass.pages');
    if (pages) q += '&pages=' + encodeURIComponent(pages);
    el.setAttribute('href', 'manifest.webmanifest' + q);
  }

  // ---------- interaction ----------
  var ATTRS = ['data-action', 'data-refresh', 'data-dot', 'data-decide', 'data-answer-option', 'data-answer-send',
    'data-tile-select', 'data-agent-open', 'data-agent-dismiss', 'data-agent-seen', 'data-agent-hide', 'data-agent-interrupt', 'data-agent-stop',
    'data-agent-resume', 'data-prompt-send', 'data-prompt-cancel', 'data-pair-create', 'data-revoke-screen',
    'data-setting', 'data-setting-value', 'data-pref', 'data-pref-value', 'data-page-toggle', 'data-open-sheet', 'data-close-sheet', 'data-opt-tab', 'data-dash-tile', 'data-gh-view', 'data-open-apps', 'data-open-app', 'data-app-toggle', 'data-app-reset', 'data-open-setup', 'data-setup-preset', 'data-setup-save', 'data-setup-test', 'data-check-update', 'data-apply-update', 'data-open-editor', 'data-ed-add-macro', 'data-ed-del-macro', 'data-ed-move-macro', 'data-ed-dupe-macro', 'data-ed-test-macro', 'data-ed-add-ticker', 'data-ed-del-ticker', 'data-apply-template', 'data-pair-template', 'data-enter-ambient', 'data-layout-mode', 'data-expand-page', 'data-install-hooks', 'data-agent-timeline', 'data-agent-filter', 'data-agent-pin', 'data-agent-compact',
    'data-macro-page', 'data-focus-start', 'data-focus-stop', 'data-goto', 'data-ph-project', 'data-ph-browse', 'data-ph-dash', 'data-fullscreen', 'data-section'];
  function findTarget(el) {
    while (el && el !== document) {
      if (el.getAttribute) for (var i = 0; i < ATTRS.length; i++) if (el.hasAttribute(ATTRS[i])) return { el: el, attr: ATTRS[i], val: el.getAttribute(ATTRS[i]) };
      if (el.tagName === 'A' && el.getAttribute('href')) return { el: el, attr: 'link' };
      if (el.id === 'takeover' || el.id === 'sheet' || el.id === 'ambient') return { el: el, attr: el.id };
      el = el.parentNode;
    }
    return null;
  }
  function feedback(el, promise, refresh) {
    var cls = el.className.replace(/\s*(busy|done|fail)\b/g, '');
    el.className = cls + ' busy';
    return promise.then(function () {
      el.className = cls + ' done';
      if (refresh) poll();
    }).catch(function (e) {
      el.className = cls + ' fail';
      toast({ level: 'error', kind: 'error', title: 'Could not do that', body: e.message });
    }).then(function () { setTimeout(function () { el.className = cls; }, 1400); });
  }
  function setSetting(key, value) {
    var body = {}; body[key] = value;
    if (state.data && state.data.settings) state.data.settings[key] = value;
    render();
    return api('/api/settings', 'POST', body).then(function (s) { state.data.settings = s; render(); });
  }

  function onClick(ev) {
    unlockAudio();
    var t = findTarget(ev.target);
    if (!t) {
      if (mode === 'tv' && !state.sheet) {
        var sel = window.getSelection && String(window.getSelection() || '');
        if (sel) return;
        var node = ev.target;
        while (node && node !== document) {
          var tag = node.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || tag === 'LABEL') return;
          if (node.getAttribute && node.getAttribute('data-page-id')) {
            pause();
            var pid = node.getAttribute('data-page-id');
            state.expandedPage = (state.expandedPage === pid ? null : pid);
            render();
            return;
          }
          node = node.parentNode;
        }
      }
      if (mode !== 'tv') { pause(); setPage(state.page + 1); }
      return;
    }
    pause();
    var v = t.val, parts = v ? v.split('|') : [];
    switch (t.attr) {
      case 'takeover': state.peekUntil = Date.now() + 60000; $('takeover').hidden = true; return;
      case 'ambient': state.ambientOn = false; state.lastInteraction = Date.now(); $('ambient').hidden = true; return;
      case 'data-agent-timeline': return openAgentTimeline(v);
      case 'data-agent-filter': state.agentFilter = v; return render();
      case 'data-agent-pin': togglePinAgent(v); return render();
      case 'data-agent-compact':
        return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/prompt', 'POST', { text: '/compact' }).then(function () {
          toast({ level: 'info', kind: 'info', title: 'Sent /compact', body: 'Compacting context window' });
        }), true);
      case 'data-install-hooks':
        return feedback(t.el, api('/api/hooks/install', 'POST', {}).then(function (r) {
          state.hookStatus = r && r.status ? r.status : state.hookStatus;
          toast({ level: 'info', kind: 'info', title: 'Hooks updated', body: 'Restart running Claude/Codex sessions to pick them up' });
          if (state.sheet) renderSheet();
        }));
      case 'data-opt-tab':
        state.optTab = v || 'quick';
        return renderSheet(true);
      case 'data-expand-page':
        state.expandedPage = (state.expandedPage === v ? null : v);
        return render();
      case 'data-enter-ambient': closeSheet(); state.ambientOn = true; renderAmbient(); return;
      case 'data-layout-mode':
        mode = v === 'tv' ? 'tv' : 'phone';
        store.set('spareglass.mode', mode);
        document.body.classList.toggle('tv', mode === 'tv');
        document.body.classList.toggle('tablet', mode === 'tv' && isTablet);
        render();
        if (state.sheet) renderSheet();
        return;
      case 'sheet': if (ev.target.id === 'sheet') closeSheet(); return;
      case 'data-dot': return setPage(Number(v));
      case 'data-goto': $('toast').hidden = true; state.peekUntil = Date.now() + 60000; renderTakeover(); return goTo(v);
      case 'data-macro-page': state.macroPage = Number(v); return render();
      case 'data-tile-select': state.selectedTile = (state.selectedTile === v ? null : v); return render();
      case 'data-open-sheet': return openSheet();
      case 'data-close-sheet': return closeSheet();
      case 'data-dash-tile': return openDashTile(v);
      case 'data-gh-view': return openGithubView(v);
      case 'data-open-apps': return openAppPicker();
      case 'data-open-setup': return openSetupWizard();
      case 'data-open-editor': return openEditorSheet();
      case 'data-ed-del-macro': {
        if (!state.editorData) return;
        var pi = Number(parts[0]), bi = Number(parts[1]);
        var pgs = JSON.parse(JSON.stringify(state.editorData.macroPages || []));
        if (pgs[pi] && pgs[pi].buttons) pgs[pi].buttons.splice(bi, 1);
        return feedback(t.el, api('/api/config/macro', 'POST', { pages: pgs }).then(function () {
          state.editorData.macroPages = pgs;
          if (state.sheet && state.editorSheet) renderEditorSheet();
        }), true);
      }
      case 'data-ed-move-macro': {
        if (!state.editorData) return;
        var mpi = Number(parts[0]), mbi = Number(parts[1]), dir = Number(parts[2]);
        var mpgs = JSON.parse(JSON.stringify(state.editorData.macroPages || []));
        var btns = mpgs[mpi] && mpgs[mpi].buttons;
        var swap = mbi + dir;
        if (!btns || swap < 0 || swap >= btns.length) return;
        var tmpB = btns[mbi]; btns[mbi] = btns[swap]; btns[swap] = tmpB;
        return saveMacroPages(t.el, mpgs);
      }
      case 'data-ed-dupe-macro': {
        if (!state.editorData) return;
        var dpi = Number(parts[0]), dbi = Number(parts[1]);
        var dpgs = JSON.parse(JSON.stringify(state.editorData.macroPages || []));
        var srcB = dpgs[dpi] && dpgs[dpi].buttons && dpgs[dpi].buttons[dbi];
        if (!srcB) return;
        var copyB = JSON.parse(JSON.stringify(srcB));
        copyB.id = srcB.id + '-copy-' + Date.now().toString(36);
        copyB.label = srcB.label + ' copy';
        dpgs[dpi].buttons.splice(dbi + 1, 0, copyB);
        return saveMacroPages(t.el, dpgs);
      }
      case 'data-ed-test-macro':
        return feedback(t.el, api('/api/action/' + encodeURIComponent(v), 'POST'), true);
      case 'data-apply-template':
        return feedback(t.el, api('/api/evolution/template', 'POST', { templateId: v, mode: 'merge' }).then(function (r) {
          if (r && r.template && r.template.pages) {
            store.set('spareglass.pages', r.template.pages.join(','));
            if (r.template.mode) {
              mode = r.template.mode;
              store.set('spareglass.mode', mode);
              document.body.classList.toggle('tv', mode === 'tv');
              if (mode !== 'tv') document.body.classList.remove('tablet');
            }
          }
          toast({ level: 'info', kind: 'info', title: 'Template applied', body: (r && r.template && r.template.name) || v });
          return poll();
        }), true);
      case 'data-pair-template':
        return api('/api/screens/pair', 'POST', { templateId: v }).then(function (r) {
          state.pairCode = r;
          state.optTab = 'admin';
          state.setupWizard = false; state.editorSheet = false; state.sheet = true;
          renderSheet(true); loadScreens();
        });
      case 'data-ed-add-macro': {
        var f = $('ed-macro-form');
        if (!f || !state.editorData) return;
        var pName = (f.querySelector('[name="page"]').value || 'Custom').trim();
        var lbl = (f.querySelector('[name="label"]').value || '').trim();
        var target = (f.querySelector('[name="url"]').value || '').trim();
        if (!lbl || !target) return;
        var isUrl = /^https?:\/\//i.test(target);
        var iconIn = (f.querySelector('[name="icon"]') || {}).value || '';
        var colorIn = ((f.querySelector('[name="color"]') || {}).value || '').trim().toLowerCase();
        var scopeIn = ((f.querySelector('[name="scope"]') || {}).value || '').trim().toLowerCase();
        var btn = isUrl
          ? { id: 'm-' + Date.now().toString(36), label: lbl, icon: iconIn || '↗', color: colorIn || 'blue', type: 'url', value: target }
          : { id: 'm-' + Date.now().toString(36), label: lbl, icon: iconIn || '◎', color: colorIn || 'gray', type: 'open', args: ['-a', target] };
        if (scopeIn === 'act' || scopeIn === 'admin') btn.scope = scopeIn;
        var pgs2 = JSON.parse(JSON.stringify(state.editorData.macroPages || []));
        var pgObj = pgs2.find(function (x) { return x.name.toLowerCase() === pName.toLowerCase(); });
        if (!pgObj) { pgObj = { name: pName, buttons: [] }; pgs2.push(pgObj); }
        pgObj.buttons.push(btn);
        return feedback(t.el, api('/api/config/macro', 'POST', { pages: pgs2 }).then(function () {
          state.editorData.macroPages = pgs2;
          if (state.sheet && state.editorSheet) renderEditorSheet();
        }), true);
      }
      case 'data-ed-del-ticker': {
        if (!state.editorData) return;
        var tks = JSON.parse(JSON.stringify(state.editorData.tickers || []));
        tks.splice(Number(v), 1);
        return feedback(t.el, api('/api/config/tickers', 'POST', { tickers: tks }).then(function () {
          state.editorData.tickers = tks;
          if (state.sheet && state.editorSheet) renderEditorSheet();
        }), true);
      }
      case 'data-ed-add-ticker': {
        var tf = $('ed-ticker-form');
        if (!tf || !state.editorData) return;
        var tLbl = (tf.querySelector('[name="label"]').value || '').trim();
        var tUrl = (tf.querySelector('[name="url"]').value || '').trim();
        var tPath = (tf.querySelector('[name="path"]').value || '').trim();
        if (!tLbl || !tUrl) return;
        var tks2 = JSON.parse(JSON.stringify(state.editorData.tickers || []));
        tks2.push({ id: 't-' + Date.now().toString(36), label: tLbl, type: 'json', url: tUrl, path: tPath, format: 'number' });
        return feedback(t.el, api('/api/config/tickers', 'POST', { tickers: tks2 }).then(function () {
          state.editorData.tickers = tks2;
          if (state.sheet && state.editorSheet) renderEditorSheet();
        }), true);
      }
      case 'data-setup-preset':
        store.set('spareglass.pages', v === 'all' ? '' : v);
        toast({ level: 'info', kind: 'info', title: 'Preset applied', body: 'Screen pages updated' });
        return render();
      case 'data-setup-save': {
        var form = $('setup-env-form');
        if (!form) return;
        var vals = {};
        var inputs = form.querySelectorAll('input[name]');
        for (var i = 0; i < inputs.length; i++) {
          if (inputs[i].value && inputs[i].value.trim()) vals[inputs[i].name] = inputs[i].value.trim();
        }
        return feedback(t.el, api('/api/setup/env', 'POST', { values: vals }).then(function (r) {
          if (state.setupData && r && r.env) state.setupData.env = r.env;
          if (state.sheet && state.setupWizard) renderSetupWizardSheet();
          toast({ level: 'info', kind: 'info', title: 'Saved to .env', body: 'Integrations refreshing' });
        }), true);
      }
      case 'data-setup-test':
        return feedback(t.el, api('/api/setup/test', 'POST', { name: v }).then(function (r) {
          state.setupTests[v] = r;
          if (state.sheet && state.setupWizard) renderSetupWizardSheet();
        }));
      case 'data-check-update':
        return feedback(t.el, api('/api/update/check').then(function (r) {
          state.updateInfo = r;
          if (state.sheet) renderSheet();
        }));
      case 'data-apply-update':
        return feedback(t.el, api('/api/update/apply', 'POST', {}).then(function () {
          toast({ level: 'info', kind: 'info', title: 'Updated!', body: 'Restart Spareglass to run the new version' });
          state.updateInfo = null;
          if (state.sheet) renderSheet();
        }));
      case 'data-open-app': return feedback(t.el, api('/api/apps/open', 'POST', { name: v }));
      case 'data-app-reset': return setSetting('pinnedApps', null).then(function () { if (state.sheet && state.appPicker) renderAppPickerSheet(); });
      case 'data-app-toggle': {
        var curApps = (state.data && state.data.settings && Array.isArray(state.data.settings.pinnedApps))
          ? state.data.settings.pinnedApps.slice() : [];
        var idx = curApps.indexOf(v);
        if (idx >= 0) curApps.splice(idx, 1);
        else if (curApps.length < 24) curApps.push(v);
        return setSetting('pinnedApps', curApps).then(function () { if (state.sheet && state.appPicker) renderAppPickerSheet(); });
      }
      case 'data-pref':
        prefs[v] = !prefs[v]; savePrefs();
        if (v === 'keepAwake') keepAwake();
        if (v === 'nightDim') applyLuminosity();
        if ((v === 'notify' || v === 'notifyDone') && prefs[v] && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          Notification.requestPermission();
        }
        return render();
      case 'data-pref-value':
        prefs[parts[0]] = isNaN(Number(parts[1])) ? parts[1] : Number(parts[1]);
        savePrefs();
        if (parts[0] === 'brightness') applyLuminosity();
        return render();
      case 'data-page-toggle': return togglePage(v);
      case 'data-setting': return setSetting(v, !(state.data.settings && state.data.settings[v]));
      case 'data-setting-value': return setSetting(parts[0], isNaN(Number(parts[1])) ? parts[1] : Number(parts[1]));
      case 'data-action': return feedback(t.el, api('/api/action/' + encodeURIComponent(v), 'POST'));
      case 'data-refresh': return feedback(t.el, api('/api/refresh', 'POST'), true);
      case 'data-decide': {
        var rInp = document.querySelector('[data-dreply="' + parts[0] + '|' + parts[1] + '"]');
        var rMsg = rInp && rInp.value ? rInp.value.trim() : '';
        return feedback(t.el, api('/api/agents/' + encodeURIComponent(parts[0]) + '/decide', 'POST', { requestId: parts[1], behavior: parts[2], message: rMsg || undefined }));
      }
      case 'data-answer-option': return feedback(t.el, api('/api/agents/' + encodeURIComponent(parts[0]) + '/answer', 'POST', { promptId: parts[1], answer: parts.slice(2).join('|') }));
      case 'data-answer-send': {
        var inp = document.querySelector('[data-qinput="' + v + '"]');
        var txt = inp ? String(inp.value || '').trim() : '';
        if (!txt) return undefined;
        return feedback(t.el, api('/api/agents/' + encodeURIComponent(parts[0]) + '/answer', 'POST', { promptId: parts[1], answer: txt }));
      }
      case 'data-pair-create':
        return api('/api/screens/pair', 'POST', { scope: parts[0], name: parts[1] }).then(function (r) { state.pairCode = r; renderSheet(); });
      case 'data-revoke-screen':
        return feedback(t.el, api('/api/screens/' + encodeURIComponent(v) + '/revoke', 'POST').then(function () { return loadScreens(); }));
      case 'data-agent-open': return feedback(t.el, api('/api/agents/' + encodeURIComponent(parts[0]) + '/open', 'POST', { target: parts[1] }));
      case 'data-agent-dismiss': return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/dismiss', 'POST'), true);
      case 'data-agent-seen': return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/seen', 'POST'));
      case 'data-agent-hide': return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/hide', 'POST'));
      case 'data-agent-interrupt': return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/interrupt', 'POST'));
      case 'data-agent-resume': return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/resume', 'POST'));
      case 'data-prompt-send': {
        var pinp = document.querySelector('[data-pinput="' + v + '"]');
        var ptxt = pinp ? String(pinp.value || '').trim() : '';
        if (!ptxt) return undefined;
        return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/prompt', 'POST', { prompt: ptxt }));
      }
      case 'data-prompt-cancel': return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/prompt/cancel', 'POST'));
      case 'data-agent-stop': {
        if (!state.stopConfirm || state.stopConfirm.id !== v || state.stopConfirm.until <= Date.now()) {
          state.stopConfirm = { id: v, until: Date.now() + 4000 };
          render();
          setTimeout(function () { if (state.stopConfirm && state.stopConfirm.until <= Date.now()) { state.stopConfirm = null; render(); } }, 4100);
          return undefined;
        }
        state.stopConfirm = null;
        return feedback(t.el, api('/api/agents/' + encodeURIComponent(v) + '/stop', 'POST', { confirm: true }));
      }
      case 'data-focus-start': state.peekUntil = 0; return feedback(t.el, api('/api/focus/start', 'POST', { minutes: Number(v) }), true);
      case 'data-focus-stop': return feedback(t.el, api('/api/focus/stop', 'POST'), true);
      case 'data-ph-project': return togglePhProject(v);
      case 'data-ph-browse': state.dashProject = v; return renderSheet();
      case 'data-ph-dash': return togglePhDash(parts[0], parts[1]);
      case 'data-fullscreen': return toggleFullscreen();
      case 'data-section': return goSection(Number(v));
      default: return undefined;
    }
  }

  function pause() { state.pausedUntil = Date.now() + PAUSE_AFTER_TOUCH; }

  var touchX = null;
  function onTouchStart(e) { unlockAudio(); touchX = e.touches[0].clientX; }
  function onTouchEnd(e) {
    if (touchX == null || state.sheet) return;
    var dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 50 && $('takeover').hidden) {
      pause();
      setPage(state.page + (dx < 0 ? 1 : -1));
      e.preventDefault();
    }
  }

  // D-pad: arrows move focus between buttons on TV, flip pages on phones.
  function onKey(e) {
    unlockAudio();
    var k = e.keyCode;
    if (k === 10009 || k === 27) {
      if (state.sheet) { closeSheet(); e.preventDefault(); }
      else if (state.expandedPage) { state.expandedPage = null; render(); e.preventDefault(); }
      return;
    }
    var scope = state.sheet ? '#sheet button' : '.page.active button, body.tv .page button';
    var btns = Array.prototype.slice.call(document.querySelectorAll(scope));
    var idx = btns.indexOf(document.activeElement);
    if (k >= 37 && k <= 40) {
      if (mode === 'tv' || idx >= 0 || state.sheet) {
        if (!btns.length) return;
        var step = (k === 37 || k === 38) ? -1 : 1;
        btns[idx < 0 ? 0 : Math.max(0, Math.min(btns.length - 1, idx + step))].focus();
      } else {
        setPage(state.page + (k === 37 || k === 38 ? -1 : 1));
      }
      pause();
      e.preventDefault();
    } else if (k === 13 && document.activeElement && document.activeElement.click) {
      document.activeElement.click();
      e.preventDefault();
    }
  }

  // ---------- screen care ----------
  // Keeps the screen from locking. The Wake Lock API only exists on HTTPS pages,
  // so on a plain-HTTP home network a tiny silent looping video does the job
  // (browsers keep the screen on while a video plays). Browsers only start a
  // video after a tap, so the first tap anywhere arms it.
  var KEEPAWAKE_MP4 = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAkzbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAD6AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAA4h0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAA+gAAAAAAABAAAAAAMAbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAoABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACq21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAmtzdGJsAAAAt3N0c2QAAAAAAAAAAQAAAKdhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALWF2Y0MBQsAe/+EAFmdCwB7aEJsBEAAAAwAQAAADAUDxYuoBAARozjyAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAB/YAAAf2AAAAGHN0dHMAAAAAAAAAAQAAACgAAAQAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAEAAAABAAAAtHN0c3oAAAAAAAAAAAAAACgAAAKcAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAAsHN0Y28AAAAAAAAAKAAACXgAAAwgAAAMMQAADEIAAAxTAAAMZAAADHUAAAyKAAAMmwAADKwAAAy9AAAMzgAADN8AAAzwAAANBQAADRYAAA0nAAANOAAADUkAAA1aAAANbwAADYAAAA2RAAANogAADbMAAA3EAAAN1QAADeoAAA37AAAODAAADh0AAA4uAAAOPwAADlQAAA5lAAAOdgAADocAAA6YAAAOqQAADroAAATVdHJhawAAAFx0a2hkAAAAAwAAAAAAAAAAAAAAAgAAAAAAAA+gAAAAAAAAAAAAAAABAQAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAJGVkdHMAAAAcZWxzdAAAAAAAAAABAAAPoAAABAAAAQAAAAAETW1kaWEAAAAgbWRoZAAAAAAAAAAAAAAAAAAAViIAAVyIVcQAAAAAAC1oZGxyAAAAAAAAAABzb3VuAAAAAAAAAAAAAAAAU291bmRIYW5kbGVyAAAAA/htaW5mAAAAEHNtaGQAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAA7xzdGJsAAAAfnN0c2QAAAAAAAAAAQAAAG5tcDRhAAAAAAAAAAEAAAAAAAAAAAABABAAAAAAViIAAAAAADZlc2RzAAAAAAOAgIAlAAIABICAgBdAFQAAAAAAPoAAAALZBYCAgAUTiFblAAaAgIABAgAAABRidHJ0AAAAAAAAPoAAAALZAAAAIHN0dHMAAAAAAAAAAgAAAFcAAAQAAAAAAQAAAIgAAAC4c3RzYwAAAAAAAAAOAAAAAQAAAAEAAAABAAAAAgAAAAMAAAABAAAAAwAAAAIAAAABAAAACAAAAAMAAAABAAAACQAAAAIAAAABAAAADwAAAAMAAAABAAAAEAAAAAIAAAABAAAAFQAAAAMAAAABAAAAFgAAAAIAAAABAAAAHAAAAAMAAAABAAAAHQAAAAIAAAABAAAAIgAAAAMAAAABAAAAIwAAAAIAAAABAAAAKQAAAAMAAAABAAABdHN0c3oAAAAAAAAAAAAAAFgAAAAVAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAAtHN0Y28AAAAAAAAAKQAACWMAAAwUAAAMKQAADDoAAAxLAAAMXAAADG0AAAx+AAAMkwAADKQAAAy1AAAMxgAADNcAAAzoAAAM+QAADQ4AAA0fAAANMAAADUEAAA1SAAANYwAADXgAAA2JAAANmgAADasAAA28AAANzQAADd4AAA3zAAAOBAAADhUAAA4mAAAONwAADkgAAA5dAAAObgAADn8AAA6QAAAOoQAADrIAAA7DAAAAGnNncGQBAAAAcm9sbAAAAAIAAAAB//8AAAAcc2JncAAAAAByb2xsAAAAAQAAAFgAAAABAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2MC4xNi4xMDAAAAAIZnJlZQAABXRtZGF03gIATGF2YzYwLjMxLjEwMgACMEAOAAACewYF//933EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTAgcmVmPTEgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MToweDEgbWU9aGV4IHN1Ym1lPTIgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTIgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIHN0aXRjaGFibGU9MSBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTEwIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MTAgcmM9Y3JmIG1idHJlZT0xIGNyZj00MC4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAAGWWIhH///w9FAAEDHyak5OtV11111111114BGCAHARggBwEYIAcAAAAFQZoh8IwBGCAHARggBwAAAAVBmkHwjAEYIAcBGCAHAAAABUGaYfCMARggBwEYIAcAAAAFQZqB8IwBGCAHARggBwAAAAVBmqHwjAEYIAcBGCAHAAAABUGawfCMARggBwEYIAcBGCAHAAAABUGa4fCMARggBwEYIAcAAAAFQZsB8IwBGCAHARggBwAAAAVBmyHwjAEYIAcBGCAHAAAABUGbQfCMARggBwEYIAcAAAAFQZth8IwBGCAHARggBwAAAAVBm4HwjAEYIAcBGCAHAAAABUGbofCMARggBwEYIAcBGCAHAAAABUGbwfCMARggBwEYIAcAAAAFQZvh8IwBGCAHARggBwAAAAVBmgHwjAEYIAcBGCAHAAAABUGaIfCMARggBwEYIAcAAAAFQZpB8IwBGCAHARggBwAAAAVBmmHwjAEYIAcBGCAHARggBwAAAAVBmoHwjAEYIAcBGCAHAAAABUGaofCMARggBwEYIAcAAAAFQZrB8IwBGCAHARggBwAAAAVBmuHwjAEYIAcBGCAHAAAABUGbAfCMARggBwEYIAcAAAAFQZsh8IwBGCAHARggBwAAAAVBm0HwjAEYIAcBGCAHARggBwAAAAVBm2HwjAEYIAcBGCAHAAAABUGbgfCMARggBwEYIAcAAAAFQZuh8IwBGCAHARggBwAAAAVBm8HwjAEYIAcBGCAHAAAABUGb4fCMARggBwEYIAcAAAAFQZoB8IwBGCAHARggBwEYIAcAAAAFQZoh8IwBGCAHARggBwAAAAVBmkHwjAEYIAcBGCAHAAAABUGaYfCMARggBwEYIAcAAAAFQZqB8IwBGCAHARggBwAAAAVBmqHwjAEYIAcBGCAHAAAABUGaw8IwARggBwEYIAcAAAAFQZrhcIwBGCAHARggBwEYIAc=';
  var wake = { lock: null, video: null, mode: 'off', pending: false };
  function keepAwake() {
    if (!prefs.keepAwake) { releaseAwake(); return; }
    if (document.visibilityState !== 'visible') return;
    if (navigator.wakeLock && window.isSecureContext) {
      if (wake.lock || wake.pending) return;
      wake.pending = true;
      navigator.wakeLock.request('screen').then(function (l) {
        wake.pending = false; wake.lock = l; setAwakeMode('wake lock');
        stopVideo();
        l.addEventListener('release', function () { wake.lock = null; if (prefs.keepAwake) setTimeout(keepAwake, 500); });
      }, function () { wake.pending = false; playVideo(); });
      return;
    }
    playVideo();
  }
  function playVideo() {
    var v = wake.video;
    if (!v) {
      v = document.createElement('video');
      v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.setAttribute('muted', '');
      v.setAttribute('loop', ''); v.setAttribute('aria-hidden', 'true');
      v.muted = true; v.loop = true; v.src = KEEPAWAKE_MP4;
      v.style.cssText = 'position:fixed;left:0;bottom:0;width:4px;height:4px;opacity:0.01;pointer-events:none;z-index:-1';
      // Some browsers ignore loop on tiny clips; restart before the end.
      v.addEventListener('timeupdate', function () { if (v.duration && v.currentTime > v.duration - 0.5) v.currentTime = 0; });
      document.body.appendChild(v);
      wake.video = v;
    }
    if (!v.paused) return;
    var p = v.play();
    if (p && p.then) p.then(function () { setAwakeMode('video'); }, function () { setAwakeMode('tap'); });
    else setAwakeMode('video');
  }
  function stopVideo() { if (wake.video) wake.video.pause(); }
  function releaseAwake() {
    if (wake.lock) { var l = wake.lock; wake.lock = null; l.release().catch(function () { }); }
    stopVideo();
    setAwakeMode('off');
  }
  function setAwakeMode(m) {
    if (wake.mode === m) return;
    wake.mode = m;
    if (state.sheet) {
      if (state.detailTile) renderDashTileSheet(state.detailTile);
      else if (state.detailGithub) renderGithubSheet(state.detailGithub);
      else if (state.appPicker) renderAppPickerSheet();
      else if (state.setupWizard) renderSetupWizardSheet();
      else if (state.editorSheet) renderEditorSheet();
      else renderSheet();
    }
  }
  function awakeHint() {
    if (!prefs.keepAwake) return 'Off: the phone locks on its own timer';
    if (wake.mode === 'wake lock') return 'On (screen wake lock)';
    if (wake.mode === 'video') return 'On (silent video keeps the screen awake)';
    if (wake.mode === 'tap') return 'Tap the screen once to switch it on';
    return 'Starting…';
  }
  function shiftPixels() {
    var x = Math.round(Math.random() * 8 - 4), y = Math.round(Math.random() * 8 - 4);
    $('shift').style.transform = 'translate(' + x + 'px,' + y + 'px)';
    if (prefs.ambient && !state.ambientOn && !state.sheet && (Date.now() - (state.lastInteraction || 0) > 300000)) {
      state.ambientOn = true;
    }
    if (state.ambientOn) renderAmbient();
  }

  // ---------- boot ----------
  function boot() {
    var big = Math.min(window.innerWidth, window.innerHeight) >= 700;
    if (!mode && big) mode = 'tv';
    if (mode === 'tv') {
      document.body.classList.add('tv');
      if (isTablet) document.body.classList.add('tablet');
    }

    if (pendingPairCode) {
      var codeToClaim = pendingPairCode;
      pendingPairCode = '';
      if (window.history && history.replaceState) {
        try { history.replaceState(null, '', location.pathname + (location.hash || '')); } catch (e) { /* ignore */ }
      }
      var devName = isSmartTv ? 'Smart TV' : (/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : (/Android/.test(navigator.userAgent) ? 'Android' : 'Browser'));
      fetch(base + '/api/pair/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: codeToClaim, name: devName }),
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.token) {
          token = j.token;
          store.set('spareglass.token', token);
          boot();
        } else {
          showSetup();
        }
      }).catch(function () { showSetup(); });
      return;
    }

    if (!token) { showSetup(); return; }
    linkManifest();
    if ('serviceWorker' in navigator && window.isSecureContext) {
      try { navigator.serviceWorker.register('sw.js').catch(function () { }); } catch (e) { /* not supported */ }
    }
    try {
      var cached = store.get('spareglass.last');
      if (cached) { state.data = JSON.parse(cached); safeRender(); }
    } catch (e) { /* ignore */ }

    tick();
    poll().then(connectStream);
    setInterval(tick, 1000);
    setInterval(poll, POLL_MS);
    setInterval(shiftPixels, SHIFT_MS);
    setInterval(rotate, mode === 'tv' ? 5000 : ROTATE_MS);

    document.addEventListener('click', onClick);
    document.addEventListener('input', function (ev) {
      var el = ev.target;
      if (!el || !el.getAttribute) return;
      if (el.getAttribute('data-app-filter')) {
        state.appFilter = el.value || '';
        var chipsEl = document.querySelector('#sheet .app-chips');
        if (chipsEl && Array.isArray(state.installedApps)) {
          var s = (state.data && state.data.settings) || {};
          var pinned = Array.isArray(s.pinnedApps) ? s.pinnedApps : [];
          var pinnedMap = {};
          pinned.forEach(function (a) { pinnedMap[a] = true; });
          var q = state.appFilter.toLowerCase().trim();
          var list = state.installedApps.filter(function (a) { return !q || a.toLowerCase().indexOf(q) >= 0; });
          list.sort(function (a, b) {
            var pa = pinnedMap[a] ? 0 : 1, pb = pinnedMap[b] ? 0 : 1;
            return (pa - pb) || a.localeCompare(b);
          });
          chipsEl.innerHTML = list.length
            ? list.map(function (a) { return '<button class="schip' + (pinnedMap[a] ? ' on' : '') + '" data-app-toggle="' + esc(a) + '">' + esc(a) + '</button>'; }).join('')
            : '<div class="muted">No apps match "' + esc(q) + '".</div>';
        }
        return;
      }
      var k = el.getAttribute('data-pref-range');
      if (!k) return;
      prefs[k] = Number(el.value) || 100;
      savePrefs();
      if (k === 'brightness') {
        applyLuminosity();
        var lbl = $('lum-val');
        if (lbl) lbl.textContent = prefs.brightness + '%';
      }
    });
    var arm = function () { if (prefs.keepAwake && wake.mode !== 'wake lock' && (!wake.video || wake.video.paused)) keepAwake(); };
    document.addEventListener('touchend', arm, true);
    document.addEventListener('click', arm, true);
    document.addEventListener('keydown', arm, true);
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchend', onTouchEnd);
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { keepAwake(); poll(); }
    });
    keepAwake();
  }

  boot();
})();
