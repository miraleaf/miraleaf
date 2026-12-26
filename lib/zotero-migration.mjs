import { createHash } from 'node:crypto'
import { z } from 'zod'
import { HttpError, parse, requireValue } from './model.mjs'
import { validateLibraryFolders } from './library-folders.mjs'
import { canonicalZoteroJson } from '../shared/zotero-migration.js'

export const zoteroSource = z.string().regex(/^[a-f0-9]{64}$/)
export const zoteroKey = z.string().regex(/^l\d+-[A-Z0-9]{8}$/)
const folderKey = z.string().regex(/^l\d+(?:-[A-Z0-9]{8})?$/)
const text = z.string()
const filePath = z.string().min(1).max(4096).refine(value => !/[\\\x00-\x1f]/.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..' && !part.includes(':')), 'invalid relative file path')
const folderTree = z.array(z.strictObject({ key: folderKey, parent: folderKey.nullable(), name: text.min(1).max(1000) })).max(10000)
const attachment = z.strictObject({
  key: zoteroKey, parent: zoteroKey.nullable(), title: text, contentType: text, url: text.optional(),
  linkMode: z.number().int(), main: filePath.optional(), recoveredFrom: z.enum(['webdav', 'zotero', 'directory']).optional(),
  omitted: z.literal(true).optional(), expectedName: filePath.optional(),
  files: z.array(z.strictObject({ path: filePath, size: z.number().int().nonnegative(), sha256: zoteroSource })).max(10000),
  original: z.json(),
})
const note = z.strictObject({ key: zoteroKey, parent: zoteroKey.nullable(), title: text, html: text, text, original: z.json() })
const annotation = z.strictObject({
  key: zoteroKey, attachment: zoteroKey.nullable(), type: z.number().int(), pageLabel: text,
  text, comment: text, color: text, author: text, position: text, original: z.json(),
})
const recordInput = z.strictObject({
  key: zoteroKey,
  folders: z.array(folderKey).max(10000),
  item: z.record(z.string(), z.unknown()),
  attachments: z.array(attachment).max(10000),
  notes: z.array(note).max(10000),
  annotations: z.array(annotation).max(10000),
  original: z.json(),
})

function decode(raw, schema) {
  let data
  try { data = JSON.parse(raw) } catch { throw new HttpError(400, '无效的迁移 JSON / invalid migration JSON') }
  return parse(schema, data)
}

const digest = encoded => createHash('sha256').update(encoded).digest('hex')

export function createZoteroMigration({ sql, quota, access, createCollection, save, takenKeys, touch }) {
  const getMigration = collectionId => sql.get('SELECT * FROM library_zotero_migrations WHERE collection_id=?', collectionId)
  function plan(user, source, expected) {
    const migration = sql.get('SELECT collection_id FROM library_zotero_migrations WHERE owner=? AND source=?', user.id, source)
    const collectionId = migration?.collection_id ?? null
    const saved = collectionId ? sql.get('SELECT COUNT(*) AS n FROM library_zotero_records WHERE collection_id=?', collectionId).n : 0
    const needed = Math.max(0, expected - saved)
    const used = sql.get('SELECT COUNT(*) AS n FROM library_items i JOIN collections c ON c.id=i.collection_id WHERE c.owner=?', user.id).n
    const configured = quota.summary(user).limits?.libraryItems
    let blocked
    try { if (needed) quota.checkLibraryItems(user.id, needed) } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 402) throw error
      blocked = error.message
    }
    return { collectionId, expected, saved, needed, used, limit: Number.isFinite(configured) ? configured : null, canImport: !blocked, ...(blocked ? { blocked } : {}) }
  }

  function begin(user, { source, expected, name, folders: raw }) {
    const folders = decode(raw, folderTree)
    validateLibraryFolders(folders)
    const encoded = canonicalZoteroJson(folders)
    return sql.transaction(() => {
      const status = plan(user, source, expected)
      requireValue(status.canImport, status.blocked, 402)
      if (status.collectionId) {
        requireValue(getMigration(status.collectionId).folders === encoded, 'source hierarchy changed after migration began', 409)
        return { collectionId: status.collectionId, folders: folders.length }
      }
      const { id: collectionId } = createCollection(user, name)
      sql.run('INSERT INTO library_zotero_migrations (collection_id,owner,source,folders) VALUES (?,?,?,?)', collectionId, user.id, source, encoded)
      return { collectionId, folders: folders.length }
    })
  }

  function write(user, collectionId, rawRecords) {
    const migration = getMigration(collectionId)
    access(collectionId, user, 'owner')
    requireValue(migration, 'Zotero migration does not exist', 404)
    requireValue(!sql.get("SELECT 1 FROM collection_members WHERE collection_id=? AND role!='owner'", collectionId),
      'a Zotero migration requires a private destination collection', 409)
    const folders = new Set(JSON.parse(migration.folders).map(folder => folder.key))
    const records = rawRecords.map(raw => decode(raw, recordInput))
    requireValue(new Set(records.map(record => record.key)).size === records.length, 'duplicate Zotero record in batch')
    for (const record of records) {
      requireValue(record.folders.every(folder => folders.has(folder)), 'unknown Zotero folder')
      for (const file of record.attachments) {
        requireValue(file.linkMode === 3 || file.files.length || file.omitted, 'attachment missing from migration batch')
        requireValue(!file.omitted || (!file.files.length && !file.main && !file.recoveredFrom), 'invalid omitted Zotero attachment')
        const paths = new Set(file.files.map(entry => entry.path))
        requireValue(paths.size === file.files.length && (!file.main || paths.has(file.main)), 'invalid Zotero attachment file list')
      }
    }
    return sql.transaction(() => {
      const batch = { taken: takenKeys(collectionId) }
      return records.map(record => {
        const data = canonicalZoteroJson(record)
        const key = `zotero:${collectionId}:${record.key}`
        const prior = sql.get('SELECT item_id, data FROM library_zotero_records WHERE collection_id=? AND source_key=?', collectionId, record.key)
        if (prior?.data === data) return { sourceKey: record.key, id: prior.item_id, key, created: false }
        const { item, created } = save(user, collectionId, record.item, batch, key)
        sql.run(`INSERT INTO library_zotero_records (collection_id,source_key,item_id,data) VALUES (?,?,?,?)
          ON CONFLICT(collection_id,source_key) DO UPDATE SET data=excluded.data`, collectionId, record.key, item.id, data)
        const metadata = { folders: record.folders, attachments: record.attachments.length, notes: record.notes.length, annotations: record.annotations.length }
        sql.run("UPDATE library_items SET data=json_set(data,'$.zotero',json(?)) WHERE id=?", JSON.stringify(metadata), item.id)
        touch(collectionId)
        return { sourceKey: record.key, id: item.id, key, created }
      })
    })
  }

  function inventory(user, collectionId, after, limit) {
    access(collectionId, user)
    const migration = getMigration(collectionId)
    requireValue(migration, 'Zotero migration does not exist', 404)
    const rows = sql.all(`SELECT z.source_key, z.data, i.id, i.key, i.title FROM library_zotero_records z
       JOIN library_items i ON i.id=z.item_id
       WHERE z.collection_id=? AND z.source_key>? ORDER BY z.source_key LIMIT ?`, collectionId, after ?? '', limit + 1)
    const records = rows.slice(0, limit).map(row => ({ sourceKey: row.source_key, id: row.id, key: row.key, title: row.title, digest: digest(row.data) }))
    return { ...(after ? {} : { folders: JSON.parse(migration.folders), folderDigest: digest(migration.folders) }),
      records, next: rows.length > limit ? records.at(-1).sourceKey : null }
  }

  function detail(user, itemId) {
    const row = sql.get('SELECT collection_id,data FROM library_zotero_records WHERE item_id=?', itemId)
    requireValue(row, 'Zotero source record does not exist', 404)
    access(row.collection_id, user)
    return JSON.parse(row.data)
  }

  return { plan, begin, write, inventory, detail }
}
