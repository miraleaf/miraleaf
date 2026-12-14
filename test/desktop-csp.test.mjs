import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { boot } from './helpers.mjs'

// The desktop app shows its compiled PDF and the Visual page's fragments by fetching them from its own schemes
// (desktop/main.mjs). The page's content policy must let it, or the PDF pane only says "Failed to fetch".
test('content policy: the page may fetch from the desktop app\'s build and library schemes', async () => {
  const app = await boot()
  try {
    // The app's policy is set on every route it answers; /api/config needs no web build (without one, / is Express's 404 page).
    const response = await fetch(`${app.base}/api/config`)
    const policy = response.headers.get('content-security-policy') ?? ''
    const connect = policy.split(';').map(part => part.trim()).find(part => part.startsWith('connect-src'))?.split(/\s+/) ?? []
    const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8')
    const schemes = [...main.matchAll(/^const (?:SCHEME|LIBRARY_SCHEME) = '([a-z-]+)'/gm)].map(match => match[1])
    assert.deepEqual(schemes.sort(), ['miraleaf-build', 'miraleaf-library'])
    for (const scheme of [...schemes, 'superleaf-build']) assert.ok(connect.includes(`${scheme}:`), `connect-src allows ${scheme}: (${connect.join(' ')})`)
  } finally {
    await app.close()
  }
})
