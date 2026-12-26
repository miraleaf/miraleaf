import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { boot, client, textPdf } from './helpers.mjs'

const primaryPdf = textPdf([['Fictional tidal gauges and the winter baseline']])
const secondPdf = textPdf([['Fictional tidal gauge calibration supplement']])
const recoveredPdf = textPdf([['Fictional group plate photographs']])
const annotationPosition = '{"pageIndex":0,"rects":[[12,30,70,40]]}'
const note = '<p>A fictional sampling log with <strong>three</strong> intervals.</p>'

function makeSource(root) {
  const source = path.join(root, 'Zotero')
  const linked = path.join(root, 'linked')
  const recovery = path.join(root, 'originals')
  const file = (base, name, bytes) => {
    const target = path.join(base, name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, bytes)
  }
  file(source, 'storage/PRIMARYA/paper.pdf', primaryPdf)
  file(linked, 'tidal/supplement.pdf', secondPdf)
  file(source, 'storage/WEBFILEA/snapshot.html', '<img alt="chart" src="media/plot.txt">')
  file(source, 'storage/WEBFILEA/media/plot.txt', 'sample snapshot asset')
  file(recovery, 'l4-MISSINGA/plates.pdf', recoveredPdf)
  const database = path.join(source, 'zotero.sqlite')
  const db = new DatabaseSync(database)
  db.exec(`
    CREATE TABLE libraries(libraryID INTEGER, type TEXT);
    INSERT INTO libraries VALUES (1,'user'),(4,'group');
    CREATE TABLE groups(groupID INTEGER, libraryID INTEGER,name TEXT);
    INSERT INTO groups VALUES (50,4,'Field station');
    CREATE TABLE itemTypes(itemTypeID INTEGER, typeName TEXT);
    INSERT INTO itemTypes VALUES (1,'journalArticle'),(2,'attachment'),(3,'note'),(4,'annotation');
    CREATE TABLE items(itemID INTEGER, itemTypeID INTEGER, libraryID INTEGER, key TEXT, dateModified TEXT);
    INSERT INTO items VALUES
      (1,1,1,'PAPERA01','2026-01-01'),(2,1,4,'PAPERB01','2026-01-01'),
      (3,2,1,'PRIMARYA','2026-01-01'),(4,2,1,'SECONDAA','2026-01-01'),
      (5,2,1,'WEBFILEA','2026-01-01'),(6,3,1,'NOTEAAAA','2026-01-01'),
      (7,4,1,'ANNOTAAA','2026-01-01'),(8,2,4,'MISSINGA','2026-01-01'),
      (9,1,1,'TRASHAAA','2026-01-01'),(10,2,4,'MISSINGB','2026-01-01');
    ALTER TABLE items ADD COLUMN dateAdded TEXT;
    UPDATE items SET dateAdded='2023-04-19 11:02:03' WHERE itemID=1;
    CREATE TABLE deletedItems(itemID INTEGER);
    INSERT INTO deletedItems VALUES (9);
    CREATE TABLE collections(collectionID INTEGER, collectionName TEXT, parentCollectionID INTEGER, libraryID INTEGER, key TEXT);
    INSERT INTO collections VALUES
      (1,'Tides',NULL,1,'FOLDERA1'),(2,'Winter',1,1,'FOLDERB1'),(3,'Empty',2,1,'FOLDERC1'),(4,'Plates',NULL,4,'FOLDERA1');
    CREATE TABLE collectionItems(collectionID INTEGER,itemID INTEGER,orderIndex INTEGER);
    INSERT INTO collectionItems VALUES (1,1,2),(2,1,4),(4,2,0);
    CREATE TABLE itemAttachments(itemID INTEGER,parentItemID INTEGER,linkMode INTEGER,contentType TEXT,path TEXT);
    INSERT INTO itemAttachments VALUES
      (3,1,0,'application/pdf','storage:paper.pdf'),(4,1,2,'application/pdf','attachments:tidal/supplement.pdf'),
      (5,1,1,'text/html','storage:snapshot.html'),(8,2,0,'application/pdf','storage:plates.pdf'),
      (10,2,0,'application/pdf','storage:unavailable.pdf');
    CREATE TABLE itemNotes(itemID INTEGER,parentItemID INTEGER,title TEXT,note TEXT);
    CREATE TABLE itemAnnotations(itemID INTEGER,parentItemID INTEGER,type INTEGER,text TEXT,comment TEXT,color TEXT,pageLabel TEXT,position TEXT);
    CREATE TABLE fields(fieldID INTEGER,fieldName TEXT);
    INSERT INTO fields VALUES (1,'title'),(2,'DOI');
    CREATE TABLE itemDataValues(valueID INTEGER,value TEXT);
    INSERT INTO itemDataValues VALUES (1,'Tidal gauge winter study'),(2,'Field station duplicate record'),(3,'10.12345/fictional-tidal');
    CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);
    INSERT INTO itemData VALUES (1,1,1),(2,1,2),(1,2,3),(2,2,3);
  `)
  db.prepare('INSERT INTO itemNotes VALUES (6,1,?,?)').run('Sampling log', note)
  db.prepare('INSERT INTO itemAnnotations VALUES (7,4,1,?,?,?,?,?)').run('Calibration', 'Retain this passage', '#ffd400', '1', annotationPosition)
  db.close()
  return { source, linked, recovery, database }
}

test('Zotero full migration backs up, recovers, preserves source structure and reads files through MCP', { timeout: 120_000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-zotero-migration-'))
  const app = await boot()
  const mcp = new Client({ name: 'zotero-full-test', version: '0' })
  t.after(async () => {
    await mcp.close()
    await app.stop()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const { source, linked, recovery, database } = makeSource(root)
  const originalDatabase = fs.readFileSync(database)
  const user = client(app.base)
  await user.register('zotero-full@example.test')
  const { data: { token } } = await user.post('/api/tokens', { name: 'Full library MCP', scope: 'agent' })
  const backup = path.join(root, 'backup')
  const libraryDir = path.join(root, 'library')
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL('../bin/miraleaf-library-mcp.mjs', import.meta.url))],
    env: { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: token, MIRALEAF_LIBRARY_DIR: libraryDir,
      MIRALEAF_ZOTERO_DIR: source, MIRALEAF_ZOTERO_BASE_PATH: linked, MIRALEAF_ZOTERO_BACKUP_DIR: backup, MIRALEAF_ZOTERO_RECOVERY_DIR: recovery },
  }))
  async function call(name, args, expectError) {
    const result = await mcp.callTool({ name, arguments: args })
    const output = result.content[0].text
    if (expectError) {
      assert.equal(result.isError, true, output)
      assert.match(output, expectError)
      return
    }
    assert.equal(result.isError, false, output)
    return JSON.parse(output)
  }
  const run = (action, args, error) => call('library_migrate_zotero', { action, ...args }, error)
  const inspect = await run('inspect')
  assert.deepEqual([inspect.roots, inspect.folders, inspect.notes, inspect.annotations, inspect.attachments, inspect.missing, inspect.trashed], [2, 6, 1, 1, 5, 2, 1])
  assert.deepEqual([inspect.plan.needed, inspect.plan.canImport, inspect.plan.collectionId], [2, true, null])
  assert.equal((await run('backup', { limit: 1 })).remaining, 3)
  assert.equal((await run('backup')).complete, true)
  assert.deepEqual(await run('verify_backup'), { checked: 4, remaining: 0, next: 4, failed: [] })
  await run('import', {}, /2 Zotero attachments are still missing/)
  const recovered = await run('recover')
  assert.deepEqual(recovered.recovered, [{ key: 'l4-MISSINGA', provider: 'directory', files: 1 }])
  assert.equal(recovered.failed.length, 1)
  assert.equal((await run('inspect')).missing, 1)
  await run('import', { omit_missing: ['l4-MISSINGA'] }, /Only missing Zotero files/)
  const opts = { omit_missing: ['l4-MISSINGB'] }
  const first = await run('import', { ...opts, limit: 1 })
  const second = await run('import', opts)
  assert.deepEqual([first.imported.length, first.remaining, second.imported.length, second.remaining], [1, 1, 1, 0])
  assert.equal(first.collectionId, second.collectionId)

  const target = first.collectionId
  const id = first.imported[0].id
  const otherId = second.imported[0].id
  const items = (await user.get(`/api/library/collections/${target}/items`)).data
  assert.equal(items.length, 2)
  assert.equal(items.find(item => item.id === id).originalAdded, '2023-04-19 11:02:03')
  assert.equal(items[0].ids.doi, items[1].ids.doi)
  const inventory = await call('library_zotero_inventory', { collection_id: target, limit: 1 })
  assert.ok(inventory.next)
  assert.ok(inventory.folders.some(folder => folder.key === 'l1-FOLDERC1' && folder.parent === 'l1-FOLDERB1' && folder.name === 'Empty'))
  assert.ok(inventory.folders.some(folder => folder.key === 'l4-FOLDERA1' && folder.parent === 'l4'))
  const record = await call('library_zotero_record', { item_id: id })
  assert.deepEqual(record.folders, ['l1', 'l1-FOLDERA1', 'l1-FOLDERB1'])
  assert.equal(record.notes[0].html, note)
  assert.deepEqual(record.annotations.map(x => [x.attachment, x.position]), [['l1-SECONDAA', annotationPosition]])
  const webDetail = await user.get(`/api/library/items/${id}/zotero`)
  assert.equal(webDetail.status, 200)
  assert.deepEqual(webDetail.data, record)
  const guest = client(app.base)
  await guest.register('zotero-other@example.test')
  assert.equal((await guest.get(`/api/library/items/${id}/zotero`)).status, 404)
  assert.match((await call('library_pdf_text', { item_id: id, pages: '1' })).text, /Fictional tidal gauges/)
  const fileRead = (item_id, attachment_key) => call('library_migrated_zotero_attachment', { collection_id: target, item_id, attachment_key })
  const pdf = (await fileRead(id, 'l1-SECONDAA')).files[0]
  assert.equal(pdf.verified, true)
  assert.deepEqual(fs.readFileSync(pdf.path), secondPdf)
  const snapshot = await fileRead(id, 'l1-WEBFILEA')
  assert.deepEqual(snapshot.files.map(f => [f.name, f.verified]), [['media/plot.txt', true], ['snapshot.html', true]])
  const restored = (await fileRead(otherId, 'l4-MISSINGA')).files[0]
  assert.deepEqual(fs.readFileSync(restored.path), recoveredPdf)
  assert.deepEqual(await fileRead(otherId, 'l4-MISSINGB'), { key: 'l4-MISSINGB', omitted: true, expectedName: 'unavailable.pdf', files: [] })

  assert.equal((await run('verify', { ...opts, limit: 1 })).remaining, 1)
  const verified = await run('verify', opts)
  assert.deepEqual([verified.verified, verified.remoteCount, verified.snapshotVerified, verified.omittedKeys], [2, 2, true, opts.omit_missing])
  assert.deepEqual((await run('import', opts)).imported, [])
  fs.writeFileSync(pdf.path, 'damaged')
  const damaged = await run('verify', opts)
  assert.equal(damaged.snapshotVerified, false)
  assert.equal(damaged.failed.length, 1)
  const repair = await run('import', opts)
  assert.deepEqual(repair.imported.map(item => [item.id, item.created]), [[id, false]])
  assert.equal((await run('verify', opts)).snapshotVerified, true)
  assert.deepEqual(fs.readFileSync(database), originalDatabase)
  assert.equal(fs.existsSync(path.join(source, 'storage/MISSINGA')), false)
})
