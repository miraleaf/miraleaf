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
