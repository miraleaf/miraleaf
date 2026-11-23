import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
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
    url: 'http://127.0.0.1:3200/healthz',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
