import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { findZotero, readZoteroLibrary } from '../desktop/zotero-local.mjs'
import { createPdfStore } from '../desktop/library.mjs'

const pdf = text => Buffer.from(`%PDF-1.4\n% ${text}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`)

/** A Zotero data folder with the tables the importer reads (Zotero's own names and shapes). */
function zoteroFolder(root) {
  const dataDir = path.join(root, 'Zotero')
  const linked = path.join(root, 'Papers')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(path.join(linked, 'LLM reasoning'), { recursive: true })
  const db = new DatabaseSync(path.join(dataDir, 'zotero.sqlite'))
  db.exec(`
    CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
    CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INT, key TEXT, dateModified TEXT);
    CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY);
    CREATE TABLE fields (fieldID INTEGER PRIMARY KEY, fieldName TEXT);
    CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value);
    CREATE TABLE itemData (itemID INT, fieldID INT, valueID INT);
    CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT, fieldMode INT);
    CREATE TABLE creatorTypes (creatorTypeID INTEGER PRIMARY KEY, creatorType TEXT);
    CREATE TABLE itemCreators (itemID INT, creatorID INT, creatorTypeID INT, orderIndex INT);
    CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE itemTags (itemID INT, tagID INT, type INT);
    CREATE TABLE itemAttachments (itemID INTEGER PRIMARY KEY, parentItemID INT, linkMode INT, contentType TEXT, path TEXT);
  `)
  const types = ['preprint', 'journalArticle', 'webpage', 'attachment', 'note', 'annotation']
  types.forEach((name, index) => db.prepare('INSERT INTO itemTypes VALUES (?,?)').run(index + 1, name))
  const fieldIds = new Map()
  const field = name => { if (!fieldIds.has(name)) { fieldIds.set(name, fieldIds.size + 1); db.prepare('INSERT INTO fields VALUES (?,?)').run(fieldIds.size, name) } return fieldIds.get(name) }
  let valueId = 0
  const set = (itemID, name, value) => { valueId += 1; db.prepare('INSERT INTO itemDataValues VALUES (?,?)').run(valueId, value); db.prepare('INSERT INTO itemData VALUES (?,?,?)').run(itemID, field(name), valueId) }
  const item = (itemID, type, key) => db.prepare('INSERT INTO items VALUES (?,?,?,?)').run(itemID, types.indexOf(type) + 1, key, '2026-11-01 10:00:00')
  db.prepare('INSERT INTO creatorTypes VALUES (1, ?), (2, ?)').run('author', 'editor')
  let creatorId = 0
  const creator = (itemID, first, last, order, mode = 0, type = 1) => { creatorId += 1; db.prepare('INSERT INTO creators VALUES (?,?,?,?)').run(creatorId, first, last, mode); db.prepare('INSERT INTO itemCreators VALUES (?,?,?,?)').run(itemID, creatorId, type, order) }
  const attach = (itemID, parent, key, linkMode, file) => { item(itemID, 'attachment', key); db.prepare('INSERT INTO itemAttachments VALUES (?,?,?,?,?)').run(itemID, parent, linkMode, 'application/pdf', file) }

  // An arXiv preprint with its PDF in storage/.
  item(1, 'preprint', 'PREPRINT')
  set(1, 'title', 'PIN: Deep Pantry-Aware Network for Recipe Recommendation'); set(1, 'date', '2018-03-08 2018-03-08'); set(1, 'repository', 'arXiv')
  set(1, 'archiveID', 'arXiv:9901.08284'); set(1, 'url', 'http://arxiv.org/abs/9901.08284'); set(1, 'abstractNote', 'Recipe recommenders rank what a pantry already holds…')
  creator(1, 'Wenjie', 'Tao', 0); creator(1, 'Fangzhou', 'Zheng', 1)
  db.prepare('INSERT INTO tags VALUES (1, ?)').run('recsys'); db.prepare('INSERT INTO itemTags VALUES (1, 1, 0)').run()
  attach(11, 1, 'ATTPDF01', 0, 'storage:Tao et al. - 2018 - PIN.pdf')
  fs.mkdirSync(path.join(dataDir, 'storage', 'ATTPDF01'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'storage', 'ATTPDF01', 'Tao et al. - 2018 - PIN.pdf'), pdf('pin'))
  // A journal article whose PDF is a linked file under the base folder; an institution as author.
  item(2, 'journalArticle', 'ARTICLE1')
  set(2, 'title', 'Salt and Stone'); set(2, 'date', '2023-00-00 2023'); set(2, 'publicationTitle', 'NeurIPS'); set(2, 'DOI', 'https://doi.org/10.5555/ABC.123')
  creator(2, '', 'Example Lab', 0, 1)
  attach(12, 2, 'ATTPDF02', 2, 'attachments:LLM reasoning/Novak et al_2023_Salt and Stone.pdf')
  fs.writeFileSync(path.join(linked, 'LLM reasoning', 'Novak et al_2023_Salt and Stone.pdf'), pdf('salt'))
  // A web page without a PDF; an item whose PDF is not on this computer; a deleted item; a standalone PDF.
  item(3, 'webpage', 'WEBPAGE1'); set(3, 'title', 'What are Tide Models?'); set(3, 'url', 'https://blog.example.org/posts/2021-08-02-tide-models/'); creator(3, 'Petra', 'Vance', 0)
  item(4, 'preprint', 'MISSING1'); set(4, 'title', "Let's Check Line by Line"); attach(14, 4, 'ATTPDF04', 1, 'storage:gone.pdf')
  item(5, 'preprint', 'DELETED1'); set(5, 'title', 'Deleted'); db.prepare('INSERT INTO deletedItems VALUES (5)').run()
  attach(16, null, 'LOOSEPDF', 0, 'storage:2404.pdf')
  fs.mkdirSync(path.join(dataDir, 'storage', 'LOOSEPDF'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'storage', 'LOOSEPDF', '2404.pdf'), pdf('loose'))
  item(6, 'note', 'NOTE0001')
  db.close()
  return { dataDir, basePath: linked }
}

test('zotero local: data folder found from Zotero prefs', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-zhome-'))
  try {
    assert.equal(await findZotero({ home, platform: 'darwin' }), null, 'no Zotero here')
    const { dataDir, basePath } = zoteroFolder(path.join(home, 'Elsewhere'))
    const profile = path.join(home, 'Library/Application Support/Zotero/Profiles/abc.default')
    fs.mkdirSync(profile, { recursive: true })
    fs.writeFileSync(path.join(profile, 'prefs.js'), `user_pref("extensions.zotero.dataDir", ${JSON.stringify(dataDir)});\nuser_pref("extensions.zotero.useDataDir", true);\nuser_pref("extensions.zotero.baseAttachmentPath", ${JSON.stringify(basePath)});\n`)
    assert.deepEqual(await findZotero({ home, platform: 'darwin' }), { dataDir, basePath })
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test('zotero local: items with metadata and PDF paths, the folder left untouched; PDFs cloned into the store', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-zlocal-'))
  try {
    const { dataDir, basePath } = zoteroFolder(root)
    const before = fs.statSync(path.join(dataDir, 'zotero.sqlite')).mtimeMs
    const entries = await readZoteroLibrary({ dataDir, basePath, tmpDir: root })
    assert.equal(fs.statSync(path.join(dataDir, 'zotero.sqlite')).mtimeMs, before, 'the database is read from a copy')
    assert.ok(!fs.readdirSync(root).some(name => name.startsWith('sl-zotero-db-')), 'the copy is removed')
    const byKey = Object.fromEntries(entries.map(entry => [entry.key, entry]))
    assert.deepEqual(Object.keys(byKey).sort(), ['ARTICLE1', 'LOOSEPDF', 'MISSING1', 'PREPRINT', 'WEBPAGE1'])

    assert.deepEqual(byKey.PREPRINT.item, {
      kind: 'paper', title: 'PIN: Deep Pantry-Aware Network for Recipe Recommendation', authors: ['Wenjie Tao', 'Fangzhou Zheng'], date: '2018-03-08', venue: 'arXiv',
      url: 'https://arxiv.org/abs/9901.08284', ids: { arxiv: '9901.08284' }, pdfUrl: 'https://arxiv.org/pdf/9901.08284', abstract: 'Recipe recommenders rank what a pantry already holds…', tags: ['recsys'],
    })
    assert.equal(byKey.PREPRINT.pdf, path.join(dataDir, 'storage', 'ATTPDF01', 'Tao et al. - 2018 - PIN.pdf'))
    assert.deepEqual([byKey.ARTICLE1.item.authors, byKey.ARTICLE1.item.date, byKey.ARTICLE1.item.venue, byKey.ARTICLE1.item.ids], [['Example Lab'], '2023', 'NeurIPS', { doi: '10.5555/abc.123' }])
    assert.equal(byKey.ARTICLE1.pdf, path.join(basePath, 'LLM reasoning', 'Novak et al_2023_Salt and Stone.pdf'), 'a linked file under the base folder')
    assert.deepEqual([byKey.WEBPAGE1.item.kind, byKey.WEBPAGE1.pdf, byKey.WEBPAGE1.missing], ['web', null, false])
    assert.deepEqual([byKey.MISSING1.pdf, byKey.MISSING1.missing], [null, true])
    assert.equal(byKey.LOOSEPDF.item.title, '2404')

    // Without the base folder, linked files are reported missing rather than guessed.
    assert.equal((await readZoteroLibrary({ dataDir, tmpDir: root })).find(entry => entry.key === 'ARTICLE1').missing, true)

    const store = createPdfStore({ root: () => path.join(root, 'store'), webdav: () => null })
    const { hash, size } = await store.putFile(byKey.PREPRINT.pdf)
    assert.equal(size, pdf('pin').length)
    assert.equal(fs.readFileSync(store.pdfPath(hash)).toString(), pdf('pin').toString())
    await store.attach('https://s.example', 'arxiv:9901.08284', hash, 'zotero:PREPRINT', { push: false })
    assert.equal((await store.locate('https://s.example', 'arxiv:9901.08284')).hash, hash)
    // The same PDF for several items at once (Zotero duplicates): every write lands, no half-written file left.
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, index) => store.putFile(byKey.PREPRINT.pdf).then(({ hash: same }) => store.attach('https://s.example', index % 2 ? 'arxiv:9901.08284' : `title:copy ${index}`, same, 'zotero:PREPRINT', { push: false }))))
    assert.deepEqual(results.filter(result => result.status === 'rejected').map(result => result.reason.message), [])
    assert.ok(!fs.readdirSync(path.join(root, 'store', 'pdfs')).some(name => name.endsWith('.tmp')))
    assert.ok(!fs.readdirSync(path.join(root, 'store', 'index')).some(name => name.endsWith('.tmp')))
    fs.writeFileSync(path.join(root, 'fake.pdf'), '<html>')
    await assert.rejects(store.putFile(path.join(root, 'fake.pdf')), /not a PDF/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
