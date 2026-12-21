# Contributing to MemeBot-OpenSource

Thanks for your interest! Bug reports, docs fixes, new data sources, better strategies and tests are all welcome.

## Ground rules

- **Paper trading only.** Pull requests that add wallets, private-key handling, transaction signing or swap execution will not be accepted. The `paperOnly` test enforces this.
- **Never commit secrets.** Keep API keys in `.env` (git-ignored). Use placeholders like `YOUR_KEY` in docs and tests. If you accidentally commit a secret, rotate it immediately and tell the maintainers.
- **Don't invent data.** If a source does not return a value, report it as unknown rather than guessing. The security engine and BOT 1 rely on this.
- **Respect data providers.** Stay within free-tier rate limits, cache where possible, and follow each provider's terms of service.

## Getting started

```bash
git clone <your-fork-url> memebot && cd memebot
cp .env.example .env
npm run install:all
npm run build
npm run dev                  # server with reload
npm --prefix web run dev     # dashboard with hot reload, proxies /api and /ws to :8080
```

## Before opening a pull request

```bash
npm run typecheck
npm test
npm --prefix web run build
```

- Add or update unit tests for logic changes (rules, scoring, broker, engine).
- Keep pure decision logic in `trading/rules.ts` or `trading/bot1.ts` so it stays testable.
- New data source: add a client in `server/src/sources/`, register it in `infra/integrationCatalog.ts` (status, usage, self-test), document any new variable in `.env.example` and `docs/CONFIGURATION.md`.
- API changes: update `server/src/core/types.ts`, `web/src/types.ts` and `docs/API.md`.
- Keep pull requests focused; one feature or fix per PR.

## Commit and PR style

- Write clear commit messages in English, in the imperative mood ("Add Birdeye budget meter").
- Describe what changed and how you tested it in the PR description.
- Include screenshots for UI changes.

## Good first issues

- Translate the dashboard and notifications to English (i18n with Polish kept as a second language).
- More unit tests for the security engine with recorded fixtures.
- Additional chains or DEX data sources.

## Code of conduct

Be respectful and constructive. Harassment or discrimination of any kind is not tolerated. Maintainers may remove comments, commits or contributors that break this rule.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
