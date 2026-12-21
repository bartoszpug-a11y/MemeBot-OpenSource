#!/bin/sh
# Container entrypoint. Without TS_AUTHKEY it just starts the bot (same as before).
# With TS_AUTHKEY it also joins your Tailscale network and publishes the dashboard privately over HTTPS:
#   https://<TS_HOSTNAME>.<tailnet>.ts.net  (visible only to devices logged in to your tailnet, e.g. your iPhone).
# Traffic path:  iPhone --WireGuard--> tailscaled :443 (TLS, ts.net Let's Encrypt cert) --HTTP--> 127.0.0.1:$INTERNAL_PORT (bot)
# Funnel (public internet access) is never enabled here.
# Docs: https://tailscale.com/docs/concepts/userspace-networking , https://tailscale.com/docs/reference/tailscale-cli/serve ,
#       https://tailscale.com/docs/features/ephemeral-nodes , https://tailscale.com/docs/how-to/set-up-https-certificates
set -u

SOCK=/tmp/tailscaled.sock
TS="tailscale --socket=$SOCK"
TSDIR=/tmp/tailscale
CERTDIR=$TSDIR/certs
PROXY_PORT=1056
DIAG="node ${TSDIAG:-/app/server/scripts/tsdiag.mjs}"
WANT="${TS_HOSTNAME:-memebot}"

log() { echo "[tailscale] $*"; }

ts_dns() { $TS status --json 2>/dev/null | $DIAG dnsname 2>/dev/null; }

# Tailscale/HTTPS status for the app (shown in diagnostics of the state snapshot; no keys, no certificate data).
STATUS=/tmp/ts-status.env
status() { k="$1"; shift; grep -v "^$k=" "$STATUS" 2>/dev/null > "$STATUS.tmp"; printf '%s=%s\n' "$k" "$(echo "$*" | tr '\n' ' ' | cut -c1-400)" >> "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"; }

# Fetch (or reuse cached) ts.net certificate and log its details or the exact ACME/TLS error.
prefetch_cert() {
  d="$1"
  mkdir -p "$TSDIR/out"
  if timeout 120 $TS cert --cert-file="$TSDIR/out/$d.crt" --key-file="$TSDIR/out/$d.key" "$d" >/tmp/tailscale-cert.log 2>&1; then
    info=$($DIAG cert-info "$TSDIR/out/$d.crt")
    log "certyfikat TLS OK: $info"
    status cert "OK $d $info"
    return 0
  fi
  status cert "BŁĄD $d: $(grep -v '^$' /tmp/tailscale-cert.log | tail -3)"
  log "BŁĄD certyfikatu TLS dla $d:"
  sed 's/^/[tailscale]   /' /tmp/tailscale-cert.log
  if grep -qiE 'unknown authority|x509' /tmp/tailscale-cert.log; then
    log "=> tailscaled nie ufa CA Let's Encrypt: sprawdź magazyn CA (${SSL_CERT_FILE:-/etc/ssl/certs/ca-certificates.crt}, pakiet ca-certificates)."
  elif grep -qiE 'rateLimited|too many certificates|rate limit' /tmp/tailscale-cert.log; then
    log "=> Let's Encrypt limit duplikatów (5 certyfikatów na 7 dni dla tej samej nazwy). Odczekaj albo ustaw w Render inną nazwę TS_HOSTNAME."
  elif grep -qiE 'not enabled|HTTPS.*disabled|feature' /tmp/tailscale-cert.log; then
    log "=> Włącz MagicDNS i HTTPS Certificates: https://login.tailscale.com/admin/dns"
  fi
  return 1
}

start_serve() {
  # Reset first so a stale config for an old hostname (e.g. memebot-1) cannot answer TLS for the wrong name.
  $TS serve reset >/dev/null 2>&1 || true
  if $TS serve --bg --yes --https=443 "$TARGET" >/tmp/tailscale-serve.log 2>&1; then
    log "serve: https://$1:443 -> $TARGET"
  else
    log "BŁĄD tailscale serve:"
    sed 's/^/[tailscale]   /' /tmp/tailscale-serve.log
  fi
  if $TS serve status --json 2>/dev/null | grep -qF "\"$1:443\""; then
    log "serve OK: konfiguracja HTTPS istnieje dla $1:443"
    status serve "OK $1:443"
  else
    log "BŁĄD: brak wpisu $1:443 w konfiguracji serve"
  fi
  log "tailscale serve status:"
  $TS serve status 2>&1 | sed 's/^/[tailscale]   /'
  # Funnel must stay off (dashboard private to your tailnet).
  if $TS serve status --json 2>/dev/null | grep -q '"AllowFunnel"'; then
    log "UWAGA: wykryto Funnel – wyłączam."; $TS funnel reset >/dev/null 2>&1 || true
  fi
}

self_check() {
  r=$($DIAG tls-check "$1" "$PROXY_PORT" 2>&1) || { sleep 15; r=$($DIAG tls-check "$1" "$PROXY_PORT" 2>&1); }
  log "test TLS https://$1/api/health: $r"
  status tls "$1: $r"
}

setup_name() {
  DNS=$(ts_dns)
  [ -n "$DNS" ] || { log "brak nazwy DNS (MagicDNS wyłączony?) – włącz MagicDNS: https://login.tailscale.com/admin/dns"; return 1; }
  CERT_OK=1
  prefetch_cert "$DNS" || CERT_OK=0
  start_serve "$DNS"
  if [ "$CERT_OK" = "0" ]; then
    # Without a certificate HTTPS cannot work (e.g. Let's Encrypt limit of 5 certificates per name per week,
    # every redeploy of an ephemeral container needs a new one). Keep the app reachable inside the tailnet
    # over plain HTTP: traffic is still end-to-end encrypted by WireGuard, Funnel stays off.
    if $TS serve --bg --yes --http=80 "$TARGET" >>/tmp/tailscale-serve.log 2>&1; then
      log "TYMCZASOWO: brak certyfikatu – aplikacja dostępna w sieci Tailscale pod http://$DNS (ruch szyfruje WireGuard)"
      status fallback "http://$DNS"
    fi
  fi
  sleep 2
  self_check "$DNS"
  log "Dashboard (tylko w Twojej sieci Tailscale): https://$DNS"
}

# After a Render redeploy the new container joins while the old one still runs, so Tailscale names it memebot-1.
# The old container logs out on shutdown (frees the name); with TS_API_KEY a stale holder is also deleted via the API.
# Then re-request the wanted name (hostname toggle makes control re-evaluate it).
try_reclaim() {
  self=$($TS status --json 2>/dev/null | $DIAG self-id 2>/dev/null)
  [ -n "${TS_API_KEY:-}" ] && log "API Tailscale: $($DIAG free-name "$WANT" "$self")"
  $TS set --hostname="$WANT-tmp" >/dev/null 2>&1; sleep 3
  $TS set --hostname="$WANT" >/dev/null 2>&1; sleep 5
  cur=$(ts_dns)
  [ "${cur%%.*}" = "$WANT" ]
}

# Serve config is keyed by "<MagicDNS name>:443". If the device name changes (rename in the admin console,
# name reclaimed after a redeploy) or the config is lost, TLS fails with "no webserver configured for name/port".
# This watcher re-applies serve for the CURRENT name whenever that key is missing, for the container's lifetime.
serve_watch() {
  n=0; warned=0
  while :; do
    sleep 20; n=$((n + 1))
    cur=$(ts_dns)
    [ -z "$cur" ] && continue
    if [ "${cur%%.*}" != "$WANT" ] && [ "$n" -le 90 ] && [ $((n % 3)) -eq 0 ]; then
      if try_reclaim; then cur=$(ts_dns); log "nazwa odzyskana: $cur"; fi
    fi
    if [ "${cur%%.*}" != "$WANT" ] && [ "$n" -eq 91 ] && [ "$warned" -eq 0 ]; then
      warned=1
      log "UWAGA: urządzenie nadal ma nazwę $cur. Zmień ją w https://login.tailscale.com/admin/machines na $WANT (serve odświeży się samo) albo używaj adresu https://$cur"
    fi
    status dns "$cur"
    status at "$(date -u +%FT%TZ)"
    if ! $TS serve status --json 2>/dev/null | grep -qF "\"$cur:443\""; then
      log "brak konfiguracji HTTPS dla $cur:443 (zmiana nazwy lub restart) – odświeżam tailscale serve"
      setup_name
    fi
  done
}

APP_PID=""
shutdown() {
  log "zatrzymywanie..."
  [ -n "$APP_PID" ] && kill -TERM "$APP_PID" 2>/dev/null && wait "$APP_PID"
  # Remove the node right away so the next deploy gets the same hostname.
  [ -n "${TS_AUTHKEY:-}" ] && timeout 10 $TS logout >/dev/null 2>&1
  exit 0
}

if [ -n "${TS_AUTHKEY:-}" ]; then
  # Dashboard private by default when Tailscale is on: public port answers /api/health only.
  export TAILNET_ONLY="${TAILNET_ONLY:-1}"
  export INTERNAL_PORT="${INTERNAL_PORT:-8081}"
  if [ "$TAILNET_ONLY" = "1" ]; then TARGET="http://127.0.0.1:$INTERNAL_PORT"; else TARGET="http://127.0.0.1:${PORT:-8080}"; fi
  mkdir -p "$CERTDIR" && chmod 700 "$TSDIR" "$CERTDIR"
  log "wersja: $(tailscale version 2>/dev/null | head -1)"
  log "magazyn CA / Let's Encrypt: $($DIAG ca-check 2>&1)"

  # Userspace networking: no /dev/net/tun or root needed (Render, Docker without NET_ADMIN).
  # --state=mem: => ephemeral node (removed when the container stops); --statedir keeps TLS certs (certs/ subdir) locally only.
  # Only cert/TLS/serve/error lines of tailscaled go to the Render log; the full log stays in /tmp/tailscaled.log.
  ( tailscaled --tun=userspace-networking --state=mem: --statedir="$TSDIR" --socket="$SOCK" \
      --outbound-http-proxy-listen=127.0.0.1:$PROXY_PORT 2>&1 \
    | tee /tmp/tailscaled.log \
    | grep --line-buffered -iE 'cert|acme|tls|serve|funnel|https|error|fail|denied' \
    | grep --line-buffered -vE 'magicsock|derphttp|netcheck|portmapper' \
    | sed -u 's/^/[tailscaled] /' ) &

  i=0
  until [ -S "$SOCK" ] || [ "$i" -ge 20 ]; do sleep 0.5; i=$((i + 1)); done

  i=0
  until $TS up --auth-key="$TS_AUTHKEY" --hostname="$WANT" >/tmp/tailscale-up.log 2>&1; do
    i=$((i + 1))
    if [ "$i" -ge 10 ]; then
      echo "[entrypoint] Tailscale: nie udało się połączyć (sprawdź TS_AUTHKEY). Bot startuje bez Tailscale." >&2
      sed 's/tskey-[A-Za-z0-9_-]*/tskey-***/g' /tmp/tailscale-up.log >&2 || true
      break
    fi
    sleep 3
  done

  if [ "$i" -lt 10 ]; then
    TS_OK=1
    DNS=$(ts_dns)
    if [ "${DNS%%.*}" != "$WANT" ]; then
      log "UWAGA: otrzymano nazwę $DNS zamiast $WANT (stary węzeł wciąż ją trzyma). Odzyskuję nazwę..."
      if try_reclaim; then log "nazwa odzyskana: $(ts_dns)"; else log "nazwa nadal zajęta – ponowię w tle"; fi
    fi
  else
    TS_OK=0
    # Tailscale failed: expose the dashboard publicly only if it is password-protected.
    if [ -n "${DASHBOARD_PASSWORD:-}" ]; then export TAILNET_ONLY=0; fi
  fi
fi

trap shutdown TERM INT
node --import tsx src/index.ts &
APP_PID=$!

if [ "${TS_OK:-0}" = "1" ]; then
  # Wait until the bot listens internally, then configure HTTPS and run the end-to-end TLS check.
  i=0
  until node -e "fetch('$TARGET/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null || [ "$i" -ge 240 ]; do
    sleep 1; i=$((i + 1))
  done
  [ "$i" -ge 240 ] && log "UWAGA: aplikacja nie odpowiada na $TARGET po 240 s"
  setup_name
  serve_watch &
fi

wait "$APP_PID"
code=$?
[ -n "${TS_AUTHKEY:-}" ] && timeout 10 $TS logout >/dev/null 2>&1
exit $code
