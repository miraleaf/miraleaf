import { createHash } from 'node:crypto'
import { constants, createReadStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * The desktop app's local PDF store for the library.
 *
 * The server only knows where a paper's PDF comes from (`pdfUrl`); the bytes
 * live here, on the user's own machine:
 *
 *   <root>/pdfs/<sha256>.pdf          content-addressed, one copy per file
 *   <root>/index/<sha1(server key)>.json   { server, key, hash, size, source, added }
 *
 * One small JSON file per entry (not one shared index) so that a folder synced
 * by iCloud Drive, Dropbox, OneDrive or 坚果云 merges cleanly between computers:
 * choosing such a folder as the root *is* the folder sync. A WebDAV server can
 * be configured instead (or as well); it holds the same two folders.
 * Miraleaf's own server never sees a PDF.
 */

export const MAX_PDF = 200 * 1024 * 1024
const isPdf = bytes => bytes.length > 4 && bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
// A temporary name of its own for every write: two writers of the same file (the same PDF for two items, two Zotero
// duplicates that are one item here) must not rename each other's half-written file. The last rename wins; contents agree.
const temp = file => `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
const entryName = (server, key) => `${createHash('sha1').update(`${String(server).replace(/\/+$/, '')}\n${key}`).digest('hex')}.json`

// `davFetch` should be the app's WebDAV limiter (desktop/webdav-limit.mjs); `fetch` is for downloads from publishers.
export function createPdfStore({ root, fetch = globalThis.fetch, davFetch = fetch, webdav = () => null }) {
  const dirs = () => ({ pdfs: path.join(root(), 'pdfs'), index: path.join(root(), 'index') })
  const ready = async () => { const { pdfs, index } = dirs(); await fs.mkdir(pdfs, { recursive: true }); await fs.mkdir(index, { recursive: true }) }
  const pdfPath = hash => path.join(dirs().pdfs, `${String(hash).replace(/[^a-f0-9]/g, '')}.pdf`)

  async function readEntry(server, key) {
    try { return JSON.parse(await fs.readFile(path.join(dirs().index, entryName(server, key)), 'utf8')) } catch { return null }
  }

  async function writeEntry(entry) {
    await ready()
    const file = path.join(dirs().index, entryName(entry.server, entry.key))
    const scratch = temp(file)
    await fs.writeFile(scratch, JSON.stringify(entry))
    await fs.rename(scratch, file)
  }

  /** Which of these items have a PDF here: `{ [key]: { hash, size, source } | null }`. */
  async function status(server, keys) {
    const out = {}
    for (const key of keys.slice(0, 5000)) {
      const entry = await readEntry(server, key)
      out[key] = entry && existsSync(pdfPath(entry.hash)) ? { hash: entry.hash, size: entry.size, source: entry.source } : null
    }
    return out
  }

  /** Keep a PDF's bytes in the content-addressed store (no entry yet): `{ hash, size }`. */
  async function put(bytes) {
    if (!isPdf(bytes)) throw new Error('not a PDF / 不是 PDF 文件')
    if (bytes.length > MAX_PDF) throw new Error('PDF larger than 200 MB')
    await ready()
    const hash = sha256(bytes)
    const file = pdfPath(hash)
    if (!existsSync(file)) {
      const scratch = temp(file)
      await fs.writeFile(scratch, bytes)
      await fs.rename(scratch, file)
    }
    return { hash, size: bytes.length }
  }

  /**
   * Keep a PDF file from elsewhere on this computer (Zotero's storage): hashed
   * as it is read, then cloned into the store — copy-on-write where the disk
   * supports it (APFS, Btrfs, ReFS), so the store takes no extra space.
   */
  async function putFile(file) {
    const head = Buffer.alloc(1024)
    const handle = await fs.open(file, 'r')
    try { await handle.read(head, 0, 1024, 0) } finally { await handle.close() }
    if (!isPdf(head)) throw new Error('not a PDF / 不是 PDF 文件')
    const { size } = await fs.stat(file)
    if (size > MAX_PDF) throw new Error('PDF larger than 200 MB')
    const digest = createHash('sha256')
    for await (const chunk of createReadStream(file)) digest.update(chunk)
    const hash = digest.digest('hex')
    await ready()
    const target = pdfPath(hash)
    if (!existsSync(target)) {
      const scratch = temp(target)
      await fs.copyFile(file, scratch, constants.COPYFILE_FICLONE)
      await fs.rename(scratch, target)
    }
    return { hash, size }
  }

  /**
   * Point an item at a PDF already in the store. `push: false` leaves the
   * WebDAV upload to the next sync (a bulk import makes one sync, not
   * hundreds of separate uploads).
   */
  async function attach(server, key, hash, source, { push: upload = true } = {}) {
    if (!/^[a-f0-9]{64}$/.test(String(hash)) || !existsSync(pdfPath(hash))) throw new Error('no such PDF in the store')
    const size = (await fs.stat(pdfPath(hash))).size
    const entry = { server: String(server).replace(/\/+$/, ''), key, hash, size, source, added: new Date().toISOString() }
    await writeEntry(entry)
    if (upload && webdav()) await push(entry).catch(() => {}) // the next sync retries
    return entry
  }

  async function store(server, key, bytes, source) {
    const { hash } = await put(bytes)
    return attach(server, key, hash, source)
  }

  /**
   * What an earlier import from `source` (a Zotero folder's URL) brought in,
   * so running it again downloads only what is new: `{ [id]: { size, hash, name } }`.
   */
  const recordPath = source => path.join(root(), 'imports', `${createHash('sha1').update(String(source)).digest('hex')}.json`)
  async function importRecord(source) {
    try { return JSON.parse(await fs.readFile(recordPath(source), 'utf8')) } catch { return {} }
  }
  async function saveImportRecord(source, record) {
    await fs.mkdir(path.dirname(recordPath(source)), { recursive: true })
    const scratch = temp(recordPath(source))
    await fs.writeFile(scratch, JSON.stringify(record))
    await fs.rename(scratch, recordPath(source))
  }

  /** Download a PDF from where the item says it is (arXiv, a publisher, an author's page). */
  async function download(server, key, url) {
    if (!/^https?:\/\//i.test(url)) throw new Error('not an http(s) URL')
    const response = await fetch(url, { redirect: 'follow', headers: { accept: 'application/pdf,*/*' }, signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`)
    const length = Number(response.headers.get('content-length'))
    if (length > MAX_PDF) throw new Error('PDF larger than 200 MB')
    const bytes = Buffer.from(await response.arrayBuffer())
    // Paywalls answer with an HTML sign-in page instead of the PDF.
    if (!isPdf(bytes)) throw new Error('the link did not return a PDF (it may need a sign-in in your browser) / 链接返回的不是 PDF（可能需要在浏览器中登录），请下载后手动导入')
    return store(server, key, bytes, url)
  }

  async function importFile(server, key, filePath) {
    return store(server, key, await fs.readFile(filePath), `file:${path.basename(filePath)}`)
  }

  /** The local file for an item; fetched from WebDAV first when only the remote copy exists. */
  async function locate(server, key) {
    let entry = await readEntry(server, key)
    if (!entry && webdav()) entry = await pullEntry(entryName(server, key)).catch(() => null)
    if (!entry) return null
    if (!existsSync(pdfPath(entry.hash)) && webdav()) await pullPdf(entry.hash).catch(() => {})
    return existsSync(pdfPath(entry.hash)) ? { ...entry, file: pdfPath(entry.hash) } : null
  }

  async function remove(server, key) {
    await fs.rm(path.join(dirs().index, entryName(server, key)), { force: true })
    // The PDF itself stays while another entry (the same file for another source) still points at it.
  }

  /**
   * An item's identity changed on the server (its title was edited and it has
   * no DOI, arXiv id or link; or a DOI was learned): the PDF filed under the
   * old identity is filed under the new one. An entry already there is kept.
   * Returns whether there was a PDF to move.
   */
  async function rekey(server, from, to) {
    if (from === to) return false
    const entry = await readEntry(server, from)
    if (!entry) return false
    if (!(await readEntry(server, to))) {
      const moved = { ...entry, key: to }
      await writeEntry(moved)
      if (webdav()) await push(moved).catch(() => {}) // the next sync retries
    }
    await remove(server, from)
    return true
  }

  /* ------------------------------ WebDAV ------------------------------ */

  function dav(method, name, { body, headers = {} } = {}) {
    const config = webdav()
    const base = config.url.replace(/\/+$/, '')
    const auth = config.username ? { authorization: `Basic ${Buffer.from(`${config.username}:${config.password ?? ''}`).toString('base64')}` } : {}
    return davFetch(`${base}/${name}`, { method, body, headers: { ...auth, ...headers }, signal: AbortSignal.timeout(300_000) })
  }

  // The three folders are made once per WebDAV address (each check is three requests, and providers count requests).
  let ensuredFor = null
  async function ensureRemote() {
    if (ensuredFor === webdav().url) return
    for (const folder of ['', 'pdfs/', 'index/']) {
      const response = await dav('MKCOL', folder)
      // 201 made, 405 already there; anything else means the server or the credentials are wrong.
      if (![201, 405, 301].includes(response.status) && !(folder === '' && response.ok)) {
        if (response.status === 401 || response.status === 403) throw new Error(`WebDAV: sign-in refused (${response.status})`)
        if (folder !== '') throw new Error(`WebDAV: cannot create ${folder} (${response.status})`)
      }
    }
    ensuredFor = webdav().url
  }

  async function remoteList(folder) {
    const response = await dav('PROPFIND', folder, { headers: { depth: '1', 'content-type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>' })
    if (response.status === 404) return []
    if (!response.ok) throw new Error(`WebDAV: listing ${folder} failed (${response.status})`)
    const xml = await response.text()
    return [...xml.matchAll(/<(?:[\w-]+:)?href>([^<]+)<\/(?:[\w-]+:)?href>/gi)].map(match => decodeURIComponent(match[1]).split('/').filter(Boolean).pop()).filter(name => name && /\.(json|pdf)$/.test(name))
  }

  async function push(entry, { ensured = false } = {}) {
    if (!ensured) await ensureRemote()
    const response = await dav('PUT', `pdfs/${entry.hash}.pdf`, { body: await fs.readFile(pdfPath(entry.hash)), headers: { 'content-type': 'application/pdf' } })
    if (!response.ok) throw new Error(`WebDAV: upload failed (${response.status})`)
    const index = await dav('PUT', `index/${entryName(entry.server, entry.key)}`, { body: JSON.stringify(entry), headers: { 'content-type': 'application/json' } })
    if (!index.ok) throw new Error(`WebDAV: upload failed (${index.status})`)
  }

  async function pullEntry(name) {
    const response = await dav('GET', `index/${name}`)
    if (!response.ok) return null
    const entry = JSON.parse(await response.text())
    if (!/^[a-f0-9]{64}$/.test(entry.hash ?? '')) return null
    await writeEntry(entry)
    return entry
  }

  async function pullPdf(hash) {
    const response = await dav('GET', `pdfs/${hash}.pdf`)
    if (!response.ok) throw new Error(`WebDAV: download failed (${response.status})`)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (sha256(bytes) !== hash) throw new Error('WebDAV: the file does not match its name')
    await ready()
    await fs.writeFile(pdfPath(hash), bytes)
  }

  /** Two-way WebDAV sync: what only this computer has goes up, what only the server has comes down. */
  async function sync() {
    if (!webdav()) return { pushed: 0, pulled: 0, configured: false }
    await ready()
    await ensureRemote()
    const remoteIndex = new Set(await remoteList('index/'))
    const remotePdfs = new Set(await remoteList('pdfs/'))
    const localIndex = (await fs.readdir(dirs().index)).filter(name => name.endsWith('.json'))
    let pushed = 0
    let pulled = 0
    for (const name of localIndex) {
      const entry = JSON.parse(await fs.readFile(path.join(dirs().index, name), 'utf8'))
      if (remoteIndex.has(name) && remotePdfs.has(`${entry.hash}.pdf`)) continue
      if (!existsSync(pdfPath(entry.hash))) continue
      await push(entry, { ensured: true })
      pushed += 1
    }
    for (const name of remoteIndex) {
      if (localIndex.includes(name)) continue
      const entry = await pullEntry(name)
      if (entry && !existsSync(pdfPath(entry.hash))) await pullPdf(entry.hash)
      if (entry) pulled += 1
    }
    return { pushed, pulled, configured: true }
  }

  /** Check a WebDAV configuration before saving it. */
  async function testWebdav() {
    ensuredFor = null
    // Zotero's own sync folder is not a place for ours: its PDFs are imported, not synced into.
    const top = await dav('PROPFIND', '', { headers: { depth: '1' } })
    if (top.status === 401 || top.status === 403) throw new Error(`WebDAV: sign-in refused (${top.status})`)
    if (top.ok && /<(?:[\w-]+:)?href>[^<]*\/[A-Z0-9]{8}\.prop<\//.test(await top.text())) throw new Error('WebDAV: this is a Zotero folder — choose another folder for Miraleaf, and use "Import from Zotero" for its PDFs / 这是 Zotero 的文件夹，请为 Miraleaf 另选文件夹，并用"从 Zotero 导入"导入其中的 PDF')
    await ensureRemote()
    await remoteList('index/')
    return true
  }

  return { status, download, importFile, put, putFile, attach, importRecord, saveImportRecord, locate, remove, rekey, sync, testWebdav, pdfPath }
}
