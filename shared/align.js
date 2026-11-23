/**
 * Token alignment between two versions of a text. Used by the Visual view to
 * map a position in the LaTeX source to the page's own serialisation of a
 * block (which may differ in spacing, comments and quote characters) and back,
 * and to show an edit proposal word by word.
 */

// Chinese, Japanese and Korean are written without spaces: there each character is a token, so a changed word does not mark its whole sentence.
const TOKEN = /\s+|\\[a-zA-Z@]+\*?|\\.|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}])+|[^\s\p{L}\p{N}]/gu

/** Words (single characters in CJK text), commands, single punctuation marks and runs of white space, with their offsets. A run of white space equals any other. */
export function tokens(text) {
  const out = []
  for (const match of text.matchAll(TOKEN)) {
    const value = match[0]
    out.push({ text: value, key: /^\s/.test(value) ? ' ' : value, start: match.index, end: match.index + value.length })
  }
  return out
}

/**
 * Longest-common-subsequence diff of two token lists, as runs:
 * `{ kind: 'same' | 'change', a: [from, to], b: [from, to] }` in token indexes.
 */
function runs(a, b) {
  let head = 0
  while (head < a.length && head < b.length && a[head].key === b[head].key) head += 1
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail].key === b[b.length - 1 - tail].key) tail += 1
  const n = a.length - head - tail
  const m = b.length - head - tail
  const out = []
  if (head) out.push({ kind: 'same', a: [0, head], b: [0, head] })
  if (n || m) {
    if (!n || !m || n * m > 6_000_000) out.push({ kind: 'change', a: [head, head + n], b: [head, head + m] })
    else {
      const width = m + 1
      const table = new Uint32Array((n + 1) * width)
      for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
          table[i * width + j] = a[head + i].key === b[head + j].key ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
        }
      }
      let i = 0
      let j = 0
      let open = null
      const push = (kind, ai, bi) => {
        if (open?.kind !== kind) { open = { kind, a: [head + ai, head + ai], b: [head + bi, head + bi] }; out.push(open) }
        return open
      }
      while (i < n || j < m) {
        if (i < n && j < m && a[head + i].key === b[head + j].key) { const run = push('same', i, j); i += 1; j += 1; run.a[1] = head + i; run.b[1] = head + j }
        else if (j < m && (i === n || table[i * width + j + 1] >= table[(i + 1) * width + j])) { const run = push('change', i, j); j += 1; run.b[1] = head + j }
        else { const run = push('change', i, j); i += 1; run.a[1] = head + i }
      }
    }
  }
  if (tail) out.push({ kind: 'same', a: [a.length - tail, a.length], b: [b.length - tail, b.length] })
  return out
}

const startOf = (list, index, length) => index < list.length ? list[index].start : length
const spanOf = (list, [from, to], length) => from === to ? [startOf(list, from, length), startOf(list, from, length)] : [list[from].start, list[to - 1].end]

/**
 * Align `a` with `b`. `toB(offset, bias)` and `toA(offset, bias)` translate a
 * character offset; inside a stretch the two texts do not share, a start
 * (`bias < 0`) snaps to its beginning and an end (`bias > 0`) to its end.
 * `ratio` is the share of `a`'s tokens found in `b` (1 = same text).
 */
export function align(a, b) {
  const ta = tokens(a)
  const tb = tokens(b)
  const list = runs(ta, tb).map(run => ({ kind: run.kind, ta: run.a, tb: run.b, a: spanOf(ta, run.a, a.length), b: spanOf(tb, run.b, b.length) }))
  const shared = list.filter(run => run.kind === 'same').reduce((sum, run) => sum + run.ta[1] - run.ta[0], 0)
  const translate = (side, other, from, to, total) => (offset, bias = -1) => {
    if (offset <= 0) return 0
    for (const run of list) {
      const [start, end] = run[side]
      // A stretch only the other text has holds none of our positions.
      if (start === end || offset > end || (offset === end && bias < 0)) continue
      if (offset < start) return run[other][0]
      if (run.kind !== 'same') return bias < 0 ? run[other][0] : run[other][1]
      // Same tokens: find the token and keep the offset inside it (white space runs may differ in length).
      for (let index = 0; index < run[`t${side}`][1] - run[`t${side}`][0]; index += 1) {
        const mine = from[run[`t${side}`][0] + index]
        if (offset > mine.end || (offset === mine.end && bias < 0)) continue
        const theirs = to[run[`t${other}`][0] + index]
        if (offset <= mine.start) return theirs.start
        return mine.key === ' ' ? (bias < 0 ? theirs.start : theirs.end) : Math.min(theirs.end, theirs.start + offset - mine.start)
      }
      return run[other][1]
    }
    return total
  }
  return {
    ratio: ta.length ? shared / ta.length : 1,
    toB: translate('a', 'b', ta, tb, b.length),
    toA: translate('b', 'a', tb, ta, a.length),
  }
}

/**
 * The changes that turn `before` into `after`, word by word:
 * `{ start, end, removed, added }` with offsets in `before`. White space
 * around a change is left alone, and changes separated only by white space
 * are one change.
 */
export function wordChanges(before, after) {
  const ta = tokens(before)
  const tb = tokens(after)
  const list = runs(ta, tb)
  const merged = []
  for (const run of list) {
    const last = merged[merged.length - 1]
    const blank = run.kind === 'same' && ta.slice(run.a[0], run.a[1]).every(token => token.key === ' ')
    if (last && last.kind === 'change' && (run.kind === 'change' || (blank && run !== list[list.length - 1]))) { last.a[1] = run.a[1]; last.b[1] = run.b[1] }
    else merged.push({ kind: run.kind, a: [...run.a], b: [...run.b] })
  }
  const out = []
  for (const run of merged) {
    if (run.kind !== 'change') continue
    const a = [...run.a]
    const b = [...run.b]
    // Drop white space at both ends of a change when both sides have it.
    while (a[0] < a[1] && b[0] < b[1] && ta[a[0]].key === ' ' && tb[b[0]].key === ' ') { a[0] += 1; b[0] += 1 }
    while (a[1] > a[0] && b[1] > b[0] && ta[a[1] - 1].key === ' ' && tb[b[1] - 1].key === ' ') { a[1] -= 1; b[1] -= 1 }
    const [start, end] = spanOf(ta, a, before.length)
    const [from, to] = spanOf(tb, b, after.length)
    if (start === end && from === to) continue
    out.push({ start, end, removed: before.slice(start, end), added: after.slice(from, to) })
  }
  return out
}
