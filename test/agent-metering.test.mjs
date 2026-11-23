import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { createDshBackend } from '../lib/agent/dsh.mjs'
import { weigh } from '../lib/agent/usage.mjs'

// A turn's model calls are counted as each one returns (lib/agent/index.mjs, meterFor), so a turn that
// fails or is cleared half way has still used them. Every mock call reports 100 input and 20 output tokens.
const CALL = 100 + 20 * 4
const weights = { cached: 0.02, output: 4 }

const [major, minor] = process.versions.node.split('.').map(Number)
let dshInstalled = true
try { await import('@deepseek-ai/dsh-sdk-client') } catch { dshInstalled = false }
const dshReady = (major > 24 || (major === 24 && minor >= 9)) && dshInstalled
const backends = ['direct', 'dsh']
const skipFor = backend => backend === 'dsh' && !dshReady && 'needs Node >= 24.9 and @deepseek-ai/dsh-sdk-client'

async function open(backend) {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: backend, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  const user = client(app.base)
  await user.register(`meter-${backend}@example.com`, 'Meter')
  const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Metering', template: 'paper' })
  const usage = async () => (await user.get('/api/account')).data.usage.aiTokens
  const idle = () => waitFor(async () => {
    const state = (await user.get(`/api/projects/${projectId}/agent`)).data
    return state.busy ? null : state
  }, 60_000, 100)
  return { llm, app, user, projectId, usage, idle, async close() { await app.stop(); await llm.close() } }
}

for (const backend of backends) {
  test(`${backend}: a turn that fails at its third model call has paid for the two before it`, { timeout: 120_000, skip: skipFor(backend) }, async () => {
    const t = await open(backend)
    try {
      const script = { steps: [{ tool: 'project_overview' }, { tool: 'get_user_context' }, { fail: 400 }], final: 'never' }
      assert.equal((await t.user.post(`/api/projects/${t.projectId}/agent/messages`, { text: `MOCK:${JSON.stringify(script)}` })).status, 202)
      await waitFor(async () => (await t.user.get(`/api/projects/${t.projectId}/agent`)).data.messages.some(message => message.role === 'error'), 60_000, 100)
      await t.idle()
      assert.equal(await t.usage(), 2 * CALL)
    } finally {
      await t.close()
    }
  })

  test(`${backend}: calls are counted while the turn runs, and clearing the conversation does not undo them`, { timeout: 120_000, skip: skipFor(backend) }, async () => {
    const t = await open(backend)
    try {
      const script = { steps: [{ tool: 'project_overview' }, { tool: 'get_user_context' }, { tool: 'project_overview', delay: 3000 }], final: 'done' }
      assert.equal((await t.user.post(`/api/projects/${t.projectId}/agent/messages`, { text: `MOCK:${JSON.stringify(script)}` })).status, 202)
      // The third call is still waiting: the first two are already on the account.
      await waitFor(async () => await t.usage() >= 2 * CALL, 30_000, 50)
      assert.equal((await t.user.get(`/api/projects/${t.projectId}/agent`)).data.busy, true)
      assert.equal((await t.user.del(`/api/projects/${t.projectId}/agent`)).status, 200)
      await t.idle()
      assert.ok(await t.usage() >= 2 * CALL)
    } finally {
      await t.close()
    }
  })
}

test('DeepSeek Harness usage is weighed with its own field names, cache writes as input', () => {
  assert.equal(weigh({ inputTokens: 10, cacheReadTokens: 1000, cacheWriteTokens: 30, outputTokens: 5, totalTokens: 1045 }, weights), 10 + 30 + 1000 * 0.02 + 5 * 4)
})

/**
 * A stand-in for the Harness SDK (the real one needs Node >= 24.9): `run` plays
 * scripted session events one by one, then finishes, or waits until the
 * harness is closed and rejects as the SDK does when its transport goes away.
 */
function fakeHarness(script) {
  const made = []
  class FakeHarness {
    constructor(options) { this.options = options; this.closed = false; this.waiting = null; made.push(this) }
    async resumeSession(id) { return { id } }
    async run(prompt, { onNotification }) {
      for (const event of script.events) {
        await new Promise(resolve => setImmediate(resolve))
        if (this.closed) throw new Error('SDK client is closing')
        onNotification({ method: 'session.event', params: { event } })
      }
      await new Promise(resolve => setImmediate(resolve))
      if (this.closed) throw new Error('SDK client is closing')
      if (script.finish) return { sessionId: 's1', finalResponse: script.finish, finishReason: 'stop' }
      return new Promise((resolve, reject) => { this.waiting = reject })
    }
    async close() { this.closed = true; this.waiting?.(new Error('SDK client is closing')) }
  }
  return { FakeHarness, made }
}

const step = (usage, calls = 1) => ({
  type: 'assistant/message',
  data: { message: { content: Array.from({ length: calls }, (_, index) => ({ type: 'tool-call', id: `c${index}`, name: 'mcp__miraleaf__read_file', arguments: '{}' })) }, usage },
})

function dshBackend(Harness, ai = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-dsh-meter-'))
  const grants = new Map()
  const mcp = { grants, grant: () => { const token = `t${grants.size}`; grants.set(token, {}); return token }, revoke: token => grants.delete(token) }
  const sql = { get: () => null, run: () => ({ changes: 1 }) }
  const config = { dataDir, port: 0, ai: { apiKey: 'k', baseUrl: 'http://127.0.0.1:1', model: 'm', maxTokens: 100, maxSessions: 4, idleMinutes: 5, dshBin: '', weights, ...ai } }
  const backend = createDshBackend(config, { mcp, sql, Harness })
  return { backend, async close() { await backend.close(); fs.rmSync(dataDir, { recursive: true, force: true }) } }
}

const turn = (meter, extra = {}) => ({ key: 'p:u', projectId: 'p', user: { id: 'u' }, system: 's', prompt: 'go', context: () => null, onEvent: () => {}, meter, ...extra })

test('dsh backend: each call and the summarising call reach the meter, and clearing mid-turn keeps them counted', async () => {
  const { FakeHarness } = fakeHarness({ events: [step({ inputTokens: 100, outputTokens: 20 }), { type: 'compaction/summary', data: { usage: { inputTokens: 50, cacheReadTokens: 1000, outputTokens: 10 } } }, step({ inputTokens: 100, outputTokens: 20 })] })
  const { backend, close } = dshBackend(FakeHarness)
  try {
    const seen = []
    const running = backend.run(turn(cost => { seen.push(cost); return true }))
    await waitFor(() => seen.length === 3)
    await backend.reset('p:u', { projectId: 'p', userId: 'u' })
    await assert.rejects(running, /closing/)
    assert.deepEqual(seen, [CALL, 50 + 1000 * 0.02 + 40, CALL])
  } finally {
    await close()
  }
})

test('dsh backend: a meter that says stop closes the runtime and ends the turn as stopped, not failed', async () => {
  const { FakeHarness, made } = fakeHarness({ events: [step({ inputTokens: 100, outputTokens: 20 }), step({ inputTokens: 100, outputTokens: 20 }), step({ inputTokens: 100, outputTokens: 20 })] })
  const { backend, close } = dshBackend(FakeHarness)
  try {
    const seen = []
    const result = await backend.run(turn(cost => { seen.push(cost); return seen.length < 2 }))
    assert.equal(result.stopped, true)
    assert.equal(result.usage, 2 * CALL)
    assert.deepEqual(seen, [CALL, CALL], 'the third call never came')
    assert.equal(made[0].closed, true)
  } finally {
    await close()
  }
})

test('dsh backend: the last step of a turn is not cut off, whatever the meter says', async () => {
  const { FakeHarness, made } = fakeHarness({ events: [step({ inputTokens: 100, outputTokens: 20 }, 0)], finish: 'All done.' })
  const { backend, close } = dshBackend(FakeHarness)
  try {
    const result = await backend.run(turn(() => false))
    assert.equal(result.stopped, false)
    assert.equal(result.text, 'All done.')
    assert.equal(made[0].closed, false)
  } finally {
    await close()
  }
})

test('dsh backend: a call that left no message is counted too, by its usage or by what it streamed', async () => {
  const usageChunk = { type: 'chunk', time: 1, chunk: { type: 'usage', usage: { inputTokens: 100, outputTokens: 20 } } }
  const cutOff = { type: 'text-chunks', time0: 1, index: 0, dt: [0, 1], texts: ['abcdef', 'ghi'] }
  const { FakeHarness } = fakeHarness({ events: [{ type: 'assistant/attempt', data: { stream: [usageChunk] } }, { type: 'assistant/attempt', data: { stream: [cutOff] } }, { type: 'assistant/attempt', data: { stream: [] } }], finish: 'ok' })
  const { backend, close } = dshBackend(FakeHarness)
  try {
    const seen = []
    await backend.run(turn(cost => { seen.push(cost); return true }))
    assert.deepEqual(seen, [CALL, 3 * 4], 'nine characters streamed: three output tokens; an empty attempt costs nothing')
  } finally {
    await close()
  }
})

test('dsh backend: one person holds at most maxSessionsPerUser runtimes, so others still find room', async () => {
  const { FakeHarness, made } = fakeHarness({ events: [] })
  const { backend, close } = dshBackend(FakeHarness, { maxSessionsPerUser: 2 })
  const running = count => waitFor(() => made.filter(harness => harness.waiting && !harness.closed).length === count)
  const clear = key => backend.reset(key, { projectId: key.split(':')[0], userId: key.split(':')[1] })
  try {
    const mine = key => backend.run(turn(null, { key, projectId: key.split(':')[0] }))
    const held = [mine('p1:u'), mine('p2:u')]
    await assert.rejects(mine('p3:u'), error => error.status === 429 && /2 agent sessions/.test(error.message))
    // Someone else is not held back by it.
    const other = backend.run(turn(null, { key: 'p1:v', projectId: 'p1', user: { id: 'v' } }))
    await running(3)
    // A turn that ends gives its place back.
    await clear('p1:u')
    await assert.rejects(held[0], /closing/)
    const third = mine('p3:u')
    await running(3)
    for (const key of ['p2:u', 'p3:u', 'p1:v']) await clear(key)
    const settled = await Promise.allSettled([held[1], other, third])
    assert.deepEqual(settled.map(result => result.status), ['rejected', 'rejected', 'rejected'])
  } finally {
    await close()
  }
})

test('only signed-in accounts reach the model: no route that calls it answers a visitor or a narrow token', async () => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com', 'Owner')
    const projectId = (await owner.post('/api/projects', { name: 'P', template: 'paper' })).data.id
    const routes = [
      `/api/projects/${projectId}/agent/messages`, `/api/projects/${projectId}/reviews`,
      `/api/projects/${projectId}/comments/none/agent`, `/api/projects/${projectId}/comments/none/replies`,
      '/api/library/items/none/ask', '/api/library/items/none/extract',
    ]
    const body = { text: 'hello', content: '@agent hello', question: 'what?', venue: 'generic' }
    const visitor = client(app.base)
    for (const url of routes) assert.equal((await visitor.call('POST', url, body)).status, 401, url)
    for (const scope of ['agent', 'library', 'ontology']) {
      const { token } = (await owner.post('/api/tokens', { name: scope, scope, ...(scope === 'library' ? {} : { projectId }) })).data
      for (const url of routes) assert.ok([401, 403].includes((await visitor.call('POST', url, body, { authorization: `Bearer ${token}` })).status), `${scope} ${url}`)
    }
    assert.equal(llm.requests.length, 0)
  } finally {
    await app.stop()
    await llm.close()
  }
})
