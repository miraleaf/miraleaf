import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import * as sqlite from 'node:sqlite'
import { normalizeArxiv, normalizeDoi, normalizeIsbn, normalizePmid } from '../shared/capture.js'

const ignoredFiles = new Set(['.DS_Store', '.zotero-ft-cache', '.zotero-ft-info', '.zotero-reader-state'])
export const compareKeys = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const sorted = (array, key) => array.sort((a, b) => compareKeys(key(a), key(b)))
const ref = row => `l${row.libraryID}-${row.key}`
const group = (map, key, value) => {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(value)
}

export function safeZoteroPath(name) {
  const relative = String(name ?? '').replace(/\\/g, '/')
  if (!relative || /[\x00-\x1f:]/.test(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Unsafe Zotero attachment path')
  }
  return relative
}

export async function hashFile(file, algorithm = 'sha256') {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export async function snapshotZoteroDatabase(source, target) {
  const db = new sqlite.DatabaseSync(source, { readOnly: true })
  try {
    if (sqlite.backup) await sqlite.backup(db, target)
    else db.prepare('VACUUM INTO ?').run(target)
  } finally { db.close() }
  const copy = new sqlite.DatabaseSync(target, { readOnly: true })
  try {
    if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Zotero SQLite backup failed its integrity check')
  } finally { copy.close() }
}

export async function walkZoteroFiles(root, { ignore = new Set() } = {}) {
  const files = []
  async function walk(folder, prefix = '') {
    const entries = await fs.readdir(folder, { withFileTypes: true })
    for (const entry of entries) {
      if (ignore.has(entry.name)) continue
      const relative = safeZoteroPath(prefix + entry.name)
      const file = path.join(folder, entry.name)
      if (entry.isDirectory()) await walk(file, relative + '/')
      else if (entry.isFile()) {
        const stat = await fs.stat(file)
        files.push({ relative, file, size: stat.size, mtime: stat.mtimeMs })
      } else throw new Error(`Cannot verify a symbolic link or special file in Zotero storage: ${relative}`)
    }
  }
  await walk(root)
  return sorted(files, entry => entry.relative)
}

async function regularFile(file, relative) {
  const real = await fs.realpath(file).catch(() => null)
  const stat = real ? await fs.stat(real).catch(() => null) : null
  return stat?.isFile() ? { relative, file: real, size: stat.size, mtime: stat.mtimeMs } : null
}

/** Collect all files of a stored snapshot, plus the main filename Zotero recorded. */
export async function storedZoteroFiles(directory, main, contentType) {
  if (!(await fs.lstat(directory).catch(() => null))?.isDirectory()) return null
  const files = await walkZoteroFiles(directory, { ignore: ignoredFiles })
  const matches = main ? files.filter(file => file.relative === main) :
    files.filter(file => contentType === 'application/pdf' ? /\.pdf$/i.test(file.relative) :
      contentType === 'text/html' ? /\.html?$/i.test(file.relative) : file.relative.split('/').length === 1)
  return matches.length === 1 ? { main: matches[0].relative, files } : null
}

function rawData(database) {
  const db = new sqlite.DatabaseSync(database, { readOnly: true })
  try {
    const exists = name => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
    const rows = (table, query) => exists(table) ? db.prepare(query ?? `SELECT * FROM ${table}`).all().map(row => ({ ...row })) : []
    const groups = new Map(rows('groups').map(row => [row.libraryID, row]))
    const libraries = rows('libraries').map(row => ({
      id: row.libraryID, type: row.type, groupId: groups.get(row.libraryID)?.groupID,
      name: groups.get(row.libraryID)?.name || 'Zotero · My Library',
    }))
    const items = rows('items', 'SELECT i.*, t.typeName FROM items i JOIN itemTypes t USING(itemTypeID)')
    const dead = new Set(rows('deletedItems').map(row => row.itemID))
    const notes = rows('itemNotes'), attachments = rows('itemAttachments'), annotations = rows('itemAnnotations')
    const parents = new Map([...notes, ...attachments, ...annotations].map(row => [row.itemID, row.parentItemID]))
    for (const item of items) {
      const chain = new Set()
      for (let at = item.itemID; at != null; at = parents.get(at)) {
        if (dead.has(at)) { dead.add(item.itemID); break }
        if (chain.has(at)) throw new Error('Zotero contains a circular item hierarchy')
        chain.add(at)
      }
    }
    const active = new Map(items.filter(row => !dead.has(row.itemID)).map(row => [row.itemID, row]))
    const libraryIds = new Set(libraries.map(row => row.id))
    for (const { libraryID } of active.values()) {
      if (!libraryIds.has(libraryID)) {
        libraries.push({ id: libraryID, type: 'user', name: 'Zotero · My Library' })
        libraryIds.add(libraryID)
      }
    }
    const deletedFolders = new Set(rows('deletedCollections').map(row => row.collectionID))
    const folders = new Map(rows('collections').filter(row => !deletedFolders.has(row.collectionID)).map(row => [row.collectionID, row]))
    const tree = [
      ...libraries.map(row => ({ key: `l${row.id}`, parent: null, name: row.name })),
      ...[...folders.values()].map(row => ({
        key: ref(row), parent: folders.has(row.parentCollectionID) ? ref(folders.get(row.parentCollectionID)) : `l${row.libraryID}`, name: row.collectionName,
      })),
    ]
    const members = new Map()
    for (const row of rows('collectionItems')) if (folders.has(row.collectionID) && active.has(row.itemID)) {
      group(members, row.itemID, { folder: ref(folders.get(row.collectionID)), order: row.orderIndex ?? 0 })
    }
    const properties = new Map()
    for (const row of rows('itemData', 'SELECT d.itemID, f.fieldName, v.value FROM itemData d JOIN fields f USING(fieldID) JOIN itemDataValues v USING(valueID)')) {
      group(properties, row.itemID, [row.fieldName, row.value])
    }
    const creators = new Map()
    for (const { itemID, ...creator } of rows('itemCreators', `SELECT ic.itemID,c.firstName,c.lastName,c.fieldMode,ct.creatorType,ic.orderIndex
      FROM itemCreators ic JOIN creators c USING(creatorID) JOIN creatorTypes ct USING(creatorTypeID) ORDER BY ic.orderIndex`)) group(creators, itemID, creator)
    const tags = new Map()
    for (const { itemID, ...tag } of rows('itemTags', 'SELECT it.*, t.name FROM itemTags it JOIN tags t USING(tagID)')) {
      const { tagID, ...value } = tag
      group(tags, itemID, value)
    }
    const relations = new Map()
    for (const { itemID, ...value } of rows('itemRelations', 'SELECT r.itemID,p.predicate,r.object FROM itemRelations r JOIN relationPredicates p USING(predicateID)')) group(relations, itemID, value)
    const ids = new Map()
    for (const [id, item] of active) ids.set(id, ref(item))
    const root = id => {
      let current = id
      while (active.has(parents.get(current))) current = parents.get(current)
      return current
    }
    return { libraries, tree, active, notes, attachments, annotations, folders, members, properties, creators, tags, relations, ids, root, deleted: dead.size }
  } finally { db.close() }
}

const plain = html => String(html ?? '').replace(/<(?:\/p|br\s*\/?)>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim()
const kinds = { webpage: 'web', blogPost: 'blog', forumPost: 'post', computerProgram: 'web', note: 'note' }
const bibTypes = { journalArticle: 'article', conferencePaper: 'conference', book: 'book', bookSection: 'chapter', thesis: 'thesis', report: 'report' }
const clip = (value, max) => String(value ?? '').trim().slice(0, max) || undefined

function displayItem(item, fields, creators, tags, standaloneNote) {
  const authors = creators.filter(person => !['editor','seriesEditor','translator'].includes(person.creatorType))
  const editors = creators.filter(person => person.creatorType === 'editor')
  const names = list => list.map(person => clip(person.fieldMode === 1 ? person.lastName : `${person.firstName ?? ''} ${person.lastName ?? ''}`, 200)).filter(Boolean)
  const date = String(fields.date ?? '').replace(/^(\d{4}(?:-\d\d){0,2}) .+$/, '$1').replace(/(-00)+$/, '')
  const arxiv = normalizeArxiv(fields.archiveID ?? '') ?? normalizeArxiv(fields.extra?.match(/arXiv:\s*(\d{4}\.\d{4,5})/i)?.[1] ?? '')
    ?? (/arxiv\.org\//i.test(fields.url ?? '') ? normalizeArxiv(fields.url) : null)
  const doi = normalizeDoi(fields.DOI ?? fields.extra?.match(/^DOI:\s*(\S+)/im)?.[1] ?? '')
  const url = /^https?:\/\//i.test(fields.url ?? '') ? clip(fields.url, 2000) : undefined
  return {
    kind: kinds[item.typeName] ?? (item.typeName === 'attachment' && !/\.pdf$/i.test(fields.title ?? '') ? 'web' : 'paper'),
    title: clip(fields.title ?? standaloneNote?.title, 500) ?? `Zotero ${item.typeName} · ${item.key}`,
    authors: names(authors).slice(0, 200), editors: names(editors).slice(0, 100),
    type: bibTypes[item.typeName], date: clip(date,40), url,
    venue: clip(fields.publicationTitle ?? fields.proceedingsTitle ?? fields.conferenceName ?? fields.bookTitle ?? fields.websiteTitle,300),
    ids: { doi: clip(doi,200), arxiv: clip(arxiv,40), isbn: normalizeIsbn(fields.ISBN ?? '') ?? undefined, pmid: normalizePmid(fields.extra?.match(/^PMID:\s*(\d+)/im)?.[1] ?? '') ?? undefined },
    volume: clip(fields.volume,40), issue: clip(fields.issue,40), pages: clip(fields.pages,60), publisher: clip(fields.publisher ?? fields.university ?? fields.institution,300),
    place: clip(fields.place,200), edition: clip(fields.edition,60), language: clip(fields.language,20), abstract: clip(fields.abstractNote,6000),
    note: standaloneNote && clip(standaloneNote.text,20000),
    tags: [...new Set(tags.map(tag => clip(tag.name,60)).filter(Boolean))].slice(0, 40),
  }
}

export async function readZoteroSource({ database, dataDir, basePath, recoveredDir, linkedDir }) {
  const data = rawData(database)
  const roots = new Map()
  const issues = []
  for (const row of data.active.values()) if (data.root(row.itemID) === row.itemID) {
    const fields = Object.fromEntries(data.properties.get(row.itemID) ?? [])
    const creators = data.creators.get(row.itemID) ?? []
    const tags = data.tags.get(row.itemID) ?? []
    roots.set(row.itemID, { key: ref(row), folders: [`l${row.libraryID}`, ...(data.members.get(row.itemID) ?? []).map(link => link.folder)],
      item: displayItem(row, fields, creators, tags), attachments: [], notes: [], annotations: [],
      original: { item: row, fields, creators, tags, collections: data.members.get(row.itemID) ?? [], relations: data.relations.get(row.itemID) ?? [] },
    })
  }
  const libraryById = new Map(data.libraries.map(library => [library.id, library]))
  const attachments = []
  for (const a of data.attachments) {
    const row = data.active.get(a.itemID)
    if (!row) continue
    const originalPath = String(a.path ?? '')
    const key = ref(row)
    const root = roots.get(data.root(a.itemID))
    const { path: omittedPath, ...original } = a
    const fields = Object.fromEntries(data.properties.get(a.itemID) ?? [])
    const attachment = { key, parent: data.ids.get(a.parentItemID) ?? null, title: String(fields.title ?? ''), contentType: String(a.contentType ?? ''),
      url: typeof fields.url === 'string' ? fields.url : undefined,
      linkMode: a.linkMode, files: [], original: { item: row, attachment: original, fields } }
    let files
    const isStored = originalPath.startsWith('storage:') || !originalPath
    const main = originalPath.startsWith('storage:') ? safeZoteroPath(originalPath.slice(8)) : undefined
    const filename = isStored ? main : path.basename(originalPath.replace(/^attachments:/, '').replace(/\\/g, '/'))
    if (a.linkMode !== 3) {
      try {
        if (a.linkMode === 2) {
          const relative = originalPath.startsWith('attachments:') ? safeZoteroPath(originalPath.slice(12)) : null
          const linked = relative ? (basePath && path.join(basePath, relative)) : (path.isAbsolute(originalPath) ? originalPath : null)
          const located = linkedDir ? path.join(linkedDir, key, filename || 'file') : linked
          const found = located ? await regularFile(located, safeZoteroPath(filename || 'file')) : null
          if (found) files = { main: found.relative, files: [found] }
        } else if (isStored) {
          files = await storedZoteroFiles(path.join(dataDir, 'storage', row.key), main, a.contentType)
        } else if (path.isAbsolute(originalPath)) {
          const located = linkedDir ? path.join(linkedDir,key,filename) : originalPath
          const found = await regularFile(located, safeZoteroPath(filename))
          if (found) files = { main: found.relative, files: [found] }
        }
        if (!files && recoveredDir) {
          const recovered = path.join(recoveredDir, key)
          const receipt = await fs.readFile(path.join(recovered, 'receipt.json'), 'utf8').then(JSON.parse).catch(() => null)
          if (receipt) {
            files = await storedZoteroFiles(path.join(recovered, 'files'), receipt.main, a.contentType)
            if (files) attachment.recoveredFrom = receipt.provider
          }
        }
        if (files) Object.assign(attachment, files)
        else issues.push({ key, type: a.contentType || 'unknown', library: libraryById.get(row.libraryID)?.type, keyInLibrary: row.key, reason: 'missing-file' })
      } catch (error) {
        issues.push({ key, type: a.contentType || 'unknown', library: libraryById.get(row.libraryID)?.type, keyInLibrary: row.key, reason: error.message })
      }
    }
    root.attachments.push(attachment)
    if (root.key === key && a.contentType === 'application/pdf') root.item.kind = 'paper'
    attachments.push({ ...attachment, storageKey: row.key, mainHint: filename, linked: a.linkMode === 2 || (!isStored && path.isAbsolute(originalPath)), library: libraryById.get(row.libraryID), storageHash: a.storageHash })
  }
  for (const note of data.notes) {
    const row = data.active.get(note.itemID)
    if (!row) continue
    const root = roots.get(data.root(note.itemID))
    const html = String(note.note ?? '')
    const detail = { key: ref(row), parent: data.ids.get(note.parentItemID) ?? null, title: String(note.title ?? ''), html, text: plain(html), original: { item: row } }
    root.notes.push(detail)
    if (root.key === detail.key) root.item = displayItem(row, root.original.fields, root.original.creators, root.original.tags, detail)
  }
  for (const annotation of data.annotations) {
    const row = data.active.get(annotation.itemID)
    if (!row) continue
    roots.get(data.root(annotation.itemID)).annotations.push({
      key: ref(row), attachment: data.ids.get(annotation.parentItemID) ?? null,
      type: annotation.type, pageLabel: String(annotation.pageLabel ?? ''),
      text: String(annotation.text ?? ''), comment: String(annotation.comment ?? ''), color: String(annotation.color ?? ''),
      author: String(annotation.authorName ?? ''), position: String(annotation.position ?? ''), original: { item: row, annotation },
    })
  }
  const records = sorted([...roots.values()], row => row.key)
  for (const record of records) {
    record.folders = [...new Set(record.folders)].sort(compareKeys)
    for (const kind of ['notes', 'annotations', 'attachments']) sorted(record[kind], entry => entry.key)
  }
  return { folders: sorted(data.tree, folder => folder.key), records, attachments: sorted(attachments, a => a.key), issues, deleted: data.deleted }
}
