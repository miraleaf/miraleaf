import { diffLines, splitLines } from './paper-collab.js'

/**
 * Group a line diff into hunks. Each hunk carries its range in both the
 * base (old) and the proposal (new) so it can be accepted or rejected alone.
 */
export function hunks(base, proposed, context = 2) {
  const lines = diffLines(base, proposed)
  const out = []
  let oldLine = 0
  let newLine = 0
  let current = null
  lines.forEach((line, index) => {
    if (line.kind === 'same') {
      if (current) { out.push(current); current = null }
      oldLine += 1
      newLine += 1
      return
    }
    if (!current) {
      const before = []
      for (let back = index - 1; back >= 0 && before.length < context && lines[back].kind === 'same'; back -= 1) before.unshift(lines[back].text)
      current = { oldStart: oldLine, oldEnd: oldLine, newStart: newLine, newEnd: newLine, removed: [], added: [], before, after: [] }
    }
    if (line.kind === 'del') { current.removed.push(line.text); oldLine += 1; current.oldEnd = oldLine }
    else { current.added.push(line.text); newLine += 1; current.newEnd = newLine }
  })
  if (current) out.push(current)
  // Trailing context for display.
  const baseLines = splitLines(base)
  for (const hunk of out) hunk.after = baseLines.slice(hunk.oldEnd, hunk.oldEnd + context)
  return out.map((hunk, index) => ({ index, ...hunk }))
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
