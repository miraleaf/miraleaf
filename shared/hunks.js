import { diffOf, splitLines } from './paper-collab.js'

const TABLE = /^(?:table|wraptable|sidewaystable|SCtable|threeparttable|subtable|tabular[xy]?|longtable|supertabular|xltabular|tabu|longtabu|tblr|longtblr|NiceTabular)\*?$/
const LITERAL = /^(?:verbatim|Verbatim|lstlisting|minted|comment|filecontents)\*?$/

// 只标记配对的环境。外层 table 覆盖内部的 tabular，表题、排版和数据共同审阅。
function tableRanges(lines) {
  const tables = new Map()
  const stack = []
  let literal = null
  for (const [i, line] of lines.entries()) {
    if (!line.includes('\\')) continue
    for (const [token, command, name] of line.matchAll(/%|\\(?:[\\%]|(begin|end)\s*\{([\w*]+)\}|verb\*?([^a-zA-Z\s]).*?\3)/g)) {
      if (literal) {
        if (command === 'end' && name === literal) literal = null
        continue
      }
      if (token === '%') break
      if (command === 'begin' && LITERAL.test(name)) { literal = name; continue }
      if (!TABLE.test(name)) continue
      if (command === 'begin') stack.push({ name, start: i })
      else if (stack.at(-1)?.name === name) {
        const table = stack.pop()
        if (stack.length) continue
        // 独立 tabular 前紧邻的列距和行距也属于这张表。
        while (table.start && /^\s*\\(?:setlength\s*\{\\tabcolsep\}|renewcommand\s*\{\\arraystretch\})\s*\{[^{}]*\}\s*(?:%.*)?$/.test(lines[table.start - 1])) table.start--
        const source = lines.slice(table.start, i + 1).join('\n')
        const key = source.match(/\\label\s*\{([^{}]+)\}/)?.[0] ?? source
        tables.set(table.start, { end: i + 1, key })
      }
    }
  }
  return tables
}

// 先把每张表作为一个元素对齐，避免两张表共用的横线、行或环境标记串到一起。
// 优先对齐相同标签或原文，剩余的无标签表格按它们在正文中的位置匹配。
const anonymous = Symbol('table')
function units(lines, tables, anchors) {
  if (!tables.size) return lines
  const out = []
  for (let i = 0; i < lines.length;) {
    const table = tables.get(i)
    if (table) {
      out.push(anchors.get(table.key) ?? anonymous)
      i = table.end
    } else out.push(lines[i++])
  }
  return out
}

/** Each decision has a range in the base and in the proposal, in source lines. */
export function hunks(base, proposed, context = 2) {
  const a = splitLines(base)
  const b = splitLines(proposed)
  const oldTables = base?.includes('\\begin') ? tableRanges(a) : new Map()
  const newTables = proposed?.includes('\\begin') ? tableRanges(b) : new Map()
  const list = changes(a, b, context, oldTables, newTables)
  return list.flatMap(hunk => hunk.table ? [hunk] : paragraphHunks(hunk)).map((hunk, index) => ({ index, ...hunk }))
}

// 定位文本和显示差异时仍按实际改动的行处理。只有审阅决策需要合并表格。
export function lineHunks(base, proposed, context = 2) {
  return changes(splitLines(base), splitLines(proposed), context)
}

const onlySpacing = hunk => hunk.removed.every(line => !line.trim()) && hunk.added.every(line => !line.trim())

function changes(a, b, context, oldTables = new Map(), newTables = new Map()) {
  const oldKeys = new Set(Array.from(oldTables.values(), table => table.key))
  const anchors = new Map()
  for (const { key } of newTables.values()) if (oldKeys.has(key)) anchors.set(key, Symbol())
  const diff = diffOf(units(a, oldTables, anchors), units(b, newTables, anchors))
  const out = []
  let i = 0, j = 0
  function emit(oldStart, oldEnd, newStart, newEnd, table = false) {
    // 保留首末改动之间的完整内容，接受时一次合并，拒绝时一次还原。
    while (oldStart < oldEnd && newStart < newEnd && a[oldStart] === b[newStart]) { oldStart++; newStart++ }
    while (oldEnd > oldStart && newEnd > newStart && a[oldEnd - 1] === b[newEnd - 1]) { oldEnd--; newEnd-- }
    if (oldStart === oldEnd && newStart === newEnd) return
    const hunk = { oldStart, oldEnd, newStart, newEnd, removed: a.slice(oldStart, oldEnd), added: b.slice(newStart, newEnd) }
    if (table) hunk.table = true
    const last = out.at(-1)
    // 整表增删前后附带的空行不单独要求确认。
    if (last && last.oldEnd === oldStart && last.newEnd === newStart &&
        ((last.table && !table && onlySpacing(hunk)) || (table && !last.table && onlySpacing(last)))) {
      last.table = true
      last.oldEnd = oldEnd
      last.newEnd = newEnd
      last.removed = last.removed.concat(hunk.removed)
      last.added = last.added.concat(hunk.added)
      return
    }
    hunk.before = a.slice(Math.max(last?.oldEnd ?? 0, oldStart - context), oldStart)
    out.push(hunk)
  }
  for (let k = 0; k < diff.length;) {
    const { kind, text } = diff[k]
    if (typeof text === 'symbol') {
      const oldEnd = kind === 'add' ? i : oldTables.get(i).end
      const newEnd = kind === 'del' ? j : newTables.get(j).end
      emit(i, oldEnd, j, newEnd, true)
      i = oldEnd
      j = newEnd
      k++
    } else if (kind === 'same') {
      i++; j++; k++
    } else {
      const oldStart = i, newStart = j
      while (k < diff.length && diff[k].kind !== 'same' && typeof diff[k].text === 'string') {
        if (diff[k++].kind === 'del') i++
        else j++
      }
      emit(oldStart, i, newStart, j)
    }
  }
  for (const hunk of out) hunk.after = a.slice(hunk.oldEnd, hunk.oldEnd + context)
  return out
}

// 表内各处改动共用一个审阅索引，标记和重叠检查只涉及真正改动的行。
export function reviewParts(hunk) {
  if (!hunk.table || !hunk.removed.length || !hunk.added.length) return [hunk]
  const parts = changes(hunk.removed, hunk.added, 0)
  if (parts.length <= 1) return [hunk]
  let from = 0
  for (const part of parts) {
    part.before = hunk.removed.slice(from, part.oldStart)
    from = part.oldEnd
    part.index = hunk.index
    part.oldStart += hunk.oldStart
    part.oldEnd += hunk.oldStart
    part.newStart += hunk.newStart
    part.newEnd += hunk.newStart
  }
  parts[0].before = hunk.before
  parts.at(-1).after = hunk.after
  return parts
}

/** The base text with only hunk `index` applied. */
export function acceptHunk(base, proposed, index) {
  const hunk = hunks(base, proposed)[index]
  if (!hunk) throw new Error('hunk not found')
  const lines = splitLines(base)
  lines.splice(hunk.oldStart, hunk.oldEnd - hunk.oldStart, ...hunk.added)
  return lines.join('\n')
}

/** The proposal with hunk `index` reverted to the base text. */
export function rejectHunk(base, proposed, index) {
  const hunk = hunks(base, proposed)[index]
  if (!hunk) throw new Error('hunk not found')
  const lines = splitLines(proposed)
  lines.splice(hunk.newStart, hunk.newEnd - hunk.newStart, ...hunk.removed)
  return lines.join('\n')
}

// 连续新增或删除的段落之间没有相同的行，普通行差异会把它们合为一项。
// 把空行留给相邻的段落，保留原始偏移，避免从表格、公式或列表中间拆开。
function paragraphHunks(hunk) {
  if (hunk.removed.length && hunk.added.length) return [hunk]
  const adding = hunk.added.length > 0
  const lines = adding ? hunk.added : hunk.removed
  if (lines.length < 3 || lines.some(line => /\\(?:begin|end)\s*\{/.test(line))) return [hunk]
  const pieces = []
  let from = 0
  const leading = !lines[0].trim()
  const part = end => {
    const slice = lines.slice(from, end)
    pieces.push(adding
      ? { ...hunk, newStart: hunk.newStart + from, newEnd: hunk.newStart + end, added: slice }
      : { ...hunk, oldStart: hunk.oldStart + from, oldEnd: hunk.oldStart + end, removed: slice })
    from = end
  }
  let gap = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].trim()) {
      if (gap < 0) gap = i
    } else {
      if (gap > from) part(leading ? gap : i)
      gap = -1
    }
  }
  if (from === 0) return [hunk]
  part(lines.length)
  return pieces
}
