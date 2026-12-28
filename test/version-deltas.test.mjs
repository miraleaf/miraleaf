import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { boot, client } from './helpers.mjs'
import { DocManager } from '../lib/collab.mjs'
import { contentHash, id, now } from '../lib/model.mjs'
import { applyReverse, reverseDelta } from '../lib/reverse-delta.mjs'

async function setup(t, text = 'Canyon 1') {
  const app = await boot()
  t.after(async () => { await new Promise(setImmediate); await app.stop() })
  const api = client(app.base)
  const user = await api.register('ridge-team@example.test')
  const { projects, docs } = app
  const p = projects.create(user, { name: 'Valley', files: [{ type: 'text', path: 'ridge.tex', text }] })
  const file = projects.listFiles(p)[0].id
  const save = (label, auto = false) => projects.saveVersion(p, user, label, auto)
  const read = (v, path = 'ridge.tex') => projects.versionBytes(projects.versionFiles(p, v).find(f => f.path === path))
  const edit = text => docs.replace(file, text, user.id)
  const preview = (v, path) => api.get('/api/projects/' + p + '/versions/' + v + '/file?path=' + path)
  return { ...app, api, user, p, file, save, read, edit, preview }
}

test('reverse byte patches preserve separated edits, empty content, binary data and UTF-8 boundaries', () => {
  const middle = randomBytes(80_000)
  const left = Buffer.concat([Buffer.from('月'), middle, Buffer.from('☔')])
  const right = Buffer.concat([Buffer.from('明天'), middle, Buffer.from('☕')])
  const empty = Buffer.alloc(0)
  assert.ok(reverseDelta(right, left).length < 180)
  for (const [base, old] of [[left, right], [right, left], [empty, right], [left, empty], [right, right],
    [empty, Buffer.alloc(10000, 4)], [Buffer.from('树叶'), Buffer.from('树枝')]]) {
    const delta = reverseDelta(base, old)
    assert.deepEqual(applyReverse(base, { delta, hash: contentHash(old), size: old.length }), old)
  }
})

test('old text is a reverse delta, the live Yjs file is the only full copy, unchanged saves share nodes', async t => {
  const text = randomBytes(74000).toString('base64')
  const { sql, save, read, edit, file, docs, preview } = await setup(t, text + '1')
  const one = save('stage 1', true)
  edit(text + '2')
  const two = save('stage 2')
  const twin = save('same')
  assert.equal(sql.get('SELECT count(*) AS n FROM blobs').n, 0)
  const rows = sql.all('SELECT * FROM version_nodes ORDER BY id')
  assert.equal(rows.length, 2)
  assert.equal(rows[0].newer, rows[1].id)
  assert.ok(rows[0].delta.length < 32)
  assert.equal(rows[1].file_id, file)
  assert.equal(rows[1].delta, null)
  edit(text + '3')
  assert.equal(read(two).toString(), text + '2')
  docs.flushAll()
  assert.equal(read(one).toString(), text + '1')
  assert.equal(read(twin).toString(), text + '2')
  assert.ok(sql.get('SELECT length(delta) AS n FROM version_nodes WHERE file_id=?', file).n < 32)
  edit(text + '1')
  save('return to first')
  edit(text + '4')
  const result = await preview(two, 'ridge.tex')
  assert.equal(result.status, 200)
  assert.equal(result.data.toString(), text + '2')
})

test('restart between log append and compaction preserves the saved boundary and later typing', async t => {
  const { sql, save, file, docs, read, edit } = await setup(t)
  const first = save('initial', true)
  edit('Mountain')
  const second = save('published')
  edit('Mountain and sky')
  docs.evict(file)
  const restart = new DocManager(sql)
  try {
    assert.equal(restart.text(file), 'Mountain and sky')
    assert.equal(read(second).toString(), 'Mountain')
    assert.equal(read(first).toString(), 'Canyon 1')
    assert.equal(sql.get('SELECT COUNT(*) AS n FROM file_updates').n, 0)
    assert.equal(sql.get('SELECT log_seq FROM version_nodes WHERE file_id=?', file).log_seq, null)
  } finally { restart.destroy() }
})

test('rename, removal and replacement of text and binary files survive GC, restore and restoration of the backup', async t => {
  const { sql, projects, docs, user, p, file, save, read, blobs, preview, edit } = await setup(t)
  const original = randomBytes(12000)
  const revised = Buffer.from(original)
  revised[2] ^= 1
  const imageId = projects.addFile(p, user, 'map.png', original)
  const one = save('first', true)
  projects.renameFile(p, user, file, 'draft.tex')
  projects.addFile(p, user, 'map.png', revised)
  edit('')
  const two = save('revised')
  projects.deleteFile(p, user, imageId)
  projects.deleteFile(p, user, file)
  projects.addFile(p, user, 'ridge.tex', Buffer.from('New plot'))
  save('different project tree')
  blobs.collect()
  assert.ok(!blobs.has(contentHash(original)) && !blobs.has(contentHash(revised)))
  assert.deepEqual((await preview(one, 'map.png')).data, original)
  assert.deepEqual(read(two, 'map.png'), revised)
  assert.equal(read(two, 'draft.tex').length, 0)
  projects.restoreVersion(p, user, two)
  const backup = sql.get('SELECT id FROM versions ORDER BY rowid DESC').id
  assert.equal(projects.readText(p, 'draft.tex').text, '')
  assert.deepEqual(blobs.get(contentHash(revised)), revised)
  projects.restoreVersion(p, user, one)
  docs.flushAll()
  blobs.collect()
  assert.deepEqual(blobs.get(contentHash(original)), original)
  assert.equal(projects.readText(p, 'ridge.tex').text, 'Canyon 1')
  projects.restoreVersion(p, user, backup)
  assert.equal(projects.readText(p, 'ridge.tex').text, 'New plot')
  assert.equal(projects.listFiles(p).length, 1)
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('expiring the oldest autosave during restore and removing intermediate checkpoints keep named versions usable', async t => {
  const { projects, user, p, read, save, edit, sql } = await setup(t)
  const pin = save('retained')
  const autos = []
  for (let i = 0; i < 54; i++) {
    edit('Stream ' + i)
    autos.push(save('auto ' + i, true))
  }
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM version_nodes').n, 51)
  assert.equal(read(pin).toString(), 'Canyon 1')
  projects.restoreVersion(p, user, autos[4])
  assert.equal(projects.readText(p, 'ridge.tex').text, 'Stream 4')
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM versions WHERE auto=1').n, 50)
  assert.equal(sql.get('SELECT id FROM versions WHERE id=?', autos[4]), undefined)
  projects.dropVersion(p, autos[20])
  for (const i of [5, 19, 21, 53]) assert.equal(read(autos[i]).toString(), 'Stream ' + i)
  assert.equal(read(pin).toString(), 'Canyon 1')
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('pre-delta manifests migrate once, in order, with a different live file and a shared asset', async t => {
  const { sql, blobs, p, user, projects, read, save } = await setup(t)
  const stamp = now()
  const png = randomBytes(240)
  const other = projects.create(user, { name: 'Other', files: [{ path: 'header.png', type: 'image/png', data: png }] })
  const versions = ['One', 'Two', 'Two', 'Three'].map(text => {
    const v = id()
    sql.run('INSERT INTO versions (id,project_id,label,archive,created) VALUES (?,?,?,?,?)', v, p, text, blobs.EMPTY, stamp)
    sql.run('INSERT INTO version_files (version_id,path,type,hash,size) VALUES (?,?,?,?,?)', v, 'ridge.tex', 'text', blobs.put(Buffer.from(text)), text.length)
    sql.run('INSERT INTO version_files (version_id,path,type,hash,size) VALUES (?,?,?,?,?)', v, 'header.png', 'image/png', contentHash(png), png.length)
    return v
  })
  blobs.migrate()
  blobs.collect()
  blobs.migrate()
  assert.equal(sql.get('SELECT count(*) AS n FROM version_nodes').n, 4)
  assert.equal(sql.get('SELECT count(*) AS n FROM blobs').n, 1)
  assert.deepEqual(blobs.get(projects.listFiles(other)[0].hash), png)
  save('after migration')
  assert.deepEqual(versions.map(v => read(v).toString()), ['One', 'Two', 'Two', 'Three'])
  assert.deepEqual(read(versions[2], 'header.png'), png)
})

test('a broken patch blocks restore before backup, file writes or history changes', async t => {
  const { sql, user, p, projects, save, edit } = await setup(t)
  const version = save('older', true)
  edit('Current')
  save('current')
  sql.run('UPDATE version_nodes SET delta=? WHERE newer IS NOT NULL', Buffer.from([1, 2, 0]))
  assert.throws(() => projects.restoreVersion(p, user, version), /invalid version data/)
  assert.equal(projects.readText(p, 'ridge.tex').text, 'Current')
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM versions').n, 2)
  assert.equal(sql.get("SELECT COUNT(*) AS n FROM history WHERE action='version.restore'").n, 0)
})

test('file activities and saves share reverse nodes, including after the save expires and the file is deleted', async t => {
  const { sql, projects, p, user, api, save, file } = await setup(t)
  const first = save('one', true)
  projects.addFile(p, user, 'ridge.tex', Buffer.from('Canyon 2'))
  const second = save('two')
  const event = sql.get("SELECT seq,diff FROM history WHERE project_id=? AND action='file.update'", p)
  assert.deepEqual(JSON.parse(event.diff), {
    fromNode: projects.versionFiles(p, first)[0].nodeId, toNode: projects.versionFiles(p, second)[0].nodeId,
  })
  projects.addFile(p, user, 'ridge.tex', Buffer.from('Canyon 3'))
  projects.dropVersion(p, first)
  projects.dropVersion(p, second)
  projects.deleteFile(p, user, file)
  const path = '/api/projects/' + p + '/history/'
  const diff = await api.get(path + event.seq + '/diff')
  assert.deepEqual(diff.data.changes, [{ line: 1, removed: 'Canyon 1', added: 'Canyon 2' }])
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM version_nodes').n, 3)
  const deletion = sql.get("SELECT seq FROM history WHERE action='file.delete'")
  assert.deepEqual((await api.get(path + deletion.seq + '/diff')).data.changes,
    [{ line: 1, removed: 'Canyon 3', added: null }])
  assert.equal((await api.del('/api/projects/' + p)).status, 200)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM version_nodes').n, 0)
})

test('missing legacy content rolls back the whole project migration and allows repair and retry', async t => {
  const { sql, blobs, p, read } = await setup(t)
  const lost = Buffer.from('Before')
  const versions = [lost, Buffer.from('After')].map((bytes, index) => {
    const v = id()
    const hash = index === 0 ? contentHash(bytes) : blobs.put(bytes)
    sql.run('INSERT INTO versions (id,project_id,label,archive,created) VALUES (?,?,?,?,?)', v, p, 'legacy', blobs.EMPTY, now())
    sql.run('INSERT INTO version_files (version_id,path,type,hash,size) VALUES (?,?,?,?,?)', v, 'ridge.tex', 'text', hash, bytes.length)
    return v
  })
  assert.throws(() => blobs.migrate(), /invalid version data/)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM version_nodes').n, 0)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM version_files WHERE node_id IS NULL').n, 2)
  blobs.collect()
  blobs.put(lost)
  blobs.migrate()
  blobs.collect()
  assert.deepEqual(versions.map(v => read(v).toString()), ['Before', 'After'])
})

test('binary updates immediately free only unshared originals, and a preview still reconstructs them', async t => {
  const { projects, user, p, blobs, save, read } = await setup(t)
  const bytes = randomBytes(800)
  const changed = Buffer.concat([bytes, Buffer.from([7])])
  projects.addFile(p, user, 'first.png', bytes)
  const shared = projects.addFile(p, user, 'second.png', bytes)
  const original = save('all assets', true)
  projects.addFile(p, user, 'first.png', changed)
  assert.ok(blobs.has(contentHash(bytes)))
  projects.deleteFile(p, user, shared)
  assert.ok(!blobs.has(contentHash(bytes)))
  assert.ok(blobs.has(contentHash(changed)))
  assert.deepEqual(read(original, 'first.png'), bytes)
  assert.deepEqual(read(original, 'second.png'), bytes)
})
