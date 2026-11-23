import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chineseNumber, detectLayout, engineHint, footnoteRanges, isCiteCommand, parseBib, parseDocument, parseInline, parsePreamble, romanNumeral, scriptOf } from '../shared/texdoc.js'
import { tokens, wordChanges } from '../shared/align.js'

/** Every text file of a template, by project path. */
function template(name) {
  const root = fileURLToPath(new URL(`../templates/${name}/`, import.meta.url))
  const texts = {}
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel)
      else if (/\.(tex|bib)$/.test(entry.name)) texts[rel] = fs.readFileSync(path.join(dir, entry.name), 'utf8')
    }
  }
  walk(root, '')
  return texts
}
const layoutOf = source => detectLayout(parsePreamble(source))
const article = body => ({ 'main.tex': `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n` })

test('a book: chapters, numbering within the chapter, front and back matter, the appendix', () => {
  const doc = parseDocument(template('thesis'), 'main.tex')
  assert.equal(doc.layout.chapters, true)
  assert.equal(doc.layout.secnum, 2)
  assert.equal(doc.layout.titlepage, true)
  assert.deepEqual([doc.layout.twoside, doc.layout.openright, doc.layout.headings], [false, false, 'headings'])
  const headings = doc.blocks.filter(block => block.type === 'heading')
  assert.deepEqual(headings.filter(block => block.level === 'chapter').map(block => [block.number, block.prefix ?? null, block.text.source, block.matter, Boolean(block.starred)]), [
    [null, null, 'Abstract', 'front', true],
    ['1', 'Chapter 1', 'Introduction', 'main', false],
    ['2', 'Chapter 2', 'Counting Annotations', 'main', false],
    ['3', 'Chapter 3', 'Results', 'main', false],
    ['A', 'Appendix A', 'The Sample', 'main', false],
  ])
  assert.deepEqual(headings.filter(block => block.level === 'section').map(block => block.number), ['1.1', '1.2', '1.3', '2.1', '2.2', '3.1', '3.2', '3.3'])
  assert.deepEqual(doc.blocks.filter(block => block.type === 'equation').map(block => block.number), ['2.1', '2.2'])
  assert.deepEqual(doc.blocks.filter(block => block.type === 'figure' || block.type === 'table').map(block => `${block.type} ${block.number}`), ['figure 2.1', 'table 2.1', 'table 3.1', 'table A.1'])
  assert.equal(doc.blocks.find(block => block.lead?.title === 'Proposition').lead.number, '2.1')
  assert.deepEqual([doc.labels['ch:method'], doc.labels['sec:why'], doc.labels['eq:group'], doc.labels['tab:sample'], doc.labels['prop:bounds']].map(label => `${label.kind} ${label.number}`), ['chapter 2', 'section 1.1', 'equation 2.2', 'table A.1', 'theorem 2.1'])
  // what draws nothing but moves the pages on
  assert.deepEqual(doc.blocks.filter(block => block.type === 'matter').map(block => block.value), ['front', 'main', 'back'])
  assert.equal(doc.blocks.filter(block => block.type === 'break').length, 8, '\\include breaks the page before and after each of four files')
  assert.deepEqual(doc.blocks.filter(block => block.type === 'toc').map(block => block.kind), ['toc'])
  assert.equal(doc.blocks.find(block => block.type === 'title').page, true)
  assert.equal(doc.blocks.find(block => block.type === 'bibliography').matter, 'back')
  assert.deepEqual(doc.citations, ['sherman2008used', 'eisenstein1979printing', 'jardine1990studied', 'jackson2001marginalia', 'blair2010too', 'grafton1997footnote'])
  // every source range still points at what it says
  for (const block of headings) assert.equal(doc.blocks[0] && template('thesis')[block.file].slice(block.text.start, block.text.end), block.text.source)
})

test('parts, starred chapters, counters numbered within sections, and an article left as it was', () => {
  const book = parseDocument({ 'main.tex': '\\documentclass{report}\n\\begin{document}\n\\part{One}\n\\chapter{A}\n\\section{S}\n\\subsubsection{deep}\n\\chapter*{Unnumbered}\n\\begin{figure}\\caption{c}\\end{figure}\n\\part{Two}\n\\chapter{B}\n\\begin{equation}x\\end{equation}\n\\end{document}' }, 'main.tex')
  const heads = book.blocks.filter(block => block.type === 'heading').map(block => [block.level, block.number, block.prefix ?? null])
  assert.deepEqual(heads, [['part', 'I', 'Part I'], ['chapter', '1', 'Chapter 1'], ['section', '1.1', null], ['subsubsection', null, null], ['chapter', null, null], ['part', 'II', 'Part II'], ['chapter', '2', 'Chapter 2']])
  assert.equal(book.blocks.find(block => block.type === 'figure').number, '1.1', 'a starred chapter does not start the figures again')
  assert.equal(book.blocks.find(block => block.type === 'equation').number, '2.1')
  const plain = parseDocument(article('\\section{A}\\label{s}\n\\begin{equation}x\\end{equation}\n\\begin{figure}\\caption{c}\\end{figure}\n\\clearpage\n\\tableofcontents\n\\appendix\n\\section{B}'), 'main.tex')
  assert.equal(plain.layout.chapters, false)
  assert.deepEqual(plain.blocks.filter(block => block.type !== 'break' && block.type !== 'toc').map(block => [block.type, block.number ?? null]), [['heading', '1'], ['equation', 1], ['figure', 1], ['heading', 'A']])
  assert.deepEqual(plain.blocks.filter(block => block.type === 'break' || block.type === 'toc').map(block => block.kind), ['page', 'toc'])
  const within = parseDocument({ 'main.tex': '\\documentclass{article}\n\\usepackage{amsmath}\n\\numberwithin{equation}{section}\n\\begin{document}\n\\section{A}\n\\begin{equation}x\\end{equation}\n\\section{B}\n\\begin{equation}y\\end{equation}\n\\begin{equation}z\\end{equation}\n\\end{document}' }, 'main.tex')
  assert.deepEqual(within.blocks.filter(block => block.type === 'equation').map(block => block.number), ['1.1', '2.1', '2.2'])
  assert.equal(parseDocument({ 'main.tex': '\\documentclass{book}\n\\begin{document}\n\\begin{titlepage}\n\\centering\n{\\Huge Title}\n\\end{titlepage}\n\\thispagestyle{empty}\nText\n\\end{document}' }, 'main.tex').blocks.map(block => block.type).join(' '), 'break para break pagestyle para')
  assert.equal(romanNumeral(14), 'XIV')
})

test('footnotes: where their text is in the source, marks and texts apart', () => {
  const source = 'A fact.\\footnote{First, with \\emph{emphasis} and a {group}.} % not \\footnote{this}\nMore\\footnotemark[3] text\\footnote[7]{Second \\footnote{inner}.}\n\\footnotetext[3]{Late.}'
  const found = footnoteRanges(source)
  assert.deepEqual(found.map(item => [item.command, source.slice(item.textStart, item.textEnd)]), [['footnote', 'First, with \\emph{emphasis} and a {group}.'], ['footnote', 'Second \\footnote{inner}.'], ['footnotetext', 'Late.']])
  for (const item of found) assert.equal(source[item.start], '\\')
  const nodes = parseInline('a\\footnotemark[2] b\\footnotemark c\\footnotetext[2]{t}')
  assert.deepEqual(nodes.filter(node => node.t === 'cmd').map(node => [node.name, node.raw]), [['footnotemark', '\\footnotemark[2]'], ['footnotemark', '\\footnotemark '], ['footnotetext', '\\footnotetext[2]{t}']])
})

test('biblatex and natbib: the citation commands, their arguments, the style in use', () => {
  for (const name of ['cite', 'citep', 'citet', 'citeauthor', 'parencite', 'Parencite', 'textcite', 'footcite', 'autocite', 'smartcite', 'supercite', 'fullcite', 'footfullcite', 'cites', 'parencites', 'autocites', 'nocite']) assert.ok(isCiteCommand(name), name)
  for (const name of ['section', 'recite', 'excite', 'textbf', 'footnote']) assert.ok(!isCiteCommand(name), name)
  const [cite, , multi, , tail] = parseInline('\\parencite[see][23]{a,b} and \\parencites[1]{x}[2][3]{y,z}{kept} \\footcite{k}{not an argument}')
  assert.deepEqual(cite.args, [{ optional: true, value: 'see' }, { optional: true, value: '23' }, { value: 'a,b' }])
  assert.equal(multi.raw, '\\parencites[1]{x}[2][3]{y,z}{kept}')
  assert.equal(tail.raw, '\\footcite{k}')
  const doc = parseDocument(article('See \\textcite{b} and \\parencites{c}[4]{a,b}.\\footcite[12]{d}\n\n\\nocite{*}\n\\printbibliography[title={Works cited}]'), 'main.tex')
  assert.deepEqual([doc.citations, doc.nocite], [['b', 'c', 'a', 'd'], true])
  assert.equal(doc.blocks.find(block => block.type === 'bibliography').title, 'Works cited')
  const style = preamble => { const { system, kind, format, sort, superscript, autocite } = layoutOf(`\\documentclass{article}\n${preamble}\n\\begin{document}`).bib; return [system, kind, format, sort, superscript, autocite].join(' ') }
  assert.equal(style('\\usepackage{biblatex}'), 'biblatex numeric biblatex name false plain')
  assert.equal(style('\\usepackage[style=authoryear,backend=biber]{biblatex}'), 'biblatex authoryear biblatex name false inline')
  assert.equal(style('\\usepackage[style=alphabetic,sorting=none]{biblatex}'), 'biblatex alphabetic biblatex cite false plain')
  assert.equal(style('\\usepackage[style=verbose-ibid]{biblatex}'), 'biblatex verbose biblatex name false footnote')
  assert.equal(style('\\usepackage[notes]{biblatex-chicago}'), 'biblatex verbose chicago name false footnote')
  assert.equal(style('\\usepackage[style=apa]{biblatex}'), 'biblatex authoryear apa name false inline')
  assert.equal(style('\\usepackage[style=gb7714-2015]{biblatex}'), 'biblatex numeric gb7714 cite true superscript')
  assert.equal(style('\\usepackage[style=gb7714-2015ay]{biblatex}'), 'biblatex authoryear gb7714 name false inline')
  assert.equal(style('\\usepackage{gbt7714}\n\\bibliographystyle{gbt7714-numerical}'), 'natbib numeric gb7714 cite true inline')
  assert.equal(style('\\usepackage{gbt7714}\n\\bibliographystyle{gbt7714-author-year}'), 'natbib authoryear gb7714 name false inline')
  assert.equal(style('\\usepackage[numbers,sort&compress]{natbib}\n\\bibliographystyle{unsrtnat}'), 'natbib numeric plain cite false inline')
  assert.equal(style('\\usepackage{natbib}\n\\bibliographystyle{plainnat}'), 'natbib authoryear plain name false inline')
  assert.equal(style('\\bibliographystyle{unsrt}'), 'bibtex numeric plain cite false inline')
  // a known conference style keeps its own citation kind
  assert.equal(layoutOf('\\documentclass{article}\n\\usepackage{aaai2027}\n\\begin{document}').cite, 'authoryear')
  assert.deepEqual(parsePreamble('\\documentclass{article}\n\\usepackage{biblatex}\n\\addbibresource{refs.bib}\n\\addbibresource[label=x]{more.bib}\n\\begin{document}').bibresources, ['refs.bib', 'more.bib'])
})

test('Chinese, Japanese and other languages: what the class and the packages say, and what the text says', () => {
  const ctex = layoutOf('\\documentclass[a4paper]{ctexart}\n\\begin{document}')
  assert.deepEqual([ctex.cjk, ctex.lang, ctex.indentfirst, ctex.ctexHeadings, ctex.headings], ['zh', 'zh', true, true, 'headings'])
  assert.ok(Math.abs(ctex.size - 10.54) < 0.01 && Math.abs(ctex.leading - 16.44) < 0.01, '五号 on 1.3 × 1.2 leading')
  assert.ok(Math.abs(ctex.parindent - 2 * ctex.size) < 0.01)
  assert.ok(Math.abs(ctex.sizes.footnotesize - 7.53) < 0.01 && Math.abs(ctex.sizes.Large - 15.06) < 0.01)
  assert.deepEqual([ctex.names.figure, ctex.names.table, ctex.names.abstract, ctex.names.ref, ctex.names.contents], ['图', '表', '摘要', '参考文献', '目录'])
  assert.deepEqual(ctex.section, ['Large', 'center', 'bold'])
  const small4 = layoutOf('\\documentclass[zihao=-4]{ctexrep}\n\\linespread{1.5}\n\\begin{document}')
  assert.ok(Math.abs(small4.size - 12.045) < 0.01 && Math.abs(small4.leading - 12.045 * 1.2 * 1.5) < 0.01)
  assert.deepEqual([small4.chapters, small4.headings], [true, 'plain'])
  const book = parseDocument({ 'main.tex': '\\documentclass{ctexbook}\n\\begin{document}\n\\chapter{绪论}\n\\section{背景}\n\\chapter{方法}\n\\appendix\n\\chapter{数据}\n\\end{document}' }, 'main.tex')
  assert.deepEqual(book.blocks.filter(block => block.level === 'chapter').map(block => block.prefix), ['第一章', '第二章', '附录 A'])
  assert.equal(chineseNumber(12), '十二'); assert.equal(chineseNumber(20), '二十'); assert.equal(chineseNumber(101), '一百零一')
  const pkg = layoutOf('\\documentclass{article}\n\\usepackage[UTF8]{ctex}\n\\begin{document}')
  assert.deepEqual([pkg.cjk, pkg.lang, pkg.names.figure, pkg.ctexHeadings, pkg.section[1]], ['zh', 'zh', '图', false, 'left'], 'the package translates the names and leaves the headings')
  const plain = layoutOf('\\documentclass[scheme=plain]{ctexart}\n\\begin{document}')
  assert.deepEqual([plain.cjk, plain.lang, plain.names.figure], ['zh', 'en', 'Figure'])
  assert.deepEqual([layoutOf('\\documentclass{article}\n\\usepackage{xeCJK}\n\\begin{document}').cjk, layoutOf('\\documentclass{ltjsarticle}\n\\begin{document}').cjk, layoutOf('\\documentclass{article}\n\\usepackage{kotex}\n\\begin{document}').cjk], ['zh', 'ja', 'ko'])
  // no CJK package at all: the text decides
  const han = '这是一段没有任何中文宏包的文档，但正文全部用中文写成。'.repeat(5)
  assert.equal(parseDocument(article(han), 'main.tex').layout.cjk, 'zh')
  assert.equal(parseDocument(article('An English paper that mentions 中文 once.'), 'main.tex').layout.cjk, null)
  assert.equal(scriptOf('これは日本語の文書です。ひらがなとカタカナと漢字を使います。'.repeat(3)), 'ja')
  const french = layoutOf('\\documentclass[french]{book}\n\\usepackage{babel}\n\\renewcommand{\\figurename}{Fig.}\n\\begin{document}')
  assert.deepEqual([french.lang, french.names.chapter, french.names.contents, french.names.bib, french.names.figure], ['fr', 'Chapitre', 'Table des matières', 'Bibliographie', 'Fig.'])
  assert.equal(layoutOf('\\documentclass{article}\n\\usepackage[ngerman]{babel}\n\\begin{document}').names.ref, 'Literatur')
  assert.ok(Math.abs(layoutOf('\\documentclass[12pt]{report}\n\\usepackage{setspace}\n\\doublespacing\n\\begin{document}').leading - 14.5 * 1.655) < 0.01)   // size12.clo: 12pt on 14.5pt
  // the engine a source needs
  assert.equal(engineHint(template('zh-article')['main.tex']), 'xelatex')
  assert.equal(engineHint('\\documentclass{ctexart}\n\\begin{document}'), 'xelatex')
  assert.equal(engineHint('% !TeX program = lualatex\n\\documentclass{article}'), 'lualatex')
  assert.equal(engineHint(template('thesis')['main.tex']), null)
})

test('a .bib entry keeps every field, full names and its language', () => {
  const entries = parseBib(String.raw`@article{k, author = "Laurens van der Maaten and Geoffrey Hinton and others", title = {Visualizing {D}ata using t-{SNE}}, journal = jmlr # " extra", year = 2008, pages={2579--2605}}
@book{g, author={G{\"o}del, Kurt and Erd\H{o}s, P\'al and {\L}ukasz Kaiser and {World Health Organization}}, title={X}, date={1931-05}, publisher={Springer}, address={Berlin}}
@book{z, author={周志华 and 李, 航}, title={机器学习}, edition={2}, year={2016}}`)
  assert.deepEqual(entries.k.people, [{ family: 'van der Maaten', given: 'Laurens' }, { family: 'Hinton', given: 'Geoffrey' }, { others: true, family: 'others', given: '' }])
  assert.deepEqual(entries.k.fields, { title: 'Visualizing Data using t-SNE', journal: 'jmlr extra', year: '2008', pages: '2579–2605' })
  assert.equal(entries.k.rawTitle, 'Visualizing {D}ata using t-{SNE}')
  assert.deepEqual(entries.g.people.map(person => `${person.given} ${person.family}`.trim()), ['Kurt Gödel', 'Pál Erdős', 'Łukasz Kaiser', 'World Health Organization'])
  assert.equal(entries.g.people[3].literal, true)
  assert.deepEqual([entries.g.year, entries.g.venue, entries.g.lang], ['1931', 'Springer', 'en'])
  assert.deepEqual([entries.z.lang, entries.z.people.map(person => `${person.family}${person.given}`).join('、'), entries.z.fields.edition], ['zh', '周志华、李航', '2'])
  // what short labels have always used is unchanged
  assert.deepEqual([entries.k.authors, entries.k.authorText, entries.k.title, entries.k.venue], [['Maaten', 'Hinton', 'others'], 'Laurens van der Maaten; Geoffrey Hinton; others', 'Visualizing Data using t-SNE', 'jmlr extra'])
})

test('Chinese text is compared character by character', () => {
  assert.deepEqual(tokens('深度学习 deep learning 在2020年').map(token => token.text), ['深', '度', '学', '习', ' ', 'deep', ' ', 'learning', ' ', '在', '2020', '年'])
  assert.deepEqual(wordChanges('自监督预训练已经成为获得可迁移视觉特征的常用方法。', '自监督预训练已经成为获得可迁移视觉表示的主流方法。').map(change => [change.removed, change.added]), [['特征', '表示'], ['常用', '主流']])
  assert.deepEqual(wordChanges('The quick brown fox', 'The slow brown fox').map(change => [change.removed, change.added]), [['quick', 'slow']])
  assert.deepEqual(wordChanges('これは日本語のテストです', 'これは日本語の試験です').map(change => [change.removed, change.added]), [['テスト', '試験']])
})

test('TinyTeX: what a Chinese or a biblatex document needs is installed as a set', async () => {
  const { withCompanions } = await import('../desktop/tex.mjs')
  assert.deepEqual(withCompanions(['ctex']), ['ctex', 'xecjk', 'zhnumber', 'cjk', 'fandol'])
  assert.deepEqual(withCompanions(['biblatex', 'booktabs']), ['biblatex', 'booktabs', 'biber', 'logreq'])
  assert.deepEqual(withCompanions(['biblatex-gb7714-2015', 'biblatex']), ['biblatex-gb7714-2015', 'biblatex', 'biber', 'logreq'])
  assert.deepEqual(withCompanions(['pgf']), ['pgf'])
})

/* ---- pagination: floats, continued paragraphs, notes of the title, two-sided margins ---- */

test('text that goes on after a display, a list or a quotation is the same paragraph', () => {
  const doc = parseDocument({ 'main.tex': [
    '\\documentclass{article}', '\\begin{document}',
    'The estimate is', '\\begin{equation}', '  a = b', '\\end{equation}', 'where the sentence goes on.', '',
    'Three things:', '\\begin{itemize}', '  \\item one', '\\end{itemize}', 'After the list, the same paragraph.', '',
    'A display', '\\[', '  c = d', '\\]', 'continues here.', '',
    'Before.', '\\begin{equation}', '  e = f', '\\end{equation}', '', 'A blank line: a new paragraph.', '',
    '\\begin{quote}', 'Quoted.', '\\end{quote}', 'Right after the quotation.', '',
    'Text runs into', '\\begin{figure}[t]', '\\caption{A float}', '\\end{figure}', 'a float and out of it.', '',
    '\\begin{figure}[t]', '\\caption{Another}', '\\end{figure}', 'After a float that stood between paragraphs.', '',
    '\\section{Next}', 'After a heading.',
    '\\end{document}',
  ].join('\n') }, 'main.tex')
  const continues = Object.fromEntries(doc.blocks.filter(block => block.type === 'para').map(block => [block.source.slice(0, 18), Boolean(block.continues)]))
  assert.deepEqual(continues, {
    'The estimate is': false, 'where the sentence': true, 'Three things:': false, 'After the list, th': true, 'A display': false, 'continues here.': true,
    'Before.': false, 'A blank line: a ne': false, 'Right after the qu': true, 'Text runs into': false, 'a float and out of': true,
    'After a float that': false, 'After a heading.': false,
  })
})

test('\\thanks: where the notes of the title block are in the file', async () => {
  const { thanksRanges } = await import('../shared/texdoc.js')
  const source = '% \\title{Old\\thanks{gone}}\n\\title{A title\\thanks{Supported by a fund.}}\n\\author{Ada\\thanks{First \\emph{University}} \\and Bo\\thanks{Second.}}\n\\date{}\n\\begin{document}\\maketitle\\end{document}'
  const found = thanksRanges(source)
  assert.deepEqual(found.map(item => source.slice(item.textStart, item.textEnd)), ['Supported by a fund.', 'First \\emph{University}', 'Second.'])
  assert.ok(found.every(item => source.slice(item.start, item.start + 7) === '\\thanks' && source[item.end - 1] === '}'))
  assert.deepEqual(thanksRanges('\\title{Plain}\\author{Nobody}'), [])
})

test('a two-sided document: the inner margin changes sides; \\FloatBarrier is kept', () => {
  const layoutOf = source => detectLayout(parsePreamble(source))
  const book = layoutOf('\\documentclass[10pt,a4paper,twoside]{book}\n\\begin{document}')
  // bk10.clo: the inner margin is two fifths of the white, the outer one three fifths (on a4: text from 100 pt on odd pages, from 152 pt on even ones).
  const white = book.page[0] - book.text[0]
  assert.ok(Math.abs(book.margin.left - 0.4 * white) < 1.5 && Math.abs(book.margin.leftEven - 0.6 * white) < 1.5, JSON.stringify(book.margin))
  assert.ok(Math.abs(book.margin.left + book.margin.leftEven - white) < 0.01, 'the two margins swap')
  assert.equal(layoutOf('\\documentclass[oneside]{book}\n\\begin{document}').margin.leftEven, undefined)
  assert.equal(layoutOf('\\documentclass{article}\n\\begin{document}').margin.leftEven, undefined)
  const article = layoutOf('\\documentclass[twoside]{article}\n\\usepackage[a4paper,inner=3cm,outer=2cm]{geometry}\n\\begin{document}')
  assert.ok(Math.abs(article.margin.left - 85.36) < 0.1 && Math.abs(article.margin.leftEven - 56.9) < 0.1, 'geometry: inner on the left of odd pages, outer on the left of even ones')
  const even = layoutOf('\\documentclass[twoside]{book}\n\\usepackage[margin=1in]{geometry}\n\\begin{document}')
  assert.ok(Math.abs(even.margin.left - even.margin.leftEven) < 0.01)
  const doc = parseDocument({ 'main.tex': '\\documentclass{article}\\begin{document}\nText.\n\n\\FloatBarrier\n\\section{References}\n\\clearpage\nMore.\n\\end{document}' }, 'main.tex')
  assert.deepEqual(doc.blocks.filter(block => block.type === 'break').map(block => block.kind), ['barrier', 'page'])
})

test('floats: what the optional argument allows, and the parameters of a class', async () => {
  const { floatParams, placement } = await import('../web/src/visual/floats.js')
  const layout = { leading: 12, size: 10, text: [345, 550] }
  const standard = floatParams({ cls: 'article', raw: '' }, layout)
  assert.deepEqual([standard.topnumber, standard.bottomnumber, standard.totalnumber, standard.topfraction, standard.bottomfraction, standard.textfraction, standard.floatpagefraction], [2, 1, 3, 0.7, 0.3, 0.2, 0.5])
  assert.deepEqual([standard.floatsep, standard.textfloatsep, standard.intextsep], [12, 20, 12])
  assert.equal(floatParams({ cls: 'article', options: ['12pt'], raw: '' }, { ...layout, size: 12, leading: 14.5 }).intextsep, 14)
  const ieee = floatParams({ cls: 'IEEEtran', raw: '' }, layout)
  assert.deepEqual([ieee.topfraction, ieee.bottomnumber, ieee.totalnumber, ieee.dbltopnumber, ieee.floatpagefraction, ieee.club], [0.9, 2, 4, 4, 0.8, 1000])
  assert.ok(Math.abs(ieee.textfloatsep - 18.6) < 0.01)
  const own = floatParams({ cls: 'report', raw: '\\renewcommand{\\topfraction}{.85}\n\\setcounter{totalnumber}{5}\n\\setlength{\\textfloatsep}{10pt}\n% \\setcounter{topnumber}{9}\n\\widowpenalty=10000\n\\makeatletter\\renewcommand{\\fps@figure}{htbp}\\makeatother' }, layout)
  assert.deepEqual([own.topfraction, own.totalnumber, own.textfloatsep, own.topnumber, own.widow, own.fps.figure], [0.85, 5, 10, 2, 10000, 'htbp'])
  assert.deepEqual(placement(undefined, 'figure', standard), { h: false, t: true, b: true, p: true, bang: false })
  assert.deepEqual(placement('!', 'table', standard), { h: false, t: true, b: true, p: true, bang: true })
  assert.deepEqual(placement('!ht', 'figure', standard), { h: true, t: true, b: false, p: false, bang: true })
  assert.deepEqual(placement('', 'figure', standard, true), { h: false, t: true, b: false, p: true, bang: false }, 'a float across both columns: tp')
  assert.equal(placement('H', 'figure', standard), null, 'float.sty: not a float')
  assert.deepEqual(placement(undefined, 'algorithm', standard), { h: true, t: true, b: true, p: true, bang: false })
})

test('floats: LaTeX\'s placement, as the kernel decides it', async () => {
  const { addToCurrent, addToNext, addToPage, columnState, floatColumn, floatParams, pageState, placement } = await import('../web/src/visual/floats.js')
  const params = floatParams({ cls: 'article', raw: '' }, { leading: 12, size: 10, text: [345, 550] })
  const float = (option, height, type = 'figure', wide = false) => ({ type, wide, height, fps: placement(option, type, params, wide) })
  // [h] with room: where it is written; without room it does not go on top by itself (the engine turns h into ht and lets it wait).
  let column = columnState(params, 550)
  assert.equal(addToCurrent(column, float('h', 100), 200, [], params), 'here')
  assert.equal(column.colroom, 550, 'a float in the text takes no room from the column')
  assert.equal(addToCurrent(columnState(params, 550), float('h', 100), 445, [], params), null)
  // [t]: the top of the column it is called in, as long as the text so far and the float fit; two on top, the third waits (topnumber).
  column = columnState(params, 550)
  assert.equal(addToCurrent(column, float('t', 100), 200, [], params), 'top')
  assert.equal(column.colroom, 550 - 100 - 20)
  assert.equal(addToCurrent(column, float('t', 100), 220, [], params), 'top')
  assert.equal(column.colroom, 550 - 100 - 20 - 100 - 12, '\\floatsep between two, \\textfloatsep under the first')
  assert.equal(addToCurrent(column, float('t', 50), 230, [], params), null)
  assert.equal(addToCurrent(columnState(params, 550), float('t', 100), 440, [], params), null, 'no room left for it above the text that is there')
  // More than \topfraction of the column: not on top — unless the author says "!".
  assert.equal(addToCurrent(columnState(params, 550), float('t', 400), 0, [], params), null)
  assert.equal(addToCurrent(columnState(params, 550), float('!t', 400), 0, [], params), 'top')
  // The default (tbp): the top; with the top taken by its two, the bottom (if it is small enough for \bottomfraction).
  column = columnState(params, 550)
  addToCurrent(column, float('t', 60, 'table'), 0, [], params)
  addToCurrent(column, float('t', 60, 'table'), 0, [], params)
  assert.equal(addToCurrent(column, float(undefined, 100), 100, [], params), 'bottom')
  assert.equal(addToCurrent(column, float(undefined, 50), 100, [], params), null, 'one at the bottom (bottomnumber), three in all (totalnumber)')
  // Order within a kind: nothing overtakes a float of its kind that waits; and none goes above one of its kind lower in the column.
  assert.equal(addToCurrent(columnState(params, 550), float('t', 50), 0, [float('p', 300)], params), null)
  assert.equal(addToCurrent(columnState(params, 550), float('t', 50, 'table'), 0, [float('p', 300)], params), 'top', 'a table is not held up by a figure')
  column = columnState(params, 550)
  addToCurrent(column, float('h', 50), 100, [], params)
  assert.equal(addToCurrent(column, float('t', 50), 200, [], params), null)
  // A page with a title or a chapter heading: \@topnum is zero there.
  column = columnState(params, 550)
  column.topnum = 0
  assert.equal(addToCurrent(column, float('t', 50), 100, [], params), null)
  assert.equal(addToCurrent(column, float('!t', 50), 100, [], params), 'top', '"!" counts a used-up counter as one more')
  // [p] never goes into a column of text.
  assert.equal(addToCurrent(columnState(params, 550), float('p', 100), 0, [], params), null)
  assert.equal(addToNext(columnState(params, 550), float('p', 100), [], params), null)
  // The start of a column: a waiting float needs \textfraction of text under it.
  assert.equal(addToNext(columnState(params, 550), float('t', 380), [], params), 'top')
  assert.equal(addToNext(columnState(params, 550), float('!t', 500), [], params), 'top')
  assert.equal(addToNext(columnState(params, 550), float('t', 450), [], params), null)
  // A column of floats: those that may stand on one ("p") and fill more than \floatpagefraction of it together.
  const small = float('tbp', 150)
  const big = float('tbp', 300)
  assert.equal(floatColumn([small], 550, params), null)
  assert.deepEqual(floatColumn([big], 550, params), { taken: [big], rest: [] })
  const second = float('tbp', 150)
  assert.deepEqual(floatColumn([small, second], 550, params)?.taken, [small, second], '150 + 8 + 150 is more than half of 550')
  const top = float('t', 300)
  assert.equal(floatColumn([top, big], 550, params), null, 'a float that may not stand on a page of floats holds back the later ones of its kind')
  assert.deepEqual(floatColumn([top, float('tbp', 300, 'table')], 550, params)?.taken.map(item => item.type), ['table'])
  // \clearpage: every float may, however little they fill; what does not fit goes on the next.
  const forced = floatColumn([top, big, small], 550, params, { force: true })
  assert.deepEqual([forced.taken, forced.rest], [[top], [big, small]])
  assert.deepEqual(floatColumn([small], 550, params, { force: true }), { taken: [small], rest: [] })
  // Across both columns: only on top of a page (or a page of floats), never in a column; one in a column never across.
  const wide = float(undefined, 120, 'figure', true)
  assert.equal(addToCurrent(columnState(params, 550), wide, 0, [], params), null)
  const page = pageState(params)
  assert.equal(addToPage(page, wide, [], params), true)
  assert.equal(page.colht, 550 - 120 - 20, 'the columns under it are shorter')
  assert.equal(addToPage(pageState(params), float('t', 100), [], params), false)
  assert.equal(addToPage(pageState(params), float(undefined, 450, 'figure', true), [], params), false, 'more than \\dbltopfraction of the page')
  assert.deepEqual(floatColumn([float(undefined, 450, 'figure', true)], 550, params, { wide: true })?.taken.length, 1, 'but a page of its own')
})
