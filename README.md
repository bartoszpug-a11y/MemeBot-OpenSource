# MemeBot-OpenSource

**An autonomous memecoin *paper-trading* bot with a real-time dashboard.**
It scans new and trending memecoins (Solana first, optionally Base, Ethereum and BSC), scores each token's safety from 0 to 100, analyses momentum, smart-money activity and narratives, and then **simulates** buys and sells with a virtual portfolio using real market quotes.

[![CI](https://img.shields.io/badge/tests-vitest-green)](#development) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) ![Node 22+](https://img.shields.io/badge/node-%3E%3D22-brightgreen)

![Dashboard](docs/screenshots/dashboard.png)

> [!IMPORTANT]
> **Paper trading only.** This project cannot hold a wallet, load private keys, or sign or send transactions. A test in CI (`server/test/paperOnly.test.ts`) fails the build if wallet or signing code is ever added. Nothing here is financial advice; memecoins are extremely risky and most go to zero.

## Features

- **Live scanner**: new pump.fun tokens in real time, DexScreener profiles and boosts, RugCheck new tokens, Birdeye trending (optional key).
- **Security engine (0 to 100)**: mint and freeze authority, top-holder concentration, insider networks, snipers and bundlers, developer wallet behaviour, liquidity and LP lock, honeypot and tax checks on EVM, plus hard blockers. Missing data is reported as unknown, never invented.
- **Signal model**: momentum, buy pressure, volume vs liquidity, age, safety, smart money, narratives, suspicious-activity detection (wash trading, dumps), and a written reason for every simulated buy and sell.
- **Smart money**: track wallets manually or auto-discover wallets that bought early into tokens that later did 3x.
- **Strategy forward-testing**: five strategies (BOT 1 Smart Money & Momentum, Balanced, Conservative, Aggressive, Smart-money-only) run side by side on the same signals in separate virtual portfolios.
- **Realistic simulation**: fills from real Jupiter quotes (Solana) or an AMM model on real liquidity (EVM), slippage, price impact, network and priority fees, token-account rent and a latency haircut.
- **Risk management**: position sizing, adaptive stop loss, trailing stop, take-profit ladder with partial exits, time stop, liquidity-drop exit, daily loss limit, exposure limit, cooldowns and an **emergency STOP**.
- **Dashboard and PWA**: portfolio, equity curve, win rate, positions, trade history with CSV export, scanner, narratives, smart money, on-demand security scan, strategy comparison, settings, integration self-test and push notifications. Installable on a phone.
- **Self-hosting**: Docker with healthcheck and auto-restart, PM2 or systemd, SQLite state, optional Tailscale private access, optional Telegram commands, password-protected dashboard.

See [docs/FEATURES.md](docs/FEATURES.md) for details.

## Quick start

Requirements: Node.js 22+ (or Docker).

```bash
git clone <your-fork-url> memebot && cd memebot
cp .env.example .env          # all keys are optional
npm run install:all
npm run build                 # builds the dashboard
npm start                     # http://localhost:8080
```

With Docker:

```bash
cp .env.example .env
docker compose up -d --build  # dashboard on http://127.0.0.1:8080
docker compose logs -f
```

Full guide, including a VPS setup and remote access: [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Configuration

Everything is configured with environment variables in `.env`. The bot works with **no API keys**; free keys (Helius, Jupiter, Birdeye, RugCheck) only raise rate limits or enable extra data. Paid integrations (X/Twitter, Anthropic) are off unless you set them. Reference: [docs/CONFIGURATION.md](docs/CONFIGURATION.md) and [.env.example](.env.example).

## Documentation

| Document | Contents |
|---|---|
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Local, Docker, VPS, PM2/systemd, remote access |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | Environment variables, API keys, in-app settings |
| [docs/FEATURES.md](docs/FEATURES.md) | What each module does and its known limitations |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Code layout, data flow, trading loop, persistence |
| [docs/API.md](docs/API.md) | REST and WebSocket API used by the dashboard |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute |
| [SECURITY.md](SECURITY.md) | Reporting vulnerabilities, security model |

## Development

```bash
npm run dev          # server with auto-reload (tsx watch)
npm --prefix web run dev   # dashboard dev server with proxy to :8080
npm test             # unit tests (vitest)
npm run typecheck
```

## Known limitations

- The dashboard UI, notifications and some log messages are currently in **Polish**. English translation (i18n) is a welcome contribution.
- Paper trading does not model failed transactions or MEV; real results would differ.
- pump.fun has no official API, and its public endpoints may change.
- Free API tiers have tight limits; the bot meters its own usage but data can be delayed.

## Disclaimer

This software is for education and research. It does not trade real funds and provides no investment advice. Use it at your own risk. Respect the terms of service and rate limits of every data provider you use.

## License

[MIT](LICENSE). Third-party dependencies keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
