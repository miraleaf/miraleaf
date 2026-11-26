#!/bin/sh
# Builds the app for the simulator into ios/build (what the scratch checks install).
cd "$(dirname "$0")" && xcodebuild -project Miraleaf.xcodeproj -scheme Miraleaf -configuration Debug -destination 'platform=iOS Simulator,name=iPhone 18 Pro' -derivedDataPath build CODE_SIGNING_ALLOWED=NO build 2>&1 | grep -E "error:|BUILD (SUCCEEDED|FAILED)" | sed -E 's#/Users/[^ ]*/ios/Miraleaf/##' | sort -u | head -40
