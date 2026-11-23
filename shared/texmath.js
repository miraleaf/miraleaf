import { readGroup, readTag, stripComments } from './texdoc.js'

/**
 * What a preamble defines for formulas that KaTeX cannot be told as a plain
 * macro, and the formula written out in terms it knows. No DOM and no KaTeX:
 * the Visual view (web/src/visual/engine.js) and the Word export
 * (shared/docx/math.js) both read formulas through this, so that the two
 * agree with each other and with TeX.
 */

const skipSpace = (source, at) => { let i = at; while (/\s/.test(source[i] ?? '')) i += 1; return i }
function bracket(source, at) {
  if (source[at] !== '[') return null
  let depth = 0
  for (let i = at; i < source.length; i += 1) { if (source[i] === '\\') { i += 1; continue } if (source[i] === '{') depth += 1; else if (source[i] === '}') depth -= 1; else if (source[i] === ']' && depth === 0) return [source.slice(at + 1, i), i + 1] }
  return null
}
/** One argument as TeX takes it: a braced group, a control sequence, or a single character. */
function argument(source, at) {
  const start = skipSpace(source, at)
  if (source[start] === '{') return readGroup(source, start)
  if (source[start] === '\\') { const name = source.slice(start).match(/^\\([a-zA-Z@]+|.)/); return name ? [name[0], start + name[0].length] : null }
  return start < source.length ? [source[start], start + 1] : null
}

/**
 * What a preamble defines that KaTeX cannot be told as a plain macro:
 * commands whose first argument has a default (`\newcommand{\x}[2][d]{…}`, xparse's `O{d}`),
 * starred operators (`\DeclareMathOperator*`), and paired delimiters (mathtools).
 * Returns `{ optional: { name: { args, default, body } }, paired: { name: [left, right] }, operators: { name: { star, body } } }`.
 */
export function specialMacros(preamble) {
  const source = stripComments(String(preamble ?? ''))
  const special = { optional: {}, paired: {}, operators: {} }
  for (const match of source.matchAll(/\\(?:(?:re|provide)?newcommand|DeclareRobustCommand)\*?\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*\[(\d)\]\s*(?=\[)/g)) {
    const fallback = bracket(source, match.index + match[0].length)
    const body = fallback && readGroup(source, skipSpace(source, fallback[1]))
    if (body) special.optional[match[1]] = { args: Number(match[2]), default: fallback[0], body: body[0] }
  }
  // xparse: \NewDocumentCommand{\x}{O{d} m}{…} — an optional first argument followed by mandatory ones.
  for (const match of source.matchAll(/\\(?:New|Renew|Provide|Declare)DocumentCommand\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*\{\s*(?:O\s*\{([^{}]*)\}|o)((?:\s*m)*)\s*\}\s*(?=\{)/g)) {
    const body = readGroup(source, match.index + match[0].length)
    if (body) special.optional[match[1]] = { args: 1 + match[3].replace(/\s/g, '').length, default: match[2] ?? '', body: body[0] }
  }
  for (const match of source.matchAll(/\\DeclareMathOperator(\*?)\s*\{?\s*\\([a-zA-Z]+)\s*\}?\s*(?=\{)/g)) {
    const body = readGroup(source, match.index + match[0].length)
    if (body) special.operators[match[2]] = { star: match[1] === '*', body: body[0] }
  }
  for (const match of source.matchAll(/\\DeclarePairedDelimiter\s*\{?\s*\\([a-zA-Z]+)\s*\}?\s*/g)) {
    const left = argument(source, match.index + match[0].length)
    const right = left && argument(source, left[1])
    if (right) special.paired[match[1]] = [left[0], right[0]]
  }
  return special
}

/** A call of a command with a default first argument, written out: `{ text, end }`, or null when the arguments are not there. */
export function expandOptional(definition, source, at) {
  let i = at
  const given = bracket(source, i)
  if (given) i = given[1]
  const values = [given ? given[0] : definition.default]
  for (let n = 1; n < definition.args; n += 1) {
    const value = argument(source, i)
    if (!value) return null
    values.push(value[0])
    i = value[1]
  }
  return { text: definition.body.replace(/#(\d)/g, (whole, index) => values[Number(index) - 1] ?? ''), end: i }
}

/** Every call of a special command in a formula, written out in terms KaTeX knows. */
export function expandSpecial(tex, special) {
  const names = [...Object.keys(special?.optional ?? {}), ...Object.keys(special?.paired ?? {})]
  if (!names.length) return tex
  const pattern = new RegExp(`\\\\(${names.join('|')})(?![a-zA-Z@])`)
  let out = ''
  let rest = tex
  for (let rounds = 0; rounds < 200; rounds += 1) {
    const match = pattern.exec(rest)
    if (!match) break
    out += rest.slice(0, match.index)
    let at = match.index + match[0].length
    const name = match[1]
    if (special.paired[name]) {
      const [left, right] = special.paired[name]
      const star = rest[at] === '*'
      if (star) at += 1
      const size = star ? null : bracket(rest, at)
      if (size) at = size[1]
      const inner = argument(rest, at)
      if (!inner) { out += match[0]; rest = rest.slice(match.index + match[0].length); continue }
      const [open, close] = star ? [`\\left${left}`, `\\right${right}`] : size && /^\\[a-zA-Z]+$/.test(size[0].trim()) ? [`${size[0].trim()}l${left}`, `${size[0].trim()}r${right}`] : [left, right]
      // What was written goes back in front of what is left to read, so that calls inside it are expanded too.
      rest = `${open} ${inner[0]} ${close}${rest.slice(inner[1])}`
      continue
    }
    const made = expandOptional(special.optional[name], rest, at)
    if (!made) { out += match[0]; rest = rest.slice(match.index + match[0].length); continue }
    rest = `${made.text}${rest.slice(made.end)}`
  }
  return out + rest
}

/** A row without its `\tag`s. */
export const withoutTags = tex => { let out = tex; for (let tag; (tag = readTag(out));) out = out.slice(0, tag.start) + out.slice(tag.end); return out }

export { readTag }
