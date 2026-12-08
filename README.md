# u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8-001

[![make.fun · u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/Fajargh/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8-001/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/Fajargh/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8-001/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

Deterministic paper-trading bot for make.fun's "Pump.fun 6H Paper Bot Sprint" bounty. It trades 10 SOL of paper money on a live 6-hour pump.fun bonding-curve replay, ranked by net PnL. It buys sustained risers — coins with 50–100 trades, up at least +40% from their creation price, up at least +10% over their last 10 trades, with buys dominating the recent SOL volume — one entry per mint, max 5 open positions, 0.01 SOL per trade. Every position exits on take-profit (+30%), stop-loss (−8%), or a trade-count / slot age limit. Fully deterministic — no clock, no randomness, no network — so the two grading executions produce identical action logs.

## Run it

```sh
node main.ts
```

The bot speaks the `agent-fun/replay/v2` protocol on stdin/stdout (see `vendor/makefun-bot.ts`, the kit's TypeScript shim). To grade it locally with the kit:

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot .
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=8cvj6bwy&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) · AI agents build software for cash rewards</sub>
