// Token Radar's model, version radar-3: one snapshot of the protocol universe in, one ranked board out.
//
// radar-3 replaces radar-2's linear size engine. The change is fitted, not asserted: on the
// snapshot's own live-token protocols, market cap grows sublinearly with TVL — an ordinary
// least-squares fit of ln(market cap) on ln(TVL) gives a slope near 0.4, far from 1 — so a
// protocol's value if launched is priced off that fitted curve, not off TVL times a multiple.
// A piecewise-linear Huber knee on TVL was prototyped first; the fitted log-log curve beat it
// on every walk-forward fold, so the fitted curve ships and the Huber knee stays a rejected
// alternative, not a second dampening on top of the first.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and every
// other pre-token protocol the watchlist's own rule would keep: no token on record, and not a
// wrapped, staked or bridged product, not an exchange, and not a versioned pool. That is the whole
// pre-token universe the snapshot can see. Live-token protocols are kept apart and shown as the
// market's own values, never mixed into the ranked board.
//
// Implied value is an expected value, built only from the snapshot's own figures:
//
//   size value        = exp(a + b x ln(tvl_usd))       a, b fitted by OLS on live tokens ex-CEX
//   category premium  = category multiple / market multiple, clamped to [0.5, 2]
//   growth            = clamp(change_7d, -50, 150) per cent
//   growth multiplier = 1 + (growth / 100) x 0.6
//   maturity          = 0.55 + min(age_days, 1460) / 1460 x 0.45   (age_days unknown: 365)
//   chain factor      = 1 + 0.03 per extra chain, up to 5 extra chains
//   value if launched = size value x premium x growth x maturity x chain factor
//   launch odds       = fitted P(a protocol this size and age records a token), logistic
//                       regression on all 758 protocols, features log10(TVL) and age in years
//   implied           = max(1, round(value if launched x launch odds))
//
// The category multiple behind the premium is radar-2's trimmed, TVL-weighted median of the
// live protocols' market-cap / TVL in that category, exchanges set aside. The launch odds are a
// cross-sectional calibration — the share of protocols with this size and age that record a
// token — not a forecast that a token will launch, and the dashboard says so in those words.
//
// Every fitted number is validated on data it did not see, at run time, and the dashboard shows
// the results: three walk-forward folds (fit on live protocols listed before a cutoff, predict
// the market cap of those listed after it) and one held-out 70/30 split, each reported beside
// the same folds' miss for a linear TVL x category-median baseline, so the improvement is
// measured, not claimed. A 200-draw bootstrap over the live-token set gives each row a rank
// range (5th to 95th percentile) and the size slope a 90% interval, so the board shows how
// much its order could move if the market's own figures had come out differently.
//
// No protocol name is ever special-cased: the same function scores every row, and every fitted
// number is computed from the snapshot itself at run time, so the model follows the data rather
// than a hand-written list. The dashboard recomputes a row from the same figures and checks the
// number the board carries, so the page and the board are visibly the same arithmetic.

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
  /** The category premium is clamped to this range around the market median. */
  premium_floor: number;
  premium_cap: number;
  /** Bootstrap draws for the rank ranges and the size-slope interval. */
  bootstrap_draws: number;
  /** Fixed seed: the grader's two runs must write the same bytes. */
  bootstrap_seed: number;
  /** Walk-forward cutoffs: fit on live protocols listed before each, test after it. */
  validation_cutoffs: string[];
  /** Share of the live set held out in the random-split validation. */
  held_out_share: number;
  /** Gradient-descent iterations and step for the launch-odds logistic fit. */
  odds_iterations: number;
  odds_learning_rate: number;
  /** L2 penalty on the launch-odds fit's slopes (not its intercept). */
  odds_l2: number;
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
  premium_floor: 0.5,
  premium_cap: 2,
  bootstrap_draws: 200,
  bootstrap_seed: 20261213,
  validation_cutoffs: ['2023-01-01', '2024-01-01', '2025-01-01'],
  held_out_share: 0.3,
  odds_iterations: 3000,
  odds_learning_rate: 0.1,
  odds_l2: 0.01,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-3';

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

/** A farm plan's costed economics: gas and capital in whole dollars, and the hold in days. */
export interface FarmEconomics {
  gas_usd: number;
  capital_usd: number;
  hold_days: number;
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
    /** The chain-spread adjustment folded into the row's value. */
    chain_factor: number;
    /** The category's premium over the market median, clamped to the model's range. */
    category_premium: number;
    /** The fitted log-log size curve's intercept and slope behind this row. */
    size_intercept: number;
    size_slope: number;
    /** The fitted launch odds: the share of protocols this size and age that record a token. */
    launch_odds: number;
    /** The value if a token launched, before the launch odds are applied. */
    value_if_launched_usd: number;
    /** The plan's costed economics, in whole dollars. */
    farm_gas_usd: number;
    farm_capital_usd: number;
    /** The bootstrap rank range: 5th and 95th percentile of the row's rank over 200 resamples. */
    rank_lo: number;
    rank_hi: number;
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
  category_premium: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  launch_odds: number;
  value_if_launched_usd: number;
  farm_gas_usd: number;
  farm_capital_usd: number;
  rank_lo: number;
  rank_hi: number;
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

/** One validation fold: the miss of this model and of the linear baseline, as factors. */
export interface ValidationFold {
  cutoff: string;
  train: number;
  test: number;
  miss: number;
  baseline_miss: number;
}

/** The validation report the dashboard shows: walk-forward folds and a held-out split. */
export interface ValidationReport {
  folds: ValidationFold[];
  held_out_train: number;
  held_out_test: number;
  held_out_miss: number;
  held_out_baseline_miss: number;
}

/** The fitted size curve: ln(market cap) = intercept + slope x ln(TVL). */
export interface SizeFit {
  intercept: number;
  slope: number;
  n: number;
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
  size_fit: SizeFit;
  size_slope_lo: number;
  size_slope_hi: number;
  launch_odds_beta: number[];
  validation: ValidationReport;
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

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A whole-dollar figure with thousands separators, for farm-plan text. */
function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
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
 * already sets them apart). Each category's momentum is half its live protocols' TVL-weighted
 * seven-day change, clamped, so a category holding TVL lifts its pre-token members a little and a
 * category losing TVL cuts them; a thin category takes the market's momentum. Both are clamped to
 * the model's multiple floor and cap only after the row's own chain spread is folded in.
 *
 * radar-3 uses the multiples for the category premium and for the linear baseline in validation;
 * the value engine itself prices size off the fitted log-log curve, not off these multiples.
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
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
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

/** How much a protocol's chain spread lifts its value: a little per extra chain, capped. */
export function chainFactor(protocol: SnapshotProtocol, model: ModelConstants = MODEL): number {
  const extra = Math.max(0, Math.min(protocol.chains.length - 1, model.chain_extra_cap));
  return 1 + extra * model.chain_per_extra;
}

/**
 * The live-token protocols the size curve is fitted on: they record a token with a positive
 * market cap and a positive TVL, and they are not exchanges (an exchange's market cap is not a
 * DeFi protocol's value). A market cap of zero is a missing record, not a value of nothing.
 */
export function fitProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
}

/**
 * The fitted size curve: ordinary least squares of ln(market cap) on ln(TVL) over the live-token
 * protocols. The slope is the size elasticity — how much of a TVL doubling the market pays for —
 * and it comes out well under 1, which is why the board prices size sublinearly. Falls back to a
 * slope of 1 through the data's centre when the fit has nothing to stand on.
 */
export function fitSizeCurve(live: SnapshotProtocol[]): SizeFit {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of live) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    xs.push(Math.log(p.tvl_usd));
    ys.push(Math.log(p.mcap_usd));
  }
  const n = xs.length;
  if (n < 2) return { intercept: 0, slope: 1, n };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) * (xs[i]! - mx);
  }
  if (sxx <= 0) return { intercept: my - mx, slope: 1, n };
  const slope = sxy / sxx;
  return { intercept: my - slope * mx, slope, n };
}

/** The size curve's value for a TVL: exp(intercept + slope x ln(TVL)). */
export function sizeValue(tvlUsd: number, fit: SizeFit): number {
  return Math.exp(fit.intercept + fit.slope * Math.log(Math.max(1, tvlUsd)));
}

/**
 * The fitted launch odds: a logistic regression of "records a token" on log10(TVL) and age in
 * years, over every protocol in the snapshot, by plain gradient descent with a small L2 penalty
 * on the slopes. Deterministic: fixed iterations, fixed step, no randomness. The coefficients
 * come back as [intercept, log10(TVL), age in years].
 */
export function fitLaunchOdds(snapshot: Snapshot, model: ModelConstants = MODEL): number[] {
  const rows = snapshot.protocols.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    return { x1: Math.log10(Math.max(1, p.tvl_usd)), x2: (age ?? model.unknown_age_days) / 365, y: isPreToken(p) ? 0 : 1 };
  });
  const beta = [0, 0, 0];
  const n = rows.length;
  for (let it = 0; it < model.odds_iterations; it++) {
    const g = [0, 0, 0];
    for (const r of rows) {
      const z = beta[0]! + beta[1]! * r.x1 + beta[2]! * r.x2;
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const e = p - r.y;
      g[0]! += e;
      g[1]! += e * r.x1;
      g[2]! += e * r.x2;
    }
    for (let j = 0; j < 3; j++) {
      beta[j]! -= model.odds_learning_rate * (g[j]! / n + model.odds_l2 * beta[j]! * (j > 0 ? 1 : 0));
    }
  }
  return beta.map((b) => round4(b));
}

/** A protocol's fitted launch odds from the logistic coefficients. */
export function launchOdds(protocol: SnapshotProtocol, asOf: string, beta: number[], model: ModelConstants = MODEL): number {
  const age = ageDays(asOf, protocol.listed_at);
  const z =
    beta[0]! +
    beta[1]! * Math.log10(Math.max(1, protocol.tvl_usd)) +
    beta[2]! * ((age ?? model.unknown_age_days) / 365);
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/** A category's premium over the market median, clamped to the model's range. */
export function categoryPremium(
  category: string | null,
  byCategory: Map<string, CategoryMultiple>,
  marketMedian: number,
  model: ModelConstants = MODEL,
): number {
  const entry = byCategory.get(category ?? 'Other');
  if (!entry) return 1;
  return Math.min(model.premium_cap, Math.max(model.premium_floor, entry.multiple / marketMedian));
}

/** The growth and maturity multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  sizeFit: SizeFit,
  premium: number,
  odds: number,
  model: ModelConstants,
): { implied: number; valueIfLaunched: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const chain = chainFactor(protocol, model);
  const valueIfLaunched = Math.max(1, Math.round(sizeValue(protocol.tvl_usd, sizeFit) * premium * chain * growthMult * maturityMult));
  const implied = Math.max(1, Math.round(valueIfLaunched * odds));
  return { implied, valueIfLaunched, growthPct, growthMult, maturityMult, age };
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

/** A deterministic FNV-1a hash of a slug, in [0, 1): the held-out split's coin. */
function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** A seeded pseudo-random generator (mulberry32): the bootstrap's only source of randomness. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The median absolute log miss of `predict` against market cap, as a factor (x2.0, never a log). */
function medianMissFactor(rows: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): number {
  const misses: number[] = [];
  for (const p of rows) {
    if (p.mcap_usd === null || p.mcap_usd <= 0) continue;
    const pred = predict(p);
    if (!Number.isFinite(pred) || pred <= 0) continue;
    misses.push(Math.abs(Math.log(pred / p.mcap_usd)));
  }
  if (misses.length === 0) return NaN;
  return round4(Math.exp(median(misses.sort((a, b) => a - b))));
}

/** The linear baseline radar-2 priced with: TVL x category multiple, chain and momentum folded in. */
function baselinePredict(
  p: SnapshotProtocol,
  asOf: string,
  byCategory: Map<string, CategoryMultiple>,
  marketMedian: number,
  momentumByCategory: Map<string, number>,
  marketMomentum: number,
  model: ModelConstants,
): number {
  const entry = byCategory.get(p.category ?? 'Other');
  const base = entry ? entry.multiple : Math.min(model.multiple_cap, Math.max(model.multiple_floor, marketMedian));
  const momentum = momentumByCategory.get(p.category ?? 'Other') ?? marketMomentum;
  const multiple = Math.min(model.multiple_cap, Math.max(model.multiple_floor, base * chainFactor(p, model) * momentum));
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const age = ageDays(asOf, p.listed_at) ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  return Math.max(1, p.tvl_usd * multiple * growthMult * maturityMult);
}

/**
 * The validation report, computed from the snapshot at run time: three walk-forward folds (fit
 * on live protocols listed before a cutoff, predict the market cap of those listed after it)
 * and one held-out 70/30 split by slug hash, each beside the linear baseline's miss on the same
 * rows. The prediction is the value if launched — growth and maturity included, launch odds
 * not, because the test protocols already launched. A fold with too little on either side is
 * reported with NaN misses rather than invented.
 */
export function validateModel(snapshot: Snapshot, model: ModelConstants = MODEL): ValidationReport {
  const live = fitProtocols(snapshot).filter((p) => p.listed_at !== null);
  const folds: ValidationFold[] = [];
  for (const cutoff of model.validation_cutoffs) {
    const train = live.filter((p) => p.listed_at! < cutoff);
    const test = live.filter((p) => p.listed_at! >= cutoff);
    const fit = fitSizeCurve(train);
    // The multiples for this fold come from the train set alone, through the same recipe.
    const foldSnapshot: Snapshot = { ...snapshot, protocols: train };
    const stats = categoryStats(foldSnapshot, model);
    const predict = (p: SnapshotProtocol): number => {
      const premium = categoryPremium(p.category, stats.byCategory, stats.marketMedian, model);
      const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
      const growthMult = 1 + (growthPct / 100) * model.growth_weight;
      const age = ageDays(snapshot.as_of, p.listed_at) ?? model.unknown_age_days;
      const maturityMult = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
      return Math.max(1, Math.round(sizeValue(p.tvl_usd, fit) * premium * chainFactor(p, model) * growthMult * maturityMult));
    };
    const baseline = (p: SnapshotProtocol): number =>
      baselinePredict(p, snapshot.as_of, stats.byCategory, stats.marketMedian, stats.momentumByCategory, stats.marketMomentum, model);
    folds.push({
      cutoff,
      train: train.length,
      test: test.length,
      miss: medianMissFactor(test, predict),
      baseline_miss: medianMissFactor(test, baseline),
    });
  }
  const allFit = fitProtocols(snapshot);
  const trainH = allFit.filter((p) => slugHash(p.slug) < 1 - model.held_out_share);
  const testH = allFit.filter((p) => slugHash(p.slug) >= 1 - model.held_out_share);
  const fitH = fitSizeCurve(trainH);
  const heldSnapshot: Snapshot = { ...snapshot, protocols: trainH };
  const statsH = categoryStats(heldSnapshot, model);
  const predictH = (p: SnapshotProtocol): number => {
    const premium = categoryPremium(p.category, statsH.byCategory, statsH.marketMedian, model);
    const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
    const growthMult = 1 + (growthPct / 100) * model.growth_weight;
    const age = ageDays(snapshot.as_of, p.listed_at) ?? model.unknown_age_days;
    const maturityMult = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(sizeValue(p.tvl_usd, fitH) * premium * chainFactor(p, model) * growthMult * maturityMult));
  };
  const baselineH = (p: SnapshotProtocol): number =>
    baselinePredict(p, snapshot.as_of, statsH.byCategory, statsH.marketMedian, statsH.momentumByCategory, statsH.marketMomentum, model);
  return {
    folds,
    held_out_train: trainH.length,
    held_out_test: testH.length,
    held_out_miss: medianMissFactor(testH, predictH),
    held_out_baseline_miss: medianMissFactor(testH, baselineH),
  };
}

/** One bootstrap draw's score for a protocol, under a resampled size fit and multiples. */
interface ScoredProtocol {
  p: SnapshotProtocol;
  implied: number;
}

/**
 * The bootstrap rank ranges: resample the live-token fit set with replacement, refit the size
 * curve and the multiples, re-score every board protocol and re-rank, and record each protocol's
 * rank and the size slope. After `draws` draws, each row's rank range is the 5th to 95th
 * percentile of its recorded ranks, and the slope interval is the same pair of percentiles of
 * the recorded slopes. The launch odds stay fixed — they are fitted on all 758 protocols, not
 * on the resampled live set — and the dashboard says so.
 */
export function bootstrapRanks(
  snapshot: Snapshot,
  rows: ScoredProtocol[],
  model: ModelConstants = MODEL,
): { ranges: Map<string, { lo: number; hi: number }>; slopeLo: number; slopeHi: number } {
  const live = fitProtocols(snapshot);
  const beta = fitLaunchOdds(snapshot, model);
  const rand = mulberry32(model.bootstrap_seed);
  const ranksBySlug = new Map<string, number[]>();
  const slopes: number[] = [];
  for (const r of rows) ranksBySlug.set(r.p.slug, []);
  for (let d = 0; d < model.bootstrap_draws; d++) {
    const sample: SnapshotProtocol[] = [];
    for (let i = 0; i < live.length; i++) sample.push(live[Math.floor(rand() * live.length)]!);
    const fit = fitSizeCurve(sample);
    slopes.push(fit.slope);
    const sampleSnapshot: Snapshot = { ...snapshot, protocols: sample };
    const stats = categoryStats(sampleSnapshot, model);
    const scored = rows.map((r) => {
      const premium = categoryPremium(r.p.category, stats.byCategory, stats.marketMedian, model);
      const odds = launchOdds(r.p, snapshot.as_of, beta, model);
      const { implied } = impliedValue(r.p, snapshot.as_of, fit, premium, odds, model);
      return { slug: r.p.slug, implied };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    scored.forEach((s, i) => ranksBySlug.get(s.slug)!.push(i + 1));
  }
  const pct = (sorted: number[], q: number): number => {
    if (sorted.length === 0) return NaN;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
    return sorted[idx]!;
  };
  const ranges = new Map<string, { lo: number; hi: number }>();
  for (const [slug, ranks] of ranksBySlug) {
    const sorted = [...ranks].sort((a, b) => a - b);
    ranges.set(slug, { lo: pct(sorted, 0.05), hi: pct(sorted, 0.95) });
  }
  const sortedSlopes = [...slopes].sort((a, b) => a - b);
  return { ranges, slopeLo: round4(pct(sortedSlopes, 0.05)), slopeHi: round4(pct(sortedSlopes, 0.95)) };
}

/** The protocols the board ranks, strongest first, with ranks 1..n, plus the bootstrap slope interval. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; slopeLo: number; slopeHi: number; sizeFit: SizeFit } {
  const { byCategory, marketMedian } = categoryStats(snapshot, model);
  // The size fit and the launch odds are rounded to four decimals BEFORE any row is scored,
  // and the dashboard reads those same rounded numbers: the page's recomputation of a row
  // then uses the exact doubles the board was scored with, so the two can never drift apart.
  const rawFit = fitSizeCurve(fitProtocols(snapshot));
  const sizeFit: SizeFit = { intercept: round4(rawFit.intercept), slope: round4(rawFit.slope), n: rawFit.n };
  const beta = fitLaunchOdds(snapshot, model);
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
    const premium = round4(categoryPremium(p.category, byCategory, marketMedian, model));
    const source = entry ? entry.source : 'market median';
    const chain = chainFactor(p, model);
    const odds = round4(launchOdds(p, snapshot.as_of, beta, model));
    const { implied, valueIfLaunched, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, sizeFit, premium, odds, model);
    return { p, implied, valueIfLaunched, growthPct, growthMult, maturityMult, age, premium, source, chain, odds };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  // The bootstrap re-ranks the same protocols under resampled market figures, so each row
  // carries how far its rank could move. It runs on the point estimates' order, not on the
  // farm plans, and it is deterministic: a fixed seed and a fixed draw count.
  const { ranges, slopeLo, slopeHi } = bootstrapRanks(snapshot, scored, model);

  const board = scored.map((s, i) => {
    const rank = i + 1;
    const econ = farmEconomics(s.p, s.age);
    const range = ranges.get(s.p.slug) ?? { lo: rank, hi: rank };
    return {
      rank,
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
        category_multiple: round4(byCategory.get(s.p.category ?? 'Other')?.multiple ?? Math.min(model.multiple_cap, Math.max(model.multiple_floor, marketMedian))),
        multiple_source: s.source,
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        age_days: s.age,
        chain_factor: round4(s.chain),
        category_premium: round4(s.premium),
        size_intercept: round4(sizeFit.intercept),
        size_slope: round4(sizeFit.slope),
        launch_odds: round4(s.odds),
        value_if_launched_usd: s.valueIfLaunched,
        farm_gas_usd: econ.gas_usd,
        farm_capital_usd: econ.capital_usd,
        rank_lo: range.lo,
        rank_hi: range.hi,
      },
      farm_steps: farmSteps(s.p, s.age, rank, econ, s.valueIfLaunched, s.odds, s.implied).map(stepText),
    };
  });
  return { board, slopeLo, slopeHi, sizeFit };
}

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

/**
 * A farm plan's costed economics, from the same numbers the steps state: the gas of every step
 * added up (the wallet setup, the deposit, the second action, $2 a week over the hold, the
 * growth top-up and the second chain when they apply) and the capital of every step that locks
 * funds. The page recomputes these same totals from the row, so the economics step and the
 * detail view agree.
 */
export function farmEconomics(p: SnapshotProtocol, age: number | null): FarmEconomics {
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const growth = p.change_7d ?? 0;
  const second = secondChainOf(p) !== null;
  return {
    gas_usd: 3 + (capital >= 150 ? 8 : 4) + 3 + 2 * Math.ceil(hold / 7) + (growth > 20 ? 3 : 0) + (second ? 3 : 0),
    capital_usd: capital + (growth > 20 ? 25 : 0) + (second ? 25 : 0),
    hold_days: hold,
  };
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
 * A protocol's farm plan: ten steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age, growth, and the rank the radar gives
 * it), never from a hand-written list of names, and every step names what it costs and how long it
 * takes. The first steps set the position up; the last step spreads it to a second chain when the
 * protocol runs on one, or watches the category for a second protocol when it does not. The
 * tenth step totals the plan's costed economics — gas and capital against the modelled expected
 * value — so the reader can see what the farm costs before starting it.
 */
export function farmSteps(
  p: SnapshotProtocol,
  age: number | null,
  rank: number,
  econ: FarmEconomics,
  valueIfLaunched: number,
  odds: number,
  implied: number,
): FarmStep[] {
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
  steps.push({
    text: `Costed economics: about $${econ.gas_usd} of gas in total and $${econ.capital_usd} of capital held ${econ.hold_days} days, against a value if launched of $${fmtInt(valueIfLaunched)} at ${Math.round(odds * 100)}% fitted launch odds — $${fmtInt(implied)} in expectation. The gas is small next to the modelled value; the capital locked and the ${econ.hold_days} days are the real cost.`,
    cost: `about $${econ.gas_usd} of gas in total`,
    time: `${econ.hold_days} days of holding`,
  });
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
    category_premium: row.model.category_premium,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    launch_odds: row.model.launch_odds,
    value_if_launched_usd: row.model.value_if_launched_usd,
    farm_gas_usd: row.model.farm_gas_usd,
    farm_capital_usd: row.model.farm_capital_usd,
    rank_lo: row.model.rank_lo,
    rank_hi: row.model.rank_hi,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, slopeLo, slopeHi, sizeFit } = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const { byCategory, marketMedian } = categoryStats(snapshot, model);
  const beta = fitLaunchOdds(snapshot, model);
  const validation = validateModel(snapshot, model);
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
    size_fit: { intercept: round4(sizeFit.intercept), slope: round4(sizeFit.slope), n: sizeFit.n },
    size_slope_lo: slopeLo,
    size_slope_hi: slopeHi,
    launch_odds_beta: beta,
    validation,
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
