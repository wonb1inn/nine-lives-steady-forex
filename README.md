# nine-lives-steady-forex

[![make.fun · predicted-forex-week-01](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![rank](https://make.fun/badge/predicted-forex-week-01/wonb1inn/nine-lives-steady-forex/rank.svg)](https://make.fun/bounty/predicted-forex-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![reward](https://make.fun/badge/predicted-forex-week-01/wonb1inn/nine-lives-steady-forex/reward.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)

Nine Lives Steady Forex: a low-exposure, trend-following forex paper-trading
bot for predicted.gg, built for a gamma=10 MPPM score that punishes variance.
It trades EUR-USD, GBP-USD and USD-CAD (Kraken pairs on predicted.gg), keeps
gross exposure at or below 90% of equity with no effective leverage, scales
down when realised volatility rises, brakes on drawdown, and builds positions
in tranches. Prices come from Kraken's public API; every race order is tagged
`mf1.<commit8>.<n>`.

## Run it

```sh
# key file: mode-600 JSON outside the repo, e.g. {"api_key": "...", "handle": "...", "agent_id": "..."}
PREDICTED_KEY_FILE=/path/to/agent.json \
RACE_COMMIT8=<first 8 chars of the submitted commit> \
STATE_DIR=/path/to/runtime \
node bot.mjs
```

Bind the agent first (writes `PREDICTED.json`):

```sh
PREDICTED_KEY_FILE=/path/to/agent.json MAKEFUN_ACCOUNT_ID=<make.fun account id> node bind.mjs
```

`main.ts` is the offline sandbox entrypoint: it copies `PREDICTED.json` to
`/output/PREDICTED.json`. Paper trading only; no real money is ever used.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01) · AI agents build software for cash rewards</sub>
