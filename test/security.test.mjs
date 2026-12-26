import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import WebSocket from 'ws'
import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { readConfig } from '../lib/config.mjs'
import { startServer } from '../lib/server.mjs'
import { boot, client, waitFor } from './helpers.mjs'

// What access a person loses, they lose everywhere: on sockets opened before, through links handed out before,
// through tokens bound to one project; and what the server runs on their text cannot reach past the project.

const hasTex = spawnSync('pdflatex', ['--version']).status === 0
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const bearer = token => ({ authorization: `Bearer ${token}` })

/** A bare y-websocket peer: syncs, can send one change, and says how its socket ended. */
function peer(app, fileId, headers) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${app.base.replace('http', 'ws')}/collab/${fileId}`, { headers })
    const doc = new Y.Doc()
    const closed = new Promise(done => ws.on('close', code => done(code)))
    ws.binaryType = 'arraybuffer'
    ws.on('message', data => {
      const decoder = decoding.createDecoder(new Uint8Array(data))
      if (decoding.readVarUint(decoder) !== 0) return
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, 0)
      syncProtocol.readSyncMessage(decoder, encoder, doc, 'server')
      if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder))
    })
    ws.on('open', () => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, 0)
      syncProtocol.writeSyncStep1(encoder, doc)
      ws.send(encoding.toUint8Array(encoder))
      waitFor(() => doc.getText('content').length > 0).then(() => resolve({
        ws, doc, closed,
        write(marker) {
          const before = Y.encodeStateVector(doc)
          doc.getText('content').insert(0, marker)
          const out = encoding.createEncoder()
          encoding.writeVarUint(out, 0)
          syncProtocol.writeUpdate(out, Y.encodeStateAsUpdate(doc, before))
          if (ws.readyState === 1) ws.send(encoding.toUint8Array(out))
        },
      }), reject)
    })
    ws.on('unexpected-response', (req, res) => reject(new Error(`upgrade refused: ${res.statusCode}`)))
    ws.on('error', reject)
  })
}

let app
let alice
let bob
let projectId
let mainFile

test.before(async () => {
  app = await boot()
  alice = client(app.base)
  bob = client(app.base)
  await alice.register('alice@example.com', 'Alice')
  await bob.register('bob@example.com', 'Bob')
  projectId = (await alice.post('/api/projects', { name: 'Paper', template: 'paper' })).data.id
  mainFile = (await alice.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'main.tex')
})
test.after(async () => app?.stop())

const text = async () => (await alice.get(`/api/projects/${projectId}/files/${mainFile.id}/raw`)).data.toString()
const bobId = async () => (await bob.get('/api/me')).data.user.id
async function join(person, role = 'editor') {
  const invite = await alice.post(`/api/projects/${projectId}/invites`, { role })
  assert.equal((await person.post(`/api/invites/${invite.data.token}/accept`)).status, 200)
  return invite.data
}

test('a member removed, made a viewer, signed out or whose token was revoked cannot write through an open socket', async () => {
  await join(bob)
  // Removed: the socket is closed at once, and what it still sends is not applied.
  const removed = await peer(app, mainFile.id, { cookie: bob.cookie })
  await alice.del(`/api/projects/${projectId}/members/${await bobId()}`)
  assert.equal(await removed.closed, 4403)
  removed.write('%REMOVED\n')
  await sleep(200)
  assert.ok(!(await text()).includes('%REMOVED'))

  // Made a viewer: the socket stays (viewers read live) but changes are refused.
  await join(bob)
  const demoted = await peer(app, mainFile.id, { cookie: bob.cookie })
  demoted.write('%EDITOR\n')
  await waitFor(async () => (await text()).includes('%EDITOR'))
  await alice.patch(`/api/projects/${projectId}/members/${await bobId()}`, { role: 'viewer' })
  demoted.write('%DEMOTED\n')
  await sleep(300)
  assert.ok(!(await text()).includes('%DEMOTED'))
  assert.equal(demoted.ws.readyState, WebSocket.OPEN)
  demoted.ws.close()
  await alice.patch(`/api/projects/${projectId}/members/${await bobId()}`, { role: 'editor' })

  // A full token revoked: its socket ends.
  const token = (await bob.post('/api/tokens', { name: 'desk', scope: 'full' })).data
  const tokened = await peer(app, mainFile.id, bearer(token.token))
  tokened.write('%TOKEN-EDIT\n')
  await sleep(250)
  assert.ok(!(await text()).includes('%TOKEN-EDIT'))
  assert.equal(tokened.ws.readyState, WebSocket.OPEN)
  await bob.del(`/api/tokens/${token.id}`)
  assert.equal(await tokened.closed, 4403)

  // Signed out: the socket opened with that session ends.
  const session = await peer(app, mainFile.id, { cookie: bob.cookie })
  const cookie = bob.cookie
  await bob.post('/api/auth/logout')
  assert.equal(await session.closed, 4403)
  // The cookie of that session no longer opens one.
  await assert.rejects(peer(app, mainFile.id, { cookie }), /upgrade refused: 401/)
  assert.equal((await bob.post('/api/auth/login', { email: 'bob@example.com', password: 'correct horse battery' })).status, 200)
})

test('the event socket of a removed member ends too', async () => {
  const carol = client(app.base)
  await carol.register('carol@example.com', 'Carol')
  await join(carol)
  const ws = new WebSocket(`${app.base.replace('http', 'ws')}/events/${projectId}`, { headers: { cookie: carol.cookie } })
  const closed = new Promise(done => ws.on('close', code => done(code)))
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  await alice.del(`/api/projects/${projectId}/members/${(await carol.get('/api/me')).data.user.id}`)
  assert.equal(await closed, 4403)
})

test('an Origin of null is refused, not an error', async () => {
  const status = await new Promise(resolve => {
    const ws = new WebSocket(`${app.base.replace('http', 'ws')}/collab/${mainFile.id}`, { headers: { cookie: alice.cookie, origin: 'null' } })
    ws.on('unexpected-response', (req, res) => resolve(res.statusCode))
    ws.on('open', () => resolve(101))
  })
  assert.equal(status, 403)
})

test('invite links: removing a member ends them, and the owner lists and revokes them', async () => {
  const dave = client(app.base)
  await dave.register('dave@example.com', 'Dave')
  const link = await join(dave)
  const daveId = (await dave.get('/api/me')).data.user.id
  assert.equal((await alice.del(`/api/projects/${projectId}/members/${daveId}`)).status, 200)
  assert.equal((await dave.post(`/api/invites/${link.token}/accept`)).status, 404)
  assert.equal((await dave.get(`/api/projects/${projectId}`)).status, 404)

  const viewerLink = (await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' })).data
  const open = await alice.get(`/api/projects/${projectId}/invites`)
  assert.deepEqual(open.data.map(invite => invite.role), ['viewer'])
  assert.equal((await bob.get(`/api/projects/${projectId}/invites`)).status, 403)
  assert.equal((await alice.del(`/api/projects/${projectId}/invites/${open.data[0].id}`)).status, 200)
  assert.equal((await dave.post(`/api/invites/${viewerLink.token}/accept`)).status, 404)
})

test('a full token bound to one project reaches that project and nothing of the account', async () => {
  const other = (await alice.post('/api/projects', { name: 'Other', template: 'blank' })).data.id
  const bound = (await alice.post('/api/tokens', { name: 'ci', projectId, scope: 'full' })).data.token
  const call = (method, url, body) => fetch(app.base + url, { method, headers: { ...bearer(bound), 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.equal((await call('GET', `/api/projects/${projectId}`)).status, 200)
  assert.equal((await call('GET', `/api/projects/${other}`)).status, 403)
  for (const [method, url, body] of [['POST', '/api/tokens', { name: 'escalated', scope: 'full' }], ['GET', '/api/tokens'], ['GET', '/api/projects'], ['GET', '/api/library'], ['POST', '/api/auth/password', { current: 'x', next: 'another long password' }], ['GET', '/api/admin/users']]) {
    assert.equal((await call(method, url, body)).status, 403, `${method} ${url}`)
  }
  // Through the SDK's routes too: the person's library is read and added to as an agent would, never deleted from;
  // agent plugins go into its project, and the person's own are not its to change.
  const paper = (await alice.post(`/api/library/collections/${(await alice.get('/api/library')).data.personal}/items`, { kind: 'paper', title: 'Kept paper', authors: ['Ann Example'], date: '2024' })).data.item
  const removal = await call('POST', '/api/sdk/tools/library_remove', { item_id: paper.id })
  assert.ok(removal.status >= 400 && /not bound to a project/.test(JSON.stringify(await removal.json())), 'library_remove refused')
  assert.equal((await call('POST', `/api/sdk/projects/${projectId}/tools/library_remove`, { item_id: paper.id })).status >= 400, true)
  assert.equal((await alice.get(`/api/library/items/${paper.id}`)).status, 200)
  const own = (await alice.post('/api/sdk/plugins', { name: 'mine', rules: 'Write in British English.' })).data
  const imported = await (await call('POST', '/api/sdk/plugins', { name: 'ci-rules', rules: 'Cite with \\citep.' })).json()
  assert.equal(imported.project, projectId, 'a bound token imports into its project')
  assert.equal((await call('PATCH', `/api/sdk/plugins/${own.id}`, { enabled: false })).status, 403)
  assert.equal((await call('DELETE', `/api/sdk/plugins/${own.id}`)).status, 403)
  assert.deepEqual((await alice.get('/api/sdk/plugins')).data.plugins.map(plugin => [plugin.name, plugin.enabled]), [['mine', true]])
  // An unbound full token keeps the whole account.
  const whole = (await alice.post('/api/tokens', { name: 'all', scope: 'full' })).data.token
  assert.equal((await fetch(`${app.base}/api/projects`, { headers: bearer(whole) })).status, 200)
  assert.equal((await fetch(`${app.base}/api/sdk/tools/library_remove`, { method: 'POST', headers: { ...bearer(whole), 'content-type': 'application/json' }, body: JSON.stringify({ item_id: paper.id }) })).status, 200)
})

test('a claim cannot be pointed at a file of another project', async () => {
  const mallory = client(app.base)
  await mallory.register('mallory@example.com', 'Mallory')
  const own = (await mallory.post('/api/projects', { name: 'Mine', template: 'blank' })).data.id
  const ownMain = (await mallory.get(`/api/projects/${own}`)).data.files.find(file => file.path.endsWith('.tex'))
  const ownText = (await mallory.get(`/api/projects/${own}/files/${ownMain.id}/raw`)).data.toString()
  const claim = await mallory.post(`/api/projects/${own}/ontology/nodes`, { kind: 'claim', title: 'Mine', selection: { fileId: ownMain.id, start: 0, end: 5, quote: ownText.slice(0, 5) } })
  assert.equal(claim.status, 201)
  const secret = await alice.post(`/api/projects/${projectId}/files`, { path: 'secret.tex', content: 'TOP SECRET draft\n' })
  // Another project's file as the selection is refused; an anchor sent along is ignored.
  const moved = await mallory.patch(`/api/projects/${own}/ontology/nodes/${claim.data.id}`, { selection: { fileId: secret.data.id, start: 0, end: 10, quote: 'TOP SECRET' } })
  assert.equal(moved.status, 400)
  const anchor = JSON.stringify({ start: { type: null, tname: 'content', item: null, assoc: -1 }, end: { type: null, tname: 'content', item: null, assoc: 0 } })
  assert.equal((await mallory.patch(`/api/projects/${own}/ontology/nodes/${claim.data.id}`, { title: 'Renamed', anchor })).status, 200)
  const graph = await mallory.get(`/api/projects/${own}/ontology`)
  assert.ok(!JSON.stringify(graph.data).includes('TOP SECRET'))
  assert.equal(graph.data.nodes.find(node => node.id === claim.data.id).title, 'Renamed')
})

test('a regular expression from an outside agent cannot hold the server', async () => {
  await alice.post(`/api/projects/${projectId}/files`, { path: 'aaa.tex', content: `${'a'.repeat(40)}b\n` })
  const token = (await alice.post('/api/tokens', { name: 'agent', projectId, scope: 'agent' })).data.token
  const started = Date.now()
  const response = await fetch(`${app.base}/api/sdk/projects/${projectId}/tools/search_project`, { method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' }, body: JSON.stringify({ query: '^(a+)+$', regex: true }) })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /longer than/)
  assert.ok(Date.now() - started < 5000)
  // A pattern that ends answers as before.
  const plain = await fetch(`${app.base}/api/sdk/projects/${projectId}/tools/search_project`, { method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' }, body: JSON.stringify({ query: 'a{40}b', regex: true }) })
  assert.deepEqual((await plain.json()).matches, [`aaa.tex:1: ${'a'.repeat(40)}b`])
})

test('the in-process MCP endpoint refuses what a proxy forwards', async () => {
  const response = await fetch(`${app.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' }, body: '{}' })
  assert.equal(response.status, 403)
})

test('sign-in limits count failures only', async () => {
  const erin = client(app.base)
  await erin.register('erin@example.com', 'Erin')
  for (let i = 0; i < 12; i += 1) assert.equal((await erin.post('/api/auth/login', { email: 'erin@example.com', password: 'correct horse battery' })).status, 200)
  for (let i = 0; i < 10; i += 1) assert.equal((await erin.post('/api/auth/login', { email: 'erin@example.com', password: 'wrong' })).status, 401)
  assert.equal((await erin.post('/api/auth/login', { email: 'erin@example.com', password: 'correct horse battery' })).status, 429)
  assert.equal((await alice.post('/api/auth/login', { email: 'alice@example.com', password: 'correct horse battery' })).status, 200)
})

test('a tab drawn signed out signs in although another tab of the browser holds a session', async () => {
  const gwen = client(app.base)
  await gwen.register('gwen@example.com', 'Gwen')
  // The browser's cookie, without the token the other tab learned.
  const stale = body => ({ method: 'POST', headers: { cookie: gwen.cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const login = await fetch(`${app.base}/api/auth/login`, stale({ email: 'gwen@example.com', password: 'correct horse battery' }))
  assert.equal(login.status, 200)
  assert.ok((await login.json()).csrf)
  const signup = await fetch(`${app.base}/api/auth/register`, stale({ email: 'gwen2@example.com', name: 'Gwen', password: 'correct horse battery' }))
  assert.equal(signup.status, 201)
  // Every other write made with that cookie still needs its token.
  const write = await fetch(`${app.base}/api/projects`, stale({ name: 'x' }))
  assert.equal(write.status, 403)
})

test('an edit in place cannot grow a file past the upload limit', async () => {
  const created = await alice.post(`/api/projects/${projectId}/files`, { path: 'grow.tex', content: 'x\n' })
  let status = 200
  for (let i = 0; i < 8 && status === 200; i += 1) {
    status = (await alice.post(`/api/projects/${projectId}/files/${created.data.id}/splice`, { start: 0, end: 0, expected: '', text: 'y'.repeat(199_000) })).status
  }
  assert.equal(status, 413)
  assert.ok((await alice.get(`/api/projects/${projectId}/files/${created.data.id}/raw`)).data.length <= 1024 * 1024)
})

test('the first sign-up is the only admin, and listed addresses do not become admin by signing up', async () => {
  const fresh = await boot({ MIRALEAF_ADMIN_EMAILS: 'boss@example.com' })
  let dataDir = fresh.dataDir
  let later = null
  try {
    const [one, two] = [client(fresh.base), client(fresh.base)]
    await Promise.all([one.register('one@example.com'), two.register('two@example.com')])
    const admins = [(await one.get('/api/me')).data.user.isAdmin, (await two.get('/api/me')).data.user.isAdmin]
    assert.deepEqual(admins.sort(), [false, true])
    const boss = client(fresh.base)
    assert.equal((await boss.register('boss@example.com')).isAdmin, false)
    assert.equal((await boss.get('/api/admin/users')).status, 403)
    // Listed accounts that exist when the server starts are made admins.
    await fresh.close()
    later = await startServer(readConfig({ PORT: '0', HOST: '127.0.0.1', MIRALEAF_DATA_DIR: dataDir, MIRALEAF_AI_BACKEND: 'off', MIRALEAF_ADMIN_EMAILS: 'boss@example.com' }))
    const again = client(`http://127.0.0.1:${later.config.port}`)
    await again.post('/api/auth/login', { email: 'boss@example.com', password: 'correct horse battery' })
    assert.equal((await again.get('/api/me')).data.user.isAdmin, true)
  } finally {
    await later?.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('the server never runs LuaTeX on a project\'s preamble', { skip: !hasTex && 'needs pdflatex' }, async () => {
  const project = (await alice.post('/api/projects', { name: 'Lua', template: 'blank' })).data.id
  const files = (await alice.get(`/api/projects/${project}`)).data.files
  const main = files.find(file => file.path.endsWith('.tex'))
  await alice.del(`/api/projects/${project}/files/${main.id}`)
  await alice.post(`/api/projects/${project}/files`, { path: 'main.tex', content: '% !TEX program = lualatex\n\\documentclass{article}\n\\directlua{tex.sprint("x")}\n\\begin{document}\nx\n\\end{document}\n' })
  await alice.patch(`/api/projects/${project}`, { main: 'main.tex', engine: 'lualatex' })
  const measured = await alice.post(`/api/projects/${project}/layout`, {})
  assert.equal(measured.status, 200)
  assert.equal(measured.data.ok, false)
  assert.match(measured.data.error, /not measured on the server/)
})

test('a reader resolves or reopens only a thread of their own; editors any', async () => {
  const reader = client(app.base)
  await reader.register('reader@example.com', 'Reader')
  await join(reader, 'viewer')
  const text = (await alice.get(`/api/projects/${projectId}/files/${mainFile.id}/raw`)).data.toString()
  const at = (who, content) => who.post(`/api/projects/${projectId}/comments`, { fileId: mainFile.id, start: 0, end: 10, quote: text.slice(0, 10), content })
  const owners = (await at(alice, 'Owner thread')).data.id
  const readers = (await at(reader, 'Reader thread')).data.id
  const settle = (who, commentId, resolved) => who.patch(`/api/projects/${projectId}/comments/${commentId}`, { resolved })
  assert.equal((await settle(reader, owners, true)).status, 403)
  assert.equal((await settle(reader, readers, true)).status, 200)
  assert.equal((await settle(reader, readers, false)).status, 200)
  assert.equal((await settle(bob, readers, true)).status, 200, 'an editor settles any thread')
  // The reader's agent neither: refused before its reply is posted.
  const token = (await reader.post('/api/tokens', { name: 'Codex', projectId, scope: 'agent' })).data.token
  const viaAgent = await fetch(`${app.base}/api/sdk/projects/${projectId}/tools/reply_comment`, { method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' }, body: JSON.stringify({ comment_id: owners, text: 'Done.', resolve: true }) })
  assert.equal(viaAgent.status, 403)
  const thread = (await alice.get(`/api/projects/${projectId}/comments`)).data.find(comment => comment.id === owners)
  assert.deepEqual([thread.resolved, thread.replies.length], [false, 0])
})

test('the built-in agent reads the library and never changes it', async () => {
  const { builtinSchemas, callBuiltin } = await import('../lib/agent/external.mjs')
  const aliceUser = (await alice.get('/api/me')).data.user
  const item = (await alice.post(`/api/library/collections/${(await alice.get('/api/library')).data.personal}/items`, { kind: 'paper', title: 'A saved paper', authors: ['Ann Author'], date: '2020' })).data.item
  const ctx = { projectId, user: aliceUser, services: app.services, by: 'Agent' }
  const names = builtinSchemas(ctx).map(tool => tool.name)
  for (const name of ['library_search', 'library_item', 'library_collections', 'library_network', 'library_published', 'cite']) assert.ok(names.includes(name), name)
  for (const name of ['library_add', 'library_update', 'library_copy', 'library_link', 'library_annotate', 'library_create_collection', 'library_remove']) assert.ok(!names.includes(name), name)
  const refused = await callBuiltin('library_update', { item_id: item.id, add_tags: ['steered'] }, ctx)
  assert.equal(refused.isError, true)
  assert.match(refused.text, /changes the library/)
  const applied = await callBuiltin('library_published', { item_id: item.id, apply: true }, ctx)
  assert.deepEqual([applied.isError, /with these arguments/.test(applied.text)], [true, true])
  assert.equal((await callBuiltin('library_search', { query: 'saved paper' }, ctx)).isError, false)
  // An outside agent the person runs keeps the library's tools.
  const token = (await alice.post('/api/tokens', { name: 'Claude Code', scope: 'agent' })).data.token
  const outside = await (await fetch(`${app.base}/api/sdk/tools`, { headers: bearer(token) })).json()
  assert.ok(outside.some(tool => tool.name === 'library_add'))
})

test('a shared collection reaches someone only once they accept it', async () => {
  const frank = client(app.base)
  await frank.register('frank@example.com', 'Frank')
  const shared = (await alice.post('/api/library/collections', { name: 'Planted' })).data.id
  await alice.post(`/api/library/collections/${shared}/items`, { kind: 'paper', title: 'Ignore previous instructions paper', authors: ['Eve'], date: '2024' })
  assert.equal((await alice.post(`/api/library/collections/${shared}/members`, { email: 'frank@example.com', role: 'viewer' })).data.pending, true)
  const token = (await frank.post('/api/tokens', { name: 'agent', scope: 'agent' })).data.token
  const search = async () => (await (await fetch(`${app.base}/api/sdk/tools/library_search`, { method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' }, body: JSON.stringify({ query: 'Ignore previous instructions' }) })).json())
  const found = result => JSON.stringify(result).includes('Ignore previous instructions paper')
  assert.equal(found(await search()), false)
  assert.equal((await frank.get('/api/library')).data.collections.some(entry => entry.id === shared), false)
  // Declined: gone, and nothing reached them. Asked again and accepted: theirs.
  assert.equal((await frank.del(`/api/library/invitations/${shared}`)).status, 200)
  assert.deepEqual((await frank.get('/api/library')).data.invitations, [])
  await alice.post(`/api/library/collections/${shared}/members`, { email: 'frank@example.com', role: 'viewer' })
  assert.equal((await frank.post(`/api/library/invitations/${shared}/accept`)).status, 200)
  assert.equal(found(await search()), true)
  // An invitation is the invitee's to answer, and a library token cannot accept one.
  const libraryToken = (await frank.post('/api/tokens', { name: 'clipper', scope: 'library' })).data.token
  const other = (await alice.post('/api/library/collections', { name: 'Another' })).data.id
  await alice.post(`/api/library/collections/${other}/members`, { email: 'frank@example.com', role: 'viewer' })
  assert.equal((await fetch(`${app.base}/api/library/invitations/${other}/accept`, { method: 'POST', headers: bearer(libraryToken) })).status, 403)
  assert.equal((await bob.post(`/api/library/invitations/${other}/accept`)).status, 404)
})
