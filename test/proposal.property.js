import test from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { acceptHunk, hunks, rejectHunk } from '../shared/hunks.js'
import { applyLocalEdit } from '../shared/paper-collab.js'

// Short repeated lines and empty lines make the boundaries of a change ambiguous.
// Try different line endings for each collaborator, including at the end of a file.
const line = fc.oneof(
  fc.constantFrom('', '  ', '结果', '\\item', '$x_i$', '📝', '\\cite{sample}'),
  fc.string({ unit: 'grapheme', maxLength: 16 }).map(s => s.replace(/[\r\n]/g, '')),
)
const lines = fc.array(line, { minLength: 1, maxLength: 14 })
const ending = fc.constantFrom('\n', '\r\n', '\r')

test('proposal ranges reconstruct both files and isolate each accept or reject', () => {
  fc.assert(fc.property(lines, lines, ending, ending, (before, after, from, to) => {
    const base = before.join(from)
    const draft = after.join(to)
    let oldAt = 0
    let newAt = 0
    for (const h of hunks(base, draft)) {
      assert.ok(h.oldStart >= oldAt && h.newStart >= newAt)
      assert.deepEqual(before.slice(oldAt, h.oldStart), after.slice(newAt, h.newStart))
      assert.deepEqual(h.removed, before.slice(h.oldStart, h.oldEnd))
      assert.deepEqual(h.added, after.slice(h.newStart, h.newEnd))
      assert.notDeepEqual(h.removed, h.added)
      const accepted = [...before.slice(0, h.oldStart), ...h.added, ...before.slice(h.oldEnd)]
      const rejected = [...after.slice(0, h.newStart), ...h.removed, ...after.slice(h.newEnd)]
      assert.equal(acceptHunk(base, draft, h.index), accepted.join('\n'))
      assert.equal(rejectHunk(base, draft, h.index), rejected.join('\n'))
      oldAt = h.oldEnd
      newAt = h.newEnd
    }
    assert.deepEqual(before.slice(oldAt), after.slice(newAt))
  }), { numRuns: 300 })
})

test('merging edits to different sections preserves both changes in either order', () => {
  fc.assert(fc.property(lines, lines, lines, lines, ending, ending, (a, b, editA, editB, from, to) => {
    // Unique section labels keep identical text on opposite sides distinguishable.
    const render = (left, right, eol) => [
      ...left.map(s => 'A: ' + s), '\\section{Second}', ...right.map(s => 'B: ' + s),
    ].join(eol)
    const base = render(a, b, '\n')
    const first = render(editA, b, from)
    const second = render(a, editB, to)
    const expected = render(editA, editB, '\n')
    for (const merged of [applyLocalEdit(base, first, second), applyLocalEdit(base, second, first)]) {
      assert.equal(merged.ok, true)
      assert.equal(merged.text, expected)
    }
  }), { numRuns: 300 })
})
