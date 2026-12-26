import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

test('an external library preserves folder hierarchy, sibling order and multiple memberships', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('folder-tree@example.test')
  const { data: { token } } = await user.post('/api/tokens', { name: 'External folders', scope: 'agent' })
  const library = new Miraleaf({ url: app.base, token }).library
  const call = (tool, args) => library.call(tool, args)
  const folders = [
    { key: 'root', parent: null, name: 'Field library' },
    { key: 'z-sampling', parent: 'root', name: 'Winter studies' },
    { key: 'empty', parent: 'z-sampling', name: 'Next season' },
    { key: 'a-calibration', parent: 'root', name: 'Calibration' },
    { key: 'other', parent: 'a-calibration', name: 'Next season' },
  ]
  const open = { source: 'field-references-v1', name: 'Field references', expected: 3, folders }
  await assert.rejects(call('library_import_folder_tree', { ...open, folders: [{ key: 'loop', parent: 'loop', name: 'Loop' }] }), error => error.status === 400)
  await assert.rejects(call('library_import_folder_tree', { ...open, folders: [{ key: 'lost', parent: 'root', name: 'Missing parent' }] }), error => error.status === 400)
  const destination = await call('library_import_folder_tree', open)
  const collection_id = destination.collectionId
  assert.equal(destination.created, true)
  assert.deepEqual(await call('library_import_folder_tree', open), { ...destination, created: false })
  await assert.rejects(call('library_import_folder_tree', { ...open, folders: folders.slice(0, -1) }), error => error.status === 409)
  const tree = await call('library_collection_folders', { collection_id })
  assert.deepEqual(tree.folders, folders)
  const items = [
    { source_key: 'reference A', source_added: '2023-04-19', title: 'Tide station observations', folders: ['z-sampling', 'a-calibration'], ids: { doi:'10.12345/fictional-stations' } },
    { source_key: 'reference B', title: 'Archived tide station observations', folders: ['a-calibration'], ids: { doi:'10.12345/fictional-stations' } },
    { source_key: 'unfiled', title: 'Unfiled field report', folders: [] },
  ]
  const send = records => call('library_import_records', { collection_id, records })
  await assert.rejects(send([items[0], { ...items[1], folders: ['unknown'] }]), error => error.status === 400)
  assert.equal((await user.get(`/api/library/collections/${collection_id}/items`)).data.length, 0)
  const imported = await send(items)
  assert.equal(imported.added, 3)
  const { id, key } = imported.items[0].item
  const read = await call('library_item', { item_id: id })
  assert.deepEqual(read.folderKeys, ['z-sampling', 'a-calibration'])
  assert.equal(read.sourceKey, items[0].source_key)
  assert.equal((await user.patch(`/api/library/items/${id}`, { title: 'Local edit to the field notes' })).status, 200)
  const repeated = await send(items)
  assert.equal(repeated.added, 0)
  assert.deepEqual(repeated.items[0].item.id, id)
  assert.deepEqual(repeated.items[0].item.key, key)
  const after = await call('library_item', { item_id: id })
  assert.equal(after.title, 'Local edit to the field notes')
  assert.deepEqual((await user.get('/api/library')).data.collections.find(c => c.id === collection_id).importedFolders, folders)
  assert.equal((await user.get(`/api/library/collections/${collection_id}/items`)).data.find(item => item.id === id).folderImport.sourceAdded, '2023-04-19')

  const stranger = client(app.base)
  await stranger.register('unrelated@example.test')
  const response = await stranger.post('/api/tokens', { name: 'Another account', scope: 'agent' })
  const other = new Miraleaf({ url: app.base, token: response.data.token }).library
  await assert.rejects(other.call('library_collection_folders', { collection_id }), error => error.status === 404)
})
