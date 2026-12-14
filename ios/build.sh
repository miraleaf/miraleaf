#!/bin/sh
# Build for any installed iPhone or iPad simulator. Keep the original exit
# status even when Xcode reports the failure before compiling the first file.
set -eu
cd "$(dirname "$0")"
node build-core.mjs
mkdir -p build
log=build/simulator-build.log
xcodebuild -project Miraleaf.xcodeproj -scheme Miraleaf -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO build >"$log" 2>&1 || {
    status=$?
    tail -40 "$log" >&2
    echo "Full Xcode log: $PWD/$log" >&2
    exit "$status"
  }

app=build/Build/Products/Debug-iphonesimulator/Miraleaf.app
for file in Miraleaf Info.plist core.js prelude.js; do
  if [ ! -s "$app/$file" ]; then
    echo "Missing simulator build output: $app/$file" >&2
    exit 1
  fi
done
echo "Built $PWD/$app"
