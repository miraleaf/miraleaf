import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

/*
 * The two languages of the Account page: the interface's, kept with the account
 * so every browser and the desktop app follow it, and the one agents write in.
 * Both are English unless chosen.
 */

test('languages are kept with the account, English unless chosen', async () => {
  const app = await boot()
  try {
    const ada = client(app.base)
    await ada.register('ada-lang@example.com', 'Ada')
    let me = (await ada.get('/api/me')).data.user
    assert.equal(me.uiLanguage, null, 'no interface language until chosen: the browser keeps its own (English)')
    assert.equal(me.agentLanguage, 'en')

    // A language picked on the sign-up form is the account's interface language.
    const ben = client(app.base)
    const signed = await ben.post('/api/auth/register', { email: 'ben-lang@example.com', name: 'Ben', password: 'correct horse battery', uiLanguage: 'zh' })
    assert.equal(signed.status, 201)
    assert.equal(signed.data.user.uiLanguage, 'zh')
    assert.equal(signed.data.user.agentLanguage, 'en', 'agents still write in English')

    assert.equal((await ada.patch('/api/account/preferences', { uiLanguage: 'zh', agentLanguage: 'zh' })).status, 200)
    me = (await ada.get('/api/me')).data.user
    assert.deepEqual([me.uiLanguage, me.agentLanguage], ['zh', 'zh'])
    assert.equal((await ada.patch('/api/account/preferences', { agentLanguage: 'en' })).data.agentLanguage, 'en')
    me = (await ada.get('/api/me')).data.user
    assert.deepEqual([me.uiLanguage, me.agentLanguage], ['zh', 'en'], 'one changed, the other kept')
    assert.equal((await ada.patch('/api/account/preferences', { agentLanguage: 'fr' })).status, 400)

    // Changed by the person only: an access token cannot.
    const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Paper', template: 'paper' })
    const token = (await ada.post('/api/tokens', { name: 'agent', projectId, scope: 'agent' })).data.token
    const viaToken = await fetch(`${app.base}/api/account/preferences`, { method: 'PATCH', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentLanguage: 'zh' }) })
    assert.equal(viaToken.status, 403)

    // A review round asked for in the Reviewer panel is written in the agent language, whatever the client sends.
    assert.equal((await ada.post(`/api/projects/${projectId}/reviews`, { venue: 'generic', language: 'zh' })).status, 202)
    const [round] = (await ada.get(`/api/projects/${projectId}/reviews`)).data.rounds
    assert.equal(round.language, 'en')

    // An outside agent is told the language with each request and in the user's context.
    const paper = new Miraleaf({ url: app.base, token }).project()
    await ada.patch('/api/account/preferences', { agentLanguage: 'zh' })
    const context = await paper.call('get_user_context', {})
    assert.match(context.language, /Chinese/)
    await ada.post(`/api/projects/${projectId}/agent/messages`, { text: 'Tighten the abstract.' })
    const taken = await paper.call('take_request', {})
    const request = taken.request ?? taken
    assert.match(request.language ?? '', /Chinese/, JSON.stringify(taken).slice(0, 400))
  } finally { await app.stop() }
})

test('the built-in agent is told the agent language with every turn', async () => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const user = client(app.base)
    await user.register('lang-agent@example.com', 'Lang')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Paper', template: 'paper' })
    const turn = async text => {
      const before = llm.requests.length
      assert.equal((await user.post(`/api/projects/${projectId}/agent/messages`, { text: `${text} MOCK:${JSON.stringify({ steps: [], final: 'ok' })}` })).status, 202)
      await waitFor(async () => !(await user.get(`/api/projects/${projectId}/agent`)).data.busy && llm.requests.length > before, 30_000, 100)
      return llm.requests[before].body
    }
    let body = await turn('Hello')
    assert.match(JSON.stringify(body.system), /agent language the <miraleaf-context> block names/)
    assert.match(JSON.stringify(body.messages), /agent language: English/)
    await user.patch('/api/account/preferences', { agentLanguage: 'zh' })
    body = await turn('Hello again')
    assert.match(JSON.stringify(body.messages.at(-1)), /agent language: Chinese/)
  } finally { await app.stop(); await llm.close?.() }
})
