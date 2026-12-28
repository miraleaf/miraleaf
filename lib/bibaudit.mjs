import { z } from 'zod'
import { HttpError, lru, now, parse, requireValue, sha } from './model.mjs'
import { MACRO_BUDGET, MAX_BIB_ENTRIES, bibEntries, bibSpans, lineCounter, replaceBibEntry, stringDefinitions } from './bibfile.mjs'
import { projectBib } from './bibliography.mjs'
import { samePaper as sameWork } from './published.mjs'
import { bibEntry } from '../shared/bibformat.js'
import { normalizeArxiv, normalizeDoi, titleKey, titleOverlap } from '../shared/capture.js'
import { parseCitations } from '../shared/ris.js'
import { isPreprintVenue, venueOf } from '../shared/venues.js'

/**
 * The audit of a project's bibliography: every entry of its .bib files,
 * whoever wrote it, is looked up where the paper is recorded — its DOI at
 * Crossref, its arXiv id at arXiv, its ISBN at Open Library, else its title on
 * arXiv and Crossref and then where conference papers are recorded (DBLP,
 * OpenReview, the proceedings: lib/published.mjs) — and its fields are held
 * against that one record.
 *
 * What it answers per entry:
 * - verified: a record of the same paper, fields in agreement (notes for
 *   small differences, such as the year of a preprint against its publication);
 * - mismatch: the same paper, but the entry's title, authors, year or venue
 *   disagree with the record (the fields are named, and an entry rewritten
 *   from the record is offered);
 * - hijacked: the entry's DOI or arXiv id is another paper's;
 * - not-found: the services answered and none has the paper;
 * - unverifiable: it could not be asked (a service out of reach), or is not
 *   where these services look (a Chinese-language work, a web page): a person
 *   confirms it by hand.
 * "Not found" is not "fabricated": the authors decide.
 *
 * Results are kept per entry text (project_meta "bibaudit"), so an entry is
 * looked up again only when it changes. A call works for a while and says
 * what is left, like the reading of a library's PDFs.
 */

const KEY = 'bibaudit'
const running = new Map()
const CJK = /[぀-ヿ㐀-鿿가-힯]/

/** The first MAX_ENTRIES entries of a project are audited and the rest counted (`more`): see MAX_BIB_ENTRIES in lib/bibfile.mjs. */
export const MAX_ENTRIES = MAX_BIB_ENTRIES

const entryHash = text => sha(String(text).replace(/\s+/g, ' ').trim()).slice(0, 24)

/** What a .bib entry says, as the library's BibTeX reader reads it, with arXiv ids written the usual ways. `macros`: the @string definitions it uses. */
function entryItem(entry, macros) {
  // Read once per text (the entry with the definitions it uses): the Refs panel asks for the audit's state every two seconds
  // while it runs, and reading an entry is some 40 µs — a quarter of a second for a bibliography of 5,000, each time.
  const source = `${macros}\n${entry}`
  const key = sha(source)
  const kept = read.get(key)
  if (kept) return kept.item
  const parsed = parseCitations(source, { filename: 'entry.bib' })
  let item = parsed.format === 'bibtex' ? parsed.items[0] ?? null : null
  if (item) {
    const arxiv = item.ids?.arxiv ?? bibEntries(entry)[0]?.arxiv ?? null
    item = frozen({ ...item, ids: { ...item.ids, ...(arxiv ? { arxiv } : {}) } })
  }
  read.set(key, { item, size: source.length + 400 })
  return item
}
// What was read, by the hash of its text: READ_CHARACTERS of entries in all, the least recently asked for dropped first; frozen, since every asker gets the same object.
const READ_CHARACTERS = 16_000_000
const read = lru(READ_CHARACTERS, entry => entry.size)
const frozen = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const part of Object.values(value)) frozen(part) } return value }

/** Every entry of the project's .bib files, with what identifies its text: the first MAX_ENTRIES, `more` on the list counting the others. */
function currentEntries(docs, projects, projectId) {
  const out = []
  const budget = { left: MACRO_BUDGET }
  let more = 0
  for (const file of projects.listFiles(projectId).filter(candidate => candidate.type === 'text' && candidate.path.endsWith('.bib'))) {
    const text = docs.text(file.id)
    const spans = bibSpans(text)
    const macros = out.length < MAX_ENTRIES ? stringDefinitions(text, budget) : null
    const lineOf = lineCounter(text)
    for (const span of spans) {
      if (out.length >= MAX_ENTRIES) { more += 1; continue }
      const entry = text.slice(span.start, span.end)
      out.push({ key: span.key, type: span.type, file: file.path, line: lineOf(span.start), hash: entryHash(entry), text: entry, item: entryItem(entry, macros.before(entry)) })
    }
  }
  out.more = more
  return out
}

function readState(sql, projectId) {
  const row = sql.get('SELECT value FROM project_meta WHERE project_id=? AND key=?', projectId, KEY)
  try { return row ? { results: {}, confirmed: {}, ...JSON.parse(row.value) } : { results: {}, confirmed: {} } } catch { return { results: {}, confirmed: {} } }
}
function writeState(sql, projectId, state) {
  sql.run(`INSERT INTO project_meta (project_id,key,value,updated) VALUES (?,?,?,?)
    ON CONFLICT(project_id,key) DO UPDATE SET value=excluded.value, updated=excluded.updated`, projectId, KEY, JSON.stringify(state), now())
}

const fold = text => String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
const familyOf = name => fold(String(name).includes(',') ? String(name).split(',')[0] : String(name).trim().split(/\s+/).pop()).replace(/[^a-z]/g, '')
const yearOf = item => Number((String(item?.date ?? item?.year ?? '').match(/\d{4}/) ?? [])[0]) || null

/** Where an entry and a record of (presumably) the same paper disagree: `fields` that are wrong, `notes` that are worth a look. */
export function compareEntry(item, record) {
  const fields = []
  const notes = []
  if (titleKey(item.title) !== titleKey(record.title)) {
    if (titleOverlap(item.title, record.title) >= 0.85) notes.push({ field: 'title', entry: item.title, record: record.title })
    else fields.push({ field: 'title', entry: item.title, record: record.title })
  }
  const mine = (item.authors ?? []).map(familyOf).filter(Boolean)
  const theirs = (record.authors ?? []).map(familyOf).filter(Boolean)
  if (mine.length && theirs.length) {
    const shared = mine.filter(name => theirs.includes(name)).length
    if (!shared) fields.push({ field: 'authors', entry: (item.authors ?? []).slice(0, 4).join('; '), record: (record.authors ?? []).slice(0, 4).join('; ') })
    else if (mine[0] !== theirs[0]) fields.push({ field: 'first author', entry: item.authors[0], record: record.authors[0] })
    // "and others" leaves names out on purpose; a list that is short of the record's by more than one, or long, is a sign of invented names.
    else if (!/others/i.test((item.authors ?? []).join(' ')) && (mine.length > theirs.length || (theirs.length <= 12 && theirs.length - mine.length > 1))) notes.push({ field: 'authors', entry: `${mine.length}`, record: `${theirs.length}` })
    if (mine.length > 2 && shared < Math.min(mine.length, theirs.length) / 2 && shared) fields.push({ field: 'authors', entry: (item.authors ?? []).slice(0, 4).join('; '), record: (record.authors ?? []).slice(0, 4).join('; ') })
  }
  const [a, b] = [yearOf(item), yearOf(record)]
  if (a && b && a !== b) (Math.abs(a - b) > 1 ? fields : notes).push({ field: 'year', entry: String(a), record: String(b) })
  const [va, vb] = [venueOf(item.venue ?? ''), venueOf(record.venue ?? '')]
  if (va && vb && va.id !== vb.id) fields.push({ field: 'venue', entry: item.venue, record: record.venue })
  else if (item.venue && record.venue && isPreprintVenue(item.venue) && !isPreprintVenue(record.venue)) notes.push({ field: 'venue', entry: item.venue, record: record.venue })
  return { fields, notes }
}

const brief = record => record && Object.fromEntries(Object.entries({
  title: record.title, authors: (record.authors ?? []).slice(0, 12), year: yearOf(record) ? String(yearOf(record)) : undefined, venue: record.venue || record.publisher || undefined,
  doi: record.ids?.doi, arxiv: record.ids?.arxiv, pages: record.pages || undefined, source: record.source,
}).filter(([, value]) => value !== undefined && value !== '' && !(Array.isArray(value) && !value.length)))

export function createBibAudit({ sql, docs, projects, library }) {
  /** One entry looked up: a verdict, the record it was held against, and what was asked that did not answer. */
  async function check(item, type) {
    const failures = []
    const attempt = async (label, action) => {
      try { return await action() } catch (error) {
        if (error?.status === 404) return null
        failures.push(`${label}: ${error.message}`)
        return null
      }
    }
    if (!item?.title && !item?.ids?.doi && !item?.ids?.arxiv) return { status: 'unverifiable', reason: 'no title and no identifier to look up' }
    const doi = item.ids?.doi ? normalizeDoi(item.ids.doi) : null
    const arxiv = item.ids?.arxiv ? normalizeArxiv(item.ids.arxiv) : null
    const isbn = item.ids?.isbn ?? null
    const judge = (record, source, how) => {
      // A record found by the entry's own identifier that is another paper: the identifier is wrong (or borrowed).
      if (how === 'id' && item.title && titleOverlap(item.title, record.title) < 0.5 && titleKey(item.title) !== titleKey(record.title)) return { status: 'hijacked', record: brief({ ...record, source }), reason: `${source} has ${doi ? 'this DOI' : arxiv ? 'this arXiv id' : 'this identifier'} as “${record.title}”` }
      const { fields, notes } = compareEntry(item, record)
      return { status: fields.length ? 'mismatch' : 'verified', fields, notes, record: brief({ ...record, source }) }
    }
    for (const [label, ids] of [['doi', doi && { doi }], ['arxiv', arxiv && { arxiv }], ['isbn', isbn && { isbn }]]) {
      if (!ids) continue
      const record = await attempt(label, () => library.resolve(ids))
      if (record) return judge(record, label === 'doi' ? 'Crossref' : label === 'arxiv' ? 'arXiv' : 'Open Library', 'id')
      if (!failures.some(failure => failure.startsWith(label))) {
        // The identifier answered "no such thing".
        if (label === 'doi') return { status: 'not-found', reason: `the DOI ${doi} does not resolve` }
        if (label === 'arxiv') return { status: 'not-found', reason: `arXiv has no ${arxiv}` }
      }
    }
    if (!item.title) return { status: 'unverifiable', reason: failures.join('; ') || 'no title to look up' }
    if (CJK.test(item.title)) return { status: 'unverifiable', reason: 'a Chinese, Japanese or Korean title: CNKI, Wanfang and the like are not asked — confirm it by hand' }
    if (['misc', 'online', 'electronic', 'www', 'webpage'].includes(type) && item.url && !/arxiv|doi\.org/i.test(item.url)) return { status: 'unverifiable', reason: 'a web page: pages are not fetched — confirm it by hand' }
    const wanted = { title: item.title, authors: item.authors ?? [] }
    const candidates = await attempt('search', () => library.search(item.title)) ?? []
    const exact = candidates.find(candidate => sameWork(wanted, candidate))
    if (exact) return judge({ ...exact, ids: { doi: exact.doi, arxiv: exact.arxiv } }, exact.source === 'arxiv' ? 'arXiv' : 'Crossref', 'title')
    // Conference papers without a DOI (NeurIPS, ICLR, ICML …): where they are recorded.
    const published = await attempt('published', () => library.lookupPublished({ ...item, title: item.title }))
    if (published?.found) return judge({ ...published.record, title: published.record.title ?? item.title }, published.via ?? 'proceedings', 'title')
    if (published?.failures?.length) failures.push(...published.failures)
    // A title that is nearly the same with an author in common: the entry is that paper with its title misspelt.
    const close = candidates.find(candidate => titleOverlap(item.title, candidate.title) >= 0.85 && (!wanted.authors.length || (candidate.authors ?? []).some(name => wanted.authors.map(familyOf).includes(familyOf(name)))))
    if (close) return judge({ ...close, ids: { doi: close.doi, arxiv: close.arxiv } }, close.source === 'arxiv' ? 'arXiv' : 'Crossref', 'title')
    if (failures.length && !candidates.length) return { status: 'unverifiable', reason: failures.slice(0, 3).join('; ') }
    return { status: 'not-found', reason: 'no record with this title on arXiv, Crossref, DBLP or OpenReview' }
  }

  /** An entry rewritten from the record, its key kept, as the project's target writes entries. */
  function fixFor(projectId, entry, result, once = {}) {
    if (result.status !== 'mismatch' || !result.record) return undefined
    // The project's target is read from its files: once for a run, not once per entry.
    const config = once.config ??= projectBib(sql, projects, projectId)
    const record = result.record
    const next = { ...entry.item, title: record.title ?? entry.item.title, authors: record.authors?.length ? record.authors : entry.item.authors, date: record.year ?? entry.item.date, ...(record.venue ? { venue: record.venue } : {}), ...(record.pages ? { pages: record.pages } : {}), ids: { ...entry.item.ids, ...(record.doi ? { doi: record.doi } : {}) } }
    try { return bibEntry(next, { target: config.target, venue: config.venue, key: entry.key }).text } catch { return undefined }
  }

  const shown = (entry, result, confirmed) => Object.fromEntries(Object.entries({
    key: entry.key, file: entry.file, line: entry.line, status: confirmed ? 'confirmed' : result?.status ?? 'unchecked', title: entry.item?.title,
    reason: result?.reason, fields: result?.fields?.length ? result.fields : undefined, notes: result?.notes?.length ? result.notes : undefined, record: result?.record,
    fix: result?.fix, checked: result?.checked, confirmed: confirmed ? { by: confirmed.by, at: confirmed.at, note: confirmed.note || undefined } : undefined,
  }).filter(([, value]) => value !== undefined))

  /**
   * Look entries up: all of them, or `keys`; those checked before and not
   * changed since are answered from the last time unless `again`. Works for
   * `budgetMs` and says how many are left (`remaining`).
   */
  async function run(user, projectId, { keys = null, again = false, budgetMs = 40_000 } = {}) {
    const entries = currentEntries(docs, projects, projectId).filter(entry => !keys || keys.includes(entry.key))
    if (keys) requireValue(entries.length, `没有这些条目 / no such entries: ${keys.join(', ')}`, 404)
    const state = readState(sql, projectId)
    const started = Date.now()
    let remaining = 0
    // What was found is written every two seconds and at the end, not after every entry: the state of a long
    // bibliography is megabytes, and reading and writing it once per entry made an audit cost the square of its length.
    const found = new Map()
    const once = {}
    let written = Date.now()
    const write = () => {
      if (!found.size) return
      // Read again before writing: the state may have been changed meanwhile (a confirmation, a run of a collaborator).
      const latest = readState(sql, projectId)
      for (const [hash, result] of found) latest.results[hash] = result
      latest.run = { at: now(), by: user.id }
      writeState(sql, projectId, latest)
      found.clear()
      written = Date.now()
    }
    try {
      for (const entry of entries) {
        if (state.confirmed[entry.hash] || (state.results[entry.hash] && !again)) continue
        if (Date.now() - started > budgetMs) { remaining += 1; continue }
        const result = await check(entry.item, entry.type).catch(error => ({ status: 'unverifiable', reason: error.message }))
        result.checked = now()
        result.fix = fixFor(projectId, entry, result, once)
        found.set(entry.hash, state.results[entry.hash] = { key: entry.key, ...result })
        if (Date.now() - written > 2000) write()
      }
    } finally { write() }
    // Results of entries that are gone are dropped.
    const live = new Set(currentEntries(docs, projects, projectId).map(entry => entry.hash))
    const final = readState(sql, projectId)
    for (const hash of Object.keys(final.results)) if (!live.has(hash)) delete final.results[hash]
    for (const hash of Object.keys(final.confirmed)) if (!live.has(hash)) delete final.confirmed[hash]
    writeState(sql, projectId, final)
    return { ...report(projectId), remaining }
  }

  /** The audit as it stands for the entries as they are now. */
  function report(projectId) {
    const state = readState(sql, projectId)
    const current = currentEntries(docs, projects, projectId)
    const entries = current.map(entry => shown(entry, state.results[entry.hash], state.confirmed[entry.hash]))
    const counts = {}
    for (const entry of entries) counts[entry.status] = (counts[entry.status] ?? 0) + 1
    // `more`: entries past the first MAX_ENTRIES, which are not audited.
    return { entries, counts, lastRun: state.run?.at ?? null, running: running.has(projectId), ...(current.more ? { more: current.more } : {}) }
  }

  /** A person's word that an entry is right (a work the services do not hold), or taking it back. */
  function confirm(user, projectId, key, { confirmed = true, note = '' } = {}) {
    const entry = currentEntries(docs, projects, projectId).find(candidate => candidate.key === key)
    requireValue(entry, `没有这个条目 / no such entry: ${key}`, 404)
    const state = readState(sql, projectId)
    if (confirmed) state.confirmed[entry.hash] = { key, by: user.name, userId: user.id, at: now(), note: String(note).slice(0, 300) }
    else delete state.confirmed[entry.hash]
    writeState(sql, projectId, state)
    sql.event?.(projectId, user.id, 'bibliography.confirm', { key, confirmed })
    return report(projectId)
  }

  /** A person takes the entry the record gives for a mismatched one (key kept): written into the file, as the Refs panel's other replacements are. */
  function fix(user, projectId, key) {
    const entry = currentEntries(docs, projects, projectId).find(candidate => candidate.key === key)
    requireValue(entry, `没有这个条目 / no such entry: ${key}`, 404)
    const result = readState(sql, projectId).results[entry.hash]
    requireValue(result?.fix, '这个条目没有可替换的记录 / no record to take for this entry: audit it first', 409)
    const file = projects.listFiles(projectId).find(candidate => candidate.path === entry.file)
    const before = docs.text(file.id)
    const replaced = replaceBibEntry(before, key, result.fix)
    requireValue(replaced !== null, '条目已被改动 / the entry changed: audit it again', 409)
    projects.editText(projectId, user, file.id, replaced, 'bibliography.update', { file: entry.file, key, from: 'audit' })
    return report(projectId)
  }

  /** A run in the background for the Refs panel: it asks again while `running` is true. */
  function start(user, projectId, options = {}) {
    if (!running.has(projectId)) {
      const job = run(user, projectId, { ...options, budgetMs: 10 * 60_000 }).catch(error => console.error('[bib audit]', error.message)).finally(() => running.delete(projectId))
      running.set(projectId, job)
    }
    return report(projectId)
  }

  return { run, report, confirm, fix, start, check }
}

/** The audit's findings for the Submit panel, for the entries as they are now (shared/submission.js `extra`). */
export function auditFindings({ sql, docs, projects }, projectId) {
  const row = sql.get('SELECT value FROM project_meta WHERE project_id=? AND key=?', projectId, KEY)
  if (!row) return []
  let state
  try { state = { results: {}, confirmed: {}, ...JSON.parse(row.value) } } catch { return [] }
  const entries = currentEntries(docs, projects, projectId)
  const findings = []
  const both = (zh, en) => ({ zh, en })
  const at = entry => ({ path: entry.file, line: entry.line })
  const counted = { verified: 0, unchecked: 0, unverifiable: 0 }
  const shown = { hijacked: 0, 'not-found': 0, mismatch: 0 }
  for (const entry of entries) {
    if (state.confirmed[entry.hash]) { counted.verified += 1; continue }
    const result = state.results[entry.hash]
    if (!result) { counted.unchecked += 1; continue }
    if (result.status === 'verified') { counted.verified += 1; continue }
    if (result.status === 'unverifiable') { counted.unverifiable += 1; continue }
    if ((shown[result.status] += 1) > 15) continue
    if (result.status === 'hijacked') findings.push({ id: `bibaudit.hijacked.${entry.key}`, level: 'error', label: both('参考文献的标识符属于另一篇论文', 'Reference identifier belongs to another paper'), detail: both(`${entry.key}：${result.reason}`, `${entry.key}: ${result.reason}`), ...at(entry) })
    if (result.status === 'not-found') findings.push({ id: `bibaudit.notfound.${entry.key}`, level: 'warn', label: both('查不到这条参考文献', 'Reference not found'), detail: both(`${entry.key}：在 Crossref、arXiv、DBLP、OpenReview 都没有找到`, `${entry.key}: ${result.reason}`), ...at(entry) })
    if (result.status === 'mismatch') findings.push({ id: `bibaudit.mismatch.${entry.key}`, level: 'warn', label: both('参考文献与记录不符', 'Reference differs from its record'), detail: both(`${entry.key}：${result.fields.map(field => field.field).join('、')}`, `${entry.key}: ${result.fields.map(field => field.field).join(', ')}`), ...at(entry) })
  }
  const label = both('参考文献核对', 'References audited')
  if (entries.more) findings.push({ id: 'bibaudit.more', level: 'info', label, detail: both(`只核对前 ${MAX_ENTRIES} 条，另有 ${entries.more} 条未核对`, `only the first ${MAX_ENTRIES} entries are audited: ${entries.more} more are not`) })
  if (counted.unverifiable) findings.push({ id: 'bibaudit.unverifiable', level: 'info', label, detail: both(`${counted.unverifiable} 条无法自动核对，请人工确认`, `${counted.unverifiable} could not be looked up: confirm them by hand`) })
  if (counted.unchecked) findings.push({ id: 'bibaudit.unchecked', level: 'info', label, detail: both(`${counted.unchecked} 条改动后尚未核对`, `${counted.unchecked} not checked since they changed`) })
  if (counted.verified && !findings.some(finding => finding.level !== 'info')) findings.push({ id: 'bibaudit.ok', level: 'ok', label, detail: both(`${counted.verified} / ${entries.length} 条已核实`, `${counted.verified} / ${entries.length} verified`) })
  return findings
}

const auditInput = z.object({
  keys: z.array(z.string().min(1).max(300)).max(500).optional().describe('Only these entries (citation keys); all of them without.'),
  again: z.boolean().optional().describe('Look up entries checked before as well.'),
})

export const bibAuditTools = [
  {
    name: 'bib_audit',
    title: 'Check and record bibliography findings',
    effect: 'change',
    mcpDescription: 'Verify project bibliography entries against public bibliographic records and save the findings in the project. Returns remaining entries and mismatches.',
    role: 'viewer',
    description: 'Check every entry of the project\'s .bib files against where the paper is recorded — its DOI at Crossref, its arXiv id at arXiv, else its title on arXiv, Crossref, DBLP and OpenReview — and hold its fields to that record. Per entry: verified, mismatch (with the fields that disagree and an entry rewritten from the record, key kept), hijacked (its DOI or arXiv id is another paper\'s), not-found, unverifiable (a service out of reach, a Chinese-language work, a web page: a person confirms those), confirmed (a person did). "not-found" is not proof of fabrication: report it to the authors, do not delete entries. An entry checked before is answered from then until its text changes. Works for about 40 seconds: call again while `remaining` is above 0. To correct an entry, propose_edit the .bib with the `fix` text.',
    input: auditInput,
    async run({ projectId, user, services }, { keys, again }) {
      if (!services.library) throw new HttpError(503, 'reference lookup is not available on this server')
      const audit = createBibAudit(services)
      const result = await audit.run(user, projectId, { keys, again })
      return {
        counts: result.counts, remaining: result.remaining, ...(result.more ? { notAudited: `${result.more} entries past the first ${MAX_ENTRIES} are not audited` } : {}),
        entries: result.entries.filter(entry => entry.status !== 'verified' && entry.status !== 'confirmed').slice(0, 200),
        verified: result.entries.filter(entry => entry.status === 'verified' || entry.status === 'confirmed').map(entry => entry.key),
      }
    },
  },
]

export const confirmInput = z.object({ key: z.string().min(1).max(300), confirmed: z.boolean().default(true), note: z.string().max(300).default('') })
export { parse }
