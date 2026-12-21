# Features

All trading in MemeBot is simulated. Prices come from real quotes, but no order ever reaches a blockchain.

## Scanner (`server/src/intel/scanner.ts`, `server/src/sources/*`)

- Real-time new pump.fun tokens via the PumpPortal data WebSocket.
- Currently live pump.fun tokens, DexScreener token profiles and boosts, RugCheck new tokens.
- Birdeye trending tokens when `BIRDEYE_API_KEY` is set, with a monthly compute-unit budget.
- No market-cap ceiling; filters are applied later by strategies.
- Every discovered token lands in the token registry (`intel/registry.ts`) with its market data, status (new, watch, bought, rejected) and history.

## Security engine (`server/src/security/engine.ts`)

Combines RugCheck, GoPlus, honeypot.is, Solana RPC and early-trade data into a `SecurityReport` with a score from 0 (dangerous) to 100 (safest). Each check returns pass, warn, fail or unknown with a penalty. Unknown data is never treated as safe or invented.

Checks include:

- Mint authority and freeze authority (Solana), mintable, owner, proxy, hidden owner, pause, blacklist (EVM).
- Top-10 holder concentration (excluding LP and bonding curve) and the largest single holder.
- Insider networks (linked wallets), snipers and bundlers in the creation block.
- Developer wallet: initial buy, balance, other tokens created, whether the developer sold.
- Liquidity and LP lock or burn.
- Honeypot, buy and sell tax, transfer tax, non-transferable tokens, transfer hooks, mutable metadata (Token-2022 and EVM).
- RugCheck risk flags and "rugged" status.

Some findings are **hard blockers** that cap the score at 20 and prevent any buy.

## Signal analysis (`server/src/intel/analyzer.ts`, `early.ts`, `narratives.ts`)

- Factor model: momentum, buy pressure, volume vs liquidity, token age, security score, smart-money buys, narrative strength and optional social signals.
- Suspicious-activity detection: wash trading patterns, dumps, abnormal sell pressure.
- Early stats for pump.fun tokens: unique buyers, volume, sniper and bundle share, developer sells, migration.
- Narratives: groups trending tokens by keyword and ranks themes by volume and price change.
- Every simulated buy or sell gets a written reason. With `ANTHROPIC_API_KEY` an LLM summary is added; otherwise a rule-based explainer is used.

## Smart money (`server/src/intel/smartMoney.ts`)

- Track wallets manually from the dashboard.
- Auto-discovery: wallets that bought early into tokens that later reached 3x are added as candidates.
- Activity comes from Solana RPC, or from the PumpPortal trade stream when a key is configured.

## Strategies (`server/src/trading/settings.ts`, `bot1.ts`)

| Strategy | Idea |
|---|---|
| **BOT 1: Smart Money & Momentum** | Solana. Weighted 0 to 100 score from smart money, developer and insiders, volume and liquidity, buy/sell pressure, concentration, rug risk and momentum. Components without data are excluded rather than guessed, and missing key security data blocks the buy. Sizes 5 to 20 USD, per-position adaptive stop loss and dynamic take profit, momentum-fade exits |
| **Balanced** | Security score 65+, moderate stop loss and take profit, trailing stop |
| **Conservative** | High security and liquidity only, tighter stop, faster profit-taking |
| **Aggressive** | Earlier entries (bonding curve allowed), wider stop, bigger targets |
| **Smart money** | Buys only when a tracked wallet bought the same token |

All strategies run in parallel on the same signals in separate virtual portfolios (forward test). The **primary** strategy takes its parameters from the user settings; the others are shadow portfolios for comparison.

## Trading engine (`server/src/trading/engine.ts`, `rules.ts`, `broker.ts`)

- **Entry gate**: security and signal thresholds, minimum liquidity, maximum token age, bonding-curve policy, cooldowns, exposure and open-position limits, daily loss limit.
- **Sizing**: from the allowed sizes, based on signal and security score; capped at 10 USD for weaker security or bonding-curve tokens; hard cap 30 USD.
- **Exits**: stop loss (wider for volatile tokens, moved to break-even after the first take profit), trailing stop, take-profit ladder with partial sells, time stop, exit on a liquidity drop above 60%, manual close, emergency STOP.
- **Simulated fills (broker)**: Solana fills use the real Jupiter quote for the exact size, including price impact, plus a 0.5% latency haircut, network and priority fees and token-account rent. EVM fills use an AMM model on real pool liquidity with per-chain gas.
- **Emergency STOP**: sets a kill switch and closes all positions at simulated market prices.

## Self-analysis (`server/src/intel/insights.ts`)

Groups closed trades by security score, signal score, source, size, exit reason and hour of day, and produces recommendations. Archived test sessions are included so the bot learns from earlier runs.

## Dashboard (`web/`)

React 19, Vite, Tailwind 4 and Recharts. Pages: Dashboard (portfolio, equity curve, positions, recent trades), Live scanner, Trending and narratives, Smart money, Security scanner for any address, AI and strategies, History with CSV export, Integrations status, Settings. Updates arrive over WebSocket.

It is a PWA: installable on iOS and Android, works offline with cached data, receives push notifications for trades, warnings and the emergency STOP, and can control the bot remotely (start, pause, stop).

## Integrations and observability (`server/src/infra/*`)

- Integration catalog with per-provider usage counters and a self-test (on boot and daily) using the cheapest call of each API.
- Secrets are redacted from logs and from the integration report (`core/redact.ts`).
- Telegram alerts and commands, Web Push, optional state snapshot to GitHub and keep-alive ping.

## Known limitations

- **UI language**: the dashboard and notifications are in Polish for now.
- **X/Twitter** is pay-per-read and disabled by default.
- **Bubblemaps** requires a partner key; the dashboard links to the public map instead and wallet clusters come from RugCheck insider data.
- **pump.fun** has no official API.
- **Simulation gaps**: no failed transactions, no MEV, no queue position. Real trading results would be worse.
