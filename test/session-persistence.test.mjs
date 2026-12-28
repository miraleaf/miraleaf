import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { sha } from '../lib/model.mjs'
import { boot, client } from './helpers.mjs'

const day = 86_400_000
const desktop = { 'user-agent': 'Mozilla/5.0 Miraleaf/0.4 Electron/41.0' }
const web = { 'user-agent': 'Mozilla/5.0' }
const credentials = { email: 'session-coast@example.test', name: 'Coast', password: 'driftwood-wave-485' }
const renew = '/api/auth/renew'
async function fixture(t, headers) {
  const app = await boot()
  t.after(() => app.stop())
  const a = client(app.base)
  const registered = await a.call('POST', '/api/auth/register', credentials, headers)
  assert.equal(registered.status, 201)
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  return { a, app, registered, now }
}

test('桌面端在同一会话续期，保留会话和 CSRF，主动注销后不能恢复', async t => {
  const { a, app, registered, now } = await fixture(t, desktop)
  const first = a.cookie
  assert.match(registered.headers.get('set-cookie'), /HttpOnly; SameSite=Lax; Max-Age=31536000/)
  assert.equal((await a.post(renew, {})).headers.get('set-cookie'), null)
  t.mock.timers.setTime(now + 300*day)
  const me = (await a.get('/api/me')).data
  assert.equal(me.user.id, registered.data.user.id)
  assert.equal(me.renewInMs, 0)
  const renewed = await a.post(renew, {})
  assert.equal(renewed.status, 200)
  assert.equal(a.cookie, first)
  assert.match(renewed.headers.get('set-cookie'), /Max-Age=31536000/)
  assert.equal((await a.post(renew, {})).headers.get('set-cookie'), null)
  t.mock.timers.setTime(now + 500*day)
  assert.equal((await a.get('/api/me')).data.csrf, me.csrf)
  assert.equal((await a.post('/api/auth/logout', {})).status, 200)
  assert.equal((await a.call('POST', renew, {}, { cookie: first, 'x-csrf-token': me.csrf })).status, 401)
  assert.equal(app.sql.get('SELECT count(*) n FROM sessions').n, 0)
})

test('网页只在有效会话内续期，轮询不延期，不能通过更换客户端标志突破时限', async t => {
  const { a, app, registered, now } = await fixture(t, web)
  assert.match(registered.headers.get('set-cookie'), /Max-Age=7776000/)
  const expiry = () => app.sql.get('SELECT expires FROM sessions').expires
  const original = expiry()
  t.mock.timers.setTime(now + 80*day)
  assert.equal((await a.get('/api/me')).data.renewInMs, 0)
  assert.equal((await a.call('POST', renew, {}, { 'x-csrf-token': 'wrong' })).status, 403)
  const token = (await a.post('/api/tokens', { name: 'Check', scope: 'full' })).data.token
  assert.equal((await a.call('POST', renew, {}, { authorization: 'Bearer ' + token })).status, 403)
  assert.equal(expiry(), original)
  for (const days of [80, 160, 240, 320]) {
    t.mock.timers.setTime(now + days*day)
    const result = await a.call('POST', renew, {}, desktop)
    assert.equal(result.status, 200)
    assert.ok(expiry() <= now + Math.min(365, days + 90)*day)
  }
  t.mock.timers.setTime(now + 366*day)
  assert.equal((await a.post(renew, {})).status, 401)
  assert.equal((await a.get('/api/me')).data.user, null)
})

test('旧版本登录在有效期内可以平滑过渡，过期或访客凭证不可续期', async t => {
  const { app, registered, now } = await fixture(t, web)
  const raw = randomBytes(24).toString('base64url')
  app.sql.run('INSERT INTO sessions(hash,user_id,csrf,expires) VALUES(?,?,?,?)',sha(raw),registered.data.user.id,'old-csrf',now + day)
  const old = client(app.base)
  const headers = { cookie: 'superleaf_session=' + raw, 'x-csrf-token': 'old-csrf' }
  assert.equal((await old.call('GET','/api/me',undefined,headers)).data.renewInMs, 0)
  const update = await old.call('POST',renew,{},headers)
  assert.equal(update.status,200)
  assert.match(update.headers.get('set-cookie'), /Max-Age=7776000/)
  const visitor = client(app.base)
  const visit = await visitor.post('/api/auth/visitor',{})
  assert.equal(visit.status,201)
  assert.equal((await visitor.post(renew,{})).status,403)
  assert.equal((await visitor.get('/api/me')).data.renewInMs,undefined)
  t.mock.timers.setTime(now + 91*day)
  assert.equal((await old.call('POST',renew,{},headers)).status,401)
})

test('原生 iOS 的固定会话不被网页续期逻辑改变', async t => {
  const { registered, a } = await fixture(t, { 'x-miraleaf-client': 'ios/1.0' })
  assert.match(registered.headers.get('set-cookie'), /Max-Age=2592000/)
  assert.equal((await a.get('/api/me')).data.renewInMs, undefined)
  assert.equal((await a.post(renew, {})).headers.get('set-cookie'), null)
})

test('实时连接容忍一次心跳延迟，连续两次无响应后才清理', async t => {
  t.mock.timers.enable({apis:['setInterval']})
  const app = await boot()
  t.after(()=>app.stop())
  const a = client(app.base)
  await a.register('tide@example.test')
  const socket = new WebSocket(app.base.replace('http:', 'ws:') + '/events/me', {
    autoPong: false, headers: { cookie: a.cookie },
  })
  t.after(()=>socket.terminate())
  await once(socket,'open')
  for (let n = 0; n < 2; n++) {
    const ping = once(socket,'ping', { signal: AbortSignal.timeout(3000) })
    t.mock.timers.tick(25_000)
    await ping
    assert.equal(socket.readyState, WebSocket.OPEN)
  }
  const ended = once(socket, 'close', { signal: AbortSignal.timeout(3000) })
  t.mock.timers.tick(25_000)
  await ended
})
