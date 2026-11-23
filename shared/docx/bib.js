import { readGroup, stripComments } from '../texdoc.js'

/**
 * BibTeX for the exported reference list of a paper on a plain BibTeX or
 * natbib style: a parser that keeps every field as LaTeX, names split the
 * BibTeX way, and three generic layouts of an entry — plain, IEEE and
 * author–year — written as LaTeX so that accents, formulas and \emph in
 * titles go through the same inline converter as the text. biblatex's styles
 * and GB/T 7714 are not set here: they are shared/bibstyle.js, the formatter
 * the Visual view uses, which was checked against TeX entry by entry.
 */

const MONTHS = { jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June', jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December' }

/** One field value: {braced}, "quoted", a number or a @string name, joined by #. */
function readValue(body, start, strings) {
  let i = start
  let value = ''
  for (;;) {
    while (/\s/.test(body[i] ?? '')) i += 1
    if (body[i] === '{') { const group = readGroup(body, i); if (!group) return [value, body.length]; value += group[0]; i = group[1] }
    else if (body[i] === '"') {
      let j = i + 1
      for (let depth = 0; j < body.length && !(body[j] === '"' && depth === 0); j += 1) { if (body[j] === '{') depth += 1; else if (body[j] === '}') depth -= 1; else if (body[j] === '\\') j += 1 }
      value += body.slice(i + 1, j)
      i = j + 1
    } else {
      const word = body.slice(i).match(/^[^\s,#}]+/)?.[0] ?? ''
      value += /^\d+$/.test(word) ? word : strings[word.toLowerCase()] ?? MONTHS[word.toLowerCase()] ?? word
      i += word.length
    }
    while (/\s/.test(body[i] ?? '')) i += 1
    if (body[i] !== '#') return [value, i]
    i += 1
  }
}

/** Split at a separator word (" and ") outside braces. */
function splitNames(value) {
  const names = []
  let depth = 0
  let from = 0
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === '{') depth += 1
    else if (value[i] === '}') depth -= 1
    else if (depth === 0 && /\s/.test(value[i])) {
      const match = value.slice(i).match(/^\s+and\s+/i)
      if (match) { names.push(value.slice(from, i)); from = i + match[0].length; i = from - 1 }
    }
  }
  names.push(value.slice(from))
  return names.map(name => name.trim()).filter(Boolean)
}

const words = text => { const out = []; let depth = 0; let word = ''; for (const char of text) { if (char === '{') depth += 1; if (char === '}') depth -= 1; if (depth === 0 && /\s/.test(char)) { if (word) out.push(word); word = '' } else word += char } if (word) out.push(word); return out }
const lower = word => /^[a-z]/.test(word.replace(/^\{+|\\[a-zA-Z]+\s*/g, ''))

/** "von Last, Jr, First" or "First von Last" → parts. */
export function parseName(raw) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (/^others$/i.test(text)) return { others: true }
  const parts = []
  let depth = 0
  let from = 0
  for (let i = 0; i < text.length; i += 1) { if (text[i] === '{') depth += 1; else if (text[i] === '}') depth -= 1; else if (text[i] === ',' && depth === 0) { parts.push(text.slice(from, i).trim()); from = i + 1 } }
  parts.push(text.slice(from).trim())
  if (parts.length > 1) {
    const family = words(parts[0])
    let split = 0
    while (split < family.length - 1 && lower(family[split])) split += 1
    return { von: family.slice(0, split).join(' '), last: family.slice(split).join(' '), jr: parts.length > 2 ? parts[1] : '', first: parts[parts.length - 1] }
  }
  const tokens = words(text)
  if (tokens.length === 1) return { von: '', last: tokens[0], jr: '', first: '' }
  let start = tokens.findIndex((token, index) => index > 0 && index < tokens.length - 1 && lower(token))
  let end = tokens.length - 1
  if (start < 0) start = end
  else { end = start; while (end < tokens.length - 1 && lower(tokens[end])) end += 1 }
  return { first: tokens.slice(0, start).join(' '), von: tokens.slice(start, end).join(' '), last: tokens.slice(end).join(' '), jr: '' }
}

/** Every entry of a .bib file: `{ key, type, fields, authors, editors }`; field values are LaTeX. */
export function parseBibtex(text) {
  const entries = {}
  const strings = {}
  const source = stripComments(text)
  const pattern = /@([a-zA-Z]+)\s*[{(]/g
  for (let match; (match = pattern.exec(source));) {
    const type = match[1].toLowerCase()
    const open = match.index + match[0].length - 1
    const group = source[open] === '{' ? readGroup(source, open) : [source.slice(open + 1, source.indexOf(')', open)), source.indexOf(')', open) + 1]
    if (!group) continue
    pattern.lastIndex = group[1]
    const body = group[0]
    if (type === 'comment' || type === 'preamble') continue
    if (type === 'string') { const name = body.match(/^\s*([^\s=]+)\s*=/); if (name) strings[name[1].toLowerCase()] = readValue(body, name[0].length, strings)[0]; continue }
    const comma = body.indexOf(',')
    const key = (comma < 0 ? body : body.slice(0, comma)).trim()
    if (!key) continue
    const fields = {}
    let i = comma < 0 ? body.length : comma + 1
    while (i < body.length) {
      const name = body.slice(i).match(/^[\s,]*([a-zA-Z][\w:-]*)\s*=/)
      if (!name) break
      const [value, next] = readValue(body, i + name[0].length, strings)
      fields[name[1].toLowerCase()] = value.replace(/\s+/g, ' ').trim()
      i = next
    }
    // biblatex names for the same things.
    fields.journal ??= fields.journaltitle
    fields.year ??= (fields.date ?? '').match(/\d{4}/)?.[0]
    fields.address ??= fields.location
    fields.school ??= fields.institution
    entries[key] = { key, type, fields, authors: splitNames(fields.author ?? '').map(parseName), editors: splitNames(fields.editor ?? '').map(parseName) }
  }
  return entries
}

/* ------------------------------ formatting ------------------------------ */

const CJK = /[⺀-鿿가-힯豈-﫿]/
const initials = (first, dot = '.', gap = ' ') => words(first.replace(/-/g, ' - ')).map(word => word === '-' ? '-' : (word.replace(/^\{+/, '').match(/^(\\[a-zA-Z]+\s*\{?.\}?|\\[^a-zA-Z]\{?.\}?|.)/)?.[0] ?? '') + dot).join(gap).replace(/ - /g, '-').replace(/\s*-\s*/g, '-')
const family = name => [name.von, name.last].filter(Boolean).join(' ')

function nameText(name, form, and) {
  if (name.others) return and.etal
  if (CJK.test(name.last + name.first)) return `${family(name)}${name.first}`
  if (!name.first) return family(name)
  if (form === 'full') return `${name.first} ${family(name)}${name.jr ? `, ${name.jr}` : ''}`
  if (form === 'initials') return `${initials(name.first)} ${family(name)}${name.jr ? `, ${name.jr}` : ''}`
  if (form === 'reversed') return `${family(name)}, ${initials(name.first)}${name.jr ? `, ${name.jr}` : ''}`
  return family(name)
}

function nameList(names, form, and, limit = Infinity) {
  if (!names.length) return ''
  const shown = names.filter(name => !name.others).slice(0, limit).map(name => nameText(name, form, and))
  const more = names.some(name => name.others) || names.length > limit
  if (more) return `${shown.join(', ')}${shown.length > 1 ? ',' : ''} ${and.etal}`
  if (shown.length <= 2) return shown.join(` ${and.and} `)
  return `${shown.slice(0, -1).join(', ')}, ${and.and} ${shown[shown.length - 1]}`
}

const pages = value => String(value ?? '').replace(/\s*-+\s*/g, '--')
const dot = text => text ? (/[.?!]["”’}]*$/.test(text.replace(/\\emph\{([^}]*)\}$/, '$1')) ? text : `${text}.`) : ''

/** Short author label of a citation, as LaTeX: "Last", "A and B", "A et al.". */
export function shortNames(entry, and = { and: 'and', etal: 'et al.' }) {
  const names = (entry.authors.length ? entry.authors : entry.editors)
  const real = names.filter(name => !name.others)
  if (!real.length) return entry.fields.title ? entry.fields.title.split(/\s+/).slice(0, 3).join(' ') : entry.key
  const cjk = CJK.test(real[0].last + real[0].first)
  const short = name => cjk ? `${family(name)}${name.first}` : family(name)
  const etal = cjk ? '等' : ` ${and.etal}`
  if (names.some(name => name.others) || real.length > 2) return `${short(real[0])}${etal}`
  return real.length === 2 ? `${short(real[0])}${cjk ? '和' : ` ${and.and} `}${short(real[1])}` : short(real[0])
}

export const sortKey = entry => `${(entry.authors.length ? entry.authors : entry.editors).filter(name => !name.others).map(name => `${name.last} ${name.first}`).join('  ') || entry.key}   ${entry.fields.year ?? ''}   ${entry.fields.title ?? ''}`.replace(/[{}\\]/g, '').toLowerCase()

/** BibTeX's `change.case$ "t"`, on LaTeX: lower case but for the first letter, what follows ": ", and what braces protect (kept, with their braces). */
export function sentenceCase(raw) {
  let out = ''
  let depth = 0
  let keep = true
  const source = String(raw ?? '')
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i]
    if (c === '\\') { const command = source.slice(i).match(/^\\(?:[a-zA-Z]+|.)/)?.[0] ?? c; out += command; i += command.length - 1; continue }
    if (c === '$') { const close = source.indexOf('$', i + 1); const end = close < 0 ? source.length - 1 : close; out += source.slice(i, end + 1); i = end; keep = false; continue }
    if (c === '{') { depth += 1; out += c; continue }
    if (c === '}') { depth -= 1; out += c; continue }
    if (depth > 0) { out += c; if (/[A-Za-z]/.test(c)) keep = false; continue }
    if (/[A-Za-z]/.test(c)) { out += keep ? c : c.toLowerCase(); keep = false; continue }
    if (c === ':' && /\s/.test(source[i + 1] ?? '')) keep = true
    out += c
  }
  return out
}

/**
 * An entry as IEEEtran.bst sets it (checked against TeX for articles, papers with and without a publisher, chapters with
 * editors, books, theses and reports): initials, "et al." in italics without a comma before it, the title of anything but
 * a book in quotes and in sentence case, "Address: Publisher" before the year, pages last.
 */
function ieeeEntry(entry, { and, year }) {
  const f = entry.fields
  const names = list => {
    const shown = list.filter(name => !name.others).map(name => nameText(name, 'initials', and))
    if (list.some(name => name.others)) return `${shown.join(', ')} \\emph{${and.etal}}`
    return shown.length <= 2 ? shown.join(` ${and.and} `) : `${shown.slice(0, -1).join(', ')}, ${and.and} ${shown[shown.length - 1]}`
  }
  const onlyEditors = !entry.authors.length && entry.editors.length
  const who = entry.authors.length ? names(entry.authors) : onlyEditors ? `${names(entry.editors)}, ${entry.editors.length > 1 ? 'Eds.' : 'Ed.'}` : ''
  const lead = who ? `${who}, ` : ''
  const quoted = `\`\`${sentenceCase(f.title ?? '')},''`
  const publisher = [f.address, f.publisher ?? f.organization].filter(Boolean).join(': ')
  const online = f.url ? ` [Online]. Available: \\url{${f.url}}` : ''
  const list = parts => parts.filter(Boolean).join(', ')
  if (entry.type === 'article') return `${lead}${quoted} ${list([`\\emph{${f.journal ?? ''}}`, f.volume && `vol. ${f.volume}`, f.number && `no. ${f.number}`, f.pages && `pp. ${pages(f.pages)}`, [f.month, year].filter(Boolean).join(' ')])}.${online}`
  if (['inproceedings', 'conference', 'incollection', 'inbook'].includes(entry.type)) {
    const editors = entry.authors.length && entry.editors.length ? `, ${names(entry.editors)}, ${entry.editors.length > 1 ? 'Eds.' : 'Ed.'}` : ''
    const house = publisher ? `${editors ? ' ' : '. '}${publisher}` : ''
    return `${lead}${quoted} in \\emph{${f.booktitle ?? f.journal ?? ''}}${f.volume ? `, vol. ${f.volume}` : ''}${editors}${house}${list(['', year, f.pages && `pp. ${pages(f.pages)}`]) ? `, ${list([year, f.pages && `pp. ${pages(f.pages)}`])}` : ''}.${online}`
  }
  if (['phdthesis', 'mastersthesis', 'thesis'].includes(entry.type)) return `${lead}${quoted} ${list([entry.type === 'mastersthesis' ? "Master's thesis" : f.type ?? 'Ph.D. dissertation', f.school, f.address, year])}.${online}`
  if (['techreport', 'report'].includes(entry.type)) return `${lead}${quoted} ${list([f.institution ?? f.school, f.address, `${f.type ?? 'Tech. Rep.'}${f.number ? ` ${f.number}` : ''}`, year])}.${online}`
  if (['book', 'proceedings', 'manual', 'collection'].includes(entry.type)) return `${lead}\\emph{${f.title ?? ''}}${f.edition ? `, ${f.edition} ed` : ''}. ${list([publisher || f.organization, year])}.${online}`
  return `${lead}${quoted} ${list([f.howpublished, f.eprint && `arXiv:${f.eprint}`, year, f.note])}.${online}`.replace(/ \./, '.')
}

/**
 * One entry of the reference list as LaTeX (without its label). `format` is
 * 'plain' | 'ieee' | 'authoryear'; `year` overrides the printed
 * year (2020a) in author–year lists.
 */
export function formatEntry(entry, format = 'plain', { and = { and: 'and', etal: 'et al.' }, year: yearLabel, abbreviate = false } = {}) {
  const f = entry.fields
  const year = yearLabel ?? f.year ?? ''
  if (format === 'ieee') return ieeeEntry(entry, { and, year })
  // What is set like a book's title, in italics and as written. plain.bst does that for books, manuals and doctoral theses, and
  // sets the title of everything else — a report and a master's thesis included — in roman and in sentence case; the
  // author–year layout keeps the wider set and leaves every title as it is written.
  const bookish = (format === 'authoryear' ? ['book', 'proceedings', 'phdthesis', 'mastersthesis', 'thesis', 'manual', 'techreport', 'report', 'booklet', 'collection'] : ['book', 'proceedings', 'phdthesis', 'thesis', 'manual', 'collection']).includes(entry.type)
  const title = !bookish && format !== 'authoryear' ? sentenceCase(f.title ?? '') : f.title ?? ''
  const people = entry.authors.length ? entry.authors : entry.editors
  const editorMark = !entry.authors.length && entry.editors.length ? (entry.editors.length > 1 ? ', editors' : ', editor') : ''
  const venue = f.journal ?? f.booktitle ?? ''
  const eprint = f.eprint && !/arxiv/i.test(venue) ? `arXiv:${f.eprint}` : ''
  const link = f.doi ? `\\url{https://doi.org/${f.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}}` : f.url ? `\\url{${f.url}}` : ''
  const thesis = { phdthesis: 'PhD thesis', mastersthesis: "Master's thesis", thesis: f.type ?? 'Thesis' }[entry.type]
  const report = ['techreport', 'report'].includes(entry.type) ? `${f.type ?? 'Technical report'}${f.number ? ` ${f.number}` : ''}` : ''

  const form = format === 'ieee' ? 'initials' : format === 'authoryear' ? 'reversed' : abbreviate ? 'initials' : 'full'
  const authors = `${nameList(people, form, and)}${editorMark}`
  const where = []
  if (entry.type === 'article') {
    if (format === 'ieee') where.push([`\\emph{${venue}}`, f.volume && `vol. ${f.volume}`, f.number && `no. ${f.number}`, f.pages && `pp. ${pages(f.pages)}`, [f.month, year].filter(Boolean).join(' ')].filter(Boolean).join(', '))
    else where.push(`${venue ? `\\emph{${venue}}` : ''}${f.volume ? `${venue ? ', ' : ''}${f.volume}` : ''}${f.number ? `(${f.number})` : ''}${f.pages ? `${f.volume || f.number ? ':' : ', '}${pages(f.pages)}` : ''}${format === 'authoryear' ? '' : `${venue || f.volume ? ', ' : ''}${year}`}`)
  } else if (['inproceedings', 'conference', 'incollection', 'inbook'].includes(entry.type)) {
    const editors = entry.authors.length && entry.editors.length ? `${nameList(entry.editors, form === 'reversed' ? 'initials' : form, and)}, ${entry.editors.length > 1 ? 'editors' : 'editor'}, ` : ''
    const inside = `${format === 'ieee' ? 'in' : 'In'} ${editors}\\emph{${venue}}`
    if (format === 'ieee') where.push([inside, f.publisher, year, f.pages && `pp. ${pages(f.pages)}`].filter(Boolean).join(', '))
    else {
      const publisher = [f.publisher, f.address].filter(Boolean).join(', ')
      // plain.bst: "In Booktitle, pages 1–9, 2016." or, with a publisher, "In Booktitle, pages 1–9. Publisher, 2016." — and for a
      // paper in proceedings that names a place, "In Booktitle, pages 1–9, Place, 2016. Publisher."
      if (format === 'plain' && f.address && ['inproceedings', 'conference'].includes(entry.type)) {
        where.push(`${inside}${f.volume ? `, volume ${f.volume}` : ''}${f.pages ? `, pages ${pages(f.pages)}` : ''}, ${f.address}${year ? `, ${year}` : ''}`)
        if (f.organization) where.push(f.organization)
        if (f.publisher) where.push(f.publisher)
      } else {
        where.push(`${inside}${f.volume ? `, volume ${f.volume}` : ''}${f.pages ? `, pages ${pages(f.pages)}` : ''}${!publisher && format !== 'authoryear' && year ? `, ${year}` : ''}`)
        if (publisher) where.push(`${publisher}${format === 'authoryear' || !year ? '' : `, ${year}`}`)
      }
    }
  } else {
    const parts = [thesis, report, f.howpublished, f.school && (thesis || report) ? f.school : null, !thesis && !report ? f.publisher ?? f.organization ?? f.institution : f.institution && !f.school ? f.institution : null, f.address, f.edition && `${f.edition} edition`, eprint, f.note].filter(Boolean)
    where.push(`${parts.join(', ')}${format === 'authoryear' ? '' : `${parts.length ? ', ' : ''}${year}`}`)
  }
  const shownTitle = format === 'ieee' && !bookish ? `\`\`${title},''` : bookish ? `\\emph{${title}}` : title
  const tail = where.map(part => part.trim()).filter(Boolean)
  const linked = link && (format === 'authoryear' || !tail.join('').replace(year, '').trim()) ? link : ''
  if (format === 'ieee') return `${authors}${authors ? ', ' : ''}${shownTitle}${bookish ? ',' : ''} ${dot(tail.join('. '))}${linked ? ` ${linked}` : ''}`.trim()
  if (format === 'authoryear') return [authors ? `${dot(authors)} ${year}.`.replace(/\.\./, '.') : `${year}.`, dot(shownTitle), ...tail.map(dot), linked].filter(Boolean).join(' ')
  return [dot(authors), dot(shownTitle), ...tail.map(dot), linked].filter(Boolean).join(' ')
}

/**
 * The items of a `thebibliography` environment (written by hand, or a .bbl
 * that BibTeX made): `{ key, label, text }`. natbib's labels,
 * `[He et al.(2022)He, Chen]`, also give the citation's author and year.
 */
export function parseBibitems(source) {
  const items = []
  const body = stripComments(source).replace(/\\begin\{thebibliography\}\s*\{[^}]*\}/, '').replace(/\\end\{thebibliography\}[^]*$/, '')
  const pattern = /\\bibitem\s*(\[)?/g
  const starts = []
  for (let match; (match = pattern.exec(body));) {
    let i = match.index + match[0].length
    let label = null
    if (match[1]) {
      let depth = 0
      let j = i
      for (; j < body.length; j += 1) { if (body[j] === '{') depth += 1; else if (body[j] === '}') depth -= 1; else if (body[j] === ']' && depth === 0) break }
      label = body.slice(i, j)
      i = j + 1
    }
    while (/\s/.test(body[i] ?? '')) i += 1
    const key = body[i] === '{' ? readGroup(body, i) : null
    if (!key) continue
    starts.push({ at: match.index, from: key[1], key: key[0].trim(), label })
    pattern.lastIndex = key[1]
  }
  for (const [index, start] of starts.entries()) {
    const text = body.slice(start.from, starts[index + 1]?.at ?? body.length).replace(/\\newblock\b/g, ' ').replace(/\\(?:providecommand|expandafter|ifx|fi|csname|endcsname|urlstyle|natexlab|bibinfo|bibfield|bibnamefont|bibfnamefont)\b[^\n]*\n/g, match => /\\bibitem|\\newblock/.test(match) ? match : ' ').replace(/\s+/g, ' ').trim()
    const natbib = start.label?.match(/^(.*?)\((\d{4}[a-z]?|n\.d\.[a-z]?)\)/)
    items.push({ key: start.key, label: start.label, text, ...(natbib ? { names: natbib[1].replace(/\{\\natexlab\{([a-z])\}\}/g, '$1').trim(), year: natbib[2] } : {}) })
  }
  return items
}
