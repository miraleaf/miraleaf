import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { WebSocket } from 'ws'
import { boot, client, gitApply, run } from './helpers.mjs'
import { binaryPatch, filePatch } from '../lib/gitdiff.mjs'
import { openStore } from '../lib/store.mjs'
import { Miraleaf, MiraleafError } from '../sdk/miraleaf.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const sdkFile = path.join(root, 'sdk/miraleaf.mjs')

test('git diff: what git itself applies, for every shape of file', () => {
  const cases = [
    ['plain.tex', 'one\ntwo\nthree\n', 'one\n2\nthree\n'],
    ['no-newline-after.tex', 'one\ntwo\n', 'one\ntwo\nthree'],
    ['no-newline-before.tex', 'one\ntwo', 'one\ntwo\n'],
    ['no-newline-both.tex', 'a\nb\nc', 'a\nB\nc'],
    ['far apart.tex', `${Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n')}\n`, `${Array.from({ length: 40 }, (_, index) => index === 3 || index === 30 ? `LINE ${index}` : `line ${index}`).join('\n')}\n`],
    ['章节/方法 一.tex', '我们提出一种方法。\n结果见表。\n', '我们提出一种新方法。\n结果见表。\n'],
    ['filled.tex', '', 'now\nwith text\n'],
    ['emptied.tex', 'x\ny\n', ''],
    ['insert-top.tex', 'b\nc\n', 'a\nb\nc\n'],
    ['created.tex', null, '\\section{New}\nText.\n'],
    ['created-empty.tex', null, ''],
    ['deleted.tex', 'gone\n', null],
  ]
  for (const [name, before, after] of cases) {
    const patch = filePatch(name, before, after)
    assert.match(patch.diff, new RegExp(`^diff --git a/${name} b/${name}\n`), name)
    const result = gitApply(before == null ? {} : { [name]: before }, patch.diff)
    assert.deepEqual(result, after == null ? {} : { [name]: after }, name)
  }
  // Two changes far apart are two hunks, and the counts are the changed lines.
  const far = filePatch(...cases[4])
  assert.deepEqual([far.hunks, far.added, far.removed], [2, 2, 2])
  // The ids are git's own blob ids.
  assert.match(filePatch('filled.tex', '', 'x\n').diff, /^index e69de29\.\.587be6b 100644$/m)
  assert.match(filePatch('created.tex', null, 'x\n').diff, /^new file mode 100644\nindex 0000000\.\.587be6b\n--- \/dev\/null\n\+\+\+ b\/created\.tex$/m)
  assert.equal(filePatch('same.tex', 'x\n', 'x\n').diff, '')
  assert.equal(binaryPatch('figures/a.png', 'aaaaaaaaaaaa', 'bbbbbbbbbbbb'), 'diff --git a/figures/a.png b/figures/a.png\nindex aaaaaaa..bbbbbbb 100644\nBinary files a/figures/a.png and b/figures/a.png differ\n')
})

test('SDK: an agent token reads, comments and proposes; edits come back as git diffs', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    const bob = client(app.base)
    await alice.register('alice-sdk@example.com', 'Alice')
    await bob.register('bob-sdk@example.com', 'Bob')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const { data: { id: otherId } } = await alice.post('/api/projects', { name: 'Other', template: 'blank' })
    const { data: invite } = await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' })
    await bob.post(`/api/invites/${invite.token}/accept`)
    const token = async (who, body) => (await who.post('/api/tokens', body)).data.token
    const agentToken = await token(alice, { name: 'claude', projectId, scope: 'agent' })
    const fullToken = await token(alice, { name: 'script', scope: 'full' })
    const ontologyToken = await token(alice, { name: 'runs', projectId, scope: 'ontology' })
    const bobToken = await token(bob, { name: 'codex', projectId, scope: 'agent' })
    const bearer = value => ({ authorization: `Bearer ${value}` })
    const serverText = async file => (await alice.get(`/api/projects/${projectId}/files/${(await alice.get(`/api/projects/${projectId}`)).data.files.find(entry => entry.path === file).id}/raw`)).data.toString()

    // Scopes: an agent token reaches the SDK routes and nothing else; other scopes do not reach them.
    assert.equal((await fetch(`${app.base}/api/projects`, { headers: bearer(agentToken) })).status, 403)
    assert.equal((await fetch(`${app.base}/api/projects/${projectId}/zip`, { headers: bearer(agentToken) })).status, 403)
    assert.equal((await fetch(`${app.base}/api/sdk`, { headers: bearer(ontologyToken) })).status, 403)
    assert.equal((await fetch(`${app.base}/api/sdk`)).status, 401)
    assert.equal((await fetch(`${app.base}/api/sdk`, { headers: bearer('ml_nope') })).status, 401)

    // Nor does a narrow token open the sockets that edit documents and carry project events; a full token still does.
    const methodId = (await alice.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'sections/method.tex').id
    const upgrade = (target, value) => new Promise(resolve => {
      const ws = new WebSocket(`${app.base.replace('http', 'ws')}${target}`, { headers: bearer(value) })
      ws.once('open', () => { ws.close(); resolve(101) })
      ws.once('unexpected-response', (request, response) => { response.resume(); resolve(response.statusCode) })
      ws.once('error', () => resolve(0))
    })
    for (const narrow of [agentToken, ontologyToken]) {
      assert.equal(await upgrade(`/collab/${methodId}`, narrow), 403)
      assert.equal(await upgrade(`/events/${projectId}`, narrow), 403)
    }
    assert.equal(await upgrade(`/collab/${methodId}`, fullToken), 101)
    const boundFull = await token(alice, { name: 'other only', projectId: otherId, scope: 'full' })
    assert.equal(await upgrade(`/events/${projectId}`, boundFull), 403)
    assert.equal(await upgrade(`/events/${otherId}`, boundFull), 101)

    const miraleaf = new Miraleaf({ url: `${app.base}/`, token: agentToken })
    const who = await miraleaf.whoami()
    assert.deepEqual([who.user.name, who.scope, who.projectId, who.api], ['Alice', 'agent', projectId, 1])
    assert.deepEqual((await miraleaf.projects()).map(project => [project.name, project.role]), [['Paper', 'owner']])
    assert.deepEqual((await new Miraleaf({ url: app.base, token: fullToken }).projects()).map(project => project.name).sort(), ['Other', 'Paper'])
    await assert.rejects(miraleaf.project(otherId).overview(), error => error instanceof MiraleafError && error.status === 403)

    // The token's project is the default project.
    const paper = miraleaf.project()
    assert.equal(await paper.mcpUrl(), `${app.base}/api/sdk/projects/${projectId}/mcp`)
    const full = new Miraleaf({ url: app.base, token: fullToken }).project(projectId)
    const viewer = new Miraleaf({ url: app.base, token: bobToken }).project()
    const names = async project => (await project.tools()).map(tool => tool.name)
    const agentTools = await names(paper)
    for (const name of ['project_overview', 'read_file', 'search_project', 'propose_edit', 'create_file', 'list_proposals', 'get_diff', 'list_versions', 'list_comments', 'add_comment', 'reply_comment', 'get_user_context', 'lookup_reference']) assert.ok(agentTools.includes(name), name)
    for (const name of ['accept_proposal', 'reject_proposal', 'library_remove']) assert.ok(!agentTools.includes(name), name)
    assert.ok(!(await names(full)).some(name => ['accept_proposal', 'reject_proposal', 'project_library'].includes(name)))
    const viewerTools = await names(viewer)
    assert.ok(viewerTools.includes('add_comment') && !viewerTools.includes('propose_edit'))

    // Reading.
    const overview = await paper.overview()
    assert.equal(overview.main, 'main.tex')
    const read = await paper.read('sections/method.tex', { startLine: 1, endLine: 2 })
    assert.deepEqual([read.from, read.to, read.content], [1, 2, '1\t\\section{Method}\n2\t\\label{sec:method}'])
    assert.ok((await paper.search('prototype classifier')).matches.some(match => match.startsWith('sections/method.tex:')))
    // The whole text, byte for byte: with and without a final newline, and longer than one page of read_file.
    assert.equal(await paper.text('sections/method.tex'), await serverText('sections/method.tex'))
    const long = `${Array.from({ length: 3200 }, (_, index) => `  line ${index}\tafter a tab`).join('\n')}\n% no newline at the end`
    await alice.post(`/api/projects/${projectId}/files`, { path: 'long.tex', content: long })
    assert.equal(await paper.text('long.tex'), long)
    await assert.rejects(paper.read('nope.tex'), error => error.status === 404)
    await assert.rejects(paper.call('read_file', {}), error => error.status === 400 && /invalid arguments: path/.test(error.message))
    await assert.rejects(paper.call('no_such_tool'), error => error.status === 404)

    // An edit is a proposal: the answer is a git diff, the file is as it was, and git applies the diff to give the proposed text.
    const before = await serverText('sections/method.tex')
    const edit = await paper.edit('sections/method.tex', {
      edits: [
        { oldText: 'An image is split into $N$ patches', newText: 'Each image is split into $N$ patches' },
        { oldText: 'a prototype classifier is fitted', newText: 'a nearest-prototype classifier is fitted' },
      ],
      rationale: 'Name the classifier.',
    })
    assert.match(edit.diff, /^diff --git a\/sections\/method\.tex b\/sections\/method\.tex\nindex [0-9a-f]{7}\.\.[0-9a-f]{7} 100644\n--- a\/sections\/method\.tex\n\+\+\+ b\/sections\/method\.tex\n@@ -/)
    assert.match(edit.diff, /^-An image is split into \$N\$ patches/m)
    assert.match(edit.diff, /^\+Each image is split into \$N\$ patches/m)
    assert.deepEqual([edit.status, edit.by, edit.added, edit.removed, edit.preservationChecks, edit.hunks.length], ['open', 'Agent (for Alice)', 2, 2, 'ok', 2])
    assert.equal(await serverText('sections/method.tex'), before, 'nothing is written until a person accepts')
    const proposed = before.replace('An image is split', 'Each image is split').replace('a prototype classifier', 'a nearest-prototype classifier')
    assert.deepEqual(gitApply({ 'sections/method.tex': before }, edit.diff), { 'sections/method.tex': proposed })
    // A changed formula is reported with the diff.
    const risky = await paper.edit('sections/method.tex', { edits: [{ oldText: '\\rho = 0.75', newText: '\\rho = 0.8' }], rationale: 'Try another ratio.' })
    assert.deepEqual(risky.preservationChecks.formulas, { ok: false, missing: ['$\\rho = 0.75$'], extra: ['$\\rho = 0.8$'] })
    // What cannot be proposed says why.
    await assert.rejects(paper.edit('sections/method.tex', { edits: [{ oldText: 'not in the file', newText: 'x' }] }), error => error.status === 400 && /old_text not found/.test(error.message))
    await assert.rejects(viewer.edit('sections/method.tex', { content: 'x' }), error => error.status === 403 && /editor role/.test(error.message))

    // A new file remains entirely outside the project until accepted.
    const section = '\\section{Limitations}\nOne dataset only.\n'
    const created = await paper.createFile('sections/limits.tex', section, { rationale: 'Reviewers ask for it.' })
    assert.deepEqual(gitApply({}, created.diff), { 'sections/limits.tex': section })
    assert.ok(!(await paper.overview()).files.some(f => f.path === created.path))

    // Browsing what is pending: each proposal with its diff, and all of them as one diff.
    const pending = await paper.proposals()
    assert.equal(pending.length, 3)
    assert.ok(pending.every(proposal => proposal.diff.startsWith('diff --git ')))
    assert.deepEqual((await paper.proposals({ path: 'sections/limits.tex' })).map(proposal => proposal.proposalId), [created.proposalId])
    const all = await paper.diff()
    assert.deepEqual([all.of, all.proposals.length, all.diff.match(/^diff --git /gm).length], ['open proposals', 3, 3])
    assert.equal((await paper.diff({ path: 'sections/limits.tex' })).diff, created.diff)
    assert.equal((await paper.diff({ proposalId: edit.proposalId })).diff, edit.diff)
    assert.equal((await viewer.diff({ proposalId: edit.proposalId })).by, 'Agent (for Alice)')

    // A signed-in person decides, one paragraph at a time.
    const { data: { id: versionId } } = await alice.post(`/api/projects/${projectId}/versions`, { label: 'before the agent' })
    await assert.rejects(paper.accept(edit.proposalId), error => error.status === 403 && /scope "full"/.test(error.message))
    await assert.rejects(paper.reject(edit.proposalId), error => error.status === 403)
    await assert.rejects(full.accept(edit.proposalId, { hunk: 0 }), error => error.status === 403)
    await assert.rejects(full.reject(edit.proposalId), error => error.status === 403)
    const url = `/api/projects/${projectId}/proposals/${edit.proposalId}`
    const firstHunk = (await alice.post(url + '/accept', { hunk: 0 })).data
    assert.deepEqual([firstHunk.outcomes.map(o => o.ok), firstHunk.proposal.status, firstHunk.proposal.hunks.length], [[true], 'open', 1])
    const afterFirst = before.replace('An image is split', 'Each image is split')
    assert.equal(await serverText('sections/method.tex'), afterFirst)
    assert.deepEqual(gitApply({ 'sections/method.tex': before }, (await paper.diff({ versionId, path: 'sections/method.tex' })).diff), { 'sections/method.tex': afterFirst })
    // Rejecting the rest leaves nothing proposed.
    assert.equal((await alice.post(url + '/reject', {})).data.status, 'rejected')
    assert.equal((await alice.post(`/api/projects/${projectId}/file-proposals/${created.proposalId}/accept`, {})).data.status, 'accepted')
    assert.equal(await serverText('sections/limits.tex'), section)
    assert.equal((await paper.proposals()).length, 1)

    // What changed since a saved version: modified, added, deleted and binary files in one diff.
    const files = (await alice.get(`/api/projects/${projectId}`)).data.files
    await alice.del(`/api/projects/${projectId}/files/${files.find(file => file.path === 'sections/experiments.tex').id}`)
    assert.equal((await alice.call('POST', `/api/projects/${projectId}/files?path=figures/plot.png`, Buffer.from('89504e470d0a1a0a0000', 'hex'), { 'content-type': 'image/png' })).status, 201)
    // The named version, and the snapshot the server took by itself when the first edit landed.
    const versions = await paper.versions()
    const named = versions.find(version => version.id === versionId)
    assert.deepEqual([named.label, named.author, named.auto], ['before the agent', 'Alice', false])
    assert.ok(versions.some(version => version.auto))
    const since = await paper.diff({ versionId })
    assert.deepEqual(since.files.map(file => [file.path, file.status]), [['figures/plot.png', 'added'], ['sections/experiments.tex', 'deleted'], ['sections/limits.tex', 'added'], ['sections/method.tex', 'modified']])
    assert.match(since.diff, /^Binary files \/dev\/null and b\/figures\/plot\.png differ$/m)
    assert.match(since.diff, /^deleted file mode 100644$/m)
    const sections = await paper.diff({ versionId, path: 'sections' })
    assert.deepEqual(sections.files.map(file => file.path), ['sections/experiments.tex', 'sections/limits.tex', 'sections/method.tex'])
    const experiments = fs.readFileSync(path.join(root, 'templates/paper/sections/experiments.tex'), 'utf8')
    assert.deepEqual(gitApply({ 'sections/experiments.tex': experiments, 'sections/method.tex': before }, sections.diff), { 'sections/limits.tex': section, 'sections/method.tex': afterFirst })
    await assert.rejects(paper.diff({ versionId: crypto.randomUUID() }), error => error.status === 404)

    // Comments, also from a viewer; a proposal can answer a thread.
    const { commentId } = await viewer.comment('sections/method.tex', { quote: 'masking ratio', text: 'Why this ratio?' })
    await paper.reply(commentId, 'It follows the cited paper.')
    const answer = await paper.edit('sections/method.tex', { edits: [{ oldText: 'We use a masking ratio', newText: 'Following prior work, we use a masking ratio' }], rationale: 'Answer the comment.', commentId })
    assert.equal(answer.answersComment, commentId)
    const [thread] = await viewer.comments()
    assert.deepEqual([thread.author, thread.quote, thread.text, thread.replies, thread.openProposals], ['Agent (for Bob)', 'masking ratio', 'Why this ratio?', ['Agent (for Alice): It follows the cited paper.'], 1])
    await viewer.reply(commentId, 'Thanks.', { resolve: true })
    assert.deepEqual(await viewer.comments(), [])
    assert.equal((await viewer.comments({ includeResolved: true })).length, 1)

    // What the user has selected in the browser reaches the outside agent.
    assert.deepEqual(await paper.userContext(), { note: 'no selection', language: 'English' })
    await alice.post(`/api/projects/${projectId}/agent/context`, { file: 'main.tex', line: 3, selection: { file: 'main.tex', fromLine: 3, toLine: 3, text: 'the selected words' } })
    assert.equal((await paper.userContext()).selection.text, 'the selected words')

    // The one-file client is served for people without a checkout.
    const served = await fetch(`${app.base}/sdk/miraleaf.mjs`)
    assert.equal(served.status, 200)
    assert.match(served.headers.get('content-type'), /javascript/)
    assert.equal(await served.text(), fs.readFileSync(sdkFile, 'utf8'))
    assert.equal((await fetch(`${app.base}/sdk/nothing.mjs`)).status, 404)
  } finally {
    await app.stop()
  }
})

test('SDK: MCP over HTTP and over stdio, and the command line', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    await alice.register('alice-mcp@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const bound = (await alice.post('/api/tokens', { name: 'claude', projectId, scope: 'agent' })).data.token
    const unbound = (await alice.post('/api/tokens', { name: 'any', scope: 'agent' })).data.token
    const fullToken = (await alice.post('/api/tokens', { name: 'full', projectId, scope: 'full' })).data.token
    const connect = async (url, token) => {
      const mcp = new Client({ name: 'test', version: '0' })
      await mcp.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
      return mcp
    }
    const text = result => result.content[0].text

    // Streamable HTTP, as Claude Code and Codex open it.
    const http = await connect(`${app.base}/api/sdk/projects/${projectId}/mcp`, unbound)
    assert.match(http.getInstructions(), /propose_edit and create_file make proposals/)
    assert.equal(http.getServerVersion().name, 'miraleaf')
    const tools = (await http.listTools()).tools
    assert.ok(tools.some(tool => tool.name === 'propose_edit') && !tools.some(tool => tool.name === 'accept_proposal'))
    assert.deepEqual(tools.find(tool => tool.name === 'read_file').inputSchema.required, ['path'])
    for (const tool of tools) {
      assert.ok(tool.title?.trim(), tool.name)
      assert.ok(tool.name.length <= 64, tool.name)
      assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean', tool.name)
      assert.equal(typeof tool.annotations?.destructiveHint, 'boolean', tool.name)
    }
    const hints = name => tools.find(tool => tool.name === name).annotations
    assert.deepEqual(hints('read_file'), { readOnlyHint: true, destructiveHint: false })
    assert.deepEqual(hints('add_comment'), { readOnlyHint: false, destructiveHint: false })
    assert.deepEqual(hints('propose_edit'), { readOnlyHint: false, destructiveHint: true })
    assert.deepEqual(hints('library_published'), { readOnlyHint: false, destructiveHint: true })
    assert.deepEqual(hints('bib_audit'), { readOnlyHint: false, destructiveHint: true })
    assert.match(text(await http.callTool({ name: 'read_file', arguments: { path: 'main.tex', end_line: 3 } })), /documentclass/)
    const proposed = await http.callTool({ name: 'propose_edit', arguments: { path: 'sections/method.tex', rationale: 'Shorter.', edits: [{ old_text: 'a light decoder', new_text: 'a decoder' }] } })
    assert.equal(proposed.isError, false)
    // The answer reads as details, then the diff as it is — not a diff escaped inside JSON.
    const [details, diff] = text(proposed).split('\n\ndiff --git ')
    assert.equal(JSON.parse(details).status, 'open')
    assert.match(`diff --git ${diff}`, /^diff --git a\/sections\/method\.tex b\/sections\/method\.tex\n[^]*\n-\$M\$ with .* a light decoder\n\+\$M\$ with .* a decoder\n/)
    const refused = await http.callTool({ name: 'accept_proposal', arguments: { proposal_id: JSON.parse(details).proposalId } })
    assert.equal(refused.isError, true)
    assert.match(text(refused), /scope "full"/)
    assert.equal((await http.callTool({ name: 'read_file', arguments: { path: 'missing.tex' } })).isError, true)
    assert.match(text(await http.callTool({ name: 'list_proposals', arguments: {} })), /"by": "Agent \(for Alice\)"[^]*\n\ndiff --git a\/sections\/method\.tex/)
    await http.close()
    // A token bound to a project needs no project in the address; one that is not bound gets the library alone there.
    const short = await connect(`${app.base}/api/sdk/mcp`, bound)
    assert.match(text(await short.callTool({ name: 'get_diff', arguments: {} })), /"of": "open proposals"[^]*\n\ndiff --git /)
    await short.close()
    const libraryOnly = await connect(`${app.base}/api/sdk/mcp`, unbound)
    const libraryTools = (await libraryOnly.listTools()).tools.map(tool => tool.name)
    assert.ok(libraryTools.includes('library_search') && libraryTools.every(name => name.startsWith('library_') || name.startsWith('subscription_') || name === 'guide' || name === 'identify_agent'))
    assert.match(text(await libraryOnly.callTool({ name: 'read_file', arguments: { path: 'main.tex' } })), /works on a project/)
    await libraryOnly.close()
    await assert.rejects(connect(`${app.base}/api/sdk/projects/${projectId}/mcp`, 'ml_wrong'))
    assert.equal((await fetch(`${app.base}/api/sdk/mcp`, { headers: { authorization: `Bearer ${bound}` } })).status, 405)

    // stdio, for clients that start a command: the same server through `miraleaf.mjs mcp`.
    const env = { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: fullToken }
    const stdio = new Client({ name: 'test', version: '0' })
    await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [sdkFile, 'mcp'], env: { ...process.env, ...env } }))
    assert.match(stdio.getInstructions(), /git diff/)
    const stdioTools = (await stdio.listTools()).tools
    assert.ok(!stdioTools.some(tool => ['accept_proposal', 'reject_proposal'].includes(tool.name)))
    for (const tool of stdioTools) {
      for (const [key, field] of Object.entries(tool.inputSchema.properties)) assert.ok(field.description?.trim(), tool.name + '.' + key)
      assert.ok(tool.title?.trim(), tool.name)
      assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean', tool.name)
      assert.equal(typeof tool.annotations?.destructiveHint, 'boolean', tool.name)
    }
    assert.ok(!stdioTools.some(tool => tool.name === 'library_remove'), 'a project token cannot remove library items')
    assert.equal(stdioTools.find(tool => tool.name === 'library_pdf_text').annotations.readOnlyHint, true)
    assert.equal(stdioTools.find(tool => tool.name === 'library_import').annotations.readOnlyHint, false)
    assert.match(text(await stdio.callTool({ name: 'search_project', arguments: { query: 'decoder' } })), /sections\/method\.tex:\d+/)
    const accepted = await stdio.callTool({ name: 'accept_proposal', arguments: { proposal_id: JSON.parse(details).proposalId } })
    assert.equal(accepted.isError, true)
    assert.match(text(accepted), /Human review/)
    assert.equal((await alice.post(`/api/projects/${projectId}/proposals/${JSON.parse(details).proposalId}/accept`, { hunk: 0 })).data.outcomes[0].ok, true)
    assert.equal((await stdio.callTool({ name: 'read_file', arguments: { path: 'missing.tex' } })).isError, true)
    await stdio.close()
    // A wrong token: the client is told, the bridge does not hang.
    const bad = new Client({ name: 'test', version: '0' })
    await assert.rejects(bad.connect(new StdioClientTransport({ command: process.execPath, args: [sdkFile, 'mcp'], env: { ...process.env, ...env, MIRALEAF_TOKEN: 'ml_wrong' } })), /invalid access token/)
    await bad.close().catch(() => {})

    // The command line: the diff on standard output, the details on standard error.
    const cli = (args, options) => run([sdkFile, ...args], { env, ...options })
    assert.deepEqual(JSON.parse((await cli(['whoami'])).stdout).scope, 'full')
    const shown = await cli(['read', 'sections/method.tex', '--lines', '1:2'])
    assert.equal(shown.stdout, '1\t\\section{Method}\n2\t\\label{sec:method}\n')
    assert.match(shown.stderr, /lines 1-2 of \d+/)
    assert.equal((await cli(['read', 'sections/method.tex', '--raw'])).stdout, fs.readFileSync(path.join(root, 'templates/paper/sections/method.tex'), 'utf8').replace('a light decoder', 'a decoder'))
    const edited = await cli(['edit', 'sections/method.tex', '--old', 'the decoder is discarded', '--new', 'we discard the decoder', '-m', 'Active voice.'])
    assert.equal(edited.code, 0, edited.stderr)
    assert.match(edited.stdout, /^diff --git a\/sections\/method\.tex b\/sections\/method\.tex\n/)
    assert.equal(JSON.parse(edited.stderr).rationale, 'Active voice.')
    // Piped: the diff is all there is on standard output, so git can take it.
    const live = (await alice.get(`/api/projects/${projectId}/files/${(await alice.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'sections/method.tex').id}/raw`)).data.toString()
    assert.deepEqual(gitApply({ 'sections/method.tex': live }, edited.stdout), { 'sections/method.tex': live.replace('the decoder is discarded', 'we discard the decoder') })
    assert.equal((await cli(['diff'])).stdout, edited.stdout)
    assert.equal((await cli(['diff', '--proposal', JSON.parse(edited.stderr).proposalId])).stdout, edited.stdout)
    assert.equal(JSON.parse((await cli(['proposals', '--json'])).stdout).length, 1)
    // A whole file from standard input, through the server's own `miraleaf` command.
    const whole = await run([path.join(root, 'bin/miraleaf.mjs'), 'new', 'sections/appendix.tex', '--from', '-', '-m', 'Appendix.'], { env, input: '\\section{Appendix}\n' })
    assert.equal(whole.code, 0, whole.stderr)
    assert.match(whole.stdout, /^\+\\section\{Appendix\}$/m)
    assert.equal(JSON.parse((await cli(['comment', 'main.tex', '--quote', '\\maketitle', '--text', 'Add affiliations.'])).stdout).commentId.length, 36)
    assert.equal(JSON.parse((await cli(['comments'])).stdout)[0].text, 'Add affiliations.')
    assert.match((await cli(['call', 'get_diff', '{"path":"sections/appendix.tex"}'])).stdout, /^diff --git a\/sections\/appendix\.tex/)
    // Failures are one line and a non-zero exit.
    const failed = await cli(['read', 'missing.tex'])
    assert.equal(failed.code, 1)
    assert.match(failed.stderr, /^miraleaf-sdk: .*no such file: missing\.tex\n$/)
    assert.match((await cli(['edit', 'main.tex', '--old', 'x'])).stderr, /--old and --new in pairs/)
    assert.match((await run([sdkFile, 'whoami'], { env: { MIRALEAF_URL: '', MIRALEAF_TOKEN: '' } })).stderr, /no server address/)
  } finally {
    await app.stop()
  }
})

test('store: tokens table gains the agent scope in place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-migrate-'))
  try {
    const db = new DatabaseSync(path.join(dir, 'miraleaf.sqlite'))
    db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, password TEXT, created TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id), main TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'pdflatex', created TEXT NOT NULL, updated TEXT NOT NULL);
      CREATE TABLE tokens (hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('ontology','library','full')), created TEXT NOT NULL, last_used TEXT);
      INSERT INTO users (id,name,created) VALUES ('u','U','2026');
      INSERT INTO tokens VALUES ('h','t','u',NULL,'clipper','library','2026','2026-11-01');`)
    db.close()
    const sql = openStore(dir)
    assert.deepEqual({ ...sql.get('SELECT name, scope, last_used AS lastUsed FROM tokens WHERE id=?', 't') }, { name: 'clipper', scope: 'library', lastUsed: '2026-11-01' })
    sql.run("INSERT INTO tokens VALUES ('h2','t2','u',NULL,'claude','agent','2026',NULL)")
    assert.throws(() => sql.run("INSERT INTO tokens VALUES ('h3','t3','u',NULL,'x','root','2026',NULL)"), /CHECK/)
    sql.close()
    // Opening it again changes nothing.
    const again = openStore(dir)
    assert.equal(again.get('SELECT COUNT(*) AS n FROM tokens').n, 2)
    again.run("DELETE FROM users WHERE id='u'")
    assert.equal(again.get('SELECT COUNT(*) AS n FROM tokens').n, 0, 'the foreign key still cascades')
    again.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
