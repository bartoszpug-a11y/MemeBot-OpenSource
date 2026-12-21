# Security Policy

## Supported versions

Only the latest release on the default branch receives security fixes.

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Use GitHub's private reporting instead: open the repository's **Security** tab and choose **Report a vulnerability**. Include steps to reproduce, the affected version or commit, and the impact you expect. We aim to acknowledge reports within 7 days and to publish a fix or mitigation as soon as practical. Reporters are credited unless they ask otherwise.

## Security model

- **No funds at risk by design.** MemeBot is a paper-trading simulator. It contains no wallet, private-key handling, transaction signing or swap execution, and a CI test (`server/test/paperOnly.test.ts`) blocks such code.
- **Secrets stay local.** API keys are read from environment variables only. `.env` is git-ignored, and secrets are redacted from logs and from the integration report. State snapshots never include secrets.
- **Dashboard access.** The server binds to `127.0.0.1` by default and Docker publishes the port on localhost only. If you expose the dashboard, set a strong `DASHBOARD_PASSWORD` and use HTTPS (Tailscale or a reverse proxy).

## Hardening checklist for operators

- Set a long random `DASHBOARD_PASSWORD` (the VPS install script does this for you).
- Prefer private access (SSH tunnel or Tailscale) over a public domain.
- Use free or limited API keys, and set spending limits on any paid API (X, Anthropic).
- For GitHub state backup, use a fine-grained token restricted to one private repository with `Contents: Read and write` only.
- Keep the host and Docker image updated (`deploy/update.sh`).

## Known limitations

- The dashboard token is derived deterministically from the password and does not expire. Change the password to revoke all sessions.
- Data from third-party APIs is untrusted input. Token names and metadata are rendered as text by React, but report anything that looks like an injection path.

## Out of scope

- Losses from using the bot's signals for real trading. The software is provided as is, without warranty.
- Vulnerabilities in third-party APIs or services the bot reads from.
