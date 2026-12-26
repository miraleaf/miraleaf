import fs from 'node:fs/promises'
import path from 'node:path'
import { MiraleafError } from '../sdk/miraleaf.mjs'
import { canonicalZoteroJson } from '../shared/zotero-migration.js'
import { createPdfStore, MAX_PDF } from './library.mjs'
import { findZotero } from './zotero-local.mjs'
import { zoteroRecovery } from './zotero-recovery.mjs'
import { hashFile, readZoteroSource } from './zotero-source.mjs'
import { atomicJson, backupStatus, backupZotero, copyChecked, freeBytes, migratedFile,
  readOptionalJson, savedZoteroSource, verifyBackup, zoteroDigest } from './zotero-store.mjs'

const sourceKey = /^l\d+-[A-Z0-9]{8}$/
const phases = ['inspect', 'backup', 'verify_backup', 'recover', 'import', 'verify']
const getSummary = source => ({
  roots: source.records.length, folders: source.folders.length, trashed: source.deleted,
  notes: source.records.reduce((n, r) => n + r.notes.length, 0),
  annotations: source.records.reduce((n, r) => n + r.annotations.length, 0),
  attachments: source.attachments.length,
  bytes: source.attachments.reduce((n, attachment) => n + attachment.files.reduce((sum, file) => sum + file.size, 0), 0),
  missing: source.issues.length,
})

async function sourceConfig(env) {
  const native = env.MIRALEAF_ZOTERO_DIR === 'auto' ? await findZotero() : { dataDir: env.MIRALEAF_ZOTERO_DIR }
  if (!native?.dataDir) throw new MiraleafError('Configure MIRALEAF_ZOTERO_DIR for the local Zotero library.')
  return { dataDir: await fs.realpath(native.dataDir), basePath: env.MIRALEAF_ZOTERO_BASE_PATH ?? native.basePath }
}

async function serverInventory(library, collectionId) {
  const records = new Map()
  let after, folderDigest
  do {
    const page = await library.call('library_zotero_inventory', { collection_id: collectionId, after, limit: 500 })
    folderDigest ??= page.folderDigest
    for (const row of page.records) records.set(row.sourceKey, row)
    after = page.next
  } while (after)
  return { records, folderDigest }
}

/** The same export is used for a write and for a byte-for-byte readback. */
async function makeRecord(record, local, collectionId, omitted, { copy = false, verify = false } = {}) {
  const attachments = []
  let primary
  for (const attachment of record.attachments) {
    const files = []
    for (const entry of attachment.files) {
      const dest = migratedFile(local.dir, collectionId, record.key, attachment.key, entry.relative)
      const hash = await hashFile(entry.file)
      if (copy) await copyChecked(entry, dest, { clone: true, sha256: hash })
      if (verify) {
        const result = await hashFile(dest).catch(() => '')
        if (result !== hash) throw new Error(`Local attachment does not match the backup: ${attachment.key} / ${entry.relative}`)
      }
      files.push({ path: entry.relative, size: entry.size, sha256: hash })
      if (!primary && attachment.contentType === 'application/pdf' && entry.relative === attachment.main && entry.size <= MAX_PDF) {
        primary = { file: dest, hash, attachment: attachment.key }
      }
    }
    const missing = omitted.get(attachment.key)
    attachments.push({ ...attachment, files, ...(missing ? { omitted: true, expectedName: missing.mainHint } : {}) })
  }
  const { item, ...rest } = record
  const metadata = { ...rest, item: Object.fromEntries(Object.entries(item).filter(([,value]) => value !== undefined)), attachments }
  return { encoded: canonicalZoteroJson(metadata), digest: zoteroDigest(metadata), primary }
}

async function writeBatch(local, collectionId, entries) {
  const results = await local.library.call('library_zotero_write', { collection_id: collectionId, records: entries.map(entry => entry.encoded) })
  const store = createPdfStore({ root: () => local.dir })
  for (const [index, item] of results.entries()) {
    const primary = entries[index].primary
    if (!primary) continue
    const { hash } = await store.putFile(primary.file)
    if (hash !== primary.hash) throw new Error('The primary PDF changed before it could be attached.')
    await store.attach(local.server, item.key, hash, `zotero:${primary.attachment}`, { push: false })
  }
  return results
}

export function zoteroMigrationTools(local, { env = process.env, webdav, fetch = globalThis.fetch } = {}) {
  if (!env.MIRALEAF_ZOTERO_DIR) return []
  const backupRoot = env.MIRALEAF_ZOTERO_BACKUP_DIR && path.resolve(env.MIRALEAF_ZOTERO_BACKUP_DIR)
  let running = false
  const requiredBackup = () => {
    if (!backupRoot) throw new MiraleafError('Configure MIRALEAF_ZOTERO_BACKUP_DIR to a private backup folder.')
    return backupRoot
  }

  return [{
    name: 'library_migrate_zotero', title: 'Migrate an entire Zotero library',
    annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Inspect and back up Zotero, recover missing files by Zotero attachment key, import an exact snapshot into a private Miraleaf collection, then verify the saved hierarchy, records and attachments. Keeps Zotero and its cloud sources read-only.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { type: 'string', enum: phases, description: 'Run inspect, backup, verify_backup, recover, import and verify in order.' },
      name: { type: 'string', maxLength: 120, description: 'Name of the new private collection. Defaults to Zotero migration.' },
      limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Work items to process in this batch.' },
      after: { type: 'string', pattern: sourceKey.source, description: 'Source cursor for recovery retries, if needed.' },
      offset: { type: 'integer', minimum: 0, description: 'Next backup verification file offset.' },
      omit_missing: { type: 'array', uniqueItems: true, items: { type: 'string', pattern: sourceKey.source },
        description: 'Exact attachment keys the user approved to omit. Include the same keys in every import and verify call. Keeps the attachment records and marks the unavailable files.' },
    } },
    async run(_, { action, name = 'Zotero migration', limit = 25, after, offset = 0, omit_missing = [], ...extra }) {
      if (!phases.includes(action) || typeof name !== 'string' || !name.trim() || name.length > 120 || !Number.isInteger(limit) || limit < 1 || limit > 500 ||
          (after !== undefined && (typeof after !== 'string' || !sourceKey.test(after))) || !Number.isInteger(offset) || offset < 0 || Object.keys(extra).length ||
          !Array.isArray(omit_missing) || omit_missing.some(key => typeof key !== 'string' || !sourceKey.test(key)) ||
          new Set(omit_missing).size !== omit_missing.length) {
        throw new MiraleafError('Invalid Zotero migration arguments.')
      }
      if (running) throw new MiraleafError('A Zotero migration batch is already running.')
      running = true
      try {
        const signal = AbortSignal.timeout(35_000)
        const live = await sourceConfig(env)
        if (action === 'backup') return await backupZotero(live, requiredBackup(), { limit, signal })
        if (action === 'verify_backup') return await verifyBackup(requiredBackup(), { limit, after: offset, signal })
        const backup = backupRoot && await backupStatus(backupRoot)
        const frozen = Boolean(backup?.complete && backup.source === live.dataDir)
        const source = frozen ? await readZoteroSource(savedZoteroSource(backupRoot)) :
          await readZoteroSource({ ...live, database: path.join(live.dataDir, 'zotero.sqlite') })
        const summary = getSummary(source)
        const sourceId = frozen ? backup.sourceId : zoteroDigest({ dataDir: live.dataDir })
        if (action === 'inspect') {
          return { ...summary, backupComplete: frozen, plan: await local.library.call('library_zotero_plan', { source: sourceId, expected: summary.roots }),
            missingByType: source.issues.reduce((counts, issue) => {
              const key = issue.library + ': ' + issue.type
              counts[key] = (counts[key] ?? 0) + 1
              return counts
            }, {}), missingDetails: source.issues.slice(0, 100) }
        }
        if (!frozen) throw new MiraleafError('Complete and verify the backup of this Zotero source first.')
        if (action === 'recover') {
          const recover = zoteroRecovery({ env, root: backupRoot, config: { webdav }, fetch })
          const missing = new Set(source.issues.map(issue => issue.key))
          const todo = source.attachments.filter(attachment => missing.has(attachment.key) && (!after || attachment.key > after))
          const recovered = [], failed = []
          let next
          for (const attachment of todo.slice(0, limit)) {
            if (signal.aborted) break
            try { recovered.push(await recover(attachment, signal)) }
            catch (error) {
              if (signal.aborted) break
              failed.push({ key: attachment.key, reason: error.message })
            }
            next = attachment.key
          }
          return { recovered, failed, missing: summary.missing - recovered.length, ...(next ? { next_after: next } : {}) }
        }
        const missing = new Set(source.issues.map(issue => issue.key))
        if (omit_missing.some(key => !missing.has(key))) throw new MiraleafError('Only missing Zotero files can be omitted.')
        if (missing.size !== omit_missing.length) throw new MiraleafError(`${missing.size - omit_missing.length} Zotero attachments are still missing. Recover them or ask the user to approve their omission.`)
        const omitted = new Map(source.attachments.filter(entry => missing.has(entry.key)).map(entry => [entry.key, entry]))
        const omittedKeys = [...omitted.keys()]

        const args = { source: sourceId, expected: summary.roots }
        const doneFile = path.join(backupRoot, 'miraleaf-progress.json')
        const checkpoint = await readOptionalJson(doneFile)
        const to = await local.library.call('library_zotero_plan', args)
        if (checkpoint && (checkpoint.origin !== local.server || checkpoint.collectionId !== to.collectionId || checkpoint.localDir !== local.dir)) {
          throw new MiraleafError('This backup is associated with another Miraleaf destination or local attachment folder.')
        }
        if (action === 'verify' && (!to.collectionId || !checkpoint)) throw new MiraleafError('Import the backed-up library first.')
        if (!to.canImport) throw new MiraleafError(to.blocked)
        const collectionId = to.collectionId ?? (await local.library.call('library_zotero_begin', {
          ...args, name: name.trim(), folders: canonicalZoteroJson(source.folders),
        })).collectionId
        const state = checkpoint ?? { collectionId, origin: local.server, localDir: local.dir, omittedKeys, written: {}, verified: {} }
        if (canonicalZoteroJson(state.omittedKeys ?? []) !== canonicalZoteroJson(omittedKeys)) {
          throw new MiraleafError('The approved omissions changed after migration began.')
        }
        const inventory = await serverInventory(local.library, collectionId)
        if (inventory.folderDigest !== zoteroDigest(source.folders)) throw new MiraleafError('Miraleaf folder readback differs from the backed-up Zotero hierarchy.')
        if (action === 'verify') {
          const store = createPdfStore({ root: () => local.dir })
          const failed = []
          if (state.verifiedAll) {
            state.verified = {}
            state.verifiedAll = false
          }
          for (const record of source.records.filter(entry => !state.verified[entry.key] || state.verified[entry.key] !== inventory.records.get(entry.key)?.digest).slice(0, limit)) {
            if (signal.aborted) break
            try {
              const remote = inventory.records.get(record.key)
              if (!remote) throw new Error('Record missing from Miraleaf.')
              const checked = await makeRecord(record, local, collectionId, omitted, { verify: true })
              if (remote.digest !== checked.digest || remote.title !== record.item.title) throw new Error('Miraleaf record digest or title differs from source.')
              if (checked.primary) {
                const pdf = await store.locate(local.server, remote.key)
                if (!pdf || await hashFile(pdf.file) !== checked.primary.hash) throw new Error('Miraleaf primary PDF could not be read back.')
              }
              state.verified[record.key] = checked.digest
            } catch (error) {
              delete state.verified[record.key]
              delete state.written[record.key]
              failed.push({ key: record.key, reason: error.message })
            }
          }
          const verified = source.records.filter(r => state.verified[r.key] && state.verified[r.key] === inventory.records.get(r.key)?.digest).length
          state.verifiedAll = verified === summary.roots && inventory.records.size === summary.roots
          await atomicJson(doneFile, state)
          return { ...summary, collectionId, verified, remaining: summary.roots - verified, remoteCount: inventory.records.size,
            failed, omittedKeys, snapshotVerified: state.verifiedAll }
        }
        const todo = source.records.filter(record => !state.written[record.key] || state.written[record.key] !== inventory.records.get(record.key)?.digest)
        if (todo.length) {
          const estimate = todo.reduce((sum,r)=>sum+r.attachments.reduce((n,a)=>n+a.files.reduce((bytes,f)=>bytes+f.size,0),0),0)
          await fs.mkdir(local.dir, { recursive: true, mode: 0o700 })
          if (await freeBytes(local.dir) < estimate) throw new MiraleafError(`The local attachment store needs approximately ${estimate} available bytes.`)
        }
        const imported = []
        const batch = []
        let bytes = 0
        async function flush() {
          if (!batch.length) return
          const results = await writeBatch(local, collectionId, batch)
          for (const [index, result] of results.entries()) {
            state.written[result.sourceKey] = batch[index].digest
            delete state.verified[result.sourceKey]
            state.verifiedAll = false
            imported.push(result)
          }
          batch.length = 0
          bytes = 0
          await atomicJson(doneFile, state)
        }
        for (const record of todo.slice(0, limit)) {
          if (signal.aborted) break
          const ready = await makeRecord(record, local, collectionId, omitted, { copy: true })
          const size = Buffer.byteLength(JSON.stringify(ready.encoded))
          if (size > 6_500_000) throw new MiraleafError(`Zotero record ${record.key} exceeds the server request limit.`)
          if (batch.length === 20 || bytes + size > 6_500_000) await flush()
          batch.push(ready)
          bytes += size
        }
        await flush()
        if (!checkpoint && !imported.length) await atomicJson(doneFile, state)
        return { ...summary, collectionId, imported, omittedKeys, remaining: todo.length - imported.length }
      } finally { running = false }
    },
  }, {
    name: 'library_migrated_zotero_attachment', title: 'Find local Zotero attachment files',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Read a migrated Zotero attachment’s file paths and verify each file against its stored checksum. Keeps files on this computer.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['collection_id', 'item_id', 'attachment_key'], properties: {
      collection_id: { type: 'string', description: 'The migration collection ID.' },
      item_id: { type: 'string', description: 'The Miraleaf item ID.' },
      attachment_key: { type: 'string', pattern: sourceKey.source, description: 'Attachment key from library_zotero_record.' },
    } },
    async run(_, { collection_id, item_id, attachment_key }) {
      const item = await local.library.item(item_id)
      if (item.collectionId !== collection_id) throw new MiraleafError('The item belongs to a different collection.')
      const record = await local.library.call('library_zotero_record', { item_id })
      const attachment = record.attachments.find(a => a.key === attachment_key)
      if (!attachment) throw new MiraleafError('No such migrated Zotero attachment.')
      const files = []
      for (const file of attachment.files) {
        const location = migratedFile(local.dir, collection_id, record.key, attachment_key, file.path)
        const verified = await hashFile(location).then(hash => hash === file.sha256).catch(() => false)
        files.push({ name: file.path, verified, ...(verified ? { path: location } : {}) })
      }
      return { key: attachment.key, files, ...(attachment.linkMode === 3 ? { url: attachment.url } : {}),
        ...(attachment.omitted ? { omitted: true, expectedName: attachment.expectedName } : {}) }
    },
  }]
}
