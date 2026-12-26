import { createHash } from 'node:crypto'
import dns from 'node:dns/promises'
import { constants, createReadStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { isIP } from 'node:net'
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

/*
 * Where a download may go. The link comes from a library item, which a collaborator can write: it must not make this
 * computer probe itself or its local network. Loopback, private (RFC 1918), shared (100.64/10: CGNAT, Tailscale),
 * link-local, unique-local, multicast and documentation ranges are refused, in IPv4, IPv6 and IPv4 inside IPv6.
 * 198.18.0.0/15 is allowed: proxies in fake-IP mode (Clash, Surge) answer every name with an address from it.
 */
function ipv4Public(address) {
  const [a, b, c] = address.split('.').map(Number)
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if ((a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168)) return false
  if ((a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false
  return true
}
function ipv6Words(address) {
  let text = address.toLowerCase()
  const v4 = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number)
    text = `${text.slice(0, -v4[0].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = text.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const fill = tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill('0')
  return [...left, ...fill, ...right].map(word => parseInt(word, 16))
}
function ipv6Public(address) {
  const w = ipv6Words(address)
  if (w.length !== 8 || w.some(Number.isNaN)) return false
  const v4 = (high, low) => `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
  const zero = (from, to) => w.slice(from, to).every(word => word === 0)
  if (zero(0, 5) && w[5] === 0xffff) return ipv4Public(v4(w[6], w[7])) // IPv4-mapped
  if (zero(0, 6)) return false // ::, ::1, IPv4-compatible
  if (w[0] === 0x64 && w[1] === 0xff9b && zero(2, 6)) return ipv4Public(v4(w[6], w[7])) // NAT64
  if (w[0] === 0x2002) return ipv4Public(v4(w[1], w[2])) // 6to4
  if ((w[0] & 0xfe00) === 0xfc00 || (w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0 || (w[0] & 0xff00) === 0xff00) return false
  if ((w[0] === 0x2001 && w[1] === 0x0db8) || (w[0] === 0x100 && zero(1, 4))) return false
  return true
}
/** Whether an IP address is on the public internet (see above). Anything that is not an IP address is not. */
export function isPublicAddress(address) {
  const bare = String(address ?? '').replace(/^\[|\]$/g, '').split('%')[0]
  const kind = isIP(bare)
  return kind === 4 ? ipv4Public(bare) : kind === 6 ? ipv6Public(bare) : false
}

/**
 * The saved WebDAV password, for a configuration the page sends without one: only when it is for the server (origin)
 * and the account it was saved for. Otherwise a page could have the app send it to an address of its choosing.
 */
export function reusablePassword(saved, savedPassword, next) {
  if (!saved?.url || !savedPassword || !next?.url) return ''
  try {
    return new URL(saved.url).origin === new URL(next.url).origin && String(saved.username ?? '') === String(next.username ?? '') ? savedPassword : ''
  } catch { return '' }
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])
/** A response body, read until `limit` bytes and no further (a server that sends no length, or lies about it, is cut off). */
export async function readCapped(response, limit, message = 'PDF larger than 200 MB') {
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => {})
      throw new Error(message)
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

// `davFetch` should be the app's WebDAV limiter (desktop/webdav-limit.mjs); `fetch` is for downloads from publishers and
// must answer `redirect: 'manual'` with the redirect itself (status and Location), which the store checks and follows.
// `lookup(host)` → [{ address }] and `allowAddress(address)` decide where a download may go (tests reach a local server);
// `maxDownload` is the most a download may bring (a test makes it small).
export function createPdfStore({ root, fetch = globalThis.fetch, davFetch = fetch, webdav = () => null, lookup = host => dns.lookup(host, { all: true, verbatim: true }), allowAddress = isPublicAddress, maxDownload = MAX_PDF }) {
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

  /** Refuse a link that leads to this computer or its local network: the address its name resolves to is checked. */
  async function reachable(url) {
    const parsed = new URL(url)
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('not an http(s) URL')
    const host = parsed.hostname.replace(/^\[|\]$/g, '')
    let addresses = [host]
    if (!isIP(host)) {
      try { addresses = (await lookup(host)).map(entry => entry?.address ?? entry) } catch { throw new Error(`download failed: cannot resolve ${host}`) }
    }
    if (!addresses.length || !addresses.every(address => allowAddress(address))) throw new Error(`download refused: ${host} is this computer or its local network / 拒绝下载：链接指向本机或局域网`)
  }

  /** Download a PDF from where the item says it is (arXiv, a publisher, an author's page). Redirects are followed here, each one checked. */
  async function download(server, key, url) {
    if (!/^https?:\/\//i.test(url)) throw new Error('not an http(s) URL')
    const signal = AbortSignal.timeout(120_000)
    let target = url
    let response
    for (let hop = 0; ; hop += 1) {
      await reachable(target)
      response = await fetch(target, { redirect: 'manual', headers: { accept: 'application/pdf,*/*' }, signal })
      if (!REDIRECTS.has(response.status)) break
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => {})
      if (!location) throw new Error(`download failed: HTTP ${response.status}`)
      if (hop >= 10) throw new Error('download failed: too many redirects')
      target = new URL(location, target).toString()
    }
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`)
    const length = Number(response.headers.get('content-length'))
    if (length > maxDownload) throw new Error('PDF larger than 200 MB')
    const bytes = await readCapped(response, maxDownload)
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
    if (top.ok && /<(?:[\w-]+:)?href>[^<]*\/[A-Z0-9]{8}\.prop<\//.test(await top.text())) throw new Error('Choose a separate WebDAV folder for Miraleaf sync. Zotero folders can be imported with library_import_zotero. / 请为 Miraleaf 同步另选 WebDAV 文件夹。Zotero 文件夹可通过 library_import_zotero 导入。')
    await ensureRemote()
    await remoteList('index/')
    return true
  }

  return { status, download, importFile, put, putFile, attach, importRecord, saveImportRecord, locate, remove, rekey, sync, testWebdav, pdfPath }
}
