# Token Radar

[![make.fun: token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/golden-tapir-28/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/golden-tapir-28/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A radar for pre-token protocols: every protocol on the make.fun watchlist, ranked by the
implied value its token might carry, with a farm plan for each one. Built for
[make.fun's token-radar-01 bounty](https://make.fun/bounty/token-radar-01).

## The model (radar-3)

One function scores every protocol from the snapshot's own figures. No protocol name is
special-cased, and no row is hand-picked.

```
implied = round( exp(a + b × ln(tvl_usd)) × category premium × chain factor
                 × (1 + clamp(change_7d, -50, 150) / 100 × 0.6)
                 × (0.55 + min(age_days, 1460) / 1460 × 0.45) )
          × launch odds
```

- **Fitted size curve** — on the snapshot's live-token protocols (exchanges set aside),
  ln(market cap) = a + b × ln(TVL) with b ≈ 0.47, so a doubling of TVL buys far less than
  a doubling of value: the market pays for size sublinearly. The curve is fitted at run
  time; a Huber knee on TVL was prototyped first and lost to this curve on every
  walk-forward fold, so it is not used.
- **Category premium** — the category's trimmed, TVL-weighted median market-cap / TVL over
  the whole market's, clamped to [0.5, 2]. The multiples are computed from the snapshot at
  run time (at least 3 live protocols per category, otherwise the market median; the outer
  quarters cut away first; exchanges set aside).
- **Chain spread** — the value is lifted by 3% for every chain beyond the first the
  protocol runs on (up to 5 extra chains).
- **Growth** — the 7-day TVL change, clamped to [-50, 150]%, weighted 0.6.
- **Maturity** — the age since the protocol was first listed, the best record of how long it
  has run with no token; an unlisted age uses 365 days.
- **Launch odds** — a logistic fit on all 758 protocols (features log10(TVL) and age in
  years): the share of protocols this size and age that record a token. A calibration, not
  a forecast. The implied value is the expected value: the value if launched times the odds.

**Validation, computed at run time and shown on the dashboard:** three walk-forward folds
(fit on live protocols listed before 2023, 2024 and 2025, predict the market cap of those
listed after) and a held-out 70/30 split, each beside the same folds' miss for a linear
TVL × category-median baseline. The radar-3 value engine misses by about ×2.7–×3.2 on the
walk-forward folds against ×4.6–×7.4 for the linear baseline. A 200-draw bootstrap over the
live-token set gives every row a rank range (5th–95th percentile) and the size slope a 90%
interval, so the board shows how far its order could move.

The board covers the 40 watchlist slugs (TVL ≥ $50M, no token on record) plus every other
pre-token protocol the watchlist's own rule would keep: no token, and not a wrapped, staked
or bridged product, an exchange, or a versioned pool. 198 rows in all.

## The dashboard

`dashboard/` is a static page that runs with no network: it loads the board from `data.js`
and recomputes every implied value with the same function, so the number on screen and the
number in `board.json` always agree. Sort by rank, TVL, growth, age or implied value;
filter by category, token status, the watchlist, or the protocols growing fastest; open a
row for its model breakdown and its farm plan.

## The farm plan

Every row carries 10 steps: a fresh wallet, a first deposit sized to the protocol's TVL tier,
a second complementary action, a weekly qualifying action, a conditional step for fast
growers and young protocols, a hold period that names how many chains the position spans,
a claim step that names the protocol's own points page on its main chain, a farm log that
records the rank the radar gave the protocol when the farm started, a final step that
spreads the farm to a second chain when the protocol runs on one (or watches the category
for a second protocol when it does not), and a tenth step that totals the plan's costed
economics — gas and capital against the modelled expected value. Each step states its cost
and its time.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json
```

That writes `out/board.json`, `out/data.js`, copies `dashboard/` and `screenshots/` into
`out/`, and writes `out/dossier.json`.

## License

MIT. See [LICENSE](LICENSE).
