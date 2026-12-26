import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { boot, client, desktopCompile, localCompiler, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

const path = 'parts/note.tex'
const text = 'A short note.\n\\textbff{Tides}\n'
const error = { level: 'error', file: path, line: 2, message: 'Undefined control sequence.' }
const edit = { path, rationale: 'Correct the command spelling.', edits: [{ old_text: '\\textbff', new_text: '\\textbf' }] }

async function setup(t, backend = 'off') {
  const model = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: backend, DEEPSEEK_API_KEY: 'mock', DEEPSEEK_BASE_URL: model.url })
  t.after(async () => { await app.stop(); await model.close() })
  const person = client(app.base)
  const user = await person.register('author-build@example.org')
  const projectId = app.projects.create(user, { name: 'Coastal notes', files: [
    { path: 'main.tex', type: 'text', text: '\\documentclass{article}\n\\begin{document}\n\\input{parts/note}\n\\end{document}\n' },
    { path, type: 'text', text },
  ] })
  const base = '/api/projects/' + projectId
  const token = (await person.post('/api/tokens', { name: 'Tide', scope: 'agent', projectId })).data.token
  const paper = new Miraleaf({ url: app.base, token }).project()
  const read = () => app.projects.readText(projectId, path).text
  const report = async (extra = {}) => (await person.post(base + '/builds', { status: 'partial', issues: [error],
    durationMs: 120, fingerprint: app.builds.fingerprint(projectId), ...extra })).data
  const request = (buildId, target = 'builtin') => person.post(base + '/agent/compile-fix', { buildId, target })
  return { model, app, person, user, projectId, base, token, paper, read, report, request }
}

test('compile repair gives the built-in agent the correct lines and only permits reviewable edits', async t => {
  const { model, app, person, user, projectId, base, read, report, request } = await setup(t, 'direct')
  await person.post(base + '/agent/context', { file: 'main.tex', selection: { file: 'main.tex', text: 'unrelated selection', fromLine: 2, toLine: 2 } })
  const build = await report({ log: 'unrelated private log text' })
  assert.equal(model.requests.length, 0)
  model.queue({ quiet: true, steps: [
    { tool: 'compile_project', unadvertised: true },
    { tool: 'create_file', unadvertised: true, input: { path: 'surprise.tex', content: 'Oops', rationale: 'Unrelated' } },
    { tool: 'propose_edit', input: edit },
  ], final: 'Proposed a spelling correction.' })
  assert.equal((await request(build.id)).status, 202)
  await waitFor(() => !app.agent.isBusy(projectId, user.id))
  const first = model.requests[0].body
  assert.match(first.messages[0].content, /parts\/note.tex.*textbff/)
  assert.doesNotMatch(first.messages[0].content, /unrelated/)
  assert.ok(first.tools.some(t => t.name === 'diagnose_compile'))
  assert.ok(!first.tools.some(t => ['compile_project', 'create_file', 'add_comment'].includes(t.name)))
  assert.ok(model.requests[1].body.messages.at(-1).content[0].is_error)
  assert.equal(app.projects.fileByPath(projectId, 'surprise.tex'), undefined)
  const [proposal] = app.proposals.list(projectId, { status: 'open' })
  assert.equal(proposal.proposed, text.replace('textbff', 'textbf'))
  assert.equal(read(), text)
  const messages = app.agent.history(projectId, user)
  assert.equal(messages.at(-1).content.text, 'Proposed a spelling correction.')
  assert.equal(messages[0].content.context.buildId, build.id)
  const accepted = await person.post(base + '/proposals/' + proposal.id + '/accept', { hunk: 'all' })
  assert.equal(accepted.data.outcomes[0].ok, true)
  assert.equal(read(), proposal.proposed)
  assert.equal((await request(build.id)).status, 409)
  assert.equal(model.requests.length, 4)
})

test('MCP compiles a broken multi-file manuscript locally, diagnoses it and returns a proposal to the author', { timeout: 90000 }, async t => {
  const { app, person, user, token, base, projectId, read, request, model } = await setup(t)
  const { compiler, tex, root } = await localCompiler()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  if (!tex.found) return t.skip('requires local TeX')
  const mcp = new Client({ name: 'coast-test', version: '1' })
  await mcp.connect(new StreamableHTTPClientTransport(new URL(app.base + '/api/sdk/mcp'), { requestInit: { headers: { authorization: 'Bearer ' + token } } }))
  t.after(() => mcp.close())
  const call = async (name, args = {}) => {
    const response = await mcp.callTool({ name, arguments: args })
    assert.equal(response.isError, false, response.content[0].text)
    return JSON.parse(response.content[0].text.split('\n\n')[0])
  }
  assert.equal((await mcp.listTools()).tools.find(t => t.name === 'diagnose_compile').annotations.readOnlyHint, true)
  assert.equal((await call('diagnose_compile')).status, 'none')
  const socket = new WebSocket(app.base.replace('http:', 'ws:') + '/events/' + projectId + '?client=desktop', { headers: { cookie: person.cookie } })
  t.after(() => socket.close())
  await once(socket, 'open')
  await waitFor(() => app.bus.desktopOnline(projectId, user.id))
  const event = new Promise(resolve => socket.on('message', data => {
    const msg = JSON.parse(data)
    if (msg.type === 'compile.request') resolve(msg)
  }))
  const compiling = call('compile_project')
  const { report } = await desktopCompile(person, compiler, projectId, { requestId: (await event).requestId })
  const built = await compiling
  assert.notEqual(built.status, 'success')
  assert.equal(built.diagnosis, undefined)
  const diagnosis = await call('diagnose_compile')
  assert.equal(diagnosis.stale, false)
  assert.equal(diagnosis.errors[0].file, path)
  assert.equal(diagnosis.errors[0].line, 2)
  assert.match(diagnosis.errors[0].message, /Undefined control sequence/)
  assert.equal(diagnosis.errors[0].source.lines[1], '\\textbff{Tides}')
  assert.match(diagnosis.next, /propose_edit/)
  assert.equal((await call('list_requests')).requests.length, 0)
  const [{ id }] = (await person.get(base + '/agent')).data.participants
  const queued = (await request(report.data.id, id)).data.queued
  assert.ok(queued)
  assert.equal((await request(report.data.id, id)).data.queued, queued)
  const taken = await call('take_request')
  assert.deepEqual(taken.diagnosis, diagnosis)
  assert.equal(taken.context.file, path)
  assert.equal(taken.context.selection, undefined)
  const proposal = await call('propose_edit', edit)
  await call('finish_request', { request_id: queued, text: 'Proposed a change to the bold command.' })
  assert.equal(read(), text)
  assert.equal(app.agent.history(projectId, user).at(-1).content.links[0].id, proposal.proposalId)
  await person.post(base + '/proposals/' + proposal.proposalId + '/accept', { hunk: 'all' })
  assert.equal((await call('diagnose_compile')).stale, true)
  assert.equal((await desktopCompile(person, compiler, projectId)).result.status, 'success')
  assert.equal((await call('diagnose_compile')).errors, undefined)
  assert.equal(model.requests.length, 0)
})

test('stale requests, private reports, warnings, old clients and log fallback', async t => {
  const { app, person, base, projectId, paper, report, request } = await setup(t)
  const ok = await report({ status: 'success', issues: [{ ...error, level: 'warning' }] })
  assert.equal((await request(ok.id, 'queue')).status, 409)
  await report({ fingerprint: undefined, issues: [], log: 'unrelated private log\n./parts/note.tex:2: Missing $ inserted.\n' })
  const legacy = await paper.diagnoseCompile()
  assert.equal(legacy.stale, null)
  assert.match(legacy.errors[0].message, /Missing/)
  assert.doesNotMatch(JSON.stringify(legacy), /unrelated private log/)
  await report({ issues: [{ ...error, file: '../../not-a-project-file.tex' }] })
  assert.equal((await paper.diagnoseCompile()).errors[0].source, undefined)
  const current = await report()
  const peer = client(app.base)
  await peer.register('observer-build@example.org')
  const invitation = (await person.post(base + '/invites', { role: 'viewer' })).data
  await peer.post('/api/invites/' + invitation.token + '/accept')
  assert.equal((await peer.post(base + '/agent/compile-fix', { buildId: current.id, target: 'queue' })).status, 403)
  const { token } = (await peer.post('/api/tokens', { scope: 'agent', projectId, name: 'Reader' })).data
  const other = new Miraleaf({ url: app.base, token }).project()
  assert.equal((await other.diagnoseCompile()).status, 'none')
  assert.equal((await paper.compile()).lastCompile.diagnosis, undefined)
  assert.equal((await paper.diagnoseCompile()).buildId, current.id)
  await request(current.id, 'queue')
  await person.post(base + '/files', { path, content: text + 'One more line.\n' })
  assert.match((await paper.takeRequest()).note, /changed/)
  await assert.rejects(paper.call('propose_edit', edit), /manuscript or build changed/)
  assert.equal(app.proposals.list(projectId, { status: 'open' }).length, 0)
})

test('Harness isolates repair tools from ordinary turns', { timeout: 90000 }, async t => {
  const { dshAvailable } = await import('../lib/agent/dsh.mjs')
  const { readConfig } = await import('../lib/config.mjs')
  const check = await dshAvailable(readConfig({}))
  if (!check.ok) return t.skip(check.reason)
  const { model, app, person, user, base, projectId, report, request, read } = await setup(t, 'dsh')
  const idle = () => waitFor(() => !app.agent.isBusy(projectId, user.id), 45000)
  const build = await report()
  model.queue({ quiet: true, steps: [{ tool: 'propose_edit', input: edit }], final: 'Proposed the fix.' })
  assert.equal((await request(build.id)).status, 202)
  await idle()
  const history = app.agent.history(projectId, user)
  assert.equal(history.at(-1).content.text, 'Proposed the fix.', JSON.stringify(history))
  assert.equal(read(), text)
  assert.equal(app.proposals.list(projectId, { status: 'open' }).length, 1)
  assert.ok(!model.requests[0].body.tools.some(tool => tool.name.endsWith('compile_project')))
  model.queue({ final: 'Ready.' })
  await person.post(base + '/agent/messages', { text: 'Summarize the topic.' })
  await idle()
  assert.ok(model.requests.at(-1).body.tools.some(tool => tool.name.endsWith('compile_project')))
})
