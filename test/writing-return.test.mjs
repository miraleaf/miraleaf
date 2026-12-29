import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { researchTopics } from '../web/src/researchTopics.js'
import { difference, recentProject, reminder, rememberProgress, rememberPlace, lastProgress } from '../web/src/writingReturn.js'

test('return to writing counts only shared changes and isolates each account', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const writer = client(app.base), peer = client(app.base)
  const user = await writer.register('drift@fields.test')
  const reviewer = await peer.register('forest@fields.test')
  const id = app.projects.create(user, { name: 'Rain sensors', files: [{ path: 'sensor.tex', type: 'text', text: 'Field note' }] })
  const root = '/api/projects/' + id
  const fileId = app.projects.readText(id, 'sensor.tex').id
  assert.equal((await peer.get(root + '/progress')).status, 404)
  assert.equal((await writer.get(root + '/progress?after=-1')).status, 400)
  const { token } = (await writer.post(root + '/invites', { role: 'editor' })).data
  await peer.post('/api/invites/' + token + '/accept', {})
  const first = (await writer.get(root + '/progress')).data
  assert.equal(difference(null, first), null)
  const propose = (who, proposed, source) => app.proposals.create(id, who, { fileId, proposed, source })
  propose(user, 'Late note', 'user')
  propose(user, 'Early note', 'agent')
  const other = propose(reviewer, 'Field notes', 'user')
  const row = (await writer.get('/api/projects')).data[0]
  assert.equal(row.pendingEdits, 3)
  assert.equal(row.mySuggestions, 1)
  const comment = { fileId, start: 0, end: 5, quote: 'Field', content: 'Are we ready?' }
  await writer.post(root + '/comments', comment)
  await peer.post(root + '/comments', comment)
  await peer.post(root + '/proposals/' + other.id + '/reject', {})
  app.projects.editText(id, reviewer, fileId, 'Field data', 'file.edit', {})
  const next = (await writer.get(root + '/progress?after=' + first.head)).data
  assert.doesNotMatch(JSON.stringify(next), /sensor.tex|Field|ready/)
  assert.deepEqual(difference(first, next), { ids: [fileId], deleted: 0, proposals: 1, decisions: 1, comments: 1 })
  assert.equal(difference(next, (await writer.get(root + '/progress?after=' + next.head)).data), null)
  // 实时输入不会为每个按键新增历史事件。落盘日志中的修改也必须能被识别。
  app.docs.entry(fileId).doc.getText('content').insert(0, 'Live ')
  const edited = (await writer.get(root + '/progress?after=' + next.head)).data
  assert.deepEqual(difference(next, edited).ids, [fileId])
  app.projects.renameFile(id, reviewer, fileId, 'rainfall.tex')
  const renamed = (await writer.get(root + '/progress?after=' + edited.head)).data
  assert.deepEqual(difference(edited, renamed).ids, [fileId])
})

test('last position is local to the account and cannot point to a removed project', t => {
  const data = new Map()
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) } })
  t.after(() => old ? Object.defineProperty(globalThis, 'localStorage', old) : delete globalThis.localStorage)
  const projects = [{ id: 'a' }, { id: 'b', activityHead: 20, pendingEdits: 2, mySuggestions: 1 }]
  rememberPlace('u', 'b', { mode: 'source', line: 42, column: 2 })
  assert.equal(recentProject('u', projects).id, 'b')
  assert.equal(recentProject('v', projects).id, 'a')
  assert.equal(recentProject('u', projects.slice(0, 1)).id, 'a')
  rememberProgress('u', 'b', { head: 11, versions: { f: 'h' } })
  rememberProgress('u', 'b', { head: 10, versions: {} })
  assert.equal(lastProgress('u', 'b').head, 11)
  assert.match(reminder('u', projects[1], true), /有新动态.*2 条待审.*1 条/)
  assert.equal(difference(lastProgress('u', 'b'), { head: 20, versions: {} }).deleted, 1)
})

test('research drafts use only title and reference phrases, omit comments, acknowledgements and addresses', () => {
  const source = [
    '% \\title{Private note}', '\\title[Short]{\\textbf{Salt} marshes\\thanks{Secret grant}}',
    '\\author{Private name}', '\\begin{document}Confidential result \\title{Not a title}',
  ].join('\n')
  const choices = researchTopics(source, [
    { title: 'Tidal transitions in coastal marshes' }, { title: 'Field tests for tidal transitions' },
    { title: '海岸监测 abc@sample.test' },
  ])
  assert.equal(choices[0].text, 'Salt marshes')
  assert.ok(choices.some(t => t.origin === 'shared' && t.text === 'tidal transitions'))
  assert.ok(choices.some(t => t.text === '海岸监测'))
  assert.doesNotMatch(JSON.stringify(choices), /Private|Secret|Confidential|sample.test|Not a title/)
  assert.deepEqual(researchTopics('\\title{Broken'), [])
})
