import { CJK, bibText } from './texdoc.js'

/**
 * Reference lists and citation labels as the common styles print them:
 * biblatex's standard styles (numeric, alphabetic, authoryear, authortitle,
 * verbose) and GB/T 7714—2015 in its two implementations (the `gbt7714`
 * BibTeX styles and biblatex's `gb7714-2015`). Works on the entries of
 * `parseBib`; a formatted reference is a list of `{ v, i }` runs (`i` = italic).
 * Pure functions, shared by the Visual view and the tests.
 */

const isCjk = person => Boolean(person?.cjk) || CJK.test(person?.family ?? '')
const initialsOf = given => String(given ?? '').split(/[\s.\-]+/).filter(Boolean).map(part => part[0].toUpperCase())
const others = people => people.some(person => person.others)
const real = people => people.filter(person => !person.others)
const text = v => ({ v })
const italic = v => ({ v, i: true })
const join = parts => parts.map(part => part.v).join('')
const hyphenPages = pages => String(pages ?? '').replace(/\s*[–—]+\s*|\s*-{1,3}\s*/g, '-')
const dashPages = pages => String(pages ?? '').replace(/\s*-{1,3}\s*|\s*—\s*/g, '–')
const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`

/** "23" → "p. 23", "30--32" → "pp. 30–32"; anything else as written (biblatex's \mkpageprefix). */
export function pagePrefix(note) {
  const value = String(note ?? '').trim()
  if (/^\d+$/.test(value)) return `p. ${value}`
  if (/^\d+\s*(-{1,3}|–|,)\s*\d+(\s*,\s*\d+)*$/.test(value)) return `pp. ${dashPages(value)}`
  return value.replace(/~/g, ' ').replace(/--/g, '–')
}

/** BibTeX's title case "t": lower case but for the first letter, what follows ": ", and what braces protect. */
export function sentenceCase(raw) {
  let out = ''
  let depth = 0
  let keep = true
  const source = String(raw ?? '')
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i]
    if (c === '\\') { out += c + (source[i + 1] ?? ''); i += 1; continue }
    if (c === '{') { depth += 1; out += c; continue }
    if (c === '}') { depth -= 1; out += c; continue }
    if (depth > 0) { out += c; if (/[A-Za-z]/.test(c)) keep = false; continue }
    if (/[A-Za-z]/.test(c)) { out += keep ? c : c.toLowerCase(); keep = false; continue }
    if (c === ':' && /\s/.test(source[i + 1] ?? '')) keep = true
    out += c
  }
  return bibText(out)
}

/* ------------------------------- names -------------------------------- */

/** Family names for a label: "Sherman", "Jardine and Grafton", "He et al." — `max` names before "et al.", `two` joins a pair. */
export function shortNames(entry, { max = 2, and = 'and', etal = 'et al.', etalZh = '等', oxford = true } = {}) {
  const people = real(entry?.people ?? [])
  if (!people.length) return entry?.fields?.title ? entry.fields.title : (entry?.key ?? '?')
  const family = person => person.literal || isCjk(person) ? `${person.family}${isCjk(person) && !person.literal ? person.given : ''}` : person.family
  const zh = entry.lang === 'zh'
  if (people.length > max || others(entry.people)) return `${family(people[0])}${zh ? ` ${etalZh}` : ` ${etal}`}`
  if (people.length === 1) return family(people[0])
  if (zh) return people.map(family).join('、')
  if (people.length === 2) return `${family(people[0])} ${and} ${family(people[1])}`
  return `${people.slice(0, -1).map(family).join(', ')}${oxford ? ',' : ''} ${and} ${family(people[people.length - 1])}`
}

/** biblatex's alphabetic label: Knu84, JG90, RHW86, He+16. */
export function alphaLabel(entry) {
  const people = real(entry?.people ?? [])
  const year = String(entry?.year ?? '').replace(/\D/g, '').slice(-2)
  const letters = name => name.replace(/[^\p{L}]/gu, '')
  if (!people.length) return `${letters(entry?.fields?.title ?? entry?.key ?? '?').slice(0, 3)}${year}`
  if (people.length === 1 && !others(entry.people)) return `${letters(people[0].family).slice(0, 3)}${year}`
  // More than three names: the start of the first one and a plus.
  if (people.length > 3 || others(entry.people)) return `${letters(people[0].family).slice(0, 3)}+${year}`
  return `${people.map(person => letters(person.family)[0] ?? '').join('')}${year}`
}

/** Full names of a reference list: "Kaiming He", "He, Kaiming", three at most before "et al." (biblatex's maxbibnames). */
function fullNames(people, { first = 'given', max = 3, and = 'and' } = {}) {
  const all = real(people)
  const name = (person, familyFirst) => person.literal || !person.given ? person.family : isCjk(person) ? `${person.family}${person.given}` : familyFirst ? `${person.family}, ${person.given}` : `${person.given} ${person.family}`
  const cut = all.length > max || others(people)
  const shown = (cut ? all.slice(0, 1) : all).map((person, index) => name(person, first === 'family' && index === 0))
  if (cut) return `${shown[0]} et al.`
  if (shown.length <= 1) return shown[0] ?? ''
  if (shown.length === 2) return `${shown[0]} ${and} ${shown[1]}`
  return `${shown.slice(0, -1).join(', ')}, ${and} ${shown[shown.length - 1]}`
}

/* ------------------------ biblatex standard styles --------------------- */

const THESIS = { phdthesis: 'PhD thesis', mastersthesis: 'MA thesis', thesis: 'Thesis' }
const usDate = date => { const match = String(date ?? '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); return match ? `${match[2].padStart(2, '0')}/${match[3].padStart(2, '0')}/${match[1]}` : String(date ?? '') }

/**
 * An entry as biblatex's standard bibliography drivers print it. `year: 'label'`
 * puts the year after the names in parentheses (authoryear); `first: 'family'`
 * turns the first name round (styles sorted by name without a label).
 */
export function standardReference(entry, { year: yearAt = 'end', first = 'given' } = {}) {
  const f = entry.fields ?? {}
  const out = []
  const push = (...parts) => { for (const part of parts) if (part && part.v) out.push(part) }
  const names = fullNames(entry.people ?? [], { first })
  const year = entry.year && entry.year !== 'n.d.' ? entry.year : ''
  const labelYear = yearAt === 'label'
  const endYear = labelYear ? '' : year
  if (names) push(text(names), text(labelYear && year ? ` (${year}). ` : names.endsWith('.') ? ' ' : '. '))
  else if (labelYear && year) push(text(`(${year}). `))
  const title = f.title ?? entry.title ?? ''
  const quoted = () => push(text(`“${title}”. `))
  const plain = () => push(italic(title), text('. '))
  const where = [f.address ?? f.location, f.publisher].filter(Boolean).join(': ')
  const tail = bits => bits.filter(Boolean).join(', ')
  const type = entry.type
  if (type === 'article' || type === 'periodical' || type === 'newspaper') {
    quoted()
    const journal = f.journal ?? f.journaltitle ?? ''
    const issue = [f.volume, f.number].filter(Boolean).join('.')
    push(text('In: '), italic(journal), text(`${issue ? ` ${issue}` : ''}${endYear ? ` (${endYear})` : ''}${f.pages ? `, pp. ${dashPages(f.pages)}` : ''}. `))
  } else if (type === 'inproceedings' || type === 'conference' || type === 'incollection' || type === 'inbook') {
    quoted()
    push(text('In: '), italic(f.booktitle ?? ''), text('. '))
    if (entry.editors?.length) push(text(`Ed. by ${fullNames(entry.editors)}. `))
    const rest = tail([where, endYear, f.pages ? `pp. ${dashPages(f.pages)}` : ''])
    if (rest) push(text(`${rest}. `))
  } else if (THESIS[type]) {
    quoted()
    push(text(`${f.type ?? THESIS[type]}. `))
    const rest = tail([f.school ?? f.institution, endYear])
    if (rest) push(text(`${rest}. `))
  } else if (type === 'techreport' || type === 'report') {
    plain()
    push(text(`${f.type ?? 'Tech. rep.'}${f.number ? ` ${f.number}` : ''}. `))
    const rest = tail([[f.address ?? f.location, f.institution].filter(Boolean).join(': '), endYear])
    if (rest) push(text(`${rest}. `))
  } else if (type === 'online' || type === 'electronic' || type === 'www' || type === 'misc' || type === 'unpublished') {
    plain()
    const rest = tail([f.howpublished, endYear])
    if (rest) push(text(`${rest}. `))
  } else {
    plain()
    if (f.edition && String(f.edition) !== '1') push(text(`${/^\d+$/.test(f.edition) ? `${ordinal(Number(f.edition))} ed` : f.edition}. `))
    const rest = tail([where, endYear])
    if (rest) push(text(`${rest}. `))
  }
  if (f.doi) push(text(`doi: ${f.doi}. `))
  else if (f.url) push(text(`url: ${f.url}${f.urldate ? ` (visited on ${usDate(f.urldate)})` : ''}. `))
  if (out.length) out[out.length - 1] = { ...out[out.length - 1], v: out[out.length - 1].v.replace(/\s+$/, '') }
  return out
}

/* ----------------------------- GB/T 7714—2015 --------------------------- */

const GB_MARK = {
  article: 'J', periodical: 'J', book: 'M', mvbook: 'M', inbook: 'M', booklet: 'M', collection: 'G', mvcollection: 'G', proceedings: 'C', mvproceedings: 'C',
  inproceedings: 'C', conference: 'C', phdthesis: 'D', mastersthesis: 'D', thesis: 'D', techreport: 'R', report: 'R', standard: 'S', newspaper: 'N', patent: 'P',
  online: 'EB', electronic: 'EB', www: 'EB', webpage: 'EB', dataset: 'DS', software: 'CP', database: 'DB', archive: 'A', map: 'CM', manual: 'A', unpublished: 'Z',
}

/** Names as GB/T 7714 writes them: 张三, 李四, 王五, 等 — HINTON G E, SALAKHUTDINOV R R, et al. */
export function gbNames(people, lang) {
  const all = real(people ?? [])
  const shown = all.slice(0, 3).map(person => person.literal ? person.family : isCjk(person) ? `${person.family}${person.given}` : `${person.family.toUpperCase()}${person.given ? ` ${initialsOf(person.given).join(' ')}` : ''}`)
  const more = all.length > 3 || others(people ?? [])
  return `${shown.join(', ')}${more ? `, ${lang === 'zh' ? '等' : 'et al.'}` : ''}`
}

/**
 * An entry as GB/T 7714—2015 asks for it. `flavour` is the implementation being
 * followed where the two differ: 'bst' (the gbt7714 BibTeX styles: sentence-case
 * English titles, [J/OL] for an article with a DOI) or 'biblatex' (gb7714-2015).
 * `authoryear` moves the year behind the names.
 */
export function gbReference(entry, { flavour = 'bst', authoryear = false } = {}) {
  const f = entry.fields ?? {}
  const zh = entry.lang === 'zh'
  const bst = flavour === 'bst'
  const type = entry.type
  const year = entry.year && entry.year !== 'n.d.' ? entry.year : ''
  const date = f.date && /^\d{4}-\d/.test(f.date) ? f.date : ''
  const onlineType = /^(online|electronic|www|webpage)$/.test(type) || (type === 'misc' && Boolean(f.url))
  const online = onlineType || Boolean(f.url) || (bst && Boolean(f.doi))
  const base = f.mark || (onlineType ? 'EB' : type === 'incollection' ? (bst ? 'M' : 'G') : GB_MARK[type] ?? (type === 'misc' ? 'Z' : 'M'))
  const mark = `[${base}${online && !/\/OL$/.test(base) ? '/OL' : ''}]`
  let title = zh || !bst ? (f.title ?? entry.title ?? '') : sentenceCase(entry.rawTitle ?? f.title ?? '')
  if (!zh) title = title.replace(/[“”]/g, '"')
  const names = gbNames(entry.people, entry.lang)
  const place = [f.address ?? f.location, f.publisher ?? f.school ?? f.institution ?? f.organization].filter(Boolean).join(': ')
  const pages = f.pages ? hyphenPages(f.pages) : ''
  const head = names ? (authoryear ? `${names}, ${year}. ` : `${names}${names.endsWith('.') ? '' : '.'} `) : (authoryear && year ? `${year}. ` : '')
  const tailYear = authoryear ? '' : year
  const numbered = (type === 'standard' && bst) || type === 'patent' ? f.number : ''
  let body = `${title}${numbered ? `: ${numbered}` : ''}${mark}`
  const after = []
  if (type === 'article' || type === 'periodical') {
    const issue = `${f.volume ?? ''}${f.number ? `(${f.number})` : ''}`
    after.push([f.journal ?? f.journaltitle, tailYear, issue].filter(Boolean).join(', ') + (pages ? `: ${pages}` : ''))
  } else if (type === 'newspaper') {
    const when = authoryear ? '' : (date || year)
    after.push(`${[f.journal ?? f.journaltitle, when].filter(Boolean).join(', ')}${f.number ? `(${f.number})` : ''}`)
  } else if (type === 'inproceedings' || type === 'conference' || type === 'incollection' || type === 'inbook') {
    const editors = entry.editors?.length ? `${gbNames(entry.editors, entry.lang)}. ` : ''
    body += `//${editors}${f.booktitle ?? ''}${bst && f.volume ? `: ${zh ? `第 ${f.volume} 卷` : `volume ${f.volume}`}` : ''}`
    after.push([place, tailYear].filter(Boolean).join(', ') + (pages ? `${place || tailYear ? ': ' : ''}${pages}` : ''))
  } else if (type === 'patent') {
    after.push(date || year)
  } else if (onlineType) {
    const posted = date ? `(${date})` : (authoryear ? '' : year)
    after.push(`${posted}${f.urldate ? `${bst || !posted ? '' : ' '}[${f.urldate}]` : ''}`)
  } else {
    const edition = f.edition && !(String(f.edition) === '1' && !bst) ? (/^\d+$/.test(f.edition) ? (zh ? `${f.edition} 版` : `${ordinal(Number(f.edition))} ed.`) : f.edition) : ''
    if (edition) body += `. ${edition.replace(/\.$/, '')}`
    after.push([place || f.howpublished, tailYear].filter(Boolean).join(', ') + (pages ? `: ${pages}` : ''))
  }
  let out = `${head}${body}`
  for (const part of after) if (part) out += `. ${part}`
  out += '.'
  // As xeCJK sets it: no space between two Chinese characters.
  out = out.replace(/([\u3000-\u303f\u4e00-\u9fff\uff00-\uffef])\s+(?=[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef])/g, '$1')
  if (onlineType && f.url) out += ` ${f.url}.`
  else if (f.doi) out += ` DOI: ${f.doi}.`
  else if (f.url) out += ` ${f.url}.`
  return [text(out)]
}

/* ------------------------------ whole list ----------------------------- */

const pinyin = typeof Intl !== 'undefined' ? new Intl.Collator('zh-Hans-CN-u-co-pinyin') : null
const latin = typeof Intl !== 'undefined' ? new Intl.Collator('en') : null
const compare = (a, b, collator) => collator ? collator.compare(a, b) : a < b ? -1 : a > b ? 1 : 0
const sortName = entry => { const person = real(entry.people ?? [])[0]; return person ? `${person.family} ${person.given}` : (entry.fields?.title ?? entry.key) }

/**
 * The order of the reference list. `bib.sort` is 'cite' (as cited) or 'name'
 * (by name, title and year); GB/T 7714 lists Chinese entries before the others
 * (by pinyin in biblatex's style, by character code in the BibTeX ones).
 */
export function sortReferences(keys, entries, bib) {
  const known = keys.filter(key => entries[key])
  if (bib?.sort !== 'name') return known
  const gb = bib.format === 'gb7714'
  return [...known].sort((x, y) => {
    const a = entries[x]
    const b = entries[y]
    if (gb && (a.lang === 'zh') !== (b.lang === 'zh')) return a.lang === 'zh' ? -1 : 1
    const collator = gb && a.lang === 'zh' ? (bib.system === 'biblatex' ? pinyin : null) : latin
    return compare(sortName(a), sortName(b), collator) || compare(a.fields?.title ?? '', b.fields?.title ?? '', latin) || compare(String(a.year), String(b.year), null)
  })
}

/** The formatted reference of an entry in the style `bib` (from `detectLayout`), as `{ v, i }` runs. */
export function referenceParts(entry, bib) {
  if (bib?.format === 'gb7714') return gbReference(entry, { flavour: bib.system === 'biblatex' ? 'biblatex' : 'bst', authoryear: bib.kind === 'authoryear' })
  return standardReference(entry, { year: bib?.kind === 'authoryear' ? 'label' : 'end', first: bib?.kind === 'numeric' || bib?.kind === 'alphabetic' ? 'given' : 'family' })
}

export const referenceText = (entry, bib) => join(referenceParts(entry, bib))

/** 1, 2, 3, 5 → "1–3, 5": runs of at least `min` consecutive numbers are compressed. */
export function compressNumbers(numbers, { min = 3, dash = '–', separator = ', ' } = {}) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const out = []
  for (let i = 0; i < sorted.length; i += 1) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1
    if (j - i + 1 >= min) out.push(`${sorted[i]}${dash}${sorted[j]}`)
    else for (let k = i; k <= j; k += 1) out.push(String(sorted[k]))
    i = j
  }
  return out.join(separator)
}
