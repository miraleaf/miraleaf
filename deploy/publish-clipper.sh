#!/usr/bin/env bash
# Source the deploy environment before running. An optional argument must be
# the Developer ID signed, notarized, stapled Safari ZIP (verified locally).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
: "${DEPLOY_HOST:?set DEPLOY_HOST}" "${DEPLOY_DOMAIN:?set DEPLOY_DOMAIN}"
web="${DEPLOY_DOWNLOAD_DIR:-/var/www/superleaf-download}"
[[ "$web" =~ ^/var/www/[a-zA-Z0-9_-]+$ && "$DEPLOY_DOMAIN" =~ ^[a-zA-Z0-9.-]+$ ]]
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
node deploy/clipper-release.mjs "$stage" "$@"
sshcmd=(ssh -i "${DEPLOY_KEY:-$HOME/.ssh/id_ed25519}" -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=15 "${DEPLOY_USER:-ubuntu}@$DEPLOY_HOST")
remote=$("${sshcmd[@]}" 'umask 077; mktemp -d "$HOME/miraleaf-clipper.XXXXXXXX"')
[[ "$remote" =~ ^/[a-zA-Z0-9_./-]+/miraleaf-clipper\.[a-zA-Z0-9]+$ ]]
COPYFILE_DISABLE=1 tar --format=ustar -cf - -C "$stage" index.html clipper | "${sshcmd[@]}" "tar -xf - -C '$remote'"
"${sshcmd[@]}" "DOMAIN='$DEPLOY_DOMAIN' WEB='$web' STAGE='$remote' bash -s" <<'REMOTE'
set -euo pipefail
cd "$STAGE"
exec 9>"$HOME/.miraleaf-clipper-publish.lock"
flock -n 9
(cd clipper && sha256sum -c SHA256SUMS)
[ -f "$WEB/manifest.json" ] && [ -f "$WEB/index.html" ] || exit 1
if [ -f "$WEB/clipper/Miraleaf-Clipper-Safari.zip" ] && [ ! -f clipper/Miraleaf-Clipper-Safari.zip ]; then
  echo "Include the notarized Mac build to replace an existing Safari release" >&2; exit 1
fi
site=$(readlink -f "/etc/nginx/sites-enabled/$DOMAIN")
grep -Fq "server_name $DOMAIN;" "$site"
grep -Fq "alias $WEB/;" "$site"
mkdir previous
cp -p "$WEB/index.html" previous/
cp -p "$site" previous/site.conf
if [ -d "$WEB/clipper" ]; then cp -a "$WEB/clipper" previous/; fi
changed=0
page=0
restore() {
  set +e
  if [ "$page" = 1 ]; then cp previous/index.html "$WEB/index.html"; fi
  if [ "$changed" = 1 ] && cmp -s next.conf "$site"; then
    sudo -n cp previous/site.conf "$site"; sudo -n nginx -t && sudo -n systemctl reload nginx
  fi
  for asset in clipper/*.zip clipper/SHA256SUMS clipper/release.json; do
    rm -f "$WEB/$asset.tmp.$$"
    if [ -f "previous/$asset" ]; then cp -p "previous/$asset" "$WEB/$asset"
    elif cmp -s "$asset" "$WEB/$asset"; then rm -f "$WEB/$asset"; fi
  done
  echo "Clipper deployment failed. Backup $STAGE/previous" >&2
}
trap restore EXIT
mkdir -p "$WEB/clipper"
publish() {
  install -m 0644 "$1" "$WEB/$1.tmp.$$"
  mv -f "$WEB/$1.tmp.$$" "$WEB/$1"
}
for asset in clipper/*.zip clipper/SHA256SUMS clipper/release.json; do publish "$asset"; done
if ! grep -Fq 'location = /miraleaf-clipper.zip {' "$site"; then
  awk -v dir="$WEB" '!added && /^[[:space:]]*location \/download\/ \{/ {
    print "    location = /miraleaf-clipper.zip {"
    print "        alias " dir "/clipper/miraleaf-clipper.zip;"
    print "        default_type application/zip;"
    print "        add_header Cache-Control \"no-cache\";"
    print "        add_header Content-Disposition \"attachment; filename=miraleaf-clipper.zip\";"
    print "        add_header X-Content-Type-Options nosniff;"
    print "    }"; added=1
  } {print} END { if (!added) exit 1 }' previous/site.conf > next.conf
  cmp previous/site.conf "$site"
  changed=1
  sudo -n cp next.conf "$site"
  sudo -n nginx -t
  sudo -n systemctl reload nginx
fi
cmp previous/index.html "$WEB/index.html"
for i in 1 2 3 4; do
  if curl -fsS --max-time 8 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/miraleaf-clipper.zip" -o fetch.zip && cmp -s fetch.zip clipper/miraleaf-clipper.zip; then break; fi
  sleep 1
done
cmp fetch.zip clipper/miraleaf-clipper.zip
for asset in clipper/*.zip clipper/SHA256SUMS clipper/release.json; do
  curl -fsS --max-time 15 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/download/$asset" -o fetch.asset
  cmp "$asset" fetch.asset
done
cmp previous/index.html "$WEB/index.html"
page=1
publish index.html
curl -fsS --max-time 10 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/download/" -o fetch.html
cmp index.html fetch.html
trap - EXIT
echo "Published. Backup $STAGE/previous"
REMOTE
curl -fsS --retry 2 --max-time 35 "https://$DEPLOY_DOMAIN/miraleaf-clipper.zip" -o "$stage/verified.zip"
cmp "$stage/clipper/miraleaf-clipper.zip" "$stage/verified.zip"
printf 'Verified https://%s/download/#clipper\n' "$DEPLOY_DOMAIN"
