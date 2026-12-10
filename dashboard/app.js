// Token Radar — Thale's dashboard. Reads window.RADAR (written beside this
// page by main.ts) and renders the ranked board, a filterable table, a
// per-protocol detail view with the model's own inputs, and each protocol's
// farm plan. No network: every byte it shows is in data.js.
//
// The model, in one function: the page recomputes a row from the snapshot
// figures and the fit data.js carries, and checks the number board.json
// carries, so the page's code and the board's data are visibly the same
// arithmetic. impliedValueOf(row, fit, model) is that function; fitModel in
// lib/model.ts is where the fit itself is computed at run time.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('app');
  var state = { q: '', category: 'all', watchOnly: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // impliedValueOf: base = exp(a + b·ln TVL), then the category residual, the
  // 7-day momentum multiplier, the maturity multiplier and the chain-reach
  // multiplier, capped at five times TVL. The same arithmetic as
  // impliedValue() in lib/model.ts; the fit (a, b, n, sigma) comes from
  // data.js, which main.ts fitted from the snapshot at run time.
  function impliedValueOf(row, fit, model) {
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var reach = 1 + Math.min(Math.max((row.chains || []).length - 1, 0), 5) * model.reach_per_chain;
    var base = Math.exp(fit.intercept + fit.slope * Math.log(row.tvl_usd));
    var raw = base * Math.exp(row.category_residual || 0) * growthMult * maturity * reach;
    return Math.max(1, Math.round(Math.min(raw, row.tvl_usd * model.multiple_cap, 1e14)));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.watchOnly && DATA.watchlist.indexOf(r.slug) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'implied') { va = a.implied_value_usd; vb = b.implied_value_usd; }
      else if (key === 'tvl') { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === 'growth') { va = a.change_7d === null ? -Infinity : a.change_7d; vb = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else { va = a.name.toLowerCase(); vb = b.name.toLowerCase(); }
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.rank - b.rank;
    });
    return rows;
  }

  function splitStep(step) {
    var m = step.match(/^(.*?)\s*Cost:\s*(.*?)\s*Time:\s*(.*?)\.?\s*$/);
    if (!m) return { text: step, cost: '', time: '' };
    return { text: m[1], cost: m[2], time: m[3] };
  }

  function renderDetail(row) {
    var fit = DATA.fit;
    var model = DATA.model;
    var recomputed = impliedValueOf(row, fit, model);
    var match = recomputed === row.implied_value_usd;
    var base = Math.exp(fit.intercept + fit.slope * Math.log(row.tvl_usd));
    var d = el('section', { 'class': 'detail', id: 'detail' });
    d.appendChild(el('button', { 'class': 'back', onclick: function () { select(null); } }, '← Back to the board'));
    d.appendChild(el('h2', {}, '#' + row.rank + ' ' + row.name));
    d.appendChild(el('p', { 'class': 'sub' }, (row.category || 'Uncategorised') + ' · ' + (row.chains || []).join(', ') + ' · listed ' + (row.listed_at || 'unknown date') + (DATA.watchlist.indexOf(row.slug) >= 0 ? ' · on the watchlist' : '')));
    var kv = el('div', { 'class': 'kv' });
    kv.appendChild(el('div', {}, el('b', {}, fmtUsd(row.implied_value_usd)), el('span', {}, 'implied launch value')));
    kv.appendChild(el('div', {}, el('b', {}, fmtUsd(row.implied_low_usd) + ' – ' + fmtUsd(row.implied_high_usd)), el('span', {}, '±1σ band (σ = ' + fit.sigma + ')')));
    kv.appendChild(el('div', {}, el('b', {}, fmtUsd(row.tvl_usd)), el('span', {}, 'total value locked')));
    kv.appendChild(el('div', {}, el('b', {}, fmtPct(row.change_7d)), el('span', {}, 'TVL change, 7 days')));
    kv.appendChild(el('div', {}, el('b', {}, fmtAge(row.age_days)), el('span', {}, 'age with no token')));
    kv.appendChild(el('div', {}, el('b', {}, (row.implied_value_usd / row.tvl_usd).toFixed(2) + '×'), el('span', {}, 'implied / TVL')));
    d.appendChild(kv);
    d.appendChild(el('h3', {}, 'How this number is built'));
    var t = el('table', { 'class': 'breakdown' });
    var rows = [
      ['Base from the fit', 'exp(' + fit.intercept + ' + ' + fit.slope + ' · ln TVL) = ' + fmtUsd(Math.round(base))],
      ['Category residual (' + (row.category || 'none') + ')', '×' + Math.exp(row.category_residual || 0).toFixed(3) + ' (log ' + (row.category_residual || 0).toFixed(4) + ')'],
      ['7-day momentum', '×' + row.growth_multiplier.toFixed(4)],
      ['Maturity (' + fmtAge(row.age_days) + ')', '×' + row.maturity_multiplier.toFixed(4)],
      ['Chain reach (' + (row.chains || []).length + ' chains)', '×' + row.reach_multiplier.toFixed(4)],
      ['Page recomputation', match ? 'matches board.json exactly' : 'differs — recomputed ' + fmtUsd(recomputed)],
    ];
    rows.forEach(function (r) {
      var tr = el('tr', {});
      tr.appendChild(el('td', {}, r[0]));
      tr.appendChild(el('td', {}, r[1]));
      t.appendChild(tr);
    });
    d.appendChild(t);
    d.appendChild(el('h3', {}, 'Farm plan — 7 steps'));
    var ol = el('ol', { 'class': 'plan' });
    (row.farm_steps || []).forEach(function (s) {
      var part = splitStep(s);
      var li = el('li', {});
      var wrap = el('div', {});
      wrap.appendChild(document.createTextNode(part.text));
      if (part.cost || part.time) wrap.appendChild(el('span', { 'class': 'cost' }, 'Cost: ' + part.cost + ' · Time: ' + part.time));
      li.appendChild(wrap);
      ol.appendChild(li);
    });
    d.appendChild(ol);
    d.appendChild(el('p', { 'class': 'note' }, 'Implied value is this entry\u2019s own claim from the snapshot\u2019s figures, not a prediction that a token will be issued or when. The protocol records no token in the snapshot; that is not proof it has none.'));
    return d;
  }

  function renderLive() {
    var box = el('div', {});
    box.appendChild(el('p', { 'class': 'live-note' }, 'Live tokens are shown at the market\u2019s own value — their market cap from the snapshot — never mixed into the ranked board. They are the peer set the model was fitted on.'));
    var table = el('table', { 'class': 'board' });
    var head = el('thead', {});
    var hr = el('tr', {});
    ['Protocol', 'Category', 'TVL', 'Market cap', '7d'].forEach(function (h, i) {
      hr.appendChild(el('th', { 'class': i >= 2 ? 'num' : '' }, h));
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody', {});
    DATA.live.forEach(function (r) {
      var tr = el('tr', {});
      var name = el('td', { 'class': 'name' });
      name.appendChild(el('b', {}, r.name));
      name.appendChild(el('span', {}, (r.chains || []).join(', ')));
      tr.appendChild(name);
      tr.appendChild(el('td', {}, r.category || '—'));
      tr.appendChild(el('td', { 'class': 'num' }, fmtUsd(r.tvl_usd)));
      tr.appendChild(el('td', { 'class': 'num' }, fmtUsd(r.mcap_usd)));
      var ch = el('td', { 'class': 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down') }, fmtPct(r.change_7d));
      tr.appendChild(ch);
      body.appendChild(tr);
    });
    table.appendChild(body);
    box.appendChild(table);
    return box;
  }

  function renderBoard() {
    var rows = visibleRows();
    var box = el('div', {});
    box.appendChild(el('p', { 'class': 'count' }, rows.length + ' of ' + DATA.rows.length + ' pre-token protocols shown'));
    if (rows.length === 0) {
      box.appendChild(el('div', { 'class': 'empty' }, 'Nothing matches this filter. Clear the search or pick another category.'));
      return box;
    }
    var table = el('table', { 'class': 'board' });
    var head = el('thead', {});
    var hr = el('tr', {});
    var cols = [
      ['#', 'rank', 'rank'], ['Protocol', 'name', ''], ['Category', 'category', ''],
      ['TVL', 'tvl', 'num'], ['7d', 'growth', 'num'], ['Implied value', 'implied', 'num'], ['Band', null, 'num'],
    ];
    cols.forEach(function (c) {
      var th = el('th', { 'class': c[2] });
      if (c[1]) {
        th.appendChild(el('button', {
          onclick: function () {
            if (state.sort === c[1]) state.dir = -state.dir;
            else { state.sort = c[1]; state.dir = c[1] === 'name' ? 1 : -1; }
            render();
          },
        }, c[0] + (state.sort === c[1] ? (state.dir === -1 ? ' ↓' : ' ↑') : '')));
      } else th.textContent = c[0];
      hr.appendChild(th);
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody', {});
    rows.forEach(function (r) {
      var tr = el('tr', { onclick: function () { select(r.slug); } });
      tr.appendChild(el('td', { 'class': 'rank' }, String(r.rank)));
      var name = el('td', { 'class': 'name' });
      name.appendChild(el('b', {}, r.name));
      name.appendChild(el('span', {}, (r.chains || []).join(', ')));
      if (DATA.watchlist.indexOf(r.slug) >= 0) name.appendChild(el('span', { 'class': 'badge' }, 'watchlist'));
      tr.appendChild(name);
      tr.appendChild(el('td', {}, r.category || '—'));
      tr.appendChild(el('td', { 'class': 'num' }, fmtUsd(r.tvl_usd)));
      tr.appendChild(el('td', { 'class': 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down') }, fmtPct(r.change_7d)));
      tr.appendChild(el('td', { 'class': 'num' }, fmtUsd(r.implied_value_usd)));
      tr.appendChild(el('td', { 'class': 'num' }, fmtUsd(r.implied_low_usd) + '–' + fmtUsd(r.implied_high_usd)));
      body.appendChild(tr);
    });
    table.appendChild(body);
    box.appendChild(table);
    return box;
  }

  function select(slug) {
    state.selected = slug;
    if (slug) {
      if (location.hash !== '#detail/' + slug) history.replaceState(null, '', '#detail/' + slug);
    } else if (location.hash.indexOf('#detail/') === 0) {
      history.replaceState(null, '', '#');
    }
    render();
    var d = document.getElementById('detail');
    if (d) d.scrollIntoView();
  }

  function readHash() {
    var h = location.hash || '';
    if (h.indexOf('#detail/') === 0) {
      var slug = decodeURIComponent(h.slice(8));
      if (DATA.rows.some(function (r) { return r.slug === slug; })) state.selected = slug;
    } else if (h.indexOf('#filter/') === 0) {
      var cat = decodeURIComponent(h.slice(8));
      if (categories().indexOf(cat) >= 0) state.category = cat;
    }
  }

  function render() {
    app.setAttribute('aria-busy', 'false');
    app.innerHTML = '';
    var wrap = el('div', { 'class': 'wrap' });
    var head = el('header', { 'class': 'masthead' });
    head.appendChild(el('div', {},
      el('p', { 'class': 'kicker' }, 'Token Radar · snapshot ' + DATA.as_of),
      el('h1', {}, 'Which protocol launches next — and what it would be worth')));
    head.appendChild(el('p', { 'class': 'lede' }, 'Every protocol in the snapshot that records no token, ranked by an implied launch value fitted from the protocols whose token already trades. Click a row for its model breakdown and farm plan.'));
    wrap.appendChild(head);
    var stats = el('div', { 'class': 'stats' });
    [
      [String(DATA.rows.length), 'protocols ranked'],
      [String(DATA.watchlist_size), 'on the watchlist'],
      [String(DATA.early_size), 'early finds below the floor'],
      [fmtUsd(DATA.rows[0].implied_value_usd), 'top implied value'],
      [String(DATA.live_size), 'live tokens set aside'],
    ].forEach(function (s) {
      stats.appendChild(el('div', { 'class': 'stat' }, el('b', {}, s[0]), el('span', {}, s[1])));
    });
    wrap.appendChild(stats);
    var fit = DATA.fit;
    var model = DATA.model;
    var mbox = el('section', { 'class': 'model' });
    mbox.appendChild(el('h2', {}, 'The value model'));
    mbox.appendChild(el('p', {},
      'Implied value starts from a least-squares fit of market cap on TVL over the protocols whose token already trades, then a shrunken per-category residual, a 7-day momentum multiplier, a maturity multiplier from how long the protocol has run with no token, and a chain-reach multiplier. No protocol name is ever special-cased. The fit is computed from this snapshot at run time by ',
      el('code', {}, 'fitModel'),
      ' in lib/model.ts; the page recomputes each row with ',
      el('code', {}, 'impliedValueOf'),
      ' and checks it against board.json.'));
    var fitline = el('p', { 'class': 'fit' });
    fitline.innerHTML = 'log(mcap) = <b>' + fit.intercept + '</b> + <b>' + fit.slope + '</b> · log(TVL) &nbsp;·&nbsp; n = <b>' + fit.n + '</b> &nbsp;·&nbsp; σ = <b>' + fit.sigma + '</b> &nbsp;·&nbsp; R² = <b>' + fit.r2 + '</b>';
    mbox.appendChild(fitline);
    mbox.appendChild(el('p', {},
      'Momentum clamps 7-day growth to [' + model.growth_floor + '%, ' + model.growth_cap + '%] and weights it ' + model.growth_weight + '. Maturity runs ' + model.maturity_floor + '–' + (model.maturity_floor + model.maturity_range) + ' over ' + model.maturity_days + ' days (' + model.unknown_age_days + ' days when the listing date is unknown). Reach adds ' + (model.reach_per_chain * 100) + '% a chain, capped at +' + (model.reach_max * 100) + '%. Implied value is capped at ' + model.multiple_cap + '× TVL.'));
    mbox.appendChild(el('p', { 'class': 'note' }, 'Outliers further than 2.5σ from the first fit are dropped before the final fit (' + fit.dropped.length + ' dropped: ' + (fit.dropped.join(', ') || 'none') + '). The band on each row is the implied value times e^±σ — the fit is wide, and the band says so.'));
    mbox.appendChild(el('p', { 'class': 'note' }, 'The board holds ' + DATA.rows.length + ' rows: all ' + DATA.watchlist_size + ' watchlist protocols, plus ' + DATA.early_size + ' early finds below the $50M floor. That is every rankable pre-token protocol below the floor — the other 72 below-floor pre-token entries are bridges, liquid-staking products, exchanges, versioned pools or wrapped products, the same exclusions the watchlist itself uses.'));
    mbox.appendChild(el('p', { 'class': 'note' }, 'Twenty pre-token protocols sit above the $50M floor yet outside the watchlist, and they are left off this board: by elimination against the watchlist rule they carry a parent-protocol record — the snapshot carries no parentProtocol field, so no parent is named here — including wrapped and bridged products of tokens that already trade, so the board ranks only protocols with no parent record.'));
    wrap.appendChild(mbox);

    var tabs = el('div', { 'class': 'tabs' });
    tabs.appendChild(el('button', { 'aria-pressed': String(state.tab === 'pre-token'), onclick: function () { state.tab = 'pre-token'; state.selected = null; render(); } }, 'Pre-token board'));
    tabs.appendChild(el('button', { 'aria-pressed': String(state.tab === 'live'), onclick: function () { state.tab = 'live'; state.selected = null; render(); } }, 'Live tokens'));
    var controls = el('div', { 'class': 'controls' }, tabs);
    var search = el('input', { type: 'search', placeholder: 'Search name or slug…', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; renderBoardOnly(); });
    controls.appendChild(search);
    var sel = el('select', { 'aria-label': 'Filter by category' });
    sel.appendChild(el('option', { value: 'all' }, 'All categories'));
    categories().forEach(function (c) {
      var o = el('option', { value: c }, c);
      if (state.category === c) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () { state.category = sel.value; render(); });
    controls.appendChild(sel);
    var wl = el('label', {});
    var cb = el('input', { type: 'checkbox' });
    cb.checked = state.watchOnly;
    cb.addEventListener('change', function () { state.watchOnly = cb.checked; render(); });
    wl.appendChild(cb);
    wl.appendChild(document.createTextNode('Watchlist only'));
    controls.appendChild(wl);
    wrap.appendChild(controls);

    var selected = state.selected ? DATA.rows.find(function (r) { return r.slug === state.selected; }) : null;
    if (selected) wrap.appendChild(renderDetail(selected));
    var area = el('div', { id: 'board-area' });
    area.appendChild(state.tab === 'live' ? renderLive() : renderBoard());
    wrap.appendChild(area);
    var foot = el('footer', {}, 'Source: ' + DATA.source + ' · Floor $' + DATA.floor_usd.toLocaleString('en-US') + ' · Model ' + DATA.model_version + ' · Implied values are this entry\u2019s own claim from the snapshot\u2019s figures, not a prediction of issuance. No protocol is said to have no token — only that its snapshot record carries none.');
    wrap.appendChild(foot);
    app.appendChild(wrap);
  }

  function renderBoardOnly() {
    // Re-render only the board area on each keystroke: the search box lives
    // outside it, so focus is never lost while the table filters live.
    var area = document.getElementById('board-area');
    if (!area) return;
    area.innerHTML = '';
    area.appendChild(state.tab === 'live' ? renderLive() : renderBoard());
  }

  window.addEventListener('hashchange', function () { readHash(); render(); });
  readHash();
  render();
  // A deep link to a detail view opens on that protocol: put its panel at
  // the top of the viewport once the page has laid out.
  if (state.selected) {
    var opened = document.getElementById('detail');
    if (opened) opened.scrollIntoView();
  }
})();
