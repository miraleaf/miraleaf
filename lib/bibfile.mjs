import { normalizeArxiv, normalizeDoi, titleKey } from '../shared/capture.js'
import { isPreprintVenue } from '../shared/venues.js'
import { stripComments } from '../shared/texdoc.js'
import { commandsIn, firstFrom } from '../shared/texscan.js'

/**
 * A project's .bib files as text: which entries they hold and what identifies
 * each one's paper, which file is the project's own bibliography, where a
 * key is cited, and the two edits the library makes to them — adding entries
 * at the end and replacing one entry while keeping its key.
 */

function bibValue(body, name) {
  const at = body.search(new RegExp(`(^|[\\s,])${name}\\s*=`, 'i'))
  if (at < 0) return ''
  let index = body.indexOf('=', at) + 1
  while (/\s/.test(body[index] ?? '')) index += 1
  if (body[index] === '{') {
    let depth = 0
    for (let cursor = index; cursor < body.length; cursor += 1) {
      if (body[cursor] === '{') depth += 1
      else if (body[cursor] === '}' && (depth -= 1) === 0) return body.slice(index + 1, cursor)
    }
    return body.slice(index + 1)
  }
  if (body[index] === '"') { const end = body.indexOf('"', index + 1); return body.slice(index + 1, end < 0 ? undefined : end) }
  return body.slice(index).split(/[,\n]/)[0].trim()
}

/** The first of an ascending list of numbers that is above `from`, or -1. */
const firstAbove = (list, from) => list ? firstFrom(list, from + 1) : -1

/**
 * Where the braces and parentheses of a .bib text close, read once: `depth[i]` is how many braces are open before
 * character i (a character after a backslash does not count); the } that bring the depth back to n are listed under
 * n, and so are the ) met at depth n. An entry's end is then looked up, not looked for from the entry on — a file of
 * entries that never close cost the square of its length.
 */
function braceMap(source) {
  const depth = new Int32Array(source.length + 1)
  const closes = new Map()
  const parentheses = new Map()
  const note = (map, level, at) => { const list = map.get(level); if (list) list.push(at); else map.set(level, [at]) }
  let level = 0
  for (let cursor = 0; cursor < source.length; cursor += 1) {
    depth[cursor] = level
    const char = source[cursor]
    if (char === '\\') { cursor += 1; if (cursor < source.length) depth[cursor] = level; continue }
    if (char === '{') level += 1
    else if (char === '}') { level -= 1; note(closes, level, cursor) } else if (char === ')') note(parentheses, level, cursor)
  }
  depth[source.length] = level
  return { depth, closes, parentheses }
}

/** Where a line that starts an entry begins (the line break before `@type{` or `@type(`), in order: where an entry with unbalanced braces is taken to end. */
function entryLines(source) {
  const lines = []
  for (const match of source.matchAll(/@\w+\s*[{(]/g)) {
    // The first line break of the white space before the @.
    let first = -1
    for (let cursor = match.index - 1; cursor >= 0 && /\s/.test(source[cursor]); cursor -= 1) if (source[cursor] === '\n') first = cursor
    if (first >= 0) lines.push(first)
  }
  return lines
}

/** Where each entry of a .bib text starts and ends (`@type{key, … }`, braces matched), in order. */
export function bibSpans(text) {
  const source = String(text)
  const spans = []
  const pattern = /@(\w+)\s*([{(])\s*([^,\s{}()]+)\s*,/g
  let braces = null
  let lines = null
  // The start of the line a match is on and the next % from there, kept as the matches come.
  let lineStart = 0
  let newline = source.indexOf('\n')
  let percent = source.indexOf('%')
  for (let match; (match = pattern.exec(source));) {
    if (/^(comment|string|preamble)$/i.test(match[1])) continue
    // A commented-out entry is not an entry.
    while (newline >= 0 && newline < match.index) { lineStart = newline + 1; newline = source.indexOf('\n', newline + 1) }
    if (percent >= 0 && percent < lineStart) percent = source.indexOf('%', lineStart)
    if (percent >= 0 && percent < match.index) continue
    const open = match.index + match[0].indexOf(match[2])
    // `@article{…}` ends at the brace that closes it; `@article(…)` at the first parenthesis outside every brace.
    braces ??= braceMap(source)
    const close = firstAbove((match[2] === '{' ? braces.closes : braces.parentheses).get(braces.depth[open]), open)
    let end = close < 0 ? -1 : close + 1
    // Unbalanced braces: the entry runs to the next one.
    if (end < 0) { const next = firstAbove(lines ??= entryLines(source), open); end = next < 0 ? source.length : next }
    spans.push({ type: match[1].toLowerCase(), key: match[3], start: match.index, end, body: source.slice(open + 1, end - 1) })
    pattern.lastIndex = end
  }
  return spans
}

/**
 * What one reading of a project's bibliography takes, whatever its files hold (the Refs panel asks again and again,
 * and the server is one thread): the first MAX_BIB_ENTRIES entries are read and the rest counted, and the @string
 * definitions put before entries to read them come to MACRO_BUDGET characters in all (`{ left: MACRO_BUDGET }`).
 */
export const MAX_BIB_ENTRIES = 5000
export const MACRO_BUDGET = 2_000_000

/** The line a place of a text is on (from 1), for places asked in the order of the text: line breaks are counted once. */
export function lineCounter(text) {
  let line = 1
  let newline = text.indexOf('\n')
  return offset => {
    while (newline >= 0 && newline < offset) { line += 1; newline = text.indexOf('\n', newline + 1) }
    return line
  }
}

/** The words of a .bib text that may be the name of an @string: what stands between spaces, commas, # and closing marks, and what follows a "=". */
function* bareWords(text) {
  for (const [word] of String(text).matchAll(/[^\s,#}()]+/g)) {
    yield word.toLowerCase()
    const equals = word.indexOf('=')
    if (equals >= 0 && equals + 1 < word.length) yield word.slice(equals + 1).toLowerCase()
  }
}

/**
 * The @string definitions of a .bib text, to read one entry with: `before(entry)` is the text of the definitions the
 * entry names (and of those they name), in the file's order. An entry used to be read after all of them, which
 * made a file of many definitions and many entries cost their product. `budget`: { left } characters, shared by the
 * files of one reading.
 */
export function stringDefinitions(text, budget) {
  const definitions = (String(text).match(/@string\s*\{[^@]*?\}\s*$/gim) ?? []).map(snippet => ({ snippet, name: snippet.match(/^@string\s*\{\s*([^\s=]+)\s*=/i)?.[1].toLowerCase() })).filter(definition => definition.name)
  const byName = new Map()
  definitions.forEach((definition, place) => { if (byName.has(definition.name)) byName.get(definition.name).push(place); else byName.set(definition.name, [place]) })
  return {
    before(entry) {
      // Past the budget an entry is read without its definitions: a field that names one keeps the name as its value.
      if (!definitions.length || budget.left <= 0) return ''
      const wanted = new Set()
      const queue = [entry]
      for (let read = 0; read < queue.length; read += 1) {
        for (const word of bareWords(queue[read])) {
          for (const place of byName.get(word) ?? []) {
            if (wanted.has(place)) continue
            wanted.add(place)
            queue.push(definitions[place].snippet)
            if ((budget.left -= definitions[place].snippet.length) <= 0) return ''
          }
        }
      }
      return [...wanted].sort((a, b) => a - b).map(place => definitions[place].snippet).join('\n')
    },
  }
}

/** The entries of a .bib text, each with what identifies its paper. */
export function bibEntries(text, file) {
  return bibSpans(text).map(span => {
    const body = span.body
    const venue = bibValue(body, 'booktitle') || bibValue(body, 'journal')
    return {
      preprint: venue ? isPreprintVenue(venue) : /(?:arxiv|eprint\s*=)/i.test(body),
      key: span.key, type: span.type, file, start: span.start, end: span.end, doi: normalizeDoi(bibValue(body, 'doi')),
      arxiv: normalizeArxiv(bibValue(body, 'eprint')) ?? body.match(/arxiv(?:\.org\/(?:abs|pdf|html)\/|\s*:\s*|\s+preprint\s+arxiv\s*:\s*|\.)(\d{4}\.\d{4,5})/i)?.[1] ?? null,
      title: titleKey(bibValue(body, 'title').replace(/\\[a-zA-Z]+\s*|[{}\\]/g, '')),
    }
  })
}

/** Whether a .bib entry and a library item are the same paper: one DOI, one arXiv id, or one title. */
export const samePaper = (entry, item) => Boolean((item.ids?.doi && entry.doi === normalizeDoi(item.ids.doi)) || (item.ids?.arxiv && entry.arxiv === item.ids.arxiv) || (entry.title.length >= 12 && entry.title === titleKey(item.title)))

/** The .bib files a project's sources name, in the order they name them (`\bibliography{a,b}`, `\addbibresource{c.bib}`). */
export function namedBibFiles(files, textOf) {
  const named = []
  for (const file of files.filter(file => file.path.endsWith('.tex'))) {
    const text = stripComments(textOf(file))
    for (const match of text.matchAll(/\\bibliography\{([^}]+)\}/g)) for (const name of match[1].split(',')) named.push(`${name.trim().replace(/\.bib$/, '')}.bib`)
    for (const match of text.matchAll(/\\addbibresource(?:\[[^\]]*\])?\{([^}]+)\}/g)) named.push(match[1].trim())
  }
  return [...new Set(named)]
}

/** The project's own bibliography file: the one a \bibliography or \addbibresource names, else its first .bib (never library.bib, which Miraleaf writes). */
export function bibliographyFile(files, docs) {
  const bibs = files.filter(file => file.path.endsWith('.bib') && file.path !== 'library.bib')
  return namedBibFiles(files, file => docs.text(file.id)).map(name => bibs.find(file => file.path === name || file.path.endsWith(`/${name}`))).find(Boolean) ?? bibs[0] ?? null
}

/** A .bib text with entries added at its end, one blank line apart. */
export function appendBib(text, entries) {
  const body = String(entries).trim()
  if (!body) return text
  return `${text}${text && !text.endsWith('\n') ? '\n' : ''}${text.trim() ? '\n' : ''}${body}\n`
}

/** A .bib text with the entry of `key` replaced by `entry` (which carries the same key); null when there is no such entry. */
export function replaceBibEntry(text, key, entry) {
  const span = bibSpans(text).find(candidate => candidate.key === key)
  return span ? `${text.slice(0, span.start)}${String(entry).trim()}${text.slice(span.end)}` : null
}

const CITE_HEAD = /\\(?:[cC]ite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite|nocite)\*?\s*(?=[[{])/g

/** How often each key is cited in a LaTeX text, and whether `\nocite{*}` lists every entry. */
export function citedKeys(text, counts = new Map()) {
  let all = false
  // Read in one pass (shared/texscan.js): one expression for the whole command cost the square of a text of unclosed ones.
  for (const command of commandsIn(stripComments(String(text)), CITE_HEAD, { spaced: true })) {
    for (const key of command.argument.split(',').map(part => part.trim()).filter(Boolean)) {
      if (key === '*') all = true
      else counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return { counts, all }
}
