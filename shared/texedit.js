/**
 * Source edits behind in-place editing on the Visual page, as pure functions:
 * comments kept through an edit made where they are not shown, formatting
 * taken off a stretch of source, and a block of cells pasted into a tabular
 * that grows to hold it. Shared by the browser and the tests.
 */
import { align, tokens } from './align.js'
import { lineHunks, reviewParts } from './hunks.js'
import { parseInline, parseTabular, readGroup, stripComment, tabularCells } from './texdoc.js'

/* ------------------------------- comments ------------------------------ */

/**
 * The comments of `original` put back into `edited`: the same stretch of
 * source after an edit made on the page, which shows no comments. A comment
 * on a line of its own stays between the same words, on a line of its own; a
 * comment at the end of a line stays behind the same word, and the line still
 * ends after it (a comment swallows the rest of its line). None is dropped:
 * where the words around a comment were deleted, it stays where they were.
 */
export function keepComments(original, edited) {
  const comments = []
  let plain = ''
  let any = false
  for (const line of original.split('\n')) {
    const code = stripComment(line)
    if (code.length === line.length) { plain += (any ? '\n' : '') + line; any = true; continue }
    const text = line.slice(code.length)
    if (!code.trim()) { comments.push({ at: plain.length, top: !any, own: true, text, indent: code }); continue }
    const kept = code.replace(/[ \t]+$/, '')
    plain += (any ? '\n' : '') + kept
    any = true
    // "word%" joins the line to the next without a space: the comment stays glued to its word.
    comments.push({ at: plain.length, own: false, text, glued: kept.length === code.length })
  }
  if (!comments.length) return edited
  const map = align(plain, edited)
  // Where each comment goes: behind the word it followed (the end of the last word that is still there).
  const places = comments.map(comment => {
    let at = comment.top ? 0 : Math.min(edited.length, map.toB(comment.at, 1))
    while (at > 0 && /\s/.test(edited[at - 1])) at -= 1
    return at
  })
  let out = edited
  // Last comment first: what is put in does not move the places of those before it.
  for (let index = comments.length - 1; index >= 0; index -= 1) {
    const comment = comments[index]
    const at = places[index]
    const head = out.slice(0, at)
    const rest = out.slice(at).replace(/^[ \t]+/, '')
    const ends = rest === '' || rest[0] === '\n'
    if (at === 0) out = `${comment.own ? comment.indent : ''}${comment.text}\n${rest.replace(/^\n/, '')}`
    else if (comment.own) out = `${head}\n${comment.indent}${comment.text}${ends ? '' : '\n'}${rest}`
    else out = `${head}${comment.glued ? '' : ' '}${comment.text}${ends ? '' : '\n'}${rest}`
  }
  return out
}

/* ------------------------------ formatting ----------------------------- */

const SHAPE = new Set(['textbf', 'textit', 'emph', 'texttt', 'textsc', 'underline', 'uline', 'textrm', 'textsf', 'textmd', 'textup', 'textsl', 'textnormal'])
const SWITCH = new Set(['bf', 'bfseries', 'it', 'itshape', 'em', 'tt', 'ttfamily', 'sc', 'scshape', 'rm', 'rmfamily', 'sf', 'sffamily', 'sl', 'slshape', 'upshape', 'mdseries', 'normalfont',
  'tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge'])
const COLOUR = new Set(['textcolor', 'colorbox'])
const escapeText = value => value.replace(/\u00a0/g, '~').replace(/([%&#$_{}])/g, '\\$1')

/** True for a command that only sets how text looks: a font, a size or a colour. */
export const isFormatting = name => SHAPE.has(name) || SWITCH.has(name) || COLOUR.has(name) || name === 'color'

/**
 * `source` without its formatting: \textbf{…}, \emph{…}, {\bf …}, {\large …},
 * \textcolor{red}{…}, {\color{red} …} and their kin give way to what they hold.
 * Formulas, citations, references, footnotes and every other command are
 * left exactly as written.
 */
export function stripFormatting(source, macros = {}) {
  const walk = nodes => {
    let out = ''
    let dropped = false
    let eat = false   // a colour was dropped: the space behind it goes too, where it would double one
    for (const node of nodes) {
      const spaced = eat && (!out || /\s$/.test(out))
      eat = false
      if (node.t === 'text') out += escapeText(spaced ? node.v.replace(/^[ \t]+/, '') : node.v)
      else if (node.t === 'group') {
        const inner = walk(node.children)
        // Braces that only fenced in a switch go with it; any other group stays a group.
        out += inner.dropped ? inner.text : `{${inner.text}}`
      } else if (node.t === 'cmd') {
        const required = node.args.filter(arg => !arg.optional)
        if (macros[node.name]) out += node.raw
        else if (SHAPE.has(node.name) && required.length === 1) out += stripFormatting(required[0].value, macros)
        else if (COLOUR.has(node.name) && required.length === 2) out += stripFormatting(required[1].value, macros)
        else if (node.name === 'color' && required.length >= 1) { dropped = true; eat = true; if (required.length > 1) out += required.slice(1).map(arg => `{${arg.value}}`).join('') }
        else if (SWITCH.has(node.name) && !node.args.length) dropped = true
        else out += node.raw
      } else out += node.raw
    }
    return { text: out, dropped }
  }
  return walk(parseInline(source, macros)).text
}

/* --------------------------------- tables ------------------------------ */

function bracketEnd(source, from) {
  if (source[from] !== '[') return from
  const close = source.indexOf(']', from)
  return close < 0 ? from : close + 1
}

/** The column specification of the first tabular in `source`: { start, end } of what stands between its braces. */
function specRange(source) {
  const begin = source.match(/\\begin\{(tabular\*?|tabularx|tabulary|array)\}/)
  if (!begin) return null
  let at = begin.index + begin[0].length
  if (begin[1] !== 'tabular' && begin[1] !== 'array') { const width = readGroup(source, at); if (width) at = width[1] }
  at = bracketEnd(source, at)
  const spec = readGroup(source, at)
  return spec ? { start: at + 1, end: spec[1] - 1 } : null
}

/**
 * A column specification with `extra` more columns like its last one: `lcc` → `lccc`,
 * `|l|c|` → `|l|c|c|`, `l>{\bfseries}r@{}` → `l>{\bfseries}r>{\bfseries}r@{}`.
 */
export function growSpec(spec, extra) {
  const tokens = []
  for (let i = 0; i < spec.length; i += 1) {
    const c = spec[i]
    if (/\s/.test(c)) continue
    let end = i + 1
    let kind = 'other'
    if ('lcr'.includes(c)) kind = 'col'
    else if (/[a-zA-Z]/.test(c)) {
      kind = 'col'
      end = bracketEnd(spec, end)
      for (let group; spec[end] === '{' && (group = readGroup(spec, end));) end = group[1]
    } else if (c === '|') kind = 'bar'
    else if (c === '>' || c === '<' || c === '@' || c === '!') {
      kind = c
      const group = spec[end] === '{' ? readGroup(spec, end) : null
      if (group) end = group[1]
    } else if (c === '*') {
      kind = 'star'
      const count = readGroup(spec, end)
      const inner = count && readGroup(spec, count[1])
      if (inner) end = inner[1]
    }
    tokens.push({ kind, start: i, end })
    i = end - 1
  }
  let last = -1
  tokens.forEach((token, index) => { if (token.kind === 'col' || token.kind === 'star') last = index })
  // No column to copy, or columns written as a repetition: plain centred columns at the end.
  if (last < 0 || tokens[last].kind === 'star') return spec + 'c'.repeat(extra)
  let first = last
  while (first > 0 && tokens[first - 1].kind === '>') first -= 1
  let end = last
  while (tokens[end + 1]?.kind === '<') end += 1
  let bars = end
  while (tokens[bars + 1]?.kind === 'bar') bars += 1
  const unit = spec.slice(tokens[first].start, tokens[end].end) + (bars > end ? spec.slice(tokens[end + 1].start, tokens[bars].end) : '')
  const at = tokens[bars].end
  return spec.slice(0, at) + unit.repeat(extra) + spec.slice(at)
}

/**
 * Paste a block of cell sources into the first tabular of `source`, its
 * top-left value in the cell that starts at grid column `at.column` of row
 * `at.row` (rows as `parseTabular` counts them). The block overwrites the
 * cells it covers; where the table ends before the block does, the table
 * grows: columns like the last one are added to the specification and to
 * every row (a \multicolumn that spans the whole table is widened, as is a
 * \cline or \cmidrule that runs from the first column to the last), and rows
 * are added below the last row the block can use — a row whose cell is merged
 * across the block's left edge, or over several of its columns, is not written
 * into, and the new rows go in above it.
 *
 * Returns `{ source, rows, columns, top, left, bottom, right }` (rows and
 * columns added; the block's place in the grid), or null when the table
 * cannot be read or the cell it starts in is a merged one.
 */
export function pasteCells(source, at, values) {
  const where = tabularCells(source)
  const table = parseTabular(source)
  const spec = specRange(source)
  if (!where || !table || !spec || !values.length || !values[0].length) return null
  const rows = table.rows.map((row, index) => {
    let column = 0
    const cells = row.cells.map((cell, cellIndex) => {
      const item = { from: column, to: column + cell.colspan - 1, span: cell.colspan, at: where.rows[index].cells[cellIndex] }
      column += cell.colspan
      return item
    })
    return { cells, width: column, at: where.rows[index] }
  })
  const total = Math.max(table.columns.length, ...rows.map(row => row.width))
  const usable = row => Boolean(row) && !row.cells.some(cell => (cell.from < at.column && cell.to >= at.column) || (cell.from >= at.column && cell.span > 1))
  if (!usable(rows[at.row]) || !rows[at.row].cells.some(cell => cell.from === at.column)) return null
  let room = 0
  while (room < values.length && usable(rows[at.row + room])) room += 1

  // What every row the block writes into gets: values over its cells, the rest as new cells behind them.
  const fills = new Map()
  let widest = total
  for (let r = 0; r < room; r += 1) {
    const row = rows[at.row + r]
    const targets = row.cells.filter(cell => cell.from >= at.column)
    const over = values[r].slice(0, targets.length).map((value, index) => ({ cell: targets[index], value }))
    const behind = [...Array(Math.max(0, at.column - row.width)).fill(''), ...values[r].slice(targets.length)]
    fills.set(row, { over, behind })
    widest = Math.max(widest, row.width + behind.length)
  }
  const fresh = values.slice(room).map(row => [...Array(at.column).fill(''), ...row])
  for (const row of fresh) widest = Math.max(widest, row.length)
  const extra = widest - total

  const edits = []
  let order = 0
  const edit = (start, end, text) => edits.push({ start, end, text, order: order += 1 })
  if (extra > 0) {
    edit(spec.start, spec.end, growSpec(source.slice(spec.start, spec.end), extra))
    // A rule drawn from the first column to the last still reaches the last.
    const body = source.slice(where.bodyStart, where.bodyEnd)
    for (const match of body.matchAll(/\\(?:cline|cmidrule\s*(?:\([lr]+\))?)\s*\{1-(\d+)\}/g)) {
      if (Number(match[1]) !== total) continue
      const end = where.bodyStart + match.index + match[0].length - 1
      edit(end - match[1].length, end, String(widest))
    }
  }
  for (const row of rows) {
    const fill = fills.get(row)
    for (const item of fill?.over ?? []) edit(item.cell.at.start, item.cell.at.end, item.value)
    const behind = [...(fill?.behind ?? [])]
    // Rows that reached the last column keep reaching it; a short row stays short.
    if (row.width === total || behind.length) while (row.width + behind.length < widest) behind.push('')
    if (!behind.length) continue
    const whole = !fill && row.cells.length === 1 && row.cells[0].span === total && total > 1
    const multi = whole ? source.slice(row.cells[0].at.outerStart).match(/^\\multicolumn\s*\{(\d+)\}/) : null
    if (multi) edit(row.cells[0].at.outerStart + multi[0].length - 1 - multi[1].length, row.cells[0].at.outerStart + multi[0].length - 1, String(widest))
    else edit(row.at.end, row.at.end, behind.map(value => value ? ` & ${value}` : ' &').join(''))
  }
  if (fresh.length) {
    const above = rows[at.row + room - 1].at
    // The end of the row above: its \\ (after a comment, perhaps), with the space it asks for.
    let cursor = above.end
    for (;;) {
      const skip = source.slice(cursor, where.bodyEnd).match(/^(?:\s+|%[^\n]*\n?)/)
      if (!skip) break
      cursor += skip[0].length
    }
    const ending = source.slice(cursor, where.bodyEnd).match(/^\\\\\*?(?:[ \t]*\[[^\]]*\])?/)
    const lineStart = source.lastIndexOf('\n', above.start) + 1
    const indent = source.slice(lineStart).match(/^[ \t]*/)[0]
    const rowText = cells => cells.reduce((text, value, index) => index === 0 ? value : `${text}${text ? ' ' : ''}&${value ? ` ${value}` : ''}`, '')
    const lines = fresh.map(row => { while (row.length < widest) row.push(''); return `\n${indent}${rowText(row)} \\\\` }).join('')
    // A comment behind the \\ belongs to the row above: the new rows start after its line.
    const after = ending ? cursor + ending[0].length + (source.slice(cursor + ending[0].length, where.bodyEnd).match(/^[ \t]*%[^\n]*/)?.[0].length ?? 0) : -1
    if (ending) edit(after, after, lines)
    else edit(above.end, above.end, ` \\\\${lines}`)
  }
  let out = source
  for (const item of edits.sort((a, b) => b.start - a.start || b.order - a.order)) out = out.slice(0, item.start) + item.text + out.slice(item.end)
  const last = values[values.length - 1]
  return { source: out, rows: fresh.length, columns: Math.max(0, extra), top: at.row, left: at.column, bottom: at.row + values.length - 1, right: at.column + last.length - 1 }
}

/* ------------------------------ suggestions ---------------------------- */

/**
 * Where the stretch `start`–`end` of `base` is in `proposed`, given the line
 * hunks between the two (`shared/hunks.js`): `[start, end]` in `proposed`.
 * The lines of the stretch and the changed lines that touch them are aligned
 * word by word; what the suggestion wrote in front of the stretch or behind
 * it, up to the nearest empty line, belongs to it (words added at the start
 * or the end of a paragraph), a paragraph added next to it does not.
 */
export function rangeThrough(base, proposed, decisions, start, end) {
  // 表格一次审阅，但重新编辑某个单元格时只对齐它所在的改动。
  const hunks = decisions.flatMap(reviewParts)
  const starts = text => { const out = [0]; for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) out.push(at + 1); return out }
  const from = starts(base)
  const to = starts(proposed)
  const lineOf = offset => { let line = 0; while (line + 1 < from.length && from[line + 1] <= offset) line += 1; return line }
  let a0 = lineOf(start)
  let a1 = lineOf(Math.max(start, end)) + 1
  for (let grown = true; grown;) {
    grown = false
    for (const hunk of hunks) {
      if (hunk.oldStart <= a1 && hunk.oldEnd >= a0 && (hunk.oldStart < a0 || hunk.oldEnd > a1)) { a0 = Math.min(a0, hunk.oldStart); a1 = Math.max(a1, hunk.oldEnd); grown = true }
    }
  }
  const delta = hunk => (hunk.newEnd - hunk.newStart) - (hunk.oldEnd - hunk.oldStart)
  const b0 = a0 + hunks.filter(hunk => hunk.oldEnd < a0).reduce((sum, hunk) => sum + delta(hunk), 0)
  const b1 = a1 + hunks.filter(hunk => hunk.oldEnd <= a1).reduce((sum, hunk) => sum + delta(hunk), 0)
  const at = (list, line, text) => line < list.length ? list[line] : text.length
  const a = base.slice(at(from, a0, base), at(from, a1, base))
  const b = proposed.slice(at(to, b0, proposed), at(to, b1, proposed))
  const origin = at(to, b0, proposed)
  const first = start - at(from, a0, base)
  const last = end - at(from, a0, base)
  if (a === b) return [origin + first, origin + last]
  // A mark at both ends: the first and the last word are then found like any other.
  const mark = '\u0001\n'
  const map = align(`${mark}${a}\n\u0001`, `${mark}${b}\n\u0001`)
  const toB = (offset, bias) => Math.max(0, Math.min(b.length, map.toB(offset + mark.length, bias) - mark.length))
  const words = tokens(a).filter(token => token.key !== ' ')
  const before = words.filter(token => token.end <= first).pop()
  const after = words.find(token => token.start >= last)
  let head = toB(first, -1)
  const low = before ? toB(before.end, 1) : 0
  if (low < head) {
    const front = b.slice(low, head)
    const gaps = [...front.matchAll(/\n[ \t]*\n/g)]
    const gap = gaps[gaps.length - 1]
    let at0 = gap ? low + gap.index + gap[0].length : low
    while (at0 < head && /\s/.test(b[at0])) at0 += 1
    head = at0
  }
  let tail = toB(last, 1)
  const high = after ? toB(after.start, -1) : b.length
  if (high > tail) {
    const back = b.slice(tail, high)
    const gap = back.search(/\n[ \t]*\n/)
    let at1 = gap >= 0 ? tail + gap : high
    while (at1 > tail && /\s/.test(b[at1 - 1])) at1 -= 1
    tail = at1
  }
  return [origin + head, origin + Math.max(head, tail)]
}

/* ------------------------- a page behind its files --------------------- */

/**
 * Where the stretch `start`–`end` of `before` stands in `after`, when the text
 * around it changed and the stretch itself did not: `[start, end]` in `after`.
 * Null when a change reaches into the stretch, or when changes on both sides
 * of it touch the lines it is on: only a place that is certain is returned
 * (text added right at one of its ends is not part of it). The Visual page uses it while it shows older
 * text than the files hold (it is not drawn again under a block that is being
 * typed in): the block is then written where the files have it now.
 */
export function movedRange(before, after, start, end) {
  if (typeof before !== 'string' || typeof after !== 'string' || !(start >= 0 && end >= start && end <= before.length)) return null
  if (before === after) return [start, end]
  const delta = after.length - before.length
  const limit = Math.min(before.length, after.length)
  let head = 0
  while (head < limit && before.charCodeAt(head) === after.charCodeAt(head)) head += 1
  let tail = 0
  while (tail < limit - head && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail += 1
  // Everything that changed is behind the stretch, or in front of it.
  if (end <= head) return [start, end]
  if (start >= before.length - tail) return [start + delta, end + delta]
  // Changes on both sides of it: line by line, between the first changed line and the last.
  const from = before.lastIndexOf('\n', head - 1) + 1
  const cut = before.indexOf('\n', before.length - tail)
  const to = cut < 0 ? before.length : cut + 1
  if (start < from || end > to) return null
  const a = before.slice(from, to)
  const b = after.slice(from, to + delta)
  if (a.includes('\r') || b.includes('\r')) return null
  const starts = text => { const out = [0]; for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) out.push(at + 1); return out }
  const [linesA, linesB] = [starts(a), starts(b)]
  const lineOf = offset => { let line = 0; while (line + 1 < linesA.length && linesA[line + 1] <= offset) line += 1; return line }
  const first = lineOf(start - from)
  const last = lineOf(Math.max(start, end - 1) - from) + 1
  let shift = 0
  for (const hunk of lineHunks(a, b, 0)) {
    if (hunk.oldEnd <= first) shift += (hunk.newEnd - hunk.newStart) - (hunk.oldEnd - hunk.oldStart)
    else if (hunk.oldStart < last) return null
  }
  if (first + shift < 0 || first + shift >= linesB.length) return null
  const moved = from + linesB[first + shift] + (start - from - linesA[first])
  return after.slice(moved, moved + end - start) === before.slice(start, end) ? [moved, moved + end - start] : null
}
