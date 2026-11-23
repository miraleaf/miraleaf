import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { zipSync } from 'fflate'
import { boot, client } from './helpers.mjs'
import { DocManager, encodeText } from '../lib/collab.mjs'
import { id, now } from '../lib/model.mjs'

const sha256 = value => createHash('sha256').update(value).digest('hex')
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4096, 7)])

let app
let alice
let projectId
let main

test.before(async () => {
  app = await boot()
  alice = client(app.base)
  await alice.register('alice@example.com', 'Alice')
  projectId = (await alice.post('/api/projects', { name: 'Storage' })).data.id
  await alice.call('POST', `/api/projects/${projectId}/files?path=fig/plot.png`, png, { 'content-type': 'application/octet-stream' })
  const project = await alice.get(`/api/projects/${projectId}`)
  main = project.data.files.find(file => file.path === project.data.main)
})
test.after(async () => { await app.stop() })

const count = (query, ...args) => app.sql.get(query, ...args).n

test('manifest hashes follow live edits without rewriting the file state', async () => {
  const entry = app.docs.entry(main.id)
  const before = app.sql.get('SELECT state FROM files WHERE id=?', main.id).state
  entry.doc.getText('content').insert(0, '% typed by a collaborator\n')
  const manifest = (await alice.get(`/api/projects/${projectId}/manifest`)).data
  const text = app.docs.text(main.id)
  assert.ok(text.startsWith('% typed by a collaborator'))
  assert.equal(manifest.files.find(file => file.id === main.id).hash, sha256(text))
  assert.equal(manifest.files.find(file => file.path === 'fig/plot.png').hash, sha256(png))
  // The edit went to the update log; the compacted state was left alone.
  assert.equal(count('SELECT COUNT(*) AS n FROM file_updates WHERE file_id=?', main.id), 1)
  assert.deepEqual(Buffer.from(app.sql.get('SELECT state FROM files WHERE id=?', main.id).state), Buffer.from(before))
})

test('raw file reads revalidate with ETag', async () => {
  for (const file of (await alice.get(`/api/projects/${projectId}`)).data.files) {
    const first = await alice.get(`/api/projects/${projectId}/files/${file.id}/raw`)
    assert.equal(first.status, 200)
    const again = await alice.call('GET', `/api/projects/${projectId}/files/${file.id}/raw`, undefined, { 'if-none-match': first.headers.get('etag') })
    assert.equal(again.status, 304)
  }
  const image = (await alice.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'fig/plot.png')
  assert.deepEqual((await alice.get(`/api/projects/${projectId}/files/${image.id}/raw`)).data, png)
})

test('a crash between flush and compaction loses nothing', () => {
  const entry = app.docs.entry(main.id)
  entry.doc.getText('content').insert(0, '% survives a crash\n')
  app.docs.flush(entry)
  assert.ok(count('SELECT COUNT(*) AS n FROM file_updates WHERE file_id=?', main.id) > 0)
  const staleHash = app.sql.get('SELECT hash FROM files WHERE id=?', main.id).hash
  // A second manager on the same database is what a restarted process sees.
  const restarted = new DocManager(app.sql)
  try {
    assert.equal(count('SELECT COUNT(*) AS n FROM file_updates WHERE file_id=?', main.id), 0)
    const text = restarted.text(main.id)
    assert.ok(text.startsWith('% survives a crash'))
    const hash = app.sql.get('SELECT hash FROM files WHERE id=?', main.id).hash
    assert.equal(hash, sha256(text))
    assert.notEqual(hash, staleHash)
  } finally {
    clearInterval(restarted.sweeper)
  }
  // The running manager folded its own log away; its next compaction must not resurrect anything.
  entry.logCount = 0
  entry.logBytes = 0
  entry.metaStale = false
})

test('versions and clones share blobs; restore brings content back; unreferenced blobs are collected', async () => {
  const hash = sha256(png)
  const v1 = (await alice.post(`/api/projects/${projectId}/versions`, { label: 'one' })).data.id
  const original = app.docs.text(main.id)
  app.docs.replace(main.id, `${original}\n% later\n`)
  await alice.post(`/api/projects/${projectId}/versions`, { label: 'two' })
  const clone = (await alice.post(`/api/projects/${projectId}/clone`)).data.id
  assert.equal(count('SELECT COUNT(*) AS n FROM blobs WHERE hash=?', hash), 1)
  assert.equal(count('SELECT COUNT(*) AS n FROM files WHERE hash=?', hash), 2)
  // Two named versions plus the automatic snapshot taken on the first edit: three references, one copy.
  assert.ok(count('SELECT COUNT(*) AS n FROM version_files WHERE hash=?', hash) >= 2)

  const diff = (await alice.get(`/api/projects/${projectId}/versions/${v1}/diff`)).data
  assert.deepEqual(diff.map(change => [change.path, change.status]), [[main.path, 'modified']])
  assert.equal((await alice.post(`/api/projects/${projectId}/versions/${v1}/restore`)).status, 200)
  assert.equal(app.docs.text(main.id), original)

  const zip = await alice.get(`/api/projects/${clone}/zip`)
  assert.equal(zip.status, 200)
  assert.ok(zip.data.length > png.length)

  for (const target of [projectId, clone]) assert.equal((await alice.del(`/api/projects/${target}`)).status, 200)
  assert.ok(app.blobs.collect() > 0)
  assert.equal(count('SELECT COUNT(*) AS n FROM blobs'), 0)
})

test('databases from before content addressing are migrated in place', () => {
  const user = app.sql.get('SELECT id FROM users LIMIT 1').id
  const legacy = id()
  app.sql.run('INSERT INTO projects (id,name,owner,main,created,updated) VALUES (?,?,?,?,?,?)', legacy, 'Legacy', user, 'main.tex', now(), now())
  const textId = id()
  const imageId = id()
  app.sql.run('INSERT INTO files (id,project_id,path,type,state,size,updated) VALUES (?,?,?,?,?,?,?)', textId, legacy, 'main.tex', 'text', encodeText('old text'), 8, now())
  app.sql.run('INSERT INTO files (id,project_id,path,type,state,size,updated) VALUES (?,?,?,?,?,?,?)', imageId, legacy, 'a.png', 'image/png', png, png.length, now())
  const versionId = id()
  app.sql.run('INSERT INTO versions (id,project_id,label,archive,created) VALUES (?,?,?,?,?)', versionId, legacy, 'old', Buffer.from(zipSync({ 'main.tex': Buffer.from('older text'), 'a.png': png })), now())

  app.blobs.migrate()
  app.blobs.migrate()
  assert.equal(app.sql.get('SELECT hash FROM files WHERE id=?', textId).hash, sha256('old text'))
  const image = app.sql.get('SELECT hash, length(state) AS stateBytes FROM files WHERE id=?', imageId)
  assert.deepEqual({ ...image }, { hash: sha256(png), stateBytes: 0 })
  assert.deepEqual(app.blobs.get(image.hash), png)
  assert.deepEqual(app.projects.versionFiles(legacy, versionId).map(file => [file.path, file.hash]),
    [['a.png', sha256(png)], ['main.tex', sha256('older text')]])
  assert.equal(app.projects.versionText(sha256('older text')), 'older text')
  assert.equal(app.sql.get('SELECT length(archive) AS n FROM versions WHERE id=?', versionId).n, 0)
})
