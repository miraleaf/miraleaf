import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { WebSocket } from 'ws'
import { createPageRequests, pageReply } from '../lib/agent/pages.mjs'
import { builtinSchemas, callBuiltin, runTool, schemasFor } from '../lib/agent/external.mjs'
import { dshAvailable } from '../lib/agent/dsh.mjs'
import { readConfig } from '../lib/config.mjs'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'

const windowId = '9'.repeat(32)
const pageView = { windowId, mode: 'visual', page: 5 }
const visual = { page: 5, pages: 7, source: 'visual', content: 'Ink from the fifth leaf.', truncated: false, pendingEdits: false }
const tool = 'inspect_page'
const input = { view: 'visual' }

for (const backend of ['direct', 'dsh']) {
  test(backend + ' inspects only the initiating window and returns its page to the model', { timeout: 120000 }, async t => {
    if (backend === 'dsh') {
      const support = await dshAvailable(readConfig({}))
      if (!support.ok) return t.skip(support.reason)
    }
    const model = await startMockLlm()
    const app = await boot({ MIRALEAF_AI_BACKEND: backend, DEEPSEEK_API_KEY: 'mock', DEEPSEEK_BASE_URL: model.url })
    t.after(async () => { await app.stop(); await model.close() })
    const author = client(app.base)
    const user = await author.register('almanac@example.test')
    const { data: project } = await author.post('/api/projects', { name: 'Ink', template: 'blank' })
    const path = '/api/projects/' + project.id + '/agent/'
    const socket = async id => {
      const ws = new WebSocket(app.base.replace('http', 'ws') + '/events/' + project.id + '?window=' + id, { headers: { cookie: author.cookie } })
      await once(ws, 'open')
      t.after(() => ws.close())
      return ws
    }
    const sibling = await socket('8'.repeat(32))
    const first = await socket(windowId)
    let request, leak = false
    first.on('message', data => { if (JSON.parse(data).type === 'page.request') request = JSON.parse(data) })
    sibling.on('message', data => { if (JSON.parse(data).type === 'page.request' || data.toString().includes(visual.content)) leak = true })
    model.queue({ quiet: true, steps: [{ tool, input }], final: 'Checked.' })
    const response = await author.post(path + 'messages', { text: 'Read this page.', pageView })
    assert.equal(response.status, 202)
    await waitFor(() => request, 45000)
    assert.equal(request.page, 5)
    assert.equal(request.image, false)
    const reply = { requestId: request.requestId, windowId, result: visual }
    assert.equal((await author.post(path + 'page', { ...reply, windowId: '8'.repeat(32) })).status, 404)
    assert.equal((await author.post(path + 'page', { ...reply, result: { ...visual, page: 4 } })).status, 400)
    assert.equal((await author.post(path + 'page', { ...reply, result: { ...visual, source: 'desktop' } })).status, 400)
    assert.equal((await author.post(path + 'page', reply)).status, 200)
    assert.equal((await author.post(path + 'page', reply)).status, 404)
    await waitFor(() => !app.agent.isBusy(project.id, user.id), 45000)
    assert.equal(leak, false)
    assert.match(JSON.stringify(model.requests.at(-1).body.messages), /Ink from the fifth leaf/)
    assert.ok([...app.mcp.grants.values()].every(grant => !grant.readPage))
    assert.doesNotMatch(JSON.stringify(app.agent.history(project.id, user)), /Ink from the fifth leaf|windowId/)
    assert.deepEqual(app.agent.history(project.id, user).find(row => row.role === 'tool').content.input, { view: 'visual', page: 5 })
  })
}

test('inspection rejects URLs, other projects and users, unsolicited images and late replies', async () => {
  const who = { role: 'owner', projectId: 'p', scope: 'full' }
  assert.ok(!schemasFor(who).some(t => t.name === tool))
  await assert.rejects(runTool(who, tool, input), /built-in/)
  assert.ok(!builtinSchemas({ ...who, context: () => ({ buildId: 'failure' }) }).some(t => t.name === tool))
  assert.ok(!builtinSchemas({ ...who, review: {} }).some(t => t.name === tool))
  const unexpected = () => assert.fail('unauthorized read')
  for (const bad of [{ view: 'url' }, { ...input, page: -1 }, { ...input, url: 'file:///private' }]) {
    assert.ok((await callBuiltin(tool, bad, { ...who, readPage: unexpected })).isError)
  }
  let event
  const pages = createPageRequests({ timeout: 25, images: false, bus: {
    requestPage(project, user, window, data) { event = data; return true },
  } })
  const result = pages.reader('p', 'u', pageView)(input)
  const reply = { requestId: event.requestId, windowId, result: visual }
  assert.throws(() => pages.answer('q', 'u', reply), /expired/)
  assert.throws(() => pages.answer('p', 'other', reply), /expired/)
  assert.throws(() => pages.answer('p', 'u', { ...reply, result: { ...visual, image: '/9j/AAAA' } }), /Unexpected/)
  assert.ok(!pageReply.safeParse({ ...reply, result: { ...visual, content: 'a'.repeat(24001) } }).success)
  assert.equal((await result).error, 'editor_timeout')
  assert.throws(() => pages.answer('p', 'u', reply), /expired/)
})

test('desktop freshness requires a matching successful local build and settled edits', async () => {
  let event
  const pages = createPageRequests({
    bus: { requestPage(p, u, w, data) { event = data; return true } },
    builds: { latest: () => ({ id: 'local', status: 'success', fingerprint: 'a' }), fingerprint: () => 'a' },
  })
  async function read(buildId, pendingEdits = false) {
    const result = pages.reader('p', 'u', pageView)({ view: 'pdf', page: 5 })
    pages.answer('p', 'u', { windowId, requestId: event.requestId, result: { ...visual, source: 'desktop', buildId, pendingEdits } })
    return (await result).freshness
  }
  assert.equal(await read('local'), 'current')
  assert.equal(await read('other'), 'unknown')
  assert.equal(await read('local', true), 'unknown')
})
