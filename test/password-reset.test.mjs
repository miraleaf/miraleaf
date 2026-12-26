import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { WebSocket } from 'ws'
import { boot, client } from './helpers.mjs'
import { startMockSmtp } from './mock-smtp.mjs'
import { createPasswordResets } from '../lib/email.mjs'
import { hashPassword } from '../lib/auth.mjs'

const email = 'harbor+desk@example.test'
const original = 'brass wind chime'
const next = 'porcelain weather vane'
const request = (who, address = email) => who.post('/api/auth/forgot-password', { email: address, language: 'en' })
const reset = (who, code, password = next, address = email) => who.post('/api/auth/reset-password', { email: address, code, password })
const codeIn = mail => mail.text.match(/\b\d{8}\b/)[0]

async function setup(t, env = {}) {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url, ...env })
  t.after(async () => { await app.stop(); await smtp.close() })
  const owner = client(app.base)
  const user = await owner.register(email, 'Harbor', original)
  return { app, smtp, owner, user, guest: client(app.base) }
}

test('email recovery works with closed registration, revokes sessions, sockets, tokens and pending OAuth codes, and requires sign-in', { timeout: 20_000 }, async t => {
  const { app, smtp, owner, user, guest } = await setup(t, { MIRALEAF_REGISTRATION: 'closed' })
  assert.equal((await guest.get('/api/config')).data.passwordReset, true)
  const ws = new WebSocket(app.base.replace('http', 'ws') + '/events/me', { headers: { cookie: owner.cookie } })
  await once(ws, 'open')
  const closed = once(ws, 'close')
  const { token } = app.auth.issueToken(user.id, { name: 'Paper index', scope: 'full' })
  const bearer = { authorization: 'Bearer ' + token }
  assert.equal((await guest.call('GET', '/api/me', undefined, bearer)).data.user.id, user.id)
  app.sql.run("INSERT INTO oauth_clients (id,name,redirect_uris,created) VALUES ('app','Paper index','[]','2026-01-01')")
  app.sql.run("INSERT INTO oauth_codes (hash,client_id,user_id,scope,redirect_uri,challenge,expires) VALUES ('abc','app',?,'agent','https://example.test','test',?)", user.id, Date.now() + 60_000)
  const sent = await request(guest, email.toUpperCase())
  assert.equal(sent.status, 200)
  const mail = await smtp.next()
  assert.deepEqual(mail.to, [email])
  assert.match(mail.subject, /password reset/)
  assert.deepEqual(mail.text.match(/https?:\/\/\S+/g), [app.base + '/reset-password'])
  const code = codeIn(mail)
  assert.ok(app.sql.get('SELECT hash FROM password_resets WHERE user_id=?', user.id).hash.startsWith('scrypt$'))
  assert.equal((await reset(guest, code, 'short')).status, 400)
  assert.equal((await reset(guest, code, next, 'harbor@example.test')).status, 400)
  assert.equal((await owner.get('/api/me')).data.user.id, user.id)
  const results = await Promise.all([reset(guest, code), reset(client(app.base), code)])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400])
  assert.match((await smtp.next()).subject, /密码已更改/)
  assert.equal((await closed)[0], 4403)
  for (const c of [owner, guest]) assert.equal((await c.get('/api/me')).data.user, null)
  assert.equal((await guest.call('GET', '/api/me', undefined, bearer)).status, 401)
  assert.equal(app.sql.get('SELECT 1 FROM oauth_codes WHERE user_id=?', user.id), undefined)
  assert.equal((await reset(guest, code)).status, 400)
  assert.equal((await guest.post('/api/auth/login', { email, password: original })).status, 401)
  assert.equal((await guest.post('/api/auth/login', { email, password: next })).status, 200)
})

test('recovery requests give the same answer for unknown, unverified, disabled, alias and throttled addresses', async t => {
  const { app, smtp, owner, guest } = await setup(t)
  const password = await hashPassword(original)
  app.sql.addUser({ email: 'pending@example.test', name: 'Pending', password })
  const paused = app.sql.addUser({ email: 'paused@example.test', name: 'Paused', verified: true, password })
  await owner.patch('/api/admin/users/' + paused.id, { disabled: true })
  const addresses = ['missing@example.test', 'pending@example.test', 'paused@example.test', 'harbor@example.test', email, email]
  const all = await Promise.all(addresses.map(address => request(guest, address)))
  for (const response of all) {
    assert.equal(response.status, 200)
    assert.deepEqual(response.data, { ok: true })
  }
  const code = codeIn(await smtp.next())
  assert.equal((await reset(guest, code, next, paused.email)).status, 400)
  assert.equal(smtp.messages.length, 1)
  assert.deepEqual(smtp.messages[0].to, [email])
  for (let i = addresses.length; i < 10; i++) assert.equal((await request(guest)).status, 200)
  assert.equal((await request(guest)).status, 429)
})

test('five guesses exhaust a code, and expired codes cannot change passwords', async t => {
  const { app, smtp, guest, user } = await setup(t)
  await request(guest)
  const code = codeIn(await smtp.next())
  const wrong = code === '12345678' ? '87654321' : '12345678'
  const failures = await Promise.all(Array.from({ length: 5 }, () => reset(client(app.base), wrong)))
  const exhausted = await reset(guest, code)
  assert.equal(exhausted.status, 400)
  for (const result of failures) assert.deepEqual(result.data, exhausted.data)
  app.sql.run('UPDATE password_resets SET expires=?,tries=0 WHERE user_id=?', Date.now() - 1, user.id)
  assert.deepEqual((await reset(guest, code)).data, exhausted.data)
  assert.equal((await guest.post('/api/auth/login', { email, password: original })).status, 200)
})

test('changing a password cancels pending recovery and other sessions, including simultaneous changes', async t => {
  const { app, smtp, owner, guest } = await setup(t)
  await request(guest)
  const code = codeIn(await smtp.next())
  const second = client(app.base)
  await second.post('/api/auth/login', { email, password: original })
  const changes = await Promise.all([owner, second].map(c => c.post('/api/auth/password', { current: original, next })))
  assert.equal(changes.filter(r => r.status === 200).length, 1)
  assert.equal((await reset(guest, code)).status, 400)
  const current = changes[0].status === 200 ? owner : second
  assert.equal((await current.patch('/api/account/preferences', { uiLanguage: 'zh' })).status, 200)
  assert.equal((await (current === owner ? second : owner).get('/api/me')).data.user, null)
  assert.equal((await current.call('GET', '/api/me', undefined, { cookie: 'old=%; ' + current.cookie })).data.user.email, email)
})

test('an administrator cannot disable themselves, and disabling another account cancels recovery even after re-enabling', async t => {
  const { app, smtp, owner, user, guest } = await setup(t)
  assert.equal((await owner.patch('/api/admin/users/' + user.id, { disabled: true })).status, 400)
  assert.equal((await owner.patch('/api/admin/users/absent', { disabled: true })).status, 404)
  const target = app.sql.addUser({ email: 'coast@example.test', name: 'Coast', verified: true, password: await hashPassword(original) })
  await request(guest, target.email)
  const code = codeIn(await smtp.next())
  for (const disabled of [true, false]) assert.equal((await owner.patch('/api/admin/users/' + target.id, { disabled })).status, 200)
  assert.equal((await reset(guest, code, next, target.email)).status, 400)
})

test('CLI reset cancels pending recovery, invalidates tokens and enforces the web password policy', async t => {
  const { app, smtp, owner, guest, user } = await setup(t)
  const cli = password => execFileSync(process.execPath, ['bin/miraleaf.mjs', 'user', '--email', email, '--password', password],
    { env: { ...process.env, MIRALEAF_DATA_DIR: app.dataDir }, stdio: 'pipe' })
  assert.throws(() => cli('short'))
  const { token } = app.auth.issueToken(user.id, { name: 'Index', scope: 'full' })
  await request(guest)
  const code = codeIn(await smtp.next())
  cli(next)
  assert.equal((await reset(guest, code, original)).status, 400)
  assert.equal((await owner.get('/api/me')).data.user, null)
  assert.equal((await guest.call('GET', '/api/me', undefined, { authorization: 'Bearer ' + token })).status, 401)
  assert.equal((await guest.post('/api/auth/login', { email, password: next })).status, 200)
})

test('failed delivery cancels the code and a server without SMTP offers only administrator recovery', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const owner = client(app.base)
  await owner.register(email, 'Harbor', original)
  assert.equal((await owner.get('/api/config')).data.passwordReset, false)
  assert.equal((await request(owner)).status, 503)
  assert.equal((await reset(owner, '12345678')).status, 503)
  const mailer = { ready: true, send: async () => { throw new Error('offline') } }
  const resets = createPasswordResets({ sql: app.sql, config: app.config, mailer })
  await assert.rejects(resets.send(email, 'en'), /offline/)
  assert.equal(app.sql.get('SELECT 1 FROM password_resets'), undefined)
})

test('concurrent sign-up code requests send a single email', async t => {
  const { smtp, guest } = await setup(t)
  const ask = () => guest.post('/api/auth/signup-code', { email: 'lagoon@example.test' })
  const result = await Promise.all([ask(), ask()])
  assert.deepEqual(result.map(r => r.status).sort(), [200, 429])
  assert.equal(smtp.messages.length, 1)
})

test('a verified user can recover their own password without affecting projects or the administrator', async t => {
  const { app, smtp, owner, guest } = await setup(t)
  const address = 'orchard@example.test'
  const user = client(app.base)
  await user.post('/api/auth/signup-code', { email: address })
  const signup = (await smtp.next()).subject.match(/\b\d{6}\b/)[0]
  const registered = await user.post('/api/auth/register', { name: 'Orchard', email: address, code: signup, password: original })
  assert.equal(registered.status, 201)
  const project = (await user.post('/api/projects', { name: 'Tree count', template: 'blank' })).data.id
  const before = (await user.get('/api/me')).data
  await request(guest, address)
  const code = codeIn(await smtp.next())
  assert.equal((await reset(guest, signup, next, address)).status, 400)
  assert.equal((await reset(guest, code, next, address)).status, 200)
  assert.equal((await user.get('/api/me')).data.user, null)
  assert.equal((await owner.get('/api/me')).data.user.isAdmin, true)
  assert.equal((await guest.post('/api/auth/login', { email: address, password: next })).status, 200)
  const after = (await guest.get('/api/me')).data
  assert.deepEqual(after.user, before.user)
  assert.deepEqual(after.account.limits, before.account.limits)
  assert.equal((await guest.get('/api/projects/' + project)).status, 200)
})

test('a newer recovery code replaces the previous one and daily sends are limited', async t => {
  const { app } = await setup(t)
  let time = Date.now()
  t.mock.method(Date, 'now', () => time)
  const sent = []
  const resets = createPasswordResets({ sql: app.sql, config: app.config, mailer: { send: async mail => sent.push(mail) } })
  for (let i = 0; i < 6; i++) {
    await resets.send(email, 'zh')
    time += 61_000
  }
  assert.equal(sent.length, 5)
  const latest = codeIn(sent.at(-1))
  assert.match(sent[0].subject, /重置密码/)
  const stale = sent.map(codeIn).find(value => value !== latest)
  await assert.rejects(resets.reset({ email, code: stale, password: next }), { code: 'code' })
  await resets.reset({ email, code: latest, password: next })
})
