// The source edits behind in-place editing on the Visual page (shared/texedit.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseDocument, parseTabular, tabularCells } from '../shared/texdoc.js'
import { hunks } from '../shared/hunks.js'
import { growSpec, keepComments, movedRange, pasteCells, rangeThrough, stripFormatting } from '../shared/texedit.js'

test('comments of a paragraph survive an edit made where they are not shown', () => {
  const original = [
    'Few-shot recognition is a natural test bed: with one labelled example per',
    'class, the quality of the % TODO cite a survey',
    '% reviewer 2 asked for a number here',
    'representation dominates the result.% glued',
    'A last line. % at the very end',
  ].join('\n')
  // What the page serialises: the same text, no comments.
  const shown = 'Few-shot recognition is a natural test bed: with one labelled example per\nclass, the quality of the\nrepresentation dominates the result.\nA last line.'
  assert.equal(keepComments(original, shown), original, 'an untouched paragraph is written back as it was')
  const edited = shown.replace('natural', 'demanding').replace('dominates', 'decides')
  assert.equal(keepComments(original, edited), original.replace('natural', 'demanding').replace('dominates', 'decides'))

  // The words before a comment are deleted: the comment stays where they were, the line still ends after it.
  const cut = keepComments(original, shown.replace('class, the quality of the\n', ''))
  for (const comment of ['% TODO cite a survey', '% reviewer 2 asked for a number here', '% glued', '% at the very end']) assert.equal(cut.split(comment).length, 2, comment)
  assert.match(cut, /per % TODO cite a survey\n% reviewer 2 asked for a number here\nrepresentation/)

  // The line break after a comment was typed away: the text after it must not be swallowed by the comment.
  const joined = keepComments('one two % note\nthree four', 'one two three four')
  assert.equal(joined, 'one two % note\nthree four')
  // The paragraph is split right where a comment stands.
  assert.equal(keepComments('one two % note\nthree four', 'one two\n\nthree four'), 'one two % note\n\nthree four')
  assert.equal(keepComments('one\n% own line\ntwo', 'one\n\ntwo'), 'one\n% own line\n\ntwo')
  // Everything was replaced: nothing is lost.
  const replaced = keepComments('alpha % a\n% b\nbeta', 'gamma delta')
  assert.ok(replaced.includes('% a') && replaced.includes('% b'))
  assert.equal(replaced.replace(/[ \t]*%[^\n]*\n?/g, ' ').replace(/\s+/g, ' ').trim(), 'gamma delta')
  assert.equal(keepComments('alpha % a\n% b\nbeta', ''), '% a\n% b\n', 'a paragraph deleted altogether leaves its comments')
  // An escaped percent sign is text, not a comment.
  assert.equal(keepComments('up 5\\% this year', 'up 6\\% this year'), 'up 6\\% this year')
  // A comment that opens a list item stays at its head.
  assert.equal(keepComments('% first\n  text of the item', 'new text of the item'), '% first\nnew text of the item')
})

test('the document reads the same after comments are kept', () => {
  const body = 'Before.\n\nOne two % trailing\n% own\nthree four.\n\nAfter.\n'
  const texts = { 'main.tex': `\\documentclass{article}\n\\begin{document}\n${body}\\end{document}\n` }
  const block = parseDocument(texts, 'main.tex').blocks.find(item => item.type === 'para' && item.source.startsWith('One'))
  const original = texts['main.tex'].slice(block.start, block.end)
  assert.equal(original, 'One two % trailing\n% own\nthree four.')
  const next = keepComments(original, block.source.replace('three', 'five'))
  const after = texts['main.tex'].slice(0, block.start) + next + texts['main.tex'].slice(block.end)
  const again = parseDocument({ 'main.tex': after }, 'main.tex').blocks.find(item => item.type === 'para' && item.source.startsWith('One'))
  assert.equal(again.source, block.source.replace('three', 'five'))
  assert.equal(after.slice(again.start, again.end), 'One two % trailing\n% own\nfive four.')
})

test('formatting is taken off, formulas, citations and references are not touched', () => {
  assert.equal(stripFormatting('a \\textbf{bold \\emph{and} more} b'), 'a bold and more b')
  assert.equal(stripFormatting('{\\bf old} and {\\large\\itshape big} and {plain}'), 'old and big and {plain}')
  assert.equal(stripFormatting('\\textcolor{red}{warm \\textit{x}} {\\color{blue} cold} \\colorbox{yellow}{box}'), 'warm x cold box')
  assert.equal(stripFormatting('\\texttt{code\\_name} 5\\% of~$\\mathbf{x}$ in \\textsc{Caps}~\\cite{a,b} and Section~\\ref{sec:x}'), 'code\\_name 5\\% of~$\\mathbf{x}$ in Caps~\\cite{a,b} and Section~\\ref{sec:x}')
  assert.equal(stripFormatting('\\underline{$a+b$}\\footnote{\\textbf{kept} in the note} \\href{https://x.org}{\\textbf{link}}'), '$a+b$\\footnote{\\textbf{kept} in the note} \\href{https://x.org}{\\textbf{link}}')
  assert.equal(stripFormatting('\\ours{} is \\textbf{fast}\\\\[2pt] next', { ours: { args: 0, body: 'X' } }), '\\ours{} is fast\\\\[2pt] next')
  assert.equal(stripFormatting('nothing to do here'), 'nothing to do here')
})

const TABLE = String.raw`\begin{table}[t]
  \centering
  \begin{tabular}{lcc}
    \toprule
    Method & 1-shot acc. (\%) & Params (M) \\
    \midrule
    Supervised baseline & 61.2 & 5.4 \\ % reference
    Masked pretraining (ours) & 68.4 & 5.4 \\
    \cmidrule(lr){1-3}
    \multicolumn{3}{l}{\emph{Mean over 600 episodes.}} \\
    \bottomrule
  \end{tabular}
  \caption{Accuracy.}
\end{table}`

const grid = source => parseTabular(source).rows.map(row => row.cells.map(cell => (cell.colspan > 1 ? `[${cell.colspan}]` : '') + cell.source))

test('a pasted block overwrites the cells it covers and the table grows to hold the rest', () => {
  // Fits: nothing is added.
  const fits = pasteCells(TABLE, { row: 1, column: 1 }, [['a', 'b'], ['c', 'd']])
  assert.deepEqual([fits.rows, fits.columns], [0, 0])
  assert.deepEqual(grid(fits.source).slice(1, 3), [['Supervised baseline', 'a', 'b'], ['Masked pretraining (ours)', 'c', 'd']])

  // Three by three at the cell "68.4": one column and two rows more.
  const grown = pasteCells(TABLE, { row: 2, column: 1 }, [['a1', 'b1', 'c1'], ['a2', 'b2', 'c2'], ['a3', 'b3', 'c3']])
  assert.deepEqual([grown.rows, grown.columns], [2, 1])
  assert.deepEqual([grown.top, grown.left, grown.bottom, grown.right], [2, 1, 4, 3])
  assert.deepEqual(grid(grown.source), [
    ['Method', '1-shot acc. (\\%)', 'Params (M)', ''],
    ['Supervised baseline', '61.2', '5.4', ''],
    ['Masked pretraining (ours)', 'a1', 'b1', 'c1'],
    ['', 'a2', 'b2', 'c2'],
    ['', 'a3', 'b3', 'c3'],
    ['[4]\\emph{Mean over 600 episodes.}'],
  ])
  assert.match(grown.source, /\\begin\{tabular\}\{lccc\}/)
  assert.match(grown.source, /\\cmidrule\(lr\)\{1-4\}/, 'a rule over the whole width still spans it')
  assert.match(grown.source, /\\multicolumn\{4\}\{l\}/)
  assert.match(grown.source, /5\.4 & \\\\ % reference\n/, 'the comment behind a row stays on its line')
  assert.match(grown.source, /\(ours\) & a1 & b1 & c1 \\\\\n {4}& a2 & b2 & c2 \\\\\n {4}& a3 & b3 & c3 \\\\\n {4}\\cmidrule/, 'the new rows stand above the rule of the row they were put before')
  // Still a table the cell scanner and the renderer agree on: its cells stay editable in place.
  const cells = tabularCells(grown.source)
  assert.equal(cells.rows.length, 6)
  assert.equal(grown.source.slice(cells.rows[4].cells[3].start, cells.rows[4].cells[3].end), 'c3')
  assert.equal(grown.source.split('\\caption{Accuracy.}').length, 2)

  // Rows only, at the end of a table whose last row has no \\.
  const bare = '\\begin{tabular}{|l|r|}\n\\hline\na & 1 \\\\\nb & 2\n\\end{tabular}'
  const longer = pasteCells(bare, { row: 1, column: 0 }, [['x', '7'], ['y', '8'], ['z', '9']])
  assert.deepEqual([longer.rows, longer.columns], [2, 0])
  assert.deepEqual(grid(longer.source), [['a', '1'], ['x', '7'], ['y', '8'], ['z', '9']])
  assert.match(longer.source, /\{\|l\|r\|\}/)
  // Columns only: the specification repeats its last column with its rule.
  const wider = pasteCells(bare, { row: 0, column: 1 }, [['1', '2', '3']])
  assert.deepEqual([wider.rows, wider.columns], [0, 2])
  assert.match(wider.source, /\{\|l\|r\|r\|r\|\}/)
  assert.deepEqual(grid(wider.source), [['a', '1', '2', '3'], ['b', '2', '', '']])
  // The cell it starts in is merged: left to the caller.
  assert.equal(pasteCells(TABLE, { row: 3, column: 0 }, [['a', 'b']]), null)
})

test('column specifications grow by their last column', () => {
  assert.equal(growSpec('lcc', 1), 'lccc')
  assert.equal(growSpec('|l|c|', 2), '|l|c|c|c|')
  assert.equal(growSpec('l>{\\bfseries}r@{}', 1), 'l>{\\bfseries}r>{\\bfseries}r@{}')
  assert.equal(growSpec('lp{2cm}', 1), 'lp{2cm}p{2cm}')
  assert.equal(growSpec('l S[table-format=2.1]', 1), 'l S[table-format=2.1]S[table-format=2.1]')
  assert.equal(growSpec('l*{3}{c}', 2), 'l*{3}{c}cc')
  assert.equal(growSpec('@{}lX@{}', 1), '@{}lXX@{}')
})

test('a stretch of the file is found in a suggestion made on it', () => {
  const base = 'Intro line.\n\nTable~\\ref{tab:main} reports the main result. Masked pretraining improves\n1-shot accuracy from 61.2\\% to 68.4\\%.\n\nFigure one.\n\\begin{equation}\n  a = b\n\\end{equation}\nLast paragraph here.\n'
  const table = 'Table~\\ref{tab:main} reports the main result. Masked pretraining improves\n1-shot accuracy from 61.2\\% to 68.4\\%.'
  const stretch = (proposed, text) => { const start = base.indexOf(text); const [from, to] = rangeThrough(base, proposed, hunks(base, proposed), start, start + text.length); return proposed.slice(from, to) }
  // A paragraph added in front, a word added inside, a word changed further down.
  let proposed = base.replace('Intro line.', 'Intro line.\n\nA paragraph the suggestion adds.').replace('Table~', 'Table FIRST~').replace('Last paragraph', 'Final paragraph')
  assert.equal(stretch(proposed, table), table.replace('Table~', 'Table FIRST~'))
  assert.equal(stretch(proposed, 'Figure one.'), 'Figure one.', 'an untouched paragraph behind added lines')
  assert.equal(stretch(proposed, 'Last paragraph here.'), 'Final paragraph here.')
  assert.equal(stretch(proposed, 'Intro line.'), 'Intro line.', 'the paragraph added behind it is not part of it')
  // Words added at the very start and the very end of the paragraph are part of it.
  proposed = base.replace('Table~', 'Indeed, Table~').replace('68.4\\%.', '68.4\\%. More words.')
  assert.equal(stretch(proposed, table), table.replace('Table~', 'Indeed, Table~').replace('68.4\\%.', '68.4\\%. More words.'))
  // A sentence added on a line of its own behind the paragraph, and one behind a paragraph that an equation follows.
  proposed = base.replace('68.4\\%.', '68.4\\%.\nA sentence on its own line.').replace('Figure one.', 'Figure one. And two.')
  assert.equal(stretch(proposed, table), `${table}\nA sentence on its own line.`)
  assert.equal(stretch(proposed, 'Figure one.'), 'Figure one. And two.')
  // The first word is replaced; the paragraph is split in two.
  proposed = base.replace('Table~', 'Figure~').replace('result. Masked', 'result.\n\nMasked')
  assert.equal(stretch(proposed, table), table.replace('Table~', 'Figure~').replace('result. Masked', 'result.\n\nMasked'))
  // Inside a line: a caption, a heading.
  const float = 'x\n\\caption{Accuracy on the split.}\ny\n'
  const [from, to] = rangeThrough(float, float.replace('Accuracy', 'Mean accuracy'), hunks(float, float.replace('Accuracy', 'Mean accuracy')), float.indexOf('Accuracy'), float.indexOf('.}') + 1)
  assert.equal(float.replace('Accuracy', 'Mean accuracy').slice(from, to), 'Mean accuracy on the split.')
})

test('a block is found again in a file that changed around it', () => {
  const row = n => `Method ${n} & 61.${n} & 5.4 \\\\`
  const before = ['\\section{One}', '', 'First paragraph, two lines', 'long.', '', '\\begin{tabular}{lcc}', row(1), row(2), row(3), '\\end{tabular}', '', 'Last paragraph.', ''].join('\n')
  const where = (text, words, nth = 0) => { let at = -1; for (let n = 0; n <= nth; n += 1) at = text.indexOf(words, at + 1); return [at, at + words.length] }
  const moved = (after, words, nth = 0) => { const found = movedRange(before, after, ...where(before, words, nth)); return found && [after.slice(...found), found[0]] }

  assert.deepEqual(movedRange(before, before, 5, 9), [5, 9])
  // One change in front of the block, one behind it.
  let after = before.replace('\\section{One}', '\\section{One, renamed}')
  assert.deepEqual(moved(after, 'Last paragraph.'), ['Last paragraph.', after.indexOf('Last paragraph.')])
  assert.deepEqual(moved(after, '\\section{One}'), null, 'the block itself changed')
  after = before.replace('Last paragraph.', 'Last paragraph, longer.')
  assert.deepEqual(moved(after, 'First paragraph, two lines\nlong.'), ['First paragraph, two lines\nlong.', before.indexOf('First paragraph')])
  // A cell whose text stands in every row: the one of the third row, after a row was added above and a cell changed in the first.
  after = before.replace(row(2), `${row(9)}\n${row(2)}`)
  assert.deepEqual(moved(after, '5.4', 2), ['5.4', where(after, '5.4', 3)[0]])
  after = before.replace('61.1 & 5.4', '61.1 & 5.45')
  assert.deepEqual(moved(after, '5.4', 2), ['5.4', where(after, '5.4', 2)[0]])
  assert.deepEqual(moved(after, '5.4', 0), ['5.4', where(before, '5.4', 0)[0]], 'what was added right behind a block is not part of it')
  // Changes on both sides of the block: found by its lines, wherever they went.
  after = before.replace('First paragraph, two lines', 'A new paragraph.\n\nFirst paragraph, two lines').replace('Last paragraph.', 'Last one.')
  assert.deepEqual(moved(after, '5.4', 1), ['5.4', where(after, '5.4', 1)[0]])
  assert.deepEqual(moved(after, 'First paragraph, two lines\nlong.'), ['First paragraph, two lines\nlong.', after.indexOf('First paragraph')])
  // The line of the block changed in front of it and behind it: where the cell is now is not certain. The row below is.
  after = before.replace(row(2), 'Method two & 61.2 & 5.4 \\\\[2pt]')
  assert.deepEqual(moved(after, '61.2'), null)
  assert.deepEqual(moved(after, '5.4', 2), ['5.4', where(after, '5.4', 2)[0]])
  // A block that is gone, and offsets that are not a stretch of the text.
  assert.deepEqual(moved(before.replace('First paragraph, two lines\nlong.\n\n', ''), 'First paragraph, two lines\nlong.'), null)
  assert.deepEqual(movedRange(before, before + 'x', 4, 2), null)
  assert.deepEqual(movedRange(before, undefined, 0, 2), null)
})
