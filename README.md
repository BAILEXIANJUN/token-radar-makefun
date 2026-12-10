# Token Radar — radar-2

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/BAILEXIANJUN/token-radar-makefun/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/BAILEXIANJUN/token-radar-makefun/reward.svg)](https://make.fun/bounty/token-radar-01)

Every protocol that records no token yet, ranked by what its token would be worth if its
record stayed as it is — with a farm plan for each one.

## One sentence

A protocol's launch is the token it may issue one day. This radar reads the sealed
DefiLlama snapshot (758 protocols, 2026-11-14), covers all 40 watchlist protocols, adds 160
pre-token protocols below the watchlist floor, and ranks them by an implied value computed
from the snapshot's own figures only: TVL, seven-day growth, how long the protocol has run
with no token, and how many chains it runs on. No protocol name is special-cased.

## The model (radar-2)

```
implied = round( 80 x tvl_usd^0.72 x growth x maturity x breadth )
growth   = 1 + 0.5 x max(g, 0)/100 + 1.0 x min(g, 0)/100,  g = clamp(change_7d, -60, 120)
maturity = 0.55 + 0.45 x (1 - e^(-age_days/365))
breadth  = 1 + 0.02 x min(max(chains - 1, 0), 8)
```

TVL is compressed with an exponent so growth, age and breadth can reorder neighbours; a
fall in TVL is punished twice as hard as a rise is rewarded; running long with no token
rises, then saturates. Wrapped, staked and bridged products of tokens that already trade
are not standalone launches, so they are set aside with the live tokens; every watchlist
slug is ranked whatever its category.

## The dashboard

A static page, no framework and no network. The board is sortable and filterable (search,
category, seven-day growth, pre-token / live-token tabs); every row opens a detail view
with the model's full breakdown — size value, growth, maturity and breadth multipliers —
and a six-step farm plan with the cost and time of each step. The page recomputes each
row's implied value from the snapshot figures, so the code and the board are the same
arithmetic.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Node 22 or later, standard library only. The program writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` to the output directory.

## Entry

Built for the make.fun bounty [Build the best token launch radar](https://make.fun/bounty/token-radar-01).
Implied value is this entry's claim, never make.fun's, and never a prediction of whether
or when a token is issued.
