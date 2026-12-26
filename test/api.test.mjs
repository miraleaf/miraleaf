import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import fs from 'node:fs'
import { boot, client, desktopCompile, localCompiler, waitFor } from './helpers.mjs'

let app
let alice
let bob
let projectId
let files

test.before(async () => {
  app = await boot()
  alice = client(app.base)
  bob = client(app.base)
  await alice.register('alice@example.com', 'Alice')
  await bob.register('bob@example.com', 'Bob')
})
test.after(async () => { await app.stop() })

const file = name => files.find(entry => entry.path === name)

test('first user is admin, registration and login work, CSRF is enforced', async () => {
  const me = await alice.get('/api/me')
  assert.equal(me.data.user.email, 'alice@example.com')
  assert.equal(me.data.user.isAdmin, true)
  assert.equal(me.data.account.mode, 'selfhost')
  const bobMe = await bob.get('/api/me')
  assert.equal(bobMe.data.user.isAdmin, false)
  const noCsrf = await fetch(`${app.base}/api/projects`, { method: 'POST', headers: { cookie: alice.cookie, 'content-type': 'application/json' }, body: '{"name":"x"}' })
  assert.equal(noCsrf.status, 403)
  const wrong = client(app.base)
  const bad = await wrong.post('/api/auth/login', { email: 'alice@example.com', password: 'nope-nope-nope' })
  assert.equal(bad.status, 401)
  const good = await wrong.post('/api/auth/login', { email: 'alice@example.com', password: 'correct horse battery' })
  assert.equal(good.status, 200)
})

test('create a project from the sample template', async () => {
  const created = await alice.post('/api/projects', { name: 'Sample', template: 'paper' })
  assert.equal(created.status, 201)
  projectId = created.data.id
  const project = await alice.get(`/api/projects/${projectId}`)
  assert.equal(project.data.main, 'main.tex')
  assert.equal(project.data.role, 'owner')
  files = project.data.files
  assert.ok(file('sections/experiments.tex'))
  assert.ok(file('figures/mask-ratio.tex'))
})

test('non-members cannot see the project; invites grant roles', async () => {
  assert.equal((await bob.get(`/api/projects/${projectId}`)).status, 404)
  const invite = await alice.post(`/api/projects/${projectId}/invites`, { role: 'editor' })
  assert.equal(invite.status, 201)
  const preview = await bob.get(`/api/invites/${invite.data.token}`)
  assert.equal(preview.data.role, 'editor')
  const accepted = await bob.post(`/api/invites/${invite.data.token}/accept`)
  assert.equal(accepted.data.projectId, projectId)
  const project = await bob.get(`/api/projects/${projectId}`)
  assert.equal(project.data.role, 'editor')
  assert.equal((await bob.del(`/api/projects/${projectId}`)).status, 403)
})

test('two clients editing the same file converge through the server', async () => {
  const fileId = file('sections/introduction.tex').id
  const wsBase = app.base.replace('http', 'ws') + '/collab'
  const make = cookie => class extends WebSocket { constructor(url, protocols) { super(url, protocols, { headers: { cookie } }) } }
  const docA = new Y.Doc()
  const docB = new Y.Doc()
  const a = new WebsocketProvider(wsBase, fileId, docA, { WebSocketPolyfill: make(alice.cookie), disableBc: true })
  const b = new WebsocketProvider(wsBase, fileId, docB, { WebSocketPolyfill: make(bob.cookie), disableBc: true })
  await waitFor(() => a.synced && b.synced)
  const textA = docA.getText('content')
  const textB = docB.getText('content')
  assert.match(textA.toString(), /\\section\{Introduction\}/)
  textA.insert(0, '% alice was here\n')
  textB.insert(textB.length, '\n% bob was here\n')
  await waitFor(() => textA.toString() === textB.toString() && textA.toString().includes('bob was here') && textA.toString().includes('alice was here'))
  a.destroy(); b.destroy(); a.awareness.destroy(); b.awareness.destroy()
  // Persisted: the raw file endpoint reflects both edits.
  await waitFor(async () => {
    const raw = await alice.get(`/api/projects/${projectId}/files/${fileId}/raw`)
    return raw.data.toString().includes('alice was here') && raw.data.toString().includes('bob was here')
  })
})

test('viewers receive updates but cannot write', async () => {
  const carol = client(app.base)
  await carol.register('carol@example.com', 'Carol')
  const invite = await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' })
  await carol.post(`/api/invites/${invite.data.token}/accept`)
  const fileId = file('sections/method.tex').id
  const wsBase = app.base.replace('http', 'ws') + '/collab'
  const make = cookie => class extends WebSocket { constructor(url, protocols) { super(url, protocols, { headers: { cookie } }) } }
  const doc = new Y.Doc()
  const provider = new WebsocketProvider(wsBase, fileId, doc, { WebSocketPolyfill: make(carol.cookie), disableBc: true })
  await waitFor(() => provider.synced)
  doc.getText('content').insert(0, 'VANDALISM ')
  await new Promise(resolve => setTimeout(resolve, 400))
  provider.destroy(); provider.awareness.destroy()
  const raw = await alice.get(`/api/projects/${projectId}/files/${fileId}/raw`)
  assert.ok(!raw.data.toString().includes('VANDALISM'))
  assert.equal((await carol.post(`/api/projects/${projectId}/files`, { path: 'x.tex', content: 'x' })).status, 403)
})

test('cross-site websocket upgrades are rejected', async () => {
  const fileId = file('main.tex').id
  const status = await new Promise(resolve => {
    const ws = new WebSocket(`${app.base.replace('http', 'ws')}/collab/${fileId}`, { headers: { cookie: alice.cookie, origin: 'https://evil.example' } })
    ws.on('unexpected-response', (req, res) => resolve(res.statusCode))
    ws.on('open', () => resolve(101))
  })
  assert.equal(status, 403)
})

test('files: create, rename, delete, reject path traversal', async () => {
  const created = await alice.post(`/api/projects/${projectId}/files`, { path: 'sections/appendix.tex', content: '\\section{Appendix}\n' })
  assert.equal(created.status, 201)
  const conflict = await alice.post(`/api/projects/${projectId}/files?path=sections%2Fappendix.tex`, Buffer.from('unexpected'), { 'content-type': 'application/octet-stream', 'if-none-match': '*' })
  assert.equal(conflict.status, 412)
  assert.equal((await alice.get(`/api/projects/${projectId}/files/${created.data.id}/raw`)).data.toString(), '\\section{Appendix}\n')
  assert.equal((await alice.patch(`/api/projects/${projectId}/files/${created.data.id}`, { path: 'sections/extra.tex' })).status, 200)
  assert.equal((await alice.post(`/api/projects/${projectId}/files`, { path: '../evil.tex', content: 'x' })).status, 400)
  assert.equal((await alice.post(`/api/projects/${projectId}/files`, { path: 'run.sh', content: 'x' })).status, 400)
  assert.equal((await alice.del(`/api/projects/${projectId}/files/${created.data.id}`)).status, 200)
})

test('the server compiles nothing: compile, PDF and SyncTeX routes are gone', async () => {
  for (const [method, url] of [['post', 'compile'], ['get', 'pdf'], ['get', 'synctex/forward?file=main.tex&line=1'], ['post', 'snippet']]) {
    assert.equal((await alice[method](`/api/projects/${projectId}/${url}`)).status, 404, url)
  }
})

test('desktop pipeline: manifest sync, local compile, SyncTeX, build report', { timeout: 240_000 }, async t => {
  const { compiler, tex, root } = await localCompiler()
  if (!tex.found) { t.skip('no local TeX distribution'); return }
  try {
    const first = await desktopCompile(alice, compiler, projectId)
    assert.ok(first.fetched.includes('main.tex'))
    assert.equal(first.result.status, 'success', JSON.stringify(first.result.issues))
    assert.equal(first.result.pages, 2)
    assert.equal(fs.readFileSync(compiler.pdfPath(projectId)).subarray(0, 4).toString(), '%PDF')
    assert.equal(first.report.status, 201)
    // The report is stored per user; the PDF itself never reaches the server.
    assert.equal((await alice.get(`/api/projects/${projectId}/build`)).data.status, 'success')
    assert.equal((await alice.get(`/api/projects/${projectId}`)).data.build.pages, 2)
    assert.equal((await bob.get(`/api/projects/${projectId}/build`)).data, null) // Bob has not compiled
    // SyncTeX both ways, locally.
    const boxes = await compiler.forward(projectId, 'sections/experiments.tex', 7)
    assert.ok(boxes.length > 0 && boxes[0].page >= 1, 'synctex returned no boxes')
    assert.equal((await compiler.inverse(projectId, boxes[0].page, boxes[0].h + 5, boxes[0].v - 2))?.file, 'sections/experiments.tex')
    // Break one file: only that file is fetched again, and the error is located.
    const bad = await alice.post(`/api/projects/${projectId}/files`, { path: 'sections/method.tex', content: '\\section{Method}\nBroken \\undefinedmacro here.\n' })
    assert.equal(bad.status, 201)
    const broken = await desktopCompile(alice, compiler, projectId)
    assert.deepEqual(broken.fetched, ['sections/method.tex'])
    const error = broken.report.data.issues.find(issue => issue.level === 'error')
    assert.ok(error, JSON.stringify(broken.report.data.issues))
    assert.equal(error.file, 'sections/method.tex')
    assert.equal(error.line, 2)
    assert.match(error.message, /Undefined control sequence/)
    const log = await alice.get(`/api/projects/${projectId}/builds/${broken.report.data.id}/log`)
    assert.match(log.data.toString(), /Undefined control sequence/)
    // The agent's compile request reaches this user's desktop app and is answered by its report.
    const emitted = []
    const emitTo = app.bus.emitTo
    app.bus.emitTo = (project, user, event) => { emitted.push(event); return emitTo(project, user, event) }
    try {
      const me = (await alice.get('/api/me')).data.user
      const pending = app.builds.request(projectId, me, 10_000)
      assert.equal(app.builds.request(projectId, me), pending)
      const request = emitted.find(event => event.type === 'compile.request')
      assert.ok(request?.requestId)
      assert.equal(emitted.filter(event => event.type === 'compile.request').length, 1)
      await desktopCompile(alice, compiler, projectId, { requestId: request.requestId })
      assert.ok((await pending)?.issues.some(issue => issue.level === 'error'))
      assert.equal(await app.builds.request(projectId, me, 50), null) // nobody answers → null
    } finally { app.bus.emitTo = emitTo }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('proposals: per-hunk accept merges onto concurrent edits, overlap is refused', async () => {
  const target = file('sections/introduction.tex')
  const base = (await alice.get(`/api/projects/${projectId}/files/${target.id}/raw`)).data.toString()
  const proposed = base
    .replace('Self-supervised pretraining has become', 'Self-supervised pretraining is now')
    .replace('We study a deliberately small setting', 'We deliberately study a small setting')
  const created = await alice.post(`/api/projects/${projectId}/proposals`, { fileId: target.id, proposed, rationale: 'tighten' })
  assert.equal(created.status, 201)
  assert.equal(created.data.hunks.length, 2)
  assert.equal(created.data.checks.ok, true)
  // A collaborator edits a third paragraph and, separately, the line of hunk 1.
  const live = base.replace('Our contributions are:', 'Our main contributions are:').replace('We study a deliberately small setting', 'We study an intentionally small setting')
  await alice.post(`/api/projects/${projectId}/files`, { path: target.path, content: live })
  const first = await alice.post(`/api/projects/${projectId}/proposals/${created.data.id}/accept`, { hunk: 0 })
  assert.equal(first.data.outcomes[0].ok, true)
  const second = await alice.post(`/api/projects/${projectId}/proposals/${created.data.id}/accept`, { hunk: 0 })
  assert.equal(second.data.outcomes[0].ok, false)
  assert.equal(second.data.outcomes[0].reason, 'overlap')
  const text = (await alice.get(`/api/projects/${projectId}/files/${target.id}/raw`)).data.toString()
  assert.match(text, /Self-supervised pretraining is now/)
  assert.match(text, /Our main contributions are:/)
  assert.match(text, /intentionally small setting/)
  const rejected = await alice.post(`/api/projects/${projectId}/proposals/${created.data.id}/reject`, { hunk: 0 })
  assert.equal(rejected.data.status, 'done')
})

test('suggestions: merged onto the live file, joined per author and file', async () => {
  const base = 'An image is split into patches.\n\nSome text in between\nthat nobody touches.\n\nWe use a masking ratio of 0.75.\n\nThe decoder is discarded.\n'
  await alice.post(`/api/projects/${projectId}/files`, { path: 'sections/suggest.tex', content: base })
  const target = (await alice.get(`/api/projects/${projectId}`)).data.files.find(item => item.path === 'sections/suggest.tex')
  const raw = async () => (await alice.get(`/api/projects/${projectId}/files/${target.id}/raw`)).data.toString()
  // A collaborator changes the last line after the suggester read the file.
  const live = `${base.trimEnd()}\n% a note added meanwhile\n`
  await alice.post(`/api/projects/${projectId}/files`, { path: target.path, content: live })
  const first = await alice.post(`/api/projects/${projectId}/proposals`, { fileId: target.id, base, proposed: base.replace('An image is split', 'Each image is split') })
  assert.equal(first.status, 201, JSON.stringify(first.data).slice(0, 300))
  assert.equal(first.data.source, 'user', JSON.stringify(first.data).slice(0, 300))
  assert.ok(first.data.authorName)
  assert.equal(first.data.hunks.length, 1, 'the collaborator\'s line is not part of the suggestion')
  assert.match(first.data.proposed, /a note added meanwhile/)
  // A second suggestion elsewhere in the file joins the first.
  const second = await alice.post(`/api/projects/${projectId}/proposals`, { fileId: target.id, base: live, proposed: live.replace('We use a masking ratio', 'We choose a masking ratio') })
  assert.equal(second.data.id, first.data.id)
  assert.equal(second.data.hunks.length, 2)
  // One that rewrites the same words again cannot join: it stands on its own.
  const third = await alice.post(`/api/projects/${projectId}/proposals`, { fileId: target.id, base: live, proposed: live.replace('An image is split', 'Every image is split') })
  assert.notEqual(third.data.id, first.data.id)
  // A suggestion against text whose same words were rewritten meanwhile is refused.
  const stale = await alice.post(`/api/projects/${projectId}/proposals`, { fileId: target.id, base: base.replace('is split', 'is divided'), proposed: base.replace('is split', 'is cut') })
  assert.equal(stale.status, 409)
  assert.equal(await raw(), live, 'nothing is written until a hunk is accepted')
  for (const id of [first.data.id, third.data.id]) await alice.post(`/api/projects/${projectId}/proposals/${id}/reject`, { hunk: 'all' })
  // Other words of the sentence were rewritten meanwhile: the suggestion is carried onto the sentence as it is now.
  const carried = await alice.post(`/api/projects/${projectId}/proposals`, { fileId: target.id, base: base.replace('An image', 'A picture'), proposed: base.replace('An image is split', 'A picture is cut') })
  assert.equal(carried.status, 201, JSON.stringify(carried.data).slice(0, 300))
  assert.equal(carried.data.proposed, live.replace('is split', 'is cut'))
  assert.equal(carried.data.hunks.length, 1)
  // Its author rewrites it in place — words taken out again, the same words changed once more: it stays the same proposal.
  const rewritten = await alice.call('PUT', `/api/projects/${projectId}/proposals/${carried.data.id}`, { proposed: live.replace('is split', 'is divided') })
  assert.deepEqual([rewritten.status, rewritten.data.id, rewritten.data.status, rewritten.data.hunks.length], [200, carried.data.id, 'open', 1])
  assert.match(rewritten.data.proposed, /An image is divided into patches/)
  // Nobody else may, and an agent's proposal is not a suggestion to rewrite.
  assert.equal((await bob.call('PUT', `/api/projects/${projectId}/proposals/${carried.data.id}`, { proposed: live.replace('is split', 'is torn') })).status, 403)
  // Rewritten back to the text it started from, it is withdrawn; a settled one cannot be rewritten.
  const withdrawn = await alice.call('PUT', `/api/projects/${projectId}/proposals/${carried.data.id}`, { proposed: live })
  assert.deepEqual([withdrawn.status, withdrawn.data.status], [200, 'rejected'])
  assert.equal((await alice.call('PUT', `/api/projects/${projectId}/proposals/${carried.data.id}`, { proposed: live.replace('is split', 'is cut') })).status, 409)
  assert.equal(await raw(), live)
})

test('comments are anchored and follow the text when lines move', async () => {
  const target = file('sections/experiments.tex')
  const text = (await alice.get(`/api/projects/${projectId}/files/${target.id}/raw`)).data.toString()
  const quote = 'a gain of 7.2 points'
  const start = text.indexOf(quote)
  const added = await bob.post(`/api/projects/${projectId}/comments`, { fileId: target.id, start, end: start + quote.length, quote, content: 'Report the std over episodes.' })
  assert.equal(added.status, 201)
  await alice.post(`/api/projects/${projectId}/files`, { path: target.path, content: '% moved down\n% again\n' + text })
  await alice.post(`/api/projects/${projectId}/comments/${added.data.id}/replies`, { content: 'Will do.' })
  const listed = await alice.get(`/api/projects/${projectId}/comments`)
  const thread = listed.data.find(comment => comment.id === added.data.id)
  assert.equal(thread.current, quote)
  assert.equal(thread.line, text.slice(0, start).split('\n').length + 2)
  assert.equal(thread.replies[0].content, 'Will do.')
  await alice.patch(`/api/projects/${projectId}/comments/${added.data.id}`, { resolved: true })
  assert.equal((await alice.get(`/api/projects/${projectId}/comments`)).data.find(comment => comment.id === added.data.id).resolved, true)
})

test('ontology: ingest a run with a personal access token, lint and export PROV-O', async () => {
  const experiments = file('sections/experiments.tex')
  const text = (await alice.get(`/api/projects/${projectId}/files/${experiments.id}/raw`)).data.toString()
  const quote = 'Masked pretraining improves\n1-shot accuracy from 61.2\\% to 68.4\\%'
  const start = text.indexOf(quote)
  assert.ok(start >= 0)
  const claim = await alice.post(`/api/projects/${projectId}/ontology/nodes`, { kind: 'claim', title: 'Pretraining gain', selection: { fileId: experiments.id, start, end: start + quote.length, quote } })
  assert.equal(claim.status, 201)
  const token = await alice.post('/api/tokens', { name: 'trainer', projectId, scope: 'ontology' })
  const headers = { authorization: `Bearer ${token.data.token}`, 'content-type': 'application/json' }
  const ingest = await fetch(`${app.base}/api/projects/${projectId}/ontology/runs`, {
    method: 'POST', headers,
    body: JSON.stringify({
      runId: 'mpr-enc6-r075', title: 'MPR ρ=0.75', config: { mask_ratio: 0.75, epochs: 200 }, metrics: { acc_1shot: 0.684 },
      commit: { commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', repo: 'https://github.com/example/mpr-fewshot' },
      datasets: [{ title: 'miniImageNet', version: 'v2-2024' }],
      artifacts: [{ title: 'Main table', label: 'tab:main', metrics: { ours: 68.4, baseline: 61.2 }, supports: [claim.data.id] }],
    }),
  })
  assert.equal(ingest.status, 201, await ingest.clone().text())
  // Same runId again updates instead of duplicating.
  await fetch(`${app.base}/api/projects/${projectId}/ontology/runs`, { method: 'POST', headers, body: JSON.stringify({ runId: 'mpr-enc6-r075', metrics: { acc_1shot: 0.684, loss: 0.21 } }) })
  // The ontology-scoped token cannot touch anything else.
  assert.equal((await fetch(`${app.base}/api/projects/${projectId}`, { headers })).status, 403)
  const graph = await alice.get(`/api/projects/${projectId}/ontology`)
  assert.equal(graph.data.nodes.filter(node => node.kind === 'run').length, 1)
  assert.equal(graph.data.nodes.find(node => node.kind === 'run').metrics.loss, 0.21)
  const trace = graph.data.trace.find(item => item.claim.id === claim.data.id)
  assert.equal(trace.evidence[0].runs[0].run.runId, 'mpr-enc6-r075')
  assert.deepEqual(trace.evidence[0].runs[0].inputs.map(node => node.kind).sort(), ['commit', 'dataset'])
  assert.ok(!graph.data.lint.issues.some(issue => issue.rule === 'claim-unsupported' && issue.node === claim.data.id))
  assert.ok(!graph.data.lint.issues.some(issue => issue.rule === 'number-mismatch'))
  // Change a number in the paper: the claim drifts and no longer matches the metrics.
  await alice.post(`/api/projects/${projectId}/files`, { path: experiments.path, content: text.replace('to 68.4\\%', 'to 69.4\\%') })
  const after = await alice.get(`/api/projects/${projectId}/ontology`)
  assert.ok(after.data.lint.issues.some(issue => issue.rule === 'number-mismatch' && /69\.4/.test(issue.message)))
  assert.ok(after.data.lint.issues.some(issue => issue.rule === 'claim-drift'))
  const jsonld = await alice.get(`/api/projects/${projectId}/ontology.jsonld`)
  const doc = jsonld.data
  const run = doc['@graph'].find(node => node['@type'].includes('sl:Run'))
  assert.ok(run['@type'].includes('prov:Activity'))
  assert.equal(run['prov:used'].length, 2)
  const artifact = doc['@graph'].find(node => node['@type'].includes('sl:Artifact'))
  assert.equal(artifact['prov:wasGeneratedBy'][0]['@id'], run['@id'])
})

test('ontology: links are web addresses, on a first ingest and when a run is sent again', async () => {
  // The Ontology panel opens these links; a javascript: one would run in whoever clicks it.
  const { data: { id } } = await alice.post('/api/projects', { name: 'Ontology links' })
  const commit = 'b'.repeat(40)
  const runs = body => alice.post(`/api/projects/${id}/ontology/runs`, body)
  assert.equal((await runs({ runId: 'r1', commit: { commit, repo: 'https://example.com/lab/repo' }, datasets: [{ title: 'd', version: '1', source: 'https://example.com/d' }], artifacts: [{ title: 'a' }] })).status, 201)
  for (const body of [
    { runId: 'r1', source: 'javascript:alert(document.domain)' },
    { runId: 'r1', commit: { commit, repo: 'javascript:alert(document.domain)//' } },
    { runId: 'r1', datasets: [{ title: 'd', version: '1', source: 'javascript:alert(1)' }] },
    { runId: 'r1', artifacts: [{ title: 'a', source: 'data:text/html,<script>alert(1)</script>' }] },
    { runId: 'r2', commit: { commit: 'c'.repeat(40), repo: 'javascript:alert(1)//' } },
    // Sent again, a node is held to the rules of a new one (here: a link longer than a node keeps).
    { runId: 'r1', datasets: [{ title: 'd', version: '1', source: `https://example.com/${'x'.repeat(1100)}` }] },
  ]) assert.equal((await runs(body)).status, 400, JSON.stringify(body).slice(0, 120))
  assert.equal((await alice.post(`/api/projects/${id}/ontology/scan`, { version: 1, git: { commit, repo: 'javascript:alert(1)//' } })).status, 400)
  assert.equal((await runs({ runId: 'r1', source: 'https://example.com/runs/r1', datasets: [{ title: 'd', version: '1', source: 'https://example.com/d2' }] })).status, 201)
  const { data: graph } = await alice.get(`/api/projects/${id}/ontology`)
  for (const node of graph.nodes) for (const key of ['source', 'repo']) if (node[key] !== undefined) assert.match(node[key], /^https:\/\/example\.com\//, `${node.kind}.${key}`)
  assert.equal(graph.nodes.find(node => node.kind === 'dataset').source, 'https://example.com/d2')
  assert.equal(graph.nodes.find(node => node.kind === 'run').source, 'https://example.com/runs/r1')
})

test('versions: save, diff, restore', async () => {
  const saved = await alice.post(`/api/projects/${projectId}/versions`, { label: 'before cleanup' })
  assert.equal(saved.status, 201)
  const main = file('main.tex')
  const original = (await alice.get(`/api/projects/${projectId}/files/${main.id}/raw`)).data.toString()
  await alice.post(`/api/projects/${projectId}/files`, { path: 'main.tex', content: original.replace('Ada Example', 'Ada Changed') })
  await alice.post(`/api/projects/${projectId}/files`, { path: 'notes.md', content: '# notes' })
  const diff = await alice.get(`/api/projects/${projectId}/versions/${saved.data.id}/diff`)
  assert.deepEqual(diff.data.map(change => `${change.status}:${change.path}`).sort(), ['added:notes.md', 'modified:main.tex'])
  await alice.post(`/api/projects/${projectId}/versions/${saved.data.id}/restore`)
  const restored = (await alice.get(`/api/projects/${projectId}/files/${main.id}/raw`)).data.toString()
  assert.equal(restored, original)
  const project = await alice.get(`/api/projects/${projectId}`)
  assert.ok(!project.data.files.some(entry => entry.path === 'notes.md'))
})

test('zip export and import round-trip', async () => {
  const zip = await alice.get(`/api/projects/${projectId}/zip`)
  assert.equal(zip.status, 200)
  const imported = await alice.post('/api/projects/import?name=Roundtrip', zip.data, { 'content-type': 'application/zip' })
  assert.equal(imported.status, 201, JSON.stringify(imported.data))
  const project = await alice.get(`/api/projects/${imported.data.id}`)
  assert.equal(project.data.main, 'main.tex')
  assert.equal(project.data.files.length, (await alice.get(`/api/projects/${projectId}`)).data.files.length)
  const evil = Buffer.from(zipSync({ '../escape.tex': new TextEncoder().encode('x'), 'main.tex': new TextEncoder().encode('x') }))
  assert.equal((await alice.post('/api/projects/import?name=Evil', evil, { 'content-type': 'application/zip' })).status, 400)
})
