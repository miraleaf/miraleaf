#!/bin/bash
# Pass a booted simulator's UDID. Compile the actual media code with synthetic inputs.
set -eu
cd "$(dirname "$0")/.."
mkdir -p build/media
node build-core.mjs build/media --legacy-capture
xcrun --sdk iphonesimulator swiftc -swift-version 5 \
  -target "$(uname -m)-apple-ios18.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -module-cache-path build/ModuleCache.noindex \
  Miraleaf/Core/{API,Models,Capture,CaptureSync,Theme,WorkspaceStyle,JSON,Collab,TexCore,Research}.swift Miraleaf/Features/Capture/{AudioNote,DocumentInput,Meeting,LiveSpeech}.swift \
  checks/MediaCheck.swift -o build/media/MediaCheck
xcrun simctl spawn "${1:-booted}" "$PWD/build/media/MediaCheck"
