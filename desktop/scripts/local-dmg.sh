#!/usr/bin/env bash
# Produce a local, ad-hoc signed test image on a Mac without access to disk mounting.
# Keep it outside the paths uploaded by the release workflow.
set -euo pipefail
cd "$(dirname "$0")/.."
arch=${1:-$(node -p 'process.arch')}
case "$arch" in arm64|x64) ;; *) echo 'Expected arm64 or x64' >&2; exit 2 ;; esac
version=$(node -p 'require("./package.json").version')
work=$(mktemp -d "${TMPDIR:-/tmp}/miraleaf-dmg.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
export CSC_IDENTITY_AUTO_DISCOVERY=false
unset CSC_LINK CSC_KEY_PASSWORD APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
npm run dist -- --mac --dir "--$arch" --publish never \
  -c.directories.output="$work/build" -c.mac.sign.identity=- -c.mac.sign.hardenedRuntime=false
app=("$work"/build/mac*/Miraleaf.app)
test "${#app[@]}" -eq 1
codesign --verify --deep --strict "${app[0]}"
mkdir "$work/volume"
mv "${app[0]}" "$work/volume/Miraleaf.app"
ln -s /Applications "$work/volume/Applications"
hdiutil makehybrid -hfs -hfs-volume-name Miraleaf -o "$work/base.dmg" "$work/volume"
hdiutil convert "$work/base.dmg" -format UDZO -o "$work/test.dmg"
hdiutil verify "$work/test.dmg"
mkdir -p dist/local
out="dist/local/Miraleaf-$version-mac-$arch.dmg"
mv "$work/test.dmg" "$out"
echo "Local test build (ad-hoc, not notarized) $out"
