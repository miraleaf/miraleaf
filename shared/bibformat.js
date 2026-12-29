/**
 * A library item as a BibTeX entry written the way the paper's submission
 * target expects its reference list: which fields the entry carries, how the
 * venue is named, how a paper that is only on arXiv is written, and what the
 * target's .bst does to titles and names (so that the entry survives it).
 *
 * The target is read from the project's own source — its class, its style
 * package, its \bibliographystyle — and can be chosen by hand. Each target's
 * rules are what its author kit ships (the .bst, the sample .bib, the written
 * instructions): see `source` and docs/LIBRARY.md.
 *
 * Pure functions, used by the server (import into a project's .bib, the
 * `cite` tool) and by the browser (the entry shown before it is
 * imported).
 */
import { citeKey as makeKey, normalizeDoi } from './capture.js'
import { isPreprintVenue, venueName, venueOf } from './venues.js'

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim()
const yearOf = item => (String(item?.date ?? '').match(/\d{4}/) ?? [''])[0]

// 书目匹配需要保留中文等非拉丁字符，不能使用生成拉丁引用键的 titleKey。
export const bibTitleKey = title => String(title ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export function paperIdentity(item) {
  return { doi: item.ids?.doi && normalizeDoi(item.ids.doi), title: bibTitleKey(item.title) }
}

export function samePaper(entry, item, identity = paperIdentity(item)) {
  const { doi } = identity
  if (doi && entry.doi === doi) return true
  if (item.ids?.arxiv && entry.arxiv === item.ids.arxiv) return true
  if ((doi && entry.doi) || (entry.arxiv && item.ids?.arxiv)) return false
  const title = entry.titleKey ?? entry.title
  if (!title || title !== identity.title) return false
  if (title.length >= 12) return true
  // 短标题还需核对引用键，包含导入时为避免键冲突追加的数字后缀。
  const base = item.citeKey || makeKey(item)
  return entry.key === base || (entry.key.startsWith(base + '_') && /^\d+$/.test(entry.key.slice(base.length + 1)))
}

/* ------------------------------- targets ------------------------------- */

/**
 * What each target does with an entry.
 * - `venue`: how venues are named — `official` (the title of the venue's own proceedings), `abbr` (IEEE's abbreviations), `short` (the acronym).
 * - `preprint`: how a paper that exists only on arXiv is written — `journal` (@article, journal = "arXiv preprint arXiv:…": prints in
 *   every .bst), `eprint` (@misc with eprint / archivePrefix: arXiv's own form, for styles that print it), `corr` (the ACL sample .bib's
 *   form: journal = "Computing Research Repository", volume = "arXiv:…"), `note` (@misc with note = "arXiv:…": IEEE's printed form),
 *   `online` (biblatex @online with eprinttype), `at` (Nature's "Preprint at URL").
 * - `edition`: how a book's edition is written — `word` ("Second": plainnat prints "second edition", IEEEtran "2nd ed.") or `number`
 *   ("2": gbt7714 and biblatex make "2nd ed." and "第 2 版" of it themselves).
 * - `doi` / `url`: `always`, `never`, or for url `locator` — only when the entry has neither pages nor a DOI, so that it can still be found.
 * - `place`: whether a conference paper carries publisher and address.
 * - `month`: whether the month is written.
 * - `editors`: whether a conference paper names its proceedings' editors (no target does: the styles that print them make a
 *   reference a line longer for nothing a reader looks up, and acl_natbib does not print them at all).
 * - `locator`: how a page is given in a citation — `p` ("p.~42", for natbib and plain BibTeX) or `bare` ("42": biblatex and gbt7714 add their own prefix).
 * - `unicode`: the reference list is sorted and abbreviated by a Unicode-aware program (biber) — accents stay as they are.
 */
const TARGET_DEFAULTS = { venue: 'official', preprint: 'journal', doi: 'never', url: 'locator', place: false, month: false, editors: false, locator: 'p', edition: 'word', unicode: false, langid: false }

// `source`: the author kit or guide each row was read from (2026-11-23); `lowercases`: whether its .bst re-cases titles, as measured by
// running BibTeX with it — capitals are protected for every target all the same, since braces cost nothing where the case is kept.
export const BIB_TARGETS = [
  { id: 'plain', name: { zh: '通用 BibTeX', en: 'Plain BibTeX' }, bst: 'plainnat', doi: 'always', lowercases: true },
  // NeurIPS ships no .bst and asks only for a consistent style; plainnat is what its papers use.
  { id: 'neurips', name: 'NeurIPS', bst: 'plainnat', kit: /^(neurips|nips)(_?\d|$)/i, lowercases: true, source: 'https://neurips.cc/Conferences/2026/CallForPapers' },
  { id: 'iclr', name: 'ICLR', bst: 'iclr_conference', kit: /^iclr\d*(_conference)?$/i, lowercases: true, source: 'https://github.com/ICLR/Master-Template' },
  // The kit's instructions ask for page numbers and for braces around capitals; its sample entry carries publisher and address.
  { id: 'icml', name: 'ICML', bst: 'icml', kit: /^icml\d*$/i, place: true, lowercases: true, source: 'https://icml.cc/Conferences/2026/AuthorInstructions' },
  // aaai.bst keeps titles as typed and prints "Address: Publisher"; the kit writes arXiv papers as @misc with eprint and archivePrefix.
  { id: 'aaai', name: 'AAAI', bst: 'aaai', kit: /^aaai\d*$/i, preprint: 'eprint', place: true, lowercases: false, source: 'https://aaai.org/authorkit27' },
  { id: 'ijcai', name: 'IJCAI', bst: 'named', kit: /^ijcai\d*$/i, lowercases: true, source: 'https://www.ijcai.org/authors_kit' },
  // ACL asks for the refereed version rather than the preprint, and for DOIs (else the Anthology link); its sample .bib writes arXiv as CoRR.
  { id: 'acl', name: 'ACL / EMNLP / NAACL', bst: 'acl_natbib', kit: /^(acl|emnlp|naacl|eacl|aacl|coling)(\d|_|$)|^acl_natbib$/i, preprint: 'corr', doi: 'always', url: 'always', place: true, month: true, lowercases: true, source: 'https://acl-org.github.io/ACLPUB/formatting.html' },
  // The kit's main.bib names venues by acronym (CVPR, NeurIPS, IJCV); ieeenat_fullname drops volume, DOI and URL of a conference paper.
  { id: 'cvpr', name: 'CVPR / ICCV / ECCV', bst: 'ieeenat_fullname', kit: /^(cvpr|iccv|eccv|wacv)(\d|_|$)|^ieee(nat)?_fullname$/i, venue: 'short', lowercases: true, source: 'https://github.com/cvpr-org/author-kit' },
  // The IEEE Reference Guide abbreviates journal and conference names (IEEEtran.bst does not do it), and cites the published paper once it exists.
  { id: 'ieee', name: 'IEEE', bst: 'IEEEtran', kit: /^ieeetran/i, venue: 'abbr', preprint: 'note', doi: 'always', month: true, lowercases: true, source: 'https://journals.ieeeauthorcenter.ieee.org/your-role-in-article-production/ieee-editorial-style-manual/' },
  // ACM-Reference-Format keeps titles as typed, prints the DOI in preference to a URL, and knows eprint.
  { id: 'acm', name: 'ACM', bst: 'ACM-Reference-Format', kit: /^acmart$|^acm-reference-format$/i, preprint: 'eprint', doi: 'always', place: true, month: true, lowercases: false, source: 'https://www.acm.org/publications/proceedings-template' },
  // Springer strongly encourages DOIs; splncs04 shortens more than six authors itself.
  { id: 'lncs', name: 'Springer LNCS', bst: 'splncs04', kit: /^llncs$|^splncs\d*$/i, doi: 'always', place: true, lowercases: true, source: 'https://www.springer.com/gp/computer-science/lncs/conference-proceedings-guidelines' },
  // Nature abbreviates journal titles and cites a preprint as "Preprint at URL (year)".
  { id: 'nature', name: 'Nature', bst: 'naturemag', kit: /^naturemag$|^nature$|^sn-nature$/i, venue: 'abbr', preprint: 'at', place: true, lowercases: true, source: 'https://www.nature.com/nature/for-authors/formatting-guide' },
  { id: 'elsevier', name: 'Elsevier', bst: 'elsarticle-num', kit: /^elsarticle/i, doi: 'always', lowercases: true, source: 'https://ctan.org/pkg/elsarticle' },
  { id: 'springer', name: 'Springer Nature', bst: 'sn-basic', kit: /^sn-(jnl|article|basic|mathphys|vancouver|apa|chicago|aps)/i, doi: 'always', lowercases: true },
  { id: 'apa', name: 'APA', bst: 'apalike', kit: /^(apalike2?|apacite|apa\d*)$/i, doi: 'always', lowercases: true },
  // GB/T 7714-2015: place and publisher of a book, [EB/OL] with the day of access for what is online; the styles count pages themselves.
  { id: 'gbt7714', name: { zh: 'GB/T 7714', en: 'GB/T 7714 (Chinese standard)' }, bst: 'gbt7714-numerical', kit: /^gbt7714|^gb7714|^(thuthesis|ustcthesis|njuthesis|fduthesis|sjtuthesis|zjuthesis|whuthesis|hithesis|buaathesis|bithesis|nudtpaper|xdupgthesis|ucasthesis|pkuthss|seuthesis|scutthesis)$/i,
    preprint: 'eprint', doi: 'always', url: 'locator', place: true, locator: 'bare', edition: 'number', langid: true, lowercases: true, source: 'https://ctan.org/pkg/gbt7714' },
  { id: 'biblatex', name: 'biblatex', bst: '', preprint: 'online', doi: 'always', url: 'locator', place: true, month: false, locator: 'bare', edition: 'number', unicode: true, langid: true, lowercases: false },
].map(target => ({ ...TARGET_DEFAULTS, ...target }))

export const bibTarget = id => BIB_TARGETS.find(target => target.id === id) ?? BIB_TARGETS[0]
export const targetName = (target, lang = 'en') => typeof target.name === 'string' ? target.name : target.name[lang] ?? target.name.en

/**
 * The target a project's source names. `preamble` is shared/texdoc.js's
 * parsePreamble of the main file: its class, its packages, its
 * \bibliographystyle. A style package of a venue (neurips_2026, iclr2026_conference,
 * icml2026, aaai26, acl, cvpr) decides before the .bst does, since several
 * kits use natbib's own styles. Null when nothing says.
 */
export function detectBibTarget(preamble) {
  if (!preamble) return null
  const names = [preamble.cls, ...(preamble.packages ?? []).map(pkg => pkg.name), preamble.bibstyle].filter(Boolean).map(name => String(name).split('/').pop())
  const biblatex = (preamble.packages ?? []).find(pkg => pkg.name === 'biblatex' || pkg.name === 'biblatex-chicago')
  if (biblatex) {
    const style = (biblatex.options ?? []).map(option => option.split('=').map(part => part.trim())).find(([key]) => key === 'style' || key === 'bibstyle')?.[1] ?? ''
    // biblatex's gb7714-2015 and biblatex-apa take what the BibTeX styles of the same standards take, read by biber.
    return /^gb7714/i.test(style) ? 'gbt7714' : 'biblatex'
  }
  for (const target of BIB_TARGETS) if (target.kit && names.some(name => target.kit.test(name))) return target.id
  if (/^(plain|unsrt|abbrv|alpha)(nat|url)?$|^(ieeetr|siam|acm|amsplain|amsalpha|chicago|named|natbib)$/i.test(preamble.bibstyle ?? '')) return 'plain'
  return null
}

/* ------------------------------ LaTeX text ------------------------------ */

const ACCENTS = { '\u0300': '`', '\u0301': "'", '\u0302': '^', '\u0303': '~', '\u0304': '=', '\u0306': 'u', '\u0307': '.', '\u0308': '"', '\u030a': 'r', '\u030b': 'H', '\u030c': 'v', '\u0323': 'd', '\u0327': 'c', '\u0328': 'k' }
const LETTERS = { 'ø': '\\o', 'Ø': '\\O', 'æ': '\\ae', 'Æ': '\\AE', 'œ': '\\oe', 'Œ': '\\OE', 'ß': '\\ss', 'ł': '\\l', 'Ł': '\\L', 'đ': '\\dj', 'Đ': '\\DJ', 'ð': '\\dh', 'Ð': '\\DH', 'þ': '\\th', 'Þ': '\\TH', 'ı': '\\i', 'å': '\\aa', 'Å': '\\AA' }
const PUNCTUATION = { '\u2013': '--', '\u2014': '---', '\u2018': '`', '\u2019': "'", '\u201c': '``', '\u201d': "''", '\u2026': '\\ldots{}', '\u00a0': '~', '\u2212': '-', '\u2010': '-', '\u2011': '-' }

/**
 * Accented Latin letters as LaTeX commands in braces ({\'e}, {\L}): BibTeX
 * reads bytes, so a style that abbreviates a first name or builds a label
 * from "Łukasz" or "Élodie" otherwise cuts the letter in half and the
 * document stops compiling. Other scripts (Chinese, Greek, Cyrillic) are left alone.
 */
export function texAccents(text) {
  let out = ''
  for (const char of String(text ?? '')) {
    if (char.charCodeAt(0) < 128) { out += char; continue }
    if (LETTERS[char]) { out += `{${LETTERS[char]}}`; continue }
    if (PUNCTUATION[char]) { out += PUNCTUATION[char]; continue }
    const parts = char.normalize('NFD')
    const base = parts[0]
    const marks = [...parts.slice(1)]
    if (parts.length > 1 && /[A-Za-z]/.test(base) && marks.every(mark => ACCENTS[mark])) {
      // One accent on a letter: {\'e}, {\v{c}}; a letter with two is rare enough to stay as it is.
      if (marks.length === 1) { const accent = ACCENTS[marks[0]]; out += /[a-zA-Z]/.test(accent) ? `{\\${accent}{${base}}}` : `{\\${accent}${base === 'i' ? '\\i' : base}}`; continue }
    }
    out += char
  }
  return out
}

const escapeText = text => String(text).replace(/\\/g, '\\textbackslash{}').replace(/([&%#_])/g, '\\$1').replace(/[{}]/g, '').replace(/\$/g, '\\$').replace(/\^/g, '\\^{}').replace(/~/g, '\\~{}')
/** Text for a BibTeX field: LaTeX's special characters escaped, inline math ($…$) kept as math. */
export function texEscape(text, { unicode = false } = {}) {
  const value = clean(text)
  // A title's math is balanced dollar signs around something that looks like math; a lone "$" is a currency sign.
  const parts = value.split(/(\$[^$\s][^$]*\$)/g)
  return parts.map((part, index) => index % 2 ? part : (unicode ? escapeText(part) : texAccents(escapeText(part)))).join('')
}

// Names and adjectives made from names that sentence-casing styles would otherwise lowercase. Lower case here; compared without accents.
const PROPER = new Set(`bayes bayesian markov markovian gauss gaussian gibbs monte carlo newton lipschitz hilbert banach fourier laplace laplacian kalman turing nash pareto wasserstein
lagrange lagrangian hamilton hamiltonian boltzmann hopfield kolmogorov riemann riemannian euclid euclidean hessian jacobian bellman dirichlet poisson bernoulli langevin stein shapley nesterov krylov cauchy
chebyshev fisher schmidt hebbian shannon kullback leibler jensen renyi frechet kronecker lyapunov poincare schrodinger dirac fermi einstein maxwell navier stokes godel zipf hawkes wiener volterra
mahalanobis minkowski voronoi delaunay pearson spearman wilcoxon kruskal thompson metropolis hastings viterbi huffman hamming levenshtein jaccard bregman sinkhorn kantorovich polyak hebb bregman
nystrom cholesky householder lanczos arnoldi galerkin runge kutta taylor weierstrass borel lebesgue sobolev besov holder cantor erdos renyi ramsey steiner tikhonov wishart weibull gumbel pitman yor
adam atari twitter wikipedia reddit google facebook amazon microsoft youtube internet english chinese german french spanish japanese korean arabic hindi russian italian portuguese dutch turkish persian
vietnamese european american african asian indian british africa america europe asia china india japan germany france earth mars turing`.split(/\s+/))

const fold = word => word.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/**
 * A title with the capitals that must survive a sentence-casing .bst put in
 * braces: acronyms and mixed-case names (BERT, ImageNet, GPT-4, 3D), single
 * letters that are names (U-Net, Q-learning), and names of people, places and
 * languages (Bayesian, Lipschitz, English). The first word and the word after
 * a colon keep their capital in BibTeX anyway. Math and what is already braced
 * are left alone.
 */
export function protectTitle(title) {
  const segments = String(title ?? '').split(/(\$[^$\s][^$]*\$|\{[^{}]*\})/g)
  // What a part of a word is: a `name` written with capitals of its own (BERT, ImageNet, 3D, the U of U-Net), a `proper` noun, or neither.
  const kind = part => {
    const core = part.replace(/['’]s$/, '')
    if (!/\p{Lu}/u.test(core) || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(core)) return ''
    // A capital standing alone is a name (U-Net, vitamin D, type I) unless it is the article.
    if (/\p{Lu}/u.test(core.slice(1)) || (core.length === 1 && core !== 'A')) return 'name'
    return PROPER.has(fold(core)) ? 'proper' : ''
  }
  return segments.map((segment, index) => {
    if (index % 2) return segment
    // A word with the hyphens and slashes that hold it together: "U-Net", "GPT-4", "Non-Gaussian", "Image-to-Image".
    return segment.replace(/[\p{L}\p{N}][\p{L}\p{N}'’.]*(?:[-‐‑/][\p{L}\p{N}][\p{L}\p{N}'’.]*)*/gu, word => {
      const core = word.replace(/[.'’]+$/, '')
      const rest = word.slice(core.length)
      const parts = core.split(/([-‐‑/])/)
      const kinds = parts.map((part, at) => at % 2 ? '' : kind(part))
      // A name holds its whole compound together (U-Net, GPT-4, ResNet-50); a proper noun only itself (non-Gaussian).
      if (kinds.includes('name')) return `{${core}}${rest}`
      return `${parts.map((part, at) => kinds[at] === 'proper' ? `{${part}}` : part).join('')}${rest}`
    })
  }).join('')
}

/** A title as a BibTeX field: escaped, its capitals protected (unless `protect` is false), accents as commands, math untouched. */
export function texTitle(title, { unicode = false, protect = true } = {}) {
  const parts = clean(title).split(/(\$[^$\s][^$]*\$)/g)
  return parts.map((part, index) => {
    if (index % 2) return part
    const escaped = escapeText(part)
    const cased = protect ? protectTitle(escaped) : escaped
    return unicode ? cased : texAccents(cased)
  }).join('')
}

/* ------------------------------- entries ------------------------------- */

const SITE_NAMES = { x: 'X', xiaohongshu: 'Xiaohongshu', zhihu: 'Zhihu', wechat: 'WeChat', medium: 'Medium', substack: 'Substack', github: 'GitHub' }
const BIB_LANGUAGES = { zh: 'chinese', en: 'english', ja: 'japanese', ko: 'korean', ru: 'russian', fr: 'french', de: 'german', es: 'spanish' }
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/

/** Whether an item is, as far as its own fields say, a paper that has only appeared as a preprint. */
export function isPreprint(item) {
  if (item?.kind !== 'paper') return false
  if (['book', 'chapter', 'thesis', 'report'].includes(item.type)) return false
  const venue = clean(item.venue)
  if (venue && !isPreprintVenue(venue)) return false
  return Boolean(item.ids?.arxiv || isPreprintVenue(venue) || /^10\.(48550|1101|2139|21203|20944|31219|31234|26434|36227)\//.test(item.ids?.doi ?? ''))
}

/** The entry type of an item: @inproceedings, @article, @book, @incollection, @phdthesis, @mastersthesis, @techreport, @misc. */
function entryType(item) {
  if (item.kind !== 'paper') return 'misc'
  if (item.type === 'thesis') return /master|硕士|碩士|\bm\.?\s?(sc?|a|phil|eng)\b/i.test(item.degree ?? '') ? 'mastersthesis' : 'phdthesis'
  const byType = { article: 'article', book: 'book', chapter: 'incollection', conference: 'inproceedings', report: 'techreport' }[item.type]
  if (byType) return byType
  const venue = clean(item.venue)
  if (!venue || isPreprintVenue(venue)) return 'misc'
  const known = venueOf(venue)
  if (known) return known.kind === 'journal' ? 'article' : 'inproceedings'
  return /proc|conference|workshop|symposium|meeting|congress/i.test(venue) ? 'inproceedings' : 'article'
}

const EDITION_WORDS = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth', 'Eleventh', 'Twelfth', 'Thirteenth', 'Fourteenth', 'Fifteenth']
const CHINESE_DIGITS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
/**
 * A book's edition as a target's styles want it: "2nd ed.", "second", "第2版" and "2" are one edition, written "Second" for the
 * classic styles (which add "edition" or make "2nd ed." themselves) and "2" for gbt7714 and biblatex. What is not a plain
 * ordinal ("Revised", "修订版") stays as it is.
 */
export function editionFor(edition, target = TARGET_DEFAULTS) {
  const text = clean(edition)
  if (!text) return ''
  const bare = text.replace(/\b(edition|edn|ed)\b\.?/gi, '').replace(/[第版\s.]/g, '')
  const word = EDITION_WORDS.findIndex(name => name && name.toLowerCase() === bare.toLowerCase())
  const number = /^\d{1,2}(st|nd|rd|th)?$/i.test(bare) ? parseInt(bare, 10) : word > 0 ? word : CHINESE_DIGITS[bare] ?? 0
  if (!number) return text
  return target.edition === 'number' ? String(number) : EDITION_WORDS[number] ?? String(number)
}

/** "583-589" → "583--589"; a single page or an article number as it is. */
const pageRange = pages => clean(pages).replace(/\s*[-–—]+\s*/g, '--')

/** Authors as BibTeX wants them: joined by " and ", a name with a comma kept, "et al." as "others". */
function people(names, target) {
  return (names ?? []).map(name => clean(name)).filter(Boolean).map(name => /^(et al\.?|others|等)$/i.test(name) ? 'others' : texEscape(name, target)).join(' and ')
}

/**
 * One item as an entry for a target. Returns the entry type, the key, the
 * fields in the order they are written (`[name, value]`, a value already
 * LaTeX) and the text. `key` overrides the item's citation key.
 */
export function bibEntry(item, { target: targetId = 'plain', key = null, venue: venueForm = null } = {}) {
  const target = typeof targetId === 'string' ? bibTarget(targetId) : targetId
  const form = venueForm ?? target.venue
  const year = yearOf(item)
  const fields = []
  // A value in braces; `raw` values (a month macro) go in bare.
  const add = (name, value, { raw = false, verbatim = false } = {}) => {
    const text = verbatim ? clean(value) : raw ? value : texEscape(value, target)
    if (text) fields.push([name, text, raw])
  }
  const preprint = isPreprint(item)
  let type = preprint ? 'misc' : entryType(item)
  const title = clean(item.title)
  // The .bst lower-cases a title; a book's title is printed as it is written, and Chinese has no case.
  const titled = texTitle(title, { unicode: target.unicode, protect: type !== 'book' && !CJK.test(title) })
  const authors = item.authors?.length ? item.authors : item.handle ? [`@${item.handle}`] : []
  const doi = clean(item.ids?.doi)
  const hasPages = Boolean(clean(item.pages))

  add('title', titled, { raw: false, verbatim: true })
  add('author', people(authors, target), { verbatim: true })
  if (type === 'book' || type === 'incollection' || !authors.length || target.editors) add('editor', people(item.editors, target), { verbatim: true })

  if (preprint) {
    const arxiv = clean(item.ids?.arxiv)
    const mode = arxiv ? target.preprint : 'plain'
    if (mode === 'journal') { type = 'article'; add('journal', `arXiv preprint arXiv:${arxiv}`); add('year', year) }
    else if (mode === 'corr') { type = 'misc'; add('journal', 'Computing Research Repository'); add('volume', `arXiv:${arxiv}`); add('year', year); add('url', `https://arxiv.org/abs/${arxiv}`, { verbatim: true }) }
    else if (mode === 'note') { type = 'misc'; add('year', year); add('note', `arXiv:${arxiv}`) }
    else if (mode === 'online') { type = 'online'; add('year', year); add('eprint', arxiv, { verbatim: true }); add('eprinttype', 'arxiv') }
    else if (mode === 'at') { type = 'misc'; add('howpublished', `Preprint at \\url{https://arxiv.org/abs/${arxiv}}`, { verbatim: true }); add('year', year) }
    else if (mode === 'eprint') { type = 'misc'; add('year', year); add('eprint', arxiv, { verbatim: true }); add('archivePrefix', 'arXiv'); add('url', `https://arxiv.org/abs/${arxiv}`, { verbatim: true }) }
    else {
      // A preprint that is not on arXiv (bioRxiv, SSRN): where it is posted, and the DOI that finds it.
      type = 'misc'
      add('howpublished', clean(item.venue) || 'Preprint')
      add('year', year)
      add('doi', doi, { verbatim: true })
      if (!doi && item.url) add('url', item.url, { verbatim: true })
    }
  } else if (type === 'misc') {
    // A page, a post, a blog: who published it, the address, the day it was read.
    const site = item.kind !== 'paper' && item.site ? SITE_NAMES[item.site] ?? item.site : ''
    const online = target.unicode || target.id === 'gbt7714'
    if (target.unicode && item.url) type = 'online'
    if (online || !item.url) { add('howpublished', clean(item.venue) || site); add('year', year); if (item.url) add('url', item.url, { verbatim: true }) }
    else { add('howpublished', `\\url{${item.url}}`, { verbatim: true }); add('year', year); add('note', [clean(item.venue) || site, item.capturedAt ? `Accessed: ${String(item.capturedAt).slice(0, 10)}` : ''].filter(Boolean).join('. ')) }
    if (online && item.url && item.capturedAt) add('urldate', String(item.capturedAt).slice(0, 10))
  } else {
    const container = { article: 'journal', inproceedings: 'booktitle', incollection: 'booktitle' }[type]
    if (container) add(container, type === 'incollection' ? clean(item.venue) : venueName(item.venue, { form, year }))
    const known = type === 'inproceedings' ? venueOf(item.venue) : null
    add('year', year)
    const month = Number(String(item.date ?? '').match(/^\d{4}-(\d{2})/)?.[1])
    if (target.month && month >= 1 && month <= 12) add('month', MONTHS[month - 1], { raw: true })
    // A proceedings volume and its series (NeurIPS 30; PMLR 139) are part of the venue's own record; in the short forms they would be noise.
    // (ICLR's own file gives the year as the volume: that is not one.)
    const volume = clean(item.volume) === year && type === 'inproceedings' ? '' : item.volume
    if (type !== 'inproceedings' || form === 'official') add('volume', volume || (known?.volume?.(Number(year)) ?? ''))
    if (type === 'inproceedings' && form === 'official') add('series', item.series || (volume && known?.series) || '')
    add('number', item.issue)
    add('pages', pageRange(item.pages))
    const publisher = clean(item.publisher) || (type === 'inproceedings' && form === 'official' ? known?.publisher ?? '' : '')
    if (type === 'phdthesis' || type === 'mastersthesis') add('school', publisher)
    else if (type === 'techreport') add('institution', publisher)
    else if (type !== 'article' && (type !== 'inproceedings' || target.place || (form === 'official' && known?.publisher))) add('publisher', publisher)
    if (type !== 'article' && (type !== 'inproceedings' || target.place)) add('address', item.place)
    add('edition', editionFor(item.edition, target))
    if (type === 'book' || type === 'incollection') add('isbn', item.ids?.isbn, { verbatim: true })
    if (target.doi === 'always') add('doi', doi, { verbatim: true })
    const locatable = hasPages || (doi && target.doi === 'always')
    if (item.url && !/arxiv\.org/i.test(item.url) && (target.url === 'always' || (target.url === 'locator' && !locatable)) && !(doi && /doi\.org/i.test(item.url) && target.doi === 'always')) add('url', item.url, { verbatim: true })
  }
  if (target.langid) add('langid', BIB_LANGUAGES[String(item.language ?? (CJK.test(title) ? 'zh' : '')).toLowerCase().split(/[-_]/)[0]])
  const citeKey = key || item.citeKey || makeKey(item, new Set())
  const width = Math.max(...fields.map(([name]) => name.length))
  const text = `@${type}{${citeKey},\n${fields.map(([name, value, raw]) => `  ${name.padEnd(width)} = ${raw ? value : `{${value}}`}`).join(',\n')}\n}`
  return { type, key: citeKey, fields: fields.map(([name, value]) => [name, value]), text, preprint }
}

/** Several items as the text of a .bib file, in a target's conventions. `keys` maps an item id to the key to use. */
export function formatBib(items, { target = 'plain', venue = null, keys = null } = {}) {
  const entries = items.filter(item => item.kind !== 'concept').map(item => bibEntry(item, { target, venue, key: keys?.get?.(item.id) ?? keys?.[item.id] ?? null }).text)
  return entries.length ? `${entries.join('\n\n')}\n` : ''
}

/* ------------------------------- checks ------------------------------- */

/**
 * What an item still lacks to be cited properly, for a target: `missing`
 * (fields a reference of its type cannot do without), `weak` (fields the
 * target's reference lists normally show) and `preprint` (it is cited as a
 * preprint; a published version may exist).
 */
export function entryIssues(item, { target: targetId = 'plain' } = {}) {
  const target = typeof targetId === 'string' ? bibTarget(targetId) : targetId
  if (item.kind === 'concept') return { missing: [], weak: [], preprint: false }
  const missing = []
  const weak = []
  const has = name => Boolean(clean(item[name]))
  if (!clean(item.title)) missing.push('title')
  if (!(item.authors?.length || item.editors?.length || item.handle)) missing.push('authors')
  if (!yearOf(item)) missing.push('year')
  const preprint = isPreprint(item)
  if (item.kind === 'paper' && !preprint) {
    const type = entryType(item)
    if (type === 'misc') missing.push('venue')
    if (type === 'inproceedings') {
      const known = venueOf(item.venue)
      if (!has('venue')) missing.push('venue')
      // Venues that publish on OpenReview without page numbers (ICLR before its proceedings site, TMLR) cannot have them.
      if (!has('pages') && known?.id !== 'iclr') (['acm', 'ieee', 'lncs', 'acl'].includes(target.id) ? missing : weak).push('pages')
      if (target.place && !has('publisher') && !known?.publisher) weak.push('publisher')
    }
    if (type === 'article') {
      if (!has('venue')) missing.push('venue')
      if (!has('volume') && venueOf(item.venue)?.id !== 'tmlr') weak.push('volume')
      if (!has('pages') && !item.ids?.doi) weak.push('pages')
    }
    if (type === 'book') { if (!has('publisher')) missing.push('publisher'); if (target.place && !has('place')) weak.push('place') }
    if (type === 'incollection') { if (!has('venue')) missing.push('booktitle'); if (!has('publisher')) weak.push('publisher'); if (!has('pages')) weak.push('pages') }
    if (type === 'phdthesis' || type === 'mastersthesis') { if (!has('publisher')) missing.push('school') }
    if (type === 'techreport' && !has('publisher')) missing.push('institution')
  }
  if (item.kind !== 'paper' && !item.url) missing.push('url')
  return { missing, weak, preprint }
}

/* ------------------------------ citations ------------------------------ */

/**
 * The page part of a citation, as its optional argument: "42" → "p.~42",
 * "42-45" → "pp.~42--45", "ch. 3" as written. Styles that add the prefix
 * themselves (biblatex, gbt7714) get the bare number or range.
 */
export function pageLocator(pages, { target: targetId = 'plain' } = {}) {
  const target = typeof targetId === 'string' ? bibTarget(targetId) : targetId
  const text = clean(pages).replace(/^(pp?\.?|pages?|第)\s*~?\s*/i, '').replace(/\s*页$/, '')
  if (!text) return ''
  if (!/^[\divxlcIVXLC]+(\s*[-–—]+\s*[\divxlcIVXLC]+)?(\s*,\s*[\divxlcIVXLC]+(\s*[-–—]+\s*[\divxlcIVXLC]+)?)*$/.test(text)) return clean(pages)
  const range = text.replace(/\s*[-–—]+\s*/g, '--').replace(/\s*,\s*/g, ', ')
  if (target.locator === 'bare') return range
  return `${/--|,/.test(range) ? 'pp.' : 'p.'}~${range}`
}

/** `\cite[p.~42]{key}` — the command a citation of these keys is written with. */
export function citeCommand(keys, { command = 'cite', pages = '', target = 'plain' } = {}) {
  const locator = pageLocator(pages, { target })
  return `\\${command}${locator ? `[${locator}]` : ''}{${[].concat(keys).join(',')}}`
}
