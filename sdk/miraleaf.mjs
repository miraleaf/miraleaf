#!/usr/bin/env node
/**
 * Miraleaf SDK: one file, no dependencies (Node >= 18).
 *
 * A library, a command line and a stdio MCP server for working on a Miraleaf
 * project from outside: read the paper, search it, comment, propose edits and
 * look at what is pending. An edit is a proposal that a person accepts in
 * Miraleaf; the call answers with the change as a git diff.
 *
 *   import { Miraleaf } from './miraleaf.mjs'
 *   const paper = new Miraleaf({ url, token }).project(projectId)
 *   const { diff } = await paper.edit('sections/method.tex', { edits: [{ oldText, newText }], rationale: 'why' })
 *
 *   node miraleaf.mjs read sections/method.tex
 *   node miraleaf.mjs mcp          # stdio MCP server for Claude Code, Codex, …
 *
 * On a server without a model of its own, what the user asks "the agent" in
 * Miraleaf waits for this client: `paper.nextRequest()` hands over the next
 * one, `paper.finishRequest()` answers it in their agent panel (`requests`,
 * `take`, `done` on the command line).
 *
 * The library — the papers the user saved — is searched, cited and kept in
 * order the same way (miraleaf.library, `library …`). The text inside the
 * PDFs never leaves this computer: it is read from the desktop app's PDF
 * folder here (miraleaf.library.local), with pdfjs-dist if it is installed
 * next to this file, else with pdftotext.
 *
 * Address, token and project come from the options or from MIRALEAF_URL,
 * MIRALEAF_TOKEN and MIRALEAF_PROJECT. Create the token under Account →
 * Access tokens with scope `agent` (read, comment, propose) or `full` (also
 * accept and reject).
 */
import { createHash } from 'node:crypto'
import { constants as fsConstants, existsSync, readFileSync, realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export class MiraleafError extends Error {
  constructor(message, status, code) {
    super(message)
    this.name = 'MiraleafError'
    this.status = status
    this.code = code
  }
}

const env = typeof process === 'undefined' ? {} : { ...process.env }
// Settings were named SUPERLEAF_* before the rename to Miraleaf; an old name still counts.
for (const [name, value] of Object.entries(env)) if (name.startsWith('SUPERLEAF_')) env[`MIRALEAF_${name.slice(10)}`] ??= value
const drop = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))

export class Miraleaf {
  constructor({ url = env.MIRALEAF_URL, token = env.MIRALEAF_TOKEN, project = env.MIRALEAF_PROJECT, libraryDir, fetch = globalThis.fetch } = {}) {
    if (!url) throw new MiraleafError('no server address: pass { url } or set MIRALEAF_URL')
    if (!token) throw new MiraleafError('no access token: pass { token } or set MIRALEAF_TOKEN')
    this.url = String(url).replace(/\/+$/, '')
    this.token = token
    this.defaultProject = project || null
    this.libraryDir = libraryDir
    this.fetch = fetch
  }

  get headers() {
    return { authorization: `Bearer ${this.token}` }
  }

  async request(method, path, body) {
    let response
    try {
      response = await this.fetch(this.url + path, {
        method,
        headers: { ...this.headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch (error) {
      throw new MiraleafError(`cannot reach ${this.url}: ${error.cause?.message ?? error.message}`)
    }
    const text = await response.text()
    let data
    try { data = text ? JSON.parse(text) : null } catch { data = null }
    if (!response.ok) throw new MiraleafError(data?.error ?? `HTTP ${response.status}`, response.status, data?.code)
    return data
  }

  /** Who the token acts for, its scope, and the project it is bound to (or null). */
  whoami() { return this.request('GET', '/api/sdk') }

  /** How to work with the tools: the rules and the list of playbooks, or one playbook by topic (polish, comments, cite, review, revise, submit, library, read, requests). */
  // Asked in the project when there is one: its own plugins count too.
  guide(topic, { project = this.defaultProject } = {}) { return this.request('POST', project ? `/api/sdk/projects/${encodeURIComponent(project)}/tools/guide` : '/api/sdk/tools/guide', drop({ topic })) }

  /* Agent plugins: playbooks and rules of the person's own, laid over the official ones for every agent of theirs. */
  /**
   * The plugins composed for this person's agents: `{ official, server, plugins, project? }` — the official one, the server's,
   * their own, and (with a project: given, the default one, or the token's) the project's.
   */
  plugins({ project = this.defaultProject } = {}) { return this.request('GET', `/api/sdk/plugins${project ? `?project=${encodeURIComponent(project)}` : ''}`) }
  /** The composition in force, each playbook, venue, reviewer and rule with the layer and plugin it came from. */
  resolvePlugins({ project = this.defaultProject } = {}) { return this.request('GET', `/api/sdk/plugins/resolved${project ? `?project=${encodeURIComponent(project)}` : ''}`) }
  /** One plugin in full, by id or by name ("official" for the official one): its texts, and `files`, the same as a folder. */
  async plugin(nameOrId, { project = this.defaultProject } = {}) {
    if (['official', 'miraleaf'].includes(nameOrId)) return this.request('GET', '/api/sdk/plugins/official')
    const all = await this.plugins({ project })
    const found = [...(all.project?.plugins ?? []), ...all.plugins, ...all.server].find(entry => entry.id === nameOrId || entry.name === nameOrId)
    if (!found) throw new MiraleafError(`no plugin "${nameOrId}"`)
    return this.request('GET', `/api/sdk/plugins/${encodeURIComponent(found.id)}`)
  }
  /**
   * Import a plugin: `{ files: [{ path, text }] }` (a plugin folder as read from disk), or its fields
   * (`{ name, rules, playbooks: [{ name, when, body }] }`). `{ project }`: into that project, for all its members
   * (editor role). One of the same name is replaced. Needs a token of scope full.
   */
  importPlugin(plugin, { project } = {}) { return this.request('POST', '/api/sdk/plugins', { ...plugin, ...(project ? { project } : {}) }) }
  async enablePlugin(nameOrId, enabled = true, options) { return this.request('PATCH', `/api/sdk/plugins/${encodeURIComponent((await this.plugin(nameOrId, options)).id)}`, { enabled }) }
  async removePlugin(nameOrId, options) { return this.request('DELETE', `/api/sdk/plugins/${encodeURIComponent((await this.plugin(nameOrId, options)).id)}`) }

  /** The projects this token can work on: id, name, main file, role. */
  projects() { return this.request('GET', '/api/sdk/projects') }

  /** One project. Without an id: the default project, or the one the token is bound to. */
  project(id = this.defaultProject) { return new Project(this, id) }

  /** The library: what the user saved, on the server; `library.local` is the PDFs on this computer. */
  get library() { return this.libraryClient ??= new Library(this) }
}

export class Project {
  constructor(client, id) {
    this.client = client
    this.projectId = id || null
  }

  async id() {
    if (!this.projectId) this.projectId = (await this.client.whoami()).projectId
    if (!this.projectId) throw new MiraleafError('no project: pass a project id, set MIRALEAF_PROJECT, or use a token bound to one project')
    return this.projectId
  }

  /** The address of this project's MCP endpoint (Streamable HTTP, Bearer token). */
  async mcpUrl() { return `${this.client.url}/api/sdk/projects/${await this.id()}/mcp` }

  /** The tools this token can call here, as MCP tool definitions. */
  async tools() { return this.client.request('GET', `/api/sdk/projects/${await this.id()}/tools`) }

  /** Call any tool by name with its arguments as documented by tools(). */
  async call(tool, args = {}) { return this.client.request('POST', `/api/sdk/projects/${await this.id()}/tools/${encodeURIComponent(tool)}`, drop(args)) }

  /* reading */
  overview() { return this.call('project_overview') }
  read(path, { startLine, endLine } = {}) { return this.call('read_file', { path, start_line: startLine, end_line: endLine }) }
  /** The whole file as it is, without line numbers (what `edit` with `content` replaces). */
  async text(path) {
    const lines = []
    for (let from = 1, total = 1; from <= total;) {
      const page = await this.read(path, { startLine: from })
      // Each line arrives as "<number><tab><line>".
      for (const line of page.content.split('\n')) lines.push(line.slice(line.indexOf('\t') + 1))
      total = page.totalLines
      from = page.to + 1
    }
    return lines.join('\n')
  }
  search(query, { regex, pathPrefix } = {}) { return this.call('search_project', { query, regex, path_prefix: pathPrefix }) }
  userContext() { return this.call('get_user_context') }

  /* editing: proposals, answered as git diffs */
  edit(path, { edits, content, rationale = '', commentId } = {}) {
    return this.call('propose_edit', {
      path, rationale, content, comment_id: commentId,
      edits: edits?.map(edit => ({ old_text: edit.oldText ?? edit.old_text, new_text: edit.newText ?? edit.new_text })),
    })
  }
  createFile(path, content, { rationale = '' } = {}) { return this.call('create_file', { path, content, rationale }) }

  /* browsing edits */
  proposals({ path } = {}) { return this.call('list_proposals', { path }) }
  diff({ proposalId, versionId, path } = {}) { return this.call('get_diff', { proposal_id: proposalId, version_id: versionId, path }) }
  versions() { return this.call('list_versions') }
  accept(proposalId, { hunk } = {}) { return this.call('accept_proposal', { proposal_id: proposalId, hunk }) }
  reject(proposalId, { hunk } = {}) { return this.call('reject_proposal', { proposal_id: proposalId, hunk }) }

  /* comments */
  comments({ includeResolved } = {}) { return this.call('list_comments', { include_resolved: includeResolved }) }
  comment(path, { quote, text }) { return this.call('add_comment', { path, quote, text }) }
  reply(commentId, text, { resolve } = {}) { return this.call('reply_comment', { comment_id: commentId, text, resolve }) }

  /**
   * Cite library items here: the key the bibliography already has, or a proposed BibTeX entry; with `path` and
   * `after` (the words the citation follows) the \\cite itself is proposed at that place. Answers with a git diff.
   */
  /** `pages`: the page or pages cited, for one item ("42", "33-35") — a book is cited to the page: \cite[pp.~33--35]{key}. */
  cite(itemIds, { path, after, command, pages } = {}) { return this.call('cite', { item_ids: [].concat(itemIds), path, after, command, pages }) }

  /* a simulated peer review, played by the caller */
  startReview({ venue, language, reviewers, note } = {}) { return this.call('review_start', { venue, language, reviewers, note }) }
  review(roundId) { return this.call('get_review', { round_id: roundId }) }
  reviewComment(roundId, reviewer, comment) { return this.call('review_comment', { round_id: roundId, reviewer, ...comment }) }
  submitReview(roundId, reviewer, review) { return this.call('submit_review', { round_id: roundId, reviewer, ...review }) }

  /* what the user asked "the agent" in Miraleaf, on a server without a model: the caller is that agent */
  /** Requests that wait for you, oldest first, and those you took and did not close. `wait`: seconds (up to 25) to hold the call until one arrives. */
  requests({ wait } = {}) { return this.call('list_requests', { wait }) }
  /** Take a request (the oldest waiting one without an id): what was asked, what the user had selected, the thread or round it is about, how to proceed. */
  takeRequest(requestId) { return this.call('take_request', { request_id: requestId }) }
  /** Write into the user's agent panel while working on a request; `progress`: a short note on what you are doing. */
  replyRequest(requestId, text, { progress } = {}) { return this.call('reply_request', { request_id: requestId, text, progress }) }
  /** Close a request with your answer; `failed`: closed as not done, `text` says why. */
  finishRequest(requestId, { text, failed } = {}) { return this.call('finish_request', { request_id: requestId, text, failed }) }
  /** Wait for the next request and take it. Null when none came within `timeoutMs` (default: wait until one does). */
  async nextRequest({ timeoutMs = Infinity } = {}) {
    const until = Date.now() + timeoutMs
    for (;;) {
      const left = Math.max(0, (until - Date.now()) / 1000)
      const { requests } = await this.requests({ wait: Math.min(25, left) })
      const next = requests.find(request => request.status === 'waiting')
      if (next) {
        // Another session of the same agent may have been quicker.
        try { return await this.takeRequest(next.requestId) } catch (error) { if (error.status !== 409 && error.status !== 404) throw error }
      } else if (Date.now() >= until) return null
    }
  }

  /* the rest of the agent's tools */
  compile() { return this.call('compile_project') }
  lookupReference({ query, arxiv, doi }) { return this.call('lookup_reference', { query, arxiv, doi }) }
}

/* ------------------------------ library ------------------------------ */

export class Library {
  constructor(client) {
    this.client = client
    /** The PDFs on this computer (the desktop app's folder), and the text read from them. */
    this.local = new LocalLibrary(this, { dir: client.libraryDir })
  }

  /** Any library tool by name. */
  call(tool, args = {}) { return this.client.request('POST', `/api/sdk/tools/${encodeURIComponent(tool)}`, drop(args)) }

  collections() { return this.call('library_collections') }
  /**
   * Find saved items: by their metadata, notes and highlights on the server and, when the PDFs are on this computer,
   * by the text inside them (`fulltext`: pages with the passage). `fulltext: false` asks the server only.
   */
  async search(query = '', { collectionId, kind, tag, limit, fulltext } = {}) {
    const found = await this.call('library_search', { query, collection_id: collectionId, kind, tag, limit })
    if (fulltext === false || !query.trim()) return found
    try {
      return { ...found, fulltext: await this.local.search(query, { limit }) }
    } catch (error) {
      if (fulltext) throw error
      return { ...found, fulltext: { papers: [], unavailable: error.message } }
    }
  }
  item(id) { return this.call('library_item', { item_id: id }) }
  /** Save a source: `{ arxiv }` or `{ doi }` (metadata is looked up), `{ url }`, or the fields themselves. */
  add({ collectionId, fileName, firstPage, ...source } = {}) { return this.call('library_add', { ...source, collection_id: collectionId, file_name: fileName, first_page: firstPage }) }
  async update(id, { citeKey, addTags, removeTags, appendNote, ...fields } = {}) {
    const result = await this.call('library_update', { item_id: id, ...fields, cite_key: citeKey, add_tags: addTags, remove_tags: removeTags, append_note: appendNote })
    // The item's identity changed (a new title, a DOI learned): its PDF here is filed under the identity and moves with it.
    if (result.previousKey) await this.local.rekey(result.previousKey, result.item.key).catch(() => {})
    return result
  }
  createCollection(name) { return this.call('library_create_collection', { name }) }
  copy(id, collectionId) { return this.call('library_copy', { item_id: id, collection_id: collectionId }) }
  remove(id) { return this.call('library_remove', { item_id: id }) }
  /** Relate two items, or an item and a concept: `to` is an item id or `{ concept: name, type, family }`. */
  link(from, to, kind, { remove } = {}) { return this.call('library_link', { from, kind, remove, ...(typeof to === 'string' ? { to } : { concept: { name: to.concept, type: to.type, family: to.family } }) }) }
  setReferences(id, { pages, references }) { return this.call('library_set_references', { item_id: id, pages, references }) }
  /**
   * Where a paper held as a preprint was published, read at the venue's own record; `apply` makes the item that version
   * (its citation key and arXiv id stay). `again` asks the services anew.
   */
  async published(id, { apply, again } = {}) {
    const result = await this.call('library_published', { item_id: id, apply, again })
    // Its identity is its DOI now: the PDF kept here follows.
    if (result.previousKey && result.item?.key) await this.local.rekey(result.previousKey, result.item.key).catch(() => {})
    return result
  }
  /** Who cites whom, what they share, and what the collection cites most without holding it. */
  network(collectionId, { limit } = {}) { return this.call('library_network', { collection_id: collectionId, limit }) }
  annotate(id, { page, text, note }) { return this.call('library_annotate', { item_id: id, page, text, note }) }
  aspects({ collectionId, itemId } = {}) { return this.call('library_aspects', { collection_id: collectionId, item_id: itemId }) }
  applyExtraction(id, { answers, concepts, links, pages } = {}) { return this.call('library_apply_extraction', { item_id: id, answers, concepts, links, pages }) }
}

/** Where the desktop app keeps its data on this system. */
function desktopData() {
  if (env.MIRALEAF_DESKTOP_DATA) return path.resolve(env.MIRALEAF_DESKTOP_DATA)
  const home = os.homedir()
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Miraleaf')
  if (process.platform === 'win32') return path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Miraleaf')
  return path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'Miraleaf')
}

/** The library's PDF folder: the one given, MIRALEAF_LIBRARY_DIR, the folder chosen in the desktop app, or its default. */
function libraryFolder(given) {
  if (given ?? env.MIRALEAF_LIBRARY_DIR) return path.resolve(given ?? env.MIRALEAF_LIBRARY_DIR)
  const data = desktopData()
  try {
    const chosen = JSON.parse(readFileSync(path.join(data, 'settings.json'), 'utf8')).libraryDir
    if (chosen) return chosen
  } catch { /* no desktop app here, or default settings */ }
  return path.join(data, 'library')
}

let extractor
/** How PDFs are read here: pdfjs-dist when it is installed (what Miraleaf's reader uses), else pdftotext. */
function pdfExtractor() { return extractor ??= findExtractor() }
async function findExtractor() {
  const want = env.MIRALEAF_PDF_TEXT
  if (want !== 'pdftotext') {
    const { createRequire } = await import('node:module')
    for (const from of [import.meta.url, pathToFileURL(path.join(process.cwd(), 'miraleaf.mjs')).href]) {
      let file
      try { file = createRequire(from).resolve('pdfjs-dist/legacy/build/pdf.mjs') } catch { continue }
      // pdf.js prints its warnings with console.log, and standard output may be the MCP channel.
      const log = console.log
      console.log = (...args) => { if (!String(args[0]).startsWith('Warning:')) log(...args) }
      const pdfjs = await import(pathToFileURL(file).href)
      return {
        name: 'pdfjs',
        async pages(pdf) {
          // The loading task is what is destroyed (pdf.js 6 has no destroy() on the document).
          const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(pdf)), verbosity: 0, useSystemFonts: true, isEvalSupported: false })
          try {
            const doc = await task.promise
            const pages = []
            for (let number = 1; number <= doc.numPages; number += 1) {
              const content = await (await doc.getPage(number)).getTextContent()
              pages.push(content.items.map(entry => entry.str + (entry.hasEOL ? '\n' : '')).join(''))
            }
            return pages
          } finally { await task.destroy() }
        },
      }
    }
    if (want === 'pdfjs') throw new MiraleafError('pdfjs-dist is not installed next to miraleaf.mjs or in the working directory')
  }
  const { execFile } = await import('node:child_process')
  const run = args => new Promise((resolve, reject) => execFile('pdftotext', args, { maxBuffer: 512 * 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout)))
  try { await run(['-v']) } catch (error) {
    if (error.code === 'ENOENT') throw new MiraleafError('reading PDFs needs pdfjs-dist (npm install pdfjs-dist next to miraleaf.mjs) or pdftotext (poppler) on the PATH')
  }
  return {
    name: 'pdftotext',
    async pages(pdf) {
      const pages = (await run(['-enc', 'UTF-8', pdf, '-'])).split('\f')
      if (pages.length > 1 && !pages.at(-1).trim()) pages.pop()
      return pages
    },
  }
}

const REFERENCES_HEADING = /^[ \t]*(\d+\.?[ \t]*)?(references|bibliography|参考文献)[ \t]*$/im
// "Appendix …", "A Training details" — and, as pdftotext lays it out, the letter on a line of its own above the title.
const APPENDIX_HEADING = /^[ \t]*(appendix|appendices|supplementary( material)?|附录)\b|^[ \t]*[A-H](\.\d+)?(?:[ \t]+|[ \t]*\n\s*)[A-Z][a-z][A-Za-z-]*([ \t]+[A-Za-z-]+){0,8}[ \t]*$/m
const isPdf = bytes => bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))

/** Where a paper's reference list is: from its heading to the heading of an appendix after it (or the end), each as [page index, offset]. */
function referenceSpan(pages) {
  const from = pages.findIndex(page => REFERENCES_HEADING.test(page))
  if (from < 0) return null
  const start = pages[from].search(REFERENCES_HEADING)
  for (let index = from; index < pages.length; index += 1) {
    const skip = index === from ? start + 12 : 0
    const at = pages[index].slice(skip).search(APPENDIX_HEADING)
    if (at >= 0) return { start: [from, start], end: [index, skip + at] }
  }
  return { start: [from, start], end: [pages.length, 0] }
}
const before = ([page, offset], [otherPage, otherOffset]) => page < otherPage || (page === otherPage && offset < otherOffset)

/** A page as it is searched: ligatures and width forms unified, words broken across lines joined. */
const searchable = page => String(page).normalize('NFKC').replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')

/**
 * The library's PDFs on this computer: the folder the desktop app keeps
 * (`pdfs/<sha256>.pdf`, `index/<entry>.json` saying which item a PDF belongs
 * to) plus `text/<sha256>.json`, the text read from each PDF, written here.
 * Nothing in it is uploaded; only the pages a call needs are sent (a first
 * page to identify a PDF, the reference pages to parse a reference list).
 */
export class LocalLibrary {
  constructor(library, { dir } = {}) {
    this.library = library
    this.given = dir
    this.texts = new Map()
  }

  get server() { return new URL(this.library.client.url).origin }
  get dir() { return libraryFolder(this.given) }
  pdfPath(hash) { return path.join(this.dir, 'pdfs', `${hash}.pdf`) }
  entryPath(key) { return path.join(this.dir, 'index', `${createHash('sha1').update(`${this.server}\n${key}`).digest('hex')}.json`) }
  textPath(hash) { return path.join(this.dir, 'text', `${hash}.json`) }

  /** The PDFs here that belong to items of this server: [{ key, hash, size, source, added, file }]. */
  async entries() {
    let names
    try { names = await fs.readdir(path.join(this.dir, 'index')) } catch { return [] }
    const out = []
    for (const name of names.filter(name => name.endsWith('.json'))) {
      try {
        const entry = JSON.parse(await fs.readFile(path.join(this.dir, 'index', name), 'utf8'))
        if (String(entry.server).replace(/\/+$/, '') === this.server && /^[a-f0-9]{64}$/.test(entry.hash ?? '') && existsSync(this.pdfPath(entry.hash))) out.push({ ...entry, file: this.pdfPath(entry.hash) })
      } catch { /* a file a sync has not finished writing */ }
    }
    return out
  }

  /** The PDF of an item (an item, its id or its key), or null when it is not on this computer. */
  async pdf(item) {
    const key = typeof item === 'string' ? (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(item) ? (await this.library.item(item)).key : item) : item.key
    try {
      const entry = JSON.parse(await fs.readFile(this.entryPath(key), 'utf8'))
      return existsSync(this.pdfPath(entry.hash)) ? { ...entry, file: this.pdfPath(entry.hash) } : null
    } catch { return null }
  }

  /** File the PDF of an item under the item's new identity. */
  async rekey(from, to) {
    let entry
    try { entry = JSON.parse(await fs.readFile(this.entryPath(from), 'utf8')) } catch { return false }
    if (!existsSync(this.entryPath(to))) {
      const scratch = `${this.entryPath(to)}.${process.pid}.tmp`
      await fs.writeFile(scratch, JSON.stringify({ ...entry, key: to }))
      await fs.rename(scratch, this.entryPath(to))
    }
    await fs.rm(this.entryPath(from), { force: true })
    return true
  }

  /** The text of a PDF in the store, page by page; read once and kept in `text/`. */
  async pages(hash) {
    if (this.texts.has(hash)) return this.texts.get(hash)
    let pages
    try { pages = JSON.parse(await fs.readFile(this.textPath(hash), 'utf8')).pages } catch {
      const reader = await pdfExtractor()
      pages = await reader.pages(this.pdfPath(hash))
      await fs.mkdir(path.dirname(this.textPath(hash)), { recursive: true })
      const scratch = `${this.textPath(hash)}.${process.pid}.tmp`
      await fs.writeFile(scratch, JSON.stringify({ extractor: reader.name, pages }))
      await fs.rename(scratch, this.textPath(hash))
    }
    this.texts.set(hash, pages)
    return pages
  }

  /** An item's text: `{ file, pages }`, or null when its PDF is not here. */
  async text(item) {
    const entry = await this.pdf(item)
    return entry ? { file: entry.file, hash: entry.hash, pages: await this.pages(entry.hash) } : null
  }

  /** The server's items for the PDFs here, by key. */
  async items(keys) {
    const out = new Map()
    for (let at = 0; at < keys.length; at += 400) {
      const { items } = await this.library.call('library_search', { keys: keys.slice(at, at + 400), limit: 500 })
      for (const item of items) if (!out.has(item.key)) out.set(item.key, item)
    }
    return out
  }

  /**
   * Read the PDFs that have not been read yet (their text is what search looks
   * in) and, for papers whose reference list the server does not have, send the
   * reference pages to be parsed: that is what joins the papers into a network.
   * `budgetMs` stops early and says how much is left; call again to go on.
   */
  async index({ references = true, budgetMs = Infinity, onProgress = () => {} } = {}) {
    const started = Date.now()
    const over = () => Date.now() - started > budgetMs
    const entries = await this.entries()
    const hashes = [...new Set(entries.map(entry => entry.hash))]
    const failed = []
    let read = 0
    let remaining = 0
    for (const hash of hashes) {
      if (this.texts.has(hash) || existsSync(this.textPath(hash))) continue
      if (over()) { remaining += 1; continue }
      try { await this.pages(hash); read += 1; onProgress({ read, of: hashes.length }) } catch (error) {
        if (error instanceof MiraleafError) throw error
        failed.push({ file: this.pdfPath(hash), error: error.message })
        // An unreadable PDF is not tried again at every run.
        await fs.mkdir(path.dirname(this.textPath(hash)), { recursive: true })
        await fs.writeFile(this.textPath(hash), JSON.stringify({ error: error.message, pages: [] }))
      }
    }
    let referenceLists = 0
    let listsRemaining = 0
    if (references && entries.length) {
      const items = await this.items(entries.map(entry => entry.key))
      for (const entry of entries) {
        const item = items.get(entry.key)
        // `references` is absent until a list was stored (0: looked for, none found).
        if (!item || item.kind !== 'paper' || item.references !== undefined) continue
        if (over()) { listsRemaining += 1; continue }
        const pages = await this.pages(entry.hash).catch(() => [])
        const from = pages.findIndex(page => REFERENCES_HEADING.test(page))
        const { count } = await this.library.setReferences(item.id, from < 0 ? { references: [] } : { pages: referencePages(pages, from) })
        if (count) referenceLists += 1
        onProgress({ references: referenceLists })
      }
    }
    return { dir: this.dir, pdfs: hashes.length, read, failed, remaining, referenceLists, referenceListsRemaining: listsRemaining }
  }

  /**
   * Search inside the PDFs: every term must occur in the paper; the pages that
   * say most come first, each with the passage. Matches in a paper's own
   * reference list count for little.
   */
  async search(query, { limit = 10, pagesPerPaper = 3 } = {}) {
    const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) throw new MiraleafError('search: a query is required')
    const entries = await this.entries()
    if (!entries.length) throw new MiraleafError(`no PDFs of ${this.server} in ${this.dir}: the desktop app keeps them there (or set MIRALEAF_LIBRARY_DIR)`)
    const byHash = new Map()
    for (const entry of entries) byHash.set(entry.hash, [...(byHash.get(entry.hash) ?? []), entry.key])
    const found = []
    let unread = 0
    for (const [hash, keys] of byHash) {
      if (!this.texts.has(hash) && !existsSync(this.textPath(hash))) { unread += 1; continue }
      const pages = (await this.pages(hash)).map(searchable)
      const lowered = pages.map(page => page.toLowerCase())
      if (!terms.every(term => lowered.some(page => page.includes(term)))) continue
      const list = referenceSpan(pages)
      const listed = (index, at) => Boolean(list) && !before([index, at], list.start) && before([index, at], list.end)
      const phrase = terms.length > 1 ? new RegExp(terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')) : null
      const scored = lowered.map((page, index) => {
        let score = 0
        let first = -1
        let outside = -1
        let present = 0
        for (const term of terms) {
          let count = 0
          for (let at = page.indexOf(term); at >= 0 && count < 20; at = page.indexOf(term, at + term.length)) {
            count += 1
            const cited = listed(index, at)
            score += (term.length > 4 ? 2 : 1) * (cited ? 0.2 : 1)
            if (first < 0 || at < first) first = at
            if (!cited && (outside < 0 || at < outside)) outside = at
          }
          if (count) present += 1
        }
        // A page with all the terms says more than one with some of them; with the terms side by side, more still.
        const together = phrase ? page.search(phrase) : -1
        score *= (present / terms.length) ** 2 * (together >= 0 ? 2 : 1)
        // A page that only names the terms in the reference list says the paper cites them, not that it is about them.
        const where = together >= 0 && !listed(index, together) ? together : outside >= 0 ? outside : first
        return { page: index + 1, score, first: where, inReferences: first >= 0 && outside < 0 }
      }).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score)
      const top = scored.slice(0, pagesPerPaper)
      found.push({
        keys, hash, score: top.reduce((sum, entry) => sum + entry.score, 0),
        pages: top.map(entry => ({ page: entry.page, ...(entry.inReferences ? { inReferences: true } : {}), snippet: snippet(pages[entry.page - 1], entry.first) })),
      })
    }
    found.sort((a, b) => b.score - a.score)
    const best = found.slice(0, limit)
    const items = best.length ? await this.items(best.flatMap(paper => paper.keys)) : new Map()
    return {
      papers: best.map(paper => {
        const item = paper.keys.map(key => items.get(key)).find(Boolean)
        return { item: item ?? null, key: paper.keys[0], file: this.pdfPath(paper.hash), pages: paper.pages }
      }),
      matched: found.length, searched: byHash.size - unread, ...(unread ? { unread, note: `${unread} PDF(s) have not been read yet: run index first` } : {}),
    }
  }

  /**
   * Bring a PDF file into the library: kept in the store, saved as an item
   * (identified by the arXiv stamp or DOI on its first page when there is one)
   * and attached to it; its reference list is stored too.
   */
  async import(file, { collectionId, tags } = {}) {
    const bytes = await fs.readFile(file)
    if (!isPdf(bytes)) throw new MiraleafError(`${file} is not a PDF`)
    const hash = createHash('sha256').update(bytes).digest('hex')
    for (const folder of ['pdfs', 'index']) await fs.mkdir(path.join(this.dir, folder), { recursive: true })
    if (!existsSync(this.pdfPath(hash))) {
      const scratch = `${this.pdfPath(hash)}.${process.pid}.tmp`
      await fs.copyFile(file, scratch, fsConstants.COPYFILE_FICLONE)
      await fs.rename(scratch, this.pdfPath(hash))
    }
    // A PDF that cannot be read is still kept, under its file's name; no way to read PDFs at all is an error to act on.
    const pages = await this.pages(hash).catch(error => { if (error instanceof MiraleafError) throw error; return [] })
    const saved = await this.library.add({ fileName: path.basename(file), firstPage: (pages[0] ?? '').slice(0, 20000), collectionId, tags })
    const entry = { server: this.server, key: saved.item.key, hash, size: bytes.length, source: `file:${path.basename(file)}`, added: new Date().toISOString() }
    const scratch = `${this.entryPath(entry.key)}.${process.pid}.tmp`
    await fs.writeFile(scratch, JSON.stringify(entry))
    await fs.rename(scratch, this.entryPath(entry.key))
    let references
    const from = pages.findIndex(page => REFERENCES_HEADING.test(page))
    if (saved.item.kind === 'paper' && from >= 0) references = (await this.library.setReferences(saved.item.id, { pages: referencePages(pages, from) })).count
    return { ...saved, file: this.pdfPath(hash), pages: pages.length, ...(references === undefined ? {} : { references }) }
  }
}

/** The pages of a reference list as they are sent to be parsed: the first one from its heading on, so that nothing before it leaves this computer. */
function referencePages(pages, from) {
  return [pages[from].slice(pages[from].search(REFERENCES_HEADING)), ...pages.slice(from + 1)]
}

function snippet(text, at) {
  const flat = String(text).replace(/\s+/g, ' ')
  // `at` was found in the page as it is; the same place in the flattened text is close enough to centre on.
  const centre = Math.max(0, Math.min(flat.length, Math.round(at * flat.length / Math.max(1, text.length))))
  const start = Math.max(0, centre - 120)
  return `${start > 0 ? '…' : ''}${flat.slice(start, centre + 240).trim()}${centre + 240 < flat.length ? '…' : ''}`
}

/* ------------------------------ stdio MCP ------------------------------ */

/** How long one local tool call may read PDFs before answering with what is left to do (MCP clients time calls out). */
const CALL_BUDGET = 40_000

const LOCAL_TOOLS = [
  {
    name: 'library_fulltext_search',
    description: 'Search inside the PDFs of the library that are on this computer: every term must occur in the paper. Answers with the papers (id, citation key) and, for each, the pages that say most with the passage. Use it to find where a saved paper says something; library_search finds by title, notes and tags. PDFs not read yet are read first, as far as time allows.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['query'] },
    async run(local, { query, limit }) {
      const progress = await local.index({ references: false, budgetMs: CALL_BUDGET })
      const found = await local.search(query, { limit })
      return { ...found, ...(progress.failed.length ? { unreadable: progress.failed.length } : {}) }
    },
  },
  {
    name: 'library_pdf_text',
    description: 'The text of a library item\'s PDF on this computer, page by page ("--- p. N ---"), and the file\'s path (open it yourself if you read PDFs). `pages` such as "3-5" picks pages; without it the text starts at page 1 and stops at about 60 000 characters, saying where.',
    inputSchema: { type: 'object', properties: { item_id: { type: 'string' }, pages: { type: 'string' } }, required: ['item_id'] },
    async run(local, { item_id, pages }) {
      const paper = await local.text(item_id)
      if (!paper) return { error: `the PDF of this item is not on this computer (${local.dir})` }
      const [from, to] = pages ? String(pages).split(/[-:,]/).map(Number) : [1, paper.pages.length]
      const out = []
      let size = 0
      let last = 0
      for (let number = Math.max(1, from || 1); number <= Math.min(paper.pages.length, to || from || paper.pages.length); number += 1) {
        const text = paper.pages[number - 1]
        if (out.length && size + text.length > 60_000) break
        out.push(`--- p. ${number} ---\n${text}`)
        size += text.length
        last = number
      }
      return { file: paper.file, pages: paper.pages.length, shown: out.length ? `${Math.max(1, from || 1)}-${last}` : 'none', text: out.join('\n\n') }
    },
  },
  {
    name: 'library_index',
    description: 'Read the library\'s PDFs on this computer: their text (what library_fulltext_search looks in) and, for papers whose reference list is not stored yet, the reference list (what library_network joins papers by). Works for about 40 seconds a call: call again while `remaining` or `referenceListsRemaining` is above 0.',
    inputSchema: { type: 'object', properties: {} },
    async run(local) { return local.index({ budgetMs: CALL_BUDGET }) },
  },
  {
    name: 'library_import',
    description: 'Bring PDF files on this computer into the library: `path` is a PDF or a folder of them. Each is kept in the local PDF folder, saved as an item (identified by the arXiv stamp or DOI on its first page when it has one, else named after the file — complete it with library_update) and its reference list is stored. A PDF already there is skipped. Works for about 40 seconds a call and says how many are left.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, collection_id: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['path'] },
    async run(local, { path: target, collection_id, tags }) { return importPdfs(local, [target], { collectionId: collection_id, tags, budgetMs: CALL_BUDGET }) },
  },
]

/** The tools the stdio MCP server answers on this computer, on top of the server's. */
export const LOCAL_TOOL_NAMES = LOCAL_TOOLS.map(tool => tool.name)

/** The PDFs under some paths, imported one by one; those already in the store for this server are skipped. */
async function importPdfs(local, targets, { collectionId, tags, budgetMs = Infinity, onProgress = () => {} } = {}) {
  const files = []
  const walk = async target => {
    const stat = await fs.stat(target)
    if (stat.isDirectory()) { for (const name of (await fs.readdir(target)).sort()) if (!name.startsWith('.')) await walk(path.join(target, name)) } else if (/\.pdf$/i.test(target)) files.push(target)
  }
  for (const target of targets) await walk(path.resolve(target))
  const have = new Set((await local.entries()).map(entry => entry.hash))
  const started = Date.now()
  const imported = []
  const failed = []
  let skipped = 0
  let remaining = 0
  for (const file of files) {
    if (Date.now() - started > budgetMs) { remaining += 1; continue }
    try {
      const hash = createHash('sha256').update(await fs.readFile(file)).digest('hex')
      if (have.has(hash)) { skipped += 1; continue }
      const result = await local.import(file, { collectionId, tags })
      have.add(hash)
      imported.push({ file: path.basename(file), id: result.item.id, title: result.item.title, citeKey: result.item.citeKey, ...(result.identifiedBy ? { identifiedBy: result.identifiedBy } : {}), ...(result.created ? {} : { joined: 'an item already in the library' }), ...(result.references === undefined ? {} : { references: result.references }) })
      onProgress(imported.at(-1))
    } catch (error) {
      if (error instanceof MiraleafError && !error.status && !imported.length && !failed.length && /reading PDFs needs/.test(error.message)) throw error
      failed.push({ file: path.basename(file), error: error.message })
    }
  }
  return { found: files.length, imported, skipped, failed, remaining }
}

/**
 * A stdio MCP server for MCP clients that start a command rather than open an
 * address. Every message goes to the project's MCP endpoint, except the tools
 * that work on this computer's PDFs (LOCAL_TOOLS), which are answered here.
 */
export async function serveMcp(client, projectId, { input = process.stdin, output = process.stdout } = {}) {
  const local = client.library.local
  const answerLocally = async message => {
    const tool = LOCAL_TOOLS.find(entry => entry.name === message.params?.name)
    let result
    let isError = false
    try { result = await tool.run(local, message.params.arguments ?? {}) } catch (error) { result = error.message; isError = true }
    return { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 1) }], isError } }
  }
  const { createInterface } = await import('node:readline')
  const endpoint = `${client.url}${projectId ? `/api/sdk/projects/${projectId}/mcp` : '/api/sdk/mcp'}`
  let protocol = null
  const send = message => output.write(`${JSON.stringify(message)}\n`)
  const fail = (message, text) => {
    // Only a request (it has an id) can be answered; a failed notification has nowhere to go.
    for (const item of Array.isArray(message) ? message : [message]) if (item?.id !== undefined && item.method) send({ jsonrpc: '2.0', id: item.id, error: { code: -32000, message: text } })
  }
  async function forward(message) {
    if (message?.method === 'tools/call' && LOCAL_TOOLS.some(tool => tool.name === message.params?.name)) return send(await answerLocally(message))
    let response
    try {
      response = await client.fetch(endpoint, {
        method: 'POST',
        headers: { ...client.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(protocol ? { 'mcp-protocol-version': protocol } : {}) },
        body: JSON.stringify(message),
      })
    } catch (error) {
      return fail(message, `cannot reach ${client.url}: ${error.cause?.message ?? error.message}`)
    }
    const text = await response.text()
    if (!text.trim()) return response.ok ? undefined : fail(message, `Miraleaf: HTTP ${response.status}`)
    // The endpoint answers in JSON; an event stream is read for its data lines all the same.
    const bodies = (response.headers.get('content-type') ?? '').includes('text/event-stream')
      ? text.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).filter(Boolean)
      : [text]
    for (const body of bodies) {
      let answer
      try { answer = JSON.parse(body) } catch { return fail(message, `Miraleaf: HTTP ${response.status}`) }
      if (!response.ok && !answer.jsonrpc) return fail(message, `Miraleaf: ${answer.error ?? `HTTP ${response.status}`}`)
      if (answer.result?.protocolVersion) protocol = answer.result.protocolVersion
      if (message?.method === 'tools/list' && Array.isArray(answer.result?.tools)) answer.result.tools.push(...LOCAL_TOOLS.map(({ run, ...tool }) => tool))
      // An item whose identity changed takes its PDF here along (see Library.update).
      if (message?.method === 'tools/call' && message.params?.name === 'library_update' && !answer.result?.isError) {
        try { const result = JSON.parse(answer.result.content[0].text); if (result.previousKey) await local.rekey(result.previousKey, result.item.key) } catch { /* not ours to fix */ }
      }
      send(answer)
    }
  }
  const pending = new Set()
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue
    let message
    try { message = JSON.parse(line) } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); continue }
    const job = forward(message).finally(() => pending.delete(job))
    pending.add(job)
  }
  await Promise.all(pending)
}

/* ----------------------------- command line ---------------------------- */

const USAGE = `Usage: miraleaf-sdk <command> [options]

  whoami                              who the token acts for, its scope and project
  projects                            projects the token can work on
  tools                               the tools the token can call here
  overview                            files, outline, last compile, open proposals and comments
  read <path> [--lines 10:80]         a text file with line numbers
  read <path> --raw                   the whole file as it is (to save, change and give to edit --from)
  search <query> [--regex] [--prefix sections/]
  edit <path> --old TEXT --new TEXT [--old … --new …] [-m WHY] [--comment ID]
                                      replace TEXT, which must occur exactly once in the file
                                      (it may span lines; copy it from read); -m says why,
                                      --comment names the comment thread the change answers
  edit <path> --from FILE [-m WHY]    replace the whole file (FILE "-": standard input)
  new <path> --from FILE [-m WHY]     propose a new file
  proposals [path]                    pending proposals, each with its diff
  diff [path] [--proposal ID | --version ID]
                                      pending proposals, one proposal, or changes since a version
  versions                            saved versions
  accept <proposalId> [--hunk N]      write a proposal to the file; needs a token of scope full
  reject <proposalId> [--hunk N]      (an agent token proposes, a person accepts in Miraleaf)
  comments [--all]                    comment threads (--all: resolved too)
  comment <path> --quote TEXT --text TEXT
                                      a comment anchored on TEXT as it appears in the file
  reply <commentId> --text TEXT [--resolve]
  cite <itemId>… [--in PATH --after TEXT] [--with citep] [--pages 33-35]
                                      cite library items: finds or proposes the BibTeX entry (written for the
                                      project's submission target), and with --in/--after proposes the \\cite
                                      after TEXT in that file; --pages cites one item to the page
  requests [--wait SECONDS]           what the user asked the agent in Miraleaf and waits for you
                                      (a server without a model hands such requests to your agent);
                                      --wait holds on until one arrives
  take [requestId]                    take a request (the oldest waiting): what was asked, what the user
                                      had selected, how to proceed
  answer <requestId> --text TEXT [--progress]
                                      write into the user's agent panel while you work on it
  done <requestId> [--text TEXT] [--failed]
                                      close it: TEXT is your answer there (--failed: why it was not done)
  call <tool> [JSON]                  any tool by name
  plugin list                         the plugins your agents are given: official, this server's, yours, the project's
  plugin resolve                      what is in force: each playbook, venue, reviewer and rule, and where it came from
  plugin show <name | official>       one plugin's playbooks, rules, venues and reviewers
  plugin export <name | official> <folder>
                                      write it as a folder (skills/<name>/SKILL.md, rules.md, venues/, reviewers/):
                                      change it, import it under another name, or install it in Claude Code or Codex
  plugin import <folder | file.md | git URL[#folder]> [--name NAME] [--to-project]
                                      import a plugin folder, one playbook, or a folder of a git repository;
                                      one of the same name is replaced. --to-project: into the project, for all
                                      its members (token of scope full: an agent does not change its own rules)
  plugin enable | disable | remove <name>
  plugin install <claude | codex> [--dir FOLDER] [--pdfs] [--print]
                                      make this server a plugin of that agent: the connection and a skill.
                                      --pdfs runs this file on your computer, for the library's PDFs;
                                      --print writes the folder and shows the commands instead of running them
  guide [topic]                       how to work with these tools: the rules and the playbooks, or one playbook
                                      (polish, comments, cite, review, revise, submit, library, read, requests)
  mcp                                 stdio MCP server for this project

  library collections                 the collections of the library
  library search [QUERY] [--collection ID] [--tag T] [--no-fulltext]
                                      saved items by title, notes, tags… and, for the PDFs on this
                                      computer, by the text inside them (pages with the passage)
  library show <itemId>               one item: abstract, notes, highlights, links, BibTeX
  library add <arXiv id | DOI | URL> [--collection ID] [--tag T]… [--note TEXT]
  library tag <itemId> [--add T]… [--remove T]…
  library note <itemId> --text TEXT   append to the item's note
  library copy <itemId> --collection ID
  library new-collection <name>
  library link <fromId> <toId> --kind cites|extends|discusses|contradicts|related
  library link <fromId> --concept NAME [--type method] --kind proposes|uses|builds_on|…
  library network [--collection ID]   who cites whom, shared references and concepts, what is missing
  library published <itemId> [--apply]
                                      where a preprint was published (venue, year, pages, DOI), from the venue's
                                      own record; --apply makes the item that version
  library pdf <itemId>                where the item's PDF is on this computer
  library text <itemId> [--pages 3:5] the text of that PDF
  library index                       read the PDFs here: text for search, reference lists for the network
  library import <pdf | folder>… [--collection ID] [--tag T]…

  --url URL       Miraleaf address (or MIRALEAF_URL)
  --token TOKEN   access token, scope agent or full (or MIRALEAF_TOKEN)
  --project ID    project id (or MIRALEAF_PROJECT; not needed with a token bound to a project)
  --json          print the whole answer as JSON

Edits are proposals: nothing in the paper changes until a person accepts them in
Miraleaf. edit, new, proposals, diff, accept and reject print a git diff on
standard output and the details on standard error. What the token writes is
shown in Miraleaf as the agent's, on behalf of the token's owner.`

export async function main(argv) {
  const { parseArgs } = await import('node:util')
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      url: { type: 'string' }, token: { type: 'string' }, project: { type: 'string' }, json: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false },
      lines: { type: 'string' }, raw: { type: 'boolean' }, regex: { type: 'boolean' }, prefix: { type: 'string' },
      old: { type: 'string', multiple: true }, new: { type: 'string', multiple: true }, from: { type: 'string' }, message: { type: 'string', short: 'm' }, comment: { type: 'string' },
      proposal: { type: 'string' }, version: { type: 'string' }, hunk: { type: 'string' },
      all: { type: 'boolean' }, quote: { type: 'string' }, text: { type: 'string' }, resolve: { type: 'boolean' },
      collection: { type: 'string' }, tag: { type: 'string', multiple: true }, add: { type: 'string', multiple: true }, remove: { type: 'string', multiple: true },
      note: { type: 'string' }, kind: { type: 'string' }, concept: { type: 'string' }, type: { type: 'string' }, pages: { type: 'string' }, limit: { type: 'string' },
      'no-fulltext': { type: 'boolean' }, in: { type: 'string' }, after: { type: 'string' }, with: { type: 'string' },
      name: { type: 'string' }, dir: { type: 'string' }, pdfs: { type: 'boolean' }, print: { type: 'boolean' }, 'to-project': { type: 'boolean' },
      wait: { type: 'string' }, progress: { type: 'boolean' }, failed: { type: 'boolean' }, apply: { type: 'boolean' },
    },
  })
  const [command, ...args] = positionals
  if (values.help || !command) { console.log(USAGE); return }
  const need = (value, what) => { if (value === undefined || value === '') throw new MiraleafError(`${command}: ${what} is required (see --help)`); return value }
  const client = new Miraleaf(drop({ url: values.url, token: values.token, project: values.project }))
  const paper = client.project()
  const json = value => console.log(JSON.stringify(value, null, 1))
  /** A change: the diff on standard output (so it can be piped to git apply), the rest on standard error. */
  const change = value => {
    if (values.json) return json(value)
    for (const item of Array.isArray(value) ? value : [value]) {
      const { diff, ...rest } = item
      console.error(JSON.stringify(rest, null, 1))
      process.stdout.write(diff ?? '')
    }
  }
  const hunk = values.hunk === undefined ? undefined : Number(values.hunk)
  const source = () => readFileSync(need(values.from, '--from FILE') === '-' ? 0 : values.from, 'utf8')

  if (command === 'whoami') json(await client.whoami())
  else if (command === 'projects') json(await client.projects())
  else if (command === 'tools') {
    const tools = await paper.tools()
    if (values.json) json(tools)
    else for (const tool of tools) console.log(`${tool.name}\n    ${tool.description}`)
  } else if (command === 'overview') json(await paper.overview())
  else if (command === 'read' && values.raw) process.stdout.write(await paper.text(need(args[0], 'a path')))
  else if (command === 'read') {
    const [startLine, endLine] = (values.lines ?? '').split(/[:,-]/).map(part => part ? Number(part) : undefined)
    const file = await paper.read(need(args[0], 'a path'), { startLine, endLine })
    if (values.json) json(file)
    else {
      console.error(`${file.path}: lines ${file.from}-${file.to} of ${file.totalLines}`)
      console.log(file.content)
    }
  } else if (command === 'search') {
    const found = await paper.search(need(args[0], 'a query'), { regex: values.regex, pathPrefix: values.prefix })
    if (values.json) json(found)
    else {
      for (const match of found.matches) console.log(match)
      if (found.truncated) console.error('more matches were left out')
    }
  } else if (command === 'edit') {
    const path = need(args[0], 'a path')
    if (values.from) change(await paper.edit(path, { content: source(), rationale: values.message, commentId: values.comment }))
    else {
      const olds = values.old ?? []
      const news = values.new ?? []
      if (!olds.length || olds.length !== news.length) throw new MiraleafError('edit: give --old and --new in pairs, or --from FILE')
      change(await paper.edit(path, { edits: olds.map((oldText, index) => ({ oldText, newText: news[index] })), rationale: values.message, commentId: values.comment }))
    }
  } else if (command === 'new') change(await paper.createFile(need(args[0], 'a path'), source(), { rationale: values.message }))
  else if (command === 'proposals') change(await paper.proposals({ path: args[0] }))
  else if (command === 'diff') change(await paper.diff({ proposalId: values.proposal, versionId: values.version, path: args[0] }))
  else if (command === 'versions') json(await paper.versions())
  else if (command === 'accept') change(await paper.accept(need(args[0], 'a proposal id'), { hunk }))
  else if (command === 'reject') change(await paper.reject(need(args[0], 'a proposal id'), { hunk }))
  else if (command === 'comments') json(await paper.comments({ includeResolved: values.all }))
  else if (command === 'comment') json(await paper.comment(need(args[0], 'a path'), { quote: need(values.quote, '--quote'), text: need(values.text, '--text') }))
  else if (command === 'reply') json(await paper.reply(need(args[0], 'a comment id'), need(values.text, '--text'), { resolve: values.resolve }))
  else if (command === 'requests') {
    // The server holds a call for 25 seconds at most: a longer wait is several calls.
    const until = Date.now() + (Number(values.wait) || 0) * 1000
    let found = await paper.requests({ wait: Math.min(25, Number(values.wait) || 0) })
    while (!found.requests.length && Date.now() < until) found = await paper.requests({ wait: Math.min(25, Math.max(0, (until - Date.now()) / 1000)) })
    json(found)
  } else if (command === 'take') json(await paper.takeRequest(args[0]))
  else if (command === 'answer') json(await paper.replyRequest(need(args[0], 'a request id'), need(values.text, '--text'), { progress: values.progress }))
  else if (command === 'done') json(await paper.finishRequest(need(args[0], 'a request id'), { text: values.failed ? need(values.text, '--text (why it was not done)') : values.text, failed: values.failed }))
  else if (command === 'call') {
    let input
    try { input = args[1] ? JSON.parse(args[1]) : {} } catch { throw new MiraleafError('call: the arguments must be a JSON object') }
    const result = await paper.call(need(args[0], 'a tool name'), input)
    if (result && (typeof result.diff === 'string' || (Array.isArray(result) && result.some(item => typeof item?.diff === 'string')))) change(result)
    else json(result)
  } else if (command === 'mcp') await serveMcp(client, values.project ?? client.defaultProject)
  else if (command === 'guide') console.log(await client.guide(args[0]))
  else if (command === 'cite') change(await paper.cite(args.length ? args : need(undefined, 'an item id'), { path: values.in, after: values.after, command: values.with, pages: values.pages }))
  else if (command === 'library') await libraryCommand(client.library, args, values, { json, need })
  else if (command === 'plugin') await pluginCommand(client, args, values, { json, need })
  else throw new MiraleafError(`unknown command ${command} (see --help)`)
}

/**
 * A plugin from a git repository, fetched here (the server fetches nothing): `url#folder` names a folder in it.
 * Only the text files are read, as from any folder; nothing in it is run.
 */
async function pluginFromGit(source) {
  const [url, folder = ''] = source.split('#')
  if (!/^(https:\/\/|git@|ssh:\/\/|file:\/\/)/.test(url) || folder.split('/').includes('..')) throw new MiraleafError(`not a git address: ${source}`)
  const { execFile } = await import('node:child_process')
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'miraleaf-plugin-'))
  try {
    await new Promise((resolve, reject) => execFile('git', ['clone', '--depth', '1', '--quiet', '--', url, path.join(temp, 'repo')], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, error => error
      ? reject(new MiraleafError(error.code === 'ENOENT' ? 'importing from git needs git on the PATH' : `git clone ${url} failed: ${String(error.message).split('\n').slice(-2).join(' ')}`)) : resolve()))
    const read = await pluginFolder(path.join(temp, 'repo', folder))
    // The folder's name is the repository's (or the folder's) when it has no plugin.json.
    const name = (folder ? folder.split('/').filter(Boolean).pop() : url.replace(/\.git$/, '').split(/[/:]/).pop()) || 'plugin'
    return { files: read.files.map(file => ({ ...file, path: `${name}/${file.path.split('/').slice(1).join('/')}` })) }
  } finally { await fs.rm(temp, { recursive: true, force: true }) }
}

/** The text files of a plugin folder (or one markdown file), as the server reads them. */
async function pluginFolder(target) {
  const root = path.resolve(target)
  const stat = await fs.stat(root).catch(() => { throw new MiraleafError(`no such file or folder: ${target}`) })
  if (!stat.isDirectory()) return { files: [{ path: path.basename(root), text: await fs.readFile(root, 'utf8') }] }
  const files = []
  const walk = async (dir, prefix) => {
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), relative)
      else if (/\.(md|json)$/i.test(entry.name)) files.push({ path: relative, text: await fs.readFile(path.join(dir, entry.name), 'utf8') })
    }
  }
  await walk(root, '')
  // The folder's name is the plugin's when it has no plugin.json.
  return { files: files.map(file => ({ ...file, path: `${path.basename(root)}/${file.path}` })) }
}

/**
 * This server as a plugin of Claude Code or Codex: a folder that is a marketplace of one plugin — the MCP connection
 * with the token, and a skill that says when to use it and to ask `guide`. The agent's own command installs it.
 */
async function installAgentPlugin(client, agent, { dir, pdfs, print, project }) {
  if (!['claude', 'codex'].includes(agent)) throw new MiraleafError('plugin install: say which agent, claude or codex')
  const who = await client.whoami()
  const guide = await client.guide()
  const root = path.resolve(dir ?? path.join(os.homedir(), '.miraleaf', 'agent-plugin'))
  const home = path.join(root, 'plugins', 'miraleaf')
  const projectId = project ?? who.projectId
  const url = `${client.url}${projectId ? `/api/sdk/projects/${projectId}/mcp` : '/api/sdk/mcp'}`
  const self = fileURLToPath(import.meta.url)
  const local = { MIRALEAF_URL: client.url, MIRALEAF_TOKEN: client.token, ...(projectId ? { MIRALEAF_PROJECT: projectId } : {}) }
  const description = 'Work on a paper and its reference library in Miraleaf: read and search the paper, propose edits, answer comments, cite saved papers, run a simulated review, revise after reviews, organise the library.'
  const manifest = { name: 'miraleaf', version: who.version, description }
  const write = async (file, value) => {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  }
  await write('.claude-plugin/marketplace.json', { name: 'miraleaf', owner: { name: 'Miraleaf' }, plugins: [{ name: 'miraleaf', source: './plugins/miraleaf', description }] })
  await write('.agents/plugins/marketplace.json', { name: 'miraleaf', interface: { displayName: 'Miraleaf' }, plugins: [{ name: 'miraleaf', source: { source: 'local', path: './plugins/miraleaf' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }] })
  await write('plugins/miraleaf/.claude-plugin/plugin.json', { ...manifest, mcpServers: './.mcp.json' })
  await write('plugins/miraleaf/.codex-plugin/plugin.json', { ...manifest, skills: './skills/', mcpServers: './.codex-mcp.json', interface: { displayName: 'Miraleaf', shortDescription: 'Your paper and library in Miraleaf', developerName: 'Miraleaf', category: 'Productivity' } })
  await write('plugins/miraleaf/.mcp.json', { mcpServers: { miraleaf: pdfs ? { command: process.execPath, args: [self, 'mcp'], env: local } : { type: 'http', url, headers: { Authorization: `Bearer ${client.token}` } } } })
  await write('plugins/miraleaf/.codex-mcp.json', { mcpServers: { miraleaf: pdfs ? { command: process.execPath, args: [self, 'mcp'], env: local } : { url, http_headers: { Authorization: `Bearer ${client.token}` } } } })
  await write('plugins/miraleaf/skills/miraleaf/SKILL.md', `---\nname: miraleaf\ndescription: ${JSON.stringify(`${description} Use it when the user speaks of Miraleaf, of their paper or library there, or asks for one of these.`)}\n---\n# Working in Miraleaf\n\nThe \`miraleaf\` MCP server of this plugin is the user's project and library. Before a piece of work, call its \`guide\` tool with the topic and follow the playbook it returns; \`guide\` without a topic gives the list as it is now, with the user's own playbooks and rules. What follows is that list as it was when the plugin was installed.\n\n${guide}\n`)
  const cli = agent === 'claude' ? 'claude' : 'codex'
  const commands = agent === 'claude'
    ? [[cli, 'plugin', 'marketplace', 'add', root], [cli, 'plugin', 'install', 'miraleaf@miraleaf']]
    : [[cli, 'plugin', 'marketplace', 'add', root], [cli, 'plugin', 'add', 'miraleaf@miraleaf']]
  const shown = commands.map(command => command.map(part => /[\s"']/.test(part) ? JSON.stringify(part) : part).join(' '))
  const ran = []
  if (!print) {
    const { execFile } = await import('node:child_process')
    for (const [command, ...rest] of commands) {
      const result = await new Promise(resolve => execFile(command, rest, { encoding: 'utf8' }, (error, stdout, stderr) => resolve({ error, text: `${stdout}${stderr}`.trim() })))
      if (result.error?.code === 'ENOENT') return { folder: root, installed: false, note: `${cli} is not on the PATH: run these yourself`, commands: shown }
      // Asked a second time, the marketplace is there already: that is not a failure of the install.
      if (result.error && !/already/i.test(result.text)) return { folder: root, installed: false, note: result.text.split('\n').slice(-3).join(' '), commands: shown }
      ran.push(result.text.split('\n').filter(Boolean).at(-1) ?? '')
    }
  }
  return { folder: root, installed: !print, agent: cli, server: pdfs ? 'this file, on this computer (with the library\'s PDFs)' : url, ...(print ? { commands: shown } : { output: ran }) }
}

async function pluginCommand(client, [sub, ...args], values, { json, need }) {
  if (sub === 'list' || !sub) {
    const all = await client.plugins()
    if (values.json) return json(all)
    const layers = [['official', [all.official]], ['server', all.server], ['personal', all.plugins], ...(all.project ? [[`project ${all.project.name}`, all.project.plugins]] : [])]
    for (const [layer, plugins] of layers) {
      for (const plugin of plugins) {
        console.log(`${plugin.name} ${plugin.version} (${layer}${plugin.enabled ? '' : ', off'})${plugin.rules ? ' · rules' : ''}`)
        for (const entry of plugin.playbooks) console.log(`    ${entry.name}${entry.disabled ? ' (switches the playbook off)' : `${entry.replaces ? ' (replaces the official one)' : ''} — ${entry.when}`}`)
        for (const venue of plugin.venues ?? []) console.log(`    venue ${venue.key}${venue.disabled ? ' (switched off)' : ` — ${venue.name}${venue.replaces ? ' (replaces the official one)' : ''}`}`)
        for (const reviewer of plugin.reviewers ?? []) console.log(`    reviewer ${reviewer.seat} — ${reviewer.name}`)
      }
    }
  } else if (sub === 'resolve') {
    const set = await client.resolvePlugins()
    if (values.json) return json(set)
    const from = entry => entry.layer === 'official' ? 'official' : `${entry.layer} ${entry.plugin}`
    console.log('Rules:')
    for (const rule of set.rules) console.log(`    (${from(rule)}) ${rule.text.split('\n')[0].slice(0, 100)}${rule.text.includes('\n') ? ' …' : ''}`)
    console.log('Playbooks:')
    for (const entry of set.playbooks) console.log(`    ${entry.name} (${from(entry)})${entry.tools ? ` needs ${entry.tools.join(', ')}` : ''}`)
    console.log('Review venues (conference forms):')
    for (const entry of set.venues) console.log(`    ${entry.key} — ${entry.name} (${from(entry)})`)
    console.log('Reviewers:')
    for (const entry of set.reviewers) console.log(`    ${entry.seat} — ${entry.name} (${from(entry)})`)
    for (const entry of set.removed) console.log(`Switched off: ${entry.kind} ${entry.name} (${entry.layer} ${entry.plugin})`)
  } else if (sub === 'show') {
    const plugin = await client.plugin(need(args[0], 'a plugin name'))
    if (values.json) return json(plugin)
    console.log(`# ${plugin.name} ${plugin.version}${plugin.description ? `\n${plugin.description}` : ''}`)
    if (plugin.rulesText) console.log(`\n## Rules\n\n${plugin.rulesText}`)
    for (const entry of plugin.playbooks) console.log(`\n## ${entry.name}: ${entry.title}\n\nWhen: ${entry.when}\n\n${entry.body}`)
  } else if (sub === 'export') {
    const plugin = await client.plugin(need(args[0], 'a plugin name'))
    const folder = path.resolve(need(args[1], 'a folder to write to'))
    for (const file of plugin.files) {
      await fs.mkdir(path.dirname(path.join(folder, file.path)), { recursive: true })
      await fs.writeFile(path.join(folder, file.path), file.text)
    }
    json({ folder, files: plugin.files.map(file => file.path) })
  } else if (sub === 'import') {
    const source = need(args[0], 'a plugin folder, a markdown file or a git address')
    const read = /^(https:\/\/|git@|ssh:\/\/|file:\/\/)/.test(source) ? await pluginFromGit(source) : await pluginFolder(source)
    const project = values['to-project'] ? (values.project ?? client.defaultProject ?? (await client.whoami()).projectId) : null
    if (values['to-project'] && !project) throw new MiraleafError('--to-project: which project? (--project ID, or a token bound to one)')
    json(await client.importPlugin({ ...read, ...(values.name ? { name: values.name } : {}) }, { project }))
  } else if (sub === 'enable' || sub === 'disable') json(await client.enablePlugin(need(args[0], 'a plugin name'), sub === 'enable'))
  else if (sub === 'remove') json(await client.removePlugin(need(args[0], 'a plugin name')))
  else if (sub === 'install') json(await installAgentPlugin(client, args[0], { dir: values.dir, pdfs: values.pdfs, print: values.print, project: values.project ?? client.defaultProject }))
  else throw new MiraleafError(`unknown plugin command ${sub} (see --help)`)
}

const cited = item => `[${item.citeKey ?? item.kind}] ${item.title}${item.authors?.length ? ` — ${item.authors.slice(0, 3).join(', ')}${item.authors.length > 3 ? ' et al.' : ''}` : ''}${item.year ? ` (${item.year})` : ''}`

async function libraryCommand(library, [sub, ...args], values, { json, need }) {
  const local = library.local
  const limit = values.limit ? Number(values.limit) : undefined
  if (sub === 'collections') json(await library.collections())
  else if (sub === 'search') {
    const found = await library.search(args.join(' '), { collectionId: values.collection, tag: values.tag?.[0], limit, fulltext: values['no-fulltext'] ? false : undefined })
    if (values.json) return json(found)
    for (const item of found.items) {
      console.log(`${cited(item)}\n    ${item.id}  ${item.collection}${item.tags?.length ? `  #${item.tags.join(' #')}` : ''}${item.matched?.length ? `  (in: ${item.matched.join(', ')})` : ''}`)
      if (item.snippet) console.log(`    ${item.snippet}`)
    }
    if (found.total > found.items.length) console.error(`${found.total - found.items.length} more: raise --limit`)
    if (found.fulltext?.papers.length) {
      console.log('\nInside the PDFs on this computer:')
      for (const paper of found.fulltext.papers) {
        console.log(paper.item ? `${cited(paper.item)}\n    ${paper.item.id}` : `(a PDF whose item is not in the library any more: ${paper.key})`)
        for (const page of paper.pages) console.log(`    p. ${page.page}${page.inReferences ? ' (reference list)' : ''}: ${page.snippet}`)
      }
    }
    if (found.fulltext?.note) console.error(found.fulltext.note)
    if (found.fulltext?.unavailable) console.error(`not searched inside PDFs: ${found.fulltext.unavailable}`)
    if (!found.items.length && !found.fulltext?.papers.length) console.error('nothing found')
  } else if (sub === 'show') json(await library.item(need(args[0], 'an item id')))
  else if (sub === 'add') {
    const source = need(args[0], 'an arXiv id, a DOI or a link')
    const what = /^https?:/i.test(source) ? { url: source } : /^10\.\d{4,9}\//.test(source) ? { doi: source } : { arxiv: source }
    json(await library.add({ ...what, collectionId: values.collection, tags: values.tag, note: values.note }))
  } else if (sub === 'tag') json(await library.update(need(args[0], 'an item id'), { addTags: values.add, removeTags: values.remove }))
  else if (sub === 'note') json(await library.update(need(args[0], 'an item id'), { appendNote: need(values.text, '--text') }))
  else if (sub === 'copy') json(await library.copy(need(args[0], 'an item id'), need(values.collection, '--collection')))
  else if (sub === 'new-collection') json(await library.createCollection(need(args.join(' '), 'a name')))
  else if (sub === 'link') json(await library.link(need(args[0], 'an item id'), values.concept ? { concept: values.concept, type: values.type } : need(args[1], 'a second item id or --concept'), need(values.kind, '--kind')))
  else if (sub === 'network') json(await library.network(values.collection, { limit }))
  else if (sub === 'published') json(await library.published(need(args[0], 'an item id'), { apply: values.apply }))
  else if (sub === 'pdf') {
    const entry = await local.pdf(need(args[0], 'an item id'))
    if (!entry) throw new MiraleafError(`the PDF of this item is not on this computer (${local.dir})`)
    console.log(entry.file)
  } else if (sub === 'text') {
    const paper = await local.text(need(args[0], 'an item id'))
    if (!paper) throw new MiraleafError(`the PDF of this item is not on this computer (${local.dir})`)
    const [from = 1, to = paper.pages.length] = (values.pages ?? '').split(/[:,-]/).filter(Boolean).map(Number)
    console.error(`${paper.file}: pages ${from}-${Math.min(to, paper.pages.length)} of ${paper.pages.length}`)
    console.log(paper.pages.slice(from - 1, to).map((text, index) => `--- p. ${from + index} ---\n${text}`).join('\n\n'))
  } else if (sub === 'index') json(await local.index({ onProgress: step => { if (step.read) process.stderr.write(`\rread ${step.read} PDF(s)…`) } }))
  else if (sub === 'import') json(await importPdfs(local, args.length ? args : [need(undefined, 'a PDF or a folder')], { collectionId: values.collection, tags: values.tag, onProgress: item => console.error(`${item.file} → ${item.title}`) }))
  else throw new MiraleafError(`unknown library command ${sub ?? ''} (see --help)`)
}

/** The commands above, for a wrapper that forwards to main(). */
export const COMMANDS = ['whoami', 'projects', 'tools', 'overview', 'read', 'search', 'edit', 'new', 'proposals', 'diff', 'versions', 'accept', 'reject', 'comments', 'comment', 'reply', 'cite', 'requests', 'take', 'answer', 'done', 'library', 'plugin', 'call', 'guide', 'mcp']

const invoked = () => {
  try { return typeof process !== 'undefined' && Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false }
}
if (invoked()) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`miraleaf-sdk: ${error.message}`)
    process.exit(1)
  })
}
