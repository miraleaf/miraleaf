/**
 * Files that reference managers and databases export, as library items:
 *
 *   RIS (.ris)              Zotero, EndNote, Mendeley, Crossref, publishers
 *   EndNote tagged (.enw)   the "%0 Journal Article" format; what CNKI / 知网 exports as "EndNote"
 *   EndNote XML (.xml)      EndNote's and Zotero's XML export
 *   MEDLINE (.nbib)         PubMed's "Citation manager" export
 *   BibTeX (.bib)
 *
 * Each record becomes the same kind of item a clipped page or a pasted
 * identifier becomes (shared/capture.js): nothing says afterwards where it came
 * from. Producers disagree about tags, so the readers are lenient: a field is
 * taken from wherever that producer puts it, and a record without a title is
 * reported instead of saved.
 *
 * Pure functions, no DOM: used by the server and the tests.
 */
import { MAX_EXCERPT, languageCode, medlineName, normalizeArxiv, normalizeDate, normalizeDoi, normalizeIsbn, normalizePmcid, normalizePmid, personName } from './capture.js'

export const CITATION_FORMATS = ['ris', 'endnote', 'endnote-xml', 'medline', 'bibtex']
/** More records than this in one file are left out (and said so). */
export const MAX_IMPORT = 5000

const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
const clip = (value, max) => { const text = clean(value); return text.length > max ? `${text.slice(0, max - 1)}…` : text }
const uniq = list => [...new Set(list.map(clean).filter(Boolean))]
const first = (...values) => values.map(clean).find(Boolean) ?? ''

/**
 * The text as the readers take it: no byte-order mark, and no U+2028 / U+2029 / U+0085. Some publishers' exports carry
 * those inside a title; they end a line for a regular expression without being a line break of the file, which cut the
 * field off its tag.
 */
const prepare = text => String(text ?? '').replace(/^﻿/, '').replace(/[\u2028\u2029\u0085]/g, ' ')

/**
 * Reading in slices. Every reader is written as a generator that gives one record at a time and, where it reads long
 * without one (the lines of a file, before its records are made), PAUSE every PACE lines. The functions the browser
 * and the tests call gather it at once; parseCitationsPaced lets the server's other requests in between slices — an
 * import of the largest size made of very small records held the server's only thread for five seconds.
 */
const PAUSE = Symbol('pause')
const PACE = 2000
const gathered = records => { const out = []; for (const record of records) if (record !== PAUSE) out.push(record); return out }
/** The lines of a text, one at a time: what `text.split(/\r\n?|\n/)` gives. */
function* linesOf(text) {
  const end = /\r\n?|\n/g
  let from = 0
  for (let match; (match = end.exec(text));) { yield text.slice(from, match.index); from = end.lastIndex }
  yield text.slice(from)
}

/** Which of the formats a text is, from what it contains; the file name only settles what the content leaves open. */
export function detectFormat(text, filename = '') {
  const head = prepare(text).slice(0, 200_000)
  if (/<ref-type\b|<records>\s*<record>/i.test(head)) return 'endnote-xml'
  if (/^%0 \S/m.test(head)) return 'endnote'
  if (/^TY {1,2}- ?\S/m.test(head)) return 'ris'
  if (/^PMID ?- ?\d/m.test(head)) return 'medline'
  // White space before the @ on its own line only: `^\s*@` read every run of blank lines again from each of its lines (200,000 of them: a minute).
  if (/^[^\S\n]*@[A-Za-z]+\s*[{(]/m.test(head)) return 'bibtex'
  // Refer / BibIX without a type line: "%T …" and "%A …" one per line.
  if (/^%T \S/m.test(head) && /^%[A-Z] \S/m.test(head.replace(/^%T .*$/m, ''))) return 'endnote'
  // The MEDLINE layout from another database than PubMed (ERIC's export starts "OWN - ERIC"): four-character tags and a title.
  if (/^TI {2}- \S/m.test(head) && /^(?:OWN|STAT|JT|FAU|DP|PT|SO|AID|OT|MH) {0,2}- \S/m.test(head)) return 'medline'
  const extension = String(filename).toLowerCase().match(/\.([a-z]+)$/)?.[1]
  return { ris: 'ris', enw: 'endnote', nbib: 'medline', bib: 'bibtex' }[extension] ?? null
}

/* ------------------------------ a record, cleaned ------------------------------ */

/** "2020/12/31/", "2016//", "2023-09-07", "2020 Dec 31", "Dec 31" + a year → `2020-12-31`; at least the year when the rest is unreadable. */
function dateOf(...values) {
  for (const value of values) {
    const text = clean(value).replace(/\/+$/, '').replace(/\/\/+.*$/, '')
    if (!text) continue
    const date = normalizeDate(text)
    if (date) return date
    const year = text.match(/(?:^|\D)((?:1[5-9]|20)\d\d)(?!\d)/)?.[1]
    if (year) return year
  }
  return ''
}

const pagesOf = (start, end) => {
  const from = clean(start).replace(/(?:(?<!\s)\s+)?[–—]\s*|(?:(?<!\s)\s+)?--\s*/g, '-')
  const to = clean(end)
  return from && to && !from.includes('-') && to !== from ? `${from}-${to}` : from
}

/** A title in Chinese, Japanese or Korean says what language the text is in; nothing else is guessed. */
const scriptLanguage = title => /[぀-ヿ]/.test(title) ? 'ja' : /[가-힯]/.test(title) ? 'ko' : /[㐀-鿿]/.test(title) ? 'zh' : ''

const WEB_URL = /^https?:\/\/\S+$/i
// CNKI's record links carry a token of the session that exported them ("…/kcms2/article/abstract?v=…"): they stop working,
// and the same paper exported twice would be two items. Its DOI links (link.cnki.net/doi/…) are kept.
const SESSION_URL = /\/\/kns\.cnki\.net\/.*[?&]v=/i

/**
 * One record as an item: empty fields dropped, every field within what the
 * library accepts (so a 20-page abstract shortens a record instead of losing it).
 */
function finish(record) {
  const title = clip(record.title, 500)
  const urls = [].concat(record.urls ?? []).map(clean).filter(url => WEB_URL.test(url) && !SESSION_URL.test(url))
  const doi = [record.doi, ...urls.filter(url => /doi\.org\//i.test(url))].map(value => normalizeDoi(clean(value))).find(Boolean)
  const arxiv = [record.arxiv, ...urls.filter(url => /arxiv\.org\//i.test(url))].map(value => normalizeArxiv(clean(value).replace(/^arxiv:\s*/i, ''))).find(Boolean)
  const pmid = normalizePmid(clean(record.pmid)) ?? urls.map(normalizePmid).find(Boolean)
  const pmcid = normalizePmcid(clean(record.pmcid))
  const isbn = normalizeIsbn([].concat(record.isbn ?? []).join(' '))
  const kind = record.kind ?? 'paper'
  // Typeless and with an ISBN and no journal: a book (Crossref's RIS calls its books "GENERIC").
  const type = kind !== 'paper' ? undefined : record.type ?? (isbn && !clean(record.venue) ? 'book' : undefined)
  const url = urls.find(link => !/doi\.org\//i.test(link)) ?? (doi ? `https://doi.org/${doi}` : arxiv ? `https://arxiv.org/abs/${arxiv}` : pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : urls[0])
  const ids = Object.fromEntries(Object.entries({ doi, arxiv, pmid, pmcid, isbn }).filter(([, value]) => value))
  const item = {
    kind, type, title,
    authors: uniq(record.authors ?? []).slice(0, 200).map(name => name.slice(0, 200)),
    editors: uniq(record.editors ?? []).slice(0, 100).map(name => name.slice(0, 200)),
    date: dateOf(record.date, record.year), venue: clip(record.venue, 300),
    volume: clip(record.volume, 40), issue: clip(record.issue, 40), pages: clip(record.pages, 60),
    // A journal's publisher is no part of an article's citation.
    publisher: type === 'article' ? '' : clip(record.publisher, 300), place: type === 'article' ? '' : clip(record.place, 200),
    edition: clip(record.edition, 60), degree: clip(record.degree, 60),
    language: languageCode(clean(record.language).split(/[;,]/)[0]) || scriptLanguage(title),
    url: url && url.length <= 2000 ? url : undefined, pdfUrl: [].concat(record.pdfUrls ?? []).map(clean).find(link => WEB_URL.test(link) && link.length <= 2000),
    abstract: clip(record.abstract, MAX_EXCERPT),
    tags: uniq((record.keywords ?? []).flatMap(keyword => String(keyword).split(/[;；]|\s*,\s+(?=\S)/))).map(tag => tag.replace(/^#/, '').slice(0, 60)).slice(0, 12),
    citeKey: /^[A-Za-z0-9_:.\-]{1,80}$/.test(record.citeKey ?? '') ? record.citeKey : undefined,
    ...(Object.keys(ids).length ? { ids } : {}),
  }
  return Object.fromEntries(Object.entries(item).filter(([key, value]) => key === 'authors' || (value !== undefined && value !== '' && !(Array.isArray(value) && !value.length))))
}

/* ------------------------------ RIS ------------------------------ */

const RIS_TYPES = {
  JOUR: 'article', JFULL: 'article', EJOUR: 'article', MGZN: 'article', NEWS: 'article', ABST: 'article', INPR: 'article',
  BOOK: 'book', EBOOK: 'book', EDBOOK: 'book', CLSWK: 'book', SER: 'book', CHAP: 'chapter', ECHAP: 'chapter', ENCYC: 'chapter', DICT: 'chapter',
  CONF: 'conference', CPAPER: 'conference', THES: 'thesis', RPRT: 'report', GOVDOC: 'report', STAND: 'report',
}
const RIS_KINDS = { ELEC: 'web', WEB: 'web', BLOG: 'blog' }

/** RIS: "TY  - JOUR" … "ER  - ". Two-letter tags, one field per line, long values wrapped onto untagged lines. */
function* risRecords(text) {
  const records = []
  let fields = null
  let last = null
  let read = 0
  for (const line of linesOf(prepare(text))) {
    if ((read += 1) % PACE === 0) yield PAUSE
    const match = line.match(/^([A-Z][A-Z0-9]) {1,2}- ?(.*)$/)
    if (!match) {
      // A wrapped value continues the field before it.
      if (fields && last && line.trim()) fields[last][fields[last].length - 1] += ` ${line.trim()}`
      continue
    }
    const [, tag, value] = match
    if (tag === 'TY') { fields = { TY: [value.trim()] }; last = null; records.push(fields); continue }
    if (tag === 'ER') { fields = null; last = null; continue }
    if (!fields) continue
    // AU and A1 both name authors, and a file may mix them: they are one list, in the order of the file.
    const name = tag === 'A1' ? 'AU' : tag
    ;(fields[name] ??= []).push(value.trim())
    last = name
  }
  const made = fields => {
    const all = (...tags) => tags.flatMap(tag => fields[tag] ?? [])
    const one = (...tags) => first(...all(...tags))
    const ris = fields.TY[0].toUpperCase()
    // Crossref calls its books "GENERIC": a typeless record with an ISBN is a book, and its T2 a series.
    const type = RIS_TYPES[ris] ?? (/^GEN/.test(ris) && normalizeIsbn(all('SN').join(' ')) ? 'book' : undefined)
    const bookish = type === 'book' || type === 'chapter' || type === 'conference'
    // Where it appeared: the journal's full name before its abbreviation; a chapter's book; a talk's proceedings. A book's T2 is its series.
    const venue = type === 'book' ? '' : type === 'chapter' ? one('BT', 'T2') : one('JF', 'JO', 'T2', 'BT', 'J2', 'JA')
    const database = `${one('DB')} ${one('DP')} ${one('UR')}`
    return finish({
      kind: RIS_KINDS[ris], type,
      title: one('TI', 'T1', 'CT') || (type !== 'chapter' ? one('BT') : ''),
      authors: all('AU').map(personName), editors: bookish ? all('A2', 'ED').map(personName) : [],
      date: one('DA', 'Y1'), year: one('PY', 'Y1'), venue,
      volume: one('VL'), issue: one('IS'), pages: pagesOf(one('SP'), one('EP')),
      publisher: one('PB'), place: one('CY'), edition: one('ET'), degree: type === 'thesis' ? one('M3') : '',
      language: one('LA'), abstract: one('AB', 'N2'), keywords: all('KW'),
      doi: first(one('DO'), ...all('M3', 'N1', 'L3').filter(value => /^(doi:|10\.\d{4,9}\/)/i.test(value))),
      urls: all('UR').flatMap(value => value.split(/[\s;]+/)), pdfUrls: all('L1'),
      isbn: all('SN'), arxiv: all('AN', 'M1').find(value => /^arxiv:/i.test(value)),
      // AN is whatever the exporting database numbers its records by: a PubMed id when the record says it is PubMed's.
      pmid: /pubmed|medline/i.test(database) ? all('AN').find(value => /^\d{1,9}$/.test(value)) : '',
      pmcid: all('C2', 'AN').find(value => /^PMC\d+$/i.test(value)),
    })
  }
  for (const fields of records) yield made(fields)
}
export const parseRis = text => gathered(risRecords(text))

/* ------------------------------ EndNote tagged (Refer) ------------------------------ */

const ENDNOTE_TYPES = {
  'journal article': 'article', 'magazine article': 'article', 'newspaper article': 'article', 'electronic article': 'article',
  book: 'book', 'edited book': 'book', 'electronic book': 'book', 'book section': 'chapter', 'electronic book section': 'chapter',
  'conference paper': 'conference', 'conference proceedings': 'conference', thesis: 'thesis', report: 'report',
}
const ENDNOTE_KINDS = { 'web page': 'web', blog: 'blog' }

/**
 * EndNote's tagged export ("%0 Journal Article", one "%X value" per line). A
 * record runs from one %0 to the next: CNKI leaves blank lines inside its
 * abstracts, so a blank line ends nothing.
 */
function* endnoteRecords(text) {
  const records = []
  let fields = null
  let last = null
  let read = 0
  const source = prepare(text)
  // Refer as bibliographic tools wrote it before EndNote has no type line: there a blank line ends a record.
  const typed = /^%0 \S/m.test(source)
  for (const line of linesOf(source)) {
    if ((read += 1) % PACE === 0) yield PAUSE
    const match = line.match(/^%(\S) ?(.*)$/)
    if (!match) {
      if (!typed && !line.trim()) { fields = null; last = null } else if (fields && last && line.trim()) fields[last][fields[last].length - 1] += ` ${line.trim()}`
      continue
    }
    const [, tag, value] = match
    if (tag === '0') { fields = { 0: [value.trim()] }; records.push(fields); last = null; continue }
    if (!fields && !typed) { fields = { 0: [''] }; records.push(fields) }
    if (!fields) continue
    ;(fields[tag] ??= []).push(value.trim())
    last = tag
  }
  const made = fields => endnoteItem({
    type: fields[0], authors: fields.A, editors: fields.E, title: fields.T, journal: fields.J, secondary: fields.B, year: fields.D, date: fields[8],
    volume: fields.V, issue: fields.N, pages: fields.P, publisher: fields.I, place: fields.C, edition: fields[7], isbn: fields['@'], doi: fields.R, urls: fields.U,
    abstract: fields.X, keywords: fields.K, language: fields.G, work: fields[9], accession: fields.M, database: [...(fields.W ?? []), ...(fields['~'] ?? [])],
  })
  for (const fields of records) yield made(fields)
}
export const parseEndnote = text => gathered(endnoteRecords(text))

/** One EndNote record, from either of its two file formats: every value is a list of strings. */
function endnoteItem(raw) {
  const all = name => (raw[name] ?? []).map(clean).filter(Boolean)
  const one = (...names) => first(...names.flatMap(all))
  const named = one('type').toLowerCase()
  const type = ENDNOTE_TYPES[named]
  const database = all('database').join(' ')
  // CNKI writes several people on one line, "张三;李四" — and an institution as author where a standard has one.
  const people = name => all(name).flatMap(value => value.split(/[;；]/)).map(personName)
  // Page counts ("5") come with the page range in some exports: the range is the one that reads like one.
  const pages = all('pages').find(value => /\d\s*[-–—]\s*\d/.test(value)) ?? all('pages').at(-1) ?? ''
  return finish({
    kind: ENDNOTE_KINDS[named], type, title: one('title'),
    authors: people('authors'), editors: type === 'book' || type === 'chapter' || type === 'conference' ? people('editors') : [],
    date: one('date'), year: one('year'),
    // A thesis's school is its publisher, wherever the exporter put it.
    venue: type === 'thesis' || type === 'book' ? '' : type === 'chapter' || type === 'conference' ? one('secondary', 'journal') : one('journal', 'secondary'),
    volume: one('volume'), issue: one('issue'), pages: pagesOf(pages, ''),
    publisher: type === 'thesis' ? one('publisher', 'journal', 'secondary') : one('publisher'), place: one('place'), edition: one('edition'),
    degree: type === 'thesis' ? one('work') : '', language: one('language'), abstract: one('abstract'), keywords: all('keywords'),
    doi: one('doi'), urls: all('urls').flatMap(value => value.split(/\s+/)), isbn: all('isbn'),
    pmid: /pubmed|medline|nlm/i.test(database) ? all('accession').find(value => /^\d{1,9}$/.test(value)) : '', pmcid: all('pmcid')[0],
  })
}

/* ------------------------------ EndNote XML ------------------------------ */

const XML_ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
/** A text less its tags: `text.replace(/<[^>]+>/g, '')`, each tag's end looked up (a text of "<" that never close was read to its end from each). */
function withoutTags(text) {
  let out = ''
  let from = 0
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at + 1)) {
    const end = text.indexOf('>', at + 1)
    if (end < 0) break
    if (end === at + 1) continue
    out += text.slice(from, at)
    from = end + 1
    at = end
  }
  return out + text.slice(from)
}
const xmlDecode = text => withoutTags(String(text ?? ''))
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&(lt|gt|quot|apos|amp);/g, (_, name) => XML_ENTITIES[name])
/**
 * What stands inside each <tag …>…</tag> of a text, the shortest from each opening: what the expression
 * `<tag(?:\s[^>]*)?>([\s\S]*?)</tag>` captures. The closings are looked up: the expression read on to the end of the
 * text from every element that never closes (seven megabytes of "<record>", the most an import takes, would take minutes).
 */
function xmlAll(xml, tag) {
  const source = String(xml ?? '')
  const [open, close] = [`<${tag}`, `</${tag}>`]
  const out = []
  for (let at = source.indexOf(open); at >= 0; at = source.indexOf(open, at + 1)) {
    const next = source[at + open.length]
    let start = at + open.length + 1
    if (next !== '>') {
      if (next === undefined || !/\s/.test(next)) continue
      const end = source.indexOf('>', start)
      if (end < 0) break
      start = end + 1
    }
    const stop = source.indexOf(close, start)
    if (stop < 0) break
    out.push(source.slice(start, stop))
    at = stop + close.length - 1
  }
  return out
}
const xmlTexts = (xml, tag) => xmlAll(xml, tag).map(value => clean(xmlDecode(value))).filter(Boolean)

const ENDNOTE_NUMBERS = { 17: 'Journal Article', 19: 'Magazine Article', 23: 'Newspaper Article', 43: 'Electronic Article', 6: 'Book', 28: 'Edited Book', 44: 'Electronic Book', 5: 'Book Section', 60: 'Electronic Book Section',
  47: 'Conference Paper', 10: 'Conference Proceedings', 32: 'Thesis', 27: 'Report', 12: 'Web Page', 56: 'Blog' }

/** EndNote XML: <xml><records><record>…; EndNote wraps every value in <style> tags, Zotero does not. */
function* endnoteXmlRecords(text) {
  const made = record => {
    const type = record.match(/<ref-type\b[^>]*\bname="([^"]+)"/)?.[1] ?? ENDNOTE_NUMBERS[xmlTexts(record, 'ref-type')[0]] ?? ''
    const inside = (outer, tag) => xmlTexts(xmlAll(record, outer)[0], tag)
    return endnoteItem({
      type: [xmlDecode(type)], authors: inside('authors', 'author'), editors: inside('secondary-authors', 'author'),
      title: inside('titles', 'title'), journal: [...inside('periodical', 'full-title'), ...inside('titles', 'secondary-title')], secondary: inside('titles', 'secondary-title'),
      year: inside('dates', 'year'), date: inside('pub-dates', 'date').map(date => /\d{4}/.test(date) ? date : `${date} ${inside('dates', 'year')[0] ?? ''}`),
      volume: xmlTexts(record, 'volume'), issue: xmlTexts(record, 'number'), pages: xmlTexts(record, 'pages'), publisher: xmlTexts(record, 'publisher'), place: xmlTexts(record, 'pub-location'),
      edition: xmlTexts(record, 'edition'), isbn: xmlTexts(record, 'isbn'), doi: xmlTexts(record, 'electronic-resource-num'), urls: inside('related-urls', 'url'),
      abstract: xmlTexts(record, 'abstract'), keywords: inside('keywords', 'keyword'), language: xmlTexts(record, 'language'), work: xmlTexts(record, 'work-type'),
      accession: xmlTexts(record, 'accession-num'), database: [...xmlTexts(record, 'remote-database-name'), ...xmlTexts(record, 'remote-database-provider')],
      pmcid: xmlTexts(record, 'custom2').filter(value => /^PMC\d+$/i.test(value)),
    })
  }
  for (const record of xmlAll(String(text ?? '').replace(/^﻿/, ''), 'record')) yield made(record)
}
export const parseEndnoteXml = text => gathered(endnoteXmlRecords(text))

/* ------------------------------ MEDLINE (.nbib) ------------------------------ */

/** PubMed's export: "PMID- 33301246", tags padded to four characters, continuation lines indented, one blank line between records. */
function* medlineRecords(text) {
  const records = []
  let fields = null
  let last = null
  let read = 0
  for (const line of linesOf(prepare(text))) {
    if ((read += 1) % PACE === 0) yield PAUSE
    const match = line.match(/^([A-Z]{2,4}) {0,2}- ?(.*)$/)
    if (match) {
      const [, tag, value] = match
      if (tag === 'PMID' || !fields) { fields = {}; records.push(fields) }
      ;(fields[tag] ??= []).push(value.trim())
      last = tag
    } else if (fields && last && /^\s+\S/.test(line)) fields[last][fields[last].length - 1] += ` ${line.trim()}`
    else if (!line.trim()) { fields = null; last = null }
  }
  const made = fields => {
    const all = tag => fields[tag] ?? []
    const one = (...tags) => first(...tags.flatMap(all))
    const tagged = (kind, ...tags) => tags.flatMap(all).find(value => new RegExp(`\\[${kind}\\]\\s*$`, 'i').test(value))?.replace(/(?:(?<!\s)\s+)?\[[^\]]+\]\s*$/, '') ?? ''
    const kinds = all('PT').map(value => value.toLowerCase())
    const book = Boolean(one('BTI')) || kinds.some(value => /^book/.test(value))
    const chapter = book && Boolean(one('TI')) && Boolean(one('BTI'))
    // Other databases use the layout for more than journal articles (ERIC: "Dissertations/Theses - Doctoral Dissertations", "Reports - Research").
    const thesis = !book && kinds.some(value => /dissertation|\bthes[ie]s\b/.test(value))
    const report = !book && !thesis && kinds.some(value => /^reports?\b|technical report/.test(value)) && !kinds.some(value => /journal article/.test(value))
    const standalone = book || thesis || report
    return finish({
      type: chapter ? 'chapter' : book ? 'book' : thesis ? 'thesis' : report ? 'report' : 'article',
      // "Title." and, for an article in another language, "[Translated title]."
      title: (one('TI') || one('BTI')).replace(/^\[(.+)\]\.?$/, '$1').replace(/([^.])\.$/, '$1'),
      // PubMed's AU is "Family IN"; other databases write the name in full there ("Family, Given").
      authors: [...(all('FAU').length ? all('FAU').map(personName) : all('AU').map(name => name.includes(',') ? personName(name) : medlineName(name))), ...all('CN')],
      editors: all('FED').map(personName), date: one('DP'), year: one('DP'),
      venue: chapter ? one('BTI') : standalone ? '' : one('JT', 'TA'), volume: one('VI'), issue: one('IP'), pages: pagesOf(one('PG'), ''),
      // A thesis or a report has no journal: what the record files under "journal title" is who issued it.
      publisher: book ? one('PB') : thesis || report ? one('PB', 'JT') : '', place: book ? one('PL') : '', language: one('LA'), abstract: one('AB'), keywords: all('OT'),
      doi: tagged('doi', 'LID', 'AID'), pmid: one('PMID'), pmcid: one('PMC'), isbn: all('ISBN'),
    })
  }
  for (const fields of records) yield made(fields)
}
export const parseMedline = text => gathered(medlineRecords(text))

/* ------------------------------ BibTeX ------------------------------ */

const BIBTEX_TYPES = {
  article: 'article', book: 'book', booklet: 'book', mvbook: 'book', collection: 'book', proceedings: 'book', incollection: 'chapter', inbook: 'chapter',
  inproceedings: 'conference', conference: 'conference', phdthesis: 'thesis', mastersthesis: 'thesis', thesis: 'thesis', techreport: 'report', report: 'report',
}
const BIBTEX_MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
const ACCENTS = { '"': '̈', "'": '́', '`': '̀', '^': '̂', '~': '̃', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋', c: '̧', k: '̨', r: '̊' }
const LETTERS = { ss: 'ß', o: 'ø', O: 'Ø', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ', dh: 'ð', DH: 'Ð', th: 'þ', TH: 'Þ', dj: 'đ', DJ: 'Đ', ng: 'ŋ', NG: 'Ŋ' }

const TEXT_MACROS = { TeX: 'TeX', LaTeX: 'LaTeX', BibTeX: 'BibTeX', textendash: '–', textemdash: '—', dots: '…', ldots: '…', textbackslash: '\\' }

/**
 * A BibTeX value as plain text: accents composed (\"{o}, {\'e}, \c{c}),
 * case-protecting braces and formatting commands dropped, \TeX spelled out.
 * No command is left behind — the library's fields are plain text, and a stray
 * one would break the .bib they are exported to. Math ($…$) is left as it is.
 */
export function untex(value) {
  const prose = text => text
    .replace(/\\([`'"^~=.])\s*\{?\\?([A-Za-z])\}?/g, (_, accent, letter) => `${letter}${ACCENTS[accent]}`.normalize('NFC'))
    .replace(/\\([uvHckr])\s*\{\\?([A-Za-z])\}/g, (_, accent, letter) => `${letter}${ACCENTS[accent]}`.normalize('NFC'))
    .replace(/\\([uvHckr])\s+([A-Za-z])/g, (_, accent, letter) => `${letter}${ACCENTS[accent]}`.normalize('NFC'))
    .replace(/\{?\\(ss|ae|AE|oe|OE|aa|AA|dh|DH|th|TH|dj|DJ|ng|NG|o|O|l|L|i|j)(?![A-Za-z])\s*\}?/g, (_, name) => LETTERS[name])
    .replace(/\\([&%$#_{}])/g, '$1').replace(/---/g, '—').replace(/--/g, '–').replace(/~/g, ' ')
    .replace(/\\([A-Za-z]+)\*?(\s*)/g, (_, name, space) => TEXT_MACROS[name] ? `${TEXT_MACROS[name]}${space}` : '')
    .replace(/[{}]/g, '')
  const source = String(value ?? '')
  // Nothing to compose or drop (most fields: a year, a volume, a plain name): the white space alone is tidied.
  if (!/[\\{}~$]|--/.test(source)) return source.replace(/\s+/g, ' ').trim()
  return source.split(/(\$[^$]*\$)/).map((part, index) => index % 2 ? part : prose(part)).join('').replace(/\s+/g, ' ').trim()
}

/** "Last, First and First Last and {The Group}" → names in reading order. */
function bibtexPeople(value) {
  const names = []
  let depth = 0
  let current = ''
  const words = String(value ?? '').split(/((?<!\s)\s+and\s+|[{}])/)
  for (const part of words) {
    if (part === '{') depth += 1
    else if (part === '}') depth = Math.max(0, depth - 1)
    if (depth === 0 && /^\s+and\s+$/.test(part)) { names.push(current); current = '' } else current += part
  }
  names.push(current)
  return names.map(name => /^\s*\{[^{}]*\}\s*$/.test(name) ? untex(name) : personName(untex(name))).filter(name => name && name.toLowerCase() !== 'others')
}

/** The entries of a .bib file: `@type{key, field = {value}, …}` with nested braces, "quoted" values, `#` joins and @string macros. */
function* bibtexRaw(text) {
  const source = String(text ?? '').replace(/^﻿/, '')
  const macros = { ...BIBTEX_MONTHS }
  const entries = []
  let at = 0
  const skipSpace = () => { while (at < source.length && /[\s,]/.test(source[at])) at += 1 }
  /** A balanced {…} or "…" starting at `at`; returns its inside. */
  const delimited = () => {
    const open = source[at]
    const start = ++at
    let depth = 0
    for (; at < source.length; at += 1) {
      const char = source[at]
      if (char === '\\') { at += 1; continue }
      if (char === '{') depth += 1
      else if (char === '}') { if (open === '{' && depth === 0) break; depth -= 1 } else if (char === '"' && open === '"' && depth === 0) break
    }
    return source.slice(start, at++)
  }
  const value = () => {
    const parts = []
    for (;;) {
      while (/\s/.test(source[at] ?? '')) at += 1
      if (source[at] === '{' || source[at] === '"') parts.push(delimited())
      else {
        const word = source.slice(at).match(/^[^\s,#}()]+/)?.[0] ?? ''
        if (!word) break
        at += word.length
        parts.push(/^\d+$/.test(word) ? word : macros[word.toLowerCase()] ?? word)
      }
      while (/\s/.test(source[at] ?? '')) at += 1
      if (source[at] !== '#') break
      at += 1
    }
    return parts.join('')
  }
  let read = 0
  for (;;) {
    if ((read += 1) % 512 === 0) yield PAUSE
    at = source.indexOf('@', at)
    if (at < 0) break
    const head = source.slice(at).match(/^@\s*([A-Za-z]+)\s*([{(])/)
    if (!head) { at += 1; continue }
    const type = head[1].toLowerCase()
    at += head[0].length
    // What a comment or a preamble holds is not an entry, even where it looks like one.
    if (type === 'comment' || type === 'preamble') { if (head[2] === '{') { at -= 1; delimited() } continue }
    if (type === 'string') {
      const name = source.slice(at).match(/^\s*([^\s=]+)\s*=/)
      if (name) { at += name[0].length; macros[name[1].toLowerCase()] = value() }
      continue
    }
    // (A key and the white space after it, or neither: with `\s*([^\s,{}]*)\s*,` a run of spaces before something that is no comma was divided between the two runs in every way.)
    const key = source.slice(at).match(/^\s*(?:([^\s,{}]+)\s*)?,/)
    if (!key) continue
    at += key[0].length
    const fields = {}
    for (let guard = 0; guard < 400; guard += 1) {
      skipSpace()
      if (at >= source.length || source[at] === '}' || source[at] === ')') { at += 1; break }
      const name = source.slice(at).match(/^([A-Za-z][\w:.+-]*)\s*=/)
      // Not a field: the entry is broken here; leave it at what was read.
      if (!name) break
      at += name[0].length
      const read = value()
      fields[name[1].toLowerCase()] ??= read
    }
    yield { type, key: key[1] ?? '', fields }
  }
}
/** The entries of a .bib file: see bibtexRaw. */
export const bibtexEntries = text => gathered(bibtexRaw(text))

function* bibtexRecords(text) {
  const made = ({ type, key, fields }) => {
    const text = name => untex(fields[name])
    // Links and DOIs are not prose: a "~" in them is a tilde, not a space.
    const literal = name => String(fields[name] ?? '').replace(/\\([_%#&~])/g, '$1').replace(/\\url\s*|[{}]/g, '').trim()
    const kind = type === 'online' || type === 'electronic' || type === 'www' ? 'web' : 'paper'
    const item = BIBTEX_TYPES[type]
    const eprint = /arxiv/i.test(`${fields.archiveprefix ?? ''}${fields.eprinttype ?? ''}`) || /^\d{4}\.\d{4,5}(v\d+)?$/.test(text('eprint')) ? text('eprint') : ''
    const year = text('year') || text('date')
    const month = text('month').toLowerCase().slice(0, 3)
    return finish({
      kind, type: item, title: [text('title'), text('subtitle')].filter(Boolean).join(': '), citeKey: key,
      authors: bibtexPeople(fields.author), editors: item === 'book' || item === 'chapter' || item === 'conference' ? bibtexPeople(fields.editor) : [],
      date: /^\d{4}$/.test(year) && (BIBTEX_MONTHS[month] || /^\d{1,2}$/.test(text('month'))) ? `${year}-${BIBTEX_MONTHS[month] ?? text('month').padStart(2, '0')}` : text('date') || year, year,
      venue: item === 'book' ? '' : first(text('journal'), text('journaltitle'), text('booktitle'), kind === 'paper' && !item ? text('howpublished') : ''),
      volume: text('volume'), issue: text('number') || text('issue'), pages: pagesOf(text('pages'), ''),
      publisher: first(text('publisher'), text('school'), text('institution'), text('organization')), place: text('address') || text('location'), edition: text('edition'),
      degree: type === 'mastersthesis' ? "Master's thesis" : type === 'phdthesis' ? 'PhD thesis' : item === 'thesis' ? text('type') : '',
      language: text('langid') || text('language'), abstract: text('abstract'), keywords: [text('keywords')],
      doi: literal('doi'), urls: [literal('url')], isbn: [text('isbn')], arxiv: eprint, pmid: text('pmid'), pmcid: text('pmcid'),
    })
  }
  for (const raw of bibtexRaw(text)) yield raw === PAUSE ? PAUSE : made(raw)
}
export const parseBibtex = text => gathered(bibtexRecords(text))

/* ------------------------------ any of them ------------------------------ */

const READERS = { ris: parseRis, endnote: parseEndnote, 'endnote-xml': parseEndnoteXml, medline: parseMedline, bibtex: parseBibtex }
// The same readers, one record at a time (with PAUSE now and then where no record comes for long): for a caller that lets others in between.
const RECORDS = { ris: risRecords, endnote: endnoteRecords, 'endnote-xml': endnoteXmlRecords, medline: medlineRecords, bibtex: bibtexRecords }

/**
 * Read an exported file. `format` is null when the text is none of the
 * formats; `skipped` lists what could not become an item (no title, or past
 * MAX_IMPORT records) so that the person importing can see what is missing.
 */
export function parseCitations(text, { filename = '' } = {}) {
  const format = detectFormat(text, filename)
  if (!format) return { format: null, items: [], skipped: [] }
  return sorted(format, READERS[format](text))
}

/** What is kept of a file's records and what is left out, with why. */
function sorted(format, records) {
  const items = []
  const skipped = []
  for (const [index, record] of records.entries()) {
    if (!record.title) skipped.push({ title: record.authors?.[0] ?? record.url ?? `#${index + 1}`, reason: 'untitled' })
    else if (items.length >= MAX_IMPORT) skipped.push({ title: record.title, reason: 'too-many' })
    else items.push(record)
  }
  return { format, items, skipped }
}

/**
 * parseCitations for a server: the same answer, read in slices of `sliceMs` with `pause()` awaited between them (by
 * default the event loop's next turn), so that what else is waiting is served meanwhile.
 */
export async function parseCitationsPaced(text, { filename = '', sliceMs = 12, pause = () => new Promise(resolve => setTimeout(resolve, 0)) } = {}) {
  const format = detectFormat(text, filename)
  if (!format) return { format: null, items: [], skipped: [] }
  // Sorted as `sorted` does it, record by record as they come: the records left out are not kept whole.
  const items = []
  const skipped = []
  let index = 0
  let since = Date.now()
  for (const record of RECORDS[format](text)) {
    if (record !== PAUSE) {
      if (!record.title) skipped.push({ title: record.authors?.[0] ?? record.url ?? `#${index + 1}`, reason: 'untitled' })
      else if (items.length >= MAX_IMPORT) skipped.push({ title: record.title, reason: 'too-many' })
      else items.push(record)
      index += 1
    }
    if (Date.now() - since >= sliceMs) { await pause(); since = Date.now() }
  }
  return { format, items, skipped }
}
