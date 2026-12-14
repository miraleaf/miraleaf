import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptHunk, hunks, rejectHunk } from '../shared/hunks.js'
import { labelMap, outline, parseLatexLog, proseNumbers } from '../shared/latex.js'
import { applyTextChange } from '../lib/collab.mjs'
import * as Y from 'yjs'

test('hunks split a proposal and can be accepted or rejected independently', () => {
  const base = 'a\nb\nc\nd\ne\nf\ng'
  const proposed = 'a\nB\nc\nd\ne\nF\ng'
  const list = hunks(base, proposed)
  assert.equal(list.length, 2)
  assert.deepEqual(list[0].removed, ['b'])
  assert.deepEqual(list[0].added, ['B'])
  assert.equal(acceptHunk(base, proposed, 1), 'a\nb\nc\nd\ne\nF\ng')
  assert.equal(rejectHunk(base, proposed, 0), 'a\nb\nc\nd\ne\nF\ng')
})

test('log parser locates file:line errors and attributes warnings to the file stack', () => {
  const log = [
    '(./main.tex',
    '(./sections/intro.tex',
    './sections/intro.tex:12: Undefined control sequence.',
    'l.12 Some \\foo',
    '',
    'LaTeX Warning: Reference `fig:x\' on page 1 undefined on input line 14.',
    ')',
    'Overfull \\hbox (3.2pt too wide) in paragraph at lines 30--31',
    ')',
  ].join('\n')
  const issues = parseLatexLog(log)
  assert.deepEqual(issues[0], { level: 'error', file: 'sections/intro.tex', line: 12, message: 'Undefined control sequence. — Some \\foo' })
  const warning = issues.find(issue => issue.level === 'warning')
  assert.equal(warning.file, 'sections/intro.tex')
  assert.equal(warning.line, 14)
  const box = issues.find(issue => issue.level === 'typesetting')
  assert.equal(box.file, 'main.tex')
  assert.equal(box.line, 30)
})

test('outline, label map, prose numbers', () => {
  const tex = '\\begin{document}\n\\section{Intro}\\label{sec:i}\nText with $x^2$ and \\cite{a}.\n\n\\begin{table}\n\\begin{tabular}{ll}\nA & B \\\\\n1 & 2 \\\\\n\\end{tabular}\n\\caption{Cap}\\label{tab:t}\n\\end{table}\n\\end{document}'
  assert.deepEqual(outline(tex).map(item => [item.title, item.line]), [['Intro', 2]])
  assert.deepEqual(labelMap([tex]), { 'sec:i': '§1', 'tab:t': 'Table 1' })
  assert.deepEqual(proseNumbers('from 61.2\\% to 68.4\\% in $3$ runs (Table~\\ref{tab:2})').map(item => item.raw), ['61.2', '68.4'])
})

test('server-side text changes keep relative positions inside edited lines', () => {
  const doc = new Y.Doc()
  const text = doc.getText('content')
  text.insert(0, 'line one\naccuracy is 68.4% overall\nline three\n')
  const start = text.toString().indexOf('68.4%')
  const anchor = Y.createRelativePositionFromTypeIndex(text, start + 5, -1)
  applyTextChange(text, 'line one\naccuracy is 69.4% overall!\nline three\n')
  assert.equal(Y.createAbsolutePositionFromRelativePosition(anchor, doc).index, text.toString().indexOf('69.4%') + 5)
})

test('large line insertions, their undo and mixed edits preserve Unicode, CRLF and live anchors', () => {
  const doc = new Y.Doc()
  const text = doc.getText('content')
  const original = 'First\r\n🪁 试飞\r\nLast'
  text.insert(0, original)
  const anchor = Y.createRelativePositionFromTypeIndex(text, original.indexOf('试飞'))
  const before = 'Fold the edge.\r\n'.repeat(360)
  const after = '试验数据\n'.repeat(950)
  const expanded = 'First\r\n' + before + '🪁 试飞\r\n' + after + 'Last'
  for (const value of [expanded, original, before + original + '\n', original, 'New opening\n' + after + '🪁 试飞\r\nLast']) {
    assert.equal(applyTextChange(text, value), true)
    assert.equal(text.toString(), value)
    assert.equal(Y.createAbsolutePositionFromRelativePosition(anchor, doc).index, value.indexOf('试飞'))
  }
  doc.destroy()
})
