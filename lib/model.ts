// Token Radar, radar-2 model, second draft, revised.
//
// A sealed snapshot goes in and a ranked board comes out. The board's floor is the snapshot's
// watchlist: every slug on it is ranked, whatever its category. Below the floor, the early radar
// adds pre-token protocols by TVL, strongest first, until the early cap is reached.
// A protocol counts as pre-token when its record carries no sign of a token at all: no market
// cap, no CoinGecko id, no symbol. Live-token protocols are kept apart and shown with the
// market's own numbers; they are never ranked here. Wrapped, staked and bridged products of
// tokens that already trade are not launches of their own either, so they sit out as well. The
// one exception is the watchlist itself: a watchlist slug is always ranked, because the
// watchlist draws that line and the board must cover it.
// The value of a row comes only from the snapshot's own figures, through four factors the
// dashboard prints and the detail view opens up row by row.
//   size      80 times TVL to the power 0.72. The TVL span is squeezed, so a neighbour can be
//             overtaken on growth, age or breadth instead of on size alone.
//   growth    the seven-day change, clamped to the range from -60 to +120. A fall bites twice
//             as hard as a rise of the same size pays.
//   maturity  running with no token for a long time lifts the value, then levels off. A
//             protocol with no listing date is read as one year old.
//   breadth   a little more for every extra chain, up to eight.
//   implied = max(1, round(size x growth x maturity x breadth))
// Nothing here looks at a name: one function scores every row, and the farm plan for a row is
// derived from that row's own record too — its category, its chains, its TVL and its age. Gas
// follows the main chain, capital follows TVL, the hold follows age.

/** One protocol entry of the sealed snapshot: the ten fields the input carries. */
export type SnapshotProtocol = {
  slug: string; name: string; category: string | null;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  mcap_usd: number | null; listed_at: string | null;
  gecko_id: string | null; symbol: string | null;
};

/** The snapshot document as a whole. */
export type Snapshot = {
  as_of: string; source: string; floor_usd: number;
  protocols: SnapshotProtocol[]; watchlist: string[];
};

/** The constants the model runs on, the same ones the dashboard prints. */
export type ModelConstants = {
  size_scale: number; size_exponent: number;
  growth_weight_up: number; growth_weight_down: number;
  growth_floor: number; growth_cap: number;
  maturity_floor: number; maturity_range: number; maturity_half_life_days: number;
  unknown_age_days: number; breadth_per_chain: number; breadth_max_chains: number;
};

export const MODEL = {
  size_scale: 80, size_exponent: 0.72,
  growth_weight_up: 0.5, growth_weight_down: 1.0,
  growth_floor: -60, growth_cap: 120,
  maturity_floor: 0.55, maturity_range: 0.45, maturity_half_life_days: 365, unknown_age_days: 365,
  breadth_per_chain: 0.02, breadth_max_chains: 8,
} satisfies ModelConstants;

/** The version label the dashboard shows for this model. */
export const MODEL_VERSION: string = 'radar-2';

/** How many below-floor pre-token protocols the early radar carries, strongest TVL first. */
export const EARLY_ROWS: number = 160;

/** How many live-token protocols the Live token view carries, largest market cap first. */
export const LIVE_ROWS: number = 24;

/** One farm step: what to do, what it costs, and how long it takes. */
export type FarmStep = {
  text: string; cost: string; time: string;
};

/** One row's model numbers, as the board prints them. */
export type ModelBreakdown = {
  size_value: number; growth_pct: number; growth_multiplier: number;
  maturity_multiplier: number; breadth_multiplier: number; age_days: number | null;
};

/** One ranked row of board.json. */
export type BoardRow = {
  rank: number; slug: string; name: string; category: string | null;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  mcap_usd: number | null; listed_at: string | null;
  gecko_id: string | null; symbol: string | null;
  token_status: 'pre-token'; age_days: number | null;
  implied_value_usd: number; model: ModelBreakdown; farm_steps: string[];
};

/** One row in the dashboard's compact form; the page builds the farm plan from it. */
export type RadarRow = {
  rank: number; slug: string; name: string; category: string | null;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  mcap_usd: number | null; listed_at: string | null; age_days: number | null;
  implied_value_usd: number; size_value: number;
  growth_multiplier: number; maturity_multiplier: number; breadth_multiplier: number;
};

/** A protocol whose token already trades: the board shows the market's own value for it. */
export type LiveRow = {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; mcap_usd: number | null; change_7d: number | null;
};

/** The dashboard's whole dataset: the board, the live set, and the model behind them. */
export type RadarData = {
  as_of: string; source: string; floor_usd: number; model: ModelConstants;
  model_version: string; watchlist_size: number; board_size: number;
  early_size: number; live_size: number; rows: RadarRow[]; live: LiveRow[];
};

/** The four factors and the implied value one protocol gets under a model. */
export type ScoredValue = {
  implied: number; size: number; growthPct: number;
  growthMult: number; maturityMult: number; breadthMult: number; age: number | null;
};

/** Why a snapshot is not one this model can score. */
export class SnapshotError extends Error {
  override readonly name: string = 'SnapshotError';
  constructor(message: string) { super(message); }
}

const MS_PER_DAY: number = 86_400_000;

/** A finite number, or `fallback` when the value is not one. */
function numOr(value: unknown, fallback: number): number {
  if (typeof value !== 'number') return fallback;
  return Number.isFinite(value) ? value : fallback;
}

/** Four decimals, for the multipliers the board prints. */
function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** Strings in code-unit order, as a sort comparator reads them: -1, 0 or 1. */
function slugOrder(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Whole days from `since` to `on`, never below zero; null when either date is missing or bad. */
export function ageDays(
  on: string,
  since: string | null,
): number | null {
  const start = since === null ? null : Date.parse(since + 'T00:00:00Z');
  const end = Date.parse(on + 'T00:00:00Z');
  if (start === null || !Number.isFinite(end) || !Number.isFinite(start)) return null;
  const span = Math.floor((end - start) / MS_PER_DAY);
  return span < 0 ? 0 : span;
}

/** The four factors and the implied value one protocol gets under `model`. */
export function impliedValue(p: SnapshotProtocol, asOf: string, model: ModelConstants): ScoredValue {
  const listedAge = ageDays(asOf, p.listed_at);
  const rawGrowth = numOr(p.change_7d, 0);
  const growthPct = Math.min(
    model.growth_cap,
    Math.max(model.growth_floor, rawGrowth),
  );
  const growthShare = growthPct / 100;
  const growthWeight = growthPct >= 0 ? model.growth_weight_up : model.growth_weight_down;
  const growthMult = 1 + growthWeight * growthShare;
  const ageForModel = listedAge ?? model.unknown_age_days;
  const agedDays = Math.max(ageForModel, 0);
  const ageYears = agedDays / model.maturity_half_life_days;
  const maturityMult = model.maturity_floor + model.maturity_range * (1 - Math.exp(-ageYears));
  const chainCount = p.chains.length;
  const extraChains = Math.min(Math.max(chainCount - 1, 0), model.breadth_max_chains);
  const breadthMult = 1 + model.breadth_per_chain * extraChains;
  const tvlBase = Math.max(p.tvl_usd, 1);
  const size = model.size_scale * Math.pow(tvlBase, model.size_exponent);
  const product = size * growthMult * maturityMult * breadthMult;
  const implied = Math.max(1, Math.round(product));
  const scored: ScoredValue = {
    implied, size, growthPct, growthMult, maturityMult, breadthMult, age: listedAge,
  };
  return scored;
}

/** DefiLlama's version-marker rule: a name ending in a release number is a pool of another protocol. */
const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

// Categories that are a wrapped, staked or bridged product of a token that already trades,
// or an exchange itself: no standalone protocol waiting on a launch of its own.
const EXCLUDED_CATEGORIES: ReadonlySet<string> = new Set([
  'CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Bridge',
  'Canonical Bridge', 'Cross Chain Bridge', 'Anchor BTC', 'Decentralized BTC',
]);

/** Whether a protocol's record shows no token anywhere. */
export function isPreToken(
  p: SnapshotProtocol,
): boolean {
  const noCap = p.mcap_usd === null;
  const noId = p.gecko_id === null;
  const noSymbol = p.symbol === null;
  return noCap && noId && noSymbol;
}

/** Whether the board may rank a protocol: pre-token, a real launch, not a versioned pool. */
export function isRankable(
  p: SnapshotProtocol,
): boolean {
  const tokenFree = isPreToken(p);
  const excluded = p.category !== null && EXCLUDED_CATEGORIES.has(p.category);
  const versioned = VERSION_MARKER.test(p.name);
  return tokenFree && !excluded && !versioned;
}

/** The first chain a protocol lists, or a neutral phrase when it lists none. */
function leadChain(p: SnapshotProtocol): string {
  const first = p.chains[0];
  return first === undefined ? 'its main chain' : first;
}

/** Chains whose transactions cost under a dollar, by the chain's own fee level. */
const CHEAP_GAS: ReadonlySet<string> = new Set([
  'base', 'arbitrum', 'optimism', 'polygon', 'zksync era', 'blast',
]);

/** Chains with a named fee level, and what one transaction costs there. */
const GAS_TEXT: ReadonlyMap<string, string> = new Map([
  ['ethereum', 'about $4 to $12 of gas per transaction'],
  ['solana', 'under $0.10 of fees per transaction'],
  ['bitcoin', 'about $1 to $3 of network fees per transaction'],
]);

/** What one transaction costs on a chain, put in the words a farmer budgets with. */
function gasText(chain: string): string {
  const key = chain.toLowerCase();
  return GAS_TEXT.get(key) ?? (CHEAP_GAS.has(key)
    ? 'under $1 of gas per transaction'
    : 'about $1 to $3 of gas per transaction');
}

/** TVL floors and the capital one farm position needs at each of them. */
const CAPITAL_STEPS: ReadonlyArray<readonly [number, number]> = [
  [5_000_000_000, 250],
  [1_000_000_000, 150],
  [100_000_000, 100],
];

/** The capital one farm position needs, read off the protocol's own TVL. */
function capitalNeeded(p: SnapshotProtocol): number {
  let amount = 50;
  for (const [floor, tier] of CAPITAL_STEPS) {
    if (p.tvl_usd >= floor) { amount = tier; break; }
  }
  return amount;
}

/** Age bands and the hold each one earns: younger protocols get a longer qualifying window. */
const HOLD_BANDS: ReadonlyArray<readonly [number, number]> = [
  [180, 60],
  [365, 45],
];

/** The hold length, read off the protocol's age: younger means a longer window. */
function holdWindow(age: number | null): number {
  const days = age === null ? 365 : age;
  for (const [under, hold] of HOLD_BANDS) {
    if (days < under) return hold;
  }
  return 30;
}

/** One category rule for the farm action: which words it matches, and the sentence it writes. */
interface ActionRule {
  keys: string[];
  write: (name: string, capital: number, chain: string) => string;
}

// The category's main action, in the order the categories are tried: the first rule whose words
// appear in the category wins. Every sentence is written from the protocol's own record, never
// from a hand-written list of names.
const ACTION_RULES: ActionRule[] = [
  {
    keys: ['lend', 'cdp', 'collateral'],
    write: (name, capital, chain) =>
      'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain +
      ' as collateral and borrow up to 40% of it in the stable asset,' +
      ' staying well below the liquidation threshold.',
  },
  {
    keys: ['dex', 'yield', 'leveraged farm', 'liquidity manager'],
    write: (name, capital, chain) =>
      'Provide $' + capital + " of liquidity to " + name + "'s main pool on " + chain +
      " inside the pool's published range, and leave the position earning fees.",
  },
  {
    keys: ['bridge'],
    write: (name, capital, chain) =>
      'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name +
      ', then use the bridged funds once inside its app, so the trip is not an empty crossing.',
  },
  {
    keys: ['staking', 'restak'],
    write: (name, capital, _chain) =>
      'Stake $' + capital + " of the chain's staking asset through " + name +
      ' and keep the receipt token; read the unbonding window before you stake.',
  },
  {
    keys: ['perpetual', 'derivative', 'options', 'basis'],
    write: (name, capital, _chain) =>
      'Deposit $' + capital + ' of USDC as margin on ' + name +
      ' and open one small hedged position, checking the funding rate first.',
  },
  {
    keys: ['prediction'],
    write: (name, capital, _chain) =>
      'Fund $' + capital + ' and place one market position on ' + name +
      " on an outcome you have read, noting the market's resolution date.",
  },
  {
    keys: ['curator', 'allocator'],
    write: (name, capital, chain) =>
      'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain +
      " and keep the shares; the curator reallocates, so check the vault's allocation once a month.",
  },
  {
    keys: ['rwa'],
    write: (name, capital, chain) =>
      'Mint $' + capital + " of the protocol's yield-bearing asset on " + chain +
      ' and hold it; note the redemption window before you mint.',
  },
  {
    keys: ['stable'],
    write: (name, capital, chain) =>
      'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain +
      ' and hold it through one peg check.',
  },
  {
    keys: ['insurance'],
    write: (name, capital, chain) =>
      'Buy $' + capital + ' of cover from ' + name + ' on ' + chain +
      ' for a protocol you already use, and note the policy term and the claim window.',
  },
  {
    keys: ['chain'],
    write: (name, capital, chain) =>
      'Hold $' + capital + ' of ' + chain + "'s gas token in the fresh wallet and use " + name +
      "'s own app once a week, so the activity sits on the chain it serves.",
  },
  {
    keys: ['cedefi'],
    write: (name, capital, chain) =>
      'Deposit $' + capital + ' of USDC into ' + name + "'s vault on " + chain +
      " and keep the position; withdrawals follow the vault's published window.",
  },
  {
    keys: ['payment'],
    write: (name, capital, chain) =>
      'Pay $' + capital + ' through ' + name + ' on ' + chain +
      ' for a real purchase or transfer, and keep the receipt.',
  },
  {
    keys: ['governance'],
    write: (name, capital, chain) =>
      'Deposit $' + capital + ' into ' + name + ' on ' + chain +
      ' and vote in one governance round while the position is open.',
  },
  {
    keys: ['interest rate'],
    write: (name, capital, chain) =>
      'Deposit $' + capital + ' of USDC into ' + name + "'s rate market on " + chain +
      ' and hold the fixed-rate position to its term.',
  },
  {
    keys: ['farm'],
    write: (name, capital, chain) =>
      'Deposit $' + capital + ' of USDC into ' + name + "'s farm on " + chain +
      ' and harvest the rewards each week.',
  },
  {
    keys: ['privacy'],
    write: (name, capital, chain) =>
      'Deposit $' + capital + ' through ' + name + "'s private pool on " + chain +
      ' and withdraw to a fresh address after the published delay.',
  },
  {
    keys: ['index'],
    write: (name, capital, chain) =>
      'Buy $' + capital + ' of ' + name + "'s index token on " + chain +
      ' and hold it; the index rebalances on its published schedule.',
  },
  {
    keys: ['otc'],
    write: (name, capital, chain) =>
      'List or fill a $' + capital + ' OTC order on ' + name + ' on ' + chain +
      " and settle it through the protocol's escrow.",
  },
  {
    keys: ['card'],
    write: (name, capital, chain) =>
      'Load $' + capital + ' onto ' + name + "'s card on " + chain +
      ' and spend it once, keeping the card active.',
  },
];

/** The main action for a category, with the mechanics the farmer has to do. */
function actionText(p: SnapshotProtocol, capital: number, chain: string): string {
  const category = (p.category ?? '').toLowerCase();
  for (const rule of ACTION_RULES) {
    if (rule.keys.some((key) => category.includes(key))) return rule.write(p.name, capital, chain);
  }
  return 'Deposit $' + capital + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.';
}

/** One category rule for the weekly qualifying action: which words it matches, and the phrase it writes. */
interface WeeklyRule {
  keys: string[];
  line: string;
}

/** The weekly qualifying action, phrased in the category's own verb; the first matching rule wins. */
const WEEKLY_RULES: WeeklyRule[] = [
  { keys: ['lend', 'cdp', 'collateral'], line: 'a small deposit or a small borrow' },
  { keys: ['dex', 'yield', 'leveraged farm', 'liquidity manager'], line: 'a fee claim or a small top-up to the pool' },
  { keys: ['bridge'], line: 'one small transfer through the bridge' },
  { keys: ['staking', 'restak'], line: 'a top-up or a reward claim' },
  { keys: ['perpetual', 'derivative', 'options', 'basis'], line: 'one small hedged trade' },
  { keys: ['prediction'], line: 'one market position' },
  { keys: ['curator', 'allocator'], line: 'a check of the vault allocation' },
  { keys: ['rwa'], line: 'a small mint or a yield claim' },
  { keys: ['stable'], line: 'a small mint or a redemption check' },
  { keys: ['insurance'], line: 'a check that the cover is still active' },
  { keys: ['governance'], line: 'a vote or a forum read' },
];

/** The weekly qualifying action, phrased in the category's own verb. */
function weeklyText(p: SnapshotProtocol): string {
  const category = (p.category ?? '').toLowerCase();
  for (const rule of WEEKLY_RULES) {
    if (rule.keys.some((key) => category.includes(key))) return rule.line;
  }
  const fallback = 'a deposit, a borrow, a swap or a vote';
  return fallback;
}

/** One step flattened to a single string: action, then cost and time, inside the gate's 20..600 characters. */
export function stepText(
  step: FarmStep,
): string {
  const joined = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (joined.length > 600) return joined.slice(0, 596) + '...';
  return joined.length < 20
    ? joined + " Hold the position and check the protocol's own page."
    : joined;
}

// A protocol's farm plan: six steps, each an action with a cost and a time. The plan comes
// from the protocol's own record — category, chains, TVL, age — never from a hand-written
// list of names. Gas follows the main chain, capital follows TVL, the hold follows age.
export function farmSteps(
  p: SnapshotProtocol,
  age: number | null,
): FarmStep[] {
  const chain = leadChain(p);
  const capital = capitalNeeded(p);
  const hold = holdWindow(age);
  const gas = gasText(chain);
  const action = actionText(p, capital, chain);
  const weekly = weeklyText(p);
  const plan: Array<[string, string, string]> = [
    [
      'Use a fresh wallet that holds only the funds you plan to farm, ' +
        'and keep its seed phrase offline.',
      gas,
      '5 minutes',
    ],
    [
      action,
      '$' + capital + ' of capital and ' + gas,
      '15 minutes to set up',
    ],
    [
      'Each week, repeat one qualifying action on ' + p.name + ' — ' + weekly +
        ' — so the activity spans more than one snapshot.',
      gas,
      '10 minutes a week',
    ],
    [
      'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.',
      'the $' + capital + ' stays in the position',
      hold + ' days',
    ],
    [
      "Before you withdraw, open the protocol's own points or rewards page " +
        'and claim only from the link it publishes.',
      'no fee to check, and never pay to claim',
      '10 minutes',
    ],
    [
      'Write the wallet, the dates and every transaction in a farm log ' +
        'so you can repeat the position or unwind it.',
      'nothing but the log',
      '5 minutes',
    ],
  ];
  return plan.map(([text, cost, time]) => ({ text, cost, time }));
}

/** The board's rows, strongest first, numbered 1..n. */
export function buildBoard(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): BoardRow[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const picked = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, whatever its category. The gate counts coverage,
  // so no category rule is ever allowed to gamble it away.
  for (const wanted of snapshot.watchlist) {
    const found = bySlug.get(wanted);
    if (found) picked.set(wanted, found);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped. A chosen
  // protocol stays chosen; the early rows never replace a watchlist row.
  const candidates = snapshot.protocols.filter(
    (p) => !picked.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd,
  );
  candidates.sort((a, b) => b.tvl_usd - a.tvl_usd || slugOrder(a.slug, b.slug));
  const belowFloor = candidates.slice(0, EARLY_ROWS);
  for (const p of belowFloor) picked.set(p.slug, p);

  const scored = [...picked.values()].map((p) => ({ protocol: p, value: impliedValue(p, snapshot.as_of, model) }));
  scored.sort((a, b) => b.value.implied - a.value.implied || slugOrder(a.protocol.slug, b.protocol.slug));
  return scored.map((entry, i) => {
    const p = entry.protocol;
    const v = entry.value;
    const row: BoardRow = {
      rank: i + 1, slug: p.slug, name: p.name, category: p.category,
      chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d,
      mcap_usd: p.mcap_usd, listed_at: p.listed_at, gecko_id: p.gecko_id,
      symbol: p.symbol, token_status: 'pre-token', age_days: v.age,
      implied_value_usd: v.implied,
      model: {
        size_value: Math.round(v.size), growth_pct: v.growthPct,
        growth_multiplier: round4(v.growthMult), maturity_multiplier: round4(v.maturityMult),
        breadth_multiplier: round4(v.breadthMult), age_days: v.age,
      },
      farm_steps: farmSteps(p, v.age).map(stepText),
    };
    return row;
  });
}

/** Live-token protocols by market cap, for the dashboard's Live token view. */
export function liveRows(
  snapshot: Snapshot,
): LiveRow[] {
  const trading = snapshot.protocols.filter((p) => !isPreToken(p) && p.category !== 'CEX');
  trading.sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd);
  return trading.slice(0, LIVE_ROWS).map((p) => {
    const row: LiveRow = {
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
    };
    return row;
  });
}

/** A board row squeezed for data.js; the page builds its farm plan. */
export function radarRow(
  row: BoardRow,
): RadarRow {
  const m = row.model;
  const compact: RadarRow = {
    rank: row.rank, slug: row.slug, name: row.name, category: row.category,
    chains: row.chains, tvl_usd: row.tvl_usd, change_7d: row.change_7d,
    mcap_usd: row.mcap_usd, listed_at: row.listed_at, age_days: row.age_days,
    implied_value_usd: row.implied_value_usd, size_value: m.size_value,
    growth_multiplier: m.growth_multiplier,
    maturity_multiplier: m.maturity_multiplier,
    breadth_multiplier: m.breadth_multiplier,
  };
  return compact;
}

/** The dashboard's whole render, built from the snapshot. */
export function buildRadar(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { board: BoardRow[]; radar: RadarData } {
  const ranked = buildBoard(snapshot, model);
  const trading = liveRows(snapshot);
  const onWatchlist = new Set(snapshot.watchlist);
  const early = ranked.filter((r) => !onWatchlist.has(r.slug)).length;
  const radar = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model, model_version: MODEL_VERSION, watchlist_size: snapshot.watchlist.length,
    board_size: ranked.length, early_size: early, live_size: trading.length,
    rows: ranked.map(radarRow), live: trading,
  };
  return { board: ranked, radar };
}

/** A string field of a JSON value, or null when it is not a string. */
function readText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** A finite-number field of a JSON value, or null when it is not one. */
function readFinite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The string list a JSON value carries, keeping only its strings. */
function readChains(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is string => typeof c === 'string');
}

/** A JSON object out of a file's text, refused unless it is an object at all. */
function jsonObject(text: string): Record<string, unknown> {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch {
    throw new SnapshotError(
      'snapshot.json is not JSON',
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SnapshotError(
      'snapshot.json is not a JSON object',
    );
  }
  return parsed as Record<string, unknown>;
}

/** A snapshot parsed out of a file's text; refused unless it has the scored shape. */
export function parseSnapshot(
  text: string,
): Snapshot {
  const doc = jsonObject(text);
  const asOf = readText(doc.as_of);
  if (asOf === null || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  const source = readText(doc.source);
  if (source === null) throw new SnapshotError('snapshot.json has no source');
  const floor = doc.floor_usd;
  if (typeof floor !== 'number' || !Number.isSafeInteger(floor) || floor <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(doc.protocols)) {
    throw new SnapshotError('snapshot.json has no protocols array');
  }
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = doc.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotError(
        "snapshot.json's protocol " + i + ' is not an object',
      );
    }
    const p = entry as Record<string, unknown>;
    const slug = readText(p.slug);
    const name = readText(p.name);
    const tvl = readFinite(p.tvl_usd);
    if (slug === null || name === null || tvl === null) {
      throw new SnapshotError(
        "snapshot.json's protocol " + i + ' lacks a slug, a name or a TVL',
      );
    }
    const protocol: SnapshotProtocol = {
      slug, name,
      category: readText(p.category),
      chains: readChains(p.chains),
      tvl_usd: tvl,
      change_7d: readFinite(p.change_7d),
      mcap_usd: readFinite(p.mcap_usd),
      listed_at: readText(p.listed_at),
      gecko_id: readText(p.gecko_id),
      symbol: readText(p.symbol),
    };
    return protocol;
  });
  const snapshot: Snapshot = {
    as_of: asOf, source, floor_usd: floor,
    protocols, watchlist: doc.watchlist as string[],
  };
  return snapshot;
}

/** Why the gate would refuse a board, or null: coverage, ranks, order, a single shared implied value, and farm steps. */
export function boardIssue(
  board: BoardRow[],
  snapshot: Snapshot,
): string | null {
  const ranked = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !ranked.has(s));
  if (missing.length > 0) {
    const shown = missing.slice(0, 5).join(', ');
    const plural = missing.length === 1 ? '' : 's';
    return 'the board misses ' + missing.length + ' watchlist slug' + plural + ': ' + shown;
  }
  const order = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < order.length; i++) {
    if (order[i] !== i + 1) return 'rank ' + (i + 1) + ' is ' + order[i];
  }
  for (let i = 1; i < board.length; i++) {
    const prev = board[i - 1]!;
    const curr = board[i]!;
    if (curr.implied_value_usd > prev.implied_value_usd) {
      return 'row ' + (i + 1) + ' outranks row ' + i + ' on implied value';
    }
  }
  const first = board[0]!;
  const last = board[board.length - 1]!;
  if (board.length >= 2 && first.implied_value_usd === last.implied_value_usd) {
    return 'all ' + board.length + ' rows share the same implied value $' + first.implied_value_usd +
      ': a board that ranks nothing by value is not a ranking';
  }
  for (const row of board) {
    const steps = row.farm_steps;
    if (steps.length < 3 || steps.length > 12) return row.slug + ' has ' + steps.length + ' farm steps';
    for (const s of steps) {
      if (s.length < 20 || s.length > 600) return row.slug + ' has a farm step of ' + s.length + ' characters';
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return row.slug + ' has implied value ' + row.implied_value_usd;
    }
  }
  return null;
}

/** data.js, compact: the dashboard's whole dataset as one script, no fetch, no network. */
export function dataScript(
  radar: RadarData,
): string {
  return 'window.RADAR=' + JSON.stringify(radar) + ';\n';
}
