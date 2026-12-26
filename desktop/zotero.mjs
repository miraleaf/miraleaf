import { inflateRawSync } from 'node:zlib'
import { readCapped } from './library.mjs'

/**
 * Reading a Zotero WebDAV folder (the "zotero/" folder Zotero's file sync
 * writes), for importing its PDFs into the library. Read-only: only PROPFIND
 * and GET are ever sent, so Zotero's own sync is never disturbed.
 *
 * Zotero stores each attachment as two files named by its item key:
 *   <KEY>.zip    the attachment's file(s), zipped
 *   <KEY>.prop   <properties><mtime>…</mtime><hash>md5 of the file</hash></properties>
 * Titles and authors are not in the folder (they live on zotero.org); the PDF's
 * file name, which Zotero sets to "Author - Year - Title.pdf" by default, is
 * where the importer takes them from.
 */

const MAX_ZIP = 250 * 1024 * 1024

/** "Chen et al. - 2025 - RM-R1 Reward Modeling as Reasoning.pdf" → { authors: ['Chen'], date: '2025', title: 'RM-R1 Reward Modeling as Reasoning' }. */
export function parseZoteroName(fileName) {
  const base = String(fileName).split('/').pop().replace(/\.pdf$/i, '').replace(/[_\s]+/g, ' ').trim()
  const parts = base.split(' - ')
  const yearAt = parts.findIndex((part, index) => index > 0 && index < 3 && /^(1[89]|20)\d\d$/.test(part.trim()))
  // Without a year: "Wang et al. - Title" (a creator that reads as one), else the whole name is the title.
  const creatorLike = part => /(\set al\.?|\s等)$/i.test(part) || /^\S+ (and|&|和) \S+$/.test(part)
  const titleAt = yearAt >= 0 && yearAt < parts.length - 1 ? yearAt + 1 : parts.length > 1 && creatorLike(parts[0].trim()) ? 1 : -1
  if (titleAt < 0) return { title: base, authors: [] }
  const creator = parts.slice(0, yearAt >= 0 ? yearAt : 1).join(' - ').trim()
  const authors = creator
    .replace(/\s+(et al\.?|等)$/i, '')
    .split(/\s+and\s+|\s*&\s*|\s+和\s+|、/)
    .map(name => name.trim())
    .filter(Boolean)
  return { title: parts.slice(titleAt).join(' - ').trim(), authors, ...(yearAt >= 0 ? { date: parts[yearAt].trim() } : {}), partialAuthors: /(et al\.?|等)$/i.test(creator) }
}

/** The files in a zip archive: [{ name, bytes }]. Stored and deflated entries (what Zotero writes). */
export function unzip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('not a zip archive')
  const count = buffer.readUInt16LE(end + 10)
  let at = buffer.readUInt32LE(end + 16)
  const files = []
  let remaining = MAX_ZIP
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('bad zip directory')
    const method = buffer.readUInt16LE(at + 10)
    const compressed = buffer.readUInt32LE(at + 20)
    const size = buffer.readUInt32LE(at + 24)
    const nameLength = buffer.readUInt16LE(at + 28)
    const extraLength = buffer.readUInt16LE(at + 30)
    const commentLength = buffer.readUInt16LE(at + 32)
    const local = buffer.readUInt32LE(at + 42)
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    at += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('bad zip entry')
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    const raw = buffer.subarray(start, start + compressed)
    if (size > remaining || (method === 0 && raw.length !== size)) throw new Error('invalid or oversized attachment in the zip')
    const bytes = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : null
    if (!bytes) throw new Error(`unsupported zip compression (${method})`)
    if (bytes.length !== size) throw new Error('invalid attachment size in the zip')
    remaining -= size
    files.push({ name, bytes })
  }
  return files
}

const isPdf = bytes => bytes.length > 4 && bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))

/** `fetch` uses the WebDAV limiter (desktop/webdav-limit.mjs) for pacing and retries. */
export function createZoteroReader({ fetch = globalThis.fetch, config, signal }) {
  const base = String(config.url).replace(/\/+$/, '')
  const auth = config.username ? { authorization: `Basic ${Buffer.from(`${config.username}:${config.password ?? ''}`).toString('base64')}` } : {}
  const request = (method, name, headers = {}) => fetch(`${base}/${name}`, { method, redirect: 'error', headers: { ...auth, ...headers }, signal: signal ?? AbortSignal.timeout(300_000) })

  /** The attachments in the folder: [{ key, size }], one per <KEY>.zip that has its .prop. */
  async function list() {
    const response = await request('PROPFIND', '', { depth: '1', 'content-type': 'application/xml' })
    if (response.status === 401 || response.status === 403) throw new Error(`WebDAV: sign-in refused (${response.status})`)
    if ([429, 503].includes(response.status)) throw Object.assign(new Error(`WebDAV: the server is limiting requests (${response.status}); try again later / 服务器限流，请稍后再继续`), { busy: true })
    if (!response.ok) throw new Error(`WebDAV: listing failed (${response.status})`)
    const xml = (await readCapped(response, 16 * 1024 * 1024, 'Zotero WebDAV listing exceeds 16 MB')).toString('utf8')
    const files = new Map()
    for (const [, block] of xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
      const href = block.match(/<(?:[\w-]+:)?href>([^<]+)</i)?.[1]
      if (!href) continue
      const name = decodeURIComponent(href).split('/').filter(Boolean).pop()
      const size = Number(block.match(/<(?:[\w-]+:)?getcontentlength>(\d+)</i)?.[1] ?? 0)
      const modified = block.match(/<(?:[\w-]+:)?(?:getetag|getlastmodified)>([^<]+)</i)?.[1]
      files.set(name, { size, modified })
    }
    const keys = [...files.keys()].map(name => name.match(/^([A-Z0-9]{8})\.zip$/)?.[1]).filter(key => key && files.has(`${key}.prop`))
    if (!keys.length && !files.has('lastsync.txt') && ![...files.keys()].some(name => /\.prop$/.test(name))) throw new Error('this folder does not look like a Zotero WebDAV folder (no <KEY>.zip / <KEY>.prop files)')
    return keys.sort().map(key => {
      const { size, modified } = files.get(`${key}.zip`)
      return { key, size, modified: files.get(`${key}.prop`).modified ?? modified }
    })
  }

  /**
   * What an attachment holds: `{ name, bytes }` for a PDF, `{ snapshot: html }`
   * for a saved web page (Zotero's snapshot of an arXiv abstract page carries
   * the paper's citation_* metadata), or null (a Word file, an image…).
   */
  async function readFiles(key) {
    if (!/^[A-Z0-9]{8}$/.test(key)) throw new Error('bad Zotero key')
    const response = await request('GET', `${key}.zip`)
    if ([429, 503].includes(response.status)) throw Object.assign(new Error(`WebDAV: the server is limiting requests (${response.status}); try again later / 服务器限流，请稍后再继续`), { busy: true })
    if (!response.ok) throw Object.assign(new Error(`WebDAV: ${key}.zip (${response.status})`), { status: response.status })
    if (Number(response.headers.get('content-length')) > MAX_ZIP) throw new Error('attachment larger than 250 MB')
    return unzip(await readCapped(response, MAX_ZIP, 'attachment larger than 250 MB'))
  }

  async function read(key) {
    const files = await readFiles(key)
    const largest = list => list.sort((a, b) => b.bytes.length - a.bytes.length)[0]
    const pdf = largest(files.filter(file => /\.pdf$/i.test(file.name) && isPdf(file.bytes)))
    if (pdf) return { name: pdf.name, bytes: pdf.bytes }
    const page = largest(files.filter(file => /\.x?html?$/i.test(file.name)))
    return page ? { snapshot: page.bytes.subarray(0, 400_000).toString('utf8') } : null
  }

  return { list, read, readFiles }
}
