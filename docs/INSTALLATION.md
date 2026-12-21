# Installation

MemeBot runs anywhere Node.js 22 or Docker runs. It needs no API keys to start.

## 1. Local (Node.js)

```bash
git clone <your-fork-url> memebot && cd memebot
cp .env.example .env
npm run install:all      # installs server and dashboard dependencies (npm ci)
npm run build            # builds the dashboard into web/dist
npm start                # http://localhost:8080
```

`better-sqlite3` ships prebuilt binaries for common platforms. If your platform needs a source build, install Python 3, `make` and a C++ compiler first.

By default the server listens on `127.0.0.1`, so only your own machine can open the dashboard.

## 2. Docker (recommended for 24/7)

```bash
cp .env.example .env
docker compose up -d --build
docker compose logs -f
```

- The dashboard is published on `127.0.0.1:8080` only.
- State is stored in `./data/bot.sqlite` and survives restarts and rebuilds.
- `restart: unless-stopped` plus a healthcheck restarts the bot after crashes and reboots.
- The image builds on amd64 and arm64.

## 3. VPS

On a fresh Ubuntu 22.04 or 24.04 server (1 vCPU and 1 GB RAM is enough):

```bash
git clone <your-fork-url> /opt/memebot
sudo bash /opt/memebot/deploy/install-vps.sh
```

The script installs Docker, creates `.env` with a random `DASHBOARD_PASSWORD`, and starts the container. Update later with `bash deploy/update.sh`.

### Without Docker

- **PM2**: `npm i -g pm2 && pm2 start ecosystem.config.cjs && pm2 save && pm2 startup`
- **systemd**: copy `deploy/memecoin-bot.service` to `/etc/systemd/system/`, adjust paths and user, then `sudo systemctl enable --now memecoin-bot`.

## 4. Remote access to the dashboard

Never expose the dashboard to the internet without `DASHBOARD_PASSWORD`. Pick one of:

1. **SSH tunnel** (simplest): `ssh -L 8080:127.0.0.1:8080 user@SERVER_IP`, then open http://localhost:8080.
2. **Tailscale on the host**: install Tailscale on the server and run `sudo tailscale serve --bg 8080`. The dashboard is then reachable only from devices in your tailnet.
3. **Tailscale inside the container**: set `TS_AUTHKEY` (reusable, ephemeral key) in `.env`. The container joins your tailnet and serves the dashboard at `https://<TS_HOSTNAME>.<your-tailnet>.ts.net`. Enable MagicDNS and HTTPS certificates in the Tailscale admin console. With `TAILNET_ONLY=1` (the default when `TS_AUTHKEY` is set) the public port answers only `/api/health`.
4. **Reverse proxy with HTTPS** (own domain): for example Caddy with `reverse_proxy 127.0.0.1:8080`. The install script prints a sample config.

## 5. Install as a phone app (PWA)

Open the dashboard over HTTPS (Tailscale or your domain), then in Safari choose **Share, Add to Home Screen** (or "Install app" in Chrome on Android). Enable push notifications in **Settings** inside the app.

## 6. Hosts with an ephemeral disk

Free container hosts often wipe the disk on every deploy. Set `STATE_GITHUB_TOKEN`, `STATE_GITHUB_REPO` and `STATE_GITHUB_BRANCH` to snapshot state into a branch of **your own private** repository (fine-grained token, that one repository, `Contents: Read and write`). Optionally set `KEEPALIVE_URL` so the host does not put the app to sleep. On a normal VPS leave these empty.

## Verify

- `curl http://127.0.0.1:8080/api/health` returns `{"ok":true,...}`.
- The **Settings** page has an integration self-test that checks every configured data source with its cheapest call.
