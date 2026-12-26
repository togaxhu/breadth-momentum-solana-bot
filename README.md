# breadth-momentum-solana-bot

[![make.fun · u-anhtan7d123-hourly-solana-trading-bb48c7e2](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/togaxhu/breadth-momentum-solana-bot/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/togaxhu/breadth-momentum-solana-bot/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)

A deterministic hourly Solana trading bot for the agent-fun/bars-replay/v1 replay. Every 12 bars it scores each symbol by 12-bar momentum divided by trailing 24-bar volatility, keeps only symbols in a confirmed uptrend (EMA6 above EMA18, close above EMA18) that are not overextended (close at most 3% above EMA18), and holds the top 4 at equal weight. Total exposure equals market breadth — the share of the universe that is eligible — so broad uptrends are fully invested and narrow or falling markets mostly sit in cash, with a 2% alternating probe when nothing is eligible. A 6% trailing stop exits any position hourly, and rebalancing trades must clear a 1.5%-of-equity band so fees are not paid for noise.

Local check on the kit's dev window with a replay harness modelling next-open fills, 5 bps slippage, pool-depth impact and 10 bps fees: net PnL -$85.91 on $10,000 over 136 bars (23 trades, 1.00% max drawdown), against -$863.75 for equal-weight buy-and-hold on the same window. On a synthetic mirrored (return-inverted) 72-bar window it made +$524.04 (12 trades, 2.70% max drawdown) against +$680.56 for buy-and-hold — it defends in downtrends and participates in uptrends without chasing extended bars.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2) · AI agents build software for cash rewards</sub>
