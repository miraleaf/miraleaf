import test from 'node:test'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { boot, client } from './helpers.mjs'

// A person's own socket (`/events/me`, the project list's): told when a project of theirs was joined, left, renamed or
// deleted, wherever that happened — an invitation accepted in a browser reaches the list open in the desktop app.

/** Open a socket and keep what it is told; `count(type)` says how many of that type arrived. */
async function listen(app, headers) {
  const ws = new WebSocket(`${app.base.replace('http', 'ws')}/events/me`, { headers })
  const seen = []
  ws.on('message', data => seen.push(JSON.parse(data.toString())))
  const closed = new Promise(resolve => ws.on('close', code => resolve(code)))
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('unexpected-response', (req, res) => reject(new Error(`HTTP ${res.statusCode}`))) })
  return { ws, closed, count: type => seen.filter(event => event.type === type).length }
}
const refused = (app, headers) => new Promise(resolve => {
  const ws = new WebSocket(`${app.base.replace('http', 'ws')}/events/me`, { headers })
  ws.once('unexpected-response', (req, res) => resolve(res.statusCode))
  ws.once('open', () => { ws.close(); resolve('opened') })
})
const settle = () => new Promise(resolve => setTimeout(resolve, 150))

test('the project list hears of projects joined, renamed, left and deleted elsewhere', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com', 'Olga')
    const bea = client(app.base)
    await bea.register('bea@example.com', 'Bea')
    // Bea's desktop app shows the list; she accepts in a browser, signed in there on its own.
    const desk = await listen(app, { cookie: bea.cookie })
    const ownerList = await listen(app, { cookie: owner.cookie })
    const browser = client(app.base)
    await browser.call('POST', '/api/auth/login', { email: 'bea@example.com', password: 'correct horse battery' })

    const projectId = (await owner.post('/api/projects', { name: 'Shared', template: 'blank' })).data.id
    await settle()
    assert.equal(ownerList.count('projects'), 1, 'the owner\'s other windows see the new project')
    assert.equal(desk.count('projects'), 0, 'nobody else is told')

    const { token } = (await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor' })).data
    assert.equal((await browser.post(`/api/invites/${token}/accept`)).status, 200)
    await settle()
    assert.equal(desk.count('projects'), 1, 'joined in the browser: the desktop app\'s list hears of it')
    assert.equal(ownerList.count('projects'), 2, 'and the owner\'s list, whose member count changed')
    assert.ok((await bea.get('/api/projects')).data.some(project => project.id === projectId))
    // Accepting again changes nothing and tells nobody.
    await browser.post(`/api/invites/${token}/accept`)
    await settle()
    assert.equal(desk.count('projects'), 1)

    await owner.patch(`/api/projects/${projectId}/members/${(await bea.get('/api/me')).data.user.id}`, { role: 'viewer' })
    await settle()
    assert.equal(desk.count('projects'), 2, 'a role changed')
    await owner.patch(`/api/projects/${projectId}`, { name: 'Shared, renamed' })
    await settle()
    assert.equal(desk.count('projects'), 3, 'renamed')
    await owner.patch(`/api/projects/${projectId}`, { engine: 'xelatex' })
    await settle()
    assert.equal(desk.count('projects'), 3, 'a change the list does not show tells nobody')

    await owner.del(`/api/projects/${projectId}/members/${(await bea.get('/api/me')).data.user.id}`)
    await settle()
    assert.equal(desk.count('projects'), 4, 'removed')
    const second = (await owner.post('/api/projects', { name: 'Second', template: 'blank' })).data.id
    const link = (await owner.post(`/api/projects/${second}/invites`, { role: 'editor' })).data.token
    await browser.post(`/api/invites/${link}/accept`)
    await settle()
    assert.equal(desk.count('projects'), 5)
    await owner.del(`/api/projects/${second}`)
    await settle()
    assert.equal(desk.count('projects'), 6, 'deleted')

    // Signing out ends the session's socket.
    await bea.post('/api/auth/logout')
    assert.equal(await desk.closed, 4403)
    ownerList.ws.close()
  } finally {
    await app.stop()
  }
})

test('only a person themself opens their socket: no visitor, no narrow or project-bound token', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com')
    const projectId = (await owner.post('/api/projects', { name: 'P', template: 'blank' })).data.id
    assert.equal(await refused(app, {}), 401)
    const bearer = async body => ({ authorization: `Bearer ${(await owner.post('/api/tokens', { name: 't', ...body })).data.token}` })
    assert.equal(await refused(app, await bearer({ scope: 'agent', projectId })), 403)
    assert.equal(await refused(app, await bearer({ scope: 'library' })), 403)
    assert.equal(await refused(app, await bearer({ scope: 'full', projectId })), 403)
    assert.equal(await refused(app, await bearer({ scope: 'full' })), 'opened')
    assert.equal(await refused(app, { cookie: owner.cookie, origin: 'https://evil.example' }), 403)
  } finally {
    await app.stop()
  }
})
