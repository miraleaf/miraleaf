#!/usr/bin/env bash
# Run the same tests and the mock server together. The host needs no browser or Linux node_modules.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package-lock.json').packages['node_modules/@playwright/test'].version")
# Include working-tree edits, but no local server data, credentials, desktop dependencies or test recordings.
COPYFILE_DISABLE=1 tar --format=ustar -cf - --exclude=node_modules --exclude=.DS_Store \
  LICENSE extension/*.{js,mjs,html,css,json} extension/icons extension/_locales \
  package.json package-lock.json vite.config.mjs docs/THIRD_PARTY_NOTICES.md \
  agent lib sdk shared templates web/src web/public web/index.html \
  e2e/*.mjs test/mock-llm.mjs test/helpers.mjs |
  docker run --rm --init -i --shm-size=1g -e CI=1 -w /app \
    "mcr.microsoft.com/playwright:v${version}-noble" \
    sh -ec 'tar -xf - && npm ci --no-fund --no-audit && npm run test:e2e -- "$@"' sh "$@"
