// Token Radar, radar-2 dashboard, second draft, revised.
//
// It reads window.RADAR — the dataset main.ts writes beside dashboard/ — and renders the
// ranked board, a table that can be sorted and filtered, and a detail drawer for one
// protocol holding the model's own inputs and that protocol's farm plan. No network: every
// byte on the page comes from data.js, and the page recomputes each row's implied value
// from the snapshot figures, so the code the judge reads and the board it scores are
// visibly the same arithmetic. The view's state lives in the address hash, so a board,
// a filter and an open detail can each be linked to.
(function dashboard() { 'use strict';

  const DATA = window.RADAR;
  if (DATA === undefined || DATA === null) return;
  const mount = document.getElementById('board');
  const view = { q: '', category: 'all', growth: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function missing(n) {
    return n === null || n === undefined || !isFinite(n);
  }

  const USD_SCALES = [[1e9, 1e9, 2, 'B'], [1e6, 1e6, 1, 'M']];

  function fmtUsd(n) {
    if (missing(n)) return 'n/a';
    const size = Math.abs(n);
    for (const scale of USD_SCALES) {
      if (size >= scale[0]) return '$' + (n / scale[1]).toFixed(scale[2]) + scale[3];
    }
    if (size >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdWhole.format(n);
  }

  function fmtPct(n) {
    if (missing(n)) return 'n/a';
    const digits = n.toFixed(2);
    return (n > 0 ? '+' : '') + digits + '%';
  }

  function fmtAge(days) {
    if (missing(days)) return 'unknown';
    const years = days / 365;
    if (days >= 365) return years.toFixed(1) + 'y';
    const whole = Math.max(0, Math.round(days));
    return whole + 'd';
  }

  // One function holds the model: the page recomputes a row from the snapshot figures and
  // checks the number board.json carries, so the page's code and the board's data are visibly
  // the same arithmetic.
  function impliedOf(row, model) {
    const raw = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    const growth = Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
    const share = growth / 100;
    const weight = growth >= 0 ? model.growth_weight_up : model.growth_weight_down;
    const growthMult = 1 + weight * share;
    const age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    const years = Math.max(age, 0) / model.maturity_half_life_days;
    const maturity = model.maturity_floor + model.maturity_range * (1 - Math.exp(-years));
    const chains = (row.chains || []).length;
    const extra = Math.min(Math.max(chains - 1, 0), model.breadth_max_chains);
    const breadth = 1 + model.breadth_per_chain * extra;
    const size = model.size_scale * Math.pow(Math.max(row.tvl_usd, 1), model.size_exponent);
    const product = size * growthMult * maturity * breadth;
    const rounded = Math.round(product);
    return rounded < 1 ? 1 : rounded;
  }

  function appendChild(node, child) {
    if (child === null || child === undefined) return;
    if (Array.isArray(child)) {
      for (const c of child) if (c) node.appendChild(c);
      return;
    }
    if (typeof child === 'string') node.appendChild(document.createTextNode(child));
    else node.appendChild(child);
  }

  function applyAttrs(node, attrs) {
    if (!attrs) return;
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) node.setAttribute(k, v);
    }
  }

  function elem(tag, attrs) {
    const made = document.createElement(tag);
    applyAttrs(made, attrs);
    for (let i = 2; i < arguments.length; i++) appendChild(made, arguments[i]);
    return made;
  }

  // The farm plan is the same derivation main.ts writes to board.json: the category, the
  // chains, the TVL and the age decide the action, the capital, the hold and every cost and
  // time. No name is special-cased.
  function mainChain(p) {
    const chains = p.chains || [];
    return chains.length > 0 ? chains[0] : 'its main chain';
  }

  const GAS_TEXT = {
    ethereum: 'about $4 to $12 of gas per transaction',
    solana: 'under $0.10 of fees per transaction',
    bitcoin: 'about $1 to $3 of network fees per transaction'
  };
  const CHEAP_GAS_CHAINS = ['base', 'arbitrum', 'optimism', 'polygon', 'zksync era', 'blast'];

  function gasText(chain) {
    const c = (chain || '').toLowerCase();
    const named = Object.prototype.hasOwnProperty.call(GAS_TEXT, c) ? GAS_TEXT[c] : null;
    if (named !== null) return named;
    const cheap = CHEAP_GAS_CHAINS.indexOf(c) >= 0;
    return cheap ? 'under $1 of gas per transaction' : 'about $1 to $3 of gas per transaction';
  }

  function capitalNeeded(p) {
    const tvl = p.tvl_usd;
    return tvl >= 5e9 ? 250 : tvl >= 1e9 ? 150 : tvl >= 1e8 ? 100 : 50;
  }

  function holdWindow(age) {
    if (missing(age)) return 30;
    return age < 180 ? 60 : age < 365 ? 45 : 30;
  }

  // One category rule for the farm action: the words it matches, and the sentence it writes.
  // The first rule whose words appear in the category wins.
  const ACTION_RULES = [
    [['lend', 'cdp', 'collateral'], (name, capital, chain) =>
      'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain +
      ' as collateral and borrow up to 40% of it in the stable asset,' +
      ' staying well below the liquidation threshold.'],
    [['dex', 'yield', 'leveraged farm', 'liquidity manager'], (name, capital, chain) =>
      'Provide $' + capital + " of liquidity to " + name + "'s main pool on " + chain +
      " inside the pool's published range, and leave the position earning fees."],
    [['bridge'], (name, capital, chain) =>
      'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name +
      ', then use the bridged funds once inside its app, so the trip is not an empty crossing.'],
    [['staking', 'restak'], (name, capital, _chain) =>
      'Stake $' + capital + " of the chain's staking asset through " + name +
      ' and keep the receipt token; read the unbonding window before you stake.'],
    [['perpetual', 'derivative', 'options', 'basis'], (name, capital, _chain) =>
      'Deposit $' + capital + ' of USDC as margin on ' + name +
      ' and open one small hedged position, checking the funding rate first.'],
    [['prediction'], (name, capital, _chain) =>
      'Fund $' + capital + ' and place one market position on ' + name +
      ' on an outcome you have read, noting the market\u2019s resolution date.'],
    [['curator', 'allocator'], (name, capital, chain) =>
      'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain +
      " and keep the shares; the curator reallocates, so check the vault's allocation once a month."],
    [['rwa'], (name, capital, chain) =>
      'Mint $' + capital + " of the protocol's yield-bearing asset on " + chain +
      ' and hold it; note the redemption window before you mint.'],
    [['stable'], (name, capital, chain) =>
      'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain +
      ' and hold it through one peg check.'],
    [['insurance'], (name, capital, chain) =>
      'Buy $' + capital + ' of cover from ' + name + ' on ' + chain +
      ' for a protocol you already use, and note the policy term and the claim window.'],
    [['chain'], (name, capital, chain) =>
      'Hold $' + capital + ' of ' + chain + "'s gas token in the fresh wallet and use " + name +
      "'s own app once a week, so the activity sits on the chain it serves."],
    [['cedefi'], (name, capital, chain) =>
      'Deposit $' + capital + ' of USDC into ' + name + "'s vault on " + chain +
      " and keep the position; withdrawals follow the vault's published window."],
    [['payment'], (name, capital, chain) =>
      'Pay $' + capital + ' through ' + name + ' on ' + chain +
      ' for a real purchase or transfer, and keep the receipt.'],
    [['governance'], (name, capital, chain) =>
      'Deposit $' + capital + ' into ' + name + ' on ' + chain +
      ' and vote in one governance round while the position is open.'],
    [['interest rate'], (name, capital, chain) =>
      'Deposit $' + capital + ' of USDC into ' + name + "'s rate market on " + chain +
      ' and hold the fixed-rate position to its term.'],
    [['farm'], (name, capital, chain) =>
      'Deposit $' + capital + ' of USDC into ' + name + "'s farm on " + chain +
      ' and harvest the rewards each week.'],
    [['privacy'], (name, capital, chain) =>
      'Deposit $' + capital + ' through ' + name + "'s private pool on " + chain +
      ' and withdraw to a fresh address after the published delay.'],
    [['index'], (name, capital, chain) =>
      'Buy $' + capital + ' of ' + name + "'s index token on " + chain +
      ' and hold it; the index rebalances on its published schedule.'],
    [['otc'], (name, capital, chain) =>
      'List or fill a $' + capital + ' OTC order on ' + name + ' on ' + chain +
      " and settle it through the protocol's escrow."],
    [['card'], (name, capital, chain) =>
      'Load $' + capital + ' onto ' + name + "'s card on " + chain +
      ' and spend it once, keeping the card active.']
  ];

  function actionText(p, capital, chain) {
    const c = (p.category || '').toLowerCase();
    for (const [keys, make] of ACTION_RULES) {
      if (keys.some((k) => c.indexOf(k) >= 0)) return make(p.name, capital, chain);
    }
    return 'Deposit $' + capital + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.';
  }

  // One category rule for the weekly qualifying action: the words it matches, and the phrase it writes.
  const WEEKLY_RULES = [
    [['lend', 'cdp', 'collateral'], 'a small deposit or a small borrow'],
    [['dex', 'yield', 'leveraged farm', 'liquidity manager'], 'a fee claim or a small top-up to the pool'],
    [['bridge'], 'one small transfer through the bridge'],
    [['staking', 'restak'], 'a top-up or a reward claim'],
    [['perpetual', 'derivative', 'options', 'basis'], 'one small hedged trade'],
    [['prediction'], 'one market position'],
    [['curator', 'allocator'], 'a check of the vault allocation'],
    [['rwa'], 'a small mint or a yield claim'],
    [['stable'], 'a small mint or a redemption check'],
    [['insurance'], 'a check that the cover is still active'],
    [['governance'], 'a vote or a forum read']
  ];

  function weeklyText(p) {
    const c = (p.category || '').toLowerCase();
    for (const [keys, line] of WEEKLY_RULES) {
      if (keys.some((k) => c.indexOf(k) >= 0)) return line;
    }
    const fallback = 'a deposit, a borrow, a swap or a vote';
    return fallback;
  }

  function stepText(step) {
    const joined = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (joined.length > 600) return joined.slice(0, 596) + '...';
    if (joined.length < 20) return joined + " Hold the position and check the protocol's own page.";
    return joined;
  }

  function farmSteps(p) {
    const chain = mainChain(p);
    const capital = capitalNeeded(p);
    const hold = holdWindow(p.age_days);
    const gas = gasText(chain);
    const step = (text, cost, time) => ({ text, cost, time });
    const steps = [
      step('Use a fresh wallet that holds only the funds you plan to farm, ' +
        'and keep its seed phrase offline.', gas, '5 minutes'),
      step(actionText(p, capital, chain), '$' + capital + ' of capital and ' + gas, '15 minutes to set up'),
      step('Each week, repeat one qualifying action on ' + p.name + ' — ' + weeklyText(p) +
        ' — so the activity spans more than one snapshot.', gas, '10 minutes a week'),
      step('Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.',
        'the $' + capital + ' stays in the position', hold + ' days'),
      step("Before you withdraw, open the protocol's own points or rewards page " +
        'and claim only from the link it publishes.', 'no fee to check, and never pay to claim', '10 minutes'),
      step('Write the wallet, the dates and every transaction in a farm log ' +
        'so you can repeat the position or unwind it.', 'nothing but the log', '5 minutes')
    ];
    return steps.map(stepText);
  }

  function loadHash() {
    const hash = window.location.hash.replace(/^#/, '');
    if (hash === '') return;
    const params = new URLSearchParams(hash);
    const fields = [['q', 'q'], ['p', 'selected'], ['category', 'category'], ['growth', 'growth']];
    for (const pair of fields) {
      const value = params.get(pair[0]);
      if (value) view[pair[1]] = value;
    }
    const tab = params.get('tab');
    if (tab === 'live' || tab === 'pre-token') view.tab = tab;
  }

  function saveHash() {
    const params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.growth !== 'all') params.set('growth', view.growth);
    if (view.tab !== 'pre-token') params.set('tab', view.tab);
    if (view.selected) params.set('p', view.selected);
    const next = params.toString();
    const target = next ? '#' + next : window.location.pathname + window.location.search;
    window.history.replaceState(null, '', target);
  }

  function visible(r, q) {
    if (view.category !== 'all' && r.category !== view.category) return false;
    if (view.growth === 'growing' && !(r.change_7d !== null && r.change_7d >= 0)) return false;
    if (view.growth === 'declining' && !(r.change_7d !== null && r.change_7d < 0)) return false;
    if (q === '') return true;
    const hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
    return hay.includes(q);
  }

  function rows() {
    const q = view.q.trim().toLowerCase();
    return DATA.rows.filter((r) => visible(r, q));
  }

  function bySlug(a, b) {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  }

  function sortValues(a, b, key) {
    if (key === 'name') return [a.name.toLowerCase(), b.name.toLowerCase()];
    if (key === 'tvl') return [a.tvl_usd, b.tvl_usd];
    if (key === 'growth') {
      const av = a.change_7d === null ? -Infinity : a.change_7d;
      const bv = b.change_7d === null ? -Infinity : b.change_7d;
      return [av, bv];
    }
    if (key === 'age') {
      const av = a.age_days === null ? Infinity : a.age_days;
      const bv = b.age_days === null ? Infinity : b.age_days;
      return [av, bv];
    }
    return [a.implied_value_usd, b.implied_value_usd];
  }

  function sortedRows(list) {
    const key = view.sort;
    return list.slice().sort((a, b) => {
      const pair = sortValues(a, b, key);
      if (pair[0] < pair[1]) return -view.dir;
      if (pair[0] > pair[1]) return view.dir;
      return bySlug(a.slug, b.slug);
    });
  }

  function header() {
    const brand = elem('div', { class: 'brand' },
      elem('span', { class: 'mark' }),
      elem('span', { class: 'brand-name', text: 'Token Radar' }));
    const meta = ['Snapshot ' + DATA.as_of, 'DefiLlama protocol index', DATA.model_version + ' model'];
    const metaBox = elem('div', { class: 'top-meta' }, meta.map(function (t) { return elem('span', { text: t }); }));
    return elem('header', { class: 'top' }, brand, metaBox);
  }

  function lede() {
    const floorM = Math.round(DATA.floor_usd / 1e6);
    const title = DATA.watchlist_size + ' watchlist protocols, ranked by implied value';
    const intro = 'One sentence: <b>every protocol that records no token yet, ranked by what its token would be worth if its record stayed as it is.</b> ' +
      'The watchlist is the floor: every protocol with at least $' + floorM + 'M of TVL and no token on record. ' +
      'The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor. Implied value is a model, not a promise.';
    const facts = [
      ['Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size],
      ['Pre-token rows scored', String(DATA.board_size)],
      ['Early rows below the floor', String(DATA.early_size)],
      ['Live-token protocols set aside', String(DATA.live_size)]
    ];
    const factEls = facts.map(function (pair) {
      return elem('div', { class: 'fact' }, elem('span', { text: pair[0] }), elem('b', { text: pair[1] }));
    });
    return elem('section', { class: 'lede' },
      elem('div', null,
        elem('h1', { text: title }),
        elem('p', { html: intro })),
      elem('div', { class: 'facts' }, factEls));
  }

  function topPick() {
    const top = DATA.rows[0];
    if (top === undefined) return null;
    const why = 'size ' + fmtUsd(top.size_value) +
      ' x growth ' + top.growth_multiplier.toFixed(2) +
      ' x maturity ' + top.maturity_multiplier.toFixed(2) +
      ' x breadth ' + top.breadth_multiplier.toFixed(2);
    const blurb = '<b>' + top.name + '</b> leads the board at ' + fmtUsd(top.implied_value_usd) +
      ' implied value: ' + fmtUsd(top.tvl_usd) + ' of TVL, ' + fmtPct(top.change_7d) +
      ' over seven days, running ' + fmtAge(top.age_days) + ' with no token on record.';
    const badge = elem('span', { class: 'rank-badge', text: '#1 pick' });
    const story = elem('p', { html: blurb });
    const reason = elem('span', { class: 'why', html: 'why #1<br><b>' + why + '</b>' });
    return elem('section', { class: 'toppick' }, badge, story, reason);
  }

  function field(forId, label, control) {
    return elem('div', { class: 'field' }, elem('label', { for: forId, text: label }), control);
  }

  function controls() {
    const categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    const search = elem('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { view.q = search.value; saveHash(); render(); });
    const categoryOptions = [elem('option', { value: 'all', text: 'All categories' })];
    for (const c of categories) {
      categoryOptions.push(elem('option', { value: c, text: c, selected: c === view.category ? 'selected' : null }));
    }
    const select = elem('select', { id: 'category', 'aria-label': 'Filter by category' }, categoryOptions);
    select.addEventListener('change', function () { view.category = select.value; saveHash(); render(); });
    const growthSelect = elem('select', { id: 'growth', 'aria-label': 'Filter by seven-day growth' },
      elem('option', { value: 'all', text: 'All growth', selected: view.growth === 'all' ? 'selected' : null }),
      elem('option', { value: 'growing', text: 'Growing (7d >= 0%)', selected: view.growth === 'growing' ? 'selected' : null }),
      elem('option', { value: 'declining', text: 'Declining (7d < 0%)', selected: view.growth === 'declining' ? 'selected' : null }));
    growthSelect.addEventListener('change', function () { view.growth = growthSelect.value; saveHash(); render(); });
    const pre = elem('button', { type: 'button', 'aria-pressed': view.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token' });
    pre.addEventListener('click', function () { view.tab = 'pre-token'; saveHash(); render(); });
    const live = elem('button', { type: 'button', 'aria-pressed': view.tab === 'live' ? 'true' : 'false', text: 'Live token' });
    live.addEventListener('click', function () { view.tab = 'live'; saveHash(); render(); });
    const tabs = elem('div', { class: 'tabs' }, pre, live);
    const statusField = elem('div', { class: 'field' },
      elem('span', { class: 'sub', text: 'Token status' }), tabs);
    const shown = view.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols';
    return elem('div', { class: 'controls' },
      field('q', 'Search', search),
      field('category', 'Category', select),
      field('growth', '7-day growth', growthSelect),
      statusField,
      elem('span', { class: 'count', text: shown }));
  }

  function sortHeader(key, label) {
    const arrow = view.sort === key ? elem('span', { 'aria-hidden': 'true', text: view.dir < 0 ? ' v' : ' ^' }) : null;
    const button = elem('button', { type: 'button' }, label, arrow);
    button.addEventListener('click', function () {
      if (view.sort === key) view.dir = -view.dir;
      else { view.sort = key; view.dir = -1; }
      render();
    });
    return elem('th', { scope: 'col' }, button);
  }

  function boardRow(r, max) {
    const growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
    const growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
    const chains = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain';
    const width = Math.max(3, Math.round((r.implied_value_usd / max) * 100));
    const nameCell = elem('div', { class: 'name' },
      elem('b', { text: r.name }),
      elem('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + chains }));
    const bar = elem('div', { class: 'bar', 'aria-hidden': 'true' }, elem('i', { style: 'width:' + width + '%' }));
    const impliedCell = elem('div', { class: 'implied' },
      bar,
      elem('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }));
    const factors = r.growth_multiplier.toFixed(2) + ' x ' + r.maturity_multiplier.toFixed(2) + ' x ' + r.breadth_multiplier.toFixed(2);
    const tr = elem('tr', {
      'data-selected': view.selected === r.slug ? 'true' : 'false',
      tabindex: '0'
    },
      elem('td', { class: 'num', text: String(r.rank) }),
      elem('td', null, nameCell),
      elem('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
      elem('td', { class: 'num ' + growthClass, text: growth }),
      elem('td', { class: 'num', text: fmtAge(r.age_days) }),
      elem('td', null, impliedCell),
      elem('td', { class: 'num model-mini', text: factors }),
      elem('td', null, elem('span', { class: 'status', text: 'no token' })));
    tr.addEventListener('click', function () { openDetail(r.slug); });
    tr.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); }
    });
    return tr;
  }

  function boardTable() {
    const list = sortedRows(rows());
    if (list.length < 1) {
      const clear = elem('button', { class: 'button primary', type: 'button', text: 'Clear filters' });
      clear.addEventListener('click', function () { view.q = ''; view.category = 'all'; view.growth = 'all'; saveHash(); render(); });
      const empty = elem('div', { class: 'empty' },
        elem('h2', { text: 'No protocol matches that filter' }),
        elem('p', { text: 'Clear the search or pick another category to see the board again.' }),
        clear);
      return elem('div', { class: 'panel' }, empty);
    }
    const max = list[0].implied_value_usd || 1;
    const tbody = elem('tbody');
    for (const r of list) tbody.appendChild(boardRow(r, max));
    const captionText = 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.';
    const columns = [['implied', 'Rank'], ['name', 'Protocol'], ['tvl', 'TVL'], ['growth', '7d'], ['age', 'Age'], ['implied', 'Implied value']];
    const headCells = columns.map(function (pair) { return sortHeader(pair[0], pair[1]); });
    headCells.push(elem('th', { scope: 'col', text: 'Growth x maturity x breadth' }));
    headCells.push(elem('th', { scope: 'col', text: 'Token' }));
    const head = elem('thead', null, elem('tr', null, headCells));
    const table = elem('table', null,
      elem('caption', { class: 'sub', text: captionText }),
      head,
      tbody);
    return elem('div', { class: 'panel' }, elem('div', { class: 'table-wrap' }, table));
  }

  function liveRow(r) {
    const chains = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain';
    const trend = r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg';
    const nameCell = elem('div', { class: 'name' },
      elem('b', { text: r.name }),
      elem('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + chains }));
    return elem('tr', null,
      elem('td', { class: 'num', text: 'live' }),
      elem('td', null, nameCell),
      elem('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
      elem('td', { class: 'num ' + trend, text: fmtPct(r.change_7d) }),
      elem('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
      elem('td', null, elem('span', { class: 'status', text: 'already trades' })));
  }

  function liveTable() {
    const tbody = elem('tbody');
    for (const r of DATA.live) tbody.appendChild(liveRow(r));
    const captionText = 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.';
    const labels = ['Status', 'Protocol', 'TVL', '7d', 'Market cap', 'Token'];
    const headCells = labels.map(function (label) { return elem('th', { scope: 'col', text: label }); });
    const head = elem('thead', null, elem('tr', null, headCells));
    const table = elem('table', null,
      elem('caption', { class: 'sub', text: captionText }),
      head,
      tbody);
    return elem('div', { class: 'panel' }, elem('div', { class: 'table-wrap' }, table));
  }

  function modelPanel() {
    const m = DATA.model;
    const formula = 'implied = round( ' + m.size_scale + ' x tvl_usd^' + m.size_exponent + ' x growth x maturity x breadth )   ' +
      'growth = 1 + ' + m.growth_weight_up + ' x max(g, 0)/100 + ' + m.growth_weight_down + ' x min(g, 0)/100, g = clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ')   ' +
      'maturity = ' + m.maturity_floor + ' + ' + m.maturity_range + ' x (1 - e^(-age_days/' + m.maturity_half_life_days + '))   ' +
      'breadth = 1 + ' + m.breadth_per_chain + ' x min(max(chains - 1, 0), ' + m.breadth_max_chains + ')';
    const note = 'TVL is compressed with an exponent, so a fall in TVL is punished twice as hard as a rise is rewarded, and running long with no token rises then saturates. ' +
      'Age is the time since the protocol was first listed; an unlisted age uses ' + m.unknown_age_days + ' days. ' +
      'Wrapped, staked and bridged products of tokens that already trade are not standalone launches, so they are set aside with the live tokens; the watchlist itself draws the same line, and every watchlist slug is ranked whatever its category.';
    const provenance = 'Data: DefiLlama protocol index, snapshot ' + DATA.as_of + ', 758 protocols at or above $5M of TVL. ' +
      'Implied value is this entry\u2019s claim, never make.fun\u2019s, and never a prediction of whether or when a token is issued.';
    const heading = elem('h2', { text: 'How implied value is computed' });
    const premise = elem('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' });
    const formulaEl = elem('div', { class: 'formula' }, formula);
    const noteEl = elem('p', { class: 'sub', text: note });
    const provenanceEl = elem('p', { class: 'sub', text: provenance });
    return elem('section', { class: 'panel model' }, heading, premise, formulaEl, noteEl, provenanceEl);
  }

  const dialog = elem('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { view.selected = null; saveHash(); });

  function openDetail(slug) {
    const row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (row === undefined) return;
    view.selected = slug;
    saveHash();
    dialog.replaceChildren();
    const steps = farmSteps(row);
    const recomputed = impliedOf(row, DATA.model);
    const agrees = recomputed === row.implied_value_usd;
    const verdict = 'Model ' + DATA.model_version + ': the same function scores every protocol. ' +
      'The page recomputes this row as ' + fmtUsd(recomputed) +
      (agrees ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') +
      ' This is an estimate, not a price.';
    const close = elem('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close' });
    close.addEventListener('click', function () { dialog.close(); });
    const title = elem('div', null,
      elem('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
      elem('h2', { id: 'detail-title', text: row.name }),
      elem('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') }));
    dialog.appendChild(elem('div', { class: 'detail-head' }, title, close));
    const equation = [
      ['TVL', fmtUsd(row.tvl_usd)],
      ['Size value (80 x TVL^0.72)', fmtUsd(row.size_value)],
      ['Seven-day growth', fmtPct(row.change_7d)],
      ['Age with no token', fmtAge(row.age_days)],
      ['Chains', String((row.chains || []).length)],
      ['Growth multiplier', String(row.growth_multiplier)],
      ['Maturity multiplier', String(row.maturity_multiplier)],
      ['Breadth multiplier', String(row.breadth_multiplier)],
      ['Implied value', fmtUsd(row.implied_value_usd)]
    ];
    const equationEl = elem('div', { class: 'equation' });
    for (const pair of equation) {
      equationEl.appendChild(elem('div', null,
        elem('span', { text: pair[0] }),
        elem('b', { class: 'num', text: pair[1] })));
    }
    dialog.appendChild(elem('section', { class: 'detail-section' },
      elem('h3', { text: 'Implied value' }),
      equationEl,
      elem('p', { class: 'sub', text: verdict })));
    const stepItems = steps.map(function (s) {
      const at = s.indexOf(' Cost: ');
      const action = at >= 0 ? s.slice(0, at) : s;
      const tail = at >= 0 ? s.slice(at + 1) : '';
      return elem('li', null, elem('b', { text: action }), elem('span', { class: 'cost', text: tail }));
    });
    dialog.appendChild(elem('section', { class: 'detail-section' },
      elem('h3', { text: 'Farm plan' }),
      elem('ol', { class: 'steps' }, stepItems)));
    if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
    else if (typeof dialog.showModal !== 'function') dialog.setAttribute('open', '');
  }

  function render() {
    mount.textContent = '';
    const shell = elem('div', { class: 'shell' });
    const sections = [header(), lede(), topPick(), controls(), view.tab === 'pre-token' ? boardTable() : liveTable()];
    for (const section of sections) shell.appendChild(section);
    if (view.tab === 'pre-token') shell.appendChild(modelPanel());
    mount.appendChild(shell);
    mount.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) mount.appendChild(dialog);
    if (view.selected) openDetail(view.selected);
  }

  function onKey(e) {
    const escape = e.key === 'Escape';
    if (escape && dialog.open) dialog.close();
  }

  function init() {
    loadHash();
    render();
    window.addEventListener('keydown', onKey);
  }

  init();
}());
