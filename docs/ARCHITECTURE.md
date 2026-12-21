# Architecture

MemeBot is a single Node.js process (TypeScript, run with `tsx`) that hosts the bot, the REST/WebSocket API and the built dashboard. State lives in one SQLite file.

```
                 ┌──────────────────────── server (Node 22, Fastify) ───────────────────────┐
 Data APIs       │                                                                           │
 PumpPortal WS ─►│ sources/ ──► intel/scanner ──► intel/registry ──► security/engine        │
 pump.fun        │   (HTTP clients,     │                │                  │               │
 DexScreener     │    rate limits,      ▼                ▼                  ▼               │
 RugCheck        │    usage meter)  intel/early    intel/analyzer ◄── intel/smartMoney     │
 GoPlus          │                  intel/narratives      │                                │
 honeypot.is     │                                        ▼                                │
 Birdeye         │                              trading/engine (per strategy)              │
 Jupiter quotes ◄┼──────────── trading/broker ◄── trading/rules, trading/bot1               │
 Solana RPC      │                                        │                                │
                 │            core/db (SQLite) ◄──────────┤──► core/bus ──► api/server ─────┼──► Dashboard (React PWA)
                 │                                        └──► infra/notify ──► push, Telegram│
                 └───────────────────────────────────────────────────────────────────────────┘
```

## Code layout

```
server/
  src/
    index.ts        boot: open DB, restore state, start sources, scanner, engine, API; graceful shutdown
    core/           config (env), db (SQLite schema and helpers), http (fetch with retries, rate limits,
                    usage counters), bus (in-process events), log (pino), redact (secret scrubbing), types
    sources/        one client per data provider: dexscreener, jupiter, rugcheck, goplus, honeypot,
                    pumpportal (WebSocket), pumpfun, birdeye, solanaRpc, x
    security/       security engine -> SecurityReport (0..100, checks, hard blockers)
    intel/          scanner, registry (token state), early (snipers/bundlers), smartMoney,
                    narratives, analyzer (signal score and reasons), insights (self-analysis)
    trading/        settings and strategies, rules (sizing, entry gate, exits), bot1 (BOT 1 scoring),
                    broker (simulated fills), engine (portfolios, positions, kill switch), testSession
    api/            Fastify REST routes, WebSocket broadcast, password auth, static dashboard
    infra/          notify, push (Web Push), telegram, commands, integration catalog and self-test,
                    stateBackup (optional GitHub snapshot), keepalive
  test/             vitest unit tests, including the paper-only guard
  scripts/          smoke and diagnostic scripts
web/
  src/              React 19 + Vite + Tailwind 4 + Recharts dashboard and PWA (pages, components, lib)
  public/           service worker, manifest, icons
deploy/             VPS install, update, container entrypoint (optional Tailscale), systemd unit
```

## Data flow

1. **Discovery.** The scanner polls DexScreener, pump.fun, RugCheck and Birdeye on `SCAN_INTERVAL_SEC`, and the PumpPortal WebSocket pushes new pump.fun tokens instantly. New tokens are stored in the registry.
2. **Enrichment.** For candidates, the security engine fetches reports (cached for 10 minutes, deduplicated in flight). `early` tracks the first trades of pump.fun tokens; `smartMoney` records buys by tracked wallets.
3. **Scoring.** The analyzer computes a signal score and reasons; BOT 1 computes its own weighted score with hard blockers.
4. **Decision.** For each strategy the engine applies the entry gate from `rules.ts` with that strategy's parameters, picks a size and asks the broker for a simulated fill.
5. **Position management.** Every `PRICE_INTERVAL_SEC` open positions are repriced. Stop loss, trailing stop, take-profit ladder, time stop and liquidity-drop rules decide on partial or full simulated exits.
6. **Broadcast.** Changes are emitted on the event bus, persisted to SQLite and pushed to dashboards over WebSocket. Important events become notifications (Web Push, Telegram).

## Paper-trading boundary

The broker only **reads** quotes. There is no wallet, key loader, transaction builder or signer anywhere in the code. `config.tradingMode` is the constant `'paper'`, and `server/test/paperOnly.test.ts` fails CI if Solana/EVM signing libraries, key material handling or swap-execution endpoints are introduced. Adding live trading is out of scope for this project.

## Persistence

SQLite (`better-sqlite3`, WAL) in `DATA_DIR/bot.sqlite`. Tables: `kv` (settings, flags, session), `tokens`, `security`, `analysis`, `positions`, `trades`, `equity`, `notifications`, `wallets`, `smart_activity`, `test_archives`, `price_ticks`. Old rows are pruned every 6 hours.

Optional `stateBackup` writes a compressed snapshot to a branch of a GitHub repository you own. A lease file ensures only one container writes at a time, so a redeploy hands state over cleanly.

## HTTP layer and rate limits

`core/http.ts` wraps `fetch` (undici) with timeouts, per-host rate limiters that back off adaptively after HTTP 429 (honouring `Retry-After`), and usage counters per integration. Providers with monthly budgets (Birdeye, X) are metered and stop before the limit. API keys are passed in headers or URLs only to their own provider and are redacted from logs.

## Security of the dashboard

- Default bind address is `127.0.0.1`; Docker publishes on localhost only.
- With `DASHBOARD_PASSWORD`, every route except `/api/health`, `/api/auth` and `/api/login` requires a bearer token derived from the password with HMAC; the WebSocket requires the same token.
- With Tailscale and `TAILNET_ONLY=1`, the dashboard listens on loopback and is published only inside the tailnet.

## Tests

`npm test` runs vitest suites for rules, BOT 1 scoring, broker fills, engine behaviour, settings validation, test sessions, state backup and the paper-only guard. Tests use fixtures and make no network calls.
