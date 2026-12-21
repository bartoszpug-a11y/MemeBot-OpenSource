#!/usr/bin/env bash
# Update the bot to the latest version from git (paper-trading state stays in ./data).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
sudo -u "$(stat -c %U .)" git pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
