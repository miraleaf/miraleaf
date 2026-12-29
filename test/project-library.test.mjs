import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { boot, client } from './helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

async function setup(t) {
  const app = await boot()
  t.after(() => app.stop())
  const [owner, writer, viewer, outside] = Array.from({ length: 4 }, () => client(app.base))
  const people = []
  for (const who of [owner, writer, viewer, outside]) people.push(await who.register(`page-${people.length}@fern.invalid`))
  const { id } = (await owner.post('/api/projects', { name: 'Field records', template: 'blank' })).data
  for (const [who, role] of [[writer, 'editor'], [viewer, 'viewer']]) {
    const invitation = (await owner.post(`/api/projects/${id}/invites`, { role })).data
    await who.post(`/api/invites/${invitation.token}/accept`)
  }
  const collectionId = (await writer.get('/api/library')).data.personal
  const url = `/api/projects/${id}/library`
  const save = async (title, folder, citeKey) => (await writer.post(`/api/library/collections/${collectionId}/items`,
    { kind: 'paper', title, folder, citeKey, authors: ['Dry Reed'], date: '2025', note: 'secret note', abstract: 'Short abstract', tags: ['secret tag'] })).data.item
  const bib = () => app.projects.listFiles(id).filter(file => file.path.endsWith('.bib')).map(file => app.projects.readText(id, file.path).text).join('')
  return { app, people, owner, writer, viewer, outside, id, collectionId, url, save, bib }
}

test('a linked folder follows additions and moves, without granting collection access or expanding old mounts', async t => {
  const { app, people, owner, writer, viewer, outside, id, collectionId, url, save, bib } = await setup(t)
  const inScope = await save('Visible field record', 'Fieldwork', 'reed')
  const other = await save('Notebook at home', 'Home', 'home')
  const binding = { collectionId, folder: { kind: 'name', key: 'Fieldwork' } }
  assert.equal((await writer.post(url, { ...binding, folder: { kind: 'name', key: 'absent' } })).status, 404)
  assert.deepEqual((await owner.get(url)).data, [])
  assert.equal((await writer.post(url, binding)).data.entries, 0)
  // 旧客户端重试仅携带库 ID 的请求时，不能把已选文件夹扩大成全库。
  await writer.post(url, { collectionId })
  assert.equal(bib(), '')
  assert.doesNotMatch(bib(), /Notebook|secret/)
  assert.equal((await owner.get(url)).data[0].items, 1)
  assert.equal((await owner.get(`/api/library/items/${inScope.id}`)).status, 404)
  assert.equal((await owner.get(`${url}/read/${other.id}`)).status, 404)
  assert.equal((await viewer.get(`${url}/context`)).status, 403)
  assert.equal((await outside.get(`${url}/context`)).status, 404)
  assert.equal((await owner.post(url, binding)).status, 404)
  const source = await owner.get(`${url}/sources/${collectionId}`)
  assert.deepEqual(source.data.map(item => item.citeKey), ['reed'])
  const opened = (await owner.get(`${url}/read/${inScope.id}`)).data
  assert.equal(opened.abstract, 'Short abstract')
  assert.doesNotMatch(JSON.stringify([opened, source.data]), /secret|Notebook/)
  const resolve = async keys => (await owner.post(`${url}/resolve`, { keys })).data
  assert.deepEqual((await resolve(['reed', 'home', 'missing'])).map(x => x.id), [inScope.id])
  await owner.put(`${url}/visibility`, { hidden: true })
  assert.equal((await owner.get(`${url}/context`)).data.hidden, true)
  assert.equal((await writer.get(`${url}/context`)).data.hidden, false)
  const later = await save('Arrived after linking', 'Fieldwork', 'late')
  assert.equal(bib(), '')
  assert.ok(!app.projects.listFiles(id).some(file => file.path.endsWith('.bib')))
  await writer.patch(`/api/library/items/${inScope.id}`, { folder: 'Home' })
  assert.doesNotMatch(bib(), /Visible field record/)
  assert.equal((await owner.get(`${url}/read/${inScope.id}`)).status, 404)
  assert.deepEqual((await resolve(['reed', 'late'])).map(x => x.id), [later.id])
  app.projects.addFile(id, people[0], 'extra.bib', Buffer.from('@article{otherKey, title={Arrived after linking}}'))
  assert.equal((await resolve(['otherKey']))[0].id, later.id)
  await owner.patch(`/api/projects/${id}/members/${people[1].id}`, { role: 'viewer' })
  assert.deepEqual((await owner.get(url)).data, [])
  assert.match(bib(), /Arrived after linking/)
  assert.equal((await owner.get(`${url}/read/${later.id}`)).status, 404)
})

test('explicit subscriptions share only sources, support citing and revoke with their link', async t => {
  const { app, owner, writer, id, url, collectionId, bib } = await setup(t)
  const config = { ...subscriptionDraft('zh', 'UTC', Date.now()), name: 'Field issue', query: 'secret search', enabled: false }
  const { id: feed } = (await writer.post('/api/subscriptions', config)).data
  const foreign = (await owner.post('/api/subscriptions', config)).data.id
  const link = { collectionId, feeds: [feed] }
  assert.equal((await writer.post(url, { ...link, feeds: [foreign] })).status, 403)
  assert.deepEqual((await owner.get(url)).data, [])
  assert.equal((await writer.post(url, link)).status, 201)
  const run = randomUUID(), articleId = randomUUID()
  app.sql.run("INSERT INTO subscription_runs VALUES (?,?,1,2,'{}')", run, feed)
  app.sql.run(`INSERT INTO subscription_articles(id,run,rank,aliases,data) VALUES (?,?,1,'[]',?)`, articleId, run,
    JSON.stringify({ item: { title: 'Greenhouse sample plots', kind: 'paper', note: 'secret note', authors: ['June Leaf'], date: '2026' }, judgment: 'secret opinion' }))
  const context = (await owner.get(`${url}/context`)).data
  assert.equal(context.feeds[0].items, 1)
  const result = (await owner.get(`${url}/sources/${feed}`)).data
  assert.equal(result[0].id, articleId)
  assert.doesNotMatch(JSON.stringify([context, result]), /secret/)
  assert.doesNotMatch(bib(), /Greenhouse/)
  const entry = (await owner.post(`/api/projects/${id}/bibliography/import`, { projectItemId: articleId })).data.results[0]
  assert.equal(entry.status, 'added')
  assert.equal((await owner.post(url + '/resolve', { keys: [entry.key] })).data[0].id, articleId)
  assert.equal((await owner.get(`/api/subscriptions/${feed}`)).status, 404)
  await writer.post(url, { ...link, feeds: [] })
  assert.equal((await owner.get(`${url}/read/${articleId}?article=1`)).status, 404)
  assert.equal((await owner.post(`/api/projects/${id}/bibliography/import`, { projectItemId: articleId })).status, 404)
})

test('linked keys avoid existing keys, imports use exact folder ids and unlink revokes reading', async t => {
  const { app, owner, writer, people, id, url } = await setup(t)
  const lib = app.services.library
  const collectionId = lib.createCollection(people[1], 'Imported shelf').id
  app.sql.run('INSERT INTO library_folder_imports VALUES (?,?,?,?)', collectionId, people[1].id, 'test-tree',
    JSON.stringify([{ key: 'node1', name: 'Plot', parent: null }]))
  const { item } = lib.save(people[1], collectionId, { title: 'Tree survey record', kind: 'paper', citeKey: 'plot' })
  app.sql.run(`UPDATE library_items SET data=json_set(data,'$.folderImport.folders',json('["node1"]')) WHERE id=?`, item.id)
  lib.save(people[1], collectionId, { title: 'Name collision', kind: 'paper', folder: 'node1' })
  app.projects.addFile(id, people[0], 'other.bib', Buffer.from('@misc{plot, title={Project document}}'))
  const response = await writer.post(url, { collectionId, folder: { kind: 'tree', key: 'node1' } })
  assert.equal(response.data.entries, 0)
  assert.equal(response.data.collections[0].items, 1)
  const load = () => owner.post(`/api/projects/${id}/bibliography/import`, { projectItemId: item.id })
  assert.equal((await load()).data.results[0].key, 'plot_2')
  assert.equal((await load()).data.results[0].status, 'existing')
  const before = app.projects.readText(id, 'other.bib').text
  assert.doesNotMatch(before, /Name collision/)
  const keys = ['plot', 'plot_2']
  assert.deepEqual((await owner.post(url + '/resolve', { keys })).data.map(entry => entry.key), ['plot_2'])
  await writer.del(`${url}/${collectionId}`)
  assert.equal((await owner.get(`${url}/read/${item.id}`)).status, 404)
  assert.equal(app.projects.readText(id, 'other.bib').text, before)
  app.sql.run("INSERT INTO project_collections VALUES (?,?,?,datetime('now'))", id, collectionId, people[1].id)
  assert.deepEqual((await owner.get(url + '/context')).data.collections, [])
  assert.equal((await owner.get(`${url}/read/${item.id}`)).status, 404)
})

test('citing a short Chinese title again reuses its key and opens the same source', async t => {
  const { owner, writer, id, url, collectionId, save, bib } = await setup(t)
  const item = await save('林下苔藓', '样地', 'moss')
  await writer.post(url, { collectionId })
  const add = async () => (await owner.post(`/api/projects/${id}/bibliography/import`, { projectItemId: item.id })).data.results[0]
  assert.equal((await add()).status, 'added')
  const before = bib()
  assert.equal((await add()).status, 'existing')
  assert.equal(bib(), before)
  assert.equal((await owner.post(url + '/resolve', { keys: ['moss'] })).data[0].id, item.id)
})

test('project MCP searches and reads the linked folder and proposes only the requested reference', async t => {
  const { app, owner, writer, id, url, collectionId, save, bib } = await setup(t)
  const first = await save('Seedling sample quadrats', 'Results', 'seedlings')
  await save('Winter sample quadrats', 'Results', 'winter')
  const other = await save('Private sample quadrats', 'Archive', 'archive')
  await writer.post(url, { collectionId, folder: { kind: 'name', key: 'Results' } })
  const { token } = (await owner.post('/api/tokens', { name: 'test editor', projectId: id, scope: 'agent' })).data
  const mcp = new Client({ name: 'project-sources', version: '1' })
  await mcp.connect(new StreamableHTTPClientTransport(new URL(app.base + '/api/sdk/mcp'), {
    requestInit: { headers: { authorization: 'Bearer ' + token } },
  }))
  try {
    const request = (name, args) => mcp.callTool({ name, arguments: args })
    const call = async (name, args) => {
      const result = await request(name, args)
      assert.equal(result.isError, false, result.content[0].text.slice(0, 200))
      return JSON.parse(result.content[0].text.split('\n\n')[0])
    }
    const list = await call('library_search', { project_only: true, query: 'sample' })
    assert.equal(list.total, 2)
    const read = await call('library_item', { item_id: first.id })
    assert.equal(read.abstract, 'Short abstract')
    assert.doesNotMatch(JSON.stringify([list, read]), /secret|Private sample/)
    assert.equal((await request('cite', { item_ids: [other.id] })).isError, true)
    const proposal = await call('cite', { item_ids: [first.id] })
    assert.equal(proposal.citations[0].key, 'seedlings')
    assert.equal(bib(), '')
    assert.ok(!app.projects.listFiles(id).some(f => f.path.endsWith('.bib')))
    assert.equal((await owner.post(`/api/projects/${id}/file-proposals/${proposal.proposals[0].proposalId}/accept`)).status, 200)
    assert.match(bib(), /Seedling sample/)
    assert.doesNotMatch(bib(), /Winter|Private sample/)
    await writer.del(`${url}/${collectionId}`)
    assert.equal((await request('library_item', { item_id: first.id })).isError, true)
    assert.match(bib(), /Seedling sample/)
  } finally { await mcp.close() }
})
