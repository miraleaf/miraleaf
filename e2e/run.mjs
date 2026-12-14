import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Every browser signs up its own users. Give each suite a fresh server so
// running all three on loopback exercises the normal registration limits.
const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'))
const args = process.argv.slice(2)
const all = args.findIndex((arg, i) => arg === '--browser=all' || (arg === '--browser' && args[i + 1] === 'all'))
const browsers = all < 0 ? [null] : ['chromium', 'firefox', 'webkit']
if (all >= 0) args.splice(all, args[all] === '--browser' ? 2 : 1)

for (const browser of browsers) {
  const env = { ...process.env }
  if (browser) {
    console.log('Running ' + browser + ' with a fresh Miraleaf server')
    env.MIRALEAF_E2E_FRESH = '1'
    delete env.MIRALEAF_DATA_DIR
    if (browser !== 'chromium') delete env.CHROME_PATH
  }
  const run = spawnSync(process.execPath, [cli, 'test', '-c', 'e2e/playwright.config.mjs',
    ...(browser ? ['--browser=' + browser] : []), ...args], { stdio: 'inherit', env })
  if (run.error) throw run.error
  if (run.signal) process.exit(1)
  if (run.status) process.exitCode = run.status
}
