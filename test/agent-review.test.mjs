import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { boot, client } from './helpers.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'
import { acceptHunk, hunks, rejectHunk } from '../shared/hunks.js'

test('paragraphs inserted or deleted together are independently reviewable', () => {
  const before = 'Top\n\nBottom'
  const after = 'Top\n\nFirst\nline two\n\nSecond\n\nBottom'
  assert.equal(hunks(before, after).length, 2)
  assert.equal(acceptHunk(before, after, 1), 'Top\n\nSecond\n\nBottom')
  assert.equal(rejectHunk(before, after, 1), 'Top\n\nFirst\nline two\n\nBottom')
  assert.equal(acceptHunk(after, before, 0), 'Top\n\nSecond\n\nBottom')
  assert.equal(hunks(before, 'Top\n\n\\begin{table}\n\nData\n\\end{table}\n\nBottom').length, 1)
})

test('all scopes leave the manuscript, pending decisions and agent attribution to the author', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const owner = client(app.base)
  await owner.register('author-review@example.test', 'Test Author')
  const projectId = (await owner.post('/api/projects', { name: 'Independent review', template: 'blank' })).data.id
  const base = '/api/projects/' + projectId
  const source = 'Amber.\n\nBlue.\n'
  const { data: { id } } = await owner.post(base + '/files', { path: 'notes.tex', content: source })
  const read = async () => (await owner.get(base + '/files/' + id + '/raw')).data.toString()
  const issue = async (scope, bound = true) => (await owner.post('/api/tokens', { name: 'Proposal writer', scope, ...(bound && { projectId }) })).data.token
  const full = await issue('full')
  const agent = await issue('agent')
  const paper = new Miraleaf({ url: app.base, token: full }).project(projectId)
  const edit = await paper.edit('notes.tex', { edits: [{ oldText: 'Amber.', newText: 'Gold.' }, { oldText: 'Blue.', newText: 'Navy.' }], rationale: 'Make both colors precise.' })
  assert.equal(edit.hunks.length, 2)
  const offer = await paper.createFile('extra.tex', 'Some details', { rationale: 'Give details.' })
  assert.equal(await read(), source)
  assert.equal((await paper.overview()).openProposals, 2)
  const proposal = '/proposals/' + edit.proposalId
  const file = '/file-proposals/' + offer.proposalId
  const f = '/files/' + id
  const version = (await owner.post(base + '/versions', { label: 'First' })).data.id
  const routes = [
    ['POST', proposal + '/accept'], ['POST', proposal + '/reject'], ['POST', file + '/accept'], ['POST', file + '/reject'],
    ['POST', '/proposals'], ['PUT', proposal], ['POST', f + '/splice'], ['POST', '/files'], ['PATCH', f], ['DELETE', f],
    ['POST', '/versions/' + version + '/restore'], ['POST', '/library'], ['POST', '/library/sync'], ['DELETE', '/library/' + randomUUID()],
    ['POST', '/bibliography/import'], ['POST', '/bibliography/check'], ['POST', '/bibliography/audit/fix'], ['DELETE', ''],
  ]
  for (const token of [agent, full, await issue('full', false)]) {
    const send = (method, route, data) => fetch(app.base + route, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(data) })
    for (const [method, route] of routes) {
      const result = await send(method, base + route, { hunk: 0, apply: true, fileId: id, proposed: 'Unreviewed' })
      assert.equal(result.status, 403, method + ' ' + route)
    }
    const sdk = '/api/sdk/projects/' + projectId + '/tools/'
    for (const action of ['accept_proposal', 'reject_proposal', 'project_library']) {
      assert.equal((await send('POST', sdk + action, { proposal_id: edit.proposalId, hunk: 0 })).status, 403)
    }
    assert.equal((await send('POST', sdk + 'put_file', { path: 'notes.tex', text: 'Whole replacement.' })).status, 409)
  }
  const pending = (await owner.get(base + proposal)).data
  assert.equal(pending.source, 'agent')
  assert.equal(pending.status, 'open')
  assert.equal(await read(), source)
  assert.equal((await owner.post(base + proposal + '/accept', { hunk: 1 })).data.outcomes[0].ok, true)
  assert.equal((await owner.post(base + proposal + '/reject', { hunk: 0 })).status, 200)
  assert.equal((await owner.post(base + file + '/reject', {})).status, 200)
  assert.equal(await read(), 'Amber.\n\nNavy.\n')
  assert.ok(!(await paper.overview()).files.some(x => x.path === 'extra.tex'))
  assert.deepEqual(await paper.proposals(), [])
  const events = app.sql.all('SELECT action,detail,agent FROM ai_use WHERE project_id=? AND target=? ORDER BY rowid', projectId, edit.proposalId)
  assert.deepEqual(events.map(e => e.action), ['proposed', 'accepted', 'rejected'])
  assert.equal(JSON.parse(events[0].agent).kind, 'outside')
  assert.equal(JSON.parse(events[1].detail).changes[0].added, 'Navy.')
  assert.equal(JSON.parse(events[2].detail).changes[0].added, 'Gold.')

  // 旧站点的高权限令牌也无法启动日常审阅桥。
  const bridge = 'bin/miraleaf-review-mcp.mjs'
  const env = { MIRALEAF_URL: app.base, MIRALEAF_PROJECT: projectId, MIRALEAF_TOKEN: agent }
  for (const token of [full, await issue('agent', false)]) {
    await assert.rejects(promisify(execFile)(process.execPath, [bridge], { env: { ...env, MIRALEAF_TOKEN: token }, timeout: 8000 }),
      error => error.code === 1 && error.stderr.includes('bound to this project'))
  }
  const mcp = new Client({ name: 'review-test', version: '1' })
  t.after(() => mcp.close())
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [bridge], env }))
  const names = (await mcp.listTools()).tools.map(t => t.name)
  assert.ok(names.includes('propose_edit') && names.includes('put_file'))
  for (const name of ['accept_proposal', 'reject_proposal', 'project_library', 'create_file', 'cite', 'project_invite', 'library_search']) {
    assert.ok(!names.includes(name))
    assert.equal((await mcp.callTool({ name, arguments: {} })).isError, true)
  }
  for (const name of ['propose_edit', 'put_file']) {
    assert.equal((await mcp.callTool({ name, arguments: { path: 'notes.tex', text: 'Unreviewed', content: 'Unreviewed', rationale: 'Propose.' } })).isError, true)
  }
  const result = await mcp.callTool({ name: 'propose_edit', arguments: { path: 'notes.tex', edits: [{ old_text: 'Navy.', new_text: 'Ocean.' }], rationale: 'Be specific.' } })
  assert.equal(result.isError, false)
  assert.equal(await read(), 'Amber.\n\nNavy.\n')
  assert.equal((await paper.proposals()).length, 1)
})
