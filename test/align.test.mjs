import test from 'node:test'
import assert from 'node:assert/strict'
import { align, tokens, wordChanges } from '../shared/align.js'

test('tokens: words, commands, punctuation and white space', () => {
  assert.deepEqual(tokens('We~use \\textbf{x}.').map(token => token.text), ['We', '~', 'use', ' ', '\\textbf', '{', 'x', '}', '.'])
})

test('align: offsets survive different spacing and a dropped comment', () => {
  const source = 'We propose a method\n  that is fast. % really?\nIt works.'
  const shown = 'We propose a method that is fast. It works.'
  const map = align(source, shown)
  const at = source.indexOf('fast')
  assert.equal(shown.slice(map.toB(at, -1), map.toB(at + 4, 1)), 'fast')
  const back = shown.indexOf('It works')
  assert.equal(source.slice(map.toA(back, -1), map.toA(back + 8, 1)), 'It works')
  assert.ok(map.ratio > 0.7)
  // A position inside the dropped comment snaps to its edges.
  const inside = source.indexOf('really')
  assert.equal(shown.slice(map.toB(inside, -1)), 'It works.')
  assert.equal(align('abc def', 'abc def').ratio, 1)
})

test('align: identical text maps every offset to itself', () => {
  const text = 'Results in Table~\\ref{tab:main} improve by 3.2\\%.'
  const map = align(text, text)
  for (let offset = 0; offset <= text.length; offset += 1) {
    assert.equal(map.toB(offset, -1), offset)
    assert.equal(map.toB(offset, 1), offset)
  }
})

test('wordChanges: replacement, insertion and deletion', () => {
  const before = 'Our method is very fast and robust.'
  assert.deepEqual(wordChanges(before, 'Our method is fast and robust.'), [{ start: 14, end: 19, removed: 'very ', added: '' }])
  assert.deepEqual(wordChanges(before, 'Our method is extremely fast and robust.'), [{ start: 14, end: 18, removed: 'very', added: 'extremely' }])
  const added = wordChanges(before, 'Our method is very fast, simple and robust.')
  assert.equal(added.length, 1)
  assert.equal(added[0].removed, '')
  assert.equal(added[0].added.trim(), ', simple')
  assert.deepEqual(wordChanges(before, before), [])
})

test('wordChanges: neighbouring changed words are one change', () => {
  const changes = wordChanges('a quick brown fox', 'a slow red fox')
  assert.deepEqual(changes, [{ start: 2, end: 13, removed: 'quick brown', added: 'slow red' }])
})
