import test from 'node:test'
import assert from 'node:assert/strict'
import { detectLayout, parseBib, parseDocument, parseInline, parsePreamble, parseTabular } from '../shared/texdoc.js'
import { tabularCells as cellsOf, parseTabular as tabularOf, cellFormats, setCellFormat, floatCaption } from '../shared/texdoc.js'
import { findMainFile } from '../shared/paper-collab.js'
import fs from 'node:fs'
import { snippetPreamble } from '../desktop/compiler.mjs'
import { boot, client, desktopCompile, localCompiler } from './helpers.mjs'

test('main file is chosen by content, not by name', () => {
  const contents = {
    'config/common.tex': '\\usepackage{x}',
    'deprecated/paper/main.tex': '\\section{Old}',
    'Paper.tex': '\\documentclass{article}\n\\begin{document}\\end{document}',
    'Paper-supplement.tex': '\\documentclass{article}\n\\begin{document}\\end{document}',
    'old/Paper_deprecated.tex': '% \\documentclass{article}\n\\documentclass{article}',
  }
  assert.equal(findMainFile(Object.keys(contents), contents), 'Paper.tex')
  assert.equal(findMainFile(['a.tex', 'main.tex']), 'main.tex')
})

test('layout comes from class options, known templates, local style files and geometry', () => {
  const article = detectLayout(parsePreamble('\\documentclass[11pt,twocolumn,a4paper]{article}\n\\usepackage[margin=1in]{geometry}\n\\begin{document}'))
  assert.equal(article.columns, 2)
  assert.equal(article.size, 10.95)   // what LaTeX's 11pt option is
  assert.ok(Math.abs(article.text[0] - (597.5 - 2 * 72.27)) < 0.1)
  assert.ok(Math.abs(article.margin.left - 72.27) < 0.1)
  const neurips = detectLayout(parsePreamble('\\documentclass{article}\n\\usepackage[final]{neurips_2026}\n\\begin{document}'))
  assert.equal(neurips.titleDate, '')
  assert.equal(article.titleDate, '\\today')
  assert.equal(detectLayout(parsePreamble('\\documentclass{article}\\date{}')).titleDate, '')
  assert.equal(detectLayout(parsePreamble('\\documentclass{article}\\date{May 12}')).titleDate, 'May 12')
  const aaai = detectLayout(parsePreamble('\\documentclass{article}\n\\usepackage[submission]{aaai2027}'), {}, { profile: { columns: 2 } })
  assert.deepEqual([aaai.name, aaai.titleDate, aaai.profile], ['AAAI', '', 'exact'])
  assert.deepEqual([neurips.name, neurips.columns, neurips.parindent, neurips.cite], ['NeurIPS', 1, 0, 'numeric'])
  // An unknown template is read from its own .sty.
  const custom = detectLayout(parsePreamble('\\documentclass{article}\n\\usepackage{myconf}\n\\begin{document}'), {
    'myconf.sty': '\\setlength\\textwidth{6.5in} \\setlength\\textheight{9in}\n\\setlength\\columnsep{0.25in}\n\\twocolumn\n\\parindent 12pt\n\\def\\Large{\\@setfontsize\\Large\\@xiipt{14}}\n\\def\\section{\\@startsection{section}{1}{\\z@}{-2ex}{3pt}{\\Large\\bf\\centering}}',
  })
  assert.equal(custom.columns, 2)
  assert.ok(Math.abs(custom.text[0] - 6.5 * 72.27) < 0.1)
  assert.equal(custom.parindent, 12)
  assert.equal(custom.sizes.Large, 12)
  assert.deepEqual(custom.section, ['Large', 'center', 'bold'])
})

test('document blocks follow \\input, number sections and floats, and keep source ranges', () => {
  const texts = {
    'main.tex': '\\documentclass{article}\n\\newcommand{\\method}{BRINDLE}\n\\title{T}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\nShort abstract.\n\\end{abstract}\n\\section{Intro}\\label{sec:intro}\nFirst para % note\ncontinues \\cite{a}.\n\n\\input{sec/exp}\n\\bibliography{refs}\n\\end{document}',
    'sec/exp.tex': '\\section{Experiments}\n\\begin{table*}[t]\n\\caption{Main.}\\label{tab:m}\n\\begin{tabular}{lr}\n\\toprule\nA & B \\\\\n\\midrule\n\\multicolumn{2}{c}{x} \\\\\n\\bottomrule\n\\end{tabular}\n\\end{table*}\nSee Table~\\ref{tab:m}.\n',
  }
  const doc = parseDocument(texts, 'main.tex')
  assert.deepEqual(doc.blocks.map(block => block.type), ['title', 'abstracthead', 'para', 'heading', 'para', 'heading', 'table', 'para', 'bibliography'])
  const para = doc.blocks[4]
  assert.equal(texts['main.tex'].slice(para.start, para.end), 'First para % note\ncontinues \\cite{a}.')
  assert.equal(para.source, 'First para\ncontinues \\cite{a}.')
  assert.equal(doc.blocks[5].file, 'sec/exp.tex')
  assert.equal(doc.blocks[5].number, '2')
  assert.deepEqual(doc.labels['tab:m'], { number: '1', kind: 'table' })
  assert.equal(doc.labels['sec:intro'].number, '1')
  const table = doc.blocks[6]
  assert.equal(table.wide, true)
  assert.equal(texts['sec/exp.tex'].slice(table.caption.start, table.caption.end), 'Main.')
  const tabular = parseTabular(table.source)
  assert.equal(tabular.columns.length, 2)
  assert.deepEqual(tabular.rows.map(row => row.rules.map(rule => rule.kind).join()), ['heavy', 'light'])
  assert.equal(tabular.rows[1].cells[0].colspan, 2)
  assert.equal(tabular.closing[0].kind, 'heavy')
})

test('inline parsing is lossless and bib entries give author-year labels', () => {
  const source = 'See \\citep[p.~3]{a,b}, $x_1$ and \\textbf{bold \\emph{it}} 5\\% \\method{} ok.'
  const nodes = parseInline(source, { method: { args: 0, body: 'BRINDLE' } })
  assert.deepEqual(nodes.filter(node => node.raw).map(node => node.raw), ['\\citep[p.~3]{a,b}', '$x_1$', '\\textbf{bold \\emph{it}}', '\\method{}'])
  const bib = parseBib('@inproceedings{a, author = {Smith, Jane and Doe, John and Roe, Rita}, year = 2024, title = {A {T}itle}}')
  assert.deepEqual([bib.a.authors[0], bib.a.year, bib.a.title], ['Smith', '2024', 'A Title'])
})

test('snippet preamble drops the class, template styles and title data', () => {
  const pre = snippetPreamble('\\documentclass[letterpaper]{article}\n\\usepackage[submission]{aaai2027}\n\\usepackage{tikz,natbib}\n\\title{A {B}}\n\\newcommand{\\x}{y}\n\\begin{document}')
  assert.ok(!/documentclass|aaai|natbib|title/.test(pre))
  assert.match(pre, /\\usepackage\{tikz\}/)
  assert.match(pre, /\\newcommand\{\\x\}\{y\}/)
})

test('splice replaces one range, relocates it after concurrent edits, refuses stale blocks', async () => {
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('v@example.com')
    const { data: { id } } = await user.post('/api/projects', { name: 'V', template: 'paper' })
    const file = (await user.get(`/api/projects/${id}`)).data.files.find(entry => entry.path === 'sections/method.tex')
    const raw = async () => (await user.get(`/api/projects/${id}/files/${file.id}/raw`)).data.toString()
    const text = await raw()
    const expected = 'We use a masking ratio of'
    const start = text.indexOf(expected)
    const ok = await user.post(`/api/projects/${id}/files/${file.id}/splice`, { start, end: start + expected.length, expected, text: 'We adopt a masking ratio of' })
    assert.equal(ok.status, 200)
    // Stale offsets (someone inserted text above) are re-located by content.
    await user.post(`/api/projects/${id}/files`, { path: file.path, content: '% new first line\n' + await raw() })
    const moved = await user.post(`/api/projects/${id}/files/${file.id}/splice`, { start, end: start + 5, expected: 'We adopt', text: 'We choose' })
    assert.equal(moved.status, 200)
    assert.match(await raw(), /^% new first line\n[\s\S]*We choose a masking ratio of/)
    const stale = await user.post(`/api/projects/${id}/files/${file.id}/splice`, { start, end: start + 5, expected: 'text that is gone', text: 'x' })
    assert.equal(stale.status, 409)
    // TikZ and friends are rendered by the desktop app's local compiler.
    const { compiler, tex, root } = await localCompiler()
    try {
      if (tex.found) {
        await desktopCompile(user, compiler, id)
        const snippet = await compiler.snippet(id, { tex: '\\begin{tikzpicture}\\draw (0,0) circle (1);\\end{tikzpicture}', width: 200 })
        assert.equal(snippet.ok, true, JSON.stringify(snippet))
        assert.equal(fs.readFileSync(compiler.snippetPath(id, snippet.id)).subarray(0, 4).toString(), '%PDF')
      }
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  } finally { await app.stop() }
})

test('tabularCells gives exact source ranges for every cell', () => {
  const source = '\\begin{table}[t]\\centering\n\\begin{tabular}{lcc}\n\\toprule\nMethod & Accuracy & \\multicolumn{1}{c}{Price (\\$)} \\\\ % head & not a cell\n\\midrule\nGreedy & 0.836 & 3.40 \\\\[2pt]\n\\textsc{Ours} & \\textbf{0.874} &  \\\\\n\\bottomrule\n\\end{tabular}\\caption{x}\\end{table}'
  const where = cellsOf(source)
  const text = cell => source.slice(cell.start, cell.end)
  assert.deepEqual(where.rows.map(row => row.cells.map(text)), [['Method', 'Accuracy', 'Price (\\$)'], ['Greedy', '0.836', '3.40'], ['\\textsc{Ours}', '\\textbf{0.874}', '']])
  assert.equal(source.slice(where.rows[0].cells[2].outerStart, where.rows[0].cells[2].outerEnd), '\\multicolumn{1}{c}{Price (\\$)}')
  assert.equal(source.slice(where.rows[1].start, where.rows[1].end), 'Greedy & 0.836 & 3.40')
  assert.ok(where.rows.every((row, r) => row.cells.every((cell, c) => !cell.plain || text(cell) === tabularOf(source).rows[r].cells[c].source)))
  // Replacing one cell by its range changes nothing else.
  const cell = where.rows[1].cells[1]
  assert.equal(source.slice(0, cell.start) + '0.900' + source.slice(cell.end), source.replace('0.836', '0.900'))
  assert.equal(cellsOf('no table here'), null)
})

test('cell formatting is switched on the whole cell and removed layer by layer', () => {
  assert.deepEqual(cellFormats('\\textbf{\\textit{.824}}'), { layers: ['textbf', 'textit'], inner: '.824' })
  assert.deepEqual(cellFormats('{\\bf .824}'), { layers: ['textbf'], inner: '.824' })
  // Bold that covers only part of the cell is not the cell's format.
  assert.deepEqual(cellFormats('\\textbf{.824} $\\pm$ .01').layers, [])
  assert.deepEqual(cellFormats('\\textbf{a} and \\textbf{b}').layers, [])
  assert.equal(setCellFormat('.824', 'textbf', true), '\\textbf{.824}')
  assert.equal(setCellFormat('\\textbf{.824}', 'textbf', true), '\\textbf{.824}')
  assert.equal(setCellFormat('\\textit{\\textbf{.824}}', 'textbf', false), '\\textit{.824}')
  assert.equal(setCellFormat('{\\bf .824}', 'textbf', false), '.824')
  assert.equal(setCellFormat('\\textbf{\\textit{$x$ \\& y}}', null), '$x$ \\& y')
  assert.equal(setCellFormat('', 'textbf', true), '')
  assert.equal(setCellFormat('plain', null), 'plain')
  // \textbf does not reach into math: a cell that is one formula is made bold from the inside.
  assert.equal(setCellFormat('$.824$', 'textbf', true), '$\\mathbf{.824}$')
  assert.deepEqual(cellFormats('$\\mathbf{.824}$'), { layers: ['textbf'], inner: '$.824$' })
  assert.equal(setCellFormat('$\\mathbf{.824}$', 'textbf', false), '$.824$')
  assert.equal(setCellFormat('$\\mathbf{.824}$', 'textit', true), '\\textit{$\\mathbf{.824}$}')
  assert.equal(setCellFormat('\\textit{$x$}', 'textbf', true), '\\textit{$\\mathbf{x}$}')
  assert.equal(setCellFormat('$a$ and $b$', 'textbf', true), '\\textbf{$a$ and $b$}')
  assert.deepEqual(cellFormats('$\\mathbf{a}+b$').layers, [])
})

test("a float's caption is its own, not the first panel's", () => {
  const body = '\\centering\n\\begin{subfigure}{0.4\\linewidth}\\includegraphics{a}\\caption{Left}\\end{subfigure}\n\\begin{minipage}{0.4\\linewidth}\\caption{Right}\\end{minipage}\n\\caption{Both \\emph{panels}.}\\label{fig:x}'
  const caption = floatCaption(body)
  assert.equal(caption.value, 'Both \\emph{panels}.')
  assert.equal(body.slice(caption.start, caption.end), 'Both \\emph{panels}.')
  assert.equal(body.slice(caption.commandStart, caption.after), '\\caption{Both \\emph{panels}.}')
  assert.equal(floatCaption('\\includegraphics{a}\\caption{Only}').value, 'Only')
  assert.equal(floatCaption('\\begin{subfigure}{1cm}\\caption{Panel}\\end{subfigure}'), null)
})

test('theorems, proofs and keywords are text with a heading, not fragments to compile', () => {
  const main = [
    '\\documentclass{article}', '\\newtheorem{thm}{Theorem}[section]', '\\newtheorem{lem}[thm]{Lemma}', '\\begin{document}',
    '\\begin{IEEEkeywords}', 'pretraining, evaluation', '\\end{IEEEkeywords}',
    '\\section{One}',
    '\\begin{thm}[Main]\\label{t:main}', 'Every $x$ is $y$.', '\\end{thm}',
    '\\begin{lem}', 'A helper.', '\\end{lem}',
    '\\begin{proof}', 'By induction.', '', 'Second step.', '\\end{proof}',
    '\\begin{restatable}[Again]{thm}{mainagain}', 'Restated.', '\\end{restatable}',
    '\\begin{comment}', 'never shown', '\\end{comment}',
    '\\begin{subequations}', '\\begin{align}', 'a &= b', '\\end{align}', '\\end{subequations}',
    '\\end{document}',
  ].join('\n')
  const doc = parseDocument({ 'main.tex': main }, 'main.tex')
  const text = doc.blocks.filter(block => block.type === 'para').map(block => [block.lead ? `${block.lead.title} ${block.lead.number ?? ''}${block.lead.note ? ` (${block.lead.note})` : ''}`.trim() : '', block.source, Boolean(block.italic), Boolean(block.qed)])
  assert.deepEqual(text, [
    ['Index Terms', 'pretraining, evaluation', false, false],
    ['Theorem 1.1 (Main)', 'Every $x$ is $y$.', true, false],
    ['Lemma 1.2', 'A helper.', true, false],          // shares the theorem counter, numbered within the section
    ['Proof', 'By induction.', false, false],
    ['', 'Second step.', false, true],                // the end-of-proof mark goes on the last paragraph
    ['Theorem 1.3 (Again)', 'Restated.', true, false],
  ])
  assert.equal(doc.labels['t:main'].number, '1.1')
  assert.equal(doc.blocks.filter(block => block.type === 'raw').length, 0)
  assert.equal(doc.blocks.filter(block => block.type === 'equation').length, 1)
  assert.ok(!main.includes('never shown') || !doc.blocks.some(block => (block.source ?? '').includes('never shown')))
})

test('a table row remembers the extra space after it', () => {
  const table = tabularOf('\\begin{tabular}{l}\na\\\\[-2pt]\nb\\\\[4pt]\nc\\\\\n\\hline\nd\n\\end{tabular}')
  assert.deepEqual(table.rows.map(row => [row.cells[0].source, row.after ?? null]), [['a', '-2pt'], ['b', '4pt'], ['c', null], ['d', null]])
  assert.equal(table.rows[3].rules[0].plain, true)     // \hline adds no space; booktabs rules do
})
