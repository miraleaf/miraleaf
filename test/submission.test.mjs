import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'
import { analyzeProject, countProject, countText, statementsIn } from '../shared/wordcount.js'
import { LIMITS, PRESETS, checkSubmission, imageInfo, normalizeProfile, presetProfile, printedSize, resolveGraphics, tally } from '../shared/submission.js'
import { submissionTools } from '../lib/agent/external-submission.mjs'
import { boot, client } from './helpers.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

/** A project directory as { path: text } plus its file list. */
function readProject(dir) {
  const texts = {}
  const files = []
  const walk = rel => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const file = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(file)
      else { files.push({ path: file, size: fs.statSync(path.join(dir, file)).size }); if (/\.(tex|bib|sty|cls)$/.test(entry.name)) texts[file] = fs.readFileSync(path.join(dir, file), 'utf8') }
    }
  }
  walk('')
  return { texts, files }
}

const doc = (body, preamble = '') => `\\documentclass{article}\n${preamble}\n\\begin{document}\n${body}\n\\end{document}\n`
const check = (texts, profile = {}, extra = {}) => checkSubmission({ analysis: analyzeProject(texts, 'main.tex'), profile, texts, files: Object.keys(texts).map(file => ({ path: file, size: texts[file].length })), ...extra })
const ids = result => result.findings.map(finding => `${finding.level}:${finding.id}`)
const has = (result, id, level) => result.findings.some(finding => finding.id === id && (!level || finding.level === level))

/* ---------------------------- image fixtures --------------------------- */

const u32 = value => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes }
function png(width, height, dpi) {
  const chunk = (type, data) => Buffer.concat([u32(data.length), Buffer.from(type), data, u32(0)])
  const density = dpi ? [chunk('pHYs', Buffer.concat([u32(Math.round(dpi / 0.0254)), u32(Math.round(dpi / 0.0254)), Buffer.from([1])]))] : []
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])])), ...density, chunk('IDAT', Buffer.alloc(4)), chunk('IEND', Buffer.alloc(0))])
}
function jpeg(width, height, dpi) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, dpi ? 1 : 0, (dpi ?? 1) >> 8, (dpi ?? 1) & 255, (dpi ?? 1) >> 8, (dpi ?? 1) & 255, 0, 0])
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])])
}
function tiff(width, height, dpi) {
  const entries = [[256, 4, 1, width], [257, 4, 1, height], [282, 5, 1, 8 + 2 + 4 * 12 + 4], [296, 3, 1, 2]]
  const out = Buffer.alloc(8 + 2 + entries.length * 12 + 4 + 8)
  out.write('II*\0', 0, 'latin1')
  out.writeUInt32LE(8, 4)
  out.writeUInt16LE(entries.length, 8)
  entries.forEach(([tag, type, count, value], index) => {
    const at = 10 + index * 12
    out.writeUInt16LE(tag, at); out.writeUInt16LE(type, at + 2); out.writeUInt32LE(count, at + 4)
    if (type === 3) out.writeUInt16LE(value, at + 8); else out.writeUInt32LE(value, at + 8)
  })
  out.writeUInt32LE(dpi, 10 + entries.length * 12 + 4)
  out.writeUInt32LE(1, 10 + entries.length * 12 + 8)
  return out
}

/* -------------------------------- counting ----------------------------- */

test('words: Latin by word, Chinese and Japanese by character', () => {
  assert.deepEqual(countText('A state-of-the-art, 5-way method: 61.2% of 10,000 items (e.g. these).'), { latin: 10, cjk: 0, punct: 0, words: 10 })
  // As a word processor's 字数: every character, punctuation marks included.
  assert.deepEqual(countText('我们提出一种新方法。'), { latin: 0, cjk: 10, punct: 1, words: 10 })
  assert.deepEqual(countText('基于 Transformer 的模型在 ImageNet 上达到 85.3% 的准确率'), { latin: 3, cjk: 13, punct: 0, words: 16 })
  assert.deepEqual(countText('ひらがなとカタカナ'), { latin: 0, cjk: 9, punct: 0, words: 9 })
  assert.deepEqual(countText('他说：“你好”——然后……走了。'), { latin: 0, cjk: 16, punct: 8, words: 16 })
  // Quotes and dashes are characters only next to Chinese or Japanese text.
  assert.deepEqual(countText('A “quoted” word — and… more'), { latin: 5, cjk: 0, punct: 0, words: 5 })
  assert.deepEqual(countText('  — … !? '), { latin: 0, cjk: 0, punct: 0, words: 0 })
  assert.equal(countText("it's the authors' don’t").words, 4)
})

test('the sample paper: counts, and texcount agrees where it is installed', t => {
  const { texts } = readProject(path.join(root, 'templates/paper'))
  const counts = countProject(texts, 'main.tex')
  assert.equal(counts.abstract.words, 65)
  assert.equal(counts.body.words, 180)
  assert.equal(counts.total.words, 245)
  assert.deepEqual(counts.sections.map(section => [section.title, section.words, section.path]), [['Introduction', 83, 'sections/introduction.tex'], ['Method', 49, 'sections/method.tex'], ['Experiments', 48, 'sections/experiments.tex']])
  assert.equal(counts.captions.words, 15)
  assert.equal(counts.tableCells.words, 14)
  assert.deepEqual([counts.figures, counts.tables, counts.equations, counts.inlineMath, counts.citations], [1, 1, 1, 8, 2])
  assert.deepEqual([counts.title.text, counts.title.chars, counts.title.words, counts.title.line], ['Masked Patch Pretraining for Few-Shot Recognition: A Miraleaf Sample Paper', 74, 10, 11])
  assert.equal(counts.abstract.line, 18)
  assert.ok(counts.files.includes('figures/mask-ratio.tex'))
  let output
  try { output = execFileSync('texcount', ['-inc', '-total', 'main.tex'], { cwd: path.join(root, 'templates/paper'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch { t.diagnostic('texcount is not installed: comparison skipped'); return }
  const read = label => Number(output.match(new RegExp(`${label}: (\\d+)`))[1])
  assert.equal(read('Words in text'), counts.abstract.words + counts.body.words)
  assert.equal(read('Words outside text \\(captions, etc\\.\\)'), counts.captions.words + counts.footnotes.words)
  assert.equal(read('Number of math inlines'), counts.inlineMath)
  assert.equal(read('Number of math displayed'), counts.equations)
})

test('what is and is not a word', () => {
  const texts = {
    'main.tex': doc(`\\maketitle
\\begin{abstract}
We study caf\\'e na\\"{\\i}ve Gy\\H{o}ri graphs. % a comment with many many words
Accuracy is 61.2\\% on $n$ nodes~\\cite{a,b} (see Table~\\ref{tab:x}).
\\end{abstract}
\\keywords{graphs; caf\\'es, na\\"ive readers}
\\section{Introduction}\\label{sec:intro}
The \\ours{} method is \\textbf{fast}\\footnote{Much faster than \\emph{before}.} and state-of-the-art --- really.
\\newcommand{\\later}{these four words here}
%TC:ignore
None of this sentence is counted at all.
%TC:endignore
Read \\url{https://example.org/a%20b} and \\href{https://example.org}{this page}. \\lowercase{Unknown} commands keep their text.
\\[ E = mc^2 \\label{eq:e} \\]
\\begin{align} a &= b \\\\ c &= d \\end{align}
Inline $x$, \\(y\\) and \\ensuremath{z}. \\verb|some code| ends.
\\input{more}
\\section*{Data and code availability}
All data are public.
\\paragraph{Funding} None was received.
\\section{Conclusion}
Three words here.
\\bibliographystyle{plain}
\\bibliography{refs}
\\appendix
\\section{Proofs}
Appendix text of five words.
`, '\\title{A Study of Caf\\\'es:\\\\ Graphs}\n\\author{Ada Example\\thanks{Supported by X.} \\and Ben Sample}\n\\newcommand{\\ours}{Our Great Tool}\n\\newcommand{\\twice}[1]{#1 and #1}'),
    'more.tex': '\\subsection{Details}\nIncluded text has \\twice{two words} in it.\n\\begin{table}\\caption{A caption of five words.}\\label{tab:x}\\begin{tabular}{lc} Cell one & 2 \\\\ \\end{tabular}\\end{table}\n\\begin{figure*}\\includegraphics[width=\\textwidth]{fig}\\caption[Short]{Another caption.}\\end{figure*}\n\\begin{lstlisting}\nnot words = 1\n\\end{lstlisting}\n',
    'refs.bib': '@article{a, title={A}}\n@article{b, title={B}}\n',
  }
  const analysis = analyzeProject(texts, 'main.tex')
  const counts = countProject(texts, 'main.tex')
  // "We study café naïve Győri graphs. Accuracy is 61.2% on nodes (see Table)."
  assert.equal(counts.abstract.words, 13)
  assert.deepEqual(counts.keywords.items, ['graphs', 'cafes', 'naive readers'])
  assert.deepEqual([counts.title.text, counts.title.words], ['A Study of Cafes: Graphs', 5])
  // Introduction: "The Our Great Tool method is fast and state-of-the-art really." (10) + "Read and this page." (4)
  // + "Unknown commands keep their text." (5) + "Inline, and." (2) + \verb as one word + "ends." (2) + Details: "Included text has two words and two words in it." (10)
  assert.deepEqual(counts.sections.map(section => [section.title, section.words, section.kind]), [['Introduction', 33, 'body'], ['Data and code availability', 7, 'statements'], ['Conclusion', 3, 'body'], ['Proofs', 5, 'appendix']])
  assert.equal(counts.body.words, 36)
  assert.equal(counts.statements.words, 7)
  assert.equal(counts.appendix.words, 5)
  assert.equal(counts.footnotes.words, 4)
  assert.equal(counts.captions.words, 7)
  assert.equal(counts.tableCells.words, 3)
  assert.equal(counts.total.words, 13 + 36 + 4)
  assert.deepEqual([counts.figures, counts.tables, counts.equations, counts.inlineMath, counts.citations], [1, 1, 2, 4, 2])
  assert.deepEqual(analysis.statements.map(statement => statement.kind).sort(), ['codeAvailability', 'dataAvailability', 'funding'])
  assert.deepEqual(Object.keys(analysis.labels).sort(), ['eq:e', 'sec:intro', 'tab:x'])
  assert.deepEqual(analysis.labels['tab:x'], { path: 'more.tex', line: 3, kind: 'table' })
  assert.deepEqual(analysis.graphics.map(graphic => [graphic.file, graphic.options, graphic.wide, graphic.path, graphic.line]), [['fig', 'width=\\textwidth', true, 'more.tex', 4]])
  assert.equal(analysis.authors.raw.includes('Ada Example'), true)
  assert.deepEqual(analysis.floats.map(float => [float.type, float.captions.map(caption => caption.words)]), [['table', [5]], ['figure', [2]]])
})

test('a Chinese paper: characters count, statements and keywords are found', () => {
  const texts = {
    'main.tex': `\\documentclass{ctexart}
\\title{基于掩码预训练的小样本识别}
\\author{张三\\footnote{基金项目：国家自然科学基金（12345678）。}}
\\begin{document}
\\maketitle
\\begin{abstract}
本文提出一种新方法，在 ImageNet 上取得 85.3\\% 的准确率。
\\end{abstract}
\\textbf{关键词：} 小样本学习；掩码预训练；视觉 Transformer

\\section{引言}
自监督预训练已成为获得可迁移视觉特征的默认方式\\cite{ito2022}。
\\section{方法}
我们将图像划分为 $N$ 个图像块。
\\section*{致谢}
感谢匿名审稿人。
\\section*{利益冲突声明}
作者声明不存在利益冲突。
\\bibliography{refs}
\\end{document}
`,
  }
  const counts = countProject(texts, 'main.tex')
  assert.deepEqual([counts.title.text, counts.title.chars], ['基于掩码预训练的小样本识别', 13])
  // 17 characters, 2 punctuation marks, "ImageNet" and "85.3%".
  assert.deepEqual(counts.abstract, { latin: 2, cjk: 19, punct: 2, words: 21, chars: 36, path: 'main.tex', line: 6 })
  assert.deepEqual(counts.keywords.items, ['小样本学习', '掩码预训练', '视觉 Transformer'])
  assert.deepEqual(counts.sections.map(section => [section.title, section.words, section.kind]), [['引言', 24, 'body'], ['方法', 13, 'body'], ['致谢', 8, 'statements'], ['利益冲突声明', 12, 'statements']])
  // The keywords line is not main text.
  assert.deepEqual([counts.body.cjk, counts.body.punct, counts.body.latin, counts.lead], [37, 2, 0, null])
  assert.equal(counts.cjk, true)
  const kinds = analyzeProject(texts, 'main.tex').statements.map(statement => statement.kind).sort()
  assert.deepEqual(kinds, ['acknowledgements', 'competingInterests', 'funding'])
  assert.deepEqual(statementsIn('数据可用性声明'), ['dataAvailability'])
  assert.deepEqual(statementsIn('作者贡献'), ['authorContributions'])
  assert.deepEqual(statementsIn('伦理声明'), ['ethics'])
  assert.deepEqual(statementsIn('Introduction'), [])
  assert.deepEqual(statementsIn('Declaration of competing interest'), ['competingInterests'])
  assert.deepEqual(statementsIn('CRediT authorship contribution statement'), ['authorContributions'])
})

test('an abstract that is a chapter or a bold lead-in; front matter that is not text', () => {
  // A thesis: the abstract is a chapter, and there are two.
  const thesis = { 'main.tex': '\\documentclass{book}\n\\begin{document}\n\\chapter*{摘要}\n本文研究小样本识别。\n\n\\textbf{关键词：}小样本；识别\n\\chapter*{Abstract}\nThis thesis studies few-shot recognition.\n\\chapter{绪论}\n正文从这里开始。\n\\end{document}\n' }
  let counts = countProject(thesis, 'main.tex')
  assert.deepEqual(counts.abstract, { latin: 0, cjk: 10, punct: 1, words: 10, chars: 10, path: 'main.tex', line: 3 })
  assert.deepEqual(counts.abstracts.map(abstract => [abstract.title, abstract.words, abstract.line]), [['摘要', 10, 3], ['Abstract', 5, 7]])
  assert.deepEqual([counts.body.words, counts.total.words, counts.keywords.items], [8, 23, ['小样本', '识别']])
  assert.deepEqual(counts.sections.map(section => [section.title, section.words, section.kind]), [['摘要', 10, 'abstract'], ['Abstract', 5, 'abstract'], ['绪论', 8, 'body']])
  const limit = check(thesis, { limits: { abstractWords: 8 } }).findings[0]
  assert.deepEqual([limit.level, limit.detail.en, limit.path, limit.line], ['error', '10 / 8', 'main.tex', 3])
  // A contest paper: "摘要" in bold, then the text, then the keywords.
  const contest = { 'main.tex': doc('\\begin{center}\\Large 共享单车调度\\end{center}\n\\textbf{摘要}\n\n本文建立了选址模型。\n\n\\textbf{关键词：}选址；模型\n\\newpage\n\\section{问题重述}\n共享单车。') }
  counts = countProject(contest, 'main.tex')
  assert.deepEqual([counts.abstract.words, counts.abstract.line, counts.keywords.count, counts.lead?.words], [10, 5, 2, 6])
  assert.deepEqual(counts.sections.map(section => [section.title, section.words]), [['问题重述', 5]])
  // AAAI's links block is front matter; pseudo-code is a display item.
  counts = countProject({ 'main.tex': doc('\\begin{links}\\link{Code}{https://example.org/code}\\end{links}\n\\section{Method}\nFour words of text.\n\\begin{algorithm}\\caption{Search.}\\begin{algorithmic}\\State pick the best node\\end{algorithmic}\\end{algorithm}') }, 'main.tex')
  assert.deepEqual([counts.body.words, counts.lead, counts.captions.words], [4, null, 1])
})

test('statements written as lead-ins, journal commands and environments', () => {
  const texts = {
    'main.tex': doc(`\\section{Results}
Five words of main text.

\\textbf{Data availability.} The data are on Zenodo.

\\noindent\\textbf{Author contributions:} A.E. wrote the paper.

More main text follows here.

\\begin{acks}
We thank the reviewers.
\\end{acks}
Back to the text.
\\conflictsofinterest{The authors declare none.}
`),
  }
  const analysis = analyzeProject(texts, 'main.tex')
  assert.deepEqual(analysis.statements.map(statement => [statement.kind, statement.line]), [['dataAvailability', 7], ['authorContributions', 9], ['acknowledgements', 13], ['competingInterests', 17]])
  const counts = countProject(texts, 'main.tex')
  // Statement paragraphs are not main text: only the three plain sentences are (5 + 5 + 4).
  assert.equal(counts.body.words, 14)
  assert.equal(counts.statements.words, 7 + 6 + 4 + 4)
})

/* --------------------------------- checks ------------------------------ */

test('limits: hard, soft, partial, minimum, and the thing missing', () => {
  const texts = { 'main.tex': doc('\\begin{abstract}One two three four five six.\\end{abstract}\n\\keywords{a, b}\n\\section{S}\nSeven words are in this body text.\n\\begin{figure}\\caption{Cap one two.}\\label{f}\\end{figure}\nSee \\ref{f}.', '\\title{Short}') }
  let result = check(texts, { limits: { abstractWords: 6, mainWords: 20, titleChars: 5, keywordsMin: 2, keywordsMax: 3, figuresTables: 1, captionWords: 3, references: 5 } })
  assert.deepEqual(tally(result.findings), { error: 0, warn: 0, info: 0, ok: 8 })
  result = check(texts, { limits: { abstractWords: 5, mainWords: 7, totalWords: 14, titleChars: 4, keywordsMin: 3, keywordsMax: 1, figuresTables: 0.4, figures: 1, captionWords: 2 }, soft: ['mainWords'], partial: ['totalWords'] })
  assert.deepEqual(ids(result).sort(), ['error:limit.abstractWords', 'error:limit.captionWords', 'error:limit.keywordsMax', 'error:limit.keywordsMin', 'error:limit.titleChars', 'info:limit.totalWords', 'ok:limit.figures', 'warn:limit.mainWords'])
  const abstract = result.findings.find(finding => finding.id === 'limit.abstractWords')
  assert.deepEqual([abstract.detail.en, abstract.path, abstract.line], ['6 / 5', 'main.tex', 4])
  assert.equal(result.findings.find(finding => finding.id === 'limit.keywordsMin').detail.en, '2 / ≥ 3')
  assert.match(result.findings.find(finding => finding.id === 'limit.totalWords').detail.zh, /下限/)
  // No abstract, no title: a limit on them warns instead of passing.
  result = check({ 'main.tex': doc('Text.') }, { limits: { abstractWords: 100, titleChars: 50, mainWords: 10 } })
  assert.deepEqual(ids(result).sort(), ['ok:limit.mainWords', 'warn:limit.abstractWords', 'warn:limit.titleChars'])
  assert.equal(check({ 'main.tex': doc('Text.') }).findings.length, 0)
})

test('required statements, structured abstract, anonymous submission', () => {
  const body = '\\begin{abstract}\\textbf{Background:} X. \\textbf{Methods:} Y. Results: Z.\\end{abstract}\n\\section{Main}\nText.\n\\section*{Data availability}\nPublic.\n\\section*{Acknowledgements}\nThanks.'
  const texts = { 'main.tex': doc(body, '\\author{Ada Example}') }
  let result = check(texts, { statements: ['dataAvailability', 'competingInterests'], structuredAbstract: ['Background', 'Methods', 'Results'] })
  assert.deepEqual(ids(result).sort(), ['error:statement.competingInterests', 'ok:abstract.structure', 'ok:statement.dataAvailability'])
  assert.equal(result.findings.find(finding => finding.id === 'statement.dataAvailability').line, 7)
  result = check(texts, { structuredAbstract: 'Background, Methods, Results, Conclusions' })
  assert.equal(result.findings[0].level, 'error')
  assert.match(result.findings[0].detail.en, /Conclusions$/)
  result = check(texts, { anonymous: true })
  assert.deepEqual(ids(result).sort(), ['error:anonymous.acknowledgements', 'error:anonymous.authors'])
  assert.deepEqual([result.findings.find(finding => finding.id === 'anonymous.authors').line, result.findings.find(finding => finding.id === 'anonymous.acknowledgements').line], [2, 9])
  result = check({ 'main.tex': doc('\\section{Main}\nText.', '\\author{Anonymous Authors}') }, { anonymous: true })
  assert.deepEqual(ids(result), ['ok:anonymous'])
})

test('references and citations that point nowhere, floats nobody refers to', () => {
  const texts = {
    'main.tex': doc(`See Figure~\\ref{fig:a}, \\cref{fig:missing,eq:1} and \\cite{known,unknown}.
\\begin{equation}x\\label{eq:1}\\end{equation}
\\begin{figure}\\caption{A.}\\label{fig:a}\\end{figure}
\\begin{figure}\\caption{B.}\\label{fig:b}\\end{figure}
\\begin{table}\\label{tab:c}\\end{table}
\\begin{figure}\\caption{D.}\\end{figure}
\\begin{lstlisting}[label=lst:x]
code
\\end{lstlisting}
Listing~\\ref{lst:x}. \\label{fig:a}
\\bibliography{refs}`),
    'refs.bib': '@article{known, title={K}}',
  }
  const result = check(texts)
  assert.deepEqual(ids(result).sort(), ['error:cite.unknown', 'error:ref.fig:missing', 'warn:float.figure.2.unreferenced', 'warn:float.figure.3.label', 'warn:float.table.1.caption', 'warn:float.table.1.unreferenced', 'warn:label.duplicate.fig:a'])
  assert.deepEqual([result.findings[0].path, result.findings[0].line], ['main.tex', 4])
  assert.equal(result.counts.references, 2)
  // A bibliography file that is not in the project; citations with no bibliography at all.
  assert.deepEqual(ids(check({ 'main.tex': doc('\\cite{a}\n\\bibliography{gone}') })), ['error:bib.missing.gone.bib'])
  assert.deepEqual(ids(check({ 'main.tex': doc('\\cite{a}') })), ['error:cite.nobib'])
  assert.deepEqual(ids(check({ 'main.tex': doc('\\cite{a}\n\\begin{thebibliography}{9}\\bibitem{a} A. \\bibitem[B]{b} B.\\end{thebibliography}') })), [])
  assert.equal(check({ 'main.tex': doc('\\nocite{*}\n\\bibliography{refs}'), 'refs.bib': '@book{x, title={X}}\n@book{y, title={Y}}\n@string{s = "S"}' }).counts.references, 2)
  // biblatex.
  assert.deepEqual(ids(check({ 'main.tex': doc('\\parencite[see][12]{k} \\textcite{k} \\footcite{zz}\n\\printbibliography', '\\addbibresource{lit.bib}'), 'lit.bib': '@book{k, title={K}}' })), ['error:cite.zz'])
})

test('figure files: missing, a format the engine cannot include, resolution, size, journal formats', () => {
  const texts = { 'main.tex': doc(`\\begin{figure}\\includegraphics[width=\\linewidth]{figures/low}\\includegraphics[width=0.5\\textwidth]{figures/sharp.png}\\caption{A.}\\label{f}\\end{figure}\\ref{f}
\\includegraphics{figures/gone} \\includegraphics[scale=0.25]{figures/photo.jpg} \\includegraphics{scan.tif} \\includegraphics{figures/plot} \\includegraphics{vector.eps} \\includegraphics[width=3in]{figures/big}`) }
  const files = [['figures/low.png', 900], ['figures/sharp.png', 900], ['figures/photo.jpg', 900], ['scan.tif', 900], ['figures/plot.pdf', 20 * 1048576], ['vector.eps', 900], ['figures/big.PNG', 900]].map(([file, size]) => ({ path: file, size }))
  const images = {
    'figures/low.png': imageInfo(png(600, 400)), 'figures/sharp.png': imageInfo(png(1200, 800, 300)), 'figures/photo.jpg': imageInfo(jpeg(3000, 2000, 300)), 'scan.tif': imageInfo(tiff(2000, 1000, 600)),
    'figures/plot.pdf': imageInfo(Buffer.from('%PDF-1.5\n')), 'vector.eps': imageInfo(Buffer.from('%!PS-Adobe-3.0 EPSF-3.0\n')), 'figures/big.PNG': imageInfo(png(900, 900)),
  }
  const analysis = analyzeProject(texts, 'main.tex')
  assert.deepEqual(resolveGraphics(analysis, files, 'pdflatex').map(item => [item.path, item.other]), [['figures/low.png', null], ['figures/sharp.png', null], [null, null], ['figures/photo.jpg', null], [null, 'scan.tif'], ['figures/plot.pdf', null], [null, 'vector.eps'], ['figures/big.PNG', null]])
  let result = checkSubmission({ analysis, profile: {}, files, images, texts })
  assert.deepEqual(ids(result).sort(), ['error:graphic.format.scan.tif', 'error:graphic.missing.figures/gone', 'warn:graphic.format.vector.eps'])
  assert.match(result.findings.find(finding => finding.id === 'graphic.format.scan.tif').label.en, /pdfLaTeX cannot include TIFF/)
  // XeLaTeX includes EPS.
  assert.deepEqual(ids(checkSubmission({ analysis, profile: {}, files, images, texts, engine: 'xelatex' })).sort(), ['error:graphic.format.scan.tif', 'error:graphic.missing.figures/gone'])
  // article, 10pt: \linewidth is 345pt = 4.77in → 600px gives 126 dpi; 0.5\textwidth with 1200px gives 503; the photo at a quarter of its 10in is 1200 dpi; 900px on 3in is 300.
  result = checkSubmission({ analysis, profile: { figures: { minDpi: 300, maxMb: 10, formats: ['tiff', 'eps'] } }, files, images, texts })
  const low = result.findings.filter(finding => finding.id.startsWith('graphic.dpi.'))
  assert.equal(low.length, 1)
  assert.match(low[0].detail.en, /^figures\/low\.png: 600×400 px printed 4\.8 in wide → 126 dpi \(300 required\)$/)
  assert.deepEqual([low[0].path, low[0].line], ['main.tex', 4])
  assert.match(result.findings.find(finding => finding.id === 'graphic.size.figures/plot.pdf').detail.en, /20\.0 MB \(limit 10 MB\)/)
  const formats = result.findings.find(finding => finding.id === 'graphic.formats')
  assert.deepEqual([formats.level, formats.label.en], ['warn', 'The journal takes figures as EPS / TIFF'])
  assert.match(formats.detail.en, /^5 files are not: /)
  assert.deepEqual(printedSize({ options: 'width=0.5\\linewidth', wide: false, container: '0.48\\textwidth' }, { width: 500, height: 500 }, { textwidth: 500, columnwidth: 240, em: 10 }), { widthPt: 120, dpi: 301, stated: true })
  assert.equal(printedSize({ options: 'width=\\dimexpr\\linewidth-2em\\relax' }, { width: 500, height: 500 }, { textwidth: 500, columnwidth: 240, em: 10 }), null)
})

test('image headers', () => {
  assert.deepEqual(imageInfo(png(640, 480)), { format: 'png', width: 640, height: 480, dpi: null })
  assert.deepEqual(imageInfo(png(640, 480, 300)), { format: 'png', width: 640, height: 480, dpi: 300 })
  assert.deepEqual(imageInfo(jpeg(1024, 768, 150)), { format: 'jpg', width: 1024, height: 768, dpi: 150 })
  assert.deepEqual(imageInfo(jpeg(1024, 768)), { format: 'jpg', width: 1024, height: 768, dpi: null })
  assert.deepEqual(imageInfo(tiff(2000, 1000, 600)), { format: 'tiff', width: 2000, height: 1000, dpi: 600 })
  assert.deepEqual(imageInfo(Buffer.from('GIF89a\x10\x00\x20\x00', 'latin1')), { format: 'gif', width: 16, height: 32, dpi: null })
  assert.deepEqual(imageInfo(Buffer.from('%PDF-1.7')), { format: 'pdf', vector: true })
  assert.deepEqual(imageInfo(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')), { format: 'svg', vector: true })
  // A PNG named .jpg is a PNG; bytes that are nothing known fall back to the name, or to null.
  assert.equal(imageInfo(png(10, 10), 'photo.jpg').format, 'png')
  assert.deepEqual(imageInfo(Buffer.from('nothing'), 'a.tiff'), { format: 'tiff', vector: undefined, partial: true })
  assert.equal(imageInfo(Buffer.from('nothing'), 'a.dat'), null)
  assert.equal(imageInfo(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'cut.png').partial, true)
})

/** A JPEG whose density is declared only in EXIF (cameras, Photoshop): JFIF says "no unit". */
function exifJpeg(width, height, dpi, { little = true, unit = 2 } = {}) {
  const tiff = Buffer.alloc(8 + 2 + 2 * 12 + 4 + 8)
  const [u16, u32at] = little ? ['writeUInt16LE', 'writeUInt32LE'] : ['writeUInt16BE', 'writeUInt32BE']
  tiff.write(little ? 'II' : 'MM', 0, 'latin1'); tiff[u16](42, 2); tiff[u32at](8, 4); tiff[u16](2, 8)
  const value = 8 + 2 + 2 * 12 + 4
  ;[[282, 5, 1, value], [296, 3, 1, unit]].forEach(([tag, type, count, content], index) => {
    const at = 10 + index * 12
    tiff[u16](tag, at); tiff[u16](type, at + 2); tiff[u32at](count, at + 4)
    if (type === 3) tiff[u16](content, at + 8); else tiff[u32at](content, at + 8)
  })
  tiff[u32at](dpi, value); tiff[u32at](1, value + 4)
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const plain = jpeg(width, height)
  return Buffer.concat([plain.subarray(0, 20), Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body, plain.subarray(20)])
}

/** A one-page PDF as a converter writes it around bitmaps: `images` are [width, height, extra dictionary text]; `stream`: the page objects inside a compressed object stream (PDF 1.5). */
function pdf(page, images, { stream = false, pages = 1 } = {}) {
  const pageObjects = Array.from({ length: pages }, (unused, index) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page[0]} ${page[1]}] /Contents ${10 + index} 0 R >>`)
  const tree = `<< /Type /Pages /Count ${pages} /Kids [3 0 R] >>`
  const structure = stream
    ? (() => { const body = deflateSync(Buffer.from(`2 0 3 ${tree.length + 1} ${tree}\n${pageObjects.join('\n')}`, 'latin1')); return Buffer.concat([Buffer.from(`8 0 obj\n<< /Type /ObjStm /N 2 /First 8 /Filter /FlateDecode /Length ${body.length} >>\nstream\n`, 'latin1'), body, Buffer.from('\nendstream\nendobj\n', 'latin1')]) })()
    : Buffer.from(`2 0 obj\n${tree}\nendobj\n${pageObjects.map((object, index) => `${3 + index * 20} 0 obj\n${object}\nendobj\n`).join('')}`, 'latin1')
  const pictures = images.map(([width, height, extra = ''], index) => `${40 + index} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ${extra} /Length 4 >>\nstream\nabcd\nendstream\nendobj\n`).join('')
  return Buffer.concat([Buffer.from('%PDF-1.5\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'), structure, Buffer.from(`${pictures}trailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1')])
}

test('a JPEG that declares its density only in EXIF', () => {
  assert.deepEqual(imageInfo(exifJpeg(3000, 2000, 300)), { format: 'jpg', width: 3000, height: 2000, dpi: 300 })
  assert.equal(imageInfo(exifJpeg(3000, 2000, 240, { little: false })).dpi, 240)
  assert.equal(imageInfo(exifJpeg(3000, 2000, 118, { unit: 3 })).dpi, 300, 'dots per centimetre')
  assert.equal(imageInfo(exifJpeg(3000, 2000, 300, { unit: 1 })).dpi, null, 'no unit: an aspect ratio, not a density')
  // A cut-off block is no density, not an error.
  assert.equal(imageInfo(exifJpeg(3000, 2000, 300).subarray(0, 40)).format, 'jpg')
})

test('a PDF figure that is one bitmap is held to the resolution; a drawing with a picture in it is not', () => {
  const inflate = inflateSync
  // The page is the bitmap: 600×400 px on a page 600 pt wide.
  assert.deepEqual(imageInfo(pdf([600, 400], [[600, 400]])), { format: 'pdf', vector: true, bitmap: { width: 600, height: 400, pageWidth: 600 } })
  // With a transparency mask the bitmap is still one picture.
  assert.deepEqual(imageInfo(pdf([300, 200], [[1200, 800, '/SMask 41 0 R'], [1200, 800]])).bitmap, { width: 1200, height: 800, pageWidth: 300 })
  // Page objects inside an object stream (pdfTeX, XeTeX) are read when the caller can inflate, and the file stays a vector figure when it cannot.
  assert.deepEqual(imageInfo(pdf([600, 400], [[600, 400]], { stream: true }), 'a.pdf', { inflate }).bitmap, { width: 600, height: 400, pageWidth: 600 })
  assert.equal(imageInfo(pdf([600, 400], [[600, 400]], { stream: true })).bitmap, undefined)
  // Not judged: a picture that is not the page's shape (a plot with an inset), two pictures, two pages, no picture.
  for (const file of [pdf([600, 400], [[300, 300]]), pdf([600, 400], [[600, 400], [600, 400]]), pdf([600, 400], [[600, 400]], { pages: 2 }), pdf([600, 400], []), Buffer.from('%PDF-1.7')]) assert.deepEqual(imageInfo(file), { format: 'pdf', vector: true })

  const texts = { 'main.tex': doc('\\includegraphics[width=\\linewidth]{shot} \\includegraphics[width=1in]{small} \\includegraphics[width=\\linewidth]{plot}') }
  const files = ['shot.pdf', 'small.pdf', 'plot.pdf'].map(path => ({ path, size: 900 }))
  const images = { 'shot.pdf': imageInfo(pdf([600, 400], [[600, 400]])), 'small.pdf': imageInfo(pdf([600, 400], [[600, 400]])), 'plot.pdf': imageInfo(pdf([600, 400], [[300, 300]])) }
  const result = checkSubmission({ analysis: analyzeProject(texts, 'main.tex'), profile: { figures: { minDpi: 300 } }, files, images, texts })
  // \linewidth is 4.77 in: 600 px → 126 dpi; the same file one inch wide is 600 dpi.
  const low = result.findings.filter(finding => finding.id.startsWith('graphic.dpi.'))
  assert.deepEqual(low.map(finding => finding.detail.en), ['shot.pdf: a bitmap inside the PDF, 600×400 px printed 4.8 in wide → 126 dpi (300 required)'])
  assert.match(low[0].detail.zh, /^shot\.pdf：PDF 里是一张位图，600×400 像素/)
  // Without a required resolution nothing is said.
  assert.deepEqual(ids(checkSubmission({ analysis: analyzeProject(texts, 'main.tex'), profile: {}, files, images, texts })), [])
})

test('two abstracts: each one is held to the limit', () => {
  const zh = '本文研究掩码图像预训练在小样本识别中的作用。'.repeat(8)
  const en = 'This paper studies masked pretraining for few-shot recognition. '.repeat(40)
  const texts = { 'main.tex': `\\documentclass{ctexart}\\begin{document}\n\\section*{摘要}\n${zh}\n\\section*{Abstract}\n${en}\n\\section{引言}\n正文。\n\\end{document}` }
  const analysis = analyzeProject(texts, 'main.tex')
  const found = profile => checkSubmission({ analysis, profile, texts }).findings.filter(finding => finding.id.startsWith('limit.abstract')).map(finding => [finding.id, finding.level, finding.label.en, finding.detail.en, finding.line])
  assert.deepEqual(found({ limits: { abstractWords: 250 } }), [['limit.abstractWords.2', 'error', 'Abstract words · Abstract', '320 / 250', 4], ['limit.abstractWords', 'ok', 'Abstract words · 摘要', '176 / 250', 2]])
  assert.deepEqual(found({ limits: { abstractWords: 250 }, soft: ['abstractWords'] }).map(finding => finding[1]), ['warn', 'ok'])
  assert.deepEqual(found({ limits: { abstractWords: 400, abstractChars: 200 } }).map(finding => finding.slice(0, 2)), [['limit.abstractChars.2', 'error'], ['limit.abstractWords', 'ok'], ['limit.abstractWords.2', 'ok'], ['limit.abstractChars', 'ok']])
  // One abstract: as before.
  const one = { 'main.tex': doc('\\begin{abstract}Short one.\\end{abstract}') }
  assert.deepEqual(checkSubmission({ analysis: analyzeProject(one, 'main.tex'), profile: { limits: { abstractWords: 250 } }, texts: one }).findings.filter(finding => finding.id.startsWith('limit.')).map(finding => [finding.id, finding.label.en, finding.detail.en]), [['limit.abstractWords', 'Abstract words', '2 / 250']])
})

test('markers left in the text', () => {
  const result = check({ 'main.tex': doc('Done. TODO: rewrite this. % TODO in a comment is fine\n\\todo{cite someone} See Figure ??.\n\\lipsum[1-2]\nNo METHODOLOGY or todos here.', '\\newcommand{\\TODO}{later}') })
  assert.deepEqual(result.findings.map(finding => [finding.level, finding.label.en, finding.detail.en, finding.line]), [['warn', 'Leftover marker', '\\todo{cite someone}', 5], ['warn', '"??" in the text', '??', 5], ['warn', 'Filler text', '\\lipsum', 6], ['warn', 'Leftover marker', 'TODO', 4]])
})

/* -------------------------------- profiles ----------------------------- */

test('profiles: only what is known is kept; a changed preset is custom', () => {
  assert.deepEqual(normalizeProfile(null), { preset: 'custom', limits: {}, soft: [], partial: [], statements: [], figures: { formats: [], minDpi: null, maxMb: null }, structuredAbstract: [], anonymous: false })
  const profile = normalizeProfile({ preset: 'nope', limits: { abstractWords: '250', mainWords: -3, bogus: 9, titleChars: 'x' }, soft: ['abstractWords', 'mainWords', 'bogus'], statements: ['funding', 'nonsense', 'ethics'], figures: { formats: ['TIF', 'jpeg', 'docx'], minDpi: 299.6, maxMb: '2.55' }, structuredAbstract: ' Background ; Methods,, ', anonymous: 1, extra: true })
  assert.deepEqual(profile, { preset: 'custom', limits: { abstractWords: 250 }, soft: ['abstractWords'], partial: [], statements: ['funding', 'ethics'], figures: { formats: ['tiff', 'jpg'], minDpi: 300, maxMb: 2.6 }, structuredAbstract: ['Background', 'Methods'], anonymous: true })
  for (const preset of PRESETS) {
    assert.equal(normalizeProfile(presetProfile(preset.id)).preset, preset.id)
    assert.equal(normalizeProfile(JSON.parse(JSON.stringify(presetProfile(preset.id)))).preset, preset.id)
    assert.equal(normalizeProfile({ ...presetProfile(preset.id), anonymous: !presetProfile(preset.id).anonymous }).preset, 'custom')
    // Every preset says where its numbers were read and when, and sets nothing the checks do not know.
    assert.ok(preset.source.length && preset.source.every(url => /^https:\/\//.test(url)), preset.id)
    assert.match(preset.checked, /^\d{4}-\d\d-\d\d$/)
    assert.ok(preset.note.zh && preset.note.en)
    assert.deepEqual(Object.keys(preset.profile.limits ?? {}).filter(key => !LIMITS.some(limit => limit.key === key)), [])
    assert.deepEqual(presetProfile(preset.id), normalizeProfile(presetProfile(preset.id)))
  }
  assert.deepEqual(presetProfile('plos-one').figures, { formats: ['eps', 'tiff'], minDpi: 300, maxMb: 10 })
  assert.deepEqual(presetProfile('nature').statements, ['dataAvailability', 'competingInterests', 'authorContributions'])
})

/* --------------------------- server and agent -------------------------- */

test('routes: report, fingerprint, profile, roles, token scopes; the agent tool', async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    const bob = client(app.base)
    const carol = client(app.base)
    await alice.register('alice-sub@example.com', 'Alice')
    await bob.register('bob-sub@example.com', 'Bob')
    await carol.register('carol-sub@example.com', 'Carol')
    const { data: { id } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const url = `/api/projects/${id}/submission`

    let report = (await alice.get(url)).data
    assert.deepEqual(Object.keys(report).sort(), ['counts', 'engine', 'findings', 'fingerprint', 'presets', 'profile'])
    assert.deepEqual([report.counts.abstract.words, report.counts.body.words, report.counts.references, report.profile.preset, report.findings.length], [65, 180, 2, 'custom', 0])
    assert.deepEqual(report.presets.map(preset => preset.id), PRESETS.map(preset => preset.id))
    assert.deepEqual((await alice.get(`${url}?have=${report.fingerprint}`)).data, { fingerprint: report.fingerprint, unchanged: true })

    // A live edit changes the fingerprint and the counts.
    const main = (await alice.get(`/api/projects/${id}`)).data.files.find(file => file.path === 'main.tex')
    app.docs.replace(main.id, app.docs.text(main.id).replace('This sample project shows', 'TODO This sample project plainly shows'))
    const edited = (await alice.get(`${url}?have=${report.fingerprint}`)).data
    assert.notEqual(edited.fingerprint, report.fingerprint)
    assert.equal(edited.counts.abstract.words, 67)
    assert.deepEqual(edited.findings.map(finding => [finding.level, finding.id, finding.path, finding.line]), [['warn', 'marker.main.tex.19.todo', 'main.tex', 19]])

    // The profile: stored per project, normalized, part of the fingerprint.
    const put = await alice.call('PUT', `${url}/profile`, { ...presetProfile('nature'), junk: 1 })
    assert.equal(put.status, 200)
    assert.equal(put.data.profile.preset, 'nature')
    assert.notEqual(put.data.fingerprint, edited.fingerprint)
    assert.deepEqual(put.data.findings.filter(finding => finding.level === 'error').map(finding => finding.id), ['statement.dataAvailability', 'statement.competingInterests', 'statement.authorContributions'])
    assert.equal((await alice.get(url)).data.profile.preset, 'nature')
    assert.equal(JSON.parse(app.sql.get("SELECT value FROM project_meta WHERE project_id=? AND key='submission'", id).value).limits.titleChars, 75)
    assert.equal((await alice.call('PUT', `${url}/profile`, { limits: { abstractWords: 60 }, figures: { minDpi: 300 } })).data.profile.preset, 'custom')
    assert.equal((await alice.call('PUT', `${url}/profile`, [1, 2])).status, 400)

    // A figure file: its header is read on the server.
    const low = png(300, 200)
    assert.equal((await alice.call('POST', `/api/projects/${id}/files?path=figures/low.png`, low)).status, 201)
    app.docs.replace(main.id, app.docs.text(main.id).replace('\\input{sections/introduction}', '\\includegraphics[width=\\linewidth]{figures/low}\\includegraphics{figures/absent}\n\\input{sections/introduction}'))
    report = (await alice.get(url)).data
    const figures = report.findings.filter(finding => finding.id.startsWith('graphic.'))
    assert.deepEqual(figures.map(finding => [finding.level, finding.id]), [['error', 'graphic.missing.figures/absent'], ['warn', 'graphic.dpi.figures/low.png.27']])
    assert.match(figures[1].detail.en, /300×200 px printed 6\.5 in wide → 46 dpi \(300 required\)/)
    assert.equal(report.findings.find(finding => finding.id === 'limit.abstractWords').level, 'error')

    // Roles: a viewer reads, only editors set the profile; strangers see nothing.
    const invite = await alice.post(`/api/projects/${id}/invites`, { role: 'viewer' })
    await bob.post(`/api/invites/${invite.data.token}/accept`)
    assert.equal((await bob.get(url)).status, 200)
    assert.equal((await bob.call('PUT', `${url}/profile`, {})).status, 403)
    assert.equal((await carol.get(url)).status, 404)
    assert.equal((await client(app.base).get(url)).status, 401)
    // Narrow tokens do not reach these routes.
    for (const scope of ['library', 'ontology', 'agent']) {
      const token = (await alice.post('/api/tokens', { name: scope, projectId: id, scope })).data.token
      const response = await fetch(`${app.base}${url}`, { headers: { authorization: `Bearer ${token}` } })
      assert.equal(response.status, 403, scope)
    }

    // The agent tool gives the same data, in English, problems first.
    const [tool] = submissionTools
    assert.equal(tool.name, 'submission_check')
    const services = { sql: app.sql, docs: app.docs, projects: app.projects }
    const brief = await tool.run({ projectId: id, services }, tool.input.parse({}))
    assert.deepEqual([brief.counts.abstract.words, brief.counts.main_text, brief.profile.journal, brief.profile.limits.abstractWords], [67, 180, 'custom', 60])
    assert.deepEqual(brief.counts.sections.map(section => [section.title, section.words, section.file]), [['Introduction', 83, 'sections/introduction.tex'], ['Method', 49, 'sections/method.tex'], ['Experiments', 48, 'sections/experiments.tex']])
    assert.ok(brief.findings.length && brief.findings.every(finding => finding.level === 'error' || finding.level === 'warn'))
    assert.deepEqual(brief.findings.find(finding => finding.what === 'Abstract words'), { level: 'error', what: 'Abstract words', detail: '67 / 60', file: 'main.tex', line: 18 })
    const all = await tool.run({ projectId: id, services }, { problems_only: false })
    assert.equal(all.findings.length, report.findings.length)
    assert.deepEqual(all.summary, tally(report.findings))
    assert.doesNotThrow(() => JSON.stringify(all))
  } finally {
    await app.stop()
  }
})
