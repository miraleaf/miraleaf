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
[[ $DEPLOY_PORT =~ ^[1-9][0-9]{0,4}$ ]] && (( DEPLOY_PORT <= 65535 )) || { echo "Invalid application port"; exit 1; }
DEPLOY_GATE_PORT=${DEPLOY_GATE_PORT:-$((DEPLOY_PORT + 1))}
DEPLOY_DRAIN_SECONDS=${DEPLOY_DRAIN_SECONDS:-90}
[[ $DEPLOY_GATE_PORT =~ ^[1-9][0-9]{0,4}$ && $DEPLOY_DRAIN_SECONDS =~ ^(0|[1-9][0-9]{0,4})$ ]] &&
  (( DEPLOY_GATE_PORT <= 65535 && DEPLOY_GATE_PORT != DEPLOY_PORT )) || { echo "Invalid gate port or drain time"; exit 1; }
# The folder on the server; its default kept the name from before the project was renamed Miraleaf,
# because docker compose names the data volume after it (an install from then keeps its data).
DEPLOY_DIR=${DEPLOY_DIR:-superleaf}
MODE=${1:-deploy}
[[ $MODE == deploy || $MODE == --rollback ]] || { echo "Expected deploy or --rollback"; exit 1; }

if [ "$MODE" = deploy ] && [ -z "${DEEPSEEK_API_KEY:-}" ] && [ -t 0 ]; then
  read -rsp "DeepSeek API key for the agent (Enter to skip / keep the server's): " DEEPSEEK_API_KEY; echo
fi

SSH=(ssh -i "$DEPLOY_KEY" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 "$DEPLOY_USER@$DEPLOY_HOST")
b64() { printf %s "$1" | base64 | tr -d '\n'; }
REMOTE_ENV="DOMAIN='$DEPLOY_DOMAIN' PORT='$DEPLOY_PORT' DIR='$DEPLOY_DIR' MODE='$MODE' DEEPSEEK_API_KEY='${DEEPSEEK_API_KEY:-}' OR_USER_B64='$(b64 "${OPENREVIEW_USERNAME:-}")' OR_PASS_B64='$(b64 "${OPENREVIEW_PASSWORD:-}")'"

REMOTE_ENV+=" GATE_PORT='$DEPLOY_GATE_PORT' DRAIN_SECONDS='$DEPLOY_DRAIN_SECONDS'"
if [ "$MODE" = deploy ]; then
  cd "$(git rev-parse --show-toplevel)"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || echo "note: uncommitted changes are NOT deployed (git archive HEAD)"
  echo "==> shipping $(git rev-parse --short HEAD) to $DEPLOY_USER@$DEPLOY_HOST:~/$DEPLOY_DIR"
  # The host runs other sites. Report space without pruning their images or caches.
  "${SSH[@]}" 'df -h / | tail -1' </dev/null
  REVISION=$(git rev-parse HEAD)
  UPLOAD="$REVISION-$$-$RANDOM"
  REMOTE_ENV+=" INCOMING='$REVISION' UPLOAD='$UPLOAD'"
  git archive --format=tar "$REVISION" | "${SSH[@]}" "umask 077; mkdir -p ~/$DEPLOY_DIR && cat > ~/$DEPLOY_DIR-$UPLOAD.tar"
fi

"${SSH[@]}" "$REMOTE_ENV bash -s" <<'REMOTE'
set -euo pipefail
say() { printf '\n==> %s\n' "$*"; }
# Commands below must never read the script itself from stdin: sudo -n, </dev/null.
SUDO="sudo -n"; [ "$(id -u)" = 0 ] && SUDO=
DOCKER=docker; docker ps >/dev/null 2>&1 || DOCKER="$SUDO docker"
exec 9>"$HOME/$DIR-deploy.lock"
if [ "$MODE" = deploy ]; then
  archive="$HOME/$DIR-$UPLOAD.tar"
  trap 'rm -f "$archive"' EXIT
fi
flock -n 9 || { echo "Another Miraleaf deployment is running"; exit 75; }
if $DOCKER compose version >/dev/null 2>&1; then DC="$DOCKER compose"; else DC="$SUDO docker-compose"; fi

say "disk: $(df -h / | awk 'NR==2 {print $4}') free"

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
tar -xf "$archive"
printf '%s\n' "$INCOMING" > REVISION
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

# A release image can be verified on this host ahead of the switch. Use it
# only for the exact revision, and never fetch that local tag from a registry.
REV=$(cat REVISION)
OLD=$($DC ps -q superleaf </dev/null)
GATE="miraleaf-gate-$PORT"
IMAGE=ghcr.io/miraleaf/miraleaf:latest
APP_MODE=$(sed -nE 's/^MIRALEAF_MODE=(hosted|selfhost)$/\1/p' .env | tail -1)
APP_MODE=${APP_MODE:-selfhost}
source deploy/rolling.sh
CANDIDATE="miraleaf-local:verified-$REV"
if [[ "$REV" =~ ^[a-f0-9]{7,40}$ ]] && [ "$($DOCKER image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$CANDIDATE" 2>/dev/null || true)" = "$REV" ]; then
  say "checking the locally verified image for $REV"
  $DOCKER image tag "$CANDIDATE" "$IMAGE"
else
  say "building the candidate (first build takes a few minutes)"
  $DC build superleaf </dev/null
fi
VERIFIED_ID=$($DOCKER image inspect -f '{{.Id}}' "$IMAGE")
PULL_ARGS=()
if $DC up --help </dev/null | grep -E -- '--pull[ =]' >/dev/null; then PULL_ARGS=(--pull never); fi
prepare_candidate
if [ -z "$OLD" ]; then
  start_verified
fi
ensure_gate "$($DC ps -q superleaf </dev/null)"
# 首次接入时，先让新旧 Nginx worker 都继续使用原服务。后续更新无需改端口。
BACKEND_PORT=$PORT
PORT=$GATE_PORT

# Shared definitions are installed once; each Miraleaf vhost opts in below.
$SUDO install -m 644 deploy/nginx-security-http.conf /etc/nginx/conf.d/miraleaf-security.conf
$SUDO install -m 644 deploy/nginx-security-server.conf /etc/nginx/snippets/miraleaf-security.conf

if [ -z "$VHOST" ]; then
  say "creating nginx vhost $OWN_VHOST"
  $SUDO tee "$OWN_VHOST" >/dev/null <<NGINX
# created by miraleaf deploy
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 100m;
    include /etc/nginx/snippets/miraleaf-security.conf;
    gzip on;
    gzip_proxied any;
    gzip_min_length 1024;
    gzip_types application/json text/plain;
    location ~* ^/mcp(?:/|\$) { return 404; }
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
  # 已有站点可能还有下载、支付等独立上游。只替换当前应用使用的端口。
  $SUDO sed -i -E "s#proxy_pass http://(127\.0\.0\.1|localhost):$BACKEND_PORT;#proxy_pass http://127.0.0.1:$PORT;#g" "$VHOST"
  $SUDO sed -i -E "s#client_max_body_size [0-9]+[mMkKgG]?;#client_max_body_size 100m;#" "$VHOST"
  grep -q 'location = /mcp' "$VHOST" || $SUDO sed -i -E "0,/location \/ \{/s##location = /mcp { return 404; }\n    location / {#" "$VHOST"
  grep -qi 'proxy_set_header Upgrade' "$VHOST" || echo "WARNING: vhost has no WebSocket upgrade headers; /collab and /events need them (see deploy/nginx.conf)"
  diff -u "$BACKUP_DIR/$(basename "$VHOST")-$STAMP.conf" "$VHOST" || true
  if ! grep -q "proxy_pass http://127.0.0.1:$PORT;" "$VHOST" || ! $SUDO nginx -t; then
    echo "nginx change failed; restoring backup"
    $SUDO cp "$BACKUP_DIR/$(basename "$VHOST")-$STAMP.conf" "$VHOST"
    exit 1
  fi
  if ! $SUDO systemctl reload nginx; then
    $SUDO cp "$BACKUP_DIR/$(basename "$VHOST")-$STAMP.conf" "$VHOST"
    exit 1
  fi
else
  say "nginx vhost already points at Miraleaf: $VHOST"
  grep -q 'ssl_certificate' "$VHOST" || $SUDO certbot --nginx -d "$DOMAIN" --non-interactive --redirect </dev/null || { echo "certbot failed; check DNS and re-run"; exit 2; }
fi

if [ -n "$OLD" ]; then
  curl -fsS --max-time 5 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/healthz" >/dev/null
  say "waiting for existing requests and collaboration connections to finish"
  replace_backend "$OLD"
fi
say "verifying https://$DOMAIN"
sleep 1
curl -fsS --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/healthz"; echo
curl -fsS --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/" | grep -o '<title>[^<]*</title>'
say "done: https://$DOMAIN (revision $(cat REVISION 2>/dev/null)); the first account registered becomes admin"
REMOTE
