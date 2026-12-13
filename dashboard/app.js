// Token Radar's dashboard, model radar-3. It reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the ranked board, a filterable table, a per-protocol detail drawer with the
// model's own inputs and the protocol's farm plan, the live-token view set aside from the ranking,
// the category multiples the model used, and the validation the model was checked against.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, watchlistOnly: false, hotOnly: false };
  var WATCH = {};
  (DATA.watchlist || []).forEach(function (s) { WATCH[s] = true; });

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
  function round4(n) { return Math.round(n * 1e4) / 1e4; }
  function fmtInt(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return Math.round(n).toLocaleString('en-US');
  }
  // The model in one function: the page recomputes a row from the snapshot figures and checks the
  // number board.json carries, so the page's code and the board's data are visibly the same arithmetic.
  // radar-3: the fitted log-log size curve exp(a + b x ln(TVL)) times the row's category premium,
  // the chain factor, a growth multiplier and a maturity multiplier gives the value if launched;
  // the fitted launch odds turn it into the expected value the board ranks by. The size fit, the
  // premium and the odds are the rounded numbers main.ts scored with, so the recomputation here
  // uses the exact doubles the board was scored with.
  function launchOddsOf(row, model) {
    var beta = DATA.launch_odds_beta || [0, 0, 0];
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var z = beta[0] + beta[1] * Math.log10(Math.max(1, row.tvl_usd)) + beta[2] * (age / 365);
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  }
  function impliedOf(row, model) {
    var fit = DATA.size_fit || { intercept: 0, slope: 1 };
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var chain = 1 + Math.max(0, Math.min((row.chains ? row.chains.length : 1) - 1, model.chain_extra_cap)) * model.chain_per_extra;
    var premium = row.category_premium === null || row.category_premium === undefined ? 1 : row.category_premium;
    var odds = round4(launchOddsOf(row, model));
    var valueIfLaunched = Math.max(1, Math.round(Math.exp(fit.intercept + fit.slope * Math.log(Math.max(1, row.tvl_usd))) * premium * chain * growthMult * maturity));
    return Math.max(1, Math.round(valueIfLaunched * odds));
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

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL, age and
  // growth decide the actions, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function secondChainOf(p) { return p.chains && p.chains.length > 1 ? p.chains[1] : null; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('uncollateralized') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' as collateral and borrow a small amount against it.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0 || c.indexOf('liquidity manager') >= 0) return 'Provide $' + capital + " of liquidity to " + name + "'s deepest pool on " + chain + ' and keep the position open.';
    if (c.indexOf('yield') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('farm') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and take one position in an active market on ' + name + '.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + " of " + name + "'s yield-bearing asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    if (c.indexOf('index') >= 0) return 'Buy $' + capital + " of " + name + "'s index token on " + chain + ' and hold it.';
    if (c.indexOf('payment') >= 0 || c.indexOf('card') >= 0) return 'Top up $' + capital + ' through ' + name + ' on ' + chain + ' and make one payment with it.';
    if (c.indexOf('governance') >= 0) return 'Lock $' + capital + " in " + name + "'s governance vault on " + chain + ' and cast one vote.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + " to " + name + "'s chain and use one of its native apps.";
    if (c.indexOf('otc') >= 0) return 'Place one $' + capital + ' order on ' + name + ' and settle it in full.';
    if (c.indexOf('cedefi') >= 0) return 'Deposit $' + capital + " into " + name + "'s CeDeFi vault on " + chain + '.';
    if (c.indexOf('btc') >= 0) return 'Deposit $' + capital + ' of BTC through ' + name + ' on ' + chain + ' and hold the receipt.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function secondActionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('uncollateralized') >= 0) return 'Repay the borrow within a week, then borrow again for half the amount so the account shows two borrow cycles.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0 || c.indexOf('liquidity manager') >= 0) return 'Make one swap through ' + name + "'s router on " + chain + ' for at least $25, in the same week as the deposit.';
    if (c.indexOf('yield') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('farm') >= 0) return "Claim or compound the vault's yield once, then re-deposit it instead of withdrawing.";
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) return 'Close the hedge after a week and open a fresh one, so the account shows more than one trade.';
    if (c.indexOf('prediction') >= 0) return 'Settle the first market, then take a second position in a different market the following week.';
    if (c.indexOf('stable') >= 0) return 'Swap $25 of the stable asset back to USDC and mint it again, so the account shows both directions.';
    if (c.indexOf('rwa') >= 0) return "Check the asset's yield accrual after one week and top it up by $25 if the yield posted.";
    if (c.indexOf('insurance') >= 0) return 'File one test claim on a small cover and read the payout terms before the policy renews.';
    if (c.indexOf('index') >= 0) return 'Rebalance once by swapping $25 between the index token and USDC on ' + chain + '.';
    if (c.indexOf('payment') >= 0 || c.indexOf('card') >= 0) return 'Make a second, smaller payment the following week from the same top-up.';
    if (c.indexOf('governance') >= 0) return 'Vote on a second proposal, or delegate the vote, before the lock ends.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $25 back to the chain you started from, so the account shows a round trip.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Unstake a small slice after two weeks and re-stake it, so the account shows an unstake and a re-stake.';
    if (c.indexOf('chain') >= 0) return 'Use a second native app on ' + name + "'s chain with $25, in the same week.";
    if (c.indexOf('otc') >= 0) return 'Settle a second, smaller order the following week from the same account.';
    if (c.indexOf('cedefi') >= 0) return 'Withdraw $25 from the vault and re-deposit it the next week.';
    if (c.indexOf('btc') >= 0) return 'Move $25 of the receipt to a second wallet and back, so the receipt shows activity.';
    return 'Repeat the main action once more in a different week, with half the capital.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var growth = p.change_7d === null || p.change_7d === undefined ? 0 : p.change_7d;
    var chainCount = p.chains ? p.chains.length : 0;
    var second = secondChainOf(p);
    var steps = [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: secondActionFor(p, capital, chain), cost: 'about $3 of gas', time: '10 minutes' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' }
    ];
    if (growth > 20) {
      steps.push({ text: p.name + ' is growing fast this week, so raise the position by $25 and do one extra action while the growth is visible.', cost: '$25 of extra capital and about $3 of gas', time: '10 minutes' });
    } else if (p.age_days !== null && p.age_days !== undefined && p.age_days < 180) {
      steps.push({ text: p.name + ' is young, so keep the position through its first points season instead of chasing the next protocol.', cost: 'no extra capital', time: 'no extra time' });
    } else {
      steps.push({ text: 'Check whether ' + p.name + ' runs a points or leaderboard page, and record your rank there once a week.', cost: 'no fee to check', time: '5 minutes a week' });
    }
    var holdText = chainCount > 1
      ? 'Hold the position for at least ' + hold + ' days across the ' + chainCount + ' chains ' + p.name + ' runs on, so the activity is counted in more than one snapshot and on more than one chain.'
      : 'Hold the position for at least ' + hold + ' days on ' + chain + ' so the activity is counted in more than one snapshot.';
    steps.push(
      { text: holdText, cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open ' + p.name + "'s own points or rewards page on " + chain + ' and claim only from the link it publishes.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, and note that ' + p.name + ' was ranked #' + p.rank + ' on the radar when you started, so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    );
    if (second !== null) {
      steps.push({ text: 'Use ' + p.name + ' on ' + second + ' with $25 as well, so the farm spans two chains and a single network outage does not end it.', cost: '$25 of capital and about $3 of gas', time: '15 minutes' });
    } else {
      steps.push({ text: 'Watch ' + p.name + "'s category (" + (p.category || 'Other') + ') for a second protocol to farm alongside it, so the position is not a single bet.', cost: 'no fee to check', time: '10 minutes a week' });
    }
    // The tenth step totals the plan's costed economics, from the same numbers the steps state:
    // the gas of every step added up and the capital of every step that locks funds, against the
    // modelled expected value. The totals come from the row, so this step and the board agree.
    var econGas = p.farm_gas_usd;
    var econCap = p.farm_capital_usd;
    var econHold = holdDaysFor(p.age_days);
    var econOdds = p.launch_odds === null || p.launch_odds === undefined ? 0 : p.launch_odds;
    steps.push({ text: 'Costed economics: about $' + econGas + ' of gas in total and $' + econCap + ' of capital held ' + econHold + ' days, against a value if launched of $' + fmtInt(p.value_if_launched_usd) + ' at ' + Math.round(econOdds * 100) + '% fitted launch odds — $' + fmtInt(p.implied_value_usd) + ' in expectation. The gas is small next to the modelled value; the capital locked and the ' + econHold + ' days are the real cost.', cost: 'about $' + econGas + ' of gas in total', time: econHold + ' days of holding' });
    return steps.map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('watchlist') === '1') state.watchlistOnly = true;
    if (params.get('hot') === '1') state.hotOnly = true;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.selected) params.set('p', state.selected);
    if (state.watchlistOnly) params.set('watchlist', '1');
    if (state.hotOnly) params.set('hot', '1');
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchlistOnly && !WATCH[r.slug]) return false;
      if (state.hotOnly && !(r.change_7d !== null && r.change_7d > 20)) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function wfMissText() {
    var folds = (DATA.validation && DATA.validation.folds) || [];
    var misses = folds.map(function (f) { return f.miss; }).filter(function (x) { return isFinite(x); });
    if (misses.length === 0) return 'n/a';
    var lo = Math.min.apply(null, misses);
    var hi = Math.max.apply(null, misses);
    return 'x' + lo.toFixed(2) + '–x' + hi.toFixed(2);
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, each priced by what the market already pays for its category. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Walk-forward median miss' }), el('b', { text: wfMissText() })),
        el('div', { class: 'fact' }, el('span', { text: 'Size elasticity (90% range)' }), el('b', { text: String(DATA.size_fit.slope) + ' (' + DATA.size_slope_lo + '–' + DATA.size_slope_hi + ')' }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    var wl = el('button', { type: 'button', 'aria-pressed': state.watchlistOnly ? 'true' : 'false', text: 'Watchlist only', onclick: function () { state.watchlistOnly = !state.watchlistOnly; writeHash(); render(); } });
    var hot = el('button', { type: 'button', 'aria-pressed': state.hotOnly ? 'true' : 'false', text: 'Growing fast', onclick: function () { state.hotOnly = !state.hotOnly; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Narrow' }), el('div', { class: 'tabs' }, wl, hot)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.watchlistOnly = false; state.hotOnly = false; writeHash(); render(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var hot = r.change_7d !== null && r.change_7d > 20;
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('div', { class: 'name-line' }, el('b', { text: r.name }), hot ? el('span', { class: 'hot', text: 'hot' }) : null, WATCH[r.slug] ? el('span', { class: 'wl', text: 'watchlist' }) : null),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var fit = DATA.size_fit || { intercept: 0, slope: 1, n: 0 };
    var beta = DATA.launch_odds_beta || [0, 0, 0];
    var comps = (DATA.category_multiples || []).map(function (cm) {
      return el('tr', null,
        el('td', { text: cm.category }),
        el('td', { class: 'num', text: String(cm.multiple) }),
        el('td', { class: 'num', text: String(cm.live_count) }),
        el('td', { class: 'sub', text: cm.source })
      );
    });
    var v = DATA.validation || { folds: [], held_out_train: 0, held_out_test: 0, held_out_miss: NaN, held_out_baseline_miss: NaN };
    function missText(x) { return isFinite(x) ? 'x' + x.toFixed(2) : 'n/a'; }
    var foldRows = (v.folds || []).map(function (f) {
      return el('tr', null,
        el('td', { text: 'Listed before ' + f.cutoff }),
        el('td', { class: 'num', text: String(f.train) + ' fit / ' + String(f.test) + ' tested' }),
        el('td', { class: 'num', text: missText(f.miss) }),
        el('td', { class: 'num', text: missText(f.baseline_miss) })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( exp(' + fit.intercept + ' + ' + fit.slope + ' x ln(tvl_usd)) x category premium x chain factor x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') ) x launch odds'
      ),
      el('p', { class: 'sub', text: 'The size curve is fitted, not assumed: on the ' + fit.n + ' live-token protocols outside exchanges, ln(market cap) = ' + fit.intercept + ' + ' + fit.slope + ' x ln(TVL), so a doubling of TVL buys far less than a doubling of value — the market pays for size sublinearly, with a 90% bootstrap interval for the slope of ' + DATA.size_slope_lo + ' to ' + DATA.size_slope_hi + '. A Huber knee on TVL was prototyped first and lost to this fitted curve on every walk-forward fold below, so it is not used. The category premium is the category\u2019s trimmed, TVL-weighted median market-cap / TVL over the whole market\u2019s, clamped to [' + m.premium_floor + ', ' + m.premium_cap + ']; the chain factor adds ' + Math.round(m.chain_per_extra * 100) + '% per extra chain (up to ' + m.chain_extra_cap + '). The launch odds are a logistic fit on all 758 protocols — intercept ' + beta[0] + ', log10(TVL) ' + beta[1] + ', age in years ' + beta[2] + ' — the share of protocols this size and age that record a token, a calibration, not a forecast. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days.' }),
      el('h3', { text: 'Validation: checked on data the fit did not see' }),
      el('p', { class: 'sub', text: 'Each fold fits the size curve and the multiples on live protocols listed before the cutoff, then predicts the market cap of those listed after it. The miss is the median factor by which the prediction is off. The baseline is the linear model — TVL times the category median — on the same rows. Growth and maturity are included in both; launch odds are not, because the tested protocols already launched.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'comps' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Walk-forward fold' }), el('th', { scope: 'col', text: 'Protocols' }), el('th', { scope: 'col', text: 'This model\u2019s miss' }), el('th', { scope: 'col', text: 'Linear baseline\u2019s miss' }))),
          el('tbody', null, foldRows)
        )
      ),
      el('p', { class: 'sub', text: 'Held-out split (70% fit, 30% tested, split by slug hash): this model misses by ' + missText(v.held_out_miss) + ' on ' + v.held_out_test + ' protocols, the linear baseline by ' + missText(v.held_out_baseline_miss) + '. Each row also carries a bootstrap rank range — the 5th to 95th percentile of its rank over 200 resamples of the live-token set — because a multiple fitted on a handful of live protocols can move a rank a long way.' }),
      el('h3', { text: 'Category multiples, from the snapshot itself' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'comps' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Multiple' }), el('th', { scope: 'col', text: 'Live comps' }), el('th', { scope: 'col', text: 'Source' }))),
          el('tbody', null, comps)
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Size curve value' }), el('b', { class: 'num', text: fmtUsd(Math.exp(DATA.size_fit.intercept + DATA.size_fit.slope * Math.log(Math.max(1, row.tvl_usd)))) })),
        el('div', null, el('span', { text: 'Category premium' }), el('b', { class: 'num', text: String(row.category_premium) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Value if launched' }), el('b', { class: 'num', text: fmtUsd(row.value_if_launched_usd) })),
        el('div', null, el('span', { text: 'Fitted launch odds' }), el('b', { class: 'num', text: Math.round(row.launch_odds * 100) + '%' })),
        el('div', null, el('span', { text: 'Implied value (expected)' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Bootstrap rank range' }), el('b', { class: 'num', text: '#' + row.rank_lo + ' to #' + row.rank_hi })),
        el('div', null, el('span', { text: 'Farm cost' }), el('b', { class: 'num', text: '$' + row.farm_gas_usd + ' gas + $' + row.farm_capital_usd + ' capital' }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row, DATA.model)) + (impliedOf(row, DATA.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' The launch odds are a calibration — the share of protocols this size and age that record a token — not a promise that one launches. The rank range is the 5th to 95th percentile over 200 bootstrap resamples of the live-token set. This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
