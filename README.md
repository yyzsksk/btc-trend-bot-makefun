# btc-trend-bot-makefun

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/yyzsksk/btc-trend-bot-makefun/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/yyzsksk/btc-trend-bot-makefun/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A regime-gated EMA trend-following bot for the make.fun "Race a BTC trading bot live for 24 hours" bounty. It trades cbBTC/USDC on 1-minute bars in the bars-replay/v1 harness with $1,000 of paper money.

Strategy in one paragraph: only trade a confirmed uptrend — EMA(45) above EMA(240) by a band, sustained 12 bars, and a Kaufman efficiency ratio over 240 bars of at least 0.19, so choppy markets are sat out in cash instead of being bled by the 4 bps fee, 2 bps slippage and pool impact on every round trip. Entries pyramid: 60% of cash first, the rest once price is +0.5% above entry. Exits are an EMA cross back down, a 2% trailing stop, a 3% hard stop, or a daily loss-budget stop; after a losing exit, re-entry requires a fresh 240-bar high. A $60 insurance round trip near the end guarantees the race's minimum of one filled trade on days the bot never trades. On the published dev window the bot grades +$17.87 net PnL (max drawdown 1.0%, 3 trades) with the kit's own grade-local.

## Run it

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout; grade it with the kit:
               # node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/bounty/btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
