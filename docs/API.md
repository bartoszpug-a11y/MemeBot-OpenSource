# HTTP and WebSocket API

The contract between the server and the dashboard. All routes are served by Fastify on the same origin as the dashboard.

Base: same origin as dashboard (Fastify serves `web/dist`). Dev: Vite proxy `/api` and `/ws` → `http://localhost:8080`.
All types are defined in `server/src/core/types.ts` (copied to `web/src/types.ts`).

## Auth
If env `DASHBOARD_PASSWORD` is set every `/api/*` route except `/api/health` and `/api/login` requires
`Authorization: Bearer <token>`; WebSocket uses `/ws?token=<token>`.
- `GET  /api/auth` → `{ required: boolean, ok: boolean }` (ok = provided token valid or auth not required)
- `POST /api/login {password}` → `{ token }` | 401
Token = HMAC derived from password, stored by the dashboard in localStorage.

## Read endpoints
| Method/Path | Response |
|---|---|
| `GET /api/health` | `{ ok: true, uptimeSec }` |
| `GET /api/status` | `BotStatus` |
| `GET /api/portfolio?strategy=` | `PortfolioSummary` (default = primary strategy) |
| `GET /api/positions?status=open\|closed&strategy=&limit=` | `Position[]` |
| `GET /api/trades?strategy=&limit=` | `Trade[]` |
| `GET /api/equity?range=1h\|24h\|7d\|all&strategy=` | `EquityPoint[]` |
| `GET /api/tokens?view=live\|trending\|watch&limit=&chain=` | `TokenRow[]` live = newest first, trending = by momentum (volume1h, priceChange1h, boosts), watch = status watch/bought |
| `GET /api/tokens/:chain/:address/ticks` | recent price ticks for the token chart |
| `GET /api/tokens/:chain/:address` | `{ token: TokenRow \| null, security: SecurityReport \| null, analysis: AiAnalysis \| null, early: EarlyStats \| null }` |
| `GET /api/narratives` | `{ keyword: string, count: number, avgChange1h: number, volume1h: number, tokens: string[] }[]` |
| `GET /api/smart-money` | `{ wallets: TrackedWallet[], activity: SmartActivity[] }` |
| `GET /api/strategies` | `{ id, name, description, params: StrategyParams, isPrimary: boolean, summary: PortfolioSummary }[]` |
| `GET /api/insights` | `Insights` (see below) |
| `GET /api/settings` | `Settings` |
| `GET /api/notifications?limit=` | `Notification[]` (newest first) |

`EarlyStats` (pump.fun tokens watched from creation via PumpPortal):
`{ mint, createdAt, creator, devInitialBuyPct, devSold, buys, sells, uniqueBuyers, volumeSol, snipers: { count, pctSupply }, bundle: { wallets, pctSupply }, lastMarketCapSol, migrated }`

`Insights`:
```
{ strategy: string, totalClosed: number,
  buckets: { dimension: string, label: string, trades: number, winRate: number, avgPnlPct: number, pnlUsd: number }[],
  recommendations: string[] }
```
dimensions: `security` (score ranges), `aiScore`, `source`, `size`, `exitReason`, `hour`.

## Write endpoints
| Method/Path | Body | Response |
|---|---|---|
| `POST /api/bot/start` | – | `BotStatus` (clears kill switch, resumes) |
| `POST /api/bot/pause` | – | `BotStatus` (no new entries, positions still managed) |
| `POST /api/bot/stop` | – | `{ closed: number }` EMERGENCY STOP: kill switch + close all positions |
| `POST /api/bot/reset` | `{ capital?: number }` | `PortfolioSummary`: starts a new paper test (same as below, previous results archived) |
| `GET /api/tests` | – | `{ current: TestSession, archives: TestArchiveSummary[] }` current test and archived tests |
| `POST /api/tests/new` | `{ capital: number, confirm: true }` | archive current results and reset the virtual portfolio (PnL, positions, trades, notifications); pushes a state snapshot immediately when GitHub state backup is configured |
| `POST /api/positions/:id/close` | – | `{ ok: true }` manual market close |
| `PUT /api/settings` | `Partial<Settings>` | `Settings` |
| `POST /api/strategies/primary` | `{ id }` | `Settings` |
| `POST /api/security/scan` | `{ chain, address }` | `{ token, security, analysis }` on-demand scan of any token |
| `POST /api/smart-money/wallets` | `{ address, label? }` | `TrackedWallet` |
| `DELETE /api/smart-money/wallets/:address` | – | `{ ok: true }` |
| `POST /api/notifications/read` | – | `{ ok: true }` |
| `GET /api/integrations` | – | integration status, usage counters, last self-test (keys redacted) |
| `POST /api/integrations/test` | – | runs the integration self-test now |
| `GET /api/push/key` | – | `{ publicKey }` VAPID public key for Web Push |
| `POST /api/push/subscribe` / `unsubscribe` | browser `PushSubscription` | `{ ok: true }` |
| `POST /api/push/test` | – | sends a test notification |

## WebSocket `/ws`
Server pushes JSON `WsMessage` = `{ type, data }`:
`status` (every 5s), `portfolio`, `token` (TokenRow updated), `position`, `trade`, `notification`, `smart` (SmartActivity), `equity` (EquityPoint, every 60s).
On connect the server sends `status` and `portfolio` immediately.
