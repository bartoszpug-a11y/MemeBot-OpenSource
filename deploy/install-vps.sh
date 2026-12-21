#!/usr/bin/env bash
# Install MemeBot-OpenSource on a fresh Ubuntu 22.04/24.04 VPS (run as root or with sudo).
# Usage:
#   git clone <your-fork-url> /opt/memebot
#   sudo bash /opt/memebot/deploy/install-vps.sh
# The script is idempotent: it is safe to run again, e.g. after an update.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
echo "==> App directory: $APP_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker"
  apt-get update
  apt-get install -y ca-certificates curl
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

if [ ! -f .env ]; then
  cp .env.example .env
  PASS="$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 24 || true)"
  sed -i "s/^DASHBOARD_PASSWORD=.*/DASHBOARD_PASSWORD=${PASS}/" .env
  echo "==> Created .env with a random dashboard password: ${PASS}"
  echo "    (add optional keys with: nano $APP_DIR/.env)"
fi
chmod 600 .env
mkdir -p data
chown 1000:1000 data   # the 'node' user inside the container

echo "==> Building and starting the container"
docker compose up -d --build
sleep 5
docker compose ps
echo
echo "==> Done. The dashboard listens on 127.0.0.1:8080 on this server."
echo "    From your computer via SSH tunnel:  ssh -L 8080:127.0.0.1:8080 user@SERVER_IP  ->  http://localhost:8080"
echo "    Logs:     docker compose logs -f"
echo "    Restart:  docker compose restart"
echo
cat <<'CADDY'
----- Optional: HTTPS with your own domain -----
apt-get install -y caddy
# /etc/caddy/Caddyfile:
bot.example.com {
    reverse_proxy 127.0.0.1:8080
}
systemctl reload caddy
# Point the domain's DNS A record to this server. Caddy obtains a Let's Encrypt certificate automatically.
# Keep DASHBOARD_PASSWORD set in .env!
CADDY
