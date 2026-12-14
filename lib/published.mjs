import { fromCrossref, normalizeArxiv, normalizeDoi, titleKey } from '../shared/capture.js'
import { parseCitations } from '../shared/ris.js'
import { isPreprintVenue, venueOf } from '../shared/venues.js'

/**
 * The published version of a paper the library holds as a preprint, and the
 * venue's own record of a paper whose entry is incomplete.
 *
 * Where a paper appeared is asked of services that answer without a key, and
 * the entry itself is then read from the venue's own site, which is what
 * authors do by hand:
 *
 * - who published it: OpenAlex by the arXiv id (it joins a preprint to its
 *   published location), DBLP's SPARQL service (the record that shares the
 *   preprint's title and an author: venue, year, pages and the venue's own
 *   page), OpenReview's search by title (its own venues — ICLR, NeurIPS, ICML,
 *   TMLR), Crossref's search by title (every venue that registers DOIs), and
 *   the year listings of the NeurIPS, ICLR and PMLR proceedings;
 * - the record: the BibTeX file of proceedings.neurips.cc and
 *   proceedings.iclr.cc, the BibTeX of the paper's page on proceedings.mlr.press
 *   (ICML, AISTATS, CoRL…), the ACL Anthology's .bib, Crossref for a DOI.
 *
 * Only these hosts are fetched, with addresses built here from identifiers and
 * from links whose shape is checked: nothing a user types is fetched. A title
 * match is exact (letters and digits, case and punctuation aside) and, where
 * both sides name authors, they must share a family name. A workshop paper, a
 * rejected or withdrawn submission and a repost on another preprint server are
 * not publications. Answers are cached: a publication for a month, "nothing
 * found" for three days (it may be published next week).
 *
 * Not asked: DBLP's search and record pages (they answer automated clients
 * with a browser check; its SPARQL service is the one meant for programs)
 * and Semantic Scholar (its keyless pool answers 429 from shared addresses).
 */

const DAY = 86400_000
// arXiv, bioRxiv / medRxiv, SSRN, Research Square, Preprints.org, OSF, ChemRxiv, TechRxiv, Authorea, Zenodo, figshare.
export const PREPRINT_DOI = /^10\.(48550|1101|2139|21203|20944|31219|31234|26434|36227|22541|5281|6084)\//
const PROCEEDINGS = { neurips: 'https://proceedings.neurips.cc', iclr: 'https://proceedings.iclr.cc' }
const PMLR = 'https://proceedings.mlr.press'
// Venues whose proceedings PMLR publishes, as its index names their volumes ("Proceedings of ICML 2021", "ICML 2015 Proceedings").
const PMLR_VENUES = { icml: /\bICML (\d{4})\b(?!.*workshop)/i, aistats: /\bAISTATS (\d{4})\b/i, uai: /\bUAI (\d{4})\b/i, colt: /\bCOLT (\d{4})\b/i, corl: /\bCoRL (\d{4})\b/i }

const fold = text => String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
/** The family names of a list of people ("Given Family" or "Family, Given"), folded to ASCII. */
const families = names => new Set((names ?? []).map(name => fold(String(name).includes(',') ? String(name).split(',')[0] : String(name).trim().split(/\s+/).pop()).replace(/[^a-z]/g, '')).filter(name => name.length > 1))
const decode = html => String(html ?? '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/\s+/g, ' ').trim()

/** Whether a found record is the paper asked about: the same title and, when both name authors, a family name in common. */
export function samePaper(wanted, found) {
  const [a, b] = [titleKey(wanted.title), titleKey(found.title)]
  if (a.length < 8 || a !== b) return false
  const [mine, theirs] = [families(wanted.authors), families(found.authors)]
  return !mine.size || !theirs.size || [...mine].some(name => theirs.has(name))
}

/** The first BibTeX entry of a text as an item (shared/ris.js reads it), or null. */
function bibRecord(text) {
  const parsed = parseCitations(String(text ?? ''), { filename: 'record.bib' })
  const record = parsed.format === 'bibtex' ? parsed.items[0] : null
  if (!record?.title) return null
  const { citeKey, ...rest } = record
  return rest
}

export function createPublished(sql, { fetch: fetchImpl = globalThis.fetch, gap = 350, budget = 40_000, now = () => Date.now() } = {}) {
  /* ------------------------------ fetching ------------------------------ */

  // One request at a time per host, a little apart: these are other people's servers.
  const lines = new Map()
  function polite(host, action) {
    const line = lines.get(host) ?? { tail: Promise.resolve(), free: 0 }
    lines.set(host, line)
    const turn = line.tail.then(async () => {
      const wait = line.free - Date.now()
      if (wait > 0) await new Promise(done => setTimeout(done, wait))
      try { return await action() } finally { line.free = Date.now() + gap }
    })
    line.tail = turn.catch(() => {})
    return turn
  }

  /** The body of an address as text; null when the host says there is no such thing. Throws when it cannot be reached or refuses. */
  async function read(url, { timeout = 12_000 } = {}) {
    const host = new URL(url).host
    const started = Date.now()
    const once = async () => {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'Miraleaf library', accept: 'application/json, text/html, text/plain, application/x-bibtex, */*' } })
      if (response.status === 404 || response.status === 410) return null
      if (!response.ok) throw Object.assign(new Error(`${host} ${response.status}`), { status: response.status })
      return response.text()
    }
    // A connection dropped at once or a gateway's 502 / 503 / 504 is tried once more; a refusal (403, 429) is not argued with,
    // and neither is a host that already kept us waiting.
    return polite(host, () => once().catch(error => (!error.status || [502, 503, 504].includes(error.status)) && error.name !== 'TimeoutError' && Date.now() - started < 4000 ? once() : Promise.reject(error)))
  }
  async function json(url, options) {
    const body = await read(url, options)
    if (body === null) return null
    try { return JSON.parse(body) } catch { throw new Error(`${new URL(url).host} did not answer in JSON`) }
  }

  const cached = (key, ttl) => {
    const row = sql.get('SELECT data, fetched FROM web_cache WHERE key=?', key)
    return row && now() - row.fetched < ttl ? JSON.parse(row.data) : undefined
  }
  const store = (key, value) => sql.run('INSERT INTO web_cache (key,data,fetched) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, fetched=excluded.fetched', key, JSON.stringify(value), now())

  /* --------------------------- the venues' own sites --------------------------- */

  /**
   * The papers of one year of the NeurIPS or ICLR proceedings: `[titleKey, hash + suffix, authors]`.
   * A year that is not there (yet) is an empty list. Kept a month, a few days for the current year.
   */
  async function listing(site, year) {
    const key = `published:list:${site}:${year}`
    const fresh = year >= new Date(now()).getFullYear() - 1 ? 3 * DAY : 30 * DAY
    const hit = cached(key, fresh)
    if (hit) return hit
    const html = await read(`${PROCEEDINGS[site]}/paper_files/paper/${year}`, { timeout: 60_000 })
    const papers = []
    for (const match of (html ?? '').matchAll(/href="\/paper_files\/paper\/\d{4}\/hash\/([0-9a-f]+)-Abstract([\w-]*)\.html"[^>]*>([\s\S]*?)<\/a>(?:\s*<span class="paper-authors">([\s\S]*?)<\/span>|\s*<i>([\s\S]*?)<\/i>)?/g)) {
      const title = decode(match[3])
      if (title) papers.push([titleKey(title), `${match[1]}${match[2]}`, decode(match[4] ?? match[5] ?? '').slice(0, 300)])
    }
    // An empty answer for a past year is a failed page, not an empty year: it is not kept.
    if (papers.length || html === null) store(key, papers)
    return papers
  }

  /** The record a NeurIPS or ICLR proceedings page publishes for one paper (its "Bibtex" file). */
  async function proceedingsRecord(site, year, hash, suffix = '') {
    const base = `${PROCEEDINGS[site]}/paper_files/paper/${year}`
    let text = await read(`${base}/file/${hash}-Bibtex${suffix}.bib`)
    if (text === null && suffix) text = await read(`${base}/file/${hash}-Bibtex.bib`)
    const record = bibRecord(text)
    if (!record) return null
    // The file's url is the PDF; the page a reader should land on is the abstract.
    return { ...record, type: 'conference', url: `${base}/hash/${hash}-Abstract${suffix}.html`, pdfUrl: record.url, published: { source: site, url: `${base}/hash/${hash}-Abstract${suffix}.html` } }
  }

  async function fromProceedings(site, year, wanted) {
    const papers = await listing(site, year)
    const key = titleKey(wanted.title)
    const found = papers.find(paper => paper[0] === key && samePaper(wanted, { title: wanted.title, authors: paper[2].split(/,\s*/) }))
    if (!found) return null
    const [, hash, suffix = ''] = found[1].match(/^([0-9a-f]+)(.*)$/)
    return proceedingsRecord(site, year, hash, suffix)
  }

  /** PMLR's volumes of the venues it publishes: `{ icml: { 2021: 'v139', … }, … }`. */
  async function pmlrVolumes() {
    const hit = cached('published:pmlr:index', 7 * DAY)
    if (hit) return hit
    const html = await read(`${PMLR}/`, { timeout: 30_000 })
    const volumes = {}
    for (const match of (html ?? '').matchAll(/<a href="(v\d+)"><b>Volume \d+<\/b><\/a>\s*([^<]+)/g)) {
      const name = decode(match[2])
      if (/workshop|track|tutorial/i.test(name)) continue
      for (const [venue, pattern] of Object.entries(PMLR_VENUES)) {
        const year = name.match(pattern)?.[1]
        if (year) (volumes[venue] ??= {})[year] ??= match[1]
      }
    }
    if (Object.keys(volumes).length) store('published:pmlr:index', volumes)
    return volumes
  }

  /** The papers of one PMLR volume: `[titleKey, page id, authors]`. */
  async function pmlrListing(volume) {
    const key = `published:list:pmlr:${volume}`
    const hit = cached(key, 30 * DAY)
    if (hit) return hit
    const html = await read(`${PMLR}/${volume}/`, { timeout: 60_000 })
    const papers = []
    for (const match of (html ?? '').matchAll(/<p class="title">([\s\S]*?)<\/p>[\s\S]*?<span class="authors">([\s\S]*?)<\/span>[\s\S]*?href="https?:\/\/proceedings\.mlr\.press\/v\d+\/([\w.-]+)\.html">abs<\/a>/g)) {
      papers.push([titleKey(decode(match[1])), match[3], decode(match[2]).slice(0, 300)])
    }
    if (papers.length) store(key, papers)
    return papers
  }

  /** The record PMLR publishes on a paper's page (its BibTeX block, without the abstract). */
  async function pmlrRecord(volume, id) {
    const url = `${PMLR}/${volume}/${id}.html`
    const html = await read(url)
    const block = html?.match(/<code[^>]*id="bibtex"[^>]*>([\s\S]*?)<\/code>/)?.[1]
    if (!block) return null
    const text = block.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/^\s*abstract\s*=[\s\S]*?\n(?=\s*\w+\s*=|\})/m, '').replace(/^\s*(pdf|software|video)\s*=.*\n/gm, '')
    const record = bibRecord(text.replace(/,\s*abstract\s*=\s*\{[\s\S]*\}\s*\}\s*$/, '\n}'))
    return record ? { ...record, type: 'conference', series: 'Proceedings of Machine Learning Research', url, published: { source: 'pmlr', url } } : null
  }

  async function fromPmlr(venue, year, wanted) {
    const volume = (await pmlrVolumes())[venue]?.[year]
    if (!volume) return null
    const key = titleKey(wanted.title)
    const found = (await pmlrListing(volume)).find(paper => paper[0] === key && samePaper(wanted, { title: wanted.title, authors: paper[2].split(/,\s*/) }))
    return found ? pmlrRecord(volume, found[1]) : null
  }

  /** The ACL Anthology's own entry for one of its DOIs (10.18653/v1/N19-1423, …/2022.acl-long.1). */
  async function anthologyRecord(doi) {
    const id = doi.match(/^10\.18653\/v1\/(.+)$/i)?.[1]
    if (!id) return null
    // Crossref lower-cases DOIs; the Anthology's old ids begin with a capital (N19-1423), its new ones are lower case.
    const anthologyId = /^[a-z]\d{2}-\d{4}$/i.test(id) ? id[0].toUpperCase() + id.slice(1) : id.toLowerCase()
    const record = bibRecord(await read(`https://aclanthology.org/${anthologyId}.bib`))
    return record ? { ...record, ids: { ...record.ids, doi: normalizeDoi(doi) }, url: `https://aclanthology.org/${anthologyId}/`, published: { source: 'acl', url: `https://aclanthology.org/${anthologyId}/` } } : null
  }

  /** What a DOI's registrant says about the paper: the Anthology for ACL's, Crossref for the rest. */
  async function doiRecord(doi) {
    doi = normalizeDoi(doi)
    if (!doi || PREPRINT_DOI.test(doi)) return null
    if (/^10\.18653\//.test(doi)) {
      const record = await anthologyRecord(doi).catch(() => null)
      if (record) return record
    }
    const work = (await json(`https://api.crossref.org/works/${encodeURIComponent(doi)}`))?.message
    if (!work || work.type === 'posted-content') return null
    const record = fromCrossref(work, doi)
    if (!record?.title) return null
    // AAAI registers its proceedings as a journal: the papers are conference papers.
    if (venueOf(record.venue)?.kind === 'conference') record.type = 'conference'
    const { abstract, pdfUrl, ...rest } = record
    return { ...rest, published: { source: 'crossref', url: `https://doi.org/${doi}` } }
  }

  /** A link some index gave for the paper's published place, read at the venue when it is one of the sites known here. */
  async function linkRecord(link) {
    const url = String(link ?? '')
    const proceedings = url.match(/^https?:\/\/(?:proceedings\.neurips\.cc|papers\.nips\.cc|papers\.neurips\.cc|proceedings\.iclr\.cc)\/(?:paper_files\/)?paper\/(\d{4})\/hash\/([0-9a-f]+)-Abstract([\w-]*)\.html$/i)
    if (proceedings) return proceedingsRecord(/iclr/i.test(url) ? 'iclr' : 'neurips', proceedings[1], proceedings[2], proceedings[3])
    const pmlr = url.match(/^https?:\/\/proceedings\.mlr\.press\/(v\d+)\/([\w.-]+?)(?:\.html)?$/i)
    if (pmlr) return pmlrRecord(pmlr[1], pmlr[2])
    const anthology = url.match(/^https?:\/\/(?:www\.)?aclanthology\.org\/([\w.-]+?)\/?$/i)
    if (anthology) return anthologyRecord(`10.18653/v1/${anthology[1]}`)
    const doi = url.match(/^https?:\/\/(?:dx\.)?doi\.org\/(10\..+)$/i)?.[1]
    return doi ? doiRecord(decodeURIComponent(doi)) : null
  }

  /* ------------------------------ who published it ------------------------------ */

  /** OpenAlex joins an arXiv preprint to the place it was published, when it knows it. */
  async function viaOpenAlex(arxiv) {
    const work = await json(`https://api.openalex.org/works/doi:10.48550/arXiv.${arxiv}?select=id,doi,title,publication_year,type,primary_location,locations,biblio`)
    if (!work) return null
    const place = (work.locations ?? []).find(location => {
      const doi = normalizeDoi(location.doi ?? '')
      if (doi && PREPRINT_DOI.test(doi)) return false
      const kind = location.source?.type
      return location.version === 'publishedVersion' && kind !== 'repository' && (kind === 'journal' || kind === 'conference' || kind === 'book series' || doi)
    })
    if (!place) return null
    const pages = work.biblio?.first_page ? [work.biblio.first_page, work.biblio.last_page].filter(Boolean).join('-') : ''
    return { via: 'openalex', doi: normalizeDoi(place.doi ?? '') ?? null, url: place.landing_page_url ?? null, venue: place.raw_source_name ?? place.source?.display_name ?? '', year: String(work.publication_year ?? ''), pages, volume: work.biblio?.volume ?? '' }
  }

  /**
   * DBLP's SPARQL service: the records with the paper's title — by way of the arXiv record when the id is known, which is
   * quicker than a search of every title — with their venue, year, pages, DOI and the page DBLP links as the paper's own.
   * A record DBLP files as informal (CoRR) is the preprint; "ICLR 2014" filed under the arXiv key is a publication.
   */
  async function viaDblp(wanted, arxiv) {
    const literal = text => `"${String(text).toLowerCase().replace(/[\\"\n\r]/g, ' ')}"`
    const title = wanted.title.replace(/\s+/g, ' ').trim().replace(/\.$/, '')
    const pattern = arxiv
      ? `?pre dblp:doi <https://doi.org/10.48550/ARXIV.${arxiv.toUpperCase()}> ; dblp:title ?t ; dblp:authoredBy ?shared . ?pub dblp:authoredBy ?shared ; dblp:title ?title ; a ?type . FILTER(LCASE(STR(?title)) = LCASE(STR(?t)))`
      : `?pub dblp:title ?title ; a ?type . FILTER(LCASE(STR(?title)) IN (${literal(`${title}.`)}, ${literal(title)}))`
    const query = `PREFIX dblp: <https://dblp.org/rdf/schema#>
SELECT ?pub ?title ?venue ?year ?pages ?type ?doi ?page (GROUP_CONCAT(DISTINCT ?name; separator="|") AS ?authors) WHERE {
  ${pattern} FILTER(?type != dblp:Publication)
  OPTIONAL { ?pub dblp:publishedIn ?venue } OPTIONAL { ?pub dblp:yearOfPublication ?year } OPTIONAL { ?pub dblp:pagination ?pages }
  OPTIONAL { ?pub dblp:doi ?doi } OPTIONAL { ?pub dblp:primaryDocumentPage ?page }
  OPTIONAL { ?pub dblp:authoredBy ?author . ?author dblp:primaryCreatorName ?name }
} GROUP BY ?pub ?title ?venue ?year ?pages ?type ?doi ?page LIMIT 20`
    const answer = await json(`https://sparql.dblp.org/sparql?query=${encodeURIComponent(query)}`, { timeout: 20_000 })
    const rows = (answer?.results?.bindings ?? []).map(row => Object.fromEntries(Object.entries(row).map(([name, cell]) => [name, cell.value])))
    const kinds = { Inproceedings: 'conference', Article: 'article', Incollection: 'chapter' }
    for (const row of rows) {
      const kind = kinds[String(row.type ?? '').split('#').pop()]
      // DBLP numbers people who share a name ("Wei Wang 0001"): the number is not part of the name.
      const authors = String(row.authors ?? '').split('|').map(name => name.replace(/\s+\d{4}$/, '')).filter(Boolean)
      if (!kind || !row.venue || isPreprintVenue(row.venue) || !samePaper(wanted, { title: row.title, authors })) continue
      const doi = normalizeDoi(row.doi ?? '')
      const published = doi && !PREPRINT_DOI.test(doi) ? doi : null
      const page = row.page && !/arxiv\.org|10\.48550/i.test(row.page) ? row.page : null
      return { via: 'dblp', kind, doi: published, url: page, venue: row.venue, year: row.year ?? '', pages: row.pages ?? '' }
    }
    return null
  }

  /** Crossref's search by title: every venue that registers DOIs (IEEE, ACM, ACL, AAAI, Springer, journals). */
  async function viaCrossref(wanted) {
    const first = [...families(wanted.authors)][0] ?? ''
    // By title and first author, and only what can be a publication: a paper's reviews, data sets and reposts carry its title too.
    const query = `query.title=${encodeURIComponent(wanted.title.slice(0, 300))}${first ? `&query.author=${encodeURIComponent(first)}` : ''}`
    const answer = await json(`https://api.crossref.org/works?${query}&filter=type:journal-article,type:proceedings-article,type:book-chapter&rows=5&select=DOI,title,author,container-title,issued,type`)
    for (const work of answer?.message?.items ?? []) {
      const doi = normalizeDoi(work.DOI ?? '')
      if (!doi || PREPRINT_DOI.test(doi) || !['journal-article', 'proceedings-article', 'book-chapter'].includes(work.type)) continue
      if (!(work['container-title'] ?? []).length) continue
      const found = { title: [].concat(work.title ?? [])[0], authors: (work.author ?? []).map(person => person.family ?? person.name ?? '') }
      if (samePaper(wanted, found)) return { via: 'crossref', doi, venue: work['container-title'][0], year: String(work.issued?.['date-parts']?.[0]?.[0] ?? '') }
    }
    return null
  }

  /**
   * OpenReview's search by title, in both of its APIs (older records answer only in the first): papers accepted at the
   * venues it hosts, and the DBLP records it mirrors. Submissions, rejections, withdrawals and workshops are passed over.
   */
  async function viaOpenReview(wanted) {
    const term = encodeURIComponent(wanted.title.slice(0, 250))
    const found = []
    const failures = []
    for (const api of ['https://api2.openreview.net', 'https://api.openreview.net']) {
      let answer = null
      try { answer = await json(`${api}/notes/search?term=${term}&type=terms&content=title&limit=10`) } catch (error) { failures.push(error.message); continue }
      for (const note of answer?.notes ?? []) {
        const value = name => { const field = note.content?.[name]; return field && typeof field === 'object' && !Array.isArray(field) ? field.value : field }
        const bibtex = String(value('_bibtex') ?? '')
        const venue = String(value('venue') ?? '')
        const venueId = String(value('venueid') ?? '')
        if (!bibtex || !samePaper(wanted, { title: value('title'), authors: value('authors') })) continue
        const dblp = /^@\w+\{DBLP:/.test(bibtex)
        if (dblp ? (/publtype=\{informal\}/.test(bibtex) || /^CoRR\b/.test(venue)) : (/submi|reject|withdraw|desk|workshop/i.test(`${venueId} ${venue}`) || /under review|Anonymous/.test(bibtex) || !/^@(inproceedings|article)/.test(bibtex))) continue
        const record = bibRecord(bibtex)
        if (!record || !record.venue || isPreprintVenue(record.venue) || /workshop/i.test(record.venue)) continue
        found.push({ via: dblp ? 'dblp' : 'openreview', record, url: record.url ?? null, venue: dblp ? venue.replace(/\s+\d{4}$/, '') : record.venue, year: (record.date ?? '').slice(0, 4), pages: record.pages ?? '', native: !dblp })
      }
      if (found.length) break
    }
    if (!found.length && failures.length === 2) throw new Error(failures[0])
    // A record of the venue itself before the index's copy of it.
    return found.sort((a, b) => Number(b.native) - Number(a.native))[0] ?? null
  }

  /* ------------------------------ putting it together ------------------------------ */

  /** The venue's own record for a candidate: by its link, its DOI, or the venue's listing for that year; else what the index itself said. */
  async function canonical(candidate, wanted, note) {
    const attempt = async (label, action) => { try { return await action() } catch (error) { note(`${label}: ${error.message}`); return null } }
    let record = null
    if (candidate.url) record = await attempt('record', () => linkRecord(candidate.url))
    if (!record && candidate.doi) record = await attempt('doi', () => doiRecord(candidate.doi))
    // A record read by a DOI is the paper only when it says so — the same title and an author in common: an index can join a
    // preprint to another paper's DOI. The DOI an entry names itself is taken as it is, for that entry alone (see the key in find).
    if (record && !candidate.own && ['crossref', 'acl'].includes(record.published?.source) && !samePaper(wanted, record)) record = null
    const venue = venueOf(candidate.venue)
    const year = Number(candidate.year)
    if (!record && venue && year) {
      if (venue.site === 'neurips' || venue.site === 'iclr') record = await attempt(venue.site, () => fromProceedings(venue.site, year, wanted))
      else if (venue.site === 'pmlr') record = await attempt('pmlr', () => fromPmlr(venue.id, year, wanted))
    }
    if (!record && candidate.record) record = { ...candidate.record, published: { source: candidate.via, url: candidate.record.url ?? null } }
    // An index that names venue and year but no record: that much is known. (A venue the item named itself is no finding.)
    if (!record && year && !candidate.hint && (venue || candidate.via === 'dblp')) record = { kind: 'paper', type: candidate.kind ?? (venue?.kind === 'journal' ? 'article' : 'conference'), title: wanted.title, authors: wanted.authors ?? [], venue: candidate.venue, date: String(year), published: { source: candidate.via, url: candidate.url ?? null } }
    if (!record) return null
    // What the index knew and the venue's file leaves out (NeurIPS's older files have no pages).
    if (!record.pages && candidate.pages) record.pages = candidate.pages
    if (!record.volume && candidate.volume && record.type === 'article') record.volume = candidate.volume
    if (!record.ids?.doi && candidate.doi) record.ids = { ...record.ids, doi: candidate.doi }
    // The index's short name ("ICLR (Poster)") is not a title: the venue is named in full by whoever prints the entry.
    return record
  }

  function publicationQuery(item) {
    const arxiv = item.ids?.arxiv ? normalizeArxiv(item.ids.arxiv) : null
    const wanted = { title: String(item.title ?? '').trim(), authors: item.authors ?? [] }
    // A DOI of the publisher's, or a venue and year, that the entry names itself: the search starts there.
    const ownDoi = item.ids?.doi ? normalizeDoi(item.ids.doi) : null
    const venueHint = item.venue && !isPreprintVenue(item.venue) ? venueOf(item.venue) : null
    const hintYear = (String(item.date ?? '').match(/\d{4}/) ?? [''])[0]
    // Answers are shared by everyone who asks the same thing, so everything an answer depends on that the entry's owner sets is
    // in the key: what one person's DOI, venue or title found is not another person's answer for the same arXiv id (the
    // searches by title and the title checks go by the entry's own title and first author).
    const identity = [
      `${arxiv ? `arxiv:${arxiv}|` : ''}title:${titleKey(wanted.title)}|${[...families(wanted.authors)][0] ?? ''}`,
      ownDoi && !PREPRINT_DOI.test(ownDoi) ? `doi:${ownDoi}` : null,
      venueHint?.site && hintYear ? `venue:${venueHint.id}:${hintYear}` : null,
    ].filter(Boolean).join('|')
    const key = `published:${identity}`
    return { key, arxiv, wanted, ownDoi, venueHint, hintYear }
  }

  // Syncing a mounted bibliography must stay local, including when the library is read-only.
  function cachedVersion(item) {
    const hit = cached(publicationQuery(item).key, 30 * DAY)
    return hit?.found ? publicationFor(item, hit.record) : null
  }

  /**
   * Look for where a paper was published. `item` needs a title; an arXiv id,
   * authors and a year make the search surer. Returns `{ found, record, via,
   * failures, checked }`: `record` holds the fields of the published version
   * (type, venue, date, volume, pages, publisher, DOI, url, `published`), to be
   * merged into the item by `publishedPatch`.
   */
  async function find(item, { force = false } = {}) {
    const { key, arxiv, wanted, ownDoi, venueHint, hintYear } = publicationQuery(item)
    if (!force) {
      const hit = cached(key, 30 * DAY)
      if (hit && (hit.found || now() - hit.checked < 3 * DAY)) return { ...hit, cached: true }
    }
    const failures = []
    const note = message => failures.push(message)
    const attempt = async (label, action) => { try { return await action() } catch (error) { note(`${label}: ${error.message}`); return null } }
    let record = null
    let via = null
    const settle = async candidate => {
      if (!candidate || record) return
      const resolved = await canonical(candidate, wanted, note)
      // The preprint's year is its first posting: a "publication" dated well before it is another work.
      const preprintYear = arxiv && /^\d{4}\./.test(arxiv) ? 2000 + Number(arxiv.slice(0, 2)) : 0
      const year = Number((resolved?.date ?? '').slice(0, 4))
      if (resolved && (!preprintYear || !year || year >= preprintYear - 1)) { record = resolved; via = candidate.via }
    }

    let partial = false
    const search = async () => {
      // A DOI the item already has, when it is a publisher's: the entry is completed from there.
      if (ownDoi && !PREPRINT_DOI.test(ownDoi)) await settle({ via: 'doi', doi: ownDoi, own: true })
      // A venue the item already names (an entry typed as "NeurIPS 2017" with nothing else): its own site for that year.
      const hint = !record ? venueHint : null
      if (hint?.site && hintYear) await settle({ via: hint.site, venue: item.venue, year: hintYear, hint: true })
      if (!record && arxiv) await settle(await attempt('openalex', () => viaOpenAlex(arxiv)))
      // DBLP indexes the proceedings of computer science whole: when it answers and has only the preprint, the proceedings
      // themselves need not be read through below.
      let indexed = false
      if (!record && wanted.title.length >= 8) {
        const before = failures.length
        await settle(await attempt('dblp', () => viaDblp(wanted, arxiv && /^\d{4}\.\d{4,5}$/.test(arxiv) ? arxiv : null)))
        indexed = failures.length === before
      }
      if (!record && wanted.title.length >= 8) {
        const [review, crossref] = await Promise.all([attempt('openreview', () => viaOpenReview(wanted)), attempt('crossref', () => viaCrossref(wanted))])
        // A DOI registered by the venue before an index's record; the venue's own acceptance before both.
        for (const candidate of [review?.native ? review : null, crossref, review].filter(Boolean)) await settle(candidate)
      }
      // When DBLP could not be asked: the proceedings without DOIs, year by year — NeurIPS (December) of the preprint's year, then
      // the next; ICML (July) and ICLR (spring) likewise. The three sites are asked side by side, each for its likelier year first.
      if (!record && !indexed && arxiv && /^\d{4}\./.test(arxiv)) {
        const year = 2000 + Number(arxiv.slice(0, 2))
        const month = Number(arxiv.slice(2, 4))
        const current = new Date(now()).getFullYear()
        const plans = { neurips: [year, year + 1], pmlr: month <= 6 ? [year, year + 1] : [year + 1, year], iclr: [year + 1, year] }
        await Promise.all(Object.entries(plans).map(async ([site, years]) => {
          for (const y of years.filter(candidate => candidate <= current)) {
            if (record) return
            const found = await attempt(`${site} ${y}`, () => site === 'pmlr' ? fromPmlr('icml', y, wanted) : fromProceedings(site, y, wanted))
            if (found && !record) { record = found; via = site }
          }
        }))
      }
    }
    // The services are other people's and some days slow: past the budget the search answers "not known yet" rather than
    // keep a person waiting. What is still being read (a year's listing) is kept when it arrives, for the next time.
    let timer = null
    const expired = await Promise.race([search().then(() => false), new Promise(done => { timer = setTimeout(() => done(true), budget) })])
    clearTimeout(timer)
    if (expired && !record) { partial = true; note('the lookup took too long: ask again in a minute') }
    const result = { found: Boolean(record), record, via, failures, checked: now() }
    // A search that could not reach its sources says nothing either way: it is not remembered.
    if (record || (!failures.length && !partial)) store(key, result)
    return result
  }

  return { find, cachedVersion, doiRecord, linkRecord, listing, pmlrVolumes }
}

/**
 * What changes in a library item when it becomes its published version: the
 * fields of the venue's record, with the item's own title kept when only its
 * capitals differ, its authors kept when it has them, and its arXiv id kept
 * so that the preprint stays one click away.
 */
export function publishedPatch(item, record) {
  const sameTitle = titleKey(item.title) === titleKey(record.title)
  const patch = {
    type: record.type ?? 'conference', venue: record.venue ?? '', date: record.date || item.date || '',
    volume: record.volume ?? '', issue: record.issue ?? '', pages: record.pages ?? '', publisher: record.publisher ?? '', place: record.place ?? '',
    ...(record.series ? { series: record.series } : {}), ...(record.editors?.length ? { editors: record.editors } : {}),
    ...(sameTitle ? {} : { title: record.title }), ...(item.authors?.length ? {} : { authors: record.authors ?? [] }),
    ids: { ...item.ids, ...(record.ids?.doi ? { doi: record.ids.doi } : {}) },
    ...(record.url && !/arxiv\.org/i.test(record.url) ? { url: record.url } : {}),
    published: { ...record.published, at: new Date().toISOString().slice(0, 10) },
  }
  return patch
}

/** The bibliographic version only. Leave the user's library, PDF and annotations alone. */
export function publicationFor(item, record) {
  if (!record?.venue || isPreprintVenue(record.venue) || !/^\d{4}/.test(record.date ?? '') ||
      !samePaper(item, record) || record.ids?.doi && PREPRINT_DOI.test(record.ids.doi)) return null
  const next = { ...item, ...publishedPatch(item, record) }
  if (PREPRINT_DOI.test(next.ids.doi ?? '')) delete next.ids.doi
  if (/^https?:\/\/(?:www\.)?arxiv\.org\//i.test(next.url ?? '')) delete next.url
  return next
}
