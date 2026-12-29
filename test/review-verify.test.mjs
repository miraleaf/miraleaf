import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'

async function setup(t) {
  const app = await boot()
  t.after(() => app.stop())
  const owner = client(app.base), member = client(app.base)
  const author = await owner.register('winter@review.test')
  await member.register('spring@review.test')
  const project = app.projects.create(author, { name: 'Slope profiles', files: [
    { path: 'main.tex', type: 'text', text: 'North\nflat\nEast\n' },
    { path: 'appendix.tex', type: 'text', text: 'Low' },
  ] })
  const root = '/api/projects/' + project
  const { token } = (await owner.post(root + '/invites', { role: 'editor' })).data
  await member.post('/api/invites/' + token + '/accept', {})
  const read = (path = 'main.tex') => app.projects.readText(project, path)
  const propose = (proposed, path, source) => app.proposals.create(project, author, { proposed, fileId: read(path).id, source })
  const edit = (path, text) => app.projects.editText(project, author, read(path).id, text, 'file.edit', { path })
  const api = root + '/proposals/'
  const group = (...edits) => owner.post(api + 'accept-selected', edits.map(({ id, updated }) => ({ id, updated })))
  const undo = (receipt, by = owner) => by.post(api + 'undo', receipt)
  return { app, owner, member, project, read, propose, edit, group, undo, api }
}

test('selected agent edits preserve unrelated changes and can be undone once, only by the reviewer', async t => {
  const { app, owner, member, project, read, propose, edit, group, undo } = await setup(t)
  const first = propose('South\nflat\nEast\n'), last = propose('North\nflat\nWest\n')
  const other = propose('High', 'appendix.tex')
  edit('main.tex', 'North\nrising\nEast\n')
  const result = await group(first, last, other)
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.equal(result.data.applied, 3)
  assert.equal(read().text, 'South\nrising\nWest\n')
  assert.equal(read('appendix.tex').text, 'High')
  const receipt = result.data.undo
  assert.equal((await undo(receipt, member)).status, 409)
  assert.equal((await undo(receipt)).data.reopened, 3)
  assert.equal((await undo(receipt)).status, 409)
  assert.equal(read().text, 'North\nrising\nEast\n')
  assert.equal(read('appendix.tex').text, 'Low')
  assert.equal(app.proposals.list(project, { status: 'open' }).length, 3)
  assert.equal(app.sql.get("SELECT count(*) n FROM ai_use WHERE action='accepted'").n, 0)
  const base = '/api/projects/' + project + '/ai-use'
  assert.equal((await owner.get(base)).data.totals.accepted, 0)
  assert.match((await owner.get(base + '/record?format=html&kind=record&language=zh')).data.toString(), /接受后已撤销/)
})

test('a conflict anywhere blocks the whole group, including on undo', async t => {
  const { read, propose, edit, group, undo } = await setup(t)
  const a = propose('South\nflat\nEast\n'), b = propose('High', 'appendix.tex')
  edit('appendix.tex', 'Medium')
  assert.equal((await group(a, b)).status, 409)
  assert.equal(read().text, 'North\nflat\nEast\n')
  edit('appendix.tex', 'Low')
  const { data } = await group(a, b)
  edit('appendix.tex', 'High again')
  assert.equal((await undo(data.undo)).status, 409)
  assert.equal(read().text, 'South\nflat\nEast\n')
  assert.equal(read('appendix.tex').text, 'High again')
})

test('rejects mixed or stale selections and protects a single hunk against reindexing', async t => {
  const { app, owner, project, read, propose, group, undo, api } = await setup(t)
  const a = propose('South\nflat\nWest\n')
  const human = propose('High', 'appendix.tex', 'user')
  assert.equal((await group(a, human)).status, 409)
  assert.equal((await group(a, a)).status, 409)
  assert.equal((await group({ ...a, updated: 'stale' })).status, 409)
  const decide = action => owner.post(api + a.id + '/' + action, { updated: a.updated, hunk: 0 })
  const { data } = await decide('accept')
  assert.equal(read().text, 'South\nflat\nEast\n')
  assert.equal((await decide('reject')).status, 409)
  assert.equal((await decide('accept')).status, 409)
  assert.equal((await undo(data.undo)).status, 200)
  assert.equal(app.proposals.get(project, a.id).hunks.length, 2)
  assert.equal(read().text, a.base)
})

test('partial acceptance leaves the conflicting passage open and undo keeps the concurrent revision', async t => {
  const { app, owner, project, read, propose, edit, undo, api } = await setup(t)
  const p = propose('South\nflat\nWest\n')
  edit('main.tex', 'North\nflat\nCoast\n')
  const { data } = await owner.post(api + p.id + '/accept', { updated: p.updated, hunk: 'all' })
  assert.deepEqual(data.outcomes.map(o => o.ok), [true, false])
  assert.equal(data.proposal.status, 'open')
  assert.equal(read().text, 'South\nflat\nCoast\n')
  assert.equal((await undo(data.undo)).status, 200)
  assert.equal(read().text, 'North\nflat\nCoast\n')
  assert.equal(app.proposals.get(project, p.id).hunks.length, 2)
})

test('a stale local sync gets one fresh manifest, never compiles or publishes missing input', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => { if (original) Object.defineProperty(globalThis, 'window', original); else delete globalThis.window })
  let attempts = 0, builds = 0, version = 0
  globalThis.window = { miraleafDesktop: {
    stale: async () => attempts < 4 ? ['main.tex'] : [],
    apply: async () => { attempts++ },
    compile: async () => { builds++; return { status: 'success', durationMs: 1, pdfUrl: 'test:build', issues: [], log: '' } },
  } }
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path.endsWith('/manifest')) return Response.json({ files: [{ path: 'main.tex', id: 'synthetic' }], fingerprint: 'test-' + ++version })
    if (path.endsWith('/raw')) return new Response('synthetic')
    if (path.endsWith('/builds')) return Response.json(JSON.parse(options.body))
    throw new Error(path)
  })
  const { compileProject } = await import('../web/src/desktop.js')
  await assert.rejects(compileProject('test', { share: true }), /still syncing/)
  assert.equal(attempts, 2)
  assert.equal(builds, 0)
  const result = await compileProject('test')
  assert.equal(result.fingerprint, 'test-4')
  assert.equal(builds, 1)
})
