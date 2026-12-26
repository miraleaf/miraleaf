import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { canonicalZoteroJson } from '../shared/zotero-migration.js'
import { compareKeys, hashFile, readZoteroSource, safeZoteroPath, snapshotZoteroDatabase, walkZoteroFiles } from './zotero-source.mjs'

const databaseName = 'zotero.sqlite'
const backupStateName = 'backup.json'
export const zoteroDigest = object => createHash('sha256').update(canonicalZoteroJson(object)).digest('hex')
const inside = (root, child) => child === root || child.startsWith(root + path.sep)

export async function atomicJson(file, value) {
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    await fs.rename(temp, file)
  } finally { await fs.rm(temp, { force: true }) }
}

export async function readOptionalJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

export async function freeBytes(dir) {
  const fsInfo = await fs.statfs(dir)
  return fsInfo.bavail * fsInfo.bsize
}

export const savedZoteroSource = root => ({
  dataDir: path.join(root, 'data'), database: path.join(root, 'data', databaseName),
  linkedDir: path.join(root, 'linked'), recoveredDir: path.join(root, 'recovered'),
})

export async function backupStatus(root) {
  return readOptionalJson(path.join(root, backupStateName))
}

async function unchanged({ file, size, mtime }) {
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size !== size || stat.mtimeMs !== mtime) throw new Error('A Zotero file changed during backup. Close Zotero and start a fresh backup in a different folder.')
}

export async function copyChecked(source, target, { clone = false, sha256 } = {}) {
  await unchanged(source)
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
  const computed = sha256 ?? await hashFile(source.file)
  const cached = await fs.lstat(target).catch(() => null)
  if (cached?.isFile() && cached.size === source.size && await hashFile(target) === computed) return computed
  const temp = target + '.' + randomUUID() + '.part'
  try {
    await fs.copyFile(source.file, temp, (clone ? constants.COPYFILE_FICLONE : 0) | constants.COPYFILE_EXCL)
    await unchanged(source)
    if (await hashFile(temp) !== computed) throw new Error('The source and copied file checksums differ.')
    await fs.chmod(temp, 0o600)
    await fs.rename(temp, target)
    return computed
  } finally { await fs.rm(temp, { force: true }) }
}

/** Copy the data directory and attached linked files. Keep the backup separate from Zotero’s live database. */
export async function backupZotero(source, target, { limit = 40, signal } = {}) {
  const dataDir = await fs.realpath(source.dataDir)
  const root = path.resolve(target)
  if (inside(dataDir, root) || inside(root, dataDir)) throw new Error('Choose a backup directory independent of the live Zotero folder.')
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  const canonicalRoot = await fs.realpath(root)
  if (inside(dataDir, canonicalRoot) || inside(canonicalRoot, dataDir)) throw new Error('The backup directory resolves inside the live Zotero folder.')
  let state = await backupStatus(root)
  if (!state) {
    if ((await fs.readdir(root)).length) throw new Error('Choose an empty backup directory or reopen a backup with its existing manifest.')
    const live = path.join(dataDir, databaseName)
    const files = await walkZoteroFiles(dataDir, { ignore: new Set([databaseName, 'zotero.sqlite-wal', 'zotero.sqlite-shm', 'zotero.sqlite-journal']) })
    const required = files.reduce((sum, file) => sum + file.size, (await fs.stat(live)).size)
    if (await freeBytes(root) < required) throw new Error(`The backup destination needs at least ${required} bytes for the data directory and database.`)
    const destination = savedZoteroSource(root)
    await fs.mkdir(destination.dataDir, { mode: 0o700 })
    await snapshotZoteroDatabase(live, destination.database)
    await fs.chmod(destination.database, 0o600)
    const read = await readZoteroSource({ database: destination.database, dataDir, basePath: source.basePath })
    const linked = read.attachments.filter(attachment => attachment.linked).flatMap(attachment => attachment.files.map(file =>
      ({ ...file, relative: `linked/${attachment.key}/${file.relative}` })))
    const entries = [...files.map(file => ({ ...file, relative: 'data/' + file.relative })), ...linked].sort((a,b)=>compareKeys(a.relative,b.relative))
    const bytes = entries.reduce((sum, file) => sum + file.size, 0)
    state = {
      source: dataDir, sourceId: zoteroDigest({ dataDir, database: await hashFile(destination.database) }),
      databaseSha256: await hashFile(destination.database), bytes, entries,
      originalMissing: read.issues.length, completed: 0, complete: false,
      independentDevice: (await fs.stat(dataDir)).dev !== (await fs.stat(root)).dev,
    }
    await atomicJson(path.join(root, backupStateName), state)
  }
  if (state.source !== dataDir) throw new Error('This backup directory belongs to a different Zotero source.')
  const initial = state.completed
  const pendingBytes = state.entries.slice(initial).reduce((sum, entry) => sum + entry.size, 0)
  if (await freeBytes(root) < pendingBytes) throw new Error(`The backup destination needs ${pendingBytes} more bytes.`)
  try {
    for (; state.completed < Math.min(initial + limit, state.entries.length); state.completed += 1) {
      if (signal?.aborted) break
      const entry = state.entries[state.completed]
      entry.sha256 = await copyChecked(entry, path.join(root, safeZoteroPath(entry.relative)))
    }
    state.complete = state.completed === state.entries.length
  } finally { await atomicJson(path.join(root, backupStateName), state) }
  return { total: state.entries.length, copied: state.completed, remaining: state.entries.length - state.completed,
    complete: state.complete, independentDevice: state.independentDevice, bytes: state.bytes, originalMissing: state.originalMissing }
}

export async function verifyBackup(root, { after = 0, limit = 100, signal } = {}) {
  const state = await backupStatus(root)
  if (!state?.complete) throw new Error('Finish the Zotero backup before verifying it.')
  const saved = savedZoteroSource(root)
  if (!after && await hashFile(saved.database) !== state.databaseSha256) throw new Error('The Zotero backup database checksum has changed.')
  const failures = []
  let offset = after
  for (; offset < Math.min(state.entries.length, after + limit); offset += 1) {
    if (signal?.aborted) break
    const entry = state.entries[offset]
    const verified = await hashFile(path.join(root, safeZoteroPath(entry.relative))).then(hash => hash === entry.sha256).catch(() => false)
    if (!verified) failures.push(entry.relative)
  }
  return { checked: offset - after, remaining: Math.max(0,state.entries.length - offset), next: offset, failed: failures }
}

export function migratedFile(root, collectionId, sourceKey, attachment, relative) {
  if (!/^[0-9a-f-]{36}$/i.test(collectionId) || !/^l\d+-[A-Z0-9]{8}$/.test(sourceKey) || !/^l\d+-[A-Z0-9]{8}$/.test(attachment)) {
    throw new Error('Invalid Zotero migration file identity')
  }
  return path.join(root, 'zotero', collectionId, sourceKey, attachment, safeZoteroPath(relative))
}
