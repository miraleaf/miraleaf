import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { readConfig, withLegacyNames } from '../lib/config.mjs'
import { openStore } from '../lib/store.mjs'
import { boot, client } from './helpers.mjs'

// The project was called Superleaf before it was renamed Miraleaf. What installs from then have keeps working.

test('settings: an old SUPERLEAF_* name counts where the MIRALEAF_* one is not set', () => {
  const config = readConfig({ SUPERLEAF_PUBLIC_URL: 'https://old.example', SUPERLEAF_REGISTRATION: 'invite', MIRALEAF_REGISTRATION: 'closed', SUPERLEAF_SITE_NAME: 'Old name' })
  assert.deepEqual([config.publicUrl, config.registration, config.siteName], ['https://old.example', 'closed', 'Old name'])
  assert.equal(config.env.MIRALEAF_PUBLIC_URL, 'https://old.example', 'plugins read the same names')
  assert.deepEqual(withLegacyNames({ SUPERLEAF_X: '1', MIRALEAF_Y: '2' }), { SUPERLEAF_X: '1', MIRALEAF_X: '1', MIRALEAF_Y: '2' })
})

test('storage: a data folder from before the rename keeps its database file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-rename-'))
  try {
    const old = openStore(dir)
    old.addUser({ email: 'kept@example.com', name: 'Kept' })
    old.close()
    fs.renameSync(path.join(dir, 'miraleaf.sqlite'), path.join(dir, 'superleaf.sqlite'))
    for (const suffix of ['-wal', '-shm']) if (fs.existsSync(path.join(dir, `miraleaf.sqlite${suffix}`))) fs.renameSync(path.join(dir, `miraleaf.sqlite${suffix}`), path.join(dir, `superleaf.sqlite${suffix}`))
    const reopened = openStore(dir)
    assert.equal(reopened.get('SELECT name FROM users WHERE email=?', 'kept@example.com')?.name, 'Kept')
    reopened.close()
    assert.equal(fs.existsSync(path.join(dir, 'miraleaf.sqlite')), false, 'no second, empty database is made beside it')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('sign-in: the old session cookie and an old sl_ token still work; the old SDK address redirects', async () => {
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('rename@example.com', 'Rename')
    const userId = app.sql.get("SELECT id FROM users WHERE email='rename@example.com'").id
    const sha = value => createHash('sha256').update(value).digest('hex')

    // A session that a browser holds under the old cookie name.
    const session = randomBytes(24).toString('base64url')
    app.sql.run('INSERT INTO sessions (hash,user_id,csrf,expires) VALUES (?,?,?,?)', sha(session), userId, 'csrf-old', Date.now() + 86400_000)
    const me = await fetch(`${app.base}/api/me`, { headers: { cookie: `superleaf_session=${session}` } }).then(response => response.json())
    assert.equal(me.user?.email, 'rename@example.com')
    const out = await fetch(`${app.base}/api/auth/logout`, { method: 'POST', headers: { cookie: `superleaf_session=${session}`, 'x-csrf-token': 'csrf-old' } })
    assert.equal(out.status, 200)
    assert.ok(out.headers.getSetCookie().some(line => line.startsWith('superleaf_session=;')), 'signing out clears the old cookie too')
    assert.equal((await fetch(`${app.base}/api/me`, { headers: { cookie: `superleaf_session=${session}` } }).then(response => response.json())).user, null)

    // New access tokens start with ml_; one issued before the rename (sl_) is still accepted.
    const fresh = await user.post('/api/tokens', { name: 'new', scope: 'full' })
    assert.match(fresh.data.token, /^ml_/)
    const old = `sl_${randomBytes(30).toString('base64url')}`
    app.sql.run("INSERT INTO tokens (hash,id,user_id,name,scope,created) VALUES (?,?,?,?,'full',?)", sha(old), crypto.randomUUID(), userId, 'old', new Date().toISOString())
    assert.equal((await fetch(`${app.base}/api/projects`, { headers: { authorization: `Bearer ${old}` } })).status, 200)

    const redirect = await fetch(`${app.base}/sdk/superleaf.mjs`, { redirect: 'manual' })
    assert.deepEqual([redirect.status, redirect.headers.get('location')], [301, '/sdk/miraleaf.mjs'])
  } finally {
    await app.stop()
  }
})

test('browser: settings kept under superleaf.* are carried over once, without overwriting new ones', async () => {
  const store = new Map([['superleaf.lang', 'en'], ['superleaf.sideWidth', '320'], ['miraleaf.sideWidth', '280'], ['other', 'x']])
  globalThis.localStorage = { get length() { return store.size }, key: index => [...store.keys()][index] ?? null, getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) }
  try {
    await import(`../web/src/legacy-storage.js?${Date.now()}`)
    assert.deepEqual([store.get('miraleaf.lang'), store.get('miraleaf.sideWidth'), store.has('miraleaf.other')], ['en', '280', false])
  } finally {
    delete globalThis.localStorage
  }
})
