# Configuration

There are two layers of configuration:

1. **Environment variables** (`.env`): server, API keys, integrations. Read at start-up.
2. **In-app settings** (dashboard, Settings page): trading rules and risk limits. Stored in SQLite and applied immediately.

Keep keys only in `.env` (ignored by git) or in your host's secret store. Never commit them.

## Environment variables

### Server

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP port of the dashboard and API |
| `HOST` | `127.0.0.1` | Bind address. Docker sets `0.0.0.0` inside the container and publishes on localhost only |
| `DATA_DIR` | `./data` | Directory for the SQLite database |
| `DASHBOARD_PASSWORD` | empty | Protects all API routes and the WebSocket. **Required** when the dashboard is reachable from another machine |
| `STARTING_CAPITAL_USD` | `200` | Virtual starting balance |
| `SCAN_INTERVAL_SEC` | `30` | Scanner interval |
| `PRICE_INTERVAL_SEC` | `6` | Price refresh interval for open positions |
| `ENTRY_GAP_SEC` | `90` | Minimum gap between new entries of one strategy |
| `LOG_LEVEL` | `info` | pino log level |

### Data sources (all optional)

| Variable | Where to get it | Cost | Effect |
|---|---|---|---|
| `HELIUS_API_KEY` | dashboard.helius.dev | free plan | Reliable Solana RPC (recommended) |
| `SOLANA_RPC_URL` | any RPC provider | varies | Custom RPC, overrides Helius |
| `JUPITER_API_KEY` | portal.jup.ag | free | Higher quote rate limit |
| `BIRDEYE_API_KEY` | bds.birdeye.so | free Standard plan | Trending tokens; usage metered against `BIRDEYE_MONTHLY_CU` |
| `RUGCHECK_API_KEY` | rugcheck.xyz | free | Higher limits; public mode works without it |
| `X_BEARER_TOKEN` + `X_ENABLED=1` | developer.x.com | **paid per read** | Social mentions for buy candidates, capped by `X_MONTHLY_READ_BUDGET` |
| `PUMPPORTAL_API_KEY` | pumpportal.fun | see note | Live trade stream. Without it, the same signals come from Solana RPC |
| `ANTHROPIC_API_KEY` | console.anthropic.com | **paid per use** | Natural-language decision summaries; a rule-based explainer is used otherwise |

Without keys the bot uses: PumpPortal new-token stream, pump.fun, DexScreener, RugCheck, GoPlus, honeypot.is, Jupiter (keyless) and the public Solana RPC.

### Notifications and access

| Variable | Description |
|---|---|
| `VAPID_SECRET` | Long random phrase; a stable Web Push key pair is derived from it. Or set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`. These keys only sign browser notifications |
| `VAPID_SUBJECT` | Contact URI required by Web Push, e.g. `mailto:you@example.com` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional Telegram alerts and commands (`/status`, `/pnl`, `/positions`, `/pause`, `/resume`, `/stop`). The bot answers only the configured chat |
| `TS_AUTHKEY`, `TS_HOSTNAME`, `TS_API_KEY`, `TAILNET_ONLY`, `INTERNAL_PORT` | Optional Tailscale inside the container. See [INSTALLATION.md](INSTALLATION.md) |

### Ephemeral-disk hosting

| Variable | Description |
|---|---|
| `STATE_GITHUB_TOKEN`, `STATE_GITHUB_REPO`, `STATE_GITHUB_BRANCH`, `STATE_BACKUP_MIN` | Periodic state snapshot to a branch of your own repository. Secrets are never included in the snapshot |
| `KEEPALIVE_URL` | URL to ping every 10 minutes |

## In-app settings

The table shows the base defaults. On first start the bot selects **BOT 1** as the primary strategy and applies its tighter risk preset: Solana only, positions 5 to 20 USD, max 5 open positions, max exposure 100 USD, daily max loss 10 USD. Choosing another primary strategy applies that strategy's entry and exit parameters.

| Setting | Default | Notes |
|---|---|---|
| Chains | Solana on; Base, Ethereum, BSC off | |
| Auto-trade | on | Off = the primary strategy only scans |
| Primary strategy | `bot1` on first start | Other strategies run as shadow portfolios |
| Position sizes | 5, 10, 15, 20, 30 USD | Hard cap 30 USD per position |
| Max open positions / exposure | 6 / 120 USD | |
| Daily max loss | 40 USD | Pauses new entries for the day |
| Min security score / signal score | 65 / 62 | |
| Min liquidity | 8,000 USD | |
| Stop loss / trailing stop | 25% / 22% | Adaptive per position for BOT 1 |
| Take profits | +50% sell 40%, +120% sell 30% | Up to 5 levels |
| Time stop | 60 min | |
| Slippage | 300 bps | |
| Priority fee (Solana) / EVM gas | 0.0003 SOL / per-chain USD | Simulated costs |
| Re-entry cooldown | 120 min | |

The **Reset / new test** action archives current results and starts a fresh virtual portfolio. Archived trades still feed the self-analysis (insights).
