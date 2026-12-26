import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { schemasFor } from '../lib/agent/external.mjs'

const list = { jsonrpc: '2.0', method: 'tools/list', id: 1 }
const post = (base, body, headers = {}, path = '/api/sdk/mcp') => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify(body),
})

test('the MCP catalog requires sign-in by default', async t => {
  const app = await boot()
  t.after(() => app.stop())
  assert.equal((await post(app.base, list)).status, 401)
})

test('the optional catalog returns static descriptions only and preserves OAuth and token scope', async t => {
  const app = await boot({ MIRALEAF_PUBLIC_MCP_CATALOG: 'on' })
  t.after(() => app.stop())
  const expected = schemasFor({ projectId: 'sample', role: 'editor', scope: 'agent', bound: true }, { mcp: true })
  const first = await post(app.base, list)
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await first.json(), { jsonrpc: '2.0', id: 1, result: { tools: expected } })
  const person = client(app.base)
  await person.register('catalog-check@example.com', 'Catalog tester')
  const { data: project } = await person.post('/api/projects', { name: 'Sample project', template: 'blank' })
  const path = '/api/sdk/projects/' + project.id + '/mcp'
  const again = await post(app.base, { ...list, id: 'test-list', params: {} })
  assert.deepEqual(await again.json(), { jsonrpc: '2.0', id: 'test-list', result: { tools: expected } })
  assert.ok(!expected.some(tool => ['accept_proposal', 'reject_proposal', 'library_remove'].includes(tool.name)))
  const call = { ...list, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'main.tex' } } }
  for (const body of [call, [list, call], { ...list, method: 'initialize' }, { ...list, method: 'prompts/list' }, { ...list, id: null },
    { ...list, method: 'resources/list' }, { ...list, method: 'resources/read', params: { uri: 'miraleaf://guide' } },
    { ...list, params: { cursor: 'unexpected' } }]) {
    const response = await post(app.base, body)
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('www-authenticate'), 'Bearer resource_metadata="' + app.base + '/.well-known/oauth-protected-resource/api/sdk/mcp"')
  }
  assert.equal((await post(app.base, list, {}, path)).status, 401)
  assert.equal((await post(app.base, list, { authorization: 'Bearer invalid' })).status, 401)
  assert.equal((await post(app.base, list, { cookie: 'session=invalid' })).status, 401)
  const grant = await person.post('/api/tokens', { name: 'Library test', scope: 'agent' })
  const auth = { authorization: 'Bearer ' + grant.data.token }
  const library = await post(app.base, list, auth)
  assert.equal(library.status, 200)
  const names = (await library.json()).result.tools.map(tool => tool.name)
  assert.ok(names.includes('library_search') && !names.includes('read_file'))

  const imported = await post(app.base, {
    ...list, method: 'tools/call', params: { name: 'library_import_references',
      arguments: { text: 'TY  - JOUR\nTI  - Synthetic sediment study\nER  - ', filename: 'references.ris' } },
  }, auth)
  const { result } = await imported.json()
  assert.equal(result.isError, false, result.content[0].text)
  assert.deepEqual(JSON.parse(result.content[0].text).added, 1)
  assert.ok(!names.includes('library_import_zotero') && !names.includes('library_import_reference_file'))
})
