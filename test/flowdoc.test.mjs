import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { flowDocument, plainText } from '../shared/flowdoc.js'

// The paper as display blocks for a client that draws it itself (the iOS app): shared/flowdoc.js.

const templates = fileURLToPath(new URL('../templates/', import.meta.url))

function template(name) {
  const root = path.join(templates, name)
  const texts = {}
  const assets = []
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) { if (entry.name !== 'preview') walk(path.join(dir, entry.name), `${prefix}${entry.name}/`) }
      else if (/\.(tex|bib|sty|cls|bst)$/.test(entry.name)) texts[prefix + entry.name] = fs.readFileSync(path.join(dir, entry.name), 'utf8')
      else assets.push(prefix + entry.name)
    }
  }
  walk(root, '')
  return { texts, assets, main: Object.keys(texts).find(file => /\\documentclass/.test(texts[file])) }
}

test('the sample paper as a flow: title, numbered sections, citations, references, a table', () => {
  const { texts, assets, main } = template('paper')
  const flow = flowDocument(texts, main, { assets, today: '26 November 2026' })
  assert.match(flow.title, /^Masked Patch Pretraining/)
  const title = flow.blocks.find(block => block.type === 'title')
  assert.deepEqual(title.authors.map(lines => plainText(lines[0])), ['Ada Example', 'Ben Sample'])
  assert.equal(plainText(title.date), '26 November 2026')
  // Given the date in two scripts, a paper prints it in its own, whatever language its reader's interface is in.
  const dates = { latin: 'November 26, 2026', cjk: '2026年11月26日' }
  assert.equal(plainText(flowDocument(texts, main, { assets, today: dates }).blocks.find(block => block.type === 'title').date), dates.latin)
  const chinese = template('zh-article')
  chinese.texts[chinese.main] = chinese.texts[chinese.main].replace(/\\date\{[^}]*\}/, '\\date{\\today}')
  assert.equal(plainText(flowDocument(chinese.texts, chinese.main, { assets: chinese.assets, today: dates }).blocks.find(block => block.type === 'title').date), dates.cjk)
  assert.deepEqual(flow.outline.map(item => `${item.number} ${item.text}`), ['1 Introduction', '2 Method', '3 Experiments'])

  // plain.bst numbers the list by name, so the first citation of the text is [2, 1], as in the PDF.
  const cites = flow.blocks.flatMap(block => block.runs ?? []).filter(run => run.t === 'cite')
  assert.equal(cites[0].v, '[2, 1]')
  const list = flow.blocks.find(block => block.type === 'bibliography')
  assert.deepEqual(list.entries.map(entry => entry.label), ['[1]', '[2]'])
  assert.match(plainText(list.entries[0].runs), /^Mathilde Caron/)

  const refs = flow.blocks.flatMap(block => block.runs ?? []).filter(run => run.t === 'ref')
  assert.deepEqual(refs.map(run => `${run.label}=${run.v}`), ['tab:main=1', 'fig:ratio=1'])
  const table = flow.blocks.find(block => block.type === 'table')
  assert.equal(table.head, 1)
  assert.deepEqual(table.rows.map(row => row.map(cell => plainText(cell.runs))), [['Method', '1-shot acc. (%)', 'Params (M)'], ['Supervised baseline', '61.2', '5.4'], ['Masked pretraining (ours)', '68.4', '5.4']])
  const equation = flow.blocks.find(block => block.type === 'equation')
  assert.equal(equation.rows[0].number, '1')
  assert.ok(!equation.rows[0].tex.includes('\\label'))
  // A plot drawn by TeX has no image a client could show.
  assert.equal(flow.blocks.find(block => block.type === 'figure').drawn, true)
  // \paragraph{Setup.} runs into its paragraph, in bold.
  const setup = flow.blocks.find(block => block.type === 'para' && block.runs[0]?.v === 'Setup.')
  assert.equal(setup.runs[0].b, true)
})

test('every block and every table cell points at its own source', () => {
  const { texts, assets, main } = template('paper')
  const flow = flowDocument(texts, main, { assets })
  for (const block of flow.blocks) {
    assert.ok(texts[block.file] !== undefined, block.file)
    assert.ok(block.start >= 0 && block.end <= texts[block.file].length && block.start <= block.end, block.id)
    if (block.type === 'para') assert.equal(texts[block.file].slice(block.start, block.end), block.source)
    if (block.type === 'heading' && block.edit) assert.equal(texts[block.file].slice(block.edit.start, block.edit.end), plainText(block.runs))
    if (block.type === 'list') for (const item of block.items) assert.equal(texts[block.file].slice(item.start, item.end), item.source)
    if (block.type === 'table') {
      for (const cell of block.rows.flat()) assert.ok(cell.start >= block.start && cell.end <= block.end && cell.start <= cell.end, block.id)
      assert.deepEqual(block.rows[1].map(cell => texts[block.file].slice(cell.start, cell.end)), ['Supervised baseline', '61.2', '5.4'])
    }
  }
  assert.equal(new Set(flow.blocks.map(block => block.id)).size, flow.blocks.length)
})

test('inline LaTeX becomes styled runs', () => {
  const source = String.raw`\documentclass{article}\newcommand{\R}{\mathbb{R}}\newcommand{\term}[1]{\emph{#1}}
\begin{document}
A \textbf{bold} and {\it slanted} word, \texttt{code}, $x \in \R$, a \term{macro}, OPEN-quotes'' -- and Caf\'e\footnote{A note with \emph{stress}.}; see \url{https://example.org} and \href{https://example.org/a}{here}. 100\% \& more~text.
\end{document}`.replace('OPEN-', '\u0060\u0060')
  const flow = flowDocument({ 'main.tex': source }, 'main.tex')
  const para = flow.blocks.find(block => block.type === 'para')
  const text = para.runs.map(run => run.t === 'text' ? run.v : `<${run.t}>`).join('')
  assert.equal(text, 'A bold and slanted word, code, <math>, a macro, “quotes” – and Café<note>; see <link> and <link>. 100% & more\u00a0text.')
  const styled = style => para.runs.filter(run => run[style]).map(run => run.v)
  assert.deepEqual(styled('b'), ['bold'])
  assert.deepEqual(styled('i'), ['slanted', 'macro'])
  assert.deepEqual(styled('code'), ['code'])
  assert.equal(para.runs.find(run => run.t === 'math').tex, String.raw`x \in \R`)
  assert.deepEqual(para.runs.filter(run => run.t === 'link').map(run => [run.v, run.url]), [['https://example.org', 'https://example.org'], ['here', 'https://example.org/a']])
  assert.equal(plainText(para.notes[0]), 'A note with stress.')
})

test('author–year citations and every template', () => {
  const source = String.raw`\documentclass{article}\usepackage{natbib}
\begin{document}
As \citet{lee2020} show \citep[p.~3]{lee2020,kim2021}.
\bibliographystyle{plainnat}
\bibliography{refs}
\end{document}`
  const bib = '@article{lee2020,author={Lee, Ann and Park, Bo and Cho, Dan},title={One},journal={J},year={2020}}\n@article{kim2021,author={Kim, Eun},title={Two},journal={J},year={2021}}\n'
  const flow = flowDocument({ 'main.tex': source, 'refs.bib': bib }, 'main.tex')
  assert.deepEqual(flow.blocks.flatMap(block => block.runs ?? []).filter(run => run.t === 'cite').map(run => run.v), ['Lee et al. (2020)', '(Lee et al., 2020; Kim, 2021, p. 3)'])

  // A line break between two Chinese characters is not a space (as ctex sets it); next to a word it is.
  const zh = flowDocument({ 'main.tex': '\\documentclass{ctexart}\\begin{document}\n再用少量\n标注样本，\nsee the\nnext line。\n\\end{document}' }, 'main.tex')
  assert.equal(zh.blocks.find(block => block.type === 'para').runs[0].v, '再用少量标注样本， see the next line。')

  for (const name of fs.readdirSync(templates).filter(entry => fs.existsSync(path.join(templates, entry, 'template.json')))) {
    const { texts, assets, main } = template(name)
    const made = flowDocument(texts, main, { assets })
    assert.ok(made.blocks.length > 0, name)
    assert.doesNotThrow(() => JSON.stringify(made), name)
  }
})
