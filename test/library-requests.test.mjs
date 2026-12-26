import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { boot, client, textPdf } from './helpers.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'
import { createPdfStore } from '../desktop/library.mjs'

async function setup(t) {
  const app = await boot()
  t.after(() => app.stop())
  const owner = client(app.base)
  await owner.register('touch-owner@example.test')
  const { personal } = (await owner.get('/api/library')).data
  const add = async (title, collection = personal, kind = 'paper') => {
    const result = await owner.post('/api/library/collections/' + collection + '/items', { kind, title, abstract: 'Abstract of ' + title })
    assert.equal(result.status, 201)
    return result.data.item
  }
  const connect = async (who = owner, projectId) => {
    const { id, token } = (await who.post('/api/tokens', { name: 'Reader', scope: 'agent', projectId })).data
    return { id, token, sdk: new Miraleaf({ url: app.base, token, project: projectId }) }
  }
  return { app, owner, personal, add, connect, url: '/api/library/collections/' + personal + '/requests' }
}

test('library questions have stable references, exclusive assignment and withdrawal, even for agents with identical names', async t => {
  const { app, owner, add, connect, url } = await setup(t)
  const a = await add('Signal film'), b = await add('Probe array')
  const other = await add('A note about sensors', undefined, 'note')
  const left = await connect(), right = await connect()
  const first = left.sdk.library, second = right.sdk.library
  const body = { itemIds: [b.id, a.id], question: 'Compare the sensors.' }
  for (const itemIds of [[], [other.id], [a.id, a.id]]) assert.equal((await owner.post(url, { ...body, itemIds })).status, 400)
  assert.equal((await owner.post(url, { ...body, assignee: left.id })).status, 409)
  await first.requests()
  const { id } = (await owner.post(url, { ...body, assignee: left.id })).data
  assert.deepEqual((await second.requests()).requests, [])
  await assert.rejects(second.takeRequest(id), { status: 404 })
  const work = await first.takeRequest(id)
  assert.deepEqual(work.papers.map(p => [p.number, p.id]), [[1, b.id], [2, a.id]])
  assert.deepEqual((await first.takeRequest(id)).papers, work.papers)
  await assert.rejects(second.finishRequest(id, 'Wrong agent'), { status: 409 })
  assert.equal((await owner.del(url + '/' + id)).status, 200)
  await assert.rejects(first.replyRequest(id, 'Late progress'), { status: 409 })
  await assert.rejects(first.finishRequest(id, 'Late answer'), { status: 409 })
  const key = (await owner.post(url, body)).data.id
  const claims = await Promise.allSettled([first.takeRequest(key), second.takeRequest(key)])
  assert.equal(claims.filter(p => p.status === 'fulfilled').length, 1)
  const active = claims[0].status === 'fulfilled' ? first : second
  await active.replyRequest(key, 'Checking both papers')
  await active.finishRequest(key, '**Result** [1]')
  await assert.rejects(active.finishRequest(key, 'Repeated answer'), { status: 409 })
  const next = (await owner.post(url, { ...body, previousId: key })).data.id
  assert.equal((await first.takeRequest(next)).previous.answer, '**Result** [1]')
  assert.equal((await owner.get(url)).data.requests[1].answer, '**Result** [1]')
  assert.equal(app.sql.get('SELECT COUNT(*) AS n FROM agent_requests').n, 0)
  await owner.del('/api/library/items/' + a.id)
  assert.equal((await owner.get(url)).data.requests.at(-1).status, 'cancelled')
  assert.equal((await owner.get(url)).data.requests[1].status, 'done')
  await assert.rejects(first.finishRequest(next, 'After removal'), { status: 409 })
})

test('shared collections keep each member’s questions private and drop access on leaving', async t => {
  const { app, owner, add, connect, url } = await setup(t)
  const reader = client(app.base)
  const user = await reader.register('touch-member@example.test')
  const shared = (await owner.post('/api/library/collections', { name: 'Sensors' })).data.id
  const base = '/api/library/collections/' + shared
  await owner.post(base + '/members', { email: user.email, role: 'viewer' })
  await reader.post('/api/library/invitations/' + shared + '/accept')
  const item = await add('Thermal sensor', shared), personal = await add('Private sensor')
  const body = { itemIds: [item.id], question: 'Compare coverage.' }
  assert.equal((await owner.post(url, body)).status, 400)
  assert.equal((await reader.post(base + '/requests', { ...body, itemIds: [personal.id] })).status, 404)
  const { id } = (await reader.post(base + '/requests', body)).data
  assert.ok(id)
  assert.deepEqual((await owner.get(base + '/requests')).data.requests, [])
  const external = (await connect()).sdk.library
  assert.deepEqual((await external.requests()).requests, [])
  await assert.rejects(external.takeRequest(id), { status: 404 })
  const mine = (await connect(reader)).sdk.library
  await mine.takeRequest(id)
  assert.equal((await owner.del(base + '/members/' + user.id)).status, 200)
  assert.equal((await reader.get(base + '/requests')).status, 404)
  await assert.rejects(mine.finishRequest(id, 'No longer a member'), { status: 409 })
  assert.equal(app.sql.get('SELECT COUNT(*) AS n FROM library_requests').n, 0)
})

test('project connections only take explicitly addressed library questions and keep their contents out of project logs', async t => {
  const { app, owner, connect, url, add } = await setup(t)
  const paper = await add('Compact skin')
  const { id: project } = (await owner.post('/api/projects', { name: 'Tactile notes', template: 'paper' })).data
  const { sdk, id } = await connect(owner, project)
  const body = { question: 'Does this report a price?', itemIds: [paper.id] }
  await owner.post(url, body)
  assert.deepEqual((await sdk.library.requests()).requests, [])
  const queued = (await owner.post(url, { ...body, assignee: id })).data.id
  const connection = sdk.project()
  const work = await connection.call('library_take_request', { request_id: queued })
  assert.equal(work.question, body.question)
  await connection.call('library_finish_request', { request_id: queued, text: 'No cost reported.' })
  assert.equal(app.sql.get("SELECT COUNT(*) AS n FROM ai_use WHERE target LIKE 'library_%request%'").n, 0)
  const waiting = (await owner.post(url, { ...body, assignee: id })).data.id
  await owner.del('/api/tokens/' + id)
  const history = (await owner.get(url)).data
  assert.deepEqual(history.participants, [])
  assert.equal(history.requests.find(entry => entry.id === waiting).status, 'cancelled')
  assert.equal(history.requests[0].status, 'waiting')
})

test('a standalone stdio MCP client can compare and read the selected local PDFs without a project or hosted model', async t => {
  const { app, owner, connect, url, add } = await setup(t)
  const { token } = await connect()
  const papers = [await add('Local tactile patch'), await add('Local image sensor')]
  const dir = path.join(app.dataDir, 'local-library')
  const store = createPdfStore({ root: () => dir })
  for (const [index, paper] of papers.entries()) {
    const { hash } = await store.put(textPdf([[paper.title], ['Calibration band ' + (index + 7)]]))
    await store.attach(app.base, paper.key, hash, 'test')
  }
  const mcp = new Client({ name: 'local-reader-test', version: '1' })
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('sdk/miraleaf.mjs'), 'mcp'],
    env: { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: token, MIRALEAF_LIBRARY_DIR: dir, MIRALEAF_CONFIG: path.join(dir, 'test.json') } }))
  try {
    const call = async (name, args = {}) => {
      const result = await mcp.callTool({ name, arguments: args })
      assert.ok(!result.isError, result.content[0].text)
      return JSON.parse(result.content[0].text)
    }
    const itemIds = papers.map(p => p.id), question = 'How do the calibration bands compare?'
    const context = await call('library_compare', { item_ids: itemIds, question })
    assert.deepEqual(context.papers.map(p => p.id), itemIds)
    assert.deepEqual(context.papers.map(p => p.readerUrl), itemIds.map(id => app.base + '/library/read/' + id))
    assert.match(context.how, /#page=5&figure=4/)
    assert.deepEqual((await owner.get(url)).data.requests, [])
    const { id } = (await owner.post(url, { itemIds, question })).data
    assert.equal((await call('library_list_requests')).requests[0].requestId, id)
    const work = await call('library_take_request', { request_id: id })
    for (const paper of work.papers) {
      const page = await call('library_pdf_text', { item_id: paper.id, pages: '2' })
      assert.match(page.text, new RegExp('Calibration band ' + (paper.number + 6)))
    }
    await call('library_finish_request', { request_id: id, text: 'Bands 7 [1, p. 2] and 8 [2, p. 2].' })
    const saved = (await owner.get(url)).data.requests[0]
    assert.equal(saved.status, 'done')
    assert.doesNotMatch(JSON.stringify(saved), /Calibration band/)
  } finally { await mcp.close() }
})
