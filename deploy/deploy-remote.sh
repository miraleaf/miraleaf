#!/usr/bin/env bash
# Deploy the committed Miraleaf tree to a server that runs Docker, nginx and
# certbot. The container listens on 127.0.0.1:DEPLOY_PORT.
#   - No vhost for DEPLOY_DOMAIN yet: one is created and certbot obtains a
#     certificate (the DNS A record must already point at the server).
#   - A vhost exists: it is backed up and its proxy_pass is switched.
# Other sites on the server are never modified. `--rollback` undoes the nginx change.
#
#   cp deploy/example.deploy.env deploy/myserver.deploy.env   # fill in, git-ignored
#   set -a; . deploy/myserver.deploy.env; set +a
#   bash deploy/deploy-remote.sh            # or: --rollback
#
# Optional: DEEPSEEK_API_KEY, OPENREVIEW_USERNAME and OPENREVIEW_PASSWORD in the
# environment are written to the server's .env (empty values keep what is there).
set -euo pipefail

: "${DEPLOY_HOST:?set DEPLOY_HOST}"
: "${DEPLOY_DOMAIN:?set DEPLOY_DOMAIN}"
DEPLOY_USER=${DEPLOY_USER:-ubuntu}
DEPLOY_KEY=${DEPLOY_KEY:-$HOME/.ssh/id_ed25519}
DEPLOY_PORT=${DEPLOY_PORT:-18090}
# The folder on the server; its default kept the name from before the project was renamed Miraleaf,
# because docker compose names the data volume after it (an install from then keeps its data).
DEPLOY_DIR=${DEPLOY_DIR:-superleaf}
MODE=${1:-deploy}

if [ "$MODE" = deploy ] && [ -z "${DEEPSEEK_API_KEY:-}" ] && [ -t 0 ]; then
  read -rsp "DeepSeek API key for the agent (Enter to skip / keep the server's): " DEEPSEEK_API_KEY; echo
fi

SSH=(ssh -i "$DEPLOY_KEY" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 "$DEPLOY_USER@$DEPLOY_HOST")
b64() { printf %s "$1" | base64 | tr -d '\n'; }
REMOTE_ENV="DOMAIN='$DEPLOY_DOMAIN' PORT='$DEPLOY_PORT' DIR='$DEPLOY_DIR' MODE='$MODE' DEEPSEEK_API_KEY='${DEEPSEEK_API_KEY:-}' OR_USER_B64='$(b64 "${OPENREVIEW_USERNAME:-}")' OR_PASS_B64='$(b64 "${OPENREVIEW_PASSWORD:-}")'"

if [ "$MODE" = deploy ]; then
  cd "$(git rev-parse --show-toplevel)"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || echo "note: uncommitted changes are NOT deployed (git archive HEAD)"
  echo "==> shipping $(git rev-parse --short HEAD) to $DEPLOY_USER@$DEPLOY_HOST:~/$DEPLOY_DIR"
  # A full disk would fail the upload itself: drop untagged (superseded) images first.
  "${SSH[@]}" 'd=docker; docker ps >/dev/null 2>&1 || d="sudo -n docker"; $d image prune -f >/dev/null 2>&1; [ "$(df -Pk / | awk "NR==2 { print int(\$4 / 1048576) }")" -ge 3 ] || $d builder prune -af >/dev/null 2>&1; df -h / | tail -1' </dev/null || true
  git archive --format=tar HEAD | "${SSH[@]}" "mkdir -p ~/$DEPLOY_DIR && tar -x -C ~/$DEPLOY_DIR && git_rev=$(git rev-parse --short HEAD) && echo \$git_rev > ~/$DEPLOY_DIR/REVISION"
fi

"${SSH[@]}" "$REMOTE_ENV bash -s" <<'REMOTE'
set -euo pipefail
say() { printf '\n==> %s\n' "$*"; }
# Commands below must never read the script itself from stdin: sudo -n, </dev/null.
SUDO="sudo -n"; [ "$(id -u)" = 0 ] && SUDO=
DOCKER=docker; docker ps >/dev/null 2>&1 || DOCKER="$SUDO docker"
if $DOCKER compose version >/dev/null 2>&1; then DC="$DOCKER compose"; else DC="$SUDO docker-compose"; fi

# Every rebuild leaves the previous image untagged. Remove untagged images and, if space is
# still short, the build cache. Tagged images and containers of other services are not touched.
free_gb() { df -Pk / | awk 'NR==2 { print int($4 / 1048576) }'; }
say "disk: $(free_gb) GB free"
$DOCKER image prune -f </dev/null >/dev/null 2>&1 || true
if [ "$(free_gb)" -lt 5 ]; then
  say "low disk: clearing the docker build cache"
  $DOCKER builder prune -af </dev/null >/dev/null 2>&1 || true
fi
say "disk after cleanup: $(free_gb) GB free"


# Locate the vhost that serves $DOMAIN exactly (follow symlinks to the real file).
VHOST=""
for candidate in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
  [ -e "$candidate" ] || continue
  if grep -Eq "server_name([^;]*[[:space:]])?${DOMAIN//./\\.}([[:space:]][^;]*)?;" "$candidate"; then VHOST=$(readlink -f "$candidate"); break; fi
done
OWN_VHOST=/etc/nginx/sites-available/$DOMAIN
BACKUP_DIR=~/"$DIR"-nginx-backup
mkdir -p "$BACKUP_DIR"

if [ "$MODE" = --rollback ]; then
  [ -n "$VHOST" ] || { echo "no nginx vhost for $DOMAIN; nothing to roll back"; exit 0; }
  LAST=$(ls -1t "$BACKUP_DIR"/*.conf 2>/dev/null | head -1 || true)
  if [ -n "$LAST" ]; then
    say "restoring $VHOST from $LAST"
    $SUDO cp "$LAST" "$VHOST"
  elif grep -qE '# created by (miraleaf|superleaf) deploy' "$VHOST"; then
    say "removing the vhost this script created: $VHOST"
    $SUDO rm -f "/etc/nginx/sites-enabled/$DOMAIN" "$VHOST"
  else
    echo "no backup and $VHOST was not created by this script; leaving it alone"; exit 1
  fi
  $SUDO nginx -t && $SUDO systemctl reload nginx
  echo "rolled back; Miraleaf container left running (cd ~/$DIR && $DC down to stop it)"
  exit 0
fi

cd ~/"$DIR"
say "host: $(uname -m), $(nproc) CPU, $(free -m | awk '/Mem:/ {print $2" MB RAM, "$7" MB available"}'), disk $(df -h ~ | awk 'NR==2 {print $4" free"}')"

if [ ! -f .env ]; then
  say "writing .env"
  cat > .env <<ENV
MIRALEAF_PUBLIC_URL=https://$DOMAIN
MIRALEAF_TRUST_PROXY=true
SUPERLEAF_HOST_PORT=$PORT
MIRALEAF_REGISTRATION=open
MIRALEAF_AI_BACKEND=auto
MIRALEAF_AI_MODEL=deepseek-flash
DEEPSEEK_API_KEY=$DEEPSEEK_API_KEY
ENV
  chmod 600 .env
else
  # The settings of an install from before the rename are SUPERLEAF_* (still read): whichever name it has is updated.
  sed -i -E "s#^(MIRALEAF|SUPERLEAF)_PUBLIC_URL=.*#\1_PUBLIC_URL=https://$DOMAIN#" .env
  [ -z "$DEEPSEEK_API_KEY" ] || sed -i "s#^DEEPSEEK_API_KEY=.*#DEEPSEEK_API_KEY=$DEEPSEEK_API_KEY#" .env
fi
# docker-compose.yml reads the port under its name from before the rename.
grep -q '^SUPERLEAF_HOST_PORT=' .env || echo "SUPERLEAF_HOST_PORT=$PORT" >> .env
# Optional secrets arrive base64-encoded so any character survives the trip.
setenv() {
  [ -n "$2" ] || return 0
  value=$(printf %s "$2" | base64 -d)
  grep -v "^$1=" .env > .env.next || true
  printf '%s=%s\n' "$1" "$value" >> .env.next
  chmod 600 .env.next && mv .env.next .env
}
setenv OPENREVIEW_USERNAME "${OR_USER_B64:-}"
setenv OPENREVIEW_PASSWORD "${OR_PASS_B64:-}"

if command -v ss >/dev/null && ss -ltn | grep -q "127.0.0.1:$PORT " && ! $DOCKER ps --format '{{.Names}} {{.Ports}}' </dev/null | grep "127.0.0.1:$PORT->" | grep -q superleaf; then
  echo "port $PORT is taken by something else; set DEPLOY_PORT"; exit 1
fi

say "building and starting the container (first build takes a few minutes)"
$DC up -d --build </dev/null

say "waiting for health"
for i in $(seq 1 90); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then echo "healthy after ${i}x2s"; break; fi
  sleep 2
  [ "$i" = 90 ] && { $DC logs --tail 80 </dev/null; echo "container did not become healthy"; exit 1; }
done
curl -fsS "http://127.0.0.1:$PORT/api/config"; echo
$DOCKER image prune -f </dev/null >/dev/null 2>&1 || true
$DC exec -T superleaf sh -c 'node -v' </dev/null

if [ -z "$VHOST" ]; then
  say "creating nginx vhost $OWN_VHOST"
  $SUDO tee "$OWN_VHOST" >/dev/null <<NGINX
# created by miraleaf deploy
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 100m;
    gzip on;
    gzip_proxied any;
    gzip_min_length 1024;
    gzip_types application/json text/plain;
    location = /mcp { return 404; }
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
NGINX
  $SUDO ln -sfn "$OWN_VHOST" "/etc/nginx/sites-enabled/$DOMAIN"
  if ! $SUDO nginx -t; then
    echo "nginx config test failed; removing the new vhost"
    $SUDO rm -f "/etc/nginx/sites-enabled/$DOMAIN" "$OWN_VHOST"; exit 1
  fi
  $SUDO systemctl reload nginx
  say "requesting a TLS certificate for $DOMAIN"
  RESOLVED=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)
  PUBLIC=$(curl -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)
  echo "DNS: $DOMAIN -> ${RESOLVED:-<not resolving>} (this server: ${PUBLIC:-unknown})"
  if [ -z "$RESOLVED" ] || { [ -n "$PUBLIC" ] && [ "$RESOLVED" != "$PUBLIC" ]; }; then
    echo "DNS does not point here yet. Add an A record $DOMAIN -> ${PUBLIC:-this server}, wait for it to resolve, and re-run this script."
    echo "Miraleaf is running and served over plain HTTP on this vhost until then."
    exit 2
  fi
  if ! $SUDO certbot --nginx -d "$DOMAIN" --non-interactive --redirect </dev/null; then
    echo "certbot failed (see above). Fix it and re-run, or run: sudo certbot --nginx -d $DOMAIN"; exit 2
  fi
elif ! grep -q "proxy_pass http://127.0.0.1:$PORT;" "$VHOST"; then
  say "switching nginx: $VHOST"
  STAMP=$(date +%Y%m%d-%H%M%S)
  $SUDO cp "$VHOST" "$BACKUP_DIR/$(basename "$VHOST")-$STAMP.conf"
  echo "backup: $BACKUP_DIR/$(basename "$VHOST")-$STAMP.conf"
  $SUDO sed -i -E "s#proxy_pass http://(127\.0\.0\.1|localhost):[0-9]+;#proxy_pass http://127.0.0.1:$PORT;#g" "$VHOST"
  $SUDO sed -i -E "s#client_max_body_size [0-9]+[mMkKgG]?;#client_max_body_size 100m;#" "$VHOST"
  grep -q 'location = /mcp' "$VHOST" || $SUDO sed -i -E "0,/location \/ \{/s##location = /mcp { return 404; }\n    location / {#" "$VHOST"
  grep -qi 'proxy_set_header Upgrade' "$VHOST" || echo "WARNING: vhost has no WebSocket upgrade headers; /collab and /events need them (see deploy/nginx.conf)"
  diff -u "$BACKUP_DIR/$(basename "$VHOST")-$STAMP.conf" "$VHOST" || true
  if ! grep -q "proxy_pass http://127.0.0.1:$PORT;" "$VHOST" || ! $SUDO nginx -t; then
    echo "nginx change failed; restoring backup"
    $SUDO cp "$BACKUP_DIR/$(basename "$VHOST")-$STAMP.conf" "$VHOST"
    exit 1
  fi
  $SUDO systemctl reload nginx
else
  say "nginx vhost already points at Miraleaf: $VHOST"
  grep -q 'ssl_certificate' "$VHOST" || $SUDO certbot --nginx -d "$DOMAIN" --non-interactive --redirect </dev/null || { echo "certbot failed; check DNS and re-run"; exit 2; }
fi

say "verifying https://$DOMAIN"
sleep 1
curl -fsS --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/healthz"; echo
curl -fsS --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/" | grep -o '<title>[^<]*</title>'
say "done: https://$DOMAIN (revision $(cat REVISION 2>/dev/null)); the first account registered becomes admin"
REMOTE
