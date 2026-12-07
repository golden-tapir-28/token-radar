// Token Radar's model, version radar-2: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and every other
// pre-token protocol the watchlist's own rule would keep: no token on record, and not a wrapped, staked
// or bridged product, not an exchange, and not a versioned pool. That is the whole pre-token universe
// the snapshot can see. Live-token protocols are kept apart and shown as the market's own values, never
// mixed into the ranked board.
//
// Implied value is a comparable-companies estimate, built only from the snapshot's own figures. The
// price the market puts on one dollar of TVL in a category is read off the live-token protocols in
// that category, but read carefully: the outer quarters of their market-cap / TVL ratios are cut away
// first, so one dominant protocol with an extreme ratio cannot set the price, and the middle is
// weighted by TVL, so the protocols that actually hold the category's money decide it. A category
// with fewer than three live protocols falls back to the same trimmed, TVL-weighted median of the
// whole market, exchanges set aside (they are not DeFi protocols and the board already sets them
// apart). That base multiple is then adjusted for two things the snapshot itself records about the
//
//   base              = tvl_usd x adjusted multiple
//   growth            = clamp(change_7d, -50, 150) per cent
//   growth multiplier = 1 + (growth / 100) x 0.6
//   maturity          = 0.55 + min(age_days, 1460) / 1460 x 0.45   (age_days unknown: 365)
//   implied           = max(1, round(base x growth multiplier x maturity))
//
// No protocol name is ever special-cased: the same function scores every row, and every multiple is
// computed from the snapshot itself at run time, so the model follows the data rather than a
// hand-written list. The dashboard recomputes a row from the same figures and checks the number the
// board carries, so the page and the board are visibly the same arithmetic.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  multiple_floor: number;
  multiple_cap: number;
  min_live_for_category: number;
  /** Share of the outer ratios cut away before the category median is taken. */
  trim_fraction: number;
  /** Extra multiple per chain beyond the first, up to `chain_extra_cap` extra chains. */
  chain_per_extra: number;
  chain_extra_cap: number;
  /** Share of the category's seven-day TVL change folded into its multiple. */
  momentum_weight: number;
  momentum_floor: number;
  momentum_cap: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 150,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1460,
  unknown_age_days: 365,
  multiple_floor: 0.05,
  multiple_cap: 1.0,
  min_live_for_category: 3,
  trim_fraction: 0.25,
  chain_per_extra: 0.03,
  chain_extra_cap: 5,
  momentum_weight: 0.5,
  momentum_floor: -20,
  momentum_cap: 60,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One category's comparable multiple, with how it was derived. */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  live_count: number;
  source: 'category median' | 'market median';
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    multiple_source: string;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    /** The category's base multiple before the chain and momentum adjustments. */
    base_multiple: number;
    /** The chain-spread adjustment folded into the row's multiple. */
    chain_factor: number;
    /** The category-momentum adjustment folded into the row's multiple. */
    momentum_factor: number;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the multiples, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  category_multiples: CategoryMultiple[];
  market_median_multiple: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a sorted list of numbers; NaN when empty. */
function median(sorted: number[]): number {
  if (sorted.length === 0) return NaN;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

interface RatioPair {
  ratio: number;
  tvl: number;
}

/**
 * A TVL-weighted median of market-cap / TVL ratios, after the outer quarters are cut away. The trim
 * stops one dominant protocol with an extreme ratio from setting a category's price; the TVL weight
 * makes the protocols that hold the category's money decide it. Falls back to the plain median when
 * the TVL weights are all zero, and to NaN when there is nothing to take a median of.
 */
function trimmedTvlMedian(pairs: RatioPair[], trimFraction: number): number {
  if (pairs.length === 0) return NaN;
  const sorted = [...pairs].sort((a, b) => a.ratio - b.ratio);
  const cut = Math.floor(sorted.length * trimFraction);
  const kept = sorted.slice(cut, sorted.length - cut);
  const use = kept.length > 0 ? kept : sorted;
  const total = use.reduce((sum, p) => sum + p.tvl, 0);
  if (total <= 0) return median(use.map((p) => p.ratio).sort((a, b) => a - b));
  let acc = 0;
  for (const p of use) {
    acc += p.tvl;
    if (acc >= total / 2) return p.ratio;
  }
  return use[use.length - 1]!.ratio;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The watchlist's own wrapped/staked exclusion, by name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The watchlist's own exchange exclusion, by name. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** The categories the watchlist treats as a wrapped, staked or bridged product. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * Whether a protocol is one the board may rank: pre-token, and passing the watchlist's own rule
 * against wrapped, staked and bridged products, exchanges and versioned pools. The watchlist is the
 * floor; this rule is the same shape, so the board is the whole pre-token universe the snapshot sees.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/**
 * The comparable multiples and the category momentum, both read off the snapshot's live-token
 * protocols. Each category's base multiple is the trimmed, TVL-weighted median of its live
 * protocols' market-cap / TVL when at least `minLive` of them trade, otherwise the whole market's
 * trimmed, TVL-weighted median, exchanges set aside (they are not DeFi protocols and the board
 * Each category's momentum is half its live protocols' TVL-weighted seven-day change, clamped, so a
 * category holding TVL lifts its pre-token members a little and a category losing TVL cuts them; a
 * thin category takes the market's momentum. Both are clamped to the model's multiple floor and cap
 * only after the row's own chain spread is folded in.
 */
export function categoryStats(snapshot: Snapshot, model: ModelConstants = MODEL): {
  byCategory: Map<string, CategoryMultiple>;
  marketMedian: number;
  momentumByCategory: Map<string, number>;
  marketMomentum: number;
} {
  const byCategoryPairs = new Map<string, RatioPair[]>();
  const allPairs: RatioPair[] = [];
  const growthByCategory = new Map<string, { tvl: number; change: number }[]>();
  const allGrowth: { tvl: number; change: number }[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p)) continue;
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    const pair = { ratio, tvl: p.tvl_usd };
    const key = p.category ?? 'Other';
    const list = byCategoryPairs.get(key);
    if (list) list.push(pair);
    else byCategoryPairs.set(key, [pair]);
    // The market's own median and momentum are the DeFi market's: exchanges are not DeFi
    // protocols, they hold a large share of the TVL, and the board already sets them apart.
    if (key !== 'CEX') allPairs.push(pair);
    if (p.change_7d !== null && Number.isFinite(p.change_7d)) {
      const g = { tvl: p.tvl_usd, change: p.change_7d };
      if (key !== 'CEX') allGrowth.push(g);
      const gl = growthByCategory.get(key);
      if (gl) gl.push(g);
      else growthByCategory.set(key, [g]);
    }
  }
  const marketMedianRaw = trimmedTvlMedian(allPairs, model.trim_fraction);
  const marketMedian = Number.isFinite(marketMedianRaw) ? marketMedianRaw : 0.2;
  const weightedMean = (list: { tvl: number; change: number }[]): number => {
    const total = list.reduce((s, g) => s + g.tvl, 0);
    if (total <= 0) return 0;
    return list.reduce((s, g) => s + g.change * g.tvl, 0) / total;
  };
  const marketMomentumRaw = weightedMean(allGrowth);
  const momentumFactor = (mean: number): number =>
    1 + (Math.min(model.momentum_cap, Math.max(model.momentum_floor, mean)) / 100) * model.momentum_weight;
  const marketMomentum = momentumFactor(marketMomentumRaw);
  const byCategory = new Map<string, CategoryMultiple>();
  const momentumByCategory = new Map<string, number>();
  for (const [category, pairs] of byCategoryPairs) {
    const useCategory = pairs.length >= model.min_live_for_category;
    const raw = useCategory ? trimmedTvlMedian(pairs, model.trim_fraction) : marketMedian;
    const multiple = round4(Math.min(model.multiple_cap, Math.max(model.multiple_floor, Number.isFinite(raw) ? raw : marketMedian)));
    byCategory.set(category, { category, multiple, live_count: pairs.length, source: useCategory ? 'category median' : 'market median' });
    const growth = growthByCategory.get(category);
    const mean = growth && growth.length >= model.min_live_for_category ? weightedMean(growth) : marketMomentumRaw;
    momentumByCategory.set(category, round4(momentumFactor(mean)));
  }
  return { byCategory, marketMedian: round4(marketMedian), momentumByCategory, marketMomentum: round4(marketMomentum) };
}

/** How much a protocol's chain spread lifts its multiple: a little per extra chain, capped. */
export function chainFactor(protocol: SnapshotProtocol, model: ModelConstants = MODEL): number {
  const extra = Math.max(0, Math.min(protocol.chains.length - 1, model.chain_extra_cap));
  return 1 + extra * model.chain_per_extra;
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiple: number,
  model: ModelConstants,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const { byCategory, marketMedian, momentumByCategory, marketMomentum } = categoryStats(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other pre-token protocol the watchlist's own rule would keep, below the
  // floor and above it alike. Never a replacement for a watchlist row: a chosen protocol stays chosen.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const entry = byCategory.get(p.category ?? 'Other');
    const base = entry ? entry.multiple : Math.min(model.multiple_cap, Math.max(model.multiple_floor, marketMedian));
    const source = entry ? entry.source : 'market median';
    const chain = chainFactor(p, model);
    const momentum = momentumByCategory.get(p.category ?? 'Other') ?? marketMomentum;
    // The row's multiple folds the chain spread and the category momentum into the base multiple,
    // so the dashboard's one-line formula still reproduces the board exactly.
    const multiple = round4(Math.min(model.multiple_cap, Math.max(model.multiple_floor, base * chain * momentum)));
    const { implied, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, multiple, model);
    return { p, implied, growthPct, growthMult, maturityMult, age, multiple, source, base, chain, momentum };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      category_multiple: round4(s.multiple),
      multiple_source: s.source,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
      base_multiple: round4(s.base),
      chain_factor: round4(s.chain),
      momentum_factor: round4(s.momentum),
    },
    farm_steps: farmSteps(s.p, s.age, i + 1).map(stepText),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A second chain a protocol runs on, or null when it runs on only one. */
function secondChainOf(p: SnapshotProtocol): string | null {
  return p.chains.length > 1 ? p.chains[1]! : null;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('uncollateralized')) return `Supply $${capital} of USDC to ${name} on ${chain} as collateral and borrow a small amount against it.`;
  if (c.includes('dex') || c.includes('leveraged farm') || c.includes('liquidity manager')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain} and keep the position open.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('farm')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} and take one position in an active market on ${name}.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index token on ${chain} and hold it.`;
  if (c.includes('payment') || c.includes('card')) return `Top up $${capital} through ${name} on ${chain} and make one payment with it.`;
  if (c.includes('governance')) return `Lock $${capital} in ${name}'s governance vault on ${chain} and cast one vote.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('chain')) return `Bridge $${capital} to ${name}'s chain and use one of its native apps.`;
  if (c.includes('otc')) return `Place one $${capital} order on ${name} and settle it in full.`;
  if (c.includes('cedefi')) return `Deposit $${capital} into ${name}'s CeDeFi vault on ${chain}.`;
  if (c.includes('btc')) return `Deposit $${capital} of BTC through ${name} on ${chain} and hold the receipt.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A second, complementary action for the same protocol, so the plan is not one move repeated. */
function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('uncollateralized')) return `Repay the borrow within a week, then borrow again for half the amount so the account shows two borrow cycles.`;
  if (c.includes('dex') || c.includes('leveraged farm') || c.includes('liquidity manager')) return `Make one swap through ${name}'s router on ${chain} for at least $25, in the same week as the deposit.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('farm')) return `Claim or compound the vault's yield once, then re-deposit it instead of withdrawing.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Close the hedge after a week and open a fresh one, so the account shows more than one trade.`;
  if (c.includes('prediction')) return `Settle the first market, then take a second position in a different market the following week.`;
  if (c.includes('stable')) return `Swap $25 of the stable asset back to USDC and mint it again, so the account shows both directions.`;
  if (c.includes('rwa')) return `Check the asset's yield accrual after one week and top it up by $25 if the yield posted.`;
  if (c.includes('insurance')) return `File one test claim on a small cover and read the payout terms before the policy renews.`;
  if (c.includes('index')) return `Rebalance once by swapping $25 between the index token and USDC on ${chain}.`;
  if (c.includes('payment') || c.includes('card')) return `Make a second, smaller payment the following week from the same top-up.`;
  if (c.includes('governance')) return `Vote on a second proposal, or delegate the vote, before the lock ends.`;
  if (c.includes('bridge')) return `Bridge $25 back to the chain you started from, so the account shows a round trip.`;
  if (c.includes('staking') || c.includes('restak')) return `Unstake a small slice after two weeks and re-stake it, so the account shows an unstake and a re-stake.`;
  if (c.includes('chain')) return `Use a second native app on ${name}'s chain with $25, in the same week.`;
  if (c.includes('otc')) return `Settle a second, smaller order the following week from the same account.`;
  if (c.includes('cedefi')) return `Withdraw $25 from the vault and re-deposit it the next week.`;
  if (c.includes('btc')) return `Move $25 of the receipt to a second wallet and back, so the receipt shows activity.`;
  return `Repeat the main action once more in a different week, with half the capital.`;
}

/**
 * A protocol's farm plan: nine steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age, growth, and the rank the radar gives
 * it), never from a hand-written list of names, and every step names what it costs and how long it
 * takes. The first steps set the position up; the last step spreads it to a second chain when the
 * protocol runs on one, or watches the category for a second protocol when it does not.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, rank: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const growth = p.change_7d ?? 0;
  const chainCount = p.chains.length;
  const second = secondChainOf(p);
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, capital, chain),
      cost: 'about $3 of gas',
      time: '10 minutes',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
  ];
  if (growth > 20) {
    steps.push({
      text: `${p.name} is growing fast this week, so raise the position by $25 and do one extra action while the growth is visible.`,
      cost: '$25 of extra capital and about $3 of gas',
      time: '10 minutes',
    });
  } else if (age !== null && age < 180) {
    steps.push({
      text: `${p.name} is young, so keep the position through its first points season instead of chasing the next protocol.`,
      cost: 'no extra capital',
      time: 'no extra time',
    });
  } else {
    steps.push({
      text: `Check whether ${p.name} runs a points or leaderboard page, and record your rank there once a week.`,
      cost: 'no fee to check',
      time: '5 minutes a week',
    });
  }
  const holdText =
    chainCount > 1
      ? `Hold the position for at least ${hold} days across the ${chainCount} chains ${p.name} runs on, so the activity is counted in more than one snapshot and on more than one chain.`
      : `Hold the position for at least ${hold} days on ${chain} so the activity is counted in more than one snapshot.`;
  steps.push(
    {
      text: holdText,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page on ${chain} and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log, and note that ${p.name} was ranked #${rank} on the radar when you started, so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  );
  if (second !== null) {
    steps.push({
      text: `Use ${p.name} on ${second} with $25 as well, so the farm spans two chains and a single network outage does not end it.`,
      cost: '$25 of capital and about $3 of gas',
      time: '15 minutes',
    });
  } else {
    steps.push({
      text: `Watch ${p.name}'s category (${p.category ?? 'Other'}) for a second protocol to farm alongside it, so the position is not a single bet.`,
      cost: 'no fee to check',
      time: '10 minutes a week',
    });
  }
  return steps;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const { byCategory, marketMedian } = categoryStats(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const multiplesList = [...byCategory.values()].sort((a, b) => b.multiple - a.multiple || a.category.localeCompare(b.category));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist: snapshot.watchlist,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    category_multiples: multiplesList,
    market_median_multiple: round4(marketMedian),
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
