import { createHash } from 'node:crypto'
import { z } from 'zod'
import { requireValue } from './model.mjs'

export const sourceFolderKey = z.string().min(1).max(300)
export const sourceFolderTree = z.array(z.strictObject({
  key: sourceFolderKey,
  parent: sourceFolderKey.nullable(),
  name: z.string().min(1).max(1000),
})).max(10000)

/** 保留源文献库的目录顺序，写入前检查父目录和循环引用。 */
export function validateLibraryFolders(folders) {
  const parents = new Map(folders.map(folder => [folder.key, folder.parent]))
  requireValue(parents.size === folders.length, 'duplicate source folder key')
  const visited = new Set()
  for (const { key } of folders) {
    const chain = new Set()
    for (let at = key; at !== null && !visited.has(at); at = parents.get(at)) {
      requireValue(parents.has(at) && !chain.has(at), 'invalid source folder hierarchy')
      chain.add(at)
    }
    for (const at of chain) visited.add(at)
  }
}

export function createLibraryFolderImport({ sql, quota, access, createCollection, save, takenKeys, touch }) {
  function begin(user, { source, name, expected, folders }) {
    validateLibraryFolders(folders)
    const encoded = JSON.stringify(folders)
    return sql.transaction(() => {
      const prior = sql.get('SELECT collection_id,folders FROM library_folder_imports WHERE owner=? AND source=?', user.id, source)
      if (prior) {
        requireValue(prior.folders === encoded, 'source hierarchy changed after import began', 409)
        return { collectionId: prior.collection_id, folders: folders.length, created: false }
      }
      if (expected) quota.checkLibraryItems(user.id, expected)
      const { id: collectionId } = createCollection(user, name)
      sql.run('INSERT INTO library_folder_imports (collection_id,owner,source,folders) VALUES (?,?,?,?)', collectionId, user.id, source, encoded)
      return { collectionId, folders: folders.length, created: true }
    })
  }

  function tree(user, collectionId) {
    access(collectionId, user)
    const row = sql.get('SELECT folders FROM library_folder_imports WHERE collection_id=?', collectionId)
    const zotero = row ? null : sql.get('SELECT folders FROM library_zotero_migrations WHERE collection_id=?', collectionId)
    return { collectionId, folders: JSON.parse((row ?? zotero)?.folders ?? '[]') }
  }

  function write(user, collectionId, records) {
    access(collectionId, user, 'owner')
    const stored = sql.get('SELECT folders FROM library_folder_imports WHERE collection_id=?', collectionId)
    requireValue(stored, 'create a destination with library_import_folder_tree first', 404)
    requireValue(!sql.get("SELECT 1 FROM collection_members WHERE collection_id=? AND role!='owner'", collectionId),
      'structured imports require a private destination collection', 409)
    const known = new Set(JSON.parse(stored.folders).map(folder => folder.key))
    const keys = new Set()
    for (const { source_key, folders } of records) {
      requireValue(source_key && Array.isArray(folders) && !keys.has(source_key), 'each record needs a unique source_key and its folder memberships')
      requireValue(new Set(folders).size === folders.length && folders.every(key => known.has(key)), 'invalid source folder memberships')
      keys.add(source_key)
    }
    return sql.transaction(() => {
      const batch = { taken: takenKeys(collectionId) }
      const saved = records.map(({ source_key, folders, source_added, ...value }) => {
        const digest = createHash('sha256').update(source_key).digest('hex')
        const { item, created } = save(user, collectionId, value, batch, `structured:${collectionId}:${digest}`)
        const folderImport = { sourceKey: source_key, folders, sourceAdded: source_added ?? item.folderImport?.sourceAdded }
        sql.run("UPDATE library_items SET data=json_set(data,'$.folderImport',json(?)) WHERE id=?", JSON.stringify(folderImport), item.id)
        return { item, created }
      })
      touch(collectionId)
      return saved
    })
  }

  return { begin, tree, write }
}
