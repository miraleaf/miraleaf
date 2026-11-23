import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { equationRows, expandMacro, parseDocument, parseInline, parseTabular, sectionForms, tabularCells } from '../shared/texdoc.js'
import { expandSpecial, specialMacros } from '../shared/texmath.js'
import { algorithmLines } from '../shared/algorithm.js'

// What the Visual view draws from, for the constructs the Word export's second fixture holds. The expected numbers are
// the ones pdfLaTeX prints for test/fixtures/docx/ieee/main.tex (the Word export's test compares them with TeX's PDF).

const article = (body, preamble = '') => ({ 'main.tex': `\\documentclass{article}\n\\usepackage{amsmath}\n${preamble}\n\\begin{document}\n${body}\n\\end{document}\n` })
const ieee = fs.readFileSync(new URL('./fixtures/docx/ieee/main.tex', import.meta.url), 'utf8')

test('displays: a number per line, letters inside subequations, tags, \\intertext', () => {
  const doc = parseDocument({ 'main.tex': ieee }, 'main.tex')
  const equations = doc.blocks.filter(block => block.type === 'equation')
  assert.deepEqual(equations.map(block => block.rows.map(row => row.number)), [['1a', '1b'], [2], [3, 4, 5], ['$\\star$'], ['A.1']])
  assert.deepEqual(equations.map(block => block.number), ['1a', 2, 3, '$\\star$', 'A.1'], 'the block answers with its first number')
  assert.deepEqual(equations[2].rows.map(row => row.words), [[], ['and therefore, for every $x$,'], ['so']])
  assert.deepEqual(equations.slice(3).map(block => [block.rows[0].tag, block.rows[0].bare]), [[true, false], [true, true]])
  // A label answers to the number of its own line; the label of the group to the number the group shares.
  assert.deepEqual(['eq:sys', 'eq:sys-a', 'eq:sys-b', 'eq:after', 'eq:star'].map(key => doc.labels[key]?.number), ['1', '1a', '1b', '2', '$\\star$'])
  assert.equal(doc.labels['eq:sys'].kind, 'equation')

  // \nonumber and \notag lines take no number; multline and split are one equation; a starred display only shows a \tag.
  const more = parseDocument(article('\\begin{align}\n a &= b \\label{one} \\\\\n &= c \\nonumber \\\\\n d &= e \\notag \\\\ f &= g \\label{two}\n\\end{align}\n\\begin{multline}\n a \\\\ + b \\label{m}\n\\end{multline}\n\\begin{equation}\\begin{split} a &= b \\\\ &= c \\end{split}\\label{s}\\end{equation}\n\\begin{align*}\n x &= y \\\\ z &= w \\tag{T}\\label{t}\n\\end{align*}\n\\[ p = q \\]\n\\begin{gather} a \\\\ b \\end{gather}'), 'main.tex')
  assert.deepEqual(more.blocks.filter(block => block.type === 'equation').map(block => block.rows.map(row => row.number)), [[1, null, null, 2], [3], [4], [null, 'T'], [null], [5, 6]])
  assert.deepEqual(['one', 'two', 'm', 's', 't'].map(key => more.labels[key].number), ['1', '2', '3', '4', 'T'])
  // Numbered within sections, a group letters the section's number.
  const within = parseDocument(article('\\section{A}\n\\begin{equation} a \\end{equation}\n\\section{B}\n\\begin{subequations}\n\\begin{align} a &= b \\\\ c &= d \\end{align}\n\\end{subequations}\n\\begin{equation} e \\end{equation}', '\\numberwithin{equation}{section}'), 'main.tex')
  assert.deepEqual(within.blocks.filter(block => block.type === 'equation').map(block => block.rows.map(row => row.number)), [['1.1'], ['2.1a', '2.1b'], ['2.2']])
  assert.deepEqual(equationRows('\\begin{alignat}{2} a &= b &\\quad c &= d \\\\ e &= f \\end{alignat}', 'alignat').map(row => row.tex.trim()), ['a &= b &\\quad c &= d', 'e &= f'])
})

test('a display that opens or closes in the middle of a line is a display, and the words around it stay', () => {
  const doc = parseDocument(article('We have \\[ a = b \\] where $a$ is one, and so $$ c = d $$ holds. Next \\begin{equation} e = f \\label{eq:e} \\end{equation} which is \\eqref{eq:e}.\nA break\\\\[2pt] is no display, nor is $x$ \\$\\$ in text. % not \\[ this \\]\n\n\\[ g = h \\] trailing words.\n\\begin{align}\n  i &= j\n\\end{align} and more text.\n\\begin{equation} k \\end{equation}}'), 'main.tex')
  assert.deepEqual(doc.blocks.map(block => block.type === 'equation' ? `D${block.number ?? ''}` : `${block.continues ? '+' : ''}${block.source}`), [
    'We have', 'D', '+where $a$ is one, and so', 'D', '+holds. Next', 'D1',
    '+which is \\eqref{eq:e}.\nA break\\\\[2pt] is no display, nor is $x$ \\$\\$ in text.',
    'D', '+trailing words.', 'D2', '+and more text.', 'D3',
  ])
  // Inside the braces of a command a display is that command's: a definition in the body, a footnote.
  const braced = parseDocument(article('\\newcommand{\\be}{\\begin{equation}}\nText\\footnote{with \\[ x \\] inside} and {\\small $$ y $$} more.\n\nNext.'), 'main.tex')
  assert.deepEqual(braced.blocks.map(block => block.type), ['para', 'para'])
  assert.deepEqual(parseDocument(article('Text\\footnote{A note over\ntwo lines with \\[ x \\] in\nit.} and more.'), 'main.tex').blocks.map(block => block.type), ['para'], 'a footnote that runs over several lines keeps its display')
  // Every block is where it stands in the file: that is what lets the words around a display be edited in place.
  const text = '\\documentclass{article}\n\\begin{document}\nA \\[ x \\] B.\n\\end{document}\n'
  const small = parseDocument({ 'main.tex': text }, 'main.tex')
  assert.deepEqual(small.blocks.map(block => text.slice(block.start, block.end)), ['A', '\\[ x \\]', 'B.'])
})

test('macros of the paper: a default argument in text and in formulas, starred operators, paired delimiters', () => {
  const special = specialMacros(ieee.slice(0, ieee.indexOf('\\begin{document}')))
  assert.deepEqual(Object.keys(special.optional), ['vect', 'pair'])
  assert.deepEqual(special.operators, { argmax: { star: false, body: 'arg\\,max' }, Exp: { star: true, body: '\\mathbb{E}' } })
  assert.deepEqual(special.paired, { abs: ['\\lvert', '\\rvert'] })
  assert.equal(expandSpecial('\\vect{x} + \\vect[k]{y} + \\abs{z} + \\abs*{\\frac{a}{b}} + \\abs[\\big]{w}', special), '\\mathbf{x}_{n} + \\mathbf{y}_{k} + \\lvert z \\rvert + \\left\\lvert \\frac{a}{b} \\right\\rvert + \\bigl\\lvert w \\bigr\\rvert')
  // In text: the default is #1 unless brackets give it, and the command takes no more groups than it has arguments.
  const macros = { pair: { args: 2, body: '(#1, #2)', default: '0' } }
  const nodes = parseInline('\\pair{b} and \\pair[a]{b}{kept}', macros).filter(node => node.t === 'cmd')
  assert.deepEqual(nodes.map(node => [node.raw, expandMacro(macros[node.name], node.args)]), [['\\pair{b}', '(0, b)'], ['\\pair[a]{b}', '(a, b)']])
  assert.equal(expandMacro({ args: 2, body: '#1-#2' }, [{ value: 'a' }, { value: 'b' }]), 'a-b', 'a macro without a default is expanded as before')
})

test('tables: coloured rows, cells and columns, a tabular inside a cell, a turned cell', () => {
  const tables = [...ieee.matchAll(/\\begin\{table\}[^]*?\\end\{table\}/g)].map(match => match[0])
  const first = parseTabular(tables[0])
  assert.deepEqual(first.columns.map(column => column.fill ?? null), [null, [null, 'yellow'], null])
  assert.deepEqual(first.rows.map(row => row.fill ?? null), [[null, 'band'], null, ['gray', '0.9'], null, null])
  assert.deepEqual(first.rows.map(row => row.cells.map(cell => cell.text ?? cell.source)), [
    ['Name', 'Value', 'Note'], ['alpha', '1', 'hot'], ['beta', '2', 'cool'],
    ['turned', '3', '\\begin{tabular}{@{}c@{}} two \\\\ lines \\end{tabular}'],
    ['gamma', '\\begin{tabular}{cc} a & b \\\\ c & d \\end{tabular}', 'end'],
  ])
  assert.deepEqual([first.rows[1].cells[2].fill, first.rows[3].cells[0].rotate], [[null, 'red!20'], 90])
  // `source` stays as written (the Word export and the cell editor read it); the rules of the outer table are its own.
  assert.equal(first.rows[1].cells[2].source, '\\cellcolor{red!20} hot')
  assert.deepEqual(first.closing.map(rule => rule.kind), ['heavy'])
  // The cells are found in the file, nested tabular and all: every cell of the table is edited in place.
  const scan = tabularCells(tables[0])
  assert.deepEqual(scan.rows.map(row => row.cells.map(cell => tables[0].slice(cell.start, cell.end))), [
    ['\\rowcolor{band} Name', 'Value', 'Note'], ['alpha', '1', '\\cellcolor{red!20} hot'], ['\\rowcolor[gray]{0.9} beta', '2', 'cool'],
    ['\\rotatebox{90}{turned}', '3', '\\begin{tabular}{@{}c@{}} two \\\\ lines \\end{tabular}'],
    ['gamma', '\\begin{tabular}{cc} a & b \\\\ c & d \\end{tabular}', 'end'],
  ])
  assert.deepEqual(parseTabular(tables[1]).stripes, [2, 'gray!15', 'white'])
  assert.deepEqual(parseTabular('\\begin{tabular}{l}\\begin{sideways}up\\end{sideways} \\\\ \\rotatebox{270}{down} \\\\ \\rotatebox{45}{slanted} \\end{tabular}').rows.map(row => [row.cells[0].rotate ?? null, row.cells[0].text ?? row.cells[0].source]), [[90, 'up'], [270, 'down'], [null, '\\rotatebox{45}{slanted}']])
  // A table without any of this reads as it did.
  const plain = parseTabular('\\begin{tabular}{lr}\\toprule a & b \\\\ \\midrule c & \\multicolumn{1}{c}{d} \\\\ \\bottomrule\\end{tabular}')
  assert.deepEqual(plain.rows.map(row => row.cells.map(cell => [cell.source, cell.text, cell.fill, cell.rotate])), [[['a', undefined, undefined, undefined], ['b', undefined, undefined, undefined]], [['c', undefined, undefined, undefined], ['d', undefined, undefined, undefined]]])
  assert.equal(plain.stripes, undefined)
})

test('section numbers in the class\'s own form, and a table\'s number', () => {
  const doc = parseDocument({ 'main.tex': ieee }, 'main.tex')
  const forms = sectionForms(doc.preamble, doc.layout)
  const heads = doc.blocks.filter(block => block.type === 'heading')
  assert.deepEqual(heads.map(block => [block.number, forms.heading(block.number), forms.reference(block.number)]), [
    ['1', 'I.', 'I'], ['1.1', 'A.', 'I-A'], ['1.2', 'B.', 'I-B'], ['2', 'II.', 'II'], ['3', 'III.', 'III'], ['3.1', 'A.', 'III-A'], ['3.1.1', '1)', 'III-A1'], ['4', 'IV.', 'IV'],
  ])
  assert.deepEqual([forms.table(2), forms.table('2.1'), forms.own], ['II', '2.1', true])
  assert.deepEqual(['sub:sub', 'sub:third', 'sec:more'].map(key => forms.reference(doc.labels[key].number)), ['III-A', 'III-A1', 'IV'])
  // An article keeps 4.1.2; one that redefines \thesection is read.
  const plain = parseDocument(article('\\section{A}'), 'main.tex')
  const usual = sectionForms(plain.preamble, plain.layout)
  assert.deepEqual([usual.own, usual.heading('4.1.2'), usual.reference('4.1.2'), usual.table(3)], [false, '4.1.2', '4.1.2', 3])
  const own = parseDocument(article('\\section{A}', '\\renewcommand{\\thesection}{\\Alph{section}}\n\\renewcommand{\\thesubsection}{\\thesection.\\roman{subsection}}'), 'main.tex')
  const lettered = sectionForms(own.preamble, own.layout)
  assert.deepEqual([lettered.heading('2'), lettered.reference('2.3'), lettered.reference('2.3.1')], ['B', 'B.iii', 'B.iii.1'])
  // The short caption of a float is what its list prints.
  const tables = doc.blocks.filter(block => block.type === 'table')
  assert.deepEqual(tables.map(block => block.caption.short ?? null), ['Coloured cells', null])
})

test('algorithms: one reader says where heads stand, how blocks are marked and framed, and sets conditions in italics on request', () => {
  const options = ['ruled', 'vlined', 'linesnumbered']
  const source = ieee.slice(ieee.indexOf('\\begin{algorithm}'), ieee.indexOf('\\end{algorithm}') + '\\end{algorithm}'.length)
  const defs = ieee.slice(0, ieee.indexOf('\\begin{document}'))
  const plain = algorithmLines(source, { defs, options })
  const made = algorithmLines(source, { defs, options, emphasis: true })
  assert.deepEqual([made.package, made.style, made.frame], ['algorithm2e', 'vlined', 'ruled'])
  assert.deepEqual(made.lines.filter(line => line.head).map(line => line.tex), ['\\textbf{Input:} graph $G = (V, E)$, source $s$', '\\textbf{Output:} distances $d$'])
  assert.deepEqual(made.lines.map(line => line.number), [null, null, '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', null, '13', '14', '15', '16'])
  assert.equal(made.lines[5].tex, '\\textbf{while} \\emph{$Q$ is not empty} \\textbf{do}')
  assert.equal(plain.lines[5].tex, '\\textbf{while} $Q$ is not empty \\textbf{do}', 'the Word export\'s lines are the words alone')
  assert.deepEqual(plain.lines.map(line => line.tex.replace(/\\emph\{([^{}]*)\}/g, '$1')), made.lines.map(line => line.tex.replace(/\\emph\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1')))
  assert.equal(algorithmLines(source, { defs: `${defs}\\SetArgSty{textnormal}`, options, emphasis: true }).lines[5].tex, plain.lines[5].tex)
  // algorithm2e's defaults: a rule and "end" along each block, the caption below and no frame.
  const bare = algorithmLines('\\begin{algorithm}\\caption{c}\\For{$i$}{ step\\; }\\end{algorithm}', {})
  assert.deepEqual([bare.style, bare.frame, bare.lines.map(line => line.tex)], ['lined', 'plain', ['\\textbf{for} $i$ \\textbf{do}', 'step;', '\\textbf{end}']])
  assert.deepEqual([algorithmLines(source, { defs, options: ['boxed', 'noline'] }).style, algorithmLines(source, { defs, options: ['boxed', 'noline'] }).frame], ['noline', 'boxed'])
  // algorithmic: Require and Ensure are heads, the paper's own wording of them is kept.
  const pseudo = algorithmLines('\\begin{algorithmic}[1]\\Require $x$\\State $y \\gets x$ \\Comment{copy}\\end{algorithmic}', { defs: '\\renewcommand{\\algorithmicrequire}{\\textbf{Input:}}' })
  assert.deepEqual(pseudo.lines, [{ indent: 0, number: null, tex: '\\textbf{Input:} $x$', comment: null, head: true }, { indent: 0, number: '1', tex: '$y \\gets x$', comment: '▷ copy' }])
})
