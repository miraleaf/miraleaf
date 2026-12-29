import { z } from 'zod'
import { HttpError, now, parse, requireValue } from './model.mjs'
import { MACRO_BUDGET, MAX_BIB_ENTRIES, appendBib, bibEntries, bibSpans, bibliographyFile, citedKeys, lineCounter, namedBibFiles, replaceBibEntry, samePaper, stringDefinitions } from './bibfile.mjs'
import { publishedPatch } from './published.mjs'
import { BIB_TARGETS, bibEntry, bibTarget, bibTitleKey, detectBibTarget, entryIssues, formatBib, isPreprint } from '../shared/bibformat.js'
import { citeKey } from '../shared/capture.js'
import { parseCitations } from '../shared/ris.js'
import { parsePreamble } from '../shared/texdoc.js'
import { venueLabel } from '../shared/venues.js'

/**
 * A project's bibliography as the library sees it: which submission target
 * its reference list is written for, which .bib file is its own, what that
 * file holds and how each entry stands (cited or not, a preprint, missing
 * fields), and the two things done to it from the library — importing saved
 * papers as entries in the target's conventions, and replacing an entry by
 * the published version of its paper. Both are a person's own edits and are
 * written straight into the file, where collaborators see them arrive.
 */

const KEY = 'bibliography'
const VENUE_FORMS = ['official', 'abbr', 'short']
const settingsInput = z.object({
  target: z.enum(BIB_TARGETS.map(target => target.id)).nullable().optional(),
  venue: z.enum(VENUE_FORMS).nullable().optional(),
  file: z.string().trim().max(300).nullable().optional(),
}).strip()

/** What a project's members chose for its bibliography (project_meta, key "bibliography"); empty when nothing was chosen. */
export function bibSettings(sql, projectId) {
  const row = sql.get('SELECT value FROM project_meta WHERE project_id=? AND key=?', projectId, KEY)
  try { return row ? settingsInput.parse(JSON.parse(row.value)) : {} } catch { return {} }
}

/**
 * The target a project's reference list is written for: the one chosen, else
 * the one its source names (the main file's class, style package and
 * \bibliographystyle; the style is looked for in the other .tex files when
 * the main file leaves it to an \input), else plain BibTeX.
 */
export function projectBib(sql, projects, projectId) {
  const settings = bibSettings(sql, projectId)
  const main = sql.get('SELECT main FROM projects WHERE id=?', projectId)?.main ?? 'main.tex'
  const texts = projects.listFiles(projectId).filter(file => file.type === 'text' && file.path.endsWith('.tex'))
  let preamble = null
  try { preamble = parsePreamble(projects.readText(projectId, main).text) } catch { /* no main file yet */ }
  if (preamble && !preamble.bibstyle) {
    for (const file of texts) {
      if (file.path === main) continue
      const style = projects.readText(projectId, file.path).text.match(/^[^%\n]*\\bibliographystyle\s*\{([^}]+)\}/m)?.[1]
      if (style) { preamble = { ...preamble, bibstyle: style.trim() }; break }
    }
  }
  const detected = detectBibTarget(preamble)
  const id = settings.target ?? detected ?? 'plain'
  const target = bibTarget(id)
  return { target: id, detected, chosen: settings.target ?? null, venue: settings.venue ?? target.venue, venueChosen: settings.venue ?? null, bst: preamble?.bibstyle ?? null, file: settings.file ?? null }
}

export function createBibliography({ sql, docs, projects, library, bus }) {
  const textFiles = projectId => projects.listFiles(projectId).filter(file => file.type === 'text')

  function configure(user, projectId, input) {
    const next = { ...bibSettings(sql, projectId), ...parse(settingsInput, input) }
    for (const [name, value] of Object.entries(next)) if (value === null || value === '') delete next[name]
    if (next.file) requireValue(textFiles(projectId).some(file => file.path === next.file && file.path.endsWith('.bib')), '项目里没有这个 .bib 文件 / the project has no such .bib file', 404)
    sql.run(`INSERT INTO project_meta (project_id,key,value,updated) VALUES (?,?,?,?)
      ON CONFLICT(project_id,key) DO UPDATE SET value=excluded.value, updated=excluded.updated`, projectId, KEY, JSON.stringify(next), now())
    sql.event?.(projectId, user.id, 'bibliography.settings', next)
    bus?.emit(projectId, { type: 'bibliography' })
    return overview(user, projectId)
  }

  /** The .bib file entries are added to: the one chosen, else the one the paper names, else its first (never library.bib). */
  function ownFile(projectId, settings = bibSettings(sql, projectId)) {
    const files = textFiles(projectId)
    return (settings.file ? files.find(file => file.path === settings.file) : null) ?? bibliographyFile(files, docs)
  }

  /** One entry of a .bib text as an item (what the library's BibTeX reader makes of it), with the file's @string macros in reach. */
  function entryItem(text, span, macros) {
    const parsed = parseCitations(`${macros}\n${text.slice(span.start, span.end)}`, { filename: 'entry.bib' })
    const item = parsed.format === 'bibtex' ? parsed.items[0] ?? null : null
    // An arXiv id written the usual ways the reader does not take for one: journal = {arXiv preprint arXiv:1706.03762}, a link in a note.
    const arxiv = item && !item.ids?.arxiv ? bibEntries(text.slice(span.start, span.end))[0]?.arxiv : null
    return arxiv ? { ...item, ids: { ...item.ids, arxiv } } : item
  }
  const macrosOf = text => (String(text).match(/@string\s*\{[^@]*?\}\s*$/gim) ?? []).join('\n')

  /**
   * The project's bibliography: its target, its .bib files, every entry with
   * how often it is cited and what it lacks, and the keys the paper cites
   * that no file defines.
   */
  function overview(user, projectId) {
    const config = projectBib(sql, projects, projectId)
    const files = textFiles(projectId)
    const bibs = files.filter(file => file.path.endsWith('.bib'))
    const own = ownFile(projectId, { file: config.file })
    const counts = new Map()
    let all = false
    const tex = files.filter(file => file.path.endsWith('.tex'))
    for (const file of tex) all = citedKeys(docs.text(file.id), counts).all || all
    const named = namedBibFiles(tex, file => docs.text(file.id))
    const entries = []
    const defined = new Set()
    // The first MAX_BIB_ENTRIES entries are listed and the rest counted (`more`); each is read with the @string
    // definitions it names, and lines are counted once per file (every entry was read after every definition of its
    // file, and the lines before it split again: 20,000 short entries held the server for six seconds).
    const budget = { left: MACRO_BUDGET }
    let more = 0
    for (const file of bibs) {
      const text = docs.text(file.id)
      const macros = stringDefinitions(text, budget)
      const lineOf = lineCounter(text)
      for (const span of bibSpans(text)) {
        defined.add(span.key)
        if (entries.length >= MAX_BIB_ENTRIES) { more += 1; continue }
        const item = entryItem(text, span, macros.before(text.slice(span.start, span.end))) ?? { kind: 'paper', title: '' }
        const issues = entryIssues(item, { target: config.target })
        const year = (item.date ?? '').slice(0, 4)
        entries.push({
          key: span.key, file: file.path, line: lineOf(span.start), type: span.type, title: item.title ?? '', authors: (item.authors ?? []).slice(0, 3), authorCount: item.authors?.length ?? 0, year,
          venue: item.venue ? venueLabel(item.venue, year) : item.publisher ?? '', cited: counts.get(span.key) ?? 0,
          preprint: issues.preprint, missing: issues.missing, weak: issues.weak,
          doi: item.ids?.doi ?? null, arxiv: item.ids?.arxiv ?? null, titleKey: bibTitleKey(item.title),
        })
      }
    }
    return {
      ...config, targets: BIB_TARGETS.map(target => ({ id: target.id, name: target.name })), files: bibs.map(file => file.path), own: own?.path ?? null,
      // Whether the paper reads the file at all: entries in a .bib nothing names never reach the reference list.
      linked: own ? named.some(name => own.path === name || own.path.endsWith(`/${name}`)) : false, nociteAll: all,
      entries, ...(more ? { more } : {}), undefined: [...counts].filter(([key]) => !defined.has(key)).map(([key, count]) => ({ key, count })),
    }
  }

  const importInput = z.union([z.strictObject({ projectItemId: z.uuid() }), z.object({ itemIds: z.array(z.uuid()).min(1).max(100), lookup: z.boolean().default(true), file: z.string().trim().max(300).optional() })])

  /**
   * Add library items to the project's .bib as entries in its target's
   * conventions. An item the bibliography already has (same DOI, arXiv id or
   * title) is not added again: its key is answered. A preprint is first looked
   * up for a published version (`lookup`), and the entry is that version's;
   * the library item is brought up to date when the caller may edit it.
   * Without a .bib file one is made (references.bib).
   */
  async function importItems(user, projectId, input) {
    const { projectItemId, itemIds, lookup, file: wanted } = parse(importInput, input)
    const config = projectBib(sql, projects, projectId)
    const items = projectItemId ? [library.projectLibrary.read(user, projectId, projectItemId)]
      : [...new Set(itemIds)].map(itemId => library.get(user, itemId))
    requireValue(!items.some(item => item.kind === 'concept'), '概念不是文献：请引用提出它的论文 / a concept is not a source: cite the paper that proposes it')
    const scan = () => textFiles(projectId).filter(file => file.path.endsWith('.bib')).flatMap(file => bibEntries(docs.text(file.id), file.path))
    let known = scan()
    const results = []
    const adding = []
    for (const original of items) {
      const have = known.find(entry => samePaper(entry, original))
      if (have) { results.push({ itemId: original.id, title: original.title, key: have.key, file: have.file, status: 'existing' }); continue }
      let item = original
      let found = null
      if (lookup && item.kind === 'paper' && isPreprint(item)) {
        // The lookup asks other sites: when they cannot be reached the paper is still imported, as the preprint it is known as.
        found = await library.findPublished(user, item.id, { apply: item.role !== 'viewer' }).catch(error => ({ found: false, failures: [error.message] }))
        if (found.found) item = found.item
      }
      adding.push({ original, item, found })
    }
    if (!adding.length) return { ...summary(config), file: results[0]?.file ?? null, results }

    let target = (wanted ? textFiles(projectId).find(file => file.path === wanted && file.path.endsWith('.bib')) : null) ?? ownFile(projectId, { file: config.file })
    let created = null
    if (!target) {
      created = 'references.bib'
      target = { id: projects.addFile(projectId, user, created, Buffer.from('')), path: created }
    }
    // The lookups took a while: what the file holds now decides, not what it held when they began.
    known = scan()
    const taken = new Set(known.map(entry => entry.key))
    const entries = []
    for (const { original, item, found } of adding) {
      const have = known.find(entry => samePaper(entry, item) || samePaper(entry, original))
      if (have) { results.push({ itemId: original.id, title: original.title, key: have.key, file: have.file, status: 'existing' }); continue }
      const base = item.citeKey || citeKey(item, new Set())
      let key = base
      for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`
      taken.add(key)
      const entry = bibEntry(item, { target: config.target, venue: config.venue, key })
      entries.push(entry.text)
      const issues = entryIssues(item, { target: config.target })
      results.push({
        itemId: original.id, title: item.title, key, file: target.path, status: 'added', type: entry.type, entry: entry.text,
        preprint: entry.preprint, missing: issues.missing, weak: issues.weak,
        ...(found ? { looked: true, published: Boolean(found.found), via: found.source ?? found.via ?? null, failures: found.failures ?? [] } : {}),
        // The item's identity changed with its DOI: a PDF kept on the caller's computer follows it.
        ...(found?.item?.previousKey ? { previousKey: found.item.previousKey, itemKey: found.item.key } : {}),
      })
    }
    if (entries.length) {
      const before = docs.text(target.id)
      const after = appendBib(before, entries.join('\n\n'))
      projects.editText(projectId, user, target.id, after, 'bibliography.import',
        { file: target.path, keys: results.filter(result => result.status === 'added').map(result => result.key) })
      bus?.emit(projectId, { type: 'files' })
    }
    return { ...summary(config), file: target.path, created, results }
  }
  const summary = config => ({ target: config.target, venue: config.venue })

  /**
   * An entry of the project's own .bib, looked up for its published version
   * or for the venue's full record. Answers the entry it would become, in the
   * target's conventions and with its key kept; `apply` writes it in place.
   */
  async function checkEntry(user, projectId, key, { apply = false, force = false } = {}) {
    const config = projectBib(sql, projects, projectId)
    const file = textFiles(projectId).filter(candidate => candidate.path.endsWith('.bib')).find(candidate => bibSpans(docs.text(candidate.id)).some(span => span.key === key))
    requireValue(file, `没有这个条目 / no such entry: ${key}`, 404)
    const text = docs.text(file.id)
    const span = bibSpans(text).find(candidate => candidate.key === key)
    const item = entryItem(text, span, macrosOf(text))
    requireValue(item?.title, '这个条目没有标题，无法查找 / the entry has no title to look it up by')
    const current = text.slice(span.start, span.end)
    const result = await library.lookupPublished(item, { force })
    if (!result.found) return { found: false, key, file: file.path, current, failures: result.failures }
    const next = { ...item, ...publishedPatch(item, result.record) }
    const entry = bibEntry(next, { target: config.target, venue: config.venue, key }).text
    const year = (next.date ?? '').slice(0, 4)
    const answer = { found: true, key, file: file.path, current, entry, changed: entry.trim() !== current.trim(), via: result.record.published?.source ?? result.via, venue: venueLabel(next.venue, year), url: result.record.published?.url ?? null, failures: result.failures }
    if (!apply || !answer.changed) return { ...answer, applied: false }
    // Against the text as it is now: someone may have edited the file while the lookup ran.
    const before = docs.text(file.id)
    const replaced = replaceBibEntry(before, key, entry)
    if (replaced === null) throw new HttpError(409, '条目在查找期间被改动了，请重试 / the entry changed while it was looked up: try again')
    projects.editText(projectId, user, file.id, replaced, 'bibliography.update', { file: file.path, key })
    bus?.emit(projectId, { type: 'files' })
    return { ...answer, applied: true }
  }

  /** The text of entries for library items, as this project would write them (nothing is saved). */
  function preview(user, projectId, itemIds) {
    const config = projectBib(sql, projects, projectId)
    return { ...summary(config), text: formatBib(itemIds.map(itemId => library.get(user, itemId)), { target: config.target, venue: config.venue }) }
  }

  return { overview, configure, importItems, checkEntry, preview, ownFile }
}
