# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/buziran4ai/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/buziran4ai/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A dashboard that finds DeFi protocols which **record no token** on DefiLlama (and are not a
wrapped, staked or bridged product of a token that already trades), ranks them by the implied
value of a hypothetical launch, and gives a concrete, costed farm plan for each one.

Built for make.fun's "Build the best token launch radar" bounty.


## Run it

Requires Node.js 22.18 or later (Node 24 works). No dependencies to install.

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/kit/input/snapshot.json
# then open out/dashboard/index.html in a browser (works offline)
```

In the grader, `main.ts` reads `/input/snapshot.json` and writes `/output/board.json`,
`/output/data.js`, `/output/dashboard/`, `/output/screenshots/` and `/output/dossier.json`.
Two runs on the same snapshot write identical bytes.

## The model

```
implied = TVL × category multiple × growth × maturity × breadth × attributable share
```

- **Category multiple** — median market-cap / TVL of snapshot protocols in the same category
  whose token already trades (ratios winsorised to 0.01–3×, global-median fallback under 3
  comparables). Live-token protocols price the board; they are never on it.
- **Growth** — 7-day TVL change clamped to ±30%, scaled to 0.85–1.15; unreported = 0.97.
- **Maturity** — time tracked with no token recorded, saturating over ~18 months.
- **Breadth** — +3% per extra chain, capped at six.
- **Attributable share** — curator / allocator / RWA TVL is mostly client or underlying-asset
  capital, so only 35–60% of it is valued.

The board always covers the full 40-protocol watchlist (TVL ≥ $50M, records no token) and fills
to the best-priced remaining pre-token candidates below the floor. "Records no token" is
DefiLlama's record, not proof that none exists. Implied values are a model claim about a launch
*if the record stayed as it is* — not a prediction, and not financial advice.

## Layout

- `main.ts` — the whole program (Node standard library only)
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged from the kit
- `dashboard/` — static page (`index.html`, `app.css`, `app.js`), no network, no framework
- `screenshots/` — board, detail view, filtered view (1440×900)

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
