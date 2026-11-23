import { normalizeArxiv, normalizeDoi, titleKey } from '../shared/capture.js'
import { stripComments } from '../shared/texdoc.js'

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

/** Where each entry of a .bib text starts and ends (`@type{key, … }`, braces matched), in order. */
export function bibSpans(text) {
  const source = String(text)
  const spans = []
  const pattern = /@(\w+)\s*([{(])\s*([^,\s{}()]+)\s*,/g
  for (let match; (match = pattern.exec(source));) {
    if (/^(comment|string|preamble)$/i.test(match[1])) continue
    // A commented-out entry is not an entry.
    const lineStart = source.lastIndexOf('\n', match.index) + 1
    if (source.slice(lineStart, match.index).includes('%')) continue
    const open = match.index + match[0].indexOf(match[2])
    // `@article{…}` ends at the brace that closes it; `@article(…)` at the first parenthesis outside every brace.
    const braced = match[2] === '{'
    let depth = braced ? 0 : 1
    let end = -1
    for (let cursor = braced ? open : open + 1; cursor < source.length; cursor += 1) {
      const char = source[cursor]
      if (char === '\\') { cursor += 1; continue }
      if (char === '{') depth += 1
      else if (char === '}') { depth -= 1; if (braced && depth === 0) { end = cursor + 1; break } }
      else if (!braced && char === ')' && depth === 1) { end = cursor + 1; break }
    }
    // Unbalanced braces: the entry runs to the next one.
    if (end < 0) { const next = source.slice(open).search(/\n\s*@\w+\s*[{(]/); end = next < 0 ? source.length : open + next }
    spans.push({ type: match[1].toLowerCase(), key: match[3], start: match.index, end, body: source.slice(open + 1, end - 1) })
    pattern.lastIndex = end
  }
  return spans
}

/** The entries of a .bib text, each with what identifies its paper. */
export function bibEntries(text, file) {
  return bibSpans(text).map(span => {
    const body = span.body
    return {
      key: span.key, type: span.type, file, start: span.start, end: span.end, doi: normalizeDoi(bibValue(body, 'doi')),
      arxiv: normalizeArxiv(bibValue(body, 'eprint')) ?? body.match(/arxiv(?:\.org\/(?:abs|pdf)\/|\s*:\s*|\s+preprint\s+arxiv\s*:\s*)(\d{4}\.\d{4,5})/i)?.[1] ?? null,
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

const CITE_COMMAND = /\\(?:[cC]ite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite|nocite)\*?\s*((?:\[[^\]]*\]\s*)*)\{([^}]*)\}/g

/** How often each key is cited in a LaTeX text, and whether `\nocite{*}` lists every entry. */
export function citedKeys(text, counts = new Map()) {
  let all = false
  for (const match of stripComments(String(text)).matchAll(CITE_COMMAND)) {
    for (const key of match[2].split(',').map(part => part.trim()).filter(Boolean)) {
      if (key === '*') all = true
      else counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return { counts, all }
}
