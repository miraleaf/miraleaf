import { unzipSync } from 'fflate'
import { decodeText } from './collab.mjs'
import { contentHash, fileType } from './model.mjs'
import { createVersionStore } from './versions.mjs'

const EMPTY = Buffer.alloc(0)

/**
 * Content-addressed blob store. Live binary files, shared PDFs and open
 * file offers can all share bytes. Only legacy manifests need full blobs.
 * Unreferenced blobs are removed by `collect()` (mark and sweep over indexes).
 */
export function createBlobs(sql) {
  function put(bytes) {
    const hash = contentHash(bytes)
    sql.run('INSERT OR IGNORE INTO blobs (hash,data,size) VALUES (?,?,?)', hash, bytes, bytes.byteLength)
    return hash
  }

  const has = hash => Boolean(sql.get('SELECT 1 AS found FROM blobs WHERE hash=?', hash))

  function get(hash) {
    const row = sql.get('SELECT data FROM blobs WHERE hash=?', hash)
    return row ? Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength) : null
  }

  const versions = createVersionStore(sql, get, decodeText)

  const unreferenced = `NOT EXISTS (SELECT 1 FROM files WHERE files.hash=blobs.hash AND files.type!='text')
      AND NOT EXISTS (SELECT 1 FROM version_files WHERE version_files.hash=blobs.hash AND node_id IS NULL)
      AND NOT EXISTS (SELECT 1 FROM shared_pdfs WHERE shared_pdfs.hash=blobs.hash)
      AND NOT EXISTS (SELECT 1 FROM revisions WHERE revisions.marked_hash=blobs.hash)
      AND NOT EXISTS (SELECT 1 FROM file_proposals WHERE file_proposals.hash=blobs.hash AND file_proposals.status='open')`

  function collect() {
    return sql.run('DELETE FROM blobs WHERE ' + unreferenced).changes
  }

  // 旧附件已写入逆向补丁。仍在别的项目、提案或 PDF 中使用的内容继续共享。
  function release(hash) {
    sql.run('DELETE FROM blobs WHERE hash=? AND ' + unreferenced, hash)
  }

  /** Bring databases written before content addressing to the current layout. Idempotent. */
  function migrateArchives() {
    const files = sql.all('SELECT id, type FROM files WHERE hash IS NULL')
    const versions = sql.all('SELECT id FROM versions WHERE length(archive) > 0')
    if (!files.length && !versions.length) return
    sql.transaction(() => {
      for (const { id, type } of files) {
        const { state } = sql.get('SELECT state FROM files WHERE id=?', id)
        if (type === 'text') sql.run('UPDATE files SET hash=? WHERE id=?', contentHash(Buffer.from(decodeText(state))), id)
        else sql.run('UPDATE files SET hash=?, state=? WHERE id=?', put(state), EMPTY, id)
      }
      for (const { id } of versions) {
        const { archive } = sql.get('SELECT archive FROM versions WHERE id=?', id)
        for (const [path, bytes] of Object.entries(unzipSync(new Uint8Array(archive)))) {
          sql.run('INSERT OR REPLACE INTO version_files (version_id,path,type,hash,size) VALUES (?,?,?,?,?)',
            id, path, fileType(path) ?? 'application/octet-stream', put(bytes), bytes.byteLength)
        }
        sql.run('UPDATE versions SET archive=? WHERE id=?', EMPTY, id)
      }
    })
    console.log(`[store] migrated ${files.length} files and ${versions.length} versions to content-addressed storage`)
  }

  function migrate() {
    migrateArchives()
    versions.migrate()
  }

  return { put, has, get, collect, release, migrate, versions, EMPTY }
}
