// Token Launch Radar dashboard. Static and offline: all data arrives in window.RADAR
// (../data.js, written by main.ts from the sealed snapshot). No network, no framework.
(function () {
  'use strict';
  var R = window.RADAR;
  var app = document.getElementById('app');
  if (!R || !R.rows) { app.textContent = 'No radar data: run main.ts to write data.js.'; return; }
  var rows = R.rows;
  var params = new URLSearchParams(location.search);

  var state = {
    q: params.get('q') || '',
    category: params.get('category') || '',
    chain: params.get('chain') || '',
    watchOnly: params.get('watch') === '1',
    minTvl: Number(params.get('mintvl') || 0),
    sort: params.get('sort') || 'rank',
    dir: 1,
    shown: 60,
    selected: params.get('slug') || (rows[0] && rows[0].slug),
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'K';
    return '$' + Math.round(v);
  }
  function pct(v) {
    if (v === null || v === undefined) return '<span class="muted">n/a</span>';
    var cls = v > 0 ? 'pos' : v < 0 ? 'neg' : 'muted';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }
  function uniq(key) {
    var seen = {};
    rows.forEach(function (r) {
      (key === 'chains' ? r.chains : [r[key]]).forEach(function (v) { seen[v] = 1; });
    });
    return Object.keys(seen).sort();
  }

  var categories = uniq('category');
  var chains = uniq('chains');
  var totalImplied = rows.reduce(function (n, r) { return n + r.implied_value_usd; }, 0);
  var watchRows = rows.filter(function (r) { return r.watchlist; });

  function header() {
    return '<div class="hero"><div>' +
      '<div class="eyebrow">Token launch radar · snapshot ' + esc(R.as_of) + '</div>' +
      '<h1>Which protocols are still <span class="accent">pre-token</span> —<br>and what would a launch be worth?</h1>' +
      '<p class="lede">Every protocol below <b>records no token</b> on DefiLlama and is not a wrapped, staked or ' +
      'bridged product of one that already trades. Each is priced off live comparables in the same sealed snapshot, ' +
      'ranked by implied launch value, and paired with a concrete, costed farm plan.</p></div></div>' +
      '<div class="kpis">' +
      kpi(rows.length, 'protocols ranked') +
      kpi(watchRows.length + ' / ' + R.watchlist_count, 'watchlist covered') +
      kpi(money(totalImplied), 'combined implied value') +
      kpi(R.live_comp_count, 'live-token comparables priced from') +
      '</div>';
  }
  function kpi(v, label) { return '<div class="kpi"><b>' + esc(v) + '</b><span>' + esc(label) + '</span></div>'; }

  function methodology() {
    var comps = R.category_multiples.slice(0, 8).map(function (c) {
      var w = Math.min(100, Math.round(c.multiple / 1.6 * 100));
      return '<div class="comp"><span>' + esc(c.category) + ' <span class="muted">(n=' + c.n + ')</span></span>' +
        '<span class="bar"><i style="width:' + w + '%"></i></span><b>' + c.multiple.toFixed(2) + 'x</b></div>';
    }).join('');
    return '<div class="grid"><section class="card"><h2>How the implied value is built</h2>' +
      '<div class="formula">implied = <b>TVL</b> × <b>category multiple</b> × growth × maturity × breadth × attributable share</div>' +
      '<ul class="tight">' +
      '<li><b>Category multiple</b> — median market-cap / TVL of snapshot protocols in the same category whose token ' +
      'already trades (ratios winsorised to 0.01–3x; global median ' + R.global_multiple.toFixed(2) + 'x where a category has under 3 comps). ' +
      'Live-token protocols price the board; they are never on it.</li>' +
      '<li><b>Growth</b> — 7-day TVL change, clamped to ±30% and scaled to a 0.85–1.15 factor; unreported counts as 0.97.</li>' +
      '<li><b>Maturity</b> — how long DefiLlama has tracked it with no token recorded, saturating over ~18 months; unknown dates score cautiously.</li>' +
      '<li><b>Breadth</b> — +3% per extra chain, capped at six: more surfaces where usage can be counted.</li>' +
      '<li><b>Attributable share</b> — curator/allocator/RWA TVL is mostly client or underlying-asset capital, so only a share (35–60%) is valued.</li>' +
      '</ul><p class="small muted">This prices a launch <i>if the record stayed as it is</i>. It does not predict whether or when a token is issued, ' +
      'and “records no token” is DefiLlama’s record, not proof that none exists.</p></section>' +
      '<section class="card"><h2>Live comparables: mcap / TVL by category</h2>' + comps +
      '<p class="small muted" style="margin-top:10px">Median of token-bearing protocols with TVL ≥ $20M in the sealed snapshot (' +
      esc(R.source) + '). A category with no bar uses the global median.</p></section></div>';
  }

  function toolbar() {
    function opts(list, current, allLabel) {
      return '<option value="">' + allLabel + '</option>' + list.map(function (v) {
        return '<option' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
      }).join('');
    }
    return '<div class="toolbar" role="search">' +
      '<label>Search<input type="search" id="f-q" placeholder="Name or slug…" value="' + esc(state.q) + '"></label>' +
      '<label>Category<select id="f-cat">' + opts(categories, state.category, 'All categories') + '</select></label>' +
      '<label>Chain<select id="f-chain">' + opts(chains, state.chain, 'All chains') + '</select></label>' +
      '<label>Min TVL<select id="f-tvl">' +
      [0, 50e6, 100e6, 250e6, 1e9].map(function (v) {
        return '<option value="' + v + '"' + (state.minTvl === v ? ' selected' : '') + '>' + (v ? money(v) + '+' : 'Any size') + '</option>';
      }).join('') + '</select></label>' +
      '<label class="toggle"><input type="checkbox" id="f-watch"' + (state.watchOnly ? ' checked' : '') + '> Watchlist only ($50M+ floor)</label>' +
      '<span class="count" id="f-count"></span></div>';
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + r.category).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      var va = key === 'name' ? a.name : a[key];
      var vb = key === 'name' ? b.name : b[key];
      if (va === null || va === undefined) va = -Infinity;
      if (vb === null || vb === undefined) vb = -Infinity;
      var d = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
      return d * state.dir || a.rank - b.rank;
    });
    return out;
  }

  function board(list) {
    var head = '<tr>' +
      th('rank', '#') + th('name', 'Protocol') + th('category', 'Category') +
      th('tvl_usd', 'TVL', 'num') + th('change_7d', '7d', 'num') +
      th('implied_value_usd', 'Implied launch value', 'num') + th('implied_to_tvl', 'Implied / TVL', 'num') +
      '<th>Chains</th></tr>';
    var body = list.slice(0, state.shown).map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === state.selected ? ' class="sel"' : '') + ' tabindex="0">' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' + (r.watchlist ? ' <span class="chip watch">watchlist</span>' : '') +
        '<div class="slug">' + esc(r.slug) + ' · records no token</div></td>' +
        '<td><span class="chip cat">' + esc(r.category) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num">' + r.implied_to_tvl.toFixed(2) + 'x</td>' +
        '<td>' + r.chains.slice(0, 3).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') +
        (r.chains.length > 3 ? '<span class="chip">+' + (r.chains.length - 3) + '</span>' : '') + '</td></tr>';
    }).join('');
    return '<div><table aria-label="Ranked pre-token protocols"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>' +
      (list.length > state.shown
        ? '<button class="more" id="more">Show more (' + (list.length - state.shown) + ' remaining)</button>' : '') +
      '</div>';
  }
  function th(key, label, cls) {
    var arrow = state.sort === key ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
    return '<th data-sort="' + key + '"' + (cls ? ' class="' + cls + '"' : '') + ' title="Sort by ' + label + '">' + label + arrow + '</th>';
  }

  function factorBar(label, value, max) {
    var w = Math.max(4, Math.min(100, Math.round(value / max * 100)));
    return '<div class="factor"><span>' + label + '</span><span class="bar"><i style="width:' + w + '%"></i></span><b>' +
      value.toFixed(2) + 'x</b></div>';
  }

  function detail() {
    var r = rows.filter(function (x) { return x.slug === state.selected; })[0] || rows[0];
    if (!r) return '<aside class="detail">Select a protocol.</aside>';
    var age = r.age_days === null ? 'listing date not recorded'
      : r.age_days >= 365 ? (r.age_days / 365).toFixed(1) + ' years tracked'
      : r.age_days + ' days tracked';
    return '<aside class="detail" aria-label="Protocol detail">' +
      '<div class="eyebrow">Rank #' + r.rank + (r.watchlist ? ' · watchlist' : ' · below the floor, early') + '</div>' +
      '<h2>' + esc(r.name) + '</h2><p class="muted small">' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) +
      '<br>' + age + (r.listed_at ? ' (since ' + esc(r.listed_at) + ')' : '') + ' · records no token</p>' +
      '<div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<p class="muted small">implied launch value on ' + money(r.tvl_usd) + ' TVL (' + r.implied_to_tvl.toFixed(2) +
      'x), 7-day TVL change ' + (r.change_7d === null ? 'unreported' : r.change_7d.toFixed(1) + '%') + '</p>' +
      '<h3>Value build-up</h3><div class="factors">' +
      factorBar('Category multiple', r.multiple, 1.6) +
      factorBar('Growth', r.factors.growth, 1.2) +
      factorBar('Maturity', r.factors.maturity, 1.2) +
      factorBar('Chain breadth', r.factors.breadth, 1.2) +
      factorBar('Attributable share', r.factors.attributable, 1) +
      '</div>' +
      '<h3>Why it screens well</h3><ul class="tight">' +
      r.signals.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' +
      '<h3>Farm plan — concrete steps, costed</h3><ol class="farm">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<h3>Risks &amp; checks</h3><ul class="tight">' +
      r.risks.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' +
      '<p class="note">Farming is a bet that usage today is rewarded later; many protocols never issue a token, ' +
      'and points can be worth zero. Size every step as money you can afford to lock up or lose.</p></aside>';
  }

  function render() {
    var list = filtered();
    app.innerHTML = header() + methodology() + toolbar() +
      '<div class="layout">' + board(list) + detail() + '</div>' +
      '<footer>Source: sealed snapshot, ' + esc(R.source) + ' · ' + R.protocol_count + ' protocols tracked, ' +
      R.candidate_count + ' record no token and pass the wrapper/staked/bridge exclusions; the board ranks the top ' +
      rows.length + ' by implied value and always covers the full ' + R.watchlist_count + '-protocol watchlist. ' +
      'Implied values are this entry’s model claim, not a prediction and not financial advice.</footer>';
    app.setAttribute('aria-busy', 'false');
    document.getElementById('f-count').textContent =
      'Showing ' + Math.min(state.shown, list.length) + ' of ' + list.length + ' matching protocols';
    bind();
  }

  function bind() {
    function on(id, event, fn) { var el = document.getElementById(id); if (el) el.addEventListener(event, fn); }
    on('f-q', 'input', function (e) { state.q = e.target.value; state.shown = 60; renderKeepFocus(); });
    on('f-cat', 'change', function (e) { state.category = e.target.value; state.shown = 60; render(); });
    on('f-chain', 'change', function (e) { state.chain = e.target.value; state.shown = 60; render(); });
    on('f-tvl', 'change', function (e) { state.minTvl = Number(e.target.value); state.shown = 60; render(); });
    on('f-watch', 'change', function (e) { state.watchOnly = e.target.checked; state.shown = 60; render(); });
    on('more', 'click', function () { state.shown += 60; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('th[data-sort]'), function (el) {
      el.addEventListener('click', function () {
        var key = el.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('tbody tr[data-slug]'), function (el) {
      function pick() { state.selected = el.getAttribute('data-slug'); render(); }
      el.addEventListener('click', pick);
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });
  }
  function renderKeepFocus() {
    var pos = document.getElementById('f-q').selectionStart;
    render();
    var el = document.getElementById('f-q');
    el.focus();
    try { el.setSelectionRange(pos, pos); } catch (e) { /* search inputs may refuse */ }
  }

  render();
})();
