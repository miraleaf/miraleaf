/**
 * Library items: what the browser clipper, the "add" box of the Library page
 * and the server agree a saved source looks like.
 *
 * A page snapshot (taken by `extension/collect.js` in the page the user is
 * reading) or a pasted identifier / share text becomes an *item*: metadata
 * only — title, authors, where it came from, identifiers, an excerpt. PDFs and
 * other heavy files never travel with it; `pdfUrl` says where the desktop app
 * can fetch one for its own local store.
 *
 * Pure functions, no DOM: used by the extension popup, the web app, the server
 * and the tests.
 */
import { chineseFamilyName } from './surnames.js'


export const ITEM_KINDS = ['paper', 'blog', 'post', 'web', 'note', 'concept']
/** Sources are what people save; concepts (methods, datasets, tasks…) are the nodes the library's ontology adds between them. */
export const SOURCE_KINDS = ['paper', 'blog', 'post', 'web', 'note']
/**
 * What a `paper` is, bibliographically (`type`; absent on items saved before it existed and on preprints): it decides the
 * BibTeX entry and which fields matter — a book has a publisher where an article has a journal, a chapter's `venue` is its book.
 */
export const PAPER_TYPES = ['article', 'book', 'chapter', 'conference', 'thesis', 'report']
// model: a trained model or backbone (Wan2.2, Qwen3-VL); representation: how a signal is encoded (Plücker ray embedding);
// tool: software used along the way (COLMAP, ViPE).
export const CONCEPT_TYPES = ['method', 'model', 'dataset', 'representation', 'tool', 'task', 'metric', 'topic']
export const LINK_KINDS = ['cites', 'extends', 'discusses', 'contradicts', 'related', 'proposes', 'uses', 'builds_on', 'trained_on', 'evaluated_on', 'about']
export const CONCEPT_RELATIONS = ['proposes', 'uses', 'builds_on', 'trained_on', 'evaluated_on', 'about']

/**
 * Aspects: the questions a collection asks of every source — the columns of
 * its comparison table. Each answer is a short summary, the concepts it names
 * (linked to the source with the aspect's relation) and page-cited evidence.
 * A collection can replace these with its own.
 */
export const DEFAULT_ASPECTS = [
  { key: 'base_model', label: 'Base model · 基座模型', question: 'Which pretrained model(s) or backbone the method is built on, initialized from or fine-tuned from, with size/version.', relation: 'builds_on', type: 'model' },
  { key: 'training_data', label: 'Training data · 训练数据', question: 'Which datasets and data sources the paper trains on (names, sizes, real/synthetic/internal), not only those used for evaluation.', relation: 'trained_on', type: 'dataset' },
  { key: 'data_processing', label: 'Data processing · 数据处理', question: 'How the training data is processed: filtering, annotation (captions, poses, depth), tools and models used, and the resulting format.', relation: 'uses', type: 'tool' },
  { key: 'conditioning', label: 'Control input · 控制输入表示', question: 'How control inputs (camera motion, actions, text) are represented and injected into the model, e.g. pose parameterization and encoding.', relation: 'uses', type: 'representation' },
  { key: 'evaluation', label: 'Evaluation · 评测', question: 'Benchmarks, datasets and metrics the paper evaluates on, and the strongest headline result.', relation: 'evaluated_on', type: 'dataset' },
]

/** Clean user-defined aspects: unique keys, known relations and types, at most 12. */
export function normalizeAspects(list) {
  const seen = new Set()
  const out = []
  for (const aspect of Array.isArray(list) ? list : []) {
    const label = clean(aspect?.label).slice(0, 80)
    const question = clean(aspect?.question).slice(0, 600)
    if (!label) continue
    let key = clean(aspect?.key).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `aspect_${out.length + 1}`
    while (seen.has(key)) key = `${key}_2`
    seen.add(key)
    out.push({ key, label, question: question || label, relation: CONCEPT_RELATIONS.includes(aspect?.relation) ? aspect.relation : 'uses', type: CONCEPT_TYPES.includes(aspect?.type) ? aspect.type : 'method' })
    if (out.length === 12) break
  }
  return out
}

/* ------------------------------ full text ------------------------------ */

/** Letters and digits only, lower-cased: PDF text differs from a quote in spacing, hyphenation, ligatures and quotes. */
const squash = text => String(text ?? '').normalize('NFKC').toLowerCase().replace(/-\s*\n\s*/g, '').replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * How a quote the model gave matches the text it was given: 'exact' (same
 * words; spacing, hyphenation and punctuation ignored), 'close' (a word or two
 * added, dropped or changed — "The Teacher is built on…" for "Teacher is built
 * on…"), or null when it is not there.
 */
export function quoteMatch(text, quote) {
  const needle = squash(quote)
  if (needle.length < 12) return null
  const hay = typeof text === 'string' ? squashed(text) : String(text ?? '')
  // Word triples of the quote: most of them must occur in one passage of the text (around one anchor), not scattered.
  const words = String(quote).normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const triples = []
  if (words.length >= 8) for (let index = 0; index + 3 <= words.length; index += 1) triples.push(words.slice(index, index + 3).join(''))
  // The quote itself and each different triple, looked for together in one pass over the text: the time is the text's
  // length whatever the text and the quote are (a search per triple, and one per passage, took minutes on hostile input).
  const weight = new Map()
  for (const triple of triples) weight.set(triple, (weight.get(triple) ?? 0) + 1)
  const patterns = [needle, ...weight.keys()]
  const search = matcher(patterns)
  // A quote of many pages (none is asked for here: quotes are passages) is only looked for as it stands.
  if (!search) return hay.includes(needle) ? 'exact' : null
  // Each occurrence of a triple (the first 20 at most) is a candidate passage.
  const starts = patterns.map(() => [])
  let exact = false
  search(hay, 0, hay.length, (which, end) => {
    if (which === 0) { exact = true; return false }
    if (starts[which].length < 20) starts[which].push(end - patterns[which].length + 1)
    return true
  })
  if (exact) return 'exact'
  if (!triples.length) return null
  const span = needle.length * 1.5
  const longest = Math.max(...patterns.slice(1).map(pattern => pattern.length))
  const counts = patterns.map(pattern => weight.get(pattern) ?? 0)
  const seen = new Int32Array(patterns.length)
  const tried = new Set()
  // What the passages may cost in all: more than any quote of a few sentences needs (600 characters: under 6 million).
  let budget = 8_000_000
  let passage = 0
  for (let which = 1; which < patterns.length; which += 1) {
    for (const at of starts[which]) {
      if (tried.has(at)) continue
      tried.add(at)
      // The triples that start within `span` of this one, each counted as often as the quote has it.
      const from = Math.max(0, Math.trunc(at - span))
      const to = Math.floor(at + span)
      const until = Math.min(hay.length, to + longest)
      if ((budget -= until - from) < 0) return null
      passage += 1
      let count = 0
      search(hay, from, until, (other, end) => {
        if (other && seen[other] !== passage && end - patterns[other].length + 1 <= to) { seen[other] = passage; count += counts[other] }
        return true
      })
      if (count / triples.length >= 0.8) return 'close'
    }
  }
  return null
}

/** The text a quote is looked for in, squashed; kept for the next quote checked against the same text. */
let lastText = null
let lastSquashed = ''
function squashed(text) {
  if (text !== lastText) { lastSquashed = squash(text); lastText = text }
  return lastSquashed
}

/**
 * A search for several strings at once (Aho–Corasick, as a table): `search(text, from, to, found)` reads
 * text[from, to) once and calls `found(which, end)` for every occurrence of patterns[which] that lies in it, `end`
 * being the index of its last character; `found` returning false stops the search. Null when the patterns are too
 * long for a table (far longer than a quoted passage).
 */
function matcher(patterns) {
  // The characters of the patterns are numbered from 1; every other character is 0 and leads back to the start.
  const codes = new Uint16Array(65536)
  let width = 1
  let size = 1
  for (const pattern of patterns) {
    size += pattern.length
    for (let index = 0; index < pattern.length; index += 1) { const code = pattern.charCodeAt(index); if (!codes[code]) codes[code] = width++ }
  }
  if (size * width > 6_000_000) return null
  const next = new Int32Array(size * width)
  const ends = [[]]
  patterns.forEach((pattern, which) => {
    let node = 0
    for (let index = 0; index < pattern.length; index += 1) {
      const slot = node * width + codes[pattern.charCodeAt(index)]
      if (!next[slot]) { next[slot] = ends.length; ends.push([]) }
      node = next[slot]
    }
    ends[node].push(which)
  })
  // Breadth first: where a node has no way on, the way on of its longest suffix that is also a start of a pattern.
  const fail = new Int32Array(ends.length)
  const queue = new Int32Array(ends.length)
  let tail = 0
  for (let code = 1; code < width; code += 1) if (next[code]) queue[tail++] = next[code]
  for (let head = 0; head < tail; head += 1) {
    const node = queue[head]
    const back = fail[node]
    if (ends[back].length) ends[node] = ends[node].concat(ends[back])
    for (let code = 1; code < width; code += 1) {
      const slot = node * width + code
      if (next[slot]) { fail[next[slot]] = next[back * width + code]; queue[tail++] = next[slot] } else next[slot] = next[back * width + code]
    }
  }
  const hit = Uint8Array.from(ends, list => list.length ? 1 : 0)
  return (text, from, to, found) => {
    let node = 0
    for (let index = from; index < to; index += 1) {
      node = next[node * width + codes[text.charCodeAt(index)]]
      if (hit[node]) for (const which of ends[node]) if (found(which, index) === false) return
    }
  }
}

/** Whether a quote occurs in the text, exactly or with a word or two different. */
export const quoteFound = (text, quote) => quoteMatch(text, quote) !== null

/**
 * What the reader sends with a question: the page in view and its neighbours,
 * plus the pages that mention the question's own terms (a benchmark, a model
 * name, a symbol) wherever they are, marked "--- p. N ---", within `limit`.
 * `pages` are page texts (index 0 is page 1).
 */
export function readingContext(pages, around, question = '', limit = 24000) {
  const count = pages.length
  const near = [around, around + 1, around - 1].filter(page => page >= 1 && page <= count)
  // Terms: Latin words and numbers of 3+ characters, minus common question words.
  const stop = new Set(['the', 'and', 'what', 'which', 'how', 'does', 'did', 'this', 'that', 'with', 'for', 'are', 'was', 'were', 'why', 'paper', 'model', 'models', 'method', 'give', 'value', 'values', 'from', 'about', 'its', 'their', 'use', 'used', 'using'])
  const lowered = pages.map(text => String(text).toLowerCase())
  // A term on most pages (the paper's own name) says nothing about where the answer is.
  const terms = [...new Set((String(question).match(/[A-Za-z][\w.+-]{2,}|\d+(?:\.\d+)?/g) ?? []).map(term => term.toLowerCase()).filter(term => !stop.has(term)))]
    .filter(term => lowered.filter(text => text.includes(term)).length <= Math.max(2, count * 0.4))
  const scored = terms.length ? lowered.map((lower, index) => {
    let score = 0
    for (const term of terms) { let at = lower.indexOf(term); while (at >= 0 && score < 50) { score += term.length > 4 ? 2 : 1; at = lower.indexOf(term, at + term.length) } }
    return { page: index + 1, score }
  }).filter(entry => entry.score > 0 && !near.includes(entry.page)).sort((a, b) => b.score - a.score).slice(0, 3).map(entry => entry.page) : []
  const order = [...near, ...scored, around + 2, 1].filter((page, index, list) => page >= 1 && page <= count && list.indexOf(page) === index)
  const parts = []
  let size = 0
  for (const number of order) {
    const text = String(pages[number - 1] ?? '')
    if (size + text.length > limit) continue
    parts.push({ number, text })
    size += text.length
  }
  return parts.sort((a, b) => a.number - b.number).map(part => `--- p. ${part.number} ---\n${part.text}`).join('\n\n')
}

/* ------------------------------ reference lists ------------------------------ */

/** A title reduced to what identifies it across citation styles: letters and digits, lower-case, at most 80. */
export const titleKey = title => String(title ?? '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '').slice(0, 80)

/** The identity a reference is matched by: arXiv id, DOI, or its title. */
export function referenceKey(reference) {
  if (reference.arxiv) return `arxiv:${reference.arxiv}`
  if (reference.doi) return `doi:${reference.doi}`
  const key = titleKey(reference.title)
  return key.length >= 12 ? `title:${key}` : null
}

/** The keys a library item is known by, to find citations of it in other papers' reference lists. */
export function itemReferenceKeys(item) {
  return [item.ids?.arxiv && `arxiv:${normalizeArxiv(item.ids.arxiv) ?? item.ids.arxiv}`, item.ids?.doi && `doi:${normalizeDoi(item.ids.doi)}`,
    titleKey(item.title).length >= 12 && `title:${titleKey(item.title)}`].filter(Boolean)
}

/** Title of one reference entry: the sentence after the author list ("A. B, C. D, and E. F. Title here. In Venue, 2024."). */
function referenceTitle(entry) {
  const text = entry.replace(/^\s*\[\d+\]\s*/, '')
  // The author list ends at the first ". " not preceded by an initial ("J." "C. K.") — "et al." ends it too.
  const sentence = /(?:et al|[a-z\u00C0-\u024F]{2,}|[A-Z]{2,}|\))\.\s+(?=\S)/g
  let match
  let start = -1
  while ((match = sentence.exec(text))) {
    if (match.index > 3) { start = match.index + match[0].length; break }
  }
  if (start < 0) return ''
  let title = text.slice(start)
  // Ends at the venue: ". In ", ". arXiv", ", 2024", "Advances in", "Proceedings", a URL, or the next sentence.
  title = title.split(/\.\s+(?:In\s|arXiv|ArXiv|CoRR|Advances|Proceedings|IEEE|ACM|Transactions|Journal|International|Conference|Official|Technical|The\s+(?:International|Journal)|https?:)|\?\s+(?=[A-Z])|(?<!\s)\s+arXiv preprint|,\s*(?:19|20)\d\d\b|\.\s+[A-Z][a-z]+\s+(?:19|20)\d\d|https?:\/\//)[0]
  title = title.replace(/\.\s+[A-Z][\w ]{0,40}$/, '').replace(/(?<![.,\s])[.,\s]+$/, '').trim()
  // "arXiv preprint arXiv:2606.26740, 2026a": no title in this entry, only its identifier.
  if (/^(arxiv preprint|preprint|technical report|available at)/i.test(title)) return ''
  return title.split(/\s+/).length >= 2 ? title.slice(0, 300) : ''
}

/**
 * Descriptions rather than named things: "internal video data", "web videos",
 * "a pretrained DiT". Two papers both using "internal data" share nothing.
 */
export const GENERIC_CONCEPT = /^(?:(?:self-?collected|internal(?:ly collected)?|in-house|proprietary|private|our own|custom|large-scale|general|public|synthetic|real-world|web|internet|online|game(?:play)?|human-played)\b.*\b(?:data|dataset|datasets|videos?|clips|recordings|corpus|footage)|(?:a |the )?pre-?trained (?:(?:joint )?(?:audio-visual |video |image )?(?:generation |generative |diffusion )?)(?:model|backbone|transformer|dit|generator)s?)$/i

/** A concept family across sizes and variants ("Wan 2.2 I2V-A14B", "Wan2.2-5B" → "wan22"). */
export const familyKey = name => titleKey(name)

/**
 * The reference list of a paper, from its page texts: numbered ("[12] …") or
 * author–year entries, each with its title, arXiv id, DOI and year where the
 * entry gives them. Runs where the PDF is; only these few fields are sent on.
 */
export function parseReferences(pages) {
  const lines = []
  let inReferences = false
  for (const raw of pages) {
    for (const line of String(raw ?? '').split('\n')) {
      const trimmed = line.trim()
      if (/^(\d+\.?\s*)?(references|bibliography|参考文献)$/i.test(trimmed)) { inReferences = true; continue }
      if (!inReferences) continue
      if ((/^(appendix|appendices|supplementary( material)?|附录)\b/i.test(trimmed) || /^[A-H](\.\d+)?\s+[A-Z][a-z][\w-]*(\s+[\w-]+){0,8}$/.test(trimmed)) && !/\d{4}[.,)]|et al/.test(trimmed)) { inReferences = false; continue }
      if (trimmed && !/^\d{1,3}$/.test(trimmed)) lines.push(trimmed)
    }
  }
  if (!lines.length) return []
  const numbered = lines.filter(line => /^\[\d+\]/.test(line)).length >= 3
  const entries = []
  let current = ''
  const ends = text => /(?:(?:19|20)\d\d[a-z]?|https?:\/\/\S+|\S+\/)\.?\s*$/.test(text) || /\.\s*$/.test(text) && /(?:19|20)\d\d/.test(text)
  for (const line of lines) {
    const starts = numbered ? /^\[\d+\]/.test(line) : (ends(current) && /^[A-Z\u00C0-\u024F][\w\u00C0-\u024F'’.-]*[\s,]/.test(line) && !/^(In|URL|arXiv|Proceedings|Advances|pages)\b/.test(line))
    if (starts && current) { entries.push(current); current = '' }
    // Words broken across lines: "Vic-" + "tor"; a URL broken across lines is joined without a space.
    current = !current ? line : /[a-z]-$/.test(current) && /^[a-z]/.test(line) ? `${current.slice(0, -1)}${line}` : /https?:\/\/\S*$/.test(current) && !/\s/.test(line.split(' ')[0].slice(-1)) && /^[\w./-]+/.test(line) && current.endsWith('/') ? `${current}${line}` : `${current} ${line}`
  }
  if (current) entries.push(current)
  const out = []
  for (const entry of entries.slice(0, 600)) {
    if (entry.length < 25) continue
    const arxiv = entry.match(/arXiv[:\s]*(\d{4}\.\d{4,5})/i)?.[1] ?? entry.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i)?.[1] ?? null
    const doi = normalizeDoi(entry.match(/\b(?:doi:|doi\.org\/)\s*(10\.\d{4,9}\/\S+)/i)?.[1] ?? '')
    const title = referenceTitle(entry)
    const year = entry.match(/\b((?:19|20)\d\d)[a-z]?\b(?![\s\S]*\b(?:19|20)\d\d[a-z]?\b)/)?.[1] ?? null
    const reference = { title, ...(arxiv ? { arxiv } : {}), ...(doi ? { doi } : {}), ...(year ? { year } : {}) }
    if (referenceKey(reference)) out.push(reference)
  }
  return out
}

/**
 * A paper's text for the model, page by page ("--- p. N ---"), without the
 * reference list (long, and full of other papers' methods to confuse with
 * this one's); appendices after it are kept — data and training details live there.
 */
export function paperText(pages, limit = 180000) {
  const out = []
  let inReferences = false
  for (const [index, raw] of pages.entries()) {
    const lines = String(raw ?? '').split('\n')
    const kept = []
    for (const line of lines) {
      const trimmed = line.trim()
      if (/^(\d+\.?\s*)?(references|bibliography|参考文献)$/i.test(trimmed)) { inReferences = true; continue }
      // Appendix headings end the reference list: "Appendix …", "A More Ablations", "B.2 Training data" (capitalised, no year).
      if (inReferences && (/^(appendix|appendices|supplementary( material)?|附录)\b/i.test(trimmed) || /^[A-H](\.\d+)?\s+[A-Z][a-z][\w-]*(\s+[\w-]+){0,8}$/.test(trimmed)) && !/\d{4}[.,)]|et al/.test(trimmed)) inReferences = false
      if (!inReferences) kept.push(line)
    }
    const text = kept.join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    if (text) out.push(`--- p. ${index + 1} ---\n${text}`)
  }
  let text = out.join('\n\n')
  if (text.length > limit) text = `${text.slice(0, limit)}\n[… truncated]`
  return text
}
export const MAX_EXCERPT = 6000

const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
const clip = (value, max) => {
  const text = clean(value)
  if (text.length <= max) return text
  return text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}
const uniq = list => [...new Set(list.map(clean).filter(Boolean))]

// Parentheses inside the path belong to the link, an enclosing one to the prose.
function linkPart(value) {
  let depth = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    if (value[i] === ')' && --depth < 0) return value.slice(0, i)
  }
  return value
}

/** `10.1145/xyz` from a DOI, `doi:` prefix, or doi.org URL; lower-cased (DOIs are case-insensitive). */
export function normalizeDoi(value) {
  const match = clean(value).match(/(?:doi:\s*|(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/[^\s"<>]+)/i)
  return match ? linkPart(match[1]).replace(/[.,;\]]+$/, '').toLowerCase() : null
}

/** `2401.01234` (version dropped) or an old-style `hep-th/9901001`, from an id or an arXiv URL. */
export function normalizeArxiv(value) {
  const text = clean(value)
  const match = text.match(/(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv\s*(?::\s*)?|^)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?(?:\.pdf)?(?:[?#].*)?$/i)
  return match ? match[1] : null
}

/** `33301246` from a PubMed id, "PMID: 33301246" or a PubMed link. */
export function normalizePmid(value) {
  const text = clean(String(value ?? ''))
  const match = text.match(/(?:pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pubmed)\/(\d{1,9})(?:[/?#]|$)/i) ?? text.match(/^(?:pmid|pubmed(?:\s*id)?)?\s*(?:[:：#]\s*)?(\d{1,9})$/i)
  return match && Number(match[1]) > 0 ? String(Number(match[1])) : null
}

/** `PMC7745181` from a PubMed Central id or link. */
export function normalizePmcid(value) {
  const match = clean(String(value ?? '')).match(/(?:^|[/\s:=])(PMC\d{1,9})(?=$|[/?#.,;\s])/i)
  return match ? match[1].toUpperCase() : null
}

/**
 * The ISBN-13 (digits only) of an ISBN-10 or ISBN-13, written with or without
 * hyphens and an "ISBN" label; null when the check digit does not hold (so an
 * ISSN, a phone number or a typo is not taken for a book).
 */
export function normalizeIsbn(value) {
  const ean = digits => (10 - [...digits].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) % 10) % 10
  for (const [, , candidate] of String(value ?? '').matchAll(/(^|[^\dXx])((?:97[89][\s\-‐–]?)?(?:\d[\s\-‐–]?){9}[\dXx])(?![\dXx])/g)) {
    const text = candidate.replace(/[\s\-‐–]/g, '').toUpperCase()
    if (text.length === 13 && ean(text.slice(0, 12)) === Number(text[12])) return text
    if (text.length === 10) {
      const sum = [...text].reduce((total, char, index) => total + (char === 'X' ? 10 : Number(char)) * (10 - index), 0)
      if (sum % 11 === 0 && !text.slice(0, 9).includes('X')) return `978${text.slice(0, 9)}${ean(`978${text.slice(0, 9)}`)}`
    }
  }
  return null
}

/**
 * The paper's own identifiers, from the text of its first page: arXiv's stamp
 * ("arXiv:2505.02387v1 [cs.CL] 5 May 2025") and a DOI in the header or footer.
 * Only the first of each; a reference list is not on the first page often
 * enough to matter, and callers check the title of what the id resolves to.
 */
export function paperIdsInText(text) {
  const value = String(text ?? '').slice(0, 20000)
  const arxiv = value.match(/arXiv\s*:\s*(\d{4}\.\d{4,5})(?:v\d+)?/i)?.[1] ?? null
  const doi = value.match(/\b(?:doi(?:\.org)?[:/]\s*)?(10\.\d{4,9}\/[^\s"<>]+)/i)?.[1]
  return { arxiv, doi: doi ? normalizeDoi(doi) : null }
}

/**
 * What a saved web page says about the paper it shows: its source URL (a
 * SingleFile comment, the canonical link, og:url), the arXiv id or DOI in that
 * URL or in citation_* tags, and the page title ("[2505.22617] Title" on arXiv).
 * Zotero's snapshots are SingleFile pages, which drop most <meta> tags.
 */
export function snapshotPaper(html) {
  const head = String(html ?? '').slice(0, 400_000)
  const metas = metaTags(head)
  const first = (...names) => names.map(name => metas[name]?.[0]).find(Boolean)
  const url = head.match(/<!--\s*Page saved with SingleFile\s+url:\s*(\S+)/i)?.[1]
    ?? head.match(/<link\b[^>]*\brel=["']?canonical["']?[^>]*\bhref=["']?([^"'\s>]+)/i)?.[1]
    ?? first('og:url', 'citation_abstract_html_url') ?? null
  const arxiv = (url && /arxiv\.org\//i.test(url) ? normalizeArxiv(url.replace(/[?#].*$/, '')) : null) ?? (first('citation_arxiv_id') ? normalizeArxiv(first('citation_arxiv_id')) : null)
  const doi = first('citation_doi', 'dc.identifier') ? normalizeDoi(first('citation_doi', 'dc.identifier')) : url && /doi\.org\/|\/doi\//i.test(url) ? normalizeDoi(url) : null
  const rawTitle = first('citation_title', 'og:title') ?? head.match(/<title>([^<]+)<\/title>/i)?.[1] ?? ''
  const title = rawTitle.replace(/^\s*\[[^\]]+\]\s*/, '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').trim()
  return { url, arxiv, doi, title, metas }
}

/** How much two titles agree, 0..1: shared words over the shorter title's words. */
export function titleOverlap(a, b) {
  const words = title => new Set(String(title ?? '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 1))
  const left = words(a)
  const right = words(b)
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const word of left) if (right.has(word)) shared += 1
  return shared / Math.min(left.size, right.size)
}

const TRACKING = /^(utm_\w+|fbclid|gclid|spm|share_from_user_hidden|xsec_source|xhsshare|appuid|apptime|share_id|ref_src|ref_url|mibextid)$/i

/** A URL reduced to what identifies the page: no tracking parameters, no fragment, no trailing slash. */
export function normalizeUrl(value) {
  let url
  try { url = new URL(clean(value)) } catch { return null }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null
  url.hash = ''
  url.hostname = url.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '')
  if (url.hostname === 'twitter.com') url.hostname = 'x.com'
  // Share, Shorts and watch URLs for one video should meet in the library.
  const video = siteOf(url.href)
  if (video.site === 'youtube' && video.id) return `https://www.youtube.com/watch?v=${video.id}`
  if (video.site === 'bilibili' && video.id) {
    const part = url.searchParams.get('p')
    return `https://www.bilibili.com/video/${video.id}${/^\d+$/.test(part) && Number(part) > 1 ? '?p=' + part : ''}`
  }
  // X share links carry ?s=20&t=…; nothing in an X query string identifies the post.
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key) || url.hostname === 'x.com') url.searchParams.delete(key)
  url.searchParams.sort()
  let text = url.toString()
  if (url.pathname !== '/' && text.endsWith('/') && !url.search) text = text.slice(0, -1)
  return text
}

/** Which well-known site a URL belongs to, with its own id where it has one. */
export function siteOf(value) {
  let url
  try { url = new URL(value) } catch { return { site: null } }
  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '')
  if (host === 'x.com' || host === 'twitter.com') {
    const status = url.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/)
    return { site: 'x', id: status?.[2] ?? null, handle: status?.[1] ?? null }
  }
  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com')) {
    const note = url.pathname.match(/\/(?:explore|discovery\/item|user\/profile\/[^/]+)\/([0-9a-f]{24})/i)
    return { site: 'xiaohongshu', id: note?.[1] ?? null }
  }
  if (host === 'xhslink.com') return { site: 'xiaohongshu', id: null }
  if (host === 'arxiv.org' || host.endsWith('.arxiv.org')) return { site: 'arxiv', id: normalizeArxiv(url.href) }
  if (host === 'pubmed.ncbi.nlm.nih.gov' || (host === 'ncbi.nlm.nih.gov' && /^\/pubmed\/\d/.test(url.pathname))) return { site: 'pubmed', id: normalizePmid(url.href.replace(/[?#].*$/, '')) }
  if (host === 'pmc.ncbi.nlm.nih.gov' || (host === 'ncbi.nlm.nih.gov' && /^\/pmc\//.test(url.pathname))) return { site: 'pmc', id: normalizePmcid(url.pathname) }
  if (host === 'openreview.net') return { site: 'openreview', id: url.searchParams.get('id') }
  if (host === 'doi.org' || host === 'dx.doi.org') return { site: 'doi', id: normalizeDoi(url.pathname) }
  if (host === 'aclanthology.org') return { site: 'acl', id: url.pathname.replace(/^\/|\/$|\.pdf$/g, '') || null }
  if (host === 'zhuanlan.zhihu.com' || host === 'zhihu.com') return { site: 'zhihu', id: null }
  if (host === 'mp.weixin.qq.com') return { site: 'wechat', id: null }
  if (host === 'medium.com' || host.endsWith('.medium.com')) return { site: 'medium', id: null }
  if (host === 'substack.com' || host.endsWith('.substack.com')) return { site: 'substack', id: null }
  if (host === 'github.com') return { site: 'github', id: null }
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'music.youtube.com') {
    const id = host === 'youtu.be' ? url.pathname.split('/')[1] : url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1]
    return { site: 'youtube', id: /^[\w-]{11}$/.test(id ?? '') ? id : null }
  }
  if (host === 'bilibili.com' || host === 'b23.tv') return { site: 'bilibili', id: url.pathname.match(/^\/(?:video\/)?(BV[\w]{10}|av\d+)(?:\/|$)/)?.[1] ?? null }
  if (host === 'huggingface.co') return { site: 'huggingface', id: null }
  if (host === 'reddit.com' || host === 'old.reddit.com' || host === 'redd.it') return { site: 'reddit', id: null }
  if (host === 'stackoverflow.com' || host.endsWith('.stackexchange.com')) return { site: 'stackexchange', id: null }
  if (host === 'weibo.com' || host === 'weibo.cn') return { site: 'weibo', id: null }
  if (host === 'douyin.com' || host === 'v.douyin.com') return { site: 'douyin', id: null }
  if (host === 'okjike.com' || host.endsWith('.okjike.com')) return { site: 'jike', id: null }
  if (host === 'v2ex.com') return { site: 'v2ex', id: null }
  if (host === 'linux.do') return { site: 'linuxdo', id: null }
  if (host === 'juejin.cn') return { site: 'juejin', id: null }
  return { site: null, id: null, host }
}

/**
 * The identity of an item inside one collection: saving the same paper twice
 * (from arXiv and from the publisher, or from the abs and the pdf page)
 * updates one entry. DOI first, then arXiv, then a PubMed id, then a book's
 * ISBN (a chapter shares its book's, so not a chapter's), then a site's own
 * id, then the URL.
 */
export function itemKey(item) {
  if (item.kind === 'concept') return `concept:${clean(item.title).toLowerCase().normalize('NFKC').replace(/[\s\-_]+/g, ' ').slice(0, 200)}`
  const ids = item.ids ?? {}
  if (ids.doi) return `doi:${normalizeDoi(ids.doi)}`
  if (ids.arxiv) return `arxiv:${normalizeArxiv(ids.arxiv) ?? ids.arxiv}`
  if (ids.pmid) return `pmid:${normalizePmid(ids.pmid) ?? ids.pmid}`
  if (ids.isbn && item.type !== 'chapter') return `isbn:${normalizeIsbn(ids.isbn) ?? ids.isbn}`
  const site = item.url ? siteOf(item.url) : { site: null }
  if (site.site === 'x' && site.id) return `x:${site.id}`
  if (site.site === 'xiaohongshu' && site.id) return `xhs:${site.id}`
  if (site.site === 'openreview' && site.id) return `openreview:${site.id}`
  const url = item.url ? normalizeUrl(item.url) : null
  if (url) return `url:${url}`
  return `title:${clean(item.title).toLowerCase().slice(0, 200)}`
}

/* ------------------------------ page snapshots ------------------------------ */

export const SITE_NAMES = {
  x: 'X', xiaohongshu: 'Xiaohongshu', zhihu: 'Zhihu', wechat: 'WeChat', medium: 'Medium', substack: 'Substack', github: 'GitHub',
  youtube: 'YouTube', bilibili: 'Bilibili', reddit: 'Reddit', stackexchange: 'Stack Exchange', huggingface: 'Hugging Face',
  weibo: 'Weibo', douyin: 'Douyin', juejin: 'Juejin', jike: 'Jike', v2ex: 'V2EX', linuxdo: 'LINUX DO',
  arxiv: 'arXiv', acl: 'ACL Anthology', doi: 'DOI', openreview: 'OpenReview', pubmed: 'PubMed', pmc: 'PMC',
}

function webKind(site, url) {
  if (['youtube', 'bilibili', 'douyin', 'reddit', 'weibo', 'jike', 'v2ex', 'linuxdo', 'stackexchange', 'x', 'xiaohongshu'].includes(site)) return 'post'
  if (site === 'zhihu' && /\/question\//.test(url)) return 'post'
  if (['zhihu', 'wechat', 'medium', 'substack', 'juejin'].includes(site)) return 'blog'
  return 'web'
}

// Relative metadata links (PDFs, cover images) are common. Never store executable or inline URLs from a page.
export function webUrl(value, base) {
  if (!clean(value)) return null
  try {
    const url = new URL(value, base || undefined)
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.href.length <= 2000 ? url.href : null
  } catch { return null }
}

const meta = (snapshot, ...names) => {
  for (const name of names) {
    const values = snapshot.metas?.[name.toLowerCase()]
    if (values?.length) return values
  }
  return []
}
const first = (snapshot, ...names) => clean(meta(snapshot, ...names)[0])

function jsonLdNodes(snapshot) {
  const out = []
  const visit = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 8) return
    if (Array.isArray(node)) return node.forEach(child => visit(child, depth + 1))
    if (node['@graph']) visit(node['@graph'], depth + 1)
    if (node.mainEntity) visit(node.mainEntity, depth + 1)
    if (node['@type']) out.push(node)
  }
  for (const block of snapshot.jsonld ?? []) visit(block)
  return out
}
const typeOf = node => [].concat(node['@type']).map(clean)
const names = value => [].concat(value ?? []).map(person => typeof person === 'string' ? person : person?.name).filter(Boolean)

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** `2024-03-07` from the many date spellings pages use; a bare year stays a year. */
export function normalizeDate(value) {
  const text = clean(value)
  if (!text) return ''
  if (/^\d{4}$/.test(text)) return text
  const slash = text.match(/^(\d{4})[/.-](\d{1,2})(?:[/.-](\d{1,2}))?/)
  if (slash) return [slash[1], slash[2].padStart(2, '0'), slash[3]?.padStart(2, '0')].filter(Boolean).join('-')
  // "2020 Dec 31" (PubMed), "3 January 2017", "June 2003", "Dec 31, 2020": read here, not by Date.parse, which takes them for local time.
  const named = text.match(/^(?<y>\d{4})\s+(?<m>[A-Za-z]{3,9})\.?(?:\s+(?<d>\d{1,2}))?\b/) ?? text.match(/^(?:(?<d>\d{1,2})\s+)?(?<m>[A-Za-z]{3,9})\.?,?\s+(?<y>\d{4})$/) ?? text.match(/^(?<m>[A-Za-z]{3,9})\.?\s+(?<d>\d{1,2}),?\s+(?<y>\d{4})$/)
  const month = named ? MONTHS.indexOf(named.groups.m.slice(0, 3).toLowerCase()) + 1 : 0
  if (month) return [named.groups.y, String(month).padStart(2, '0'), named.groups.d?.padStart(2, '0')].filter(Boolean).join('-')
  const parsed = Date.parse(text)
  return Number.isNaN(parsed) ? '' : new Date(parsed).toISOString().slice(0, 10)
}

/** Author names as written; "Last, First" from citation_author becomes "First Last". */
const authorName = name => {
  const text = clean(name)
  const comma = text.match(/^([^,]+),\s*([^,]+)$/)
  // "Frenck, Robert" is family first; "Robert W Frenck, Jr" (PMC) is a name with its suffix.
  if (comma && /^(Jr|Sr|II|III|IV|2nd|3rd)\.?$/i.test(comma[2])) return `${comma[1]} ${comma[2]}`
  return comma ? `${comma[2]} ${comma[1]}` : text
}

/**
 * A person as reference managers write them — "Polack, Fernando P", "Frenck, Robert W, Jr", "张三" — as "Fernando P Polack".
 * Chinese, Japanese and Korean names keep their order, and a name without a comma is taken as written.
 */
export function personName(name) {
  const text = clean(name).replace(/[,;]+$/, '')
  if (/[぀-ヿ㐀-鿿가-힯]/.test(text)) return text.replace(/\s*,\s*/g, '')
  const [family, given = '', suffix] = text.split(/\s*,\s*/)
  // MEDLINE writes the suffix after the given names with no comma: "Frenck, Robert W Jr".
  const tail = given.match(/^(.*\S)\s+(Jr\.?|Sr\.?|2nd|3rd|II|III|IV)$/)
  return given ? clean(`${tail ? tail[1] : given} ${family} ${suffix ?? tail?.[2] ?? ''}`) : text
}

/** MEDLINE's short form, "Polack FP" or "Frenck RW Jr", as "F. P. Polack": BibTeX would take the initials for the family name. */
export function medlineName(name) {
  const text = clean(name)
  const match = text.match(/^(.+?)\s+([A-Z]{1,4})(?:\s+(Jr|Sr|2nd|3rd|II|III|IV))?$/)
  return match ? `${[...match[2]].map(letter => `${letter}.`).join(' ')} ${match[1]}${match[3] ? ` ${match[3]}` : ''}` : text
}

/**
 * Turn what the clipper read from a page into an item.
 *
 * snapshot: { url, title, metas: { lowercased name → [content] }, jsonld: [objects],
 *   canonical, selection, text, lang, x?: { text, author, handle, time, images, quoted },
 *   xhs?: { title, desc, author, date, images, tags } }
 */
/** <meta name|property=… content=…> of an HTML page, lower-cased names → contents (what shared/capture.js fromPage reads). */
export function metaTags(html) {
  const metas = Object.create(null)
  const decode = value => value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  for (const [tag] of html.slice(0, 400_000).matchAll(/<meta\b[^>]*>/gi)) {
    const name = tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase()
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i)
    if (name && content) (metas[name] ??= []).push(decode(content[1] ?? content[2]))
  }
  return metas
}

export function fromPage(snapshot) {
  const source = webUrl(snapshot.url)
  const canonical = webUrl(snapshot.canonical, source)
  const site = siteOf(source || canonical)
  // A stale canonical on a feed or a SPA can refer to another post or even the home page.
  const url = source && (site.id || !canonical || new URL(canonical).origin !== new URL(source).origin) ? source : canonical
  const links = list => uniq(list.map(value => webUrl(value, url)).filter(Boolean))
  const nodes = jsonLdNodes(snapshot)
  const selection = clip(snapshot.selection, 20000)
  const base = { url: normalizeUrl(url) ?? undefined, site: site.site ?? undefined, quote: selection || undefined, capturedAt: new Date().toISOString() }

  if (site.site === 'x' && snapshot.x?.text) {
    const x = snapshot.x
    const author = clean(x.author) || (x.handle ? `@${clean(x.handle).replace(/^@/, '')}` : '')
    return finish({
      ...base, kind: 'post', url: site.id ? `https://x.com/${clean(x.handle).replace(/^@/, '') || site.handle}/status/${site.id}` : base.url,
      title: clip(x.text, 140), authors: author ? [author] : [], handle: clean(x.handle).replace(/^@/, '') || site.handle || undefined,
      date: normalizeDate(x.time), excerpt: clip(x.text, MAX_EXCERPT), images: links(x.images ?? []).slice(0, 8),
      quotedUrl: x.quoted ? normalizeUrl(x.quoted) ?? undefined : undefined, links: links(x.links ?? []).slice(0, 20),
    })
  }

  if (site.site === 'xiaohongshu') {
    const xhs = snapshot.xhs ?? {}
    const title = clean(xhs.title) || first(snapshot, 'og:title', 'twitter:title').replace(/\s*-\s*小红书\s*$/, '') || clean(snapshot.title).replace(/\s*-\s*小红书\s*$/, '')
    const desc = clean(xhs.desc) || first(snapshot, 'og:description', 'description')
    return finish({
      ...base, kind: 'post', title: clip(title || desc, 140), authors: uniq([xhs.author]),
      date: normalizeDate(xhs.date), excerpt: clip(desc, MAX_EXCERPT),
      images: links([...(xhs.images ?? []), ...meta(snapshot, 'og:image')]).slice(0, 8),
      tags: uniq([...(xhs.tags ?? []), ...first(snapshot, 'keywords').split(/[,，]/)].map(tag => String(tag).replace(/^#/, ''))).slice(0, 12),
    })
  }

  const citationTitle = first(snapshot, 'citation_title', 'dc.title')
  const scholarly = nodes.find(node => typeOf(node).some(type => /ScholarlyArticle|Report|Thesis/.test(type)))
  const doi = normalizeDoi(first(snapshot, 'citation_doi', 'dc.identifier', 'prism.doi', 'bepress_citation_doi') || '') ?? (site.site === 'doi' ? site.id : null)
  const arxiv = normalizeArxiv(first(snapshot, 'citation_arxiv_id') || '') ?? (site.site === 'arxiv' ? site.id : null)
  const pmid = normalizePmid(first(snapshot, 'citation_pmid') || '') ?? (site.site === 'pubmed' ? site.id : null)
  const openreview = site.site === 'openreview' && site.id && /\/(?:forum|pdf)\?/.test(url) ? site.id : null
  const acl = site.site === 'acl' && /^\d{4}\.[\w-]+\.\d+$/.test(site.id)
  const pmcid = site.site === 'pmc' ? site.id : null
  if (citationTitle || scholarly || doi || arxiv || pmid || pmcid || openreview || acl) {
    // PubMed's own pages list everyone in one tag, as "Polack FP;Thomas SJ;"; the others repeat citation_author.
    const listed = meta(snapshot, 'citation_author', 'dc.creator').map(authorName)
    const authors = listed.length ? listed : first(snapshot, 'citation_authors').split(';').map(medlineName).filter(Boolean)
    const journal = first(snapshot, 'citation_journal_title', 'citation_conference_title')
    const book = first(snapshot, 'citation_inbook_title')
    const publisher = first(snapshot, 'citation_publisher')
    const isbn = normalizeIsbn(first(snapshot, 'citation_isbn'))
    // A book's page names a publisher and an ISBN and no journal; a chapter's names the book it is in.
    const type = journal ? undefined : book ? 'chapter' : isbn ? 'book' : undefined
    const venue = journal || book || (type ? '' : publisher) || first(snapshot, 'prism.publicationname')
    const date = first(snapshot, 'citation_publication_date', 'citation_date', 'citation_online_date', 'dc.date', 'citation_year')
    const abstract = first(snapshot, 'citation_abstract', 'dc.description', 'og:description', 'description')
    const pdfUrl = webUrl(first(snapshot, 'citation_pdf_url'), url) || (arxiv ? `https://arxiv.org/pdf/${arxiv}`
      : openreview ? `https://openreview.net/pdf?id=${encodeURIComponent(openreview)}` : acl ? `https://aclanthology.org/${site.id}.pdf` : '')
    const ids = { doi: doi ?? undefined, arxiv: arxiv ?? undefined, openreview: openreview ?? undefined,
      pmid: pmid ?? undefined, pmcid: pmcid ?? undefined, isbn: isbn ?? undefined }
    const page = value => /^[A-Za-z]?\d+[A-Za-z]?$/.test(value) ? value : ''
    const firstPage = page(first(snapshot, 'citation_firstpage'))
    const lastPage = page(first(snapshot, 'citation_lastpage'))
    return finish({
      ...base, kind: 'paper', type,
      title: citationTitle || clean(scholarly?.headline || scholarly?.name) || clean(snapshot.title).replace(/\s+-\s+(PubMed|PMC)$/, ''),
      authors: authors.length ? authors : names(scholarly?.author), venue: venue || undefined, date: normalizeDate(date || scholarly?.datePublished),
      volume: first(snapshot, 'citation_volume') || undefined, issue: first(snapshot, 'citation_issue') || undefined,
      pages: firstPage ? (lastPage && lastPage !== firstPage ? `${firstPage}-${lastPage}` : firstPage) : undefined,
      publisher: type ? publisher || undefined : undefined,
      abstract: clip(abstract || scholarly?.abstract || scholarly?.description, MAX_EXCERPT) || undefined, pdfUrl: pdfUrl || undefined, ids,
      url: arxiv && site.site === 'arxiv' ? `https://arxiv.org/abs/${arxiv}` : openreview ? `https://openreview.net/forum?id=${encodeURIComponent(openreview)}`
        : acl ? `https://aclanthology.org/${site.id}` : base.url,
    })
  }

  const article = nodes.find(node => typeOf(node).some(type => /Article|Posting|VideoObject|AudioObject|PodcastEpisode|Question|SoftwareSourceCode/.test(type)))
  const ogType = first(snapshot, 'og:type')
  const kind = webKind(site.site, url)
  const post = typeOf(article ?? {}).some(type => /SocialMediaPosting|DiscussionForumPosting|VideoObject|AudioObject|PodcastEpisode|Question/.test(type)) || /^(video|music)/i.test(ogType)
  const blog = typeOf(article ?? {}).some(type => /Article|BlogPosting/.test(type)) || /article|blog/i.test(ogType) || meta(snapshot, 'article:published_time').length > 0
  const title = clean(snapshot.headline) || first(snapshot, 'og:title', 'twitter:title') || clean(article?.headline || article?.name) || clean(snapshot.title)
  const authors = uniq([snapshot.author, ...names(article?.author ?? article?.creator), ...meta(snapshot, 'article:author', 'author', 'twitter:creator')])
    .filter(name => !/^https?:/.test(name))
  const description = first(snapshot, 'og:description', 'description', 'twitter:description') || clean(article?.description)
  const excerpt = clip(clean(article?.articleBody) || snapshot.text, MAX_EXCERPT)
  return finish({
    ...base, kind: kind !== 'web' ? kind : post ? 'post' : blog ? 'blog' : 'web', title, authors,
    date: normalizeDate(clean(article?.datePublished || article?.uploadDate) || first(snapshot, 'article:published_time', 'datepublished', 'uploaddate', 'date', 'pubdate') || clean(snapshot.date)),
    venue: first(snapshot, 'og:site_name') || SITE_NAMES[site.site] || undefined,
    abstract: clip(description, 1200) || undefined,
    excerpt: excerpt && excerpt !== description ? excerpt : undefined,
    images: links(meta(snapshot, 'og:image', 'twitter:image', 'thumbnailurl')).slice(0, 1),
  })
}

/* ------------------------------ pasted text ------------------------------ */

/**
 * What the "add" box makes of pasted text: a DOI, an arXiv id or URL, a PubMed
 * id or link, an ISBN, any URL, or a share text from an app (小红书: "【标题】…
 * http://xhslink.com/… 复制本条信息…"; X: "… https://x.com/…/status/…").
 * Returns a partial item; `resolve` names the identifier the server can fill
 * the metadata in from (`arxiv`, `doi`, `pmid`, `pmcid`, `isbn`).
 */
export function fromText(input, { literalUrl = false } = {}) {
  const text = String(input ?? '').trim()
  if (!text) return null
  // A browser-provided href can contain punctuation that would terminate a link in prose.
  const urlMatch = literalUrl ? [text] : text.match(/https?:\/\/[^\s<>"'，。！）】]+/i)
  const url = literalUrl ? text : urlMatch && linkPart(urlMatch[0]).replace(/[.,;]+$/, '')
  if (url && !webUrl(url)) return null
  const site = siteOf(url)
  const arxiv = url ? site.site === 'arxiv' && site.id : normalizeArxiv(text)
  if (arxiv) return { kind: 'paper', ids: { arxiv }, url: `https://arxiv.org/abs/${arxiv}`, pdfUrl: `https://arxiv.org/pdf/${arxiv}`, title: '', resolve: 'arxiv' }
  const doi = url ? site.site === 'doi' && site.id : normalizeDoi(text)
  if (doi) return { kind: 'paper', ids: { doi }, url: `https://doi.org/${doi}`, title: '', resolve: 'doi' }
  if (!url) {
    // Nothing but an identifier: "PMID: 33301246" (a bare number of PubMed's length counts too), "PMC7745181", an ISBN that checks out.
    const pmid = /^(?:(?:pmid|pubmed(?:\s*id)?)\s*(?:[:：#]\s*)?\d{1,9}|\d{5,9})$/i.test(text) ? normalizePmid(text) : null
    if (pmid) return { kind: 'paper', ids: { pmid }, url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`, title: '', resolve: 'pmid' }
    const pmcid = /^(?:pmcid\s*(?:[:：]\s*)?)?PMC\d{1,9}$/i.test(text) ? normalizePmcid(text.replace(/^pmcid\s*[:：]?\s*/i, '')) : null
    if (pmcid) return { kind: 'paper', ids: { pmcid }, url: `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`, title: '', resolve: 'pmcid' }
    const isbn = /^(?:isbn(?:-1[03])?\s*(?:[:：]\s*)?)?[\dXx\s\-‐–]{10,20}$/i.test(text) ? normalizeIsbn(text) : null
    if (isbn) return { kind: 'paper', type: 'book', ids: { isbn }, title: '', resolve: 'isbn' }
    return { kind: 'note', title: clip(text.split('\n')[0], 140), excerpt: text.length <= MAX_EXCERPT ? text : clip(text, MAX_EXCERPT) }
  }
  if (site.site === 'pubmed' && site.id) return { kind: 'paper', site: 'pubmed', ids: { pmid: site.id }, url: `https://pubmed.ncbi.nlm.nih.gov/${site.id}/`, title: '', resolve: 'pmid' }
  if (site.site === 'pmc' && site.id) return { kind: 'paper', site: 'pmc', ids: { pmcid: site.id }, url: `https://pmc.ncbi.nlm.nih.gov/articles/${site.id}/`, title: '', resolve: 'pmcid' }
  const rest = clean(text.replace(urlMatch[0], ' '))
  if (site.site === 'openreview' || site.site === 'acl') {
    const paper = fromPage({ url, title: clip(rest, 140) })
    if (paper.kind === 'paper') return paper
  }
  if (/\.pdf(?:[?#]|$)/i.test(url)) return { kind: 'paper', url: normalizeUrl(url), pdfUrl: url, title: clip(rest, 140) }
  if (site.site === 'xiaohongshu') {
    // "【标题】…" when the share names the note; "某人发布了一篇小红书笔记，快来看吧！" when it does not. 【小红书】 is the app's own name.
    const bracketed = [...rest.matchAll(/【([^】]+)】/g)].map(match => match[1]).find(value => value !== '小红书')
    const author = rest.match(/^(?:\d+\s+)?(.+?)发布了一篇小红书笔记/)?.[1]?.trim()
    const title = bracketed ?? (author ? `${author}的小红书笔记` : clean(rest.replace(/[，,]?\s*复制本条信息.*$/, '').replace(/[😆\s]+[\w]{4,12}[😆\s]+/u, ' ')))
    return { kind: 'post', site: 'xiaohongshu', url: normalizeUrl(url) ?? url, title: clip(title, 140), authors: author ? [author] : [] }
  }
  if (site.site === 'x') return { kind: 'post', site: 'x', url: normalizeUrl(url) ?? url, title: clip(rest, 140), handle: site.handle ?? undefined, excerpt: rest ? clip(rest, MAX_EXCERPT) : undefined }
  return { kind: webKind(site.site, url), site: site.site ?? undefined, url: normalizeUrl(url), title: clip(rest, 140) }
}

/** Drop empty fields; give every item an id-able key. */
function finish(item) {
  const out = {}
  for (const [key, value] of Object.entries(item)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && !value.length) continue
    if (key === 'ids') {
      const ids = Object.fromEntries(Object.entries(value).filter(([, id]) => id))
      if (Object.keys(ids).length) out.ids = ids
      continue
    }
    out[key] = value
  }
  out.authors ??= []
  out.title ||= out.url ?? ''
  return out
}

/* ------------------------------ metadata services ------------------------------ */

const xmlText = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))].map(match => clean(match[1].replace(/<[^>]+>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')))

/** An arXiv Atom entry (export.arxiv.org/api/query) as an item. */
export function fromArxivAtom(xml, arxiv) {
  const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1]
  if (!entry || /<title>Error<\/title>/.test(entry)) return null
  const doi = xmlText(entry, 'arxiv:doi')[0]
  const venue = xmlText(entry, 'arxiv:journal_ref')[0]
  return finish({
    kind: 'paper', site: 'arxiv', url: `https://arxiv.org/abs/${arxiv}`, pdfUrl: `https://arxiv.org/pdf/${arxiv}`,
    title: xmlText(entry, 'title')[0], authors: [...entry.matchAll(/<author>\s*<name>([^<]+)<\/name>/g)].map(match => clean(match[1])),
    date: normalizeDate(xmlText(entry, 'published')[0]), abstract: clip(xmlText(entry, 'summary')[0], MAX_EXCERPT),
    venue: venue || undefined, ids: { arxiv, doi: doi ? normalizeDoi(doi) : undefined },
  })
}

const CROSSREF_TYPES = {
  'journal-article': 'article', 'proceedings-article': 'conference', dissertation: 'thesis', report: 'report',
  book: 'book', monograph: 'book', 'edited-book': 'book', 'reference-book': 'book',
  'book-chapter': 'chapter', 'book-section': 'chapter', 'book-part': 'chapter', 'reference-entry': 'chapter',
}

/** A Crossref work (api.crossref.org/works/<doi>) as an item. `isbn`: the one it was looked up by, kept if the work lists it. */
export function fromCrossref(work, doi, { isbn = null } = {}) {
  if (!work) return null
  const parts = work.issued?.['date-parts']?.[0] ?? work.published?.['date-parts']?.[0] ?? []
  const pdf = (work.link ?? []).find(link => /pdf/i.test(link['content-type'] ?? ''))?.URL
  const people = list => (list ?? []).map(person => clean([person.given, person.family].filter(Boolean).join(' ')) || clean(person.name)).filter(Boolean)
  const type = CROSSREF_TYPES[work.type]
  const containers = [].concat(work['container-title'] ?? []).map(clean).filter(Boolean)
  const publisher = clean(work.publisher)
  const authors = people(work.author)
  const editors = people(work.editor)
  const isbns = [].concat(work.ISBN ?? []).map(normalizeIsbn).filter(Boolean)
  // A book's container is its series ("Use R!"), a chapter's last container is its book; everything else: the journal or the proceedings.
  const venue = type === 'book' ? '' : type === 'chapter' ? containers.at(-1) : containers[0]
  const bookish = ['book', 'chapter', 'conference', 'thesis', 'report'].includes(type)
  const subtitle = type === 'book' ? clean([].concat(work.subtitle ?? [])[0]) : ''
  const title = clean([].concat(work.title ?? [])[0])
  return finish({
    kind: 'paper', type, url: `https://doi.org/${doi}`, title: subtitle && !title.includes(subtitle) ? `${title}: ${subtitle}` : title,
    authors, editors, venue: venue || (type ? undefined : publisher) || undefined,
    date: parts.length ? [String(parts[0]), parts[1] && String(parts[1]).padStart(2, '0'), parts[2] && String(parts[2]).padStart(2, '0')].filter(Boolean).join('-') : '',
    volume: clean(work.volume) || undefined, issue: clean(work.issue) || undefined, pages: clean(work.page) || undefined,
    publisher: bookish ? publisher || undefined : undefined, place: bookish ? clean(work['publisher-location']) || undefined : undefined,
    edition: clean(work['edition-number']) || undefined, language: languageCode(work.language) || undefined,
    abstract: work.abstract ? clip(work.abstract.replace(/<[^>]+>/g, ' '), MAX_EXCERPT) : undefined,
    pdfUrl: pdf, ids: { doi, isbn: (isbn && isbns.includes(isbn) ? isbn : isbns[0]) || undefined },
  })
}

const LANGUAGES = { eng: 'en', english: 'en', chi: 'zh', zho: 'zh', chinese: 'zh', 中文: 'zh', 英文: 'en', jpn: 'ja', japanese: 'ja', ger: 'de', deu: 'de', german: 'de', fre: 'fr', fra: 'fr', french: 'fr',
  spa: 'es', spanish: 'es', rus: 'ru', russian: 'ru', kor: 'ko', korean: 'ko', ita: 'it', italian: 'it', por: 'pt', portuguese: 'pt' }
/** A language as a short code (`en`, `zh`): the first one named by "eng", "Chinese", "zh-CN", "/languages/chi". */
export function languageCode(value) {
  const text = clean([].concat(value ?? [])[0]).toLowerCase().replace(/^\/languages\//, '')
  if (!text || text === 'und') return ''
  return LANGUAGES[text] ?? (/^[a-z]{2}(-[a-z0-9]+)*$/.test(text) ? text.slice(0, 2) : text.slice(0, 20))
}

const xmlDecode = text => String(text ?? '').replace(/<[^>]+>/g, '')
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const xmlAll = (xml, tag) => [...String(xml ?? '').matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map(match => match[1])
const xmlOne = (xml, tag) => clean(xmlDecode(xmlAll(xml, tag)[0]))

/**
 * A PubMed record (E-utilities efetch, retmode=xml) as an item: full author
 * names, the journal with volume, issue and pages, the abstract with its
 * section labels, DOI and PMC id. Null when the answer holds no record.
 */
export function fromPubmedXml(xml, pmid) {
  const record = String(xml ?? '').match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>|<PubmedBookArticle>[\s\S]*?<\/PubmedBookArticle>/)?.[0]
  if (!record) return null
  // The record's own ids come before its reference list, which names other papers' DOIs in the same tags.
  const own = record.replace(/<ReferenceList>[\s\S]*<\/ReferenceList>/, '')
  const idOf = type => clean(xmlDecode(own.match(new RegExp(`<ArticleId IdType="${type}"[^>]*>([^<]+)</ArticleId>`))?.[1]))
  const id = normalizePmid(xmlOne(own, 'PMID')) ?? pmid
  const book = record.startsWith('<PubmedBookArticle>')
  const authors = xmlAll(xmlAll(own, 'AuthorList')[0], 'Author').map(author => {
    const collective = xmlOne(author, 'CollectiveName')
    return collective || clean([xmlOne(author, 'ForeName') || xmlOne(author, 'Initials'), xmlOne(author, 'LastName'), xmlOne(author, 'Suffix')].filter(Boolean).join(' '))
  }).filter(Boolean)
  const pub = xmlAll(own, 'PubDate')[0] ?? ''
  const month = xmlOne(pub, 'Month')
  const year = xmlOne(pub, 'Year') || xmlOne(pub, 'MedlineDate').match(/\d{4}/)?.[0] || ''
  const date = year ? normalizeDate([year, month, month && xmlOne(pub, 'Day')].filter(Boolean).join(/^\d+$/.test(month) ? '-' : ' ')) || year : ''
  // A structured abstract keeps its section labels: "BACKGROUND: … METHODS: …".
  const abstract = [...(xmlAll(own, 'Abstract')[0] ?? '').matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g)].map(([, attributes, text]) => {
    const label = attributes.match(/Label="([^"]+)"/)?.[1]
    return `${label && label !== 'UNLABELLED' ? `${xmlDecode(label)}: ` : ''}${clean(xmlDecode(text))}`
  }).filter(Boolean).join(' ')
  // "Title." and, for an article in another language, "[Translated title]."
  const title = (xmlOne(own, 'ArticleTitle') || xmlOne(own, 'BookTitle')).replace(/^\[(.+)\]\.?$/, '$1').replace(/([^.])\.$/, '$1')
  const doi = normalizeDoi(idOf('doi') || clean(xmlDecode(own.match(/<ELocationID EIdType="doi"[^>]*>([^<]+)</)?.[1])) || '')
  const pmcid = normalizePmcid(idOf('pmc'))
  return finish({
    kind: 'paper', type: book ? (xmlOne(own, 'ArticleTitle') ? 'chapter' : 'book') : 'article', site: 'pubmed', url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
    title, authors, date, venue: book ? (xmlOne(own, 'ArticleTitle') ? xmlOne(own, 'BookTitle') : '') : xmlOne(xmlAll(own, 'Journal')[0], 'Title') || xmlOne(own, 'MedlineTA'),
    volume: xmlOne(own, 'Volume') || undefined, issue: xmlOne(own, 'Issue') || undefined,
    pages: xmlOne(own, 'MedlinePgn') || [xmlOne(own, 'StartPage'), xmlOne(own, 'EndPage')].filter(Boolean).join('-') || undefined,
    publisher: book ? xmlOne(own, 'PublisherName') || undefined : undefined, place: book ? xmlOne(own, 'PublisherLocation') || undefined : undefined,
    language: languageCode(xmlOne(own, 'Language')) || undefined, abstract: clip(abstract, MAX_EXCERPT) || undefined,
    ids: { pmid: id, doi: doi ?? undefined, pmcid: pmcid ?? undefined },
  })
}

/**
 * A book from Open Library (api/books?bibkeys=ISBN:…): `data` is the answer
 * with jscmd=data (authors of the work, publishers, places, date), `details`
 * the one with jscmd=details (edition, language), which may be missing.
 */
export function fromOpenLibrary(data, isbn, details = null) {
  const record = data && typeof data === 'object' ? data[`ISBN:${isbn}`] ?? Object.values(data)[0] : null
  if (!record?.title) return null
  const more = details && typeof details === 'object' ? (details[`ISBN:${isbn}`] ?? Object.values(details)[0])?.details ?? {} : {}
  const nameOf = entry => clean(typeof entry === 'string' ? entry : entry?.name)
  // "c2009", "2003?", "1988 printing": the year is what a catalogue's date reliably holds.
  const year = clean(record.publish_date).match(/(?:^|\D)((?:1[5-9]|20)\d\d)(?!\d)/)?.[1] ?? ''
  const title = clean(record.title)
  const people = (record.authors ?? []).map(nameOf).filter(Boolean)
  const edited = /\bedited by\b|\beditors?\b|\(eds?\.?\)/i.test(clean(more.by_statement ?? record.by_statement))
  // Catalogues list one publisher several ways ("CAMBRIDGE UNIV PRESS", "Cambridge University Press"): the first that does not shout.
  const publishers = (record.publishers ?? []).map(nameOf).filter(Boolean)
  // Shouting catalogue titles ("INFORMATION THEORY, INFERENCE, AND LEARNING ALGORITHMS.") are left as they are: only the final period goes.
  return finish({
    kind: 'paper', type: 'book', title: `${title.replace(/([^.])\.$/, '$1')}${record.subtitle ? `: ${clean(record.subtitle)}` : ''}`,
    authors: edited ? [] : people, editors: edited ? people : [], date: normalizeDate(record.publish_date) || year,
    publisher: (publishers.find(name => name !== name.toUpperCase()) ?? publishers[0]) || undefined, place: nameOf((record.publish_places ?? [])[0]).replace(/[\s,;:]+$/, '') || undefined,
    edition: clean(more.edition_name) || undefined, language: languageCode((more.languages ?? []).map(entry => entry?.key).filter(key => key && !/und$/.test(key))) || undefined,
    url: clean(record.url).replace(/^http:/, 'https:') || undefined, ids: { isbn },
  })
}

/** A Google Books volumes answer for an ISBN → a book item, or null when it has no such book. */
export function fromGoogleBooks(data, isbn) {
  const volume = (data?.items ?? []).map(entry => entry?.volumeInfo).find(info => info?.title)
  if (!volume) return null
  const people = (volume.authors ?? []).map(clean).filter(Boolean)
  return finish({
    kind: 'paper', type: 'book', title: `${clean(volume.title)}${volume.subtitle ? `: ${clean(volume.subtitle)}` : ''}`,
    authors: people, date: normalizeDate(volume.publishedDate) || clean(volume.publishedDate).match(/(?:1[5-9]|20)\d\d/)?.[0] || '',
    publisher: clean(volume.publisher) || undefined, language: clean(volume.language).toLowerCase().split('-')[0] || undefined, ids: { isbn },
  })
}

/* ------------------------------ BibTeX ------------------------------ */

const bibEscape = value => String(value).replace(/([&%$#_])/g, '\\$1').replace(/[{}]/g, '')

/** A citation key like `vaswani2017attention`, unique within `taken`. */
export function citeKey(item, taken = new Set()) {
  const first = clean(item.authors?.[0] ?? item.editors?.[0] ?? item.handle ?? '')
  // A name in Chinese characters has no letters: its family name in pinyin (shared/surnames.js).
  const last = chineseFamilyName(first) ?? (first.split(/\s+/).pop()?.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '') || 'anon')
  const year = (item.date ?? '').slice(0, 4) || 'nd'
  const word = clean(item.title).toLowerCase().normalize('NFKD').split(/[^a-z0-9]+/).find(part => part.length > 3 && !/^(with|from|that|this|towards?|using|via|into|over|when)$/.test(part)) ?? ''
  let key = `${last}${year}${word}`
  for (let n = 2; taken.has(key); n++) key = `${last}${year}${word}${String.fromCharCode(96 + n)}`
  taken.add(key)
  return key
}

const BIB_TYPES = { article: 'article', book: 'book', chapter: 'incollection', conference: 'inproceedings', thesis: 'phdthesis', report: 'techreport' }
// Where the entry appeared, by entry type; a book appears nowhere but at its publisher.
const BIB_CONTAINER = { article: 'journal', inproceedings: 'booktitle', incollection: 'booktitle', misc: 'howpublished' }
const BIB_LANGUAGES = { zh: 'chinese', en: 'english', ja: 'japanese', ko: 'korean', ru: 'russian', fr: 'french', de: 'german', es: 'spanish' }
const BIB_PUBLISHER = { phdthesis: 'school', mastersthesis: 'school', techreport: 'institution' }

/**
 * BibTeX for a list of items. A paper's `type` names its entry (@article, @book,
 * @incollection, @inproceedings, @phdthesis / @mastersthesis, @techreport);
 * without one it is guessed from the venue (@article, @inproceedings, @misc).
 * Everything else is @misc with a URL.
 */
export function toBibtex(items) {
  const taken = new Set(items.map(item => item.citeKey).filter(Boolean))
  return items.filter(item => item.kind !== 'concept').map(item => {
    const key = item.citeKey || citeKey(item, taken)
    const fields = []
    const add = (name, value) => { if (value) fields.push(`  ${name} = {${bibEscape(value)}}`) }
    let type = 'misc'
    if (item.kind === 'paper') {
      if (BIB_TYPES[item.type]) type = item.type === 'thesis' && /master|硕士|碩士|\bm\.?\s?(sc?|a|phil|eng)\b/i.test(item.degree ?? '') ? 'mastersthesis' : BIB_TYPES[item.type]
      else if (item.ids?.arxiv && !item.venue) type = 'misc'
      else if (/proc|conference|workshop|symposium|neurips|icml|iclr|cvpr|acl|emnlp|aaai/i.test(item.venue ?? '')) type = 'inproceedings'
      else if (item.venue) type = 'article'
    }
    add('title', item.title)
    add('author', (item.authors?.length ? item.authors : item.handle ? [`@${item.handle}`] : []).join(' and '))
    add('editor', (item.editors ?? []).join(' and '))
    if (BIB_CONTAINER[type]) add(BIB_CONTAINER[type], item.venue ?? (item.site && item.kind !== 'paper' ? SITE_NAMES[item.site] ?? item.site : ''))
    add('year', (item.date ?? '').slice(0, 4))
    add('volume', item.volume)
    add('number', item.issue)
    add('pages', item.pages && !item.pages.includes('--') ? item.pages.replace(/([\w.])\s*[-–—]\s*(\w)/, '$1--$2') : item.pages)
    add(BIB_PUBLISHER[type] ?? 'publisher', item.publisher)
    add('address', item.place)
    add('edition', item.edition)
    if (item.ids?.doi) add('doi', item.ids.doi)
    if (item.ids?.arxiv) { add('eprint', item.ids.arxiv); add('archivePrefix', 'arXiv') }
    if (item.ids?.isbn) add('isbn', item.ids.isbn)
    if (item.ids?.pmid) add('pmid', item.ids.pmid)
    if (item.url) fields.push(`  url = {${item.url}}`)
    // GB/T 7714 wants the day an online source was read, and its styles choose "等" or "et al." by the entry's language.
    if (item.url && item.kind !== 'paper' && item.capturedAt) add('urldate', String(item.capturedAt).slice(0, 10))
    add('langid', BIB_LANGUAGES[String(item.language ?? '').toLowerCase().split(/[-_]/)[0]])
    return `@${type}{${key},\n${fields.join(',\n')}\n}`
  }).join('\n\n') + (items.length ? '\n' : '')
}
