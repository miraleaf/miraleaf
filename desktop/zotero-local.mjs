import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MAX_EXCERPT, normalizeArxiv, normalizeDoi } from '../shared/capture.js'

/**
 * Importing from Zotero's data folder on this computer (`~/Zotero`): the
 * database gives each item's metadata, `storage/` and linked files give the
 * PDFs. Read-only: the database is copied first (Zotero keeps it locked while
 * it runs) and nothing in the folder is written.
 */

/** Zotero's profile folders, where prefs.js says where the data folder and linked files are. */
function profileRoots(home = os.homedir(), platform = process.platform, env = process.env) {
  if (platform === 'darwin') return [path.join(home, 'Library/Application Support/Zotero/Profiles')]
  if (platform === 'win32') return [path.join(env.APPDATA ?? path.join(home, 'AppData/Roaming'), 'Zotero/Zotero/Profiles')]
  return [path.join(home, '.zotero/zotero')]
}

const pref = (text, name) => {
  const value = text.match(new RegExp(`user_pref\\("${name.replace(/\./g, '\\.')}",\\s*"((?:[^"\\\\]|\\\\.)*)"\\)`))?.[1]
  return value ? JSON.parse(`"${value}"`) : null
}

/** Where Zotero keeps its data here: { dataDir, basePath } (basePath: the folder of linked "attachments:" files), or null. */
export async function findZotero({ home = os.homedir(), platform = process.platform, env = process.env } = {}) {
  let dataDir = null
  let basePath = null
  for (const root of profileRoots(home, platform, env)) {
    for (const profile of await fs.readdir(root).catch(() => [])) {
      const text = await fs.readFile(path.join(root, profile, 'prefs.js'), 'utf8').catch(() => '')
      if (!text) continue
      if (/user_pref\("extensions\.zotero\.useDataDir",\s*true\)/.test(text)) dataDir ??= pref(text, 'extensions.zotero.dataDir')
      basePath ??= pref(text, 'extensions.zotero.baseAttachmentPath')
    }
  }
  dataDir ??= path.join(home, 'Zotero')
  return existsSync(path.join(dataDir, 'zotero.sqlite')) ? { dataDir, basePath } : null
}

const KINDS = { webpage: 'web', blogPost: 'blog', forumPost: 'post', computerProgram: 'web', document: 'paper' }
const VENUE = ['publicationTitle', 'proceedingsTitle', 'conferenceName', 'bookTitle', 'websiteTitle', 'repository', 'publisher', 'university', 'institution']

/** "2018-01-29 2018-01-29" (Zotero's sortable form + the original) → "2018-01-29"; "2018-00-00 2018" → "2018". */
const zoteroDate = value => {
  const iso = String(value ?? '').split(' ')[0]
  if (!/^\d{4}-\d\d-\d\d$/.test(iso)) return undefined
  return iso.replace(/(-00)+$/, '').replace(/^0000$/, '') || undefined
}

/**
 * The library's items with a PDF path each: [{ key, modified, item, pdf, size }]
 * — `item` in Miraleaf's shape (the server's itemInput), `pdf` an absolute
 * path that exists, or null (no PDF, or the file is not on this computer).
 */
export async function readZoteroLibrary({ dataDir, basePath = null, tmpDir = os.tmpdir() }) {
  // A copy, with its write-ahead log: Zotero holds the original open (and locked) while it runs.
  const work = await fs.mkdtemp(path.join(tmpDir, 'sl-zotero-db-'))
  const copy = path.join(work, 'zotero.sqlite')
  await fs.copyFile(path.join(dataDir, 'zotero.sqlite'), copy)
  for (const suffix of ['-wal', '-shm']) await fs.copyFile(path.join(dataDir, `zotero.sqlite${suffix}`), `${copy}${suffix}`).catch(() => {})
  let db
  try {
    db = new DatabaseSync(copy)
    const all = (sql, ...params) => db.prepare(sql).all(...params)
    const deleted = new Set(all('SELECT itemID FROM deletedItems').map(row => row.itemID))
    const items = all(`SELECT i.itemID, i.key, i.dateModified, t.typeName FROM items i JOIN itemTypes t USING(itemTypeID)
      WHERE t.typeName NOT IN ('attachment', 'note', 'annotation')`).filter(row => !deleted.has(row.itemID))
    const fields = new Map()
    for (const row of all('SELECT d.itemID, f.fieldName, v.value FROM itemData d JOIN fields f USING(fieldID) JOIN itemDataValues v USING(valueID)')) {
      if (!fields.has(row.itemID)) fields.set(row.itemID, {})
      fields.get(row.itemID)[row.fieldName] = String(row.value)
    }
    const creators = new Map()
    for (const row of all(`SELECT ic.itemID, c.firstName, c.lastName, c.fieldMode, ct.creatorType FROM itemCreators ic JOIN creators c USING(creatorID)
      JOIN creatorTypes ct USING(creatorTypeID) ORDER BY ic.itemID, ic.orderIndex`)) {
      if (!creators.has(row.itemID)) creators.set(row.itemID, [])
      creators.get(row.itemID).push({ name: (row.fieldMode === 1 ? row.lastName : `${row.firstName ?? ''} ${row.lastName ?? ''}`).trim(), type: row.creatorType })
    }
    const tags = new Map()
    for (const row of all('SELECT it.itemID, t.name FROM itemTags it JOIN tags t USING(tagID)')) {
      if (!tags.has(row.itemID)) tags.set(row.itemID, [])
      tags.get(row.itemID).push(row.name)
    }
    const attachments = all(`SELECT a.itemID, a.parentItemID, a.path, a.linkMode, i.key, i.dateModified FROM itemAttachments a JOIN items i USING(itemID)
      WHERE a.contentType = 'application/pdf'`).filter(row => !deleted.has(row.itemID))

    const resolve = attachment => {
      const value = String(attachment.path ?? '')
      if (value.startsWith('storage:')) return path.join(dataDir, 'storage', attachment.key, value.slice(8))
      if (value.startsWith('attachments:')) return basePath ? path.join(basePath, value.slice(12)) : null
      return path.isAbsolute(value) ? value : null
    }
    const located = async attachment => {
      const file = resolve(attachment)
      const stat = file ? await fs.stat(file).catch(() => null) : null
      return stat?.isFile() ? { pdf: file, size: stat.size } : null
    }
    const byParent = new Map()
    for (const attachment of attachments) {
      if (attachment.parentItemID == null) continue
      if (!byParent.has(attachment.parentItemID)) byParent.set(attachment.parentItemID, [])
      byParent.get(attachment.parentItemID).push(attachment)
    }

    const out = []
    for (const row of items) {
      const value = fields.get(row.itemID) ?? {}
      if (!value.title?.trim()) continue
      const people = creators.get(row.itemID) ?? []
      const authors = (people.some(person => person.type === 'author') ? people.filter(person => person.type === 'author') : people).map(person => person.name).filter(Boolean)
      const arxiv = normalizeArxiv(value.archiveID?.replace(/^arXiv:/i, '') ?? '') ?? normalizeArxiv(value.extra?.match(/arXiv:\s*(\d{4}\.\d{4,5})/i)?.[1] ?? '') ?? (/arxiv\.org\//i.test(value.url ?? '') ? normalizeArxiv(value.url) : null)
      const doi = value.DOI ? normalizeDoi(value.DOI) : value.extra?.match(/^DOI:\s*(\S+)/im) ? normalizeDoi(value.extra.match(/^DOI:\s*(\S+)/im)[1]) : null
      const url = /^https?:\/\//i.test(value.url ?? '') ? value.url.replace(/^http:\/\/arxiv\.org/i, 'https://arxiv.org') : undefined
      const venue = VENUE.map(name => value[name]).find(Boolean)
      const item = {
        kind: KINDS[row.typeName] ?? 'paper', title: value.title.trim().slice(0, 500), authors: authors.slice(0, 200).map(name => name.slice(0, 200)),
        ...(zoteroDate(value.date) ? { date: zoteroDate(value.date) } : {}), ...(venue ? { venue: venue.slice(0, 300) } : {}), ...(url ? { url } : {}),
        ...(arxiv || doi ? { ids: { ...(arxiv ? { arxiv } : {}), ...(doi ? { doi } : {}) } } : {}),
        ...(arxiv ? { pdfUrl: `https://arxiv.org/pdf/${arxiv}` } : {}),
        ...(value.abstractNote ? { abstract: value.abstractNote.slice(0, MAX_EXCERPT) } : {}),
        // The user's own Zotero tags; where the item came from is not a tag (an import is a way in, not a kind of item).
        ...(tags.get(row.itemID)?.length ? { tags: [...new Set(tags.get(row.itemID).map(tag => tag.trim().slice(0, 60)).filter(Boolean))].slice(0, 40) } : {}),
      }
      // The largest PDF that is on this computer (a paper with its supplement: the paper is usually the larger file… or the first).
      let best = null
      for (const attachment of byParent.get(row.itemID) ?? []) {
        const found = await located(attachment)
        if (found && (!best || found.size > best.size)) best = found
      }
      const hasPdf = (byParent.get(row.itemID) ?? []).length > 0
      out.push({ key: row.key, modified: row.dateModified, item, pdf: best?.pdf ?? null, size: best?.size ?? 0, missing: hasPdf && !best })
    }
    // A PDF dropped into Zotero on its own (no parent item): an item named after the file.
    for (const attachment of attachments.filter(row => row.parentItemID == null)) {
      const found = await located(attachment)
      if (!found) continue
      const title = (fields.get(attachment.itemID)?.title ?? path.basename(found.pdf)).replace(/\.pdf$/i, '').trim()
      out.push({ key: attachment.key, modified: attachment.dateModified, item: { kind: 'paper', title: title.slice(0, 500), authors: [] }, pdf: found.pdf, size: found.size, missing: false, loose: true })
    }
    return out
  } finally {
    db?.close()
    await fs.rm(work, { recursive: true, force: true })
  }
}
