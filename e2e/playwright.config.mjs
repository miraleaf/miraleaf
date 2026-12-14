import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

// Run from the repository root: npm run test:e2e (or npx playwright test -c e2e/playwright.config.mjs).
const root = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs/,
  timeout: 180_000,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:3200',
    viewport: { width: 1600, height: 950 },
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  webServer: {
    command: 'npm run build && node e2e/server.mjs',
    cwd: root,
    url: 'http://127.0.0.1:3200/healthz',
    reuseExistingServer: !process.env.CI && !process.env.MIRALEAF_E2E_FRESH,
    timeout: 120_000,
  },
})
