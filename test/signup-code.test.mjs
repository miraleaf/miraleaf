import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { boot, client } from './helpers.mjs'
import { startMockSmtp } from './mock-smtp.mjs'
import { canonicalEmail } from '../lib/email.mjs'
import { openStore } from '../lib/store.mjs'

// Where the server sends mail, an account is made only with the code mailed to its address (lib/email.mjs).

const PASSWORD = 'correct horse battery'
const codeIn = mail => mail.subject.match(/\b(\d{6})\b/)?.[1]
const register = (user, email, extra = {}) => user.call('POST', '/api/auth/register', { email, name: email.split('@')[0], password: PASSWORD, ...extra })
const ask = (user, email, extra = {}) => user.call('POST', '/api/auth/signup-code', { email, ...extra })

test('one mailbox, however it is written', () => {
  assert.equal(canonicalEmail('Ann.Lee+paper@Gmail.com'), 'annlee@gmail.com')
  assert.equal(canonicalEmail('a.n.n.lee@googlemail.com'), 'annlee@gmail.com')
  assert.equal(canonicalEmail('ann.lee+x@example.org'), 'ann.lee@example.org')
})

test('a sign-up needs the code mailed to its address; one mailbox makes one account', { timeout: 60_000 }, async () => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url, MIRALEAF_MAIL_FROM: 'Miraleaf <no-reply@example.test>' })
  try {
    // The first account set the server up: no code asked, none mailed.
    const admin = client(app.base)
    assert.equal((await admin.get('/api/config')).data.signupCode, false)
    assert.equal((await register(admin, 'admin@example.com')).status, 201)
    assert.equal((await admin.get('/api/config')).data.signupCode, true)

    const ann = client(app.base)
    const without = await register(ann, 'Ann.Lee+paper@Gmail.com')
    assert.equal(without.status, 400)
    assert.equal(without.data.code, 'code')
    assert.equal((await ann.get('/api/me')).data.user, null, 'no account without the code')

    assert.deepEqual((await ask(ann, 'Ann.Lee+paper@Gmail.com', { language: 'en' })).data, { sent: true, email: 'ann.lee+paper@gmail.com', minutes: 10 })
    const mail = await smtp.next()
    assert.deepEqual(mail.to, ['ann.lee+paper@gmail.com'])
    assert.equal(mail.from, 'no-reply@example.test')
    assert.match(mail.subject, /sign-up code \d{6}$/)
    const code = codeIn(mail)
    assert.match(mail.text, new RegExp(`Your sign-up code is: ${code}`))
    // Asked again at once: refused for a minute, the code mailed stays good.
    assert.equal((await ask(ann, 'ann.lee+paper@gmail.com')).status, 429)
    const wrong = code === '000000' ? '111111' : '000000'
    assert.match((await register(ann, 'ann.lee+paper@gmail.com', { code: wrong })).data.error, /wrong code/)
    const made = await register(ann, 'ann.lee+paper@gmail.com', { code })
    assert.equal(made.status, 201)
    assert.equal((await ann.get('/api/me')).data.user.email, 'ann.lee+paper@gmail.com')
    assert.ok(app.sql.get("SELECT email_verified AS verified FROM users WHERE email='ann.lee+paper@gmail.com'").verified)

    // The same Gmail inbox written another way gets no code, and no account.
    const again = client(app.base)
    const taken = await ask(again, 'annlee@gmail.com')
    assert.equal(taken.status, 409)
    assert.match(taken.data.error, /already has an account/)
    assert.equal((await register(again, 'annlee@gmail.com', { code })).status, 409)
    assert.equal(smtp.messages.length, 1)
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('a code is good for five tries and ten minutes, and once', { timeout: 60_000 }, async () => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url })
  try {
    await register(client(app.base), 'admin@example.com')
    const bob = client(app.base)
    await ask(bob, 'bob@example.com')
    const mail = await smtp.next()
    assert.match(mail.subject, /注册验证码 \d{6}$/, 'Chinese unless the interface asks for English')
    assert.match(mail.text, /你的注册验证码是/)
    const code = codeIn(mail)
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i += 1) assert.match((await register(bob, 'bob@example.com', { code: wrong })).data.error, /wrong code/)
    assert.match((await register(bob, 'bob@example.com', { code })).data.error, /expired/, 'five wrong tries spend the code')

    const carol = client(app.base)
    await ask(carol, 'carol@example.com')
    const carols = codeIn(await smtp.next())
    app.sql.run("UPDATE signup_codes SET expires=? WHERE email='carol@example.com'", Date.now() - 1)
    assert.match((await register(carol, 'carol@example.com', { code: carols })).data.error, /expired/)

    const dan = client(app.base)
    await ask(dan, 'dan@example.com')
    const dans = codeIn(await smtp.next())
    assert.equal((await register(dan, 'dan@example.com', { code: dans })).status, 201)
    assert.equal(app.sql.get("SELECT COUNT(*) AS n FROM signup_codes WHERE email='dan@example.com'").n, 0, 'used up')
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('where registration is by invite, so is the code', { timeout: 60_000 }, async () => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url, MIRALEAF_REGISTRATION: 'invite' })
  try {
    const owner = client(app.base)
    await register(owner, 'owner@example.com')
    assert.equal((await ask(client(app.base), 'stranger@example.com')).status, 403)
    const projectId = (await owner.post('/api/projects', { name: 'P', template: 'blank' })).data.id
    const link = (await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor' })).data
    const invite = link.token
    const guest = client(app.base)
    assert.equal((await ask(guest, 'guest@example.com', { invite })).status, 200)
    assert.equal((await register(guest, 'guest@example.com', { invite, code: codeIn(await smtp.next()) })).status, 201)
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('without an SMTP server a sign-up asks for no code', async () => {
  const app = await boot()
  try {
    await register(client(app.base), 'first@example.com')
    const other = client(app.base)
    assert.equal((await other.get('/api/config')).data.signupCode, false)
    assert.equal((await register(other, 'second@example.com')).status, 201)
    assert.equal((await ask(client(app.base), 'third@example.com')).status, 503)
  } finally {
    await app.stop()
  }
})

test('accounts from before codes existed count as shown to be their owners', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-old-users-'))
  try {
    const old = new DatabaseSync(path.join(dir, 'miraleaf.sqlite'))
    old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, password TEXT,
      created TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0)`)
    old.prepare('INSERT INTO users (id,email,name,created) VALUES (?,?,?,?)').run('u1', 'old.timer+x@gmail.com', 'Old', '2026-01-02T03:04:05.000Z')
    old.close()
    const sql = openStore(dir)
    assert.deepEqual({ ...sql.get('SELECT email_verified AS verified, email_key AS key FROM users WHERE id=?', 'u1') }, { verified: '2026-01-02T03:04:05.000Z', key: 'oldtimer@gmail.com' })
    const made = sql.addUser({ email: 'new@example.com', name: 'New' })
    assert.equal(sql.get('SELECT email_verified AS verified FROM users WHERE id=?', made.id).verified, null)
    const byAdmin = sql.addUser({ email: 'staff@example.com', name: 'Staff', verified: true })
    assert.ok(sql.get('SELECT email_verified AS verified FROM users WHERE id=?', byAdmin.id).verified)
    sql.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
