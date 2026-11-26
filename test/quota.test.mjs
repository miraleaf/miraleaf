import test from 'node:test'
import assert from 'node:assert/strict'
import { splitUsage, weigh } from '../lib/agent/usage.mjs'
import { boot, client } from './helpers.mjs'

test('a self-hosted instance: no limits, no billing, AI usage counted', async () => {
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('self@example.com')
    const account = (await user.get('/api/account')).data
    assert.equal(account.mode, 'selfhost')
    assert.deepEqual(account.limits, {})
    assert.equal(account.usage.aiTokens, 0)
    // No cap on one person's agent runtimes and no allowance, whether or not a deployment's plugin is installed but off.
    assert.equal(app.config.ai.maxSessionsPerUser, 0)
    assert.equal(app.quota.aiRemaining({ id: 'anyone' }), Infinity)
    for (const route of ['checkout', 'portal', 'cancel']) assert.equal((await user.post(`/api/billing/${route}`, { plan: 'pro' })).status, 404)
    assert.equal((await fetch(`${app.base}/api/billing/webhook`, { method: 'POST', body: '{}' })).status, 404)
    const userId = app.sql.get("SELECT id FROM users WHERE email='self@example.com'").id
    app.quota.recordAi({ id: userId }, 1234.2)
    assert.equal((await user.get('/api/account')).data.usage.aiTokens, 1235)
    for (let n = 0; n < 3; n++) assert.equal((await user.post('/api/projects', { name: `P${n}`, template: 'blank' })).status, 201)
  } finally {
    await app.stop()
  }
})

test('usage is metered by cost: cached input is cheap, output is dear', () => {
  const weights = { cached: 0.02, output: 4 }
  // Anthropic style: cache reads are reported beside input_tokens.
  assert.deepEqual(splitUsage({ input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20 }), { input: 100, cached: 1000, output: 20 })
  assert.equal(weigh({ input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20 }, weights), 100 + 20 + 80)
  // OpenAI style: cached tokens are a part of the prompt tokens.
  assert.deepEqual(splitUsage({ inputTokens: 1100, cachedInputTokens: 1000, outputTokens: 20 }), { input: 100, cached: 1000, output: 20 })
  // Only a total and an output count.
  assert.deepEqual(splitUsage({ totalTokens: 120, outputTokens: 20 }), { input: 100, cached: 0, output: 20 })
  assert.equal(weigh(undefined, weights), 0)
})

test('the library\'s model calls run one at a time per person, so each is checked against what the one before spent', async () => {
  const { createLibraryAi } = await import('../lib/library-ai.mjs')
  // An allowance of 50 units; every call costs 32 (20 in, 3 out weighted ×4): the second call crosses it, the third is refused.
  const spent = new Map()
  const quota = {
    checkAi(user) { if ((spent.get(user.id) ?? 0) >= 50) throw Object.assign(new Error('quota'), { status: 402 }) },
    recordAi(user, amount) { spent.set(user.id, (spent.get(user.id) ?? 0) + amount) },
  }
  let running = 0
  let most = 0
  let calls = 0
  const model = async () => {
    calls++
    most = Math.max(most, ++running)
    await new Promise(resolve => setTimeout(resolve, 15))
    running--
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 20, output_tokens: 3 } }))
  }
  const ai = createLibraryAi({ ai: { backend: 'direct', apiKey: 'k', baseUrl: 'http://model.invalid', model: 'm', maxTokens: 100, weights: { cached: 0.02, output: 4 } } }, quota, { fetch: model })
  const ann = { id: 'ann' }
  const results = await Promise.allSettled(Array.from({ length: 40 }, () => ai.complete(ann, { system: 's', prompt: 'p' })))
  const statuses = results.map(result => result.status === 'fulfilled' ? 200 : result.reason.status)
  assert.equal(most, 1, 'never two of one person\'s calls at once')
  assert.deepEqual([calls, spent.get('ann')], [2, 64])
  assert.deepEqual([statuses.filter(status => status === 200).length, statuses.filter(status => status === 402).length, statuses.filter(status => status === 429).length], [2, 3, 35])
  // Two people do not wait for each other, and a line that has emptied takes calls again.
  most = 0
  await Promise.all([ai.complete({ id: 'ben' }, { system: 's', prompt: 'p' }), ai.complete({ id: 'cy' }, { system: 's', prompt: 'p' })])
  assert.equal(most, 2)
  assert.equal(await ai.complete({ id: 'ben' }, { system: 's', prompt: 'p' }), 'ok')
})
