import { z } from 'zod'
import { HttpError, id, now, sha } from './model.mjs'
import { bibEntries, bibSpans, samePaper } from './bibfile.mjs'
import { quoteMatch } from '../shared/capture.js'
import { parseCitations } from '../shared/ris.js'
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
const CITE = /\\(?:[cC]ite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite)\*?\s*((?:\[[^\]]*\]\s*)*)\{([^}]*)\}/g
const ABBREVIATION = /(?:\b(?:al|e\.g|i\.e|etc|cf|vs|Fig|Figs|Eq|Eqs|Sec|Secs|Tab|No|Ref|Refs|resp|approx|Dr|Prof|Mr|Ms)|\b[A-Z])$/

/** Comments blanked out, offsets kept. */
const withoutComments = text => String(text).replace(/(^|[^\\])%[^\n]*/g, (match, lead) => lead + ' '.repeat(match.length - lead.length))

/** The bounds of the sentence around `at`: a full stop that ends a sentence, a blank line, an \item, a heading or an environment's edge. */
function sentenceAround(text, at, end) {
  let start = 0
  for (let cursor = at - 1; cursor > 0; cursor -= 1) {
    const char = text[cursor]
    if (char === '\n' && /\n\s*$/.test(text.slice(Math.max(0, cursor - 40), cursor))) { start = cursor + 1; break }
    if ('.!?。！？'.includes(char) && /\s/.test(text[cursor + 1] ?? ' ') && !ABBREVIATION.test(text.slice(Math.max(0, cursor - 8), cursor))) { start = cursor + 1; break }
    if (char === '}' && /\\(?:(?:sub)*section|paragraph|chapter|caption)\*?\{[^{}]*$/.test(text.slice(Math.max(0, cursor - 200), cursor))) { start = cursor + 1; break }
    if (char === '\\' && /^\\(item|begin|end)\b/.test(text.slice(cursor, cursor + 7))) { start = cursor + text.slice(cursor).match(/^\\(?:item|begin\{[^}]*\}|end\{[^}]*\})/)[0].length; break }
  }
  let stop = text.length
  for (let cursor = end; cursor < text.length; cursor += 1) {
    const char = text[cursor]
    if (char === '\n' && /^\s*\n/.test(text.slice(cursor + 1, cursor + 40))) { stop = cursor; break }
    if ('.!?。！？'.includes(char) && /\s|$/.test(text[cursor + 1] ?? '') && !ABBREVIATION.test(text.slice(Math.max(0, cursor - 8), cursor))) { stop = cursor + 1; break }
    if (char === '\\' && /^\\(item|begin|end)\b/.test(text.slice(cursor, cursor + 7))) { stop = cursor; break }
  }
  return { start, stop }
}

/** A sentence as its verdict is kept: citations and spacing left out. */
export const sentenceKey = sentence => sha(String(sentence).replace(CITE, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 24)

/** Every citation in a LaTeX text: where, which keys, and the sentence around it. */
export function citationsIn(text) {
  const source = withoutComments(text)
  const out = []
  for (const match of source.matchAll(CITE)) {
    const keys = match[2].split(',').map(key => key.trim()).filter(key => key && key !== '*')
    if (!keys.length) continue
    const { start, stop } = sentenceAround(source, match.index, match.index + match[0].length)
    const sentence = text.slice(start, stop).replace(/\s+/g, ' ').trim()
    out.push({ at: match.index, line: text.slice(0, match.index).split('\n').length, keys, start, end: stop, sentence: sentence.length > 900 ? `${sentence.slice(0, 900)}…` : sentence, hash: sentenceKey(text.slice(start, stop)) })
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
    const ids = new Map(bibEntries(text, file.path).map(entry => [entry.key, entry]))
    for (const span of bibSpans(text)) {
      if (index.has(span.key)) continue
      const item = parseCitations(text.slice(span.start, span.end), { filename: 'entry.bib' }).items?.[0] ?? {}
      index.set(span.key, { entry: ids.get(span.key), title: item.title ?? '', authors: (item.authors ?? []).slice(0, 4), year: String(item.date ?? '').slice(0, 4) || undefined })
    }
  }
  return index
}

/** Library items of the person, by what identifies their paper, to name the item whose PDF holds a cited work. */
function libraryLookup(library, user) {
  if (!library) return () => null
  let items = null
  return entry => {
    if (!entry) return null
    items ??= library.collections(user).flatMap(collection => library.items(user, collection.id)).filter(item => item.kind !== 'concept')
    return items.find(item => samePaper(entry, item)) ?? null
  }
}

/** The citations of a project and the verdicts they have, for an agent going through them. */
export function citationContexts({ sql, docs, projects, library }, projectId, user, { path, key, uncheckedOnly = false } = {}) {
  const bib = bibIndex(docs, projects, projectId)
  const inLibrary = libraryLookup(library, user)
  const verdicts = new Map(sql.all('SELECT key, sentence_hash AS hash, verdict, quote, page, match, note, agent, comment_id AS commentId FROM citation_checks WHERE project_id=?', projectId).map(row => [`${row.key}|${row.hash}`, row]))
  const out = []
  for (const file of texFiles(projects, projectId)) {
    if (path && file.path !== path) continue
    for (const citation of citationsIn(docs.text(file.id))) {
      if (key && !citation.keys.includes(key)) continue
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
  return out
}

/**
 * File a verdict on one citation: the citation of `key` in `path` nearest
 * `line` (or the one whose sentence holds `words`). `pages`: the text that was
 * read; the quote is checked against it.
 */
export function recordCitation({ sql, docs, projects, comments }, projectId, user, { path, key, line, words, verdict, quote = '', page = null, pages = null, note = '' }) {
  const file = projects.readText(projectId, path)
  const found = citationsIn(file.text).filter(citation => citation.keys.includes(key))
  if (!found.length) throw new HttpError(400, `${key} is not cited in ${path}`)
  const squash = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  let citation = found.length === 1 ? found[0] : null
  if (!citation && words) citation = found.find(candidate => squash(candidate.sentence).includes(squash(words))) ?? null
  if (!citation && line) citation = [...found].sort((a, b) => Math.abs(a.line - line) - Math.abs(b.line - line))[0]
  if (!citation) throw new HttpError(400, `${key} is cited ${found.length} times in ${path} (lines ${found.map(candidate => candidate.line).join(', ')}): give line, or words from the sentence`)
  const match = quote && pages ? quoteMatch(pages.join('\n\n'), quote) ?? 'not-found' : null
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
  const { start, stop } = sentenceAround(withoutComments(file.text), at, at)
  const sentence = file.text.slice(start, stop).replace(/\s+/g, ' ').trim()
  const match = quote && pages ? quoteMatch(pages.join('\n\n'), quote) ?? 'not-found' : null
  const hash = sentenceKey(file.text.slice(start, stop))
  sql.run(`INSERT INTO citation_checks (id,project_id,key,path,sentence_hash,sentence,verdict,quote,page,match,note,agent,user_id,created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(project_id,key,sentence_hash) DO UPDATE SET verdict=excluded.verdict, quote=excluded.quote, page=excluded.page, match=excluded.match, note=excluded.note, agent=excluded.agent, user_id=excluded.user_id, created=excluded.created`,
  id(), projectId, key, path, hash, sentence.slice(0, 900), verdict, String(quote).slice(0, 600), page, match, String(note).slice(0, 1000), agentJson(acting()?.agent ?? null), user.id, now())
  return { key, verdict, quoteFound: match ?? undefined }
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
  for (const file of texFiles(projects, projectId)) {
    for (const citation of citationsIn(docs.text(file.id))) {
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
  findings.push({ id: 'citecheck.summary', level: counts.unsupported && findings.some(finding => finding.level === 'warn') ? 'info' : 'ok', label, detail: both(`${counts.supported} 条有原文支持，${counts.partial + counts.unsupported} 条存疑，${counts.other} 条仅凭摘要或无法核对，${counts.unchecked} 条未核查`, `${counts.supported} supported by a passage, ${counts.partial + counts.unsupported} in doubt, ${counts.other} from the abstract or not checkable, ${counts.unchecked} not checked`) })
  return findings
}

export const citeCheckTools = [
  {
    name: 'citation_contexts',
    role: 'viewer',
    description: 'Every citation in the paper with the sentence that makes it: file, line, sentence, and per cited key its title, authors, year, the library item that holds the work (its itemId: read its PDF with library_pdf_text where you run) and the verdict filed so far. Use it to check that cited works say what the paper says they do; file what you find with citation_record.',
    input: z.object({
      path: z.string().optional(), key: z.string().max(300).optional(), unchecked_only: z.boolean().optional().describe('Only citations without a verdict.'),
      limit: z.number().int().min(1).max(200).optional(), offset: z.number().int().min(0).optional(),
    }),
    async run({ projectId, user, services }, { path, key, unchecked_only: uncheckedOnly, limit = 40, offset = 0 }) {
      const all = citationContexts(services, projectId, user, { path, key, uncheckedOnly })
      return { total: all.length, citations: all.slice(offset, offset + limit), ...(offset + limit < all.length ? { next: offset + limit } : {}) }
    },
  },
  {
    name: 'citation_record',
    role: 'editor',
    description: `File whether a cited work supports the sentence that cites it: verdict ${VERDICTS.join(', ')}. Read the work itself (its PDF: library_pdf_text), not your memory of it. supported/partial: give "quote", the passage it rests on, copied verbatim, with its "page", and "pages", the text you read: the quote is checked against it. abstract-only: you could read only the abstract. unsupported and partial become a comment on the sentence for the authors to settle; say in "note" what the work does say. Never remove or change a citation yourself.`,
    input: z.object({
      path: z.string(), key: z.string().min(1).max(300), line: z.number().int().min(1).optional(), words: z.string().max(300).optional().describe('Words of the sentence, when the key is cited more than once in the file.'),
      verdict: z.enum(VERDICTS), quote: z.string().max(600).optional(), page: z.number().int().min(1).max(100000).optional(),
      pages: z.array(z.string().max(120_000)).max(60).optional(), note: z.string().max(1000).optional(),
    }),
    async run({ projectId, user, services }, input) {
      if (['supported', 'partial'].includes(input.verdict) && !input.quote) throw new HttpError(400, 'quote: a supported or partly supported citation needs the passage it rests on')
      if (input.verdict === 'unsupported' && !input.note) throw new HttpError(400, 'note: say what the cited work does say')
      return recordCitation(services, projectId, user, input)
    },
  },
]
