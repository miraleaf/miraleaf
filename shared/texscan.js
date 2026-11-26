/**
 * Reading LaTeX commands with their arguments in time that grows with the
 * text, whatever the text is.
 *
 * A regular expression such as `\\cite\*?(?:\[[^\]]*\])*\{([^}]*)\}` reads on
 * to the end of the text at every command whose bracket or brace never
 * closes, and again to the same far bracket from every command before it: a
 * megabyte of `\cite[` takes minutes, and the server is one thread. Here the
 * places of the closing marks are listed once and looked up, and where the
 * arguments of a command lead is remembered per place, so that each stretch
 * of the text is read once. What is found is what the expression finds.
 *
 * Used by the server on its members' files (citations, bibliographies, token
 * checks of proposals, the experiment graph, response letters) and by the
 * same code in the browser.
 */

/** The first of an ascending list of numbers that is at or after `from`, or -1. */
export function firstFrom(list, from) {
  let low = 0
  let high = list.length
  while (low < high) { const middle = (low + high) >> 1; if (list[middle] < from) low = middle + 1; else high = middle }
  return low < list.length ? list[low] : -1
}

/** Where a character stands in a text, in order. */
export function placesOf(text, char) {
  const places = []
  for (let at = text.indexOf(char); at >= 0; at = text.indexOf(char, at + 1)) places.push(at)
  return places
}

/**
 * A reader of the commands of `text` that `head` matches and that go on with their arguments: `next(from)` is the first
 * one that starts at or after `from`, as { index, end, open, close, argument, match } — `[optional]` arguments, then
 * the `{argument}` from `open` to `close` — or null.
 *
 * `head`: an expression for the command up to where its arguments start (`/\\(?:cite|ref)\*?(?=[[{])/`; it starts
 * with the backslash and holds no other). `optional`: how many [ … ] may come first (default: any number).
 * `spaced`: white space may follow each ] (the head says whether it may follow the command). `filled`: the argument
 * may not be empty. `plain`: the argument holds no { (the expression's `\{([^{}]*)\}`). `line`: no argument holds a
 * line break. `trailing`: one [ … ] right after the argument belongs to the command.
 */
export function commandReader(text, head, { optional = Infinity, spaced = false, filled = false, plain = false, line = false, trailing = false } = {}) {
  const source = String(text)
  const pattern = new RegExp(head.source, head.flags.includes('g') ? head.flags : `${head.flags}g`)
  const places = {}
  const next = (char, from) => firstFrom(places[char] ??= placesOf(source, char), from)
  const broken = (from, to) => { if (!line) return false; const at = next('\n', from); return at >= 0 && at < to }
  /** The { … } that starts at `open`, or null. */
  const group = open => {
    const close = next('}', open + 1)
    if (close < 0 || (filled && close === open + 1) || broken(open, close)) return null
    if (plain) { const inner = next('{', open + 1); if (inner >= 0 && inner < close) return null }
    return { open, close }
  }
  // Where the arguments lead from a place, once per place and number of [ … ] still allowed: many commands may run on to one far bracket.
  const outcome = new Map()
  const landing = new Map()
  const from = (place, left) => {
    if (source[place] === '{') return group(place)
    const path = []
    let result = null
    for (;;) {
      const state = left === Infinity ? place : `${place}/${left}`
      if (outcome.has(state)) { result = outcome.get(state); break }
      path.push(state)
      if (source[place] === '{') { result = group(place); break }
      if (source[place] !== '[' || left <= 0) break
      const close = next(']', place + 1)
      if (close < 0 || broken(place, close)) break
      let after = close + 1
      if (spaced) {
        after = landing.get(close)
        if (after === undefined) { after = close + 1; while (after < source.length && /\s/.test(source[after])) after += 1; landing.set(close, after) }
      }
      place = after
      left -= 1
    }
    for (const state of path) outcome.set(state, result)
    return result
  }
  return start => {
    pattern.lastIndex = start
    for (let match; (match = pattern.exec(source));) {
      if (!match[0]) { pattern.lastIndex += 1; continue }
      const found = from(match.index + match[0].length, optional)
      if (!found) continue
      let end = found.close + 1
      if (trailing && source[end] === '[') { const close = next(']', end + 1); if (close >= 0 && !broken(end, close)) end = close + 1 }
      return { index: match.index, end, open: found.open, close: found.close, argument: source.slice(found.open + 1, found.close), match }
    }
    return null
  }
}

/** Every such command of `text`, in order and without overlap (see commandReader for `head` and the options). */
export function* commandsIn(text, head, options) {
  const next = commandReader(text, head, options)
  for (let command = next(0); command; command = next(command.end)) yield command
}

/** `text` with every such command replaced by `replacement` (a string, or a function of the command). */
export function replaceCommands(text, head, options, replacement) {
  const source = String(text)
  let out = ''
  let from = 0
  for (const command of commandsIn(source, head, options)) {
    out += source.slice(from, command.index) + (typeof replacement === 'function' ? replacement(command) : replacement)
    from = command.end
  }
  return out + source.slice(from)
}

/**
 * A reader of `open … close`, the shortest from each opening (an expression's `open[\s\S]*?close`; `filled`: at least
 * one character between them): `next(from)` is the first that starts at or after `from`, as { index, end }, or null.
 * The closings are listed once: an expression reads on to the end of the text from every opening that never closes.
 */
export function delimitedReader(text, open, close, { filled = false } = {}) {
  let closes = null
  return from => {
    const index = text.indexOf(open, from)
    if (index < 0) return null
    const stop = firstFrom(closes ??= placesOf(text, close), index + open.length + (filled ? 1 : 0))
    return stop < 0 ? null : { index, end: stop + close.length }
  }
}

/** A reader of inline math on one line, `$…$` with something in it (an expression's `\$[^$\n]+\$`). */
export function inlineMathReader(text) {
  let dollars = null
  let breaks = null
  return from => {
    dollars ??= placesOf(text, '$')
    for (let index = firstFrom(dollars, from); index >= 0;) {
      const stop = firstFrom(dollars, index + 1)
      if (stop < 0) return null
      const newline = firstFrom(breaks ??= placesOf(text, '\n'), index)
      if (stop > index + 1 && !(newline >= 0 && newline < stop)) return { index, end: stop + 1 }
      index = stop
    }
    return null
  }
}

/** A reader of `\begin{name}…\end{name}` for the environments `names` (an alternation, starred or not): { index, end, name, body }. */
export function environmentReader(text, names) {
  const begin = new RegExp(`\\\\begin\\{(${names})(\\*?)\\}`, 'g')
  const ends = new Map()
  return from => {
    begin.lastIndex = from
    for (let match; (match = begin.exec(text));) {
      const close = `\\end{${match[1]}${match[2]}}`
      if (!ends.has(close)) ends.set(close, placesOf(text, close))
      const stop = firstFrom(ends.get(close), match.index + match[0].length)
      if (stop >= 0) return { index: match.index, end: stop + close.length, name: match[1], body: text.slice(match.index + match[0].length, stop) }
    }
    return null
  }
}

/**
 * What an alternation of such readers finds, left to right and without overlap: at each place the first match of any
 * of them, an earlier reader before a later one where two start together. Each match carries `which` reader made it.
 */
export function* leftmost(readers) {
  const waiting = readers.map(() => undefined)
  for (let from = 0; ;) {
    let best = null
    for (let which = 0; which < readers.length; which += 1) {
      if (waiting[which] === undefined || (waiting[which] && waiting[which].index < from)) { const found = readers[which](from); waiting[which] = found && { ...found, which } }
      if (waiting[which] && (!best || waiting[which].index < best.index)) best = waiting[which]
    }
    if (!best) return
    yield best
    from = Math.max(best.end, from + 1)
  }
}
