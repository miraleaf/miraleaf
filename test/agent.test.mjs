import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'

const script = {
  steps: [
    { tool: 'project_overview' },
    { tool: 'get_user_context' },
    { tool: 'read_file', input: { path: 'sections/method.tex', start_line: 1, end_line: 20 } },
    { tool: 'propose_edit', input: { path: 'sections/method.tex', rationale: 'Clearer verb.', edits: [{ old_text: 'We use a masking ratio of', new_text: 'We adopt a masking ratio of' }] } },
    { tool: 'ontology_add_claim', input: { path: 'sections/experiments.tex', quote: 'Masked pretraining improves', title: 'Pretraining helps' } },
    { tool: 'add_comment', input: { path: 'sections/method.tex', quote: 'prototype classifier', text: 'Cite the prototype classifier.' } },
  ],
  final: '我提出了一处修改，并登记了一个声明。',
}

async function scenario(backend) {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: backend, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const user = client(app.base)
    await user.register('agent-user@example.com', 'Agent User')
    const status = (await user.get('/api/config')).data.ai
    assert.equal(status.backend, backend)
    assert.equal(status.ready, true)
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Agent test', template: 'paper' })
    await user.post(`/api/projects/${projectId}/agent/context`, {
      file: 'sections/method.tex', line: 9,
      selection: { file: 'sections/method.tex', fromLine: 9, toLine: 10, text: 'We use a masking ratio of $\\rho = 0.75$' },
    })
    const sent = await user.post(`/api/projects/${projectId}/agent/messages`, { text: `请润色这句。 MOCK:${JSON.stringify(script)}` })
    assert.equal(sent.status, 202)
    const done = await waitFor(async () => {
      const state = await user.get(`/api/projects/${projectId}/agent`)
      const last = state.data.messages.at(-1)
      return !state.data.busy && (last?.role === 'error' || last?.content?.text === script.final) ? state.data : null
    }, 120_000, 200)
    const errors = done.messages.filter(message => message.role === 'error')
    assert.deepEqual(errors, [], JSON.stringify(errors))
    const toolNames = done.messages.filter(message => message.role === 'tool').map(message => message.content.name)
    assert.deepEqual(toolNames, script.steps.map(step => step.tool))
    // The user's selection reached the model inside the context block.
    const firstPrompt = JSON.stringify(llm.requests[0].body.messages)
    assert.match(firstPrompt, /miraleaf-context/)
    assert.match(firstPrompt, /We use a masking ratio of/)
    // Tool side effects are real but reviewable.
    const proposals = (await user.get(`/api/projects/${projectId}/proposals?status=open`)).data
    assert.equal(proposals.length, 1)
    assert.equal(proposals[0].path, 'sections/method.tex')
    assert.equal(proposals[0].hunks.length, 1)
    assert.match(proposals[0].hunks[0].added.join('\n'), /We adopt a masking ratio/)
    const method = (await user.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'sections/method.tex')
    const raw = (await user.get(`/api/projects/${projectId}/files/${method.id}/raw`)).data.toString()
    assert.match(raw, /We use a masking ratio/, 'the file must not change before the user accepts')
    const graph = (await user.get(`/api/projects/${projectId}/ontology`)).data
    assert.equal(graph.nodes.filter(node => node.kind === 'claim').length, 1)
    const comments = (await user.get(`/api/projects/${projectId}/comments`)).data
    assert.equal(comments[0].byAgent, true)
    // Accepting applies the change.
    const accepted = await user.post(`/api/projects/${projectId}/proposals/${proposals[0].id}/accept`, { hunk: 'all' })
    assert.equal(accepted.data.outcomes[0].ok, true)
    const after = (await user.get(`/api/projects/${projectId}/files/${method.id}/raw`)).data.toString()
    assert.match(after, /We adopt a masking ratio/)
    const account = (await user.get('/api/account')).data
    assert.ok(account.usage.aiTokens > 0)

    // A reply that mentions @agent hands it the thread: its proposal answers the thread.
    const idle = text => waitFor(async () => {
      const state = await user.get(`/api/projects/${projectId}/agent`)
      const last = state.data.messages.at(-1)
      return !state.data.busy && (last?.role === 'error' || last?.content?.text === text) ? state.data : null
    }, 120_000, 200)
    const at = after.indexOf('prototype classifier')
    const { data: thread } = await user.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: at, end: at + 20, quote: 'prototype classifier', content: 'Too vague.' })
    const fix = (word, final, id = thread.id) => `MOCK:${JSON.stringify({ steps: [
      { tool: 'propose_edit', input: { path: 'sections/method.tex', rationale: 'Name the classifier.', edits: [{ old_text: 'prototype classifier', new_text: `${word} prototype classifier` }] } },
      { tool: 'reply_comment', input: { comment_id: id, text: `I proposed "${word} prototype classifier".` } },
    ], final })}`
    const mention = await user.post(`/api/projects/${projectId}/comments/${thread.id}/replies`, { content: `@agent please name it ${fix('nearest', 'first answer')}` })
    assert.equal(mention.data.agent, 'started')
    assert.deepEqual((await idle('first answer')).messages.filter(message => message.role === 'error'), [])
    const threadNow = async (id = thread.id) => (await user.get(`/api/projects/${projectId}/comments`)).data.find(comment => comment.id === id)
    let open = (await user.get(`/api/projects/${projectId}/proposals?status=open`)).data
    assert.equal(open.length, 1)
    assert.equal(open[0].commentId, thread.id, 'the proposal answers the thread without the model saying so')
    let current = await threadNow()
    assert.deepEqual(current.proposals.map(proposal => proposal.status), ['open'])
    assert.equal(current.replies.at(-1).byAgent, true)
    // Rejecting it leaves the thread open; an accepted one resolves it.
    await user.post(`/api/projects/${projectId}/proposals/${open[0].id}/reject`, { hunk: 0 })
    current = await threadNow()
    assert.equal(current.resolved, false)
    const { data: other } = await user.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: at, end: at + 20, quote: 'prototype classifier', content: 'Which one?' })
    const again = await user.post(`/api/projects/${projectId}/comments/${other.id}/agent`, { instruction: fix('cosine', 'second answer', other.id) })
    assert.equal(again.status, 202)
    await idle('second answer')
    open = (await user.get(`/api/projects/${projectId}/proposals?status=open`)).data
    assert.equal(open[0].commentId, other.id)
    await user.post(`/api/projects/${projectId}/proposals/${open[0].id}/accept`, { hunk: 'all' })
    assert.equal((await threadNow(other.id)).resolved, true, 'accepting the answer resolves the thread')
    assert.equal((await threadNow()).resolved, false)
    assert.match((await user.get(`/api/projects/${projectId}/files/${method.id}/raw`)).data.toString(), /cosine prototype classifier/)
    return { requests: llm.requests }
  } finally {
    await app.stop()
    await llm.close()
  }
}

test('direct DeepSeek Messages loop drives the project tools', { timeout: 120_000 }, async () => {
  const { requests } = await scenario('direct')
  assert.equal(requests[0].headers['x-api-key'], 'test-key')
  assert.ok(requests[0].body.tools.some(tool => tool.name === 'propose_edit'))
})

const nodeOk = Number(process.versions.node.split('.')[0]) > 24 || (Number(process.versions.node.split('.')[0]) === 24 && Number(process.versions.node.split('.')[1]) >= 9)
let dshInstalled = true
try { await import('@deepseek-ai/dsh-sdk-client') } catch { dshInstalled = false }

test('DeepSeek Harness (dsh) drives the same tools over MCP', { timeout: 240_000, skip: !(nodeOk && dshInstalled) && 'needs Node >= 24.9 and @deepseek-ai/dsh-sdk-client' }, async () => {
  const { requests } = await scenario('dsh')
  const offered = requests[0].body.tools.map(tool => tool.name)
  assert.ok(offered.includes('mcp__miraleaf__propose_edit'), offered.join(','))
  // The locked-down profile must not expose a shell or filesystem writes.
  assert.ok(!offered.some(name => /bash|shell|write|edit$/i.test(name) && !name.startsWith('mcp__miraleaf__')), offered.join(','))
})
