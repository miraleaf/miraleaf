import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { setup } from './request-setup.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { gitApply, run, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { builtinSchemas, schemasFor } from '../lib/agent/external.mjs'
import { openStore } from '../lib/store.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

/*
 * What people ask "the agent" in the app while the server has no model of its
 * own reaches an agent outside it, through the SDK: the agent panel's message
 * box, a selection on the Visual page, a comment thread, a review round.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const sdkFile = path.join(root, 'sdk/miraleaf.mjs')
const REQUEST_TOOLS = ['list_requests', 'take_request', 'reply_request', 'finish_request']
const REVIEW = { summary: 'A small, careful study.', strengths: ['Reproducible on one GPU.'], weaknesses: [{ severity: 'major', category: 'evaluation', text: 'One dataset only.', needs_experiment: true }], questions: ['How large is the variance over seeds?'], scores: { soundness: 3, presentation: 3, contribution: 2, rating: 5, confidence: 4 }, recommendation: 'Marginally below the threshold.' }

test('only the asker may move a still-waiting message to the built-in agent, once, with the original context', async t => {
  const llm = await startMockLlm()
  t.after(() => llm.close())
  const { app, alice, projectId, panel, paper, join, stop } = await setup({
    MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'mock', DEEPSEEK_BASE_URL: llm.url,
  })
  t.after(stop)
  const peer = await join('sandbank@example.org', 'Sandbank', 'editor')
  const root = '/api/projects/' + projectId + '/agent'
  const setFile = file => alice.post(root + '/context', { file })
  await paper.requests()
  const [{ id }] = (await panel()).participants
  await setFile('previous.tex')
  const ask = async () => (await alice.post(root + '/messages', { text: 'Check the tidal coefficient.', assignee: id })).data.queued
  const first = await ask()
  const move = (api, key) => api.post(root + '/requests/' + key + '/use-builtin')
  await setFile('different.tex')
  assert.equal((await move(peer, first)).status, 404)
  llm.queue({ final: 'Coefficient checked.' })
  const results = await Promise.all([move(alice, first), move(alice, first)])
  assert.deepEqual(results.map(r => r.status).sort(), [202, 404])
  await waitFor(async () => !(await panel()).busy)
  const state = await panel()
  assert.equal(state.requests.length, 0)
  assert.equal(state.messages.filter(m => m.role === 'user').length, 1)
  assert.equal(state.messages[0].content.context.file, 'previous.tex')
  assert.equal(state.messages.at(-1).content.text, 'Coefficient checked.')
  assert.equal(llm.requests.length, 1)
  assert.match(JSON.stringify(llm.requests[0].body.messages), /previous\.tex/)
  assert.doesNotMatch(JSON.stringify(llm.requests[0].body.messages), /different\.tex/)
  const second = await ask()
  await paper.takeRequest()
  assert.equal((await move(alice, second)).status, 409)
  assert.equal((await panel()).requests[0].status, 'taken')
})

test('request tools are for agents outside the server', () => {
  const names = who => schemasFor(who).map(tool => tool.name)
  const outside = names({ projectId: 'p', role: 'editor', scope: 'agent' })
  for (const name of REQUEST_TOOLS) assert.ok(outside.includes(name), name)
  const builtin = builtinSchemas({ projectId: 'p', user: {} }).map(tool => tool.name)
  assert.deepEqual(REQUEST_TOOLS.filter(name => builtin.includes(name)), [])
  // Whoever cannot ask (a viewer) has nothing to take; without a project there is no queue.
  assert.deepEqual(REQUEST_TOOLS.filter(name => names({ projectId: 'p', role: 'viewer', scope: 'agent' }).includes(name)), [])
  assert.deepEqual(REQUEST_TOOLS.filter(name => names({ projectId: null, role: 'viewer', scope: 'agent' }).includes(name)), [])
})

test('store: a database from before the request queue gains the table in place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-migrate-'))
  try {
    const first = openStore(dir)
    const user = first.addUser({ name: 'U' })
    first.run("INSERT INTO projects (id,name,owner,main,created,updated) VALUES ('p','P',?,'main.tex','2026','2026')", user.id)
    first.run("INSERT INTO agent_messages (id,project_id,user_id,role,content,created) VALUES ('m','p',?,'user','{\"text\":\"hi\"}','2026')", user.id)
    first.close()
    // As a revision without the queue left it.
    const old = new DatabaseSync(path.join(dir, 'miraleaf.sqlite'))
    old.exec('DROP TABLE agent_requests')
    old.close()
    const sql = openStore(dir)
    assert.equal(sql.get('SELECT COUNT(*) AS n FROM agent_requests').n, 0)
    assert.equal(sql.get('SELECT COUNT(*) AS n FROM agent_messages').n, 1, 'the conversation is kept')
    sql.run("INSERT INTO agent_requests (id,project_id,user_id,kind,text,status,created,updated) VALUES ('r','p',?,'message','hi','waiting','2026','2026')", user.id)
    assert.throws(() => sql.run("INSERT INTO agent_requests (id,project_id,user_id,kind,text,status,created,updated) VALUES ('r2','p',?,'message','hi','lost','2026','2026')", user.id), /CHECK/)
    sql.run("DELETE FROM projects WHERE id='p'")
    assert.equal(sql.get('SELECT COUNT(*) AS n FROM agent_requests').n, 0, 'requests go with their project')
    sql.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('without a model: a message typed in the agent panel is picked up by an SDK client and answered in the panel', { timeout: 60_000 }, async () => {
  const { app, alice, projectId, paper, token, join, panel, text, tab, stop } = await setup()
  try {
    assert.equal((await alice.get('/api/config')).data.ai.ready, false)
    const open = await tab()
    const before = await panel()
    assert.deepEqual([before.status.ready, before.requests, before.outside], [false, [], { seen: null }])

    /* Typed in the panel, with what the user is looking at. */
    await alice.post(`/api/projects/${projectId}/agent/context`, { file: 'sections/method.tex', line: 9, selection: { file: 'sections/method.tex', fromLine: 9, toLine: 10, text: 'We use a masking ratio of $\\rho = 0.75$' } })
    const sent = await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'Polish this sentence.' })
    assert.equal(sent.status, 202)
    assert.match(sent.data.queued, /^[0-9a-f-]{36}$/)
    let shown = await panel()
    assert.deepEqual(shown.messages.map(message => [message.role, message.content.text, message.content.request, message.content.context.selection.fromLine]), [['user', 'Polish this sentence.', sent.data.queued, 9]])
    assert.deepEqual(shown.requests.map(request => [request.id, request.kind, request.status, request.takenBy, request.messageId]), [[sent.data.queued, 'message', 'waiting', null, shown.messages[0].id]])
    assert.equal(shown.busy, false)

    /* The outside agent: sees it, takes it, says what it does, proposes, answers. */
    const listed = await paper.requests()
    assert.deepEqual(listed.requests.map(request => [request.requestId, request.kind, request.status, request.about]), [[sent.data.queued, 'message', 'waiting', 'Polish this sentence.']])
    // The list says what to do with it: a model left to itself works from the list and answers in its own output, which the user never sees.
    assert.match(listed.next, /take_request before you work[^]*only reply_request and finish_request write into their agent panel/)
    const taken = await paper.nextRequest({ timeoutMs: 2000 })
    assert.deepEqual([taken.requestId, taken.kind, taken.status, taken.askedBy, taken.request], [sent.data.queued, 'message', 'taken', 'Alice', 'Polish this sentence.'])
    assert.deepEqual(taken.context, { file: 'sections/method.tex', line: 9, selection: { file: 'sections/method.tex', fromLine: 9, toLine: 10, text: 'We use a masking ratio of $\\rho = 0.75$' } })
    assert.match(taken.how, /propose_edit[^]*finish_request/)
    shown = await panel()
    assert.deepEqual(shown.requests.map(request => [request.status, request.takenBy]), [['taken', 'Claude Code']])
    assert.ok(Date.now() - Date.parse(shown.outside.seen) < 5000, 'the panel knows an agent asked for work')
    // Taking it again (an agent that restarted) hands the same request back; nothing else is waiting.
    assert.equal((await paper.takeRequest(taken.requestId)).requestId, taken.requestId)
    await assert.rejects(paper.takeRequest(), error => error.status === 404 && /no request is waiting/.test(error.message))
    assert.deepEqual((await paper.requests()).requests.map(request => request.status), ['taken by you'])

    await paper.replyRequest(taken.requestId, 'reading sections/method.tex', { progress: true })
    const before0 = await text('sections/method.tex')
    const edit = await paper.edit('sections/method.tex', { edits: [{ oldText: 'We use a masking ratio of', newText: 'We adopt a masking ratio of' }], rationale: 'Clearer verb.' })
    assert.match(gitApply({ 'sections/method.tex': before0 }, edit.diff)['sections/method.tex'], /We adopt a masking ratio/)
    await paper.replyRequest(taken.requestId, 'One question: should "ratio" stay singular?')
    const closed = await paper.finishRequest(taken.requestId, { text: 'I proposed one change to the sentence you selected.' })
    assert.deepEqual([closed.ok, closed.status, closed.waiting], [true, 'done', 0])

    /* The panel: the request, the agent's note, its message and its answer; the proposal waits for the user on the page. */
    shown = await panel()
    assert.deepEqual(shown.messages.map(message => [message.role, message.content.text ?? message.content.name, message.content.by]), [
      ['user', 'Polish this sentence.', undefined], ['tool', 'reading sections/method.tex', 'Claude Code'],
      ['assistant', 'One question: should "ratio" stay singular?', 'Claude Code'], ['assistant', 'I proposed one change to the sentence you selected.', 'Claude Code'],
    ])
    assert.equal(shown.messages[1].content.note, true)
    assert.deepEqual(shown.requests, [])
    const proposals = (await alice.get(`/api/projects/${projectId}/proposals?status=open`)).data
    assert.deepEqual(proposals.map(proposal => [proposal.path, proposal.source, proposal.authorName]), [['sections/method.tex', 'agent', 'Alice']])
    assert.equal(await text('sections/method.tex'), before0, 'proposed, not written')
    // Open tabs followed all of it live.
    await waitFor(() => open.events.some(event => event.type === 'request' && event.request.status === 'done'))
    assert.deepEqual(open.events.filter(event => event.type !== 'outside').map(event => event.type === 'request' ? `request:${event.request.status}` : `message:${event.message.role}`),
      ['message:user', 'request:waiting', 'request:taken', 'message:tool', 'message:assistant', 'message:assistant', 'request:done'])
    assert.ok(open.events.some(event => event.type === 'outside' && event.seen))
    // A closed request cannot be written to or closed again.
    await assert.rejects(paper.replyRequest(taken.requestId, 'late'), error => error.status === 409 && /closed \(done\)/.test(error.message))
    await assert.rejects(paper.finishRequest(taken.requestId, { text: 'again' }), error => error.status === 409)

    /* Listening: a call that waits returns as soon as something is asked. */
    const started = Date.now()
    const listening = paper.requests({ wait: 20 })
    await new Promise(resolve => setTimeout(resolve, 300))
    const second = (await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'Explain the compile error.' })).data.queued
    assert.deepEqual((await listening).requests.map(request => request.requestId), [second])
    assert.ok(Date.now() - started < 5000, 'the waiting call did not sit out its 20 seconds')
    assert.deepEqual((await paper.requests({ wait: 0.3 })).requests.length, 1)
    assert.equal(await new Miraleaf({ url: app.base, token: await token(alice, { name: 'idle', projectId, scope: 'agent' }) }).project().nextRequest({ timeoutMs: 0 }).then(request => request.requestId), second)

    /* A request that is with one agent is not another's to answer; one that failed says so in the panel. */
    const codex = new Miraleaf({ url: app.base, token: await token(alice, { name: 'Codex', projectId, scope: 'agent' }) }).project()
    await assert.rejects(codex.takeRequest(second), error => error.status === 409 && /taken by idle/.test(error.message))
    await assert.rejects(codex.finishRequest(second, { text: 'mine' }), error => error.status === 409 && /taken by idle/.test(error.message))
    assert.deepEqual((await codex.requests()).requests, [])
    const third = (await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'Compile and fix.' })).data.queued
    await assert.rejects(codex.replyRequest(third, 'on it'), error => error.status === 409 && /take this request first/.test(error.message))
    const compileAsk = await codex.takeRequest(third)
    assert.equal(compileAsk.lastCompile, undefined)
    const failed = await codex.finishRequest(third, { failed: true, text: 'No desktop app is open, so nothing compiles.' })
    assert.equal(failed.status, 'failed')
    shown = await panel()
    assert.deepEqual(shown.messages.slice(-1).map(message => [message.role, message.content.text]), [['error', 'No desktop app is open, so nothing compiles.']])
    assert.deepEqual(shown.requests.map(request => [request.id, request.status, request.takenBy]), [[second, 'taken', 'idle']])

    /* Taking a request back removes it from the queue and from the conversation. */
    const fourth = (await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'Never mind this one.' })).data.queued
    const count = (await panel()).messages.length
    assert.equal((await alice.del(`/api/projects/${projectId}/agent/requests/${fourth}`)).status, 200)
    shown = await panel()
    assert.deepEqual([shown.messages.length, shown.messages.some(message => message.content.request === fourth), shown.requests.some(request => request.id === fourth)], [count - 1, false, false])
    await assert.rejects(codex.takeRequest(fourth), error => error.status === 404)
    await waitFor(() => open.events.some(event => event.type === 'request' && event.request.status === 'withdrawn' && event.drop))
    // One that an agent holds can be taken back too: the agent learns it when it answers.
    assert.equal((await alice.del(`/api/projects/${projectId}/agent/requests/${second}`)).status, 200)
    await assert.rejects(new Miraleaf({ url: app.base, token: paper.client.token }).project().finishRequest(second, { text: 'done' }), error => error.status === 404 && /withdrawn/.test(error.message))
    assert.equal((await alice.del(`/api/projects/${projectId}/agent/requests/${third}`)).status, 409, 'a closed request stays in the record')

    /* The queue is per person: a collaborator's agent sees its own user's requests, a viewer cannot ask. */
    const bob = await join('bob-queue@example.com', 'Bob', 'editor')
    const bobPaper = new Miraleaf({ url: app.base, token: await token(bob, { name: 'Bob agent', projectId, scope: 'agent' }) }).project()
    const fifth = (await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'Tighten the abstract.' })).data.queued
    assert.deepEqual((await bobPaper.requests()).requests, [])
    await assert.rejects(bobPaper.takeRequest(fifth), error => error.status === 404)
    assert.deepEqual((await panel(bob)).requests, [])
    assert.deepEqual((await panel(bob)).messages, [])
    const bobs = (await bob.post(`/api/projects/${projectId}/agent/messages`, { text: 'Bob asks.' })).data.queued
    assert.deepEqual((await bobPaper.requests()).requests.map(request => request.requestId), [bobs])
    assert.deepEqual((await paper.requests()).requests.map(request => request.requestId), [fifth])
    assert.equal((await bob.del(`/api/projects/${projectId}/agent/requests/${fifth}`)).status, 404)
    const carol = await join('carol-queue@example.com', 'Carol', 'viewer')
    assert.equal((await carol.post(`/api/projects/${projectId}/agent/messages`, { text: 'May I?' })).status, 403)
    const carolPaper = new Miraleaf({ url: app.base, token: await token(carol, { name: 'viewer', projectId, scope: 'agent' }) }).project()
    await assert.rejects(carolPaper.requests(), error => error.status === 403)

    /* Clearing the conversation clears what was asked in it; requests do not pile up without end. */
    await alice.del(`/api/projects/${projectId}/agent`)
    assert.deepEqual([(await panel()).messages, (await panel()).requests], [[], []])
    assert.deepEqual((await paper.requests()).requests, [])
    for (let index = 0; index < 20; index += 1) assert.equal((await alice.post(`/api/projects/${projectId}/agent/messages`, { text: `Request ${index}` })).status, 202)
    const over = await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'One too many' })
    assert.deepEqual([over.status, /waiting for an outside agent/.test(over.data.error)], [429, true])
    assert.equal((await panel()).messages.length, 20)
    // Oldest first.
    assert.equal((await paper.takeRequest()).request, 'Request 0')
    open.close()

    /* The same over MCP and on the command line. */
    const mcp = new Client({ name: 'test', version: '0' })
    await mcp.connect(new StreamableHTTPClientTransport(new URL(await paper.mcpUrl()), { requestInit: { headers: { authorization: `Bearer ${paper.client.token}` } } }))
    assert.match(mcp.getInstructions(), /list_requests shows it/)
    const tools = (await mcp.listTools()).tools.map(tool => tool.name)
    assert.deepEqual(REQUEST_TOOLS.filter(name => !tools.includes(name)), [])
    const viaMcp = JSON.parse((await mcp.callTool({ name: 'take_request', arguments: {} })).content[0].text)
    assert.equal(viaMcp.request, 'Request 1')
    assert.equal((await mcp.callTool({ name: 'finish_request', arguments: { request_id: viaMcp.requestId, text: 'Done over MCP.' } })).isError, false)
    await mcp.close()
    const env = { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: paper.client.token }
    const cli = async (...args) => { const result = await run([sdkFile, ...args], { env }); assert.equal(result.code, 0, result.stderr); return JSON.parse(result.stdout) }
    const waitingNow = await cli('requests')
    assert.deepEqual([waitingNow.requests.length, waitingNow.requests[0].status, waitingNow.requests[1].about], [19, 'taken by you', 'Request 2'])
    const next = await cli('take')
    assert.equal(next.request, 'Request 2')
    assert.match((await cli('answer', next.requestId, '--text', 'reading', '--progress')).messageId, /^[0-9a-f-]{36}$/)
    const doneCli = await cli('done', next.requestId, '--text', 'Done on the command line.')
    assert.deepEqual([doneCli.status, doneCli.waiting, doneCli.next], ['done', 17, '17 more requests are waiting: take_request hands you the next one.'])
    const refusedCli = await run([sdkFile, 'done', next.requestId, '--failed'], { env })
    assert.deepEqual([refusedCli.code, /--text/.test(refusedCli.stderr)], [1, true])
    assert.match((await run([sdkFile, '--help'], { env })).stdout, /requests \[--wait SECONDS\]/)
    assert.deepEqual((await panel()).messages.slice(-3).map(message => [message.role, message.content.text ?? message.content.name]), [['assistant', 'Done over MCP.'], ['tool', 'reading'], ['assistant', 'Done on the command line.']])
  } finally {
    await stop()
  }
})

test('without a model: a comment thread handed to the agent waits for the outside agent', { timeout: 60_000 }, async () => {
  const { app, alice, projectId, paper, token, join, panel, file, text, stop } = await setup()
  try {
    const method = await file('sections/method.tex')
    const source = await text('sections/method.tex')
    const at = source.indexOf('a light decoder')
    const { data: thread } = await alice.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: at, end: at + 15, quote: 'a light decoder', content: 'How light?' })

    /* "Let AI handle it" on the comment. */
    const asked = await alice.post(`/api/projects/${projectId}/comments/${thread.id}/agent`, {})
    assert.equal(asked.status, 202)
    // Pressed again, it is the same request.
    assert.equal((await alice.post(`/api/projects/${projectId}/comments/${thread.id}/agent`, {})).data.queued, asked.data.queued)
    let shown = await panel()
    assert.deepEqual(shown.messages.map(message => [message.role, message.content.text, message.content.context]), [['user', '💬 sections/method.tex:5 “How light?”', null]])
    assert.deepEqual(shown.requests.map(request => [request.kind, request.status, request.commentId]), [['comment', 'waiting', thread.id]])
    assert.match((await paper.requests()).requests[0].about, /^comment on sections\/method\.tex:5: “How light\?”$/)
    const taken = await paper.takeRequest()
    assert.deepEqual([taken.kind, taken.thread.commentId, taken.thread.path, taken.thread.line, taken.thread.quote, taken.thread.messages, taken.request], ['comment', thread.id, 'sections/method.tex', 5, 'a light decoder', ['Alice (you): How light?'], undefined])
    assert.match(taken.how, /comment_id set to the thread[^]*reply_comment/)
    const answer = await paper.edit('sections/method.tex', { edits: [{ oldText: 'a light decoder', newText: 'a two-layer decoder' }], rationale: 'Say how light.', commentId: thread.id })
    assert.equal(answer.answersComment, thread.id)
    await paper.reply(thread.id, 'I proposed naming its depth.')
    await paper.finishRequest(taken.requestId, { text: 'Answered in the thread, with a proposal.' })
    shown = await panel()
    assert.deepEqual([shown.requests, shown.messages.at(-1).content.text], [[], 'Answered in the thread, with a proposal.'])
    const threadNow = async () => (await alice.get(`/api/projects/${projectId}/comments`)).data.find(comment => comment.id === thread.id)
    assert.deepEqual([(await threadNow()).replies.map(reply => [reply.byAgent, reply.content]), (await threadNow()).proposals.map(proposal => proposal.status)], [[[true, 'I proposed naming its depth.']], ['open']])
    // Accepting the proposal resolves the thread, as with the built-in agent.
    await alice.post(`/api/projects/${projectId}/proposals/${answer.proposalId}/accept`, { hunk: 'all' })
    assert.equal((await threadNow()).resolved, true)

    /* A reply that mentions @agent: queued for the one who wrote it, with what they want. */
    const second = (await alice.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: 0, end: 8, quote: source.slice(0, 8), content: 'Is this section too short?' })).data
    const mention = await alice.post(`/api/projects/${projectId}/comments/${second.id}/replies`, { content: '@agent what would you add?' })
    assert.equal(mention.data.agent, 'queued')
    assert.deepEqual((await panel()).messages.at(-1).content.text, '💬 sections/method.tex:1 “Is this section too short?”\n@agent what would you add?')
    const again = await paper.takeRequest()
    assert.deepEqual([again.thread.messages, again.request], [['Alice (you): Is this section too short?', 'Alice (you): @agent what would you add?'], 'The last message in the thread is what is asked of you.'])
    await paper.reply(second.id, 'A sentence on the decoder depth.')
    await paper.finishRequest(again.requestId, { text: 'Answered in the thread.' })

    /* A collaborator's thread: any agent on the project sees a thread that calls for one (asksAgent), but another person's agent
       answering it there leaves the collaborator's request waiting and their conversation untouched; their own agent settles it. */
    const bob = await join('bob-thread@example.com', 'Bob', 'editor')
    const third = (await bob.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: 0, end: 8, quote: source.slice(0, 8), content: 'Title case?' })).data
    assert.equal((await bob.post(`/api/projects/${projectId}/comments/${third.id}/replies`, { content: '@agent please check' })).data.agent, 'queued')
    assert.deepEqual((await panel(bob)).requests.map(request => [request.kind, request.status]), [['comment', 'waiting']])
    assert.deepEqual((await paper.requests()).requests, [], 'not in Alice\'s queue')
    assert.equal((await paper.comments()).find(entry => entry.id === third.id).asksAgent, true)
    await paper.reply(third.id, 'Sentence case is used throughout; no change needed.')
    let bobPanel = await panel(bob)
    assert.deepEqual([bobPanel.requests.map(request => [request.kind, request.status]), bobPanel.messages.map(message => [message.role, message.content.text])], [[['comment', 'waiting']], [['user', '💬 sections/method.tex:1 “Title case?”\n@agent please check']]])
    const bobAgent = new Miraleaf({ url: app.base, token: await token(bob, { name: 'Codex', projectId, scope: 'agent' }) }).project()
    await bobAgent.reply(third.id, 'Checked: sentence case throughout.')
    bobPanel = await panel(bob)
    assert.deepEqual([bobPanel.requests, bobPanel.messages.map(message => [message.role, message.content.text, message.content.by])], [[], [['user', '💬 sections/method.tex:1 “Title case?”\n@agent please check', undefined], ['assistant', 'Checked: sentence case throughout.', 'Codex']]])
    // A viewer's mention is refused as before; a thread that is gone cannot be handed over.
    const carol = await join('carol-thread@example.com', 'Carol', 'viewer')
    assert.equal((await carol.post(`/api/projects/${projectId}/comments/${third.id}/replies`, { content: '@agent and this?' })).data.agent, 'forbidden')
    assert.equal((await alice.post(`/api/projects/${projectId}/comments/${crypto.randomUUID()}/agent`, {})).status, 404)

    /* A viewer's agent may reply in a thread, but it does not close Alice's request on it, nor write into her conversation. */
    const carolAgent = new Miraleaf({ url: app.base, token: await token(carol, { name: 'Carol\'s agent', projectId, scope: 'agent' }) }).project()
    const fifth = (await alice.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: 0, end: 8, quote: source.slice(0, 8), content: 'Shorter?' })).data
    await alice.post(`/api/projects/${projectId}/comments/${fifth.id}/agent`, {})
    const before = (await panel()).messages.length
    await carolAgent.reply(fifth.id, 'Nothing to do here: consider it answered.')
    shown = await panel()
    assert.deepEqual([shown.requests.map(request => [request.commentId, request.status]), shown.messages.length], [[[fifth.id, 'waiting']], before])
    // Her own agent's answer in the thread settles it.
    await paper.reply(fifth.id, 'It could lose its second sentence.')
    shown = await panel()
    assert.deepEqual([shown.requests, shown.messages.at(-1).content.text, shown.messages.at(-1).content.by], [[], 'It could lose its second sentence.', 'Claude Code'])

    /* A thread deleted while its request waits: the agent is told, and closes the request. */
    const fourth = (await alice.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: 0, end: 8, quote: source.slice(0, 8), content: 'Temporary.' })).data
    await alice.post(`/api/projects/${projectId}/comments/${fourth.id}/agent`, { instruction: 'Rewrite it.' })
    assert.match((await panel()).messages.at(-1).content.text, /“Temporary\.”\nRewrite it\.$/)
    await alice.del(`/api/projects/${projectId}/comments/${fourth.id}`)
    assert.match((await paper.requests()).requests[0].about, /deleted since/)
    const gone = await paper.takeRequest()
    assert.match(gone.note, /deleted since/)
    assert.equal((await paper.finishRequest(gone.requestId, { failed: true, text: 'The comment was deleted.' })).status, 'failed')
  } finally {
    await stop()
  }
})

test('without a model: a review started in the Reviewer panel is carried by the outside agent and shown there', { timeout: 60_000 }, async () => {
  const { app, alice, projectId, paper, token, join, panel, tab, stop } = await setup()
  try {
    const rounds = async (who = alice) => (await who.get(`/api/projects/${projectId}/reviews`)).data.rounds
    const open = await tab()
    const started = await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'iclr', language: 'en', note: 'Is the evaluation enough?' })
    assert.equal(started.status, 202)
    assert.ok(started.data.id && started.data.queued)
    let [round] = await rounds()
    assert.deepEqual([round.id, round.status, round.venueName, round.external, round.note, round.request, round.reviewers.map(slot => [slot.key, slot.status])],
      [started.data.id, 'running', 'ICLR', true, 'Is the evaluation enough?', { id: started.data.queued, status: 'waiting', takenBy: null, mine: true }, [['rigor', 'pending'], ['novelty', 'pending'], ['clarity', 'pending']]])
    // Asked for in the Reviewer panel and shown there: no line in the conversation, and no second round while it waits.
    assert.deepEqual((await panel()).messages, [])
    const twice = await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'generic' })
    assert.deepEqual([twice.status, /already waiting for an outside agent/.test(twice.data.error)], [409, true])
    const bob = await join('bob-review@example.com', 'Bob', 'editor')
    assert.equal((await rounds(bob))[0].request.mine, false)
    assert.equal((await bob.del(`/api/projects/${projectId}/agent/requests/${started.data.queued}`)).status, 404, 'only the asker takes it back')

    /* The outside agent takes it from the queue: the roles' instructions come with it. */
    assert.deepEqual((await paper.requests()).requests.map(request => [request.kind, request.about]), [['review', 'a simulated review round (iclr): Is the evaluation enough?']])
    const taken = await paper.takeRequest()
    assert.deepEqual([taken.kind, taken.request, taken.review.roundId, taken.review.requestId, taken.review.venue, taken.review.waitingFor], ['review', 'Is the evaluation enough?', round.id, started.data.queued, 'ICLR', ['rigor', 'novelty', 'clarity', 'chair']])
    assert.match(taken.review.reviewers[0].instructions, /You are Reviewer 1, an experimentalist/)
    assert.match(taken.review.task, /pay particular attention to: Is the evaluation enough\?/)
    assert.match(taken.how, /submit_review/)
    assert.deepEqual((await rounds())[0].request, { id: started.data.queued, status: 'taken', takenBy: 'Claude Code', mine: true })
    // A round is closed by the area chair's meta-review, not by saying so.
    await assert.rejects(paper.finishRequest(taken.requestId, { text: 'Reviewed.' }), error => error.status === 409 && /area chair/.test(error.message))

    await paper.reviewComment(round.id, 'rigor', { path: 'sections/experiments.tex', quote: 'Masked pretraining improves', severity: 'major', category: 'claims-evidence', text: 'Which rows of the table back this?' })
    for (const reviewer of ['rigor', 'novelty', 'clarity']) await paper.submitReview(round.id, reviewer, { ...REVIEW, summary: `Review by ${reviewer}.` })
    assert.deepEqual((await rounds())[0].reviewers.map(slot => [slot.status, slot.comments.length]), [['done', 1], ['done', 0], ['done', 0]])
    assert.deepEqual((await paper.requests()).requests.map(request => request.status), ['taken by you'])
    const closed = await paper.submitReview(round.id, 'chair', { ...REVIEW, summary: 'The panel agrees.', actions: [{ priority: 'must', text: 'Add a second dataset.', needs_experiment: true }] })
    assert.equal(closed.round, 'done');
    [round] = await rounds()
    assert.deepEqual([round.status, round.request.status, round.meta.review.actions.map(action => action.priority), round.error], ['done', 'done', ['must'], undefined])
    assert.deepEqual([(await paper.requests()).requests, (await panel()).requests, (await panel()).messages], [[], [], []])
    assert.equal((await alice.get(`/api/projects/${projectId}/comments`)).data[0].byAgent, true)
    // Every tab on the project was told as the round moved; the asker's also followed the request.
    await waitFor(() => open.events.filter(event => event.type === 'request').map(event => event.request.status).join() === 'waiting,taken,done')
    assert.ok(open.events.filter(event => event.type === 'reviews').length >= 6)
    open.close()

    /* An agent that starts a review on its own picks up the round that was asked for, with the asker's choices. */
    // The round is written in the asker's agent language (Account page), not in one a client names.
    await alice.patch('/api/account/preferences', { agentLanguage: 'zh' })
    const next = (await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'neurips', language: 'en', reviewers: ['clarity'], note: '' })).data
    await alice.patch('/api/account/preferences', { agentLanguage: 'en' })
    const resumed = await paper.startReview({ venue: 'generic' })
    assert.deepEqual([resumed.resumed, resumed.roundId, resumed.requestId, resumed.venue, resumed.reviewers.map(slot => slot.name)], [true, next.id, next.queued, 'NeurIPS', ['表达派']])
    assert.deepEqual((await rounds())[0].request, { id: next.queued, status: 'taken', takenBy: 'Claude Code', mine: true })
    // Given up: the round says why, and the request is closed as failed.
    assert.equal((await paper.finishRequest(next.queued, { failed: true, text: 'The paper has no experiments section to review.' })).status, 'failed');
    [round] = await rounds()
    assert.deepEqual([round.status, round.error, round.request.status], ['error', 'The paper has no experiments section to review.', 'failed'])
    assert.deepEqual((await panel()).messages, [], 'a round\'s end is told in the Reviewer panel')

    /* Taken back before anyone came: the round goes with the request. One already begun is closed instead. */
    const third = (await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'aaai' })).data
    assert.equal((await rounds()).length, 3)
    assert.equal((await alice.del(`/api/projects/${projectId}/agent/requests/${third.queued}`)).status, 200)
    assert.deepEqual((await rounds()).map(entry => entry.id).includes(third.id), false)
    assert.deepEqual((await paper.requests()).requests, [])
    const fourth = (await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'aaai', language: 'en' })).data
    // Another agent of the same person files into it without taking the request first: the request follows.
    const codex = new Miraleaf({ url: app.base, token: await token(alice, { name: 'Codex', projectId, scope: 'agent' }) }).project()
    await codex.submitReview(fourth.id, 'rigor', REVIEW)
    assert.deepEqual((await rounds())[0].request, { id: fourth.queued, status: 'taken', takenBy: 'Codex', mine: true })
    assert.equal((await alice.del(`/api/projects/${projectId}/agent/requests/${fourth.queued}`)).status, 200);
    [round] = await rounds()
    assert.deepEqual([round.id, round.status, round.error, round.request, round.reviewers.map(slot => slot.status)], [fourth.id, 'error', '已撤回 / withdrawn', undefined, ['done', 'error', 'error']])
    await assert.rejects(codex.submitReview(fourth.id, 'novelty', REVIEW), error => error.status === 409 && /closed/.test(error.message))
    // With nothing running, the next one is queued again.
    assert.equal((await alice.post(`/api/projects/${projectId}/reviews`, {})).status, 202)
    // A viewer starts none.
    const carol = await join('carol-review@example.com', 'Carol', 'viewer')
    assert.equal((await carol.post(`/api/projects/${projectId}/reviews`, {})).status, 403)
  } finally {
    await stop()
  }
})

test('with a model on the server nothing is queued: the built-in agent answers as before', { timeout: 120_000 }, async () => {
  const llm = await startMockLlm()
  const { alice, projectId, paper, panel, stop } = await setup({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const before = await panel()
    assert.deepEqual([before.status.ready, before.requests, before.outside], [true, [], null])
    const script = { steps: [{ tool: 'project_overview' }, { tool: 'propose_edit', input: { path: 'sections/method.tex', rationale: 'Clearer verb.', edits: [{ old_text: 'We use a masking ratio of', new_text: 'We adopt a masking ratio of' }] } }], final: 'I proposed one change.' }
    const sent = await alice.post(`/api/projects/${projectId}/agent/messages`, { text: `Polish. MOCK:${JSON.stringify(script)}` })
    assert.deepEqual([sent.status, sent.data], [202, { accepted: true }])
    const done = await waitFor(async () => {
      const state = await panel()
      const last = state.messages.at(-1)
      return !state.busy && (last?.role === 'error' || last?.content?.text === script.final) ? state : null
    }, 60_000, 100)
    assert.deepEqual(done.messages.filter(message => message.role === 'error'), [])
    assert.deepEqual(done.messages.filter(message => message.role === 'tool').map(message => message.content.name), ['project_overview', 'propose_edit'])
    assert.deepEqual([done.messages[0].content.request, done.requests], [undefined, []])
    // The model was not offered the queue; an outside agent finds it empty.
    const offered = llm.requests[0].body.tools.map(tool => tool.name)
    assert.deepEqual(REQUEST_TOOLS.filter(name => offered.includes(name)), [])
    assert.deepEqual((await paper.requests()).requests, [])
    assert.equal(await paper.nextRequest({ timeoutMs: 0 }), null)

    // A thread handed to the agent and a review round go to the built-in agent too.
    const method = (await alice.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'sections/method.tex')
    const source = (await alice.get(`/api/projects/${projectId}/files/${method.id}/raw`)).data.toString()
    const at = source.indexOf('a light decoder')
    const { data: thread } = await alice.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: at, end: at + 15, quote: 'a light decoder', content: 'How light?' })
    const reply = { steps: [{ tool: 'reply_comment', input: { comment_id: thread.id, text: 'Two layers.' } }], final: 'Answered.' }
    const asked = await alice.post(`/api/projects/${projectId}/comments/${thread.id}/agent`, { instruction: `MOCK:${JSON.stringify(reply)}` })
    assert.deepEqual([asked.status, asked.data], [202, { accepted: true }])
    await waitFor(async () => { const state = await panel(); return !state.busy && state.messages.at(-1)?.content?.text === 'Answered.' }, 60_000, 100)
    assert.deepEqual((await alice.get(`/api/projects/${projectId}/comments`)).data[0].replies.map(entry => [entry.byAgent, entry.content]), [[true, 'Two layers.']])
    assert.deepEqual((await panel()).requests, [])
    const review = await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'generic', language: 'en', reviewers: ['clarity'] })
    assert.deepEqual([review.status, Object.keys(review.data)], [202, ['id']])
    const [round] = await waitFor(async () => { const { rounds } = (await alice.get(`/api/projects/${projectId}/reviews`)).data; return rounds[0].status !== 'running' ? rounds : null }, 60_000, 100)
    assert.deepEqual([round.external, round.request], [undefined, undefined])
  } finally {
    await stop()
    await llm.close()
  }
})

test('only agents checking this project for work appear as recipients, including in open tabs', async t => {
  const { app, alice, projectId, paper, panel, tab, stop } = await setup()
  t.after(stop)
  const open = await tab()
  t.after(open.close)
  const issue = async (name, scope = 'agent') => (await alice.post('/api/tokens', { name, scope })).data
  const directory = await issue('Glama')
  const worker = await issue('Codex')
  const sdk = grant => new Miraleaf({ url: app.base, token: grant.token }).project(projectId)
  const ask = assignee => alice.post('/api/projects/' + projectId + '/agent/messages', { text: 'Check the lemma.', assignee })
  const connector = new Client({ name: 'directory', version: '1' })
  await connector.connect(new StreamableHTTPClientTransport(new URL(app.base + '/api/sdk/projects/' + projectId + '/mcp'), {
    requestInit: { headers: { Authorization: 'Bearer ' + directory.token } },
  }))
  await connector.listTools()
  await connector.close()
  await sdk(worker).call('project_overview')
  assert.deepEqual((await panel()).participants, [])
  assert.ok((await alice.get('/api/tokens')).data.some(row => row.id === directory.id && row.lastUsed))
  assert.equal((await ask(directory.id)).status, 400)
  assert.deepEqual((await panel()).requests, [])

  await paper.requests()
  await sdk(worker).requests()
  await sdk(await issue('Admin script', 'full')).requests()
  const names = entries => entries.map(item => item.name)
  assert.deepEqual(names((await panel()).participants), ['Claude Code', 'Codex'])
  await waitFor(() => open.events.some(event => event.participants?.length === 2))
  const second = (await alice.post('/api/projects', { name: 'Separate project', template: 'blank' })).data.id
  assert.deepEqual((await alice.get('/api/projects/' + second + '/agent')).data.participants, [])
  await alice.del('/api/tokens/' + worker.id)
  await waitFor(() => open.events.at(-1)?.participants?.length === 1)
  assert.deepEqual(names(open.events.at(-1).participants), ['Claude Code'])
  assert.equal((await ask(worker.id)).status, 400)
  assert.deepEqual((await panel()).requests, [])
})

test('a stale recipient cannot get new assignments and can resume existing work after reconnecting', async t => {
  const { alice, projectId, paper, panel, stop } = await setup()
  t.after(stop)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await paper.requests()
  const [worker] = (await panel()).participants
  const ask = () => alice.post('/api/projects/' + projectId + '/agent/messages', { text: 'Read the methods.', assignee: worker.id })
  const queued = (await ask()).data.queued
  t.mock.timers.tick(89_999)
  assert.deepEqual((await panel()).participants, [worker])
  t.mock.timers.tick(1)
  assert.deepEqual((await panel()).participants, [])
  const refused = await ask()
  assert.equal(refused.data.code, 'agent_unavailable')
  assert.deepEqual((await panel()).requests.map(item => item.id), [queued])
  assert.equal((await paper.takeRequest(queued)).requestId, queued)
  assert.deepEqual((await panel()).participants, [worker])
  await paper.finishRequest(queued, { text: 'Checked the methods.' })
  assert.equal((await ask()).status, 202)
})

test('directed requests stay with the connection, carry answers and keep the original passage after acceptance', async () => {
  const { app, alice, projectId, token, join, panel, paper, stop } = await setup()
  try {
    const root = '/api/projects/' + projectId
    const other = await join('reader-queue@example.com', 'Reader', 'editor')
    const issue = async who => new Miraleaf({ url: app.base, token: await token(who, { name: 'Reader', projectId, scope: 'agent' }) }).project()
    const a = await issue(alice)
    const b = await issue(alice)
    const theirs = await issue(other)
    await a.requests()
    await b.requests()
    await theirs.requests()
    const choices = (await panel()).participants.filter(p => p.name === 'Reader')
    assert.equal(choices.length, 2)
    const ask = (assignee, handoff) => alice.post(root + '/agent/messages', { text: 'Check this paragraph.', subject: 'A second opinion', assignee, handoff })
    assert.equal((await ask((await panel(other)).participants[0].id)).status, 400)
    const first = (await ask(choices[0].id)).data.queued
    const second = (await ask(choices[1].id)).data.queued
    assert.deepEqual((await paper.requests()).requests, [])
    assert.deepEqual((await a.requests()).requests.map(r => r.requestId), [first])
    await assert.rejects(b.takeRequest(first), e => e.status === 404)
    assert.equal((await b.takeRequest()).requestId, second)
    await assert.rejects(a.finishRequest(second, { text: 'wrong person' }), e => e.status === 409)
    assert.equal((await ask(choices[0].id, second)).status, 409)
    const taken = await a.takeRequest(first)
    assert.equal(taken.subject, 'A second opinion')
    const draft = await a.call('create_file', { path: 'note.tex', content: 'A short note', rationale: 'Make the starting point visible.' })
    await b.finishRequest(second, { text: 'Second answered first' })
    await a.finishRequest(first, { text: 'Look here' })
    const answers = (await panel()).messages.filter(m => m.content.final)
    assert.deepEqual(answers.map(m => m.content.request), [second, first])
    assert.equal(answers[1].content.links[0].id, draft.proposalId)
    await alice.post(root + '/file-proposals/' + draft.proposalId + '/accept', { hunk: 'all' })
    const preview = (await alice.get(root + '/agent/changes/' + draft.proposalId)).data
    assert.equal(preview.applied, 1)
    assert.equal(preview.changes[0].added, 'A short note')
    const next = await b.takeRequest((await ask(choices[1].id, first)).data.queued)
    assert.equal(next.previous.answer, 'Look here')
    assert.equal(next.previous.links[0].id, draft.proposalId)
  } finally { await stop() }
})
