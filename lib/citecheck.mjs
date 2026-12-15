import { z } from 'zod'
import { HttpError, id, now, sha } from './model.mjs'
import { bibEntries, bibSpans } from './bibfile.mjs'
import { normalizeDoi, quoteMatch, titleKey } from '../shared/capture.js'
import { parseCitations } from '../shared/ris.js'
import { commandsIn } from '../shared/texscan.js'
import { agentJson, acting, agentLabel, parseAgent } from './agent/identity.mjs'

/**
 * Whether the works a paper cites say what the sentences citing them claim.
 * The server finds every citation and the sentence around it; an agent that
 * reads the cited work — where its PDF is, on the user's computer — files a
 * verdict with the passage it rests on, and that passage is checked against
 * the pages it sends, as aspect answers are (lib/agent/external-library.mjs).
 * A doubtful verdict (partial, unsupported) becomes an anchored comment on the
 * sentence: the authors settle it, never the agent. Verdicts are kept per
 * citation key and sentence, citations left out of the sentence's text, so a
 * sentence keeps its verdict when citations are added to it and loses it when
 * its words change.
 */

const VERDICTS = ['supported', 'partial', 'unsupported', 'abstract-only', 'unverifiable']
const CITE_HEAD = /\\(?:[cC]ite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite)\*?\s*(?=[[{])/g
const ABBREVIATION = /(?:\b(?:al|e\.g|i\.e|etc|cf|vs|Fig|Figs|Eq|Eqs|Sec|Secs|Tab|No|Ref|Refs|resp|approx|Dr|Prof|Mr|Ms)|\b[A-Z])$/
const STOPS = '.!?。！？'

/**
 * What one call reads, whatever the files hold (the server is one thread: a scan that grows with the square of a
 * file stalls everyone). A sentence is looked for within WINDOW characters before and after its citation; text with
 * no end of a sentence that near is cut CUT characters from the citation (what is shown of a sentence is 900
 * characters). A file's citations past FILE_LIMIT and a project's past PROJECT_LIMIT are left out, and the answer
 * says so; the pages a quote is checked against hold PAGES_LIMIT characters in all.
 */
const WINDOW = 1500
const CUT = 450
export const FILE_LIMIT = 2000
export const PROJECT_LIMIT = 5000
export const PAGES_LIMIT = 1_000_000

/** Comments blanked out, offsets kept. */
const withoutComments = text => String(text).replace(/(^|[^\\])%[^\n]*/g, (match, lead) => lead + ' '.repeat(match.length - lead.length))

/**
 * Every citation command of a LaTeX text in order — \cite, \citep*, \parencite … with any [optional arguments] and
 * its {keys} — as { index, end, argument }. Read in one pass (shared/texscan.js): a bracket or a brace that never
 * closes, or one that many commands share, is looked up once and not once per command.
 */
const citeCommands = source => commandsIn(source, CITE_HEAD, { spaced: true })

/** A text with its citation commands taken out. */
function withoutCitations(text) {
  const source = String(text)
  let out = ''
  let from = 0
  for (const command of citeCommands(source)) { out += source.slice(from, command.index); from = command.end }
  return out + source.slice(from)
}

/** Whether the } at `cursor` closes a heading or a caption: \section{…}, \caption{…} with no brace inside, begun within 200 characters. */
function closesHeading(text, cursor) {
  const from = Math.max(0, cursor - 200)
  let open = cursor - 1
  while (open >= from && text[open] !== '{' && text[open] !== '}') open -= 1
  if (open < from || text[open] !== '{') return false
  // The command before the brace: letters and a star back to its backslash.
  let name = open - 1
  for (; name >= from; name -= 1) { const code = text.charCodeAt(name); if (code !== 42 && ((code | 32) < 97 || (code | 32) > 122)) break }
  return name >= from && text[name] === '\\' && /^\\(?:(?:sub)*section|paragraph|chapter|caption)\*?\{$/.test(text.slice(name, open + 1))
}

/** White space as a regular expression's \s has it. */
const isSpace = char => char === ' ' || char === '\n' || char === '\t' || char === '\r' || (char > '~' ? /\s/.test(char) : char === '\v' || char === '\f')

/** Whether only white space stands between a line break and `cursor`, within the 40 characters before it. */
function afterBlankLine(text, cursor) {
  for (let index = cursor - 1, from = Math.max(0, cursor - 40); index >= from; index -= 1) {
    if (text[index] === '\n') return true
    if (!isSpace(text[index])) return false
  }
  return false
}

/** Whether only white space stands between `cursor` and a line break, within the 39 characters after it. */
function beforeBlankLine(text, cursor) {
  for (let index = cursor + 1, to = Math.min(text.length, cursor + 40); index < to; index += 1) {
    if (text[index] === '\n') return true
    if (!isSpace(text[index])) return false
  }
  return false
}

/** The length of an \item, \begin or \end that stands at `cursor` (the command alone), or 0. */
function edgeCommand(text, cursor) {
  const length = text.startsWith('\\item', cursor) ? 5 : text.startsWith('\\begin', cursor) ? 6 : text.startsWith('\\end', cursor) ? 4 : 0
  return length && !/\w/.test(text[cursor + length] ?? '') ? length : 0
}

/** Where a sentence starts when the character at `cursor` ends the one before: after a full stop, a blank line, a heading, an \item or an environment's edge. -1 when it does not. */
function startsAfter(text, cursor) {
  const char = text[cursor]
  if (char === '\n') return afterBlankLine(text, cursor) ? cursor + 1 : -1
  if (STOPS.includes(char)) return isSpace(text[cursor + 1] ?? ' ') && !ABBREVIATION.test(text.slice(Math.max(0, cursor - 8), cursor)) ? cursor + 1 : -1
  if (char === '}') return closesHeading(text, cursor) ? cursor + 1 : -1
  if (char === '\\') {
    const length = edgeCommand(text, cursor)
    if (!length) return -1
    // \begin and \end with their {name}; a bare one (plain TeX's \end, a name of hundreds of characters) counts as the command alone.
    const named = length === 5 ? null : text.slice(cursor + length, cursor + length + 202).match(/^\{[^}]*\}/)
    return cursor + length + (named ? named[0].length : 0)
  }
  return -1
}

/** Where a sentence stops when the character at `cursor` ends it (or the next thing begins there). -1 when it does not. */
function stopsAt(text, cursor) {
  const char = text[cursor]
  if (char === '\n') return beforeBlankLine(text, cursor) ? cursor : -1
  // Any character may follow the mark here ("3.14" stops after "3."), as it always has: sentence keys depend on it.
  if (STOPS.includes(char)) return ABBREVIATION.test(text.slice(Math.max(0, cursor - 8), cursor)) ? -1 : cursor + 1
  if (char === '\\') return edgeCommand(text, cursor) ? cursor : -1
  return -1
}

/**
 * The bounds of the sentence around a place of `text`, as a function of (at, end): a full stop that ends a sentence,
 * a blank line, an \item, a heading or an environment's edge, looked for within WINDOW characters either way (and cut
 * CUT characters away where there is none).
 * Asked for places in the order of the text (the citations of a file), it reads each stretch of the text once.
 */
function sentenceFinder(text) {
  // Backwards: the characters below `swept` were read; the last of them that ends a sentence is `edge`, and the next one starts at `begins`.
  let swept = 0
  let edge = -1
  let begins = 0
  // Forwards: nothing ends a sentence in [clear, reach); `halt` is what does at `reach`, once found.
  let clear = 0
  let reach = 0
  let halt = -1
  return (at, end) => {
    const low = Math.max(1, at - WINDOW)
    if (swept < low || swept > at) { swept = low; edge = -1 }
    for (; swept < at; swept += 1) { const start = startsAfter(text, swept); if (start >= 0) { edge = swept; begins = start } }
    const start = edge >= low ? begins : at > WINDOW ? at - CUT : 0
    const high = Math.min(text.length, end + WINDOW)
    if (end < clear || end > reach) { clear = reach = end; halt = -1 }
    if (halt < 0) for (; reach < high; reach += 1) { halt = stopsAt(text, reach); if (halt >= 0) break }
    return { start, stop: halt >= 0 && reach < high ? halt : high < text.length ? end + CUT : high }
  }
}

/** A sentence as its verdict is kept: citations and spacing left out. */
export const sentenceKey = sentence => sha(withoutCitations(sentence).replace(/~/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 24)

/**
 * Every citation in a LaTeX text: where, which keys, and the sentence around it. `key`: only the citations of that
 * key. At most `limit` are returned; `more` is set on the list when the text has others.
 */
export function citationsIn(text, { key = null, limit = FILE_LIMIT } = {}) {
  text = String(text)
  const source = withoutComments(text)
  const around = sentenceFinder(source)
  const out = []
  let line = 1
  let newline = text.indexOf('\n')
  let last = null
  for (const command of citeCommands(source)) {
    const keys = command.argument.split(',').map(part => part.trim()).filter(part => part && part !== '*')
    if (!keys.length || (key !== null && !keys.includes(key))) continue
    if (out.length >= limit) { out.more = true; break }
    while (newline >= 0 && newline < command.index) { line += 1; newline = text.indexOf('\n', newline + 1) }
    const { start, stop } = around(command.index, command.end)
    // Citations of one sentence share its text and its key.
    if (last?.start !== start || last.stop !== stop) {
      const sentence = text.slice(start, stop).replace(/\s+/g, ' ').trim()
      last = { start, stop, sentence: sentence.length > 900 ? `${sentence.slice(0, 900)}…` : sentence, hash: sentenceKey(text.slice(start, stop)) }
    }
    out.push({ at: command.index, line, keys, start, end: stop, sentence: last.sentence, hash: last.hash })
  }
  return out
}

function texFiles(projects, projectId) {
  return projects.listFiles(projectId).filter(file => file.type === 'text' && /\.(tex|ltx)$/i.test(file.path))
}

/** What the .bib files say of each key: title, authors, year, identifiers. */
function bibIndex(docs, projects, projectId) {
  const index = new Map()
  for (const file of projects.listFiles(projectId).filter(candidate => candidate.type === 'text' && candidate.path.endsWith('.bib'))) {
    const text = docs.text(file.id)
    // The first entry of a key, and where it is identified by the last one of that key in its file (as a map of the file's entries gives it).
    const spans = bibSpans(text)
    const last = new Map(spans.map(span => [span.key, span]))
    for (const span of spans) if (!index.has(span.key)) index.set(span.key, { text, file: file.path, span, identified: last.get(span.key) })
  }
  // An entry is read when a citation asks for it: a bibliography is often far longer than the list of works a paper cites.
  const read = new Map()
  return {
    get(key) {
      if (read.has(key)) return read.get(key)
      const found = index.get(key)
      let known
      if (found) {
        const item = parseCitations(found.text.slice(found.span.start, found.span.end), { filename: 'entry.bib' }).items?.[0] ?? {}
        const entry = bibEntries(found.text.slice(found.identified.start, found.identified.end), found.file)[0]
        known = { entry, title: item.title ?? '', authors: (item.authors ?? []).slice(0, 4), year: String(item.date ?? '').slice(0, 4) || undefined }
      }
      read.set(key, known)
      return known
    },
  }
}

/** Library items of the person, by what identifies their paper, to name the item whose PDF holds a cited work. */
function libraryLookup(library, user) {
  if (!library) return () => null
  // The first item with each DOI, arXiv id and title, so that a cited work is found without going through the library again.
  let index = null
  const build = () => {
    const items = library.collections(user).flatMap(collection => library.items(user, collection.id)).filter(item => item.kind !== 'concept')
    const [doi, arxiv, title] = [new Map(), new Map(), new Map()]
    const first = (map, value, place) => { if (!map.has(value)) map.set(value, place) }
    items.forEach((item, place) => {
      if (item.ids?.doi) first(doi, normalizeDoi(item.ids.doi), place)
      if (item.ids?.arxiv) first(arxiv, item.ids.arxiv, place)
      first(title, titleKey(item.title), place)
    })
    return { items, doi, arxiv, title }
  }
  return entry => {
    if (!entry) return null
    index ??= build()
    // As samePaper has it (lib/bibfile.mjs): one DOI, one arXiv id, or one title; the first such item of the library.
    const places = [index.doi.get(entry.doi), index.arxiv.get(entry.arxiv), entry.title.length >= 12 ? index.title.get(entry.title) : undefined].filter(place => place !== undefined)
    return places.length ? index.items[Math.min(...places)] : null
  }
}

/** The citations of a project and the verdicts they have, for an agent going through them. */
export function citationContexts({ sql, docs, projects, library }, projectId, user, { path, key, uncheckedOnly = false } = {}) {
  const bib = bibIndex(docs, projects, projectId)
  const inLibrary = libraryLookup(library, user)
  const verdicts = new Map(sql.all('SELECT key, sentence_hash AS hash, verdict, quote, page, match, note, agent, comment_id AS commentId FROM citation_checks WHERE project_id=?', projectId).map(row => [`${row.key}|${row.hash}`, row]))
  const out = []
  // Citations read so far, and the files that were not read to their end.
  let read = 0
  const cut = []
  for (const file of texFiles(projects, projectId)) {
    if (path && file.path !== path) continue
    if (read >= PROJECT_LIMIT) { cut.push(file.path); continue }
    const found = citationsIn(docs.text(file.id), { key: key || null, limit: Math.min(FILE_LIMIT, PROJECT_LIMIT - read) })
    read += found.length
    if (found.more) cut.push(file.path)
    for (const citation of found) {
      const works = citation.keys.map(citeKey => {
        const known = bib.get(citeKey)
        const item = inLibrary(known?.entry)
        const verdict = verdicts.get(`${citeKey}|${citation.hash}`)
        return Object.fromEntries(Object.entries({
          key: citeKey, title: known?.title || undefined, authors: known?.authors?.length ? known.authors : undefined, year: known?.year,
          itemId: item?.id, inBibliography: Boolean(known) || undefined,
          verdict: verdict ? { verdict: verdict.verdict, quote: verdict.quote || undefined, page: verdict.page ?? undefined, quoteFound: verdict.match ?? undefined, note: verdict.note || undefined, by: agentLabel(parseAgent(verdict.agent)) } : undefined,
        }).filter(([, value]) => value !== undefined))
      })
      if (uncheckedOnly && works.every(work => work.verdict)) continue
      out.push({ path: file.path, line: citation.line, sentence: citation.sentence, works })
    }
  }
  if (cut.length) out.cut = cut
  return out
}

/** The pages a quote is checked against as one text; null when none were sent. More than PAGES_LIMIT characters are not read. */
function pagesText(pages) {
  if (!pages) return null
  let size = 0
  for (const page of pages) size += String(page).length
  if (size > PAGES_LIMIT) throw new HttpError(400, `pages: ${size} characters, more than ${PAGES_LIMIT}: send the pages the passage is on, not the whole work`)
  return pages.join('\n\n')
}

/**
 * File a verdict on one citation: the citation of `key` in `path` nearest
 * `line` (or the one whose sentence holds `words`). `pages`: the text that was
 * read; the quote is checked against it.
 */
export function recordCitation({ sql, docs, projects, comments }, projectId, user, { path, key, line, words, verdict, quote = '', page = null, pages = null, note = '' }) {
  const read = quote ? pagesText(pages) : null
  const file = projects.readText(projectId, path)
  const found = citationsIn(file.text, { key })
  if (!found.length) throw new HttpError(400, `${key} is not cited in ${path}`)
  const squash = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  let citation = found.length === 1 ? found[0] : null
  if (!citation && words) citation = found.find(candidate => squash(candidate.sentence).includes(squash(words))) ?? null
  if (!citation && line) citation = [...found].sort((a, b) => Math.abs(a.line - line) - Math.abs(b.line - line))[0]
  if (!citation) throw new HttpError(400, `${key} is cited ${found.length}${found.more ? ' or more' : ''} times in ${path} (lines ${found.slice(0, 40).map(candidate => candidate.line).join(', ')}${found.length > 40 ? ' …' : ''}): give line, or words from the sentence`)
  const match = read !== null ? quoteMatch(read, quote) ?? 'not-found' : null
  const agent = acting()?.agent ?? null
  const previous = sql.get('SELECT id, comment_id AS commentId FROM citation_checks WHERE project_id=? AND key=? AND sentence_hash=?', projectId, key, citation.hash)
  let commentId = previous?.commentId ?? null
  // A doubt goes to the authors as a comment on the sentence; one thread per citation and sentence.
  if (['partial', 'unsupported'].includes(verdict) && !commentId && comments) {
    const label = verdict === 'unsupported' ? '不支持 / not supported' : '部分支持 / partly supported'
    const evidence = quote ? `\n${page ? `p. ${page}: ` : ''}“${quote.slice(0, 400)}”${match === 'not-found' ? ' (not found in the pages read)' : ''}` : ''
    commentId = comments.add(projectId, user, { fileId: file.id, start: citation.start, end: citation.end, quote: file.text.slice(citation.start, citation.end), content: `【引用核查 / Citation check · ${key}: ${label}】\n${note || ''}${evidence}`.trim(), byAgent: true }).id
  }
  sql.run(`INSERT INTO citation_checks (id,project_id,key,path,sentence_hash,sentence,verdict,quote,page,match,note,agent,user_id,comment_id,created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(project_id,key,sentence_hash) DO UPDATE SET path=excluded.path, sentence=excluded.sentence, verdict=excluded.verdict, quote=excluded.quote, page=excluded.page, match=excluded.match, note=excluded.note, agent=excluded.agent, user_id=excluded.user_id, comment_id=excluded.comment_id, created=excluded.created`,
  previous?.id ?? id(), projectId, key, path, citation.hash, citation.sentence.slice(0, 900), verdict, String(quote).slice(0, 600), page, match, String(note).slice(0, 1000), agentJson(agent), user.id, commentId, now())
  return { key, path, line: citation.line, sentence: citation.sentence, verdict, quoteFound: match ?? undefined, commentId: commentId ?? undefined }
}

/**
 * A verdict for a citation being proposed (cite with `support`): the sentence
 * at `at` in `path` as it is now, before the \\cite is in it — the key a
 * verdict is kept by leaves citations out, so it holds once the proposal is
 * accepted.
 */
export function recordAt({ sql, projects }, projectId, user, { path, at, key, verdict = 'supported', quote = '', page = null, pages = null, note = '' }) {
  const file = projects.readText(projectId, path)
  const { start, stop } = sentenceFinder(withoutComments(file.text))(at, at)
  const sentence = file.text.slice(start, stop).replace(/\s+/g, ' ').trim()
  // The citation is proposed by now: pages too long to read leave the quote unchecked rather than undo it.
  let read = null
  let unread
  try { read = quote ? pagesText(pages) : null } catch (error) { unread = error.message }
  const match = read !== null ? quoteMatch(read, quote) ?? 'not-found' : null
  const hash = sentenceKey(file.text.slice(start, stop))
  sql.run(`INSERT INTO citation_checks (id,project_id,key,path,sentence_hash,sentence,verdict,quote,page,match,note,agent,user_id,created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(project_id,key,sentence_hash) DO UPDATE SET verdict=excluded.verdict, quote=excluded.quote, page=excluded.page, match=excluded.match, note=excluded.note, agent=excluded.agent, user_id=excluded.user_id, created=excluded.created`,
  id(), projectId, key, path, hash, sentence.slice(0, 900), verdict, String(quote).slice(0, 600), page, match, String(note).slice(0, 1000), agentJson(acting()?.agent ?? null), user.id, now())
  return { key, verdict, quoteFound: match ?? undefined, ...(unread ? { unchecked: unread } : {}) }
}

/** The verdicts for the Submit panel, for the citations as they are now (shared/submission.js `extra`). */
export function citationFindings({ sql, docs, projects }, projectId) {
  const rows = sql.all(`SELECT c.key, c.sentence_hash AS hash, c.verdict, c.match, c.comment_id AS commentId, m.resolved FROM citation_checks c
    LEFT JOIN comments m ON m.id=c.comment_id WHERE c.project_id=?`, projectId)
  if (!rows.length) return []
  const byKey = new Map(rows.map(row => [`${row.key}|${row.hash}`, row]))
  const both = (zh, en) => ({ zh, en })
  const findings = []
  const counts = { supported: 0, partial: 0, unsupported: 0, other: 0, unchecked: 0 }
  let shown = 0
  let read = 0
  let cut = false
  for (const file of texFiles(projects, projectId)) {
    if (read >= PROJECT_LIMIT) { cut = true; break }
    const found = citationsIn(docs.text(file.id), { limit: Math.min(FILE_LIMIT, PROJECT_LIMIT - read) })
    read += found.length
    if (found.more) cut = true
    for (const citation of found) {
      for (const key of citation.keys) {
        const row = byKey.get(`${key}|${citation.hash}`)
        if (!row) { counts.unchecked += 1; continue }
        if (row.verdict === 'supported' && row.match !== 'not-found') { counts.supported += 1; continue }
        if (row.verdict === 'unsupported' || row.verdict === 'partial') {
          counts[row.verdict] += 1
          // Settled by the authors: the comment on it was resolved.
          if (row.resolved) continue
          if ((shown += 1) <= 15) findings.push({ id: `citecheck.${key}.${citation.line}`, level: row.verdict === 'unsupported' ? 'warn' : 'info', label: row.verdict === 'unsupported' ? both('被引文献不支持这句话', 'Cited work does not support the sentence') : both('被引文献只部分支持这句话', 'Cited work partly supports the sentence'), detail: both(key, key), path: file.path, line: citation.line })
          continue
        }
        counts.other += 1
      }
    }
  }
  const label = both('引用核查', 'Citations checked against sources')
  findings.push({ id: 'citecheck.summary', level: counts.unsupported && findings.some(finding => finding.level === 'warn') ? 'info' : 'ok', label, detail: both(`${counts.supported} 条有原文支持，${counts.partial + counts.unsupported} 条存疑，${counts.other} 条仅凭摘要或无法核对，${counts.unchecked} 条未核查${cut ? `（只读了前 ${read} 处引用）` : ''}`, `${counts.supported} supported by a passage, ${counts.partial + counts.unsupported} in doubt, ${counts.other} from the abstract or not checkable, ${counts.unchecked} not checked${cut ? ` (the first ${read} citations only)` : ''}`) })
  return findings
}

export const citeCheckTools = [
  {
    name: 'citation_contexts',
    title: 'Read citation contexts',
    effect: 'read',
    mcpDescription: 'List cited sentences, their sources, associated library items, and any saved verification verdicts.',
    role: 'viewer',
    description: 'Every citation in the paper with the sentence that makes it: file, line, sentence, and per cited key its title, authors, year, the library item that holds the work (its itemId: read its PDF with library_pdf_text where you run) and the verdict filed so far. Use it to check that cited works say what the paper says they do; file what you find with citation_record.',
    input: z.object({
      path: z.string().optional(), key: z.string().max(300).optional(), unchecked_only: z.boolean().optional().describe('Only citations without a verdict.'),
      limit: z.number().int().min(1).max(200).optional(), offset: z.number().int().min(0).optional(),
    }),
    async run({ projectId, user, services }, { path, key, unchecked_only: uncheckedOnly, limit = 40, offset = 0 }) {
      const all = citationContexts(services, projectId, user, { path, key, uncheckedOnly })
      // A file's citations past FILE_LIMIT and the project's past PROJECT_LIMIT were not read: said, with the files to ask for by `path` or `key`.
      const cut = all.cut ? { incomplete: `Only the first ${FILE_LIMIT} citations of a file and ${PROJECT_LIMIT} of the project are read in one call. Not read to the end: ${all.cut.slice(0, 20).join(', ')}${all.cut.length > 20 ? ' …' : ''}. Ask per file (path) or per work (key).` } : {}
      return { total: all.length, citations: all.slice(offset, offset + limit), ...(offset + limit < all.length ? { next: offset + limit } : {}), ...cut }
    },
  },
  {
    name: 'citation_record',
    title: 'Save citation verification',
    effect: 'change',
    mcpDescription: 'Save a verdict on whether a work supports the sentence that cites it, with a source quotation when required. A later verdict can replace the existing check.',
    role: 'editor',
    description: `File whether a cited work supports the sentence that cites it: verdict ${VERDICTS.join(', ')}. Read the work itself (its PDF: library_pdf_text), not your memory of it. supported/partial: give "quote", the passage it rests on, copied verbatim, with its "page", and "pages", the text you read: the quote is checked against it. abstract-only: you could read only the abstract. unsupported and partial become a comment on the sentence for the authors to settle; say in "note" what the work does say. Never remove or change a citation yourself.`,
    input: z.object({
      path: z.string(), key: z.string().min(1).max(300), line: z.number().int().min(1).optional(), words: z.string().max(300).optional().describe('Words of the sentence, when the key is cited more than once in the file.'),
      verdict: z.enum(VERDICTS), quote: z.string().max(600).optional(), page: z.number().int().min(1).max(100000).optional(),
      pages: z.array(z.string().max(120_000)).max(60).optional().describe(`The pages the passage is on, ${PAGES_LIMIT} characters in all at most.`), note: z.string().max(1000).optional(),
    }),
    async run({ projectId, user, services }, input) {
      if (['supported', 'partial'].includes(input.verdict) && !input.quote) throw new HttpError(400, 'quote: a supported or partly supported citation needs the passage it rests on')
      if (input.verdict === 'unsupported' && !input.note) throw new HttpError(400, 'note: say what the cited work does say')
      return recordCitation(services, projectId, user, input)
    },
  },
]
