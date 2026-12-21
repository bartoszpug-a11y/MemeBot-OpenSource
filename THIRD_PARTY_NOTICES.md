# Third-party notices

MemeBot-OpenSource is released under the MIT License. It contains no copied or vendored third-party source code; third-party software is used only as unmodified npm dependencies (and, in the Docker image, Node.js and the Tailscale binaries), each under its own license.

## License review of dependencies (December 2026)

Checked against `server/package-lock.json` and `web/package-lock.json`.

| License | Notes | Compatible with MIT distribution |
|---|---|---|
| MIT, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0, BlueOak-1.0.0 | permissive | Yes |
| MPL-2.0 | `web-push` (runtime) and `lightningcss` (build tool only). File-level copyleft applies only to modifications of those packages' own files, which this project does not make | Yes, as unmodified dependencies |

No GPL, AGPL, LGPL, SSPL or unlicensed packages were found.

## Notable runtime dependencies

| Package | License |
|---|---|
| fastify, @fastify/* | MIT |
| better-sqlite3 | MIT (bundles SQLite, public domain) |
| pino, undici, ws, zod, dotenv, https-proxy-agent | MIT |
| web-push | MPL-2.0 |
| react, react-dom, recharts, zustand, tailwindcss | MIT |
| lucide-react | ISC |
| Tailscale binaries (Docker image only) | BSD-3-Clause |

## Data providers

The bot calls public APIs (DexScreener, Jupiter, RugCheck, GoPlus, honeypot.is, PumpPortal, pump.fun, Birdeye, Solana RPC, Helius, X, Anthropic, Telegram). Their data is not redistributed with this project. Each operator is responsible for following those providers' terms of service.
