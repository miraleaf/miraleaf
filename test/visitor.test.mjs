import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import WebSocket from 'ws'
import { boot, client } from './helpers.mjs'
import { startMockSmtp } from './mock-smtp.mjs'
import { expireVisitors, visitorLifetime, visitorLimits } from '../lib/visitors.mjs'

async function setup(t, env = {}) {
  const app = await boot(env)
  t.after(() => app.stop())
  return { app, v: client(app.base), owner: client(app.base) }
}
async function enter(v) {
  const reply = await v.post('/api/auth/visitor', { uiLanguage: 'zh' })
  assert.equal(reply.status, 201)
  assert.match(reply.headers.get('set-cookie'), /HttpOnly; SameSite=Lax; Max-Age=86400/)
  return reply.data.user
}
const signIn = { email: 'sprout@visitor.test', password: 'sunlight-on-the-desk' }
const paper = { kind: 'paper', title: 'Winter shade in a model courtyard', url: 'https://example.test/garden' }

test('first real account remains admin, verification still required, failed attempts keep the draft', async t => {
  const smtp = await startMockSmtp()
  t.after(() => smtp.close())
  const { app, v, owner } = await setup(t, { MIRALEAF_SMTP_URL: smtp.url })
  const start = Date.now()
  const guest = await enter(v)
  const cookie = v.cookie
  assert.equal(guest.isAdmin, false)
  assert.ok(guest.expiresAt >= start + visitorLifetime && guest.expiresAt <= Date.now() + visitorLifetime)
  assert.deepEqual((await v.post('/api/auth/visitor')).data.user, guest)
  assert.deepEqual((await v.get('/api/me')).data.user, guest)
  assert.equal((await owner.get('/api/config')).data.signupCode, false)
  assert.equal((await owner.register('setup@visitor.test')).isAdmin, true)
  assert.equal((await owner.get('/api/admin/users')).data.length, 1)
  assert.equal((await owner.patch('/api/admin/users/' + guest.id, { isAdmin: true })).status, 404)
  assert.equal((await owner.post('/api/auth/visitor')).status, 409)
  const project = (await v.post('/api/projects', { name: 'Courtyard' })).data.id
  const body = { ...signIn, name: 'Garden', saveVisitor: true }
  assert.equal((await v.post('/api/auth/register', body)).status, 400)
  assert.equal((await v.post('/api/auth/signup-code', { email: signIn.email })).status, 200)
  const code = (await smtp.next()).subject.match(/\b\d{6}\b/)[0]
  assert.equal((await v.post('/api/auth/register', { ...body, code }, { 'x-csrf-token': '' })).status, 403)
  assert.equal((await v.get('/api/projects/' + project)).status, 200)
  const registered = await v.post('/api/auth/register', { ...body, code })
  assert.equal(registered.status, 201)
  assert.equal(registered.data.user.isAdmin, false)
  assert.notEqual(v.cookie, cookie)
  assert.equal((await client(app.base).call('GET', '/api/me', undefined, { cookie })).data.user, null)
  assert.equal((await v.get('/api/projects/' + project)).data.role, 'owner')
  assert.equal(app.sql.get('SELECT * FROM users WHERE id=?', guest.id), undefined)
})

test('sign in transfers only the live visit, including editing history and overlapping library keys', async t => {
  const { app, v, owner } = await setup(t)
  const account = await owner.register(signIn.email, 'Fern', signIn.password)
  await owner.post('/api/projects', { name: 'Already here' })
  const personal = (await owner.get('/api/library')).data.personal
  const original = (await owner.post('/api/library/capture', { item: paper })).data.item
  const guest = await enter(v)
  const other = client(app.base)
  const unrelated = await enter(other)
  const id = (await v.post('/api/projects', { name: 'New sketch' })).data.id
  const path = '/api/projects/' + id
  assert.equal((await other.get(path)).status, 404)
  const fileId = (await v.get(path)).data.files[0].id
  const file = path + '/files/' + fileId
  const socket = new WebSocket(app.base.replace('http', 'ws') + '/collab/' + fileId, { headers: { cookie: v.cookie } })
  await once(socket, 'open')
  const closed = once(socket, 'close')
  assert.equal((await v.post(file + '/splice', { start: 0, end: 0, expected: '', text: '% Seedlings\n' })).status, 200)
  assert.equal((await v.post(path + '/versions', { label: 'Initial' })).status, 201)
  const comment = await v.post(path + '/comments', { fileId, start: 2, end: 11, quote: 'Seedlings', content: 'Draw a plan' })
  assert.equal(comment.status, 201)
  const reply = await v.post(path + '/comments/' + comment.data.id + '/replies', { content: '@agent note the angle' })
  assert.equal(reply.data.agent, 'forbidden')
  const saved = (await v.post('/api/library/capture', { item: paper })).data.item
  const notes = '/api/library/items/' + saved.id + '/annotations'
  assert.equal((await v.post(notes, { kind: 'note', note: 'Compare summer' })).status, 201)
  const oldCookie = v.cookie
  assert.equal((await v.post('/api/auth/login', { ...signIn, password: 'no' })).status, 401)
  assert.equal(v.cookie, oldCookie)
  assert.equal((await v.post('/api/auth/login', { ...signIn, visitorId: unrelated.id })).status, 200)
  assert.equal((await closed)[0], 4403)
  assert.equal((await v.get('/api/me')).data.user.id, account.id)
  assert.equal((await owner.get('/api/projects')).data.length, 2)
  assert.equal((await owner.get(path)).data.role, 'owner')
  assert.match(String((await owner.get(file + '/raw')).data), /Seedlings/)
  assert.ok((await owner.get(path + '/versions')).data.some(row => row.label === 'Initial' && row.author === 'Fern'))
  assert.equal(app.sql.get('SELECT author FROM comments WHERE id=?', comment.data.id).author, account.id)
  assert.equal((await owner.get(notes)).data[0].author, account.id)
  assert.equal((await owner.get('/api/library')).data.personal, personal)
  assert.equal((await owner.get('/api/library/items/' + original.id)).status, 200)
  assert.equal((await other.get('/api/me')).data.user.id, unrelated.id)
  assert.equal((await other.get(path)).status, 404)
  assert.equal(app.sql.get('SELECT 1 FROM users WHERE id=?', guest.id), undefined)
  assert.deepEqual(app.sql.all('PRAGMA foreign_key_check'), [])
})

test('expiration revokes access before collection, clearing only visitor-owned data and unreferenced blobs', async t => {
  const { app, v, owner } = await setup(t)
  const guest = await enter(v)
  const kept = await enter(owner)
  const project = (await v.post('/api/projects', { name: 'Tree study' })).data.id
  const file = (await v.get('/api/projects/' + project)).data.files[0]
  const item = (await v.post('/api/library/capture', { item: paper })).data.item
  const socket = new WebSocket(app.base.replace('http', 'ws') + '/collab/' + file.id, { headers: { cookie: v.cookie } })
  await once(socket, 'open')
  const closed = once(socket, 'close')
  // 文本版本复用当前文档。单独上传附件验证访客过期后能回收二进制数据。
  assert.equal((await v.call('POST', '/api/projects/' + project + '/files?path=leaf.png',
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), { 'content-type': 'application/octet-stream' })).status, 201)
  await v.post('/api/projects/' + project + '/versions', { label: 'First' })
  assert.ok(app.sql.get('SELECT 1 FROM version_nodes WHERE project_id=?', project))
  assert.ok(app.sql.get('SELECT 1 FROM blobs'))
  app.sql.run('UPDATE visitors SET expires=? WHERE user_id=?', Date.now() - 1, guest.id)
  assert.equal((await v.get('/api/me')).data.user, null)
  assert.equal((await v.get('/api/projects/' + project)).status, 401)
  assert.equal((await v.post('/api/auth/register', { ...signIn, name: 'Tree', saveVisitor: true })).status, 409)
  assert.equal(expireVisitors(app.sql, app.docs, new Map()), 1)
  assert.equal((await closed)[0], 4404)
  assert.equal(app.docs.entries.has(file.id), false)
  assert.equal(app.sql.get('SELECT * FROM users WHERE id=?', guest.id), undefined)
  assert.equal(app.sql.get('SELECT * FROM users WHERE email=?', signIn.email), undefined)
  assert.equal(app.sql.get('SELECT * FROM library_items WHERE id=?', item.id), undefined)
  assert.equal(app.sql.get('SELECT * FROM files WHERE id=?', file.id), undefined)
  assert.equal(app.sql.get('SELECT * FROM versions WHERE project_id=?', project), undefined)
  assert.equal(app.sql.get('SELECT * FROM version_nodes WHERE project_id=?', project), undefined)
  assert.ok(app.blobs.collect() > 0)
  assert.equal((await owner.get('/api/me')).data.user.id, kept.id)
  assert.equal((await owner.post('/api/auth/logout')).status, 200)
  assert.equal(expireVisitors(app.sql, app.docs, new Map()), 1)
  assert.equal(app.sql.get('SELECT COUNT(*) AS n FROM users').n, 0)
})

test('visitors cannot bypass restricted registration or reset throttles by dropping cookies', async t => {
  for (const env of [{ MIRALEAF_REGISTRATION: 'closed' }, { MIRALEAF_REGISTRATION: 'invite' }, { MIRALEAF_VISITORS: 'false' }]) {
    const { v } = await setup(t, env)
    assert.equal((await v.get('/api/config')).data.visitors, false)
    assert.equal((await v.post('/api/auth/visitor')).status, 403)
  }
  const { app, v } = await setup(t)
  for (let i = 0; i < 10; i++) await enter(client(app.base))
  assert.equal((await v.post('/api/auth/visitor', {}, { 'x-forwarded-for': '192.0.2.42' })).status, 429)
  assert.equal((await v.register('real@visitor.test')).isAdmin, true)
})

test('requests and edits share a visitor budget without blocking login, export or another visit', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const limits = visitorLimits(req => ({ user: req.user }))
  const req = { user: { id: 'veranda', visitor: true }, method: 'POST', baseUrl: '/api', path: '/projects' }
  for (let i = 0; i < 120; i++) limits.request(req)
  assert.throws(() => limits.request(req), { status: 429 })
  limits.request({ ...req, user: { id: 'garden', visitor: true } })
  limits.request({ ...req, method: 'GET' })
  limits.request({ ...req, path: '/auth/login' })
  t.mock.timers.tick(60_000)
  limits.request(req)
  // 用长度模拟上传，避免为测试分配大块内存。
  limits.body(req, null, { byteLength: 128 * 1024 * 1024 - 1 })
  assert.equal(limits.frame(req.user.id, 1), true)
  assert.equal(limits.frame(req.user.id, 1), false)
  assert.throws(() => limits.body(req, null, { byteLength: 1 }), { status: 413 })
  limits.body({ ...req, path: '/auth/login' }, null, { byteLength: 256 })
  assert.equal(limits.frame('garden', 1), true)
})

test('expired visits are purged by the server heartbeat even if the session was already collected', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { app, v, owner } = await setup(t)
  const guest = await enter(v)
  const id = (await v.post('/api/projects', { name: 'Short visit' })).data.id
  app.sql.run('UPDATE visitors SET expires=0 WHERE user_id=?', guest.id)
  app.sql.run('DELETE FROM sessions WHERE user_id=?', guest.id)
  const account = await owner.register('greenhouse@visitor.test')
  t.mock.timers.tick(25_000)
  assert.equal(app.sql.get('SELECT 1 FROM projects WHERE id=?', id), undefined)
  assert.equal(app.sql.get('SELECT 1 FROM users WHERE id=?', guest.id), undefined)
  assert.equal((await owner.get('/api/me')).data.user.id, account.id)
})

test('batch limits protect self-hosted visits while registered accounts remain unrestricted', async t => {
  const { v } = await setup(t)
  await enter(v)
  const collection = (await v.get('/api/library')).data.personal
  const path = '/api/library/collections/' + collection
  const batch = Array.from({ length: 500 }, (_, i) => ({ kind: 'web', title: 'View ' + i, url: 'https://example.test/winter/' + i }))
  assert.equal((await v.post(path + '/batch', batch)).status, 200)
  const fromAgent = await v.post('/api/sdk/tools/library_import_references', { collection_id: collection, text: '@misc{courtyard, title={Inside the courtyard}}', filename: 'sunlight.bib' })
  assert.equal(fromAgent.status, 403)
  assert.equal((await v.post(path + '/items', paper)).status, 402)
  for (let i = 0; i < 10; i++) assert.equal((await v.post('/api/projects', { name: 'Draft ' + i })).status, 201)
  assert.equal((await v.post('/api/projects', { name: 'One too many' })).status, 402)
  const account = await v.register('keeper@visitor.test')
  assert.equal(account.isAdmin, true)
  assert.equal((await v.post(path + '/items', paper)).status, 201)
  assert.equal((await v.post('/api/projects', { name: 'New chapter' })).status, 201)
})

test('two sign-ins racing to save the same visit can only transfer it once', async t => {
  const { app, v, owner } = await setup(t)
  const other = client(app.base)
  const second = { ...signIn, email: 'outdoors@visitor.test' }
  await owner.register(signIn.email, 'House', signIn.password)
  await other.register(second.email, 'Patio', second.password)
  await enter(v)
  const project = (await v.post('/api/projects', { name: 'Rain cover' })).data.id
  const headers = { cookie: v.cookie, 'x-csrf-token': v.csrf }
  const replies = await Promise.all([signIn, second].map(body =>
    client(app.base).post('/api/auth/login', { ...body, saveVisitor: true }, headers)))
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409])
  const owners = await Promise.all([owner, other].map(c => c.get('/api/projects/' + project)))
  assert.deepEqual(owners.map(r => r.status), replies.map(r => r.status === 200 ? 200 : 404))
})
