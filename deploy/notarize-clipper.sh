#!/usr/bin/env bash
# For direct distribution to Mac users. With --finish, package an existing
# Organizer export or a previously submitted app without submitting it again.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
team=${MIRALEAF_SAFARI_TEAM:?Set the Apple developer team ID}
[[ "$team" =~ ^[A-Z0-9]{10}$ ]] || { echo "Invalid team ID" >&2; exit 1; }
if [[ $# = 0 ]]; then
  profile=${MIRALEAF_NOTARY_PROFILE:?Set the notarytool keychain profile name}
  if ! security find-identity -v -p codesigning | grep -F 'Developer ID Application:' | grep -F "($team)" >/dev/null; then
    echo "No usable Developer ID Application identity for the selected team in Keychain." >&2
    exit 1
  fi
  xcrun notarytool history --keychain-profile "$profile" --output-format json >/dev/null
elif [[ $# != 2 || "$1" != --finish || ! -d "$2/Contents" ]]; then
  echo 'Usage: bash deploy/notarize-clipper.sh [--finish "/path/to/Miraleaf Clipper.app"]' >&2
  exit 2
fi
node extension/build.mjs --zip
version=$(node -p 'require("./extension/dist/manifest.json").version')
mkdir -p extension/safari
out=$(mktemp -d "$PWD/extension/safari/release.XXXXXXXX")
echo "Release directory $out"
if [[ $# = 0 ]]; then
  xcodebuild -quiet -project extension/macos/MiraleafClipper.xcodeproj -scheme 'Miraleaf Clipper' \
    -destination 'generic/platform=macOS' -configuration Release -derivedDataPath "$PWD/extension/safari/release-build" \
    -archivePath "$out/Clipper.xcarchive" MARKETING_VERSION="$version" DEVELOPMENT_TEAM="$team" \
    CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY='Developer ID Application' CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO \
    ENABLE_HARDENED_RUNTIME=YES OTHER_CODE_SIGN_FLAGS=--timestamp archive
  app="$out/Clipper.xcarchive/Products/Applications/Miraleaf Clipper.app"
else
  app="$out/Miraleaf Clipper.app"
  ditto "$2" "$app"
fi
ext="$app/Contents/PlugIns/Miraleaf Clipper Extension.appex"
for bundle in "$app" "$ext"; do
  id=com.lunemira.miraleaf.clipper
  if [[ "$bundle" = "$ext" ]]; then id+=.Extension; fi
  codesign --verify --deep --strict -R="anchor apple generic and identifier \"$id\" and certificate leaf[subject.OU] = \"$team\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists" "$bundle"
  codesign -dvv "$bundle" 2>&1 | grep '^Timestamp='
  [[ "$(plutil -extract CFBundleShortVersionString raw "$bundle/Contents/Info.plist")" = "$version" ]]
done
diff -qr extension/dist "$ext/Contents/Resources"
if [[ $# = 0 ]]; then
  ditto -c -k --keepParent "$app" "$out/submission.zip"
  xcrun notarytool submit "$out/submission.zip" --keychain-profile "$profile" --wait --output-format json | tee "$out/notary.json"
  [[ "$(plutil -extract status raw "$out/notary.json")" = Accepted ]] || { echo 'Notarization failed.' >&2; exit 1; }
fi
if [[ ! -f "$app/Contents/CodeResources" ]]; then xcrun stapler staple "$app"; fi
xcrun stapler validate "$app"
spctl --assess --type execute "$app"
final="$out/Miraleaf-Clipper-Safari-$version-notarized.zip"
ditto -c -k --keepParent "$app" "$final"
echo "$final"
