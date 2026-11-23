import { dimension, expandMacro, floatCaption, parseBib, parseDocument, parseInline, parseTabular, readGroup, sectionForms, splitRows, stripComments } from '../texdoc.js'
import { alphaLabel, compressNumbers, pagePrefix, referenceParts, shortNames as styleNames, sortReferences, standardReference } from '../bibstyle.js'
import { algorithmLines } from '../algorithm.js'
import { createMath, expandOptional, readTag, specialMacros } from './math.js'
import { ACCENTS, SYMBOLS, accent, colorHex, colorValue, definedColors, ligatures, unverb } from './tex.js'
import { formatEntry, parseBibitems, parseBibtex, shortNames, sortKey } from './bib.js'
import { imageInfo, naturalSize } from './images.js'
import { attr, esc } from './xml.js'

/**
 * LaTeX project → the body of a Word document. The document model is the
 * Visual view's (shared/texdoc.js); this module walks its blocks and writes
 * WordprocessingML: styled paragraphs, Office Math, tables, lists with real
 * numbering, footnotes, bookmarks for cross-references, plain-text citations
 * and a reference list.
 *
 * Rendering is done twice. The first pass learns what the text refers to
 * (labels, citation order) and which images and drawings it needs; the caller
 * fetches those; the second pass writes the final document.
 */

const TWIP = 1440 / 72.27   // twentieths of a point, per TeX point
const EMU = 914400 / 72.27  // English metric units, per TeX point
const CJK_CHAR = /[⺀-鿿가-힯豈-﫿＀-￯]/
/** A line break between two CJK characters: xeCJK and ctex set nothing there. */
const CJK_BREAK = /([\u2e80-\u9fff\u3000-\u303f\uff00-\uffef])[ \t]*\n[ \t]*(?=[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef])/g
const DRAWN = /\\begin\{(tikzpicture|axis|picture|pspicture|forest|tikzcd|circuitikz|pgfpicture|asy|chemfig)\}|\\(tikz|chemfig|xymatrix)\b/
const LISTING = /^\s*\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|alltt|BVerbatim|lstinputlisting)\}/
/** Environments whose content is a float of its own kind. */
const FIGURE_LIKE = /^(wrapfigure|SCfigure|sidewaysfigure|figurehere|teaserfigure)$/
const TABLE_LIKE = /^(wraptable|sidewaystable|SCtable|longtable|supertabular|xltabular|tabu|longtabu)$/
/** Commands that leave nothing on the page (or nothing a Word document keeps). */
const SILENT = new Set(['label', 'vspace', 'hspace', 'vskip', 'hskip', 'index', 'phantom', 'hphantom', 'vphantom', 'pagestyle', 'thispagestyle', 'bibliographystyle', 'noindent', 'centering', 'raggedright', 'raggedleft', 'par', 'indent', 'item',
  'small', 'footnotesize', 'scriptsize', 'tiny', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge', 'sf', 'sffamily', 'linebreak', 'nolinebreak', 'pagebreak', 'nopagebreak', 'newpage', 'clearpage', 'cleardoublepage', 'maketitle', 'appendix', 'toprule', 'midrule', 'bottomrule', 'hline',
  'frenchspacing', 'nonfrenchspacing', 'sloppy', 'fussy', 'smallskip', 'medskip', 'bigskip', 'strut', 'null', 'protect', 'relax', 'allowbreak', 'displaystyle', 'textstyle', 'nobreak', 'leavevmode', 'unskip', 'ignorespaces', 'selectfont', 'footnotemark', 'rule', 'setlength', 'addtolength',
  'setcounter', 'addtocounter', 'stepcounter', 'refstepcounter', 'resizebox', 'vfill', 'vfil', 'nonumber', 'notag', 'qedhere', 'baselineskip', 'linewidth', 'textwidth', 'columnwidth', 'hsize', 'fontsize', 'onecolumn', 'twocolumn', 'balance', 'FloatBarrier',
  'tableofcontents', 'listoffigures', 'listoftables', 'printindex', 'makeatletter', 'makeatother', 'graphicspath', 'bibliography', 'addbibresource', 'printbibliography', 'cmidrule', 'cline', 'addlinespace', 'specialrule', 'arraybackslash', 'usepackage', 'input', 'include',
  'songti', 'heiti', 'kaishu', 'fangsong', 'zihao', 'CJKfamily', 'rowcolors', 'rowcolor', 'cellcolor', 'columncolor', 'arrayrulecolor', 'ignorespacesafterend', 'upshape', 'mdseries', 'rm', 'rmfamily', 'normalfont', 'captionsetup', 'renewcommand', 'newcommand', 'def', 'let', 'bgroup', 'egroup', 'begingroup', 'endgroup', 'lstset', 'hypersetup', 'DeclareMathOperator'])
/**
 * Commands without arguments. The inline parser reads what follows an unknown command as its arguments, so
 * `\allowbreak[J]` (a GB/T 7714 .bbl) would swallow the "[J]": for these, the "arguments" are put back as text.
 */
const NO_ARGUMENT = new Set(['allowbreak', 'relax', 'protect', 'noindent', 'centering', 'raggedright', 'raggedleft', 'par', 'indent', 'newpage', 'clearpage', 'smallskip', 'medskip', 'bigskip', 'strut', 'null', 'nobreak',
  'leavevmode', 'unskip', 'ignorespaces', 'selectfont', 'vfill', 'vfil', 'displaystyle', 'textstyle', 'balance', 'frenchspacing', 'sloppy', 'fussy', 'appendix', 'maketitle', 'songti', 'heiti', 'kaishu', 'fangsong',
  'small', 'footnotesize', 'scriptsize', 'tiny', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge', 'sf', 'sffamily', 'upshape', 'mdseries', 'newblock', 'xspace', 'nolinebreak', 'nopagebreak'])
/** Commands a paper may redefine but whose meaning the exporter must keep. */
const CORE = /^(cite[a-zA-Z]*|[pP]arencite|[tT]extcite|[aA]utocite|footcite|ref|eqref|autoref|[cC]ref|pageref|nameref|footnote|label|url|href|textbf|textit|emph|texttt|textsc|includegraphics|caption|begin|end|item)$/

const AUTOREF = { figure: 'Figure', table: 'Table', section: 'section', subsection: 'subsection', subsubsection: 'subsubsection', chapter: 'chapter', equation: 'Equation', algorithm: 'Algorithm', theorem: 'Theorem', appendix: 'Appendix', part: 'Part' }
/** cleveref: [\cref singular, plural, \Cref singular, plural]. */
const CREF = { figure: ['fig.', 'figs.', 'Figure', 'Figures'], table: ['table', 'tables', 'Table', 'Tables'], section: ['section', 'sections', 'Section', 'Sections'], chapter: ['chapter', 'chapters', 'Chapter', 'Chapters'], appendix: ['appendix', 'appendices', 'Appendix', 'Appendices'], equation: ['eq.', 'eqs.', 'Equation', 'Equations'], algorithm: ['algorithm', 'algorithms', 'Algorithm', 'Algorithms'], theorem: ['theorem', 'theorems', 'Theorem', 'Theorems'], part: ['part', 'parts', 'Part', 'Parts'] }

const prefixOf = number => String(number ?? '').match(/^(.*?)\d+[a-z]?$/)?.[1] ?? ''
const keyOf = fmt => `${fmt.bold ? 'b' : ''}${fmt.italic ? 'i' : ''}${fmt.mono ? 'm' : ''}${fmt.smallcaps ? 'c' : ''}${fmt.underline ? 'u' : ''}${fmt.strike ? 's' : ''}${fmt.sup ? '^' : ''}${fmt.sub ? '_' : ''}${fmt.color ?? ''}${fmt.style ?? ''}`

function rPr(fmt = {}) {
  let out = ''
  if (fmt.style) out += `<w:rStyle w:val="${fmt.style}"/>`
  else if (fmt.mono) out += '<w:rStyle w:val="VerbatimChar"/>'
  if (fmt.style && fmt.mono) out += '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>'
  if (fmt.bold) out += '<w:b/><w:bCs/>'
  if (fmt.italic) out += '<w:i/><w:iCs/>'
  if (fmt.smallcaps) out += '<w:smallCaps/>'
  if (fmt.strike) out += '<w:strike/>'
  if (fmt.color) out += `<w:color w:val="${fmt.color}"/>`
  if (fmt.underline) out += '<w:u w:val="single"/>'
  if (fmt.sup || fmt.sub) out += `<w:vertAlign w:val="${fmt.sup ? 'superscript' : 'subscript'}"/>`
  return out ? `<w:rPr>${out}</w:rPr>` : ''
}
const textRun = (text, fmt) => text ? `<w:r>${rPr(fmt)}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>` : ''

/** Pieces → runs: neighbours of one format are merged and spaces collapse as TeX collapses them. */
function piecesXml(pieces) {
  let out = ''
  let pending = null   // { text, fmt, key }
  let spaced = true    // the output so far ends with a space (or is empty): a leading space is dropped
  const flush = () => { if (pending) { out += textRun(pending.text, pending.fmt); pending = null } }
  for (const piece of pieces) {
    if (piece.k === 't') {
      let text = piece.fmt.verbatim ? piece.text : piece.text.replace(/[ \t\r\n]+/g, ' ')
      if (spaced && !piece.fmt.verbatim) text = text.replace(/^ /, '')
      if (!text) continue
      spaced = text.endsWith(' ')
      const key = keyOf(piece.fmt)
      if (pending && pending.key === key) pending.text += text
      else { flush(); pending = { text, fmt: piece.fmt, key } }
    } else if (piece.k === 'br') {
      if (pending) pending.text = pending.text.replace(/ $/, '')
      flush()
      out += '<w:r><w:br/></w:r>'
      spaced = true
    } else {
      flush()
      out += piece.xml
      spaced = false
    }
  }
  if (pending) pending.text = pending.text.replace(/ $/, '')
  flush()
  return out
}

const piecesText = pieces => pieces.map(piece => piece.k === 't' ? piece.text : piece.k === 'br' ? ' ' : piece.text ?? '').join('').replace(/\s+/g, ' ').trim()

/** Top-level `\begin{env}…\end{env}` ranges for the given environment names. */
function environments(source, names) {
  const found = []
  const pattern = new RegExp(`\\\\begin\\{(${names})\\}`, 'g')
  for (let match; (match = pattern.exec(source));) {
    const name = match[1]
    const inner = new RegExp(`\\\\(begin|end)\\{${name.replace('*', '\\*')}\\}`, 'g')
    inner.lastIndex = match.index
    let depth = 0
    let end = source.length
    for (let step; (step = inner.exec(source));) { depth += step[1] === 'begin' ? 1 : -1; if (depth === 0) { end = step.index + step[0].length; break } }
    found.push({ name, start: match.index, end, bodyStart: match.index + match[0].length, bodyEnd: end - `\\end{${name}}`.length })
    pattern.lastIndex = end
  }
  return found
}

const bracket = (source, at) => {
  if (source[at] !== '[') return null
  let depth = 0
  for (let i = at; i < source.length; i += 1) { if (source[i] === '\\') { i += 1; continue } if (source[i] === '{') depth += 1; else if (source[i] === '}') depth -= 1; else if (source[i] === ']' && depth === 0) return [source.slice(at + 1, i), i + 1] }
  return null
}
const skipSpace = (source, at) => { let i = at; while (/\s/.test(source[i] ?? '')) i += 1; return i }

/** \columncolor of each column of the first tabular: `[model, colour]` or null, in the order of the columns. */
function columnColours(source) {
  const begin = source.match(/\\begin\{(tabular\*?|tabularx|tabulary|array)\}/)
  if (!begin) return []
  let at = begin.index + begin[0].length
  if (begin[1] !== 'tabular' && begin[1] !== 'array') { const width = readGroup(source, skipSpace(source, at)); if (width) at = width[1] }
  const position = bracket(source, skipSpace(source, at))
  if (position) at = position[1]
  const spec = readGroup(source, skipSpace(source, at))
  if (!spec || !spec[0].includes('columncolor')) return []
  const out = []
  const walk = text => {
    let pending = null
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i]
      if ('><@!'.includes(c)) {
        const group = readGroup(text, skipSpace(text, i + 1))
        if (!group) continue
        const colour = c === '>' ? group[0].match(/\\columncolor\s*(\[[^\]]*\])?\s*\{([^{}]*)\}/) : null
        if (colour) pending = [colour[1]?.slice(1, -1), colour[2]]
        i = group[1] - 1
      } else if ('lcrpmbXSCLR'.includes(c)) {
        out.push(pending)
        pending = null
        if (text[i + 1] === '{') { const group = readGroup(text, i + 1); if (group) i = group[1] - 1 }
      } else if (c === '*') {
        const times = readGroup(text, skipSpace(text, i + 1))
        const inner = times && readGroup(text, skipSpace(text, times[1]))
        if (inner) { for (let n = 0; n < Number(times[0]); n += 1) walk(inner[0]); i = inner[1] - 1 }
      }
    }
  }
  walk(spec[0])
  return out
}

const roman = value => { let left = Number(value); if (!Number.isInteger(left) || left <= 0) return String(value); let out = ''; for (const [amount, letters] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) while (left >= amount) { out += letters; left -= amount } return out }

/** The panels of a figure: sub-figures, \subfloat, \subcaptionbox, or minipages with a picture each. */
function panelsOf(body) {
  const panels = []
  const add = (start, end, content, caption, width) => panels.push({ start, end, content, caption: caption ?? '', width })
  for (const env of environments(body, 'subfigure|subtable|subcaptionblock')) {
    let at = skipSpace(body, env.bodyStart)
    const position = bracket(body, at)
    if (position) at = skipSpace(body, position[1])
    const width = readGroup(body, at)
    const inner = body.slice(width ? width[1] : at, env.bodyEnd)
    const caption = floatCaptionOf(inner)
    add(env.start, env.end, caption ? inner.slice(0, caption.commandStart) + inner.slice(caption.after) : inner, caption?.value, width?.[0])
  }
  for (const match of body.matchAll(/\\subfloat\s*/g)) {
    let at = match.index + match[0].length
    const lot = bracket(body, at)
    let caption = lot?.[0]
    if (lot) { at = skipSpace(body, lot[1]); const second = bracket(body, at); if (second) { caption = second[0]; at = skipSpace(body, second[1]) } }
    const content = readGroup(body, at)
    if (content) add(match.index, content[1], content[0], caption, null)
  }
  for (const match of body.matchAll(/\\subcaptionbox\s*/g)) {
    let at = match.index + match[0].length
    const caption = readGroup(body, at)
    if (!caption) continue
    at = skipSpace(body, caption[1])
    const width = bracket(body, at)
    if (width) { at = skipSpace(body, width[1]); const position = bracket(body, at); if (position) at = skipSpace(body, position[1]) }
    const content = readGroup(body, at)
    if (content) add(match.index, content[1], content[0], caption[0], width?.[0])
  }
  if (!panels.length) {
    const boxes = environments(body, 'minipage')
    if (boxes.length > 1 && boxes.every(box => /\\includegraphics|\\begin\{(tikzpicture|tabular)/.test(body.slice(box.bodyStart, box.bodyEnd)))) {
      for (const box of boxes) {
        let at = skipSpace(body, box.bodyStart)
        for (let option; (option = bracket(body, at));) at = skipSpace(body, option[1])
        const width = readGroup(body, at)
        const inner = body.slice(width ? width[1] : at, box.bodyEnd)
        const caption = floatCaptionOf(inner)
        add(box.start, box.end, caption ? inner.slice(0, caption.commandStart) + inner.slice(caption.after) : inner, caption?.value, width?.[0])
        panels[panels.length - 1].plain = true
      }
    }
  }
  panels.sort((a, b) => a.start - b.start)
  // A blank line or \\ between two panels starts a new row.
  for (const [index, panel] of panels.entries()) panel.newRow = index > 0 && /\\\\|\n\s*\n|\\par\b/.test(body.slice(panels[index - 1].end, panel.start))
  return panels
}

/** The short form of a float's caption — \caption[short]{long} — which is what the list of figures prints. */
function shortCaption(body) {
  const match = /\\caption\*?\s*(?=\[)/.exec(body)
  const short = match && bracket(body, match.index + match[0].length)
  return short && short[0].trim() ? short[0] : null
}

function floatCaptionOf(body) {
  const pattern = /\\caption\*?\s*(?:\[[^\]]*\])?\s*\{/g
  const match = pattern.exec(body)
  if (!match) return null
  const group = readGroup(body, match.index + match[0].length - 1)
  return group ? { value: group[0], commandStart: match.index, after: group[1] } : null
}

export function createConverter({ texts, main, assets = [], today = '' }) {
  const doc = parseDocument(texts, main)
  const { layout, preamble } = doc
  const macros = preamble.macros ?? {}
  const special = specialMacros(preamble.raw)
  const math = createMath(macros, special)
  const colors = definedColors(preamble.raw)
  const assetSet = new Set(assets)
  const allSource = Object.entries(texts).filter(([path]) => /\.tex$/i.test(path)).map(([, text]) => text).join('\n')
  const hasPackage = name => preamble.packages.some(item => item.name === name)
  const packageOptions = name => preamble.packages.find(item => item.name === name)?.options ?? []
  const cjk = Boolean(layout.cjk) || /^ctex/.test(preamble.cls) || ['ctex', 'xeCJK', 'CJKutf8', 'CJK', 'luatexja'].some(hasPackage) || ((allSource.match(/[一-鿿぀-ヿ가-힯]/g) ?? []).length > 200)
  const macroName = name => macros[name]?.args === 0 ? macros[name].body : null
  const algorithmOptions = ['algorithm2e', 'algpseudocode', 'algpseudocodex', 'algorithmic', 'algorithmicx', 'algcompatible'].flatMap(packageOptions)
  const given = layout.names ?? {}
  const zh = cjk && (layout.lang ?? 'zh') === 'zh' && (layout.lang === 'zh' || /^ctex/.test(preamble.cls) || hasPackage('ctex'))
  const names = {
    figure: macroName('figurename') ?? preamble.names?.figure ?? (layout.name === 'IEEE' || layout.name === 'LNCS' ? 'Fig.' : given.figure ?? (zh ? '图' : 'Figure')),
    table: macroName('tablename') ?? preamble.names?.table ?? given.table ?? (zh ? '表' : 'Table'),
    abstract: macroName('abstractname') ?? given.abstract ?? (zh ? '摘要' : 'Abstract'),
    references: macroName('refname') ?? macroName('bibname') ?? (layout.chapters ? given.bib : given.ref) ?? (zh ? '参考文献' : 'References'),
    listfigure: macroName('listfigurename') ?? given.listfigure ?? (zh ? '插图' : 'List of Figures'), listtable: macroName('listtablename') ?? given.listtable ?? (zh ? '表格' : 'List of Tables'),
    algorithm: given.algorithm ?? (zh ? '算法' : 'Algorithm'), proof: macroName('proofname') ?? given.proof ?? (zh ? '证明' : 'Proof'), keywords: given.keywords ?? (zh ? '关键词' : 'Keywords'),
    chapter: given.chapter ?? (zh ? ['第', '章'] : 'Chapter'), contents: macroName('contentsname') ?? given.contents ?? (zh ? '目录' : 'Contents'), and: given.and ?? 'and', etal: given.etal && !zh ? given.etal : 'et al.',
  }

  // \title, \author and \date are usually in the preamble; IEEEtran and acmart papers declare them after \begin{document}.
  const declared = name => { const source = stripComments(texts[main] ?? ''); const match = new RegExp(`\\\\${name}\\s*(?:\\[[^\\]]*\\])?\\s*\\{`).exec(source); const group = match && readGroup(source, match.index + match[0].length - 1); return group ? group[0] : '' }
  const head = { source: stripComments(texts[main] ?? '').split('\\maketitle')[0], title: preamble.title ?? declared('title'), author: preamble.author ?? declared('author'), date: preamble.date ?? declared('date') }

  /* ----------------------------- page geometry ---------------------------- */

  const page = layout.page ?? [614.295, 794.97]
  const inch = 72.27
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
  const margins = layout.columns === 1
    ? { left: clamp(layout.margin.left, 0.6 * inch, 1.75 * inch), top: clamp(layout.margin.top, 0.6 * inch, 1.75 * inch) }
    : { left: inch, top: inch }
  margins.right = layout.columns === 1 ? clamp(page[0] - layout.margin.left - layout.text[0], 0.6 * inch, 1.75 * inch) : inch
  margins.bottom = layout.columns === 1 ? clamp(page[1] - layout.margin.top - layout.text[1], 0.6 * inch, 1.75 * inch) : inch
  const wordWidth = page[0] - margins.left - margins.right   // text width of the Word page, TeX points
  const wordHeight = page[1] - margins.top - margins.bottom
  const size = clamp(Math.round(layout.size * 2) / 2, 10.5, 12)

  /* ------------------------------ bibliography ---------------------------- */

  const bst = (stripComments(allSource).match(/\\bibliographystyle\s*\{([^}]+)\}/)?.[1] ?? preamble.bibstyle ?? '').trim()
  const natbib = packageOptions('natbib')
  const SORTED = /^(plain|abbrv|alpha|acm|siam|apalike|plainnat|abbrvnat|splncs\d*|acm-reference-format|amsplain|amsalpha|chicago|apa|agsm|dcu|kluwer|named|newapa|ieee_fullname|aaai\d*|icml\d*|iclr\d*|acl_natbib|acl|ecta|aer)$/i
  const own = layout.bib ?? {}
  const kind = own.kind === 'authoryear' || (own.kind === undefined && layout.cite === 'authoryear') ? 'authoryear' : own.kind === 'verbose' || own.kind === 'authortitle' ? 'verbose' : 'numeric'
  const bib = {
    kind,
    format: own.format === 'gb7714' || /gbt?7714/i.test(bst) ? 'gb7714' : own.format === 'ieee' || /^ieee/i.test(bst) || layout.name === 'IEEE' ? 'ieee' : kind !== 'numeric' || ['apa', 'chicago', 'mla'].includes(own.format) ? 'authoryear' : 'plain',
    superscript: own.superscript ?? (natbib.includes('super') || natbib.includes('superscript')),
    brackets: own.brackets ?? (kind === 'numeric' || natbib.includes('square') ? ['[', ']'] : ['(', ')']),
    sort: own.sort ?? (kind !== 'numeric' || SORTED.test(bst) ? 'name' : 'cite'),
    compress: own.compress ?? (natbib.includes('sort&compress') || natbib.includes('compress') || hasPackage('cite')),
    sortCites: natbib.includes('sort') || natbib.includes('sort&compress') || hasPackage('cite') || own.system === 'biblatex',
    abbreviate: /^(abbrv|ieeetr|acm|siam)/i.test(bst),
    // "(He et al., 2022)" with natbib; AAAI and biblatex's author–year styles leave the comma out.
    yearSeparator: layout.name === 'AAAI' || own.system === 'biblatex' ? ' ' : ', ',
    // natbib's \cite is textual in author–year mode; the conference styles that redefine it make it parenthetical.
    textualCite: kind === 'authoryear' && hasPackage('natbib') && !['AAAI', 'ACL'].includes(layout.name) && own.system !== 'biblatex',
    bareCite: own.system === 'biblatex' && kind === 'authoryear',
    autocite: own.autocite ?? 'inline',
  }
  const entries = {}
  for (const [path, text] of Object.entries(texts)) if (/\.bib$/i.test(path)) Object.assign(entries, parseBibtex(text))
  // biblatex's styles and GB/T 7714 are set by shared/bibstyle.js, which the Visual view uses and which was checked entry by entry
  // against TeX: the Word list is the same list. Plain BibTeX and natbib styles keep the generic layouts of bib.js.
  const style = own.system === 'biblatex' || bib.format === 'gb7714' ? { ...own, format: bib.format === 'gb7714' ? 'gb7714' : own.format, kind: own.kind ?? bib.kind } : null
  const styleEntries = {}
  if (style) for (const [path, text] of Object.entries(texts)) if (/\.bib$/i.test(path)) Object.assign(styleEntries, parseBib(text))
  // A .bbl beside the main file is the reference list exactly as the paper's style set it.
  const bblPath = [main.replace(/\.tex$/i, '.bbl'), ...Object.keys(texts).filter(path => /\.bbl$/i.test(path))].find(path => texts[path] !== undefined && /\\bibitem/.test(texts[path]))
  const inlineList = environments(stripComments(allSource), 'thebibliography')[0]
  const written = bblPath ? parseBibitems(texts[bblPath]) : inlineList ? parseBibitems(stripComments(allSource).slice(inlineList.start, inlineList.end)) : null

  const graphicsDirs = ['', ...[...(stripComments(preamble.raw).match(/\\graphicspath\s*\{((?:\s*\{[^}]*\})+)\s*\}/)?.[1] ?? '').matchAll(/\{([^}]*)\}/g)].map(match => match[1].replace(/^\.\//, ''))]
  function findAsset(name, from) {
    const dir = from && from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : ''
    const clean = name.trim().replace(/^\.\//, '').replace(/^"|"$/g, '')
    for (const base of graphicsDirs.flatMap(prefix => [prefix + clean, dir + prefix + clean])) {
      for (const extension of ['', '.pdf', '.png', '.jpg', '.jpeg', '.PNG', '.JPG', '.JPEG', '.eps', '.gif', '.svg']) if (assetSet.has(base + extension)) return base + extension
    }
    return null
  }
  const subequationRanges = new Map()
  const lineAt = (file, offset) => (texts[file] ?? '').slice(0, offset).split('\n').length
  const hasChapters = doc.blocks.some(block => block.type === 'heading' && (block.level === 'chapter' || block.level === 'part'))
  /* ------------------------------ section numbers -------------------------- */

  // \thesection as the class or the paper defines it (IEEEtran refers to "IV-A2" and heads its sections "IV.", "A.", "2)"):
  // read by the document model, as the Visual view reads it.
  const forms = sectionForms(preamble, layout, hasChapters)
  /** "4.1.2" as the paper prints it: in a reference, or (`heading`) at the head of the section itself. */
  const sectionNumber = (number, heading = false) => heading ? forms.heading(number) : forms.reference(number)
  const shownNumber = info => info?.kind === 'section' ? sectionNumber(info.number) : info?.number

  const headingLevel = level => ({ part: 1, chapter: 1, section: hasChapters ? 2 : 1, subsection: hasChapters ? 3 : 2, subsubsection: hasChapters ? 4 : 3, paragraph: 4, subparagraph: 4 }[level] ?? 3)

  /**
   * One pass over the document. `known` is what the previous pass learned,
   * `resolved` the images and drawings fetched so far (by request key).
   */
  function render({ known = null, resolved = new Map() } = {}) {
    const now = { labels: new Map(), anchors: new Map(), cited: [], citedAll: false, titles: new Map(), floats: [] }
    const requests = new Map()
    const footnotes = []
    const lists = []
    const media = []
    const mediaByKey = new Map()
    const links = { document: [], footnotes: [] }
    const report = { rasterised: [], approximate: [], mathFallbacks: [], skipped: [], unknownCommands: {}, missingCitations: [], missingImages: [], notes: [] }
    const counters = {}
    const subequations = new Map()
    let part = 'document'
    let ids = 100
    let where = { file: main, line: 1 }
    // Things the user has to do in Word: 'toc' and 'pageref' are fields to update.
    const note = code => { if (!report.notes.includes(code)) report.notes.push(code) }

    /* -------------------------------- numbers ------------------------------- */

    /** The next number of a counter, restarting when the block's own number says a new chapter or section began. */
    function next(counter, block) {
      const state = counters[counter] ??= { prefix: '', value: 0 }
      if (block && !block.sub && block.number !== undefined && block.number !== null) {
        const prefix = prefixOf(block.number)
        if (prefix !== state.prefix) { state.prefix = prefix; state.value = 0 }
      }
      state.value += 1
      return `${state.prefix}${state.value}`
    }
    const setLabels = (source, info) => { for (const match of source.matchAll(/\\label\s*\{([^}]+)\}/g)) now.labels.set(match[1].trim(), info) }
    const labelOf = key => known?.labels.get(key) ?? now.labels.get(key) ?? doc.labels[key] ?? null
    const anchorName = (kindName, number) => `ml_${kindName}_${String(number).replace(/[^A-Za-z0-9]/g, '_')}`.slice(0, 40)
    /** Bookmark for (kind, number); only the first of a kind and number gets one. */
    function bookmark(kindName, number) {
      if (number === null || number === undefined || number === '') return ''
      const name = anchorName(kindName, number)
      now.anchors.set(name, (now.anchors.get(name) ?? 0) + 1)
      if (now.anchors.get(name) > 1) return ''
      const id = ids += 1
      return `<w:bookmarkStart w:id="${id}" w:name="${name}"/><w:bookmarkEnd w:id="${id}"/>`
    }
    const linkable = name => known?.anchors.get(name) === 1

    /* ------------------------------- citations ------------------------------ */

    const cite = key => { if (key === '*') now.citedAll = true; else if (!now.cited.includes(key)) now.cited.push(key) }
    /** Keys in the order of the reference list, and each one's label. */
    const order = (() => {
      const cited = known ? (known.citedAll ? [...new Set([...known.cited, ...Object.keys(entries)])] : known.cited) : null
      const list = cited ?? []
      if (written) {
        const keys = written.map(item => item.key)
        return { keys, number: new Map(keys.map((key, index) => [key, index + 1])), written: new Map(written.map(item => [item.key, item])) }
      }
      const found = list.filter(key => entries[key])
      const keys = bib.sort === 'name' ? [...found].sort((a, b) => sortKey(entries[a]).localeCompare(sortKey(entries[b]))) : found
      // Same authors and year: 2020a, 2020b.
      const suffix = new Map()
      if (bib.kind === 'authoryear') {
        const groups = new Map()
        for (const key of keys) { const id = `${shortNames(entries[key], names)}|${entries[key].fields.year ?? ''}`; groups.set(id, [...(groups.get(id) ?? []), key]) }
        for (const group of groups.values()) if (group.length > 1) group.forEach((key, index) => suffix.set(key, String.fromCharCode(97 + index)))
      }
      return { keys, number: new Map(keys.map((key, index) => [key, index + 1])), suffix, written: new Map() }
    })()
    /** The list as shared/bibstyle.js orders it (as cited, by name, Chinese entries first), when the style is one of its own. */
    const styled = style && !written ? (() => {
      const cited = known ? (known.citedAll ? [...new Set([...known.cited, ...Object.keys(styleEntries)])] : known.cited) : []
      const keys = sortReferences(cited, styleEntries, style)
      return { keys, number: new Map(keys.map((key, index) => [key, index + 1])), seen: new Set() }
    })() : null

    /** Runs of a formatted reference → pieces; a formula in a title is a formula. */
    const partPieces = (parts, fmt = {}) => parts.flatMap(part => part.v.split(/\$([^$]+)\$/).map((text, index) => index % 2 ? mathPiece(text) : { k: 't', text, fmt: part.i ? { ...fmt, italic: true } : { ...fmt } }).filter(piece => piece.k !== 't' || piece.text))

    /**
     * A citation in a biblatex or GB/T 7714 document, as pieces. The rules are those of the Visual view
     * (web/src/visual/cite.js), which were compared with TeX; the labels and references come from shared/bibstyle.js.
     * Where a page is given in a GB/T 7714 citation the forms below are what TeX printed (gbt7714 2.1.4, biblatex-gb7714-2015):
     * the page is raised behind the citation — [5]²⁵, He et al. [6]⁴⁰, (李航, 2019)²⁵ — except in biblatex's \textcite.
     */
    function styledCitation(name, args, fmt) {
      const groups = []
      let notes = []
      for (const arg of args) {
        if (arg.optional) { notes.push(arg.value); continue }
        groups.push({ pre: notes.length > 1 ? notes[0] : '', post: notes.length > 1 ? notes[1] : notes[0] ?? '', keys: arg.value.split(',').map(key => key.trim()).filter(Boolean) })
        notes = []
      }
      for (const group of groups) group.keys.forEach(cite)
      if (/^(nocite|pnocite)$/i.test(name)) return []
      const gb = style.format === 'gb7714'
      const natbib = style.system !== 'biblatex'
      const number = key => styled.number.get(key)
      // biblatex's gb7714-2015 sorts the keys of one citation as the list is sorted.
      if (gb && !natbib) for (const group of groups) group.keys.sort((a, b) => (number(a) ?? 1e9) - (number(b) ?? 1e9))
      const T = (text, extra = {}) => ({ k: 't', text, fmt: { ...fmt, ...extra } })
      const join = (lists, separator) => lists.flatMap((list, index) => index ? [T(separator), ...list] : list)
      const entryOf = key => styleEntries[key]
      const missing = key => { if (known && !report.missingCitations.includes(key)) report.missingCitations.push(key); return [T(`${key}?`, { bold: true })] }
      const namesOf = entry => styleNames(entry, { max: gb ? 1 : natbib ? 2 : 3, and: layout.names?.and && layout.lang !== 'en' ? layout.names.and : 'and' })
      const yearSeparator = gb || style.format === 'apa' || natbib ? ', ' : ' '
      const post = value => value ? [T(', '), ...inline(natbib || gb ? value : pagePrefix(value), fmt)] : []
      const raised = (value, prefixed = false) => value ? inline(prefixed ? pagePrefix(value) : value, { ...fmt, sup: true }) : []
      const pre = value => value ? [...inline(value, fmt), T(' ')] : []
      const [open, close] = style.brackets ?? ['[', ']']
      const titleOf = entry => { const title = entry.fields?.title ?? entry.title ?? ''; return /^(article|inproceedings|conference|incollection|inbook|phdthesis|mastersthesis|thesis)$/.test(entry.type) ? [T(`“${title}”`)] : [T(title, { italic: true })] }
      const keys = groups.flatMap(group => group.keys)

      // The command in terms of biblatex's: \citep is \parencite, \citet is \textcite, a multi-cite is its single form.
      let kind = name[0].toLowerCase() + name.slice(1)
      if (/cites$/.test(kind)) kind = kind.slice(0, -1)
      kind = { citep: 'parencite', citet: 'textcite', citealp: 'cite', citealt: 'cite', citeauthoryear: 'textcite', smartcite: 'autocite', footcitetext: 'footcite', notecite: 'parencite' }[kind] ?? kind
      if (kind === 'autocite') kind = { inline: 'parencite', footnote: 'footcite', superscript: 'supercite', plain: 'cite' }[style.autocite] ?? 'parencite'
      // natbib's \cite is textual in author–year styles; biblatex's gb7714-2015ay puts it in parentheses.
      if (kind === 'cite' && style.kind === 'authoryear' && name === 'cite') kind = natbib ? 'textcite' : gb ? 'parencite' : 'cite'
      const noNote = part !== 'document'
      if (kind === 'footcite' && noNote) kind = 'parencite'
      if (kind === 'footfullcite' && noNote) kind = 'fullcite'

      const full = key => {
        const entry = entryOf(key)
        if (!entry) return missing(key)
        const parts = gb ? referenceParts(entry, style) : standardReference(entry, { year: style.kind === 'authoryear' ? 'label' : 'end' })
        if (parts.length) parts[parts.length - 1] = { ...parts[parts.length - 1], v: parts[parts.length - 1].v.replace(/\.$/, '') }
        return partPieces(parts, fmt)
      }
      if (kind === 'citeauthor') return join(keys.map(key => entryOf(key) ? [T(namesOf(entryOf(key)))] : missing(key)), '; ')
      if (kind === 'citeyear' || kind === 'citeyearpar') { const years = keys.map(key => entryOf(key)?.year ?? '?').join(', '); return [T(kind === 'citeyearpar' ? `(${years})` : years)] }
      if (kind === 'citetitle') return join(keys.map(key => entryOf(key) ? titleOf(entryOf(key)) : missing(key)), '; ')
      if (kind === 'fullcite') return join(keys.map(full), '; ')

      // One key's label, without brackets.
      const label = key => {
        const entry = entryOf(key)
        if (!entry) return missing(key)
        if (style.kind === 'numeric') return [T(String(number(key) ?? '?'))]
        if (style.kind === 'alphabetic') return [T(alphaLabel(entry))]
        if (style.kind === 'authoryear') return [T(`${namesOf(entry)}${yearSeparator}${entry.year}`)]
        // Title styles: the whole reference the first time (verbose), author and title after that.
        if (style.kind === 'verbose' && !styled.seen.has(key)) { if (known) styled.seen.add(key); return full(key) }
        return [T(`${namesOf(entry)}, `), ...titleOf(entry)]
      }
      const numeric = style.kind === 'numeric'
      const labelled = numeric || style.kind === 'alphabetic'
      const within = (group, withNotes = true) => {
        const plain = numeric && style.compress && group.keys.every(key => styled.number.has(key))
        const body = plain ? [T(compressNumbers(group.keys.map(number), { min: gb ? 2 : 3, dash: gb ? '-' : '–' }))] : join(group.keys.map(label), numeric ? ', ' : '; ')
        return withNotes ? [...pre(group.pre), ...body, ...post(group.post)] : body
      }
      const joined = () => join(groups.map(group => within(group)), labelled && !gb ? (numeric ? ', ' : '; ') : '; ')
      const footnoted = pieces => footnote('', fmt, [...pieces, T('.')])

      // A verbose style names the author in the text and gives the reference in a footnote.
      if (kind === 'textcite' && style.kind === 'verbose' && !noNote) return [...join(keys.map(key => entryOf(key) ? [T(namesOf(entryOf(key)))] : missing(key)), ', '), ...footnoted(joined())]
      if (kind === 'textcite') {
        const one = (key, group) => {
          const entry = entryOf(key)
          if (!entry) return missing(key)
          if (labelled && gb && natbib) return [T(`${namesOf(entry)} ${open}`), ...label(key), T(close), ...raised(group.post)]
          if (labelled) return [T(`${namesOf(entry)} ${open}`), ...label(key), ...post(group.post), T(close)]
          // gbt7714's author–year \cite names the author in the text, but with a page it is the whole citation in parentheses.
          if (style.kind === 'authoryear' && gb && natbib) return name === 'cite' && group.post ? [T(`(${namesOf(entry)}, ${entry.year})`), ...raised(group.post)] : [T(`${namesOf(entry)} (${entry.year})`), ...raised(group.post)]
          if (style.kind === 'authoryear' && gb) return [T(`${namesOf(entry)} (${entry.year}`), ...(group.post ? [T(', '), ...inline(pagePrefix(group.post), fmt)] : []), T(')')]
          if (style.kind === 'authoryear') return [T(`${namesOf(entry)} (`), ...pre(group.pre), T(String(entry.year)), ...post(group.post), T(')')]
          return [T(`${namesOf(entry)} (`), ...titleOf(entry), ...post(group.post), T(')')]
        }
        return join(groups.flatMap(group => group.keys.map(key => one(key, group))), gb ? '; ' : ', ')
      }
      if (kind === 'footcite' || kind === 'footfullcite') return footnoted(kind === 'footfullcite' ? join(keys.map(full), '; ') : joined())
      if (kind === 'supercite' || (numeric && style.superscript && kind === 'cite')) {
        // GB/T 7714 keeps the brackets up there, and a page number follows them.
        const body = gb ? groups.flatMap(group => [T(open), ...within(group, false), T(`${close}${group.post ?? ''}`)]) : join(groups.map(group => within(group, false)), ', ')
        return body.map(piece => piece.k === 't' ? { ...piece, fmt: { ...piece.fmt, sup: true } } : piece)
      }
      if (kind === 'cite' && !labelled) return joined()
      // biblatex's gb7714-2015ay writes "p. 25" up there for \parencite and the bare page for \cite; the BibTeX styles the bare page.
      if (gb && !labelled) return groups.flatMap(group => [T('('), ...pre(group.pre), ...within(group, false), T(')'), ...raised(group.post, !natbib && name !== 'cite')])
      if (gb) return groups.flatMap(group => [T(open), ...pre(group.pre), ...within(group, false), T(close), ...raised(group.post)])
      return [T(labelled ? open : '('), ...joined(), T(labelled ? close : ')')]
    }

    function citeLabel(key) {
      const item = order.written.get(key)
      if (item) return { names: item.names ?? (entries[key] ? shortNames(entries[key], names) : key), year: item.year ?? entries[key]?.fields.year ?? '', number: item.names ? null : item.label ?? String(order.number.get(key)), order: order.number.get(key) }
      const entry = entries[key]
      if (!entry) { if (known && !report.missingCitations.includes(key)) report.missingCitations.push(key); return { names: key, year: '?', number: '?', order: Infinity, missing: true } }
      return { names: shortNames(entry, names), year: `${entry.fields.year ?? 'n.d.'}${order.suffix?.get(key) ?? ''}`, number: String(order.number.get(key) ?? '?'), order: order.number.get(key) ?? Infinity }
    }
    /** 1, 2, 3, 5 → 1–3, 5. GB/T 7714 joins two neighbours already, with a hyphen: [1-2]. */
    function compress(numbers) {
      const out = []
      const gbt = bib.format === 'gb7714'
      for (let i = 0; i < numbers.length; i += 1) {
        let j = i
        while (j + 1 < numbers.length && Number(numbers[j + 1]) === Number(numbers[j]) + 1) j += 1
        if (j - i >= (gbt ? 1 : 2)) { out.push(`${numbers[i]}${gbt ? '-' : '--'}${numbers[j]}`); i = j } else out.push(numbers[i])
      }
      return out
    }
    /** A citation command as LaTeX text (so that accents in names go through the inline converter), plus whether it is set raised. */
    function citation(name, raw, args) {
      const keys = (args.filter(arg => !arg.optional).pop()?.value ?? '').split(',').map(key => key.trim()).filter(Boolean)
      const optional = args.filter(arg => arg.optional).map(arg => arg.value)
      const post = optional.length ? optional[optional.length - 1] : ''
      const pre = optional.length > 1 ? optional[0] : ''
      keys.forEach(cite)
      const base = name.toLowerCase().replace(/s$/, '')
      if (base === 'nocite') return null
      let labels = keys.map(citeLabel)
      if (bib.sortCites) labels = [...labels].sort((a, b) => a.order - b.order)
      const [open, close] = bib.brackets
      const postText = post ? `, ${post}` : ''
      const preText = pre ? `${pre} ` : ''
      const entryText = key => order.written.get(key)?.text ?? (entries[key] ? formatEntry(entries[key], bib.format === 'plain' ? 'authoryear' : bib.format, { and: names }) : key)
      if (base === 'fullcite' || base === 'footfullcite' || (bib.kind === 'verbose' && /^(cite|parencite|footcite|autocite|smartcite|textcite)$/.test(base))) {
        const text = keys.map(entryText).join('; ').replace(/\.$/, '') + postText
        return { tex: /^foot|^auto|^smart/.test(base) && bib.kind === 'verbose' || base === 'footfullcite' ? `\\footnote{${preText}${text}.}` : `${preText}${text}` }
      }
      if (base === 'footcite' || base === 'footcitetext') return { tex: `\\footnote{${preText}${labels.map(label => bib.kind === 'numeric' ? `${open}${label.number}${close}` : `${label.names} ${label.year}`).join('; ')}${postText}.}` }
      if (base === 'citeauthor') return { tex: labels.map(label => label.names).join('; ') }
      if (base === 'citeyear') return { tex: labels.map(label => label.year).join(', ') }
      if (base === 'citeyearpar') return { tex: `(${preText}${labels.map(label => label.year).join(', ')}${postText})` }
      if (base === 'citetitle') return { tex: keys.map(key => `\\emph{${entries[key]?.fields.title ?? key}}`).join('; ') }
      const textual = /^(citet|textcite|citeauthoryear)$/.test(base) || (base === 'cite' && bib.textualCite)
      if (bib.kind === 'numeric') {
        const numbers = labels.map(label => label.number ?? String(label.order))
        const list = (bib.compress ? compress(numbers) : numbers).join(bib.superscript ? ',' : ', ')
        if (base === 'citenum') return { tex: list }
        if (base === 'citealp' || base === 'citealt') return { tex: `${preText}${list}${postText}` }
        if (textual) return { tex: labels.map(label => `${label.names} ${open}${label.number}${post && labels.length === 1 ? postText : ''}${close}`).join(', ') }
        // IEEEtran: [1], [3] and [1]–[3].
        if (layout.name === 'IEEE' && !post && !pre && !bib.superscript) return { tex: (bib.compress ? compress(numbers) : numbers).map(item => `${open}${item.replace('--', `${close}--${open}`)}${close}`).join(', ') }
        const raised = bib.superscript || base === 'supercite'
        // natbib's super option drops the brackets; GB/T 7714 keeps them raised.
        return { tex: raised && bib.format !== 'gb7714' && !post ? list : `${open}${preText}${list}${postText}${close}`, raised }
      }
      if (textual) return { tex: labels.map((label, index) => `${label.names} (${label.year}${index === labels.length - 1 ? postText : ''})`).join('; ') }
      const list = labels.map(label => `${label.names}${bib.yearSeparator}${label.year}`).join('; ')
      if (base === 'citealp' || base === 'citealt' || (base === 'cite' && bib.bareCite)) return { tex: `${preText}${base === 'citealt' ? list.replace(/, (?=\d)/g, ' ') : list}${postText}` }
      return { tex: `(${preText}${list}${postText})` }
    }

    /* ---------------------------- cross-references --------------------------- */

    function reference(name, key, fmt) {
      const keys = key.split(',').map(item => item.trim()).filter(Boolean)
      const infos = keys.map(item => ({ key: item, info: labelOf(item) }))
      const numberPiece = ({ info }, wrap = text => text) => {
        const text = wrap(shownNumber(info) || '??')
        const anchor = info?.number ? anchorName(info.anchor ?? info.kind, info.base ?? info.number) : null
        // A tag may hold a formula: \tag{$\star$}.
        const runs = /\$/.test(text) ? piecesXml(inline(text, fmt)) : textRun(text, fmt)
        return anchor && linkable(anchor) && part === 'document'
          ? { k: 'x', xml: `<w:hyperlink w:anchor="${anchor}" w:history="1">${runs}</w:hyperlink>`, text }
          : /\$/.test(text) ? { k: 'x', xml: runs, text } : { k: 't', text, fmt }
      }
      const kindOf = info => info?.kind === 'section' && /^[A-Z]/.test(String(info.number)) && !/\./.test(String(info.number)) ? 'appendix' : info?.kind ?? 'section'
      const paren = info => kindOf(info) === 'equation' ? text => `(${text})` : text => text
      if (name === 'eqref') return infos.map(item => numberPiece(item, text => `(${text})`))
      if (name === 'ref' || name === 'ref*' || name === 'subref') return infos.flatMap((item, index) => [...(index ? [{ k: 't', text: ', ', fmt }] : []), numberPiece(item)])
      if (name === 'pageref') { note('pageref'); return infos.map(item => { const anchor = item.info?.number ? anchorName(item.info.anchor ?? item.info.kind, item.info.number) : null; return anchor && linkable(anchor) ? { k: 'x', xml: `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGEREF ${anchor} \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${textRun('?', fmt)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`, text: '?' } : { k: 't', text: '??', fmt } }) }
      if (name === 'nameref') return infos.map(item => ({ k: 't', text: (known?.titles.get(`${item.info?.kind}:${item.info?.number}`) ?? item.info?.number) || '??', fmt }))
      if (name === 'autoref') return infos.flatMap((item, index) => [...(index ? [{ k: 't', text: ', ', fmt }] : []), { k: 't', text: `${item.info?.title ?? AUTOREF[kindOf(item.info)] ?? ''} `.replace(/^ $/, ''), fmt }, numberPiece(item, paren(item.info))])
      // cleveref
      const upper = /^C/.test(name) || packageOptions('cleveref').some(option => /^capitali[sz]e$/.test(option))
      const abbreviate = !packageOptions('cleveref').includes('noabbrev')
      const out = []
      const groups = []
      for (const item of infos) { const kindName = item.info?.title?.toLowerCase() ?? kindOf(item.info); const last = groups[groups.length - 1]; if (last && last.kind === kindName) last.items.push(item); else groups.push({ kind: kindName, items: [item] }) }
      // cleveref puts the references of one kind in order.
      if (!packageOptions('cleveref').includes('nosort')) for (const group of groups) group.items.sort((a, b) => String(a.info?.number ?? '').localeCompare(String(b.info?.number ?? ''), undefined, { numeric: true }))
      groups.forEach((group, index) => {
        if (index) out.push({ k: 't', text: index === groups.length - 1 ? ` ${names.and} ` : ', ', fmt })
        const forms = CREF[group.kind] ?? [group.kind, `${group.kind}s`, group.kind[0].toUpperCase() + group.kind.slice(1), `${group.kind[0].toUpperCase()}${group.kind.slice(1)}s`]
        let word = forms[(upper ? 2 : 0) + (group.items.length > 1 ? 1 : 0)]
        if (!abbreviate && !upper) word = forms[2 + (group.items.length > 1 ? 1 : 0)].toLowerCase()
        if (upper && abbreviate && /^C/.test(name) === false) word = { figure: group.items.length > 1 ? 'Figs.' : 'Fig.', equation: group.items.length > 1 ? 'Eqs.' : 'Eq.' }[group.kind] ?? word
        out.push({ k: 't', text: `${word} `, fmt })
        group.items.forEach((item, at) => {
          if (at) out.push({ k: 't', text: at === group.items.length - 1 ? ` ${names.and} ` : ', ', fmt })
          out.push(numberPiece(item, paren(item.info)))
        })
      })
      return out
    }

    /* --------------------------------- images -------------------------------- */

    /** The printed size of a graphic (TeX points) from \includegraphics options and its natural size. */
    function graphicSize(options, natural, available, boxed) {
      const refs = boxed ? { linewidth: available, hsize: available, columnwidth: available, textwidth: available } : { linewidth: available, hsize: available, columnwidth: Math.min(available, layout.columnWidth ?? available), textwidth: layout.text[0] }
      refs.textheight = layout.text[1]
      refs.paperwidth = page[0]
      const length = value => {
        if (!value) return null
        const relative = value.trim().match(/^(-?\d*\.?\d*)\s*\\(linewidth|columnwidth|textwidth|hsize|textheight|paperwidth)\b/)
        if (relative) return (relative[1] === '' ? 1 : Number(relative[1])) * refs[relative[2]]
        return dimension(value, layout.size)
      }
      const option = name => options.match(new RegExp(`(?:^|,)\\s*${name}\\s*=\\s*([^,]+)`))?.[1]
      const width = length(option('width'))
      const height = length(option('height') ?? option('totalheight'))
      const scale = Number(option('scale'))
      const ratio = natural[1] / natural[0]
      if (width && height) return /keepaspectratio/.test(options) ? (width * ratio <= height ? [width, width * ratio] : [height / ratio, height]) : [width, height]
      if (width) return [width, width * ratio]
      if (height) return [height / ratio, height]
      if (scale) return [natural[0] * scale, natural[1] * scale]
      return natural
    }
    const fit = ([width, height], maxWidth) => { const factor = Math.min(1, maxWidth / width, wordHeight * 0.85 / height); return [width * factor, height * factor] }

    function drawing(key, bytes, type, [width, height], name) {
      const mediaKey = `${part}:${key}`
      let item = mediaByKey.get(mediaKey)
      if (!item) {
        item = { id: `rIdM${media.length + 1}`, name: `image${media.length + 1}.${type === 'jpeg' ? 'jpg' : type}`, bytes, part }
        media.push(item)
        mediaByKey.set(mediaKey, item)
      }
      const [cx, cy] = [Math.max(1, Math.round(width * EMU)), Math.max(1, Math.round(height * EMU))]
      const id = ids += 1
      return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${attr(name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`
        + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${attr(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${item.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
        + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
    }

    /** \includegraphics → a picture run, or a visible stand-in. `frame` = { available (TeX), max (Word), boxed, file }. */
    function graphic(options, name, frame) {
      const path = findAsset(name, frame.file)
      const stand = reason => { if (known) report.missingImages.push({ name: name.trim(), reason, ...where }); return { k: 't', text: `[${name.trim()}]`, fmt: { style: 'LaTeXSource' } } }
      if (!path) return stand('file not found')
      const target = natural => fit(graphicSize(options, natural, frame.available, frame.boxed), frame.max)
      const key = `image:${path}:${options}:${Math.round(frame.available)}:${Math.round(frame.max)}`
      if (!resolved.has(key)) { requests.set(key, { key, kind: 'image', path, target: (width, height) => target([width, height])[0], maxWidth: frame.max }); return { k: 't', text: `[${name.trim()}]`, fmt: { style: 'LaTeXSource' } } }
      const got = resolved.get(key)
      if (!got?.bytes) return stand(got?.error ?? 'could not be read')
      const info = imageInfo(got.bytes)
      if (!info || !['png', 'jpeg', 'gif'].includes(info.type)) return stand(`${info?.type ?? 'unknown'} format cannot be embedded`)
      const natural = got.naturalWidth && got.naturalHeight ? [got.naturalWidth, got.naturalHeight] : naturalSize(info)
      if (got.rasterised && known) report.rasterised.push({ type: got.rasterised, name: path, ...where })
      return { k: 'x', xml: drawing(key, got.bytes, info.type, target(natural), path.split('/').pop()), text: '' }
    }

    /** A drawing TeX would make (TikZ, a plot, an unknown environment): the picture the caller rendered, or null. */
    function fragment(tex, frame, type) {
      const key = `fragment:${Math.round(frame.available)}:${tex}`
      if (!resolved.has(key)) { requests.set(key, { key, kind: 'fragment', tex, width: frame.available, font: layout.font, textWidth: layout.text[0], columnWidth: layout.columnWidth, type, maxWidth: frame.max, ...where }); return null }
      const got = resolved.get(key)
      if (!got?.bytes) return null
      const info = imageInfo(got.bytes)
      if (!info || !['png', 'jpeg', 'gif'].includes(info.type)) return null
      const natural = got.naturalWidth && got.naturalHeight ? [got.naturalWidth, got.naturalHeight] : naturalSize(info)
      if (known) (got.approx ? report.approximate : report.rasterised).push({ type, ...where })
      return drawing(key, got.bytes, info.type, fit(natural, frame.max), type)
    }

    /* --------------------------------- inline -------------------------------- */

    function mathPiece(tex, display = false) {
      const result = math.convert(tex, false)
      if (result.error) { if (known) report.mathFallbacks.push({ tex: tex.slice(0, 200), error: result.error, ...where }); return { k: 't', text: display ? `\\[${tex}\\]` : `$${tex}$`, fmt: { style: 'LaTeXSource' } } }
      return { k: 'x', xml: `<m:oMath>${result.xml}</m:oMath>`, text: tex }
    }

    /** A footnote from its source, or from pieces made already (a citation set in a note). */
    function footnote(source, fmt, pieces = null) {
      if (part !== 'document') return pieces ? [{ k: 't', text: ' (', fmt }, ...pieces, { k: 't', text: ')', fmt }] : inline(` (${source})`, fmt)
      part = 'footnotes'
      const paragraphs = source.split(/\n\s*\n/).filter(text => text.trim())
      const mark = '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>'
      // Pieces made in the text carry the text's format; in the note they are upright and of the note's size.
      const xml = pieces ? `<w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>${mark}${piecesXml(pieces.map(piece => piece.k === 't' ? { ...piece, fmt: { ...piece.fmt, sup: false, bold: false } } : piece))}</w:p>`
        : (paragraphs.length ? paragraphs : ['']).map((text, index) => `<w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>${index ? '' : mark}${piecesXml(inline(text))}</w:p>`).join('')
      part = 'document'
      footnotes.push(xml)
      return [{ k: 'x', xml: `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${footnotes.length}"/></w:r>`, text: '' }]
    }

    function hyperlink(target, pieces) {
      const safe = /^(https?:|mailto:|ftp:|doi:)/i.test(target.trim()) ? target.trim() : /^[\w.-]+@[\w.-]+$/.test(target.trim()) ? `mailto:${target.trim()}` : /^www\./i.test(target.trim()) ? `https://${target.trim()}` : null
      if (!safe) return pieces
      const id = `rIdL${links.document.length + links.footnotes.length + 1}`
      links[part].push({ id, target: safe })
      return [{ k: 'x', xml: `<w:hyperlink r:id="${id}" w:history="1">${piecesXml(pieces.map(piece => piece.k === 't' ? { ...piece, fmt: { ...piece.fmt, style: 'Hyperlink' } } : piece))}</w:hyperlink>`, text: piecesText(pieces) }]
    }

    /** Inline LaTeX → pieces. `frame` says how wide an inline picture may be. */
    function inline(source, fmt = {}, depth = 0, frame = null) {
      const out = []
      walk(parseInline(unverb(source), macros), { ...fmt }, depth, out, frame ?? { available: layout.columnWidth ?? layout.text[0], max: wordWidth, file: where.file })
      return out
    }

    function walk(nodes, state, depth, out, frame) {
      const text = (value, fmt = state) => { if (value) out.push({ k: 't', text: value, fmt: { ...fmt } }) }
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]
        if (node.t === 'text') text(state.mono ? node.v : ligatures(cjk ? node.v.replace(CJK_BREAK, '$1') : node.v))
        else if (node.t === 'math') out.push(mathPiece(node.tex, node.display))
        else if (node.t === 'br') out.push({ k: 'br' })
        else if (node.t === 'group') walk(node.children, { ...state }, depth, out, frame)
        else if (node.t === 'cmd') {
          const { name, args } = node
          const required = args.filter(arg => !arg.optional).map(arg => arg.value)
          // Accents: \'e, \"{o}, \c c — the letter is the argument or what follows.
          if (ACCENTS[name] && !macros[name] && required.length <= 1) {
            let letter = required[0] !== undefined ? piecesText(inline(required[0], {}, depth + 1)) : null
            if (letter === null) {
              const following = nodes[index + 1]
              if (following?.t === 'text') { const first = [...following.v.trimStart()][0] ?? ''; letter = first; nodes[index + 1] = { t: 'text', v: following.v.trimStart().slice(first.length) } }
              else if (following?.t === 'group') { letter = piecesText(inline(following.raw.slice(1, -1), {}, depth + 1)); index += 1 }
              else if (following?.t === 'cmd' && (following.name === 'i' || following.name === 'j')) { letter = following.name; index += 1 }
            }
            text(accent(name, letter ?? ''))
            continue
          }
          command(node, state, depth, out, frame, text)
        }
      }
    }

    function command(node, state, depth, out, frame, text) {
      const { name, args, raw } = node
      const required = args.filter(arg => !arg.optional).map(arg => arg.value)
      const first = required[0] ?? ''
      const inside = (source, fmt) => walk(parseInline(unverb(source), macros), { ...fmt }, depth + 1, out, frame)
      const macro = macros[name]
      // \newcommand{\x}[2][default]{…}: the document model reads the call without its default, so it is expanded from the source here.
      if (special.optional[name] && !CORE.test(name) && depth < 8) {
        const made = expandOptional(special.optional[name], raw, 1 + name.length)
        if (made) {
          if (macro?.math) out.push(mathPiece(made.text)); else inside(made.text, state)
          // What the parser took for further arguments is ordinary text again.
          if (raw.slice(made.end).trim()) inside(raw.slice(made.end), state)
          return
        }
      }
      if (macro && !CORE.test(name) && depth < 8) {
        const expanded = expandMacro(macro, args)
        if (macro.math) out.push(mathPiece(expanded))
        else inside(expanded, state)
        return
      }
      switch (name) {
        case 'bf': case 'bfseries': state.bold = true; return
        case 'it': case 'itshape': case 'sl': case 'slshape': state.italic = true; return
        case 'em': state.italic = !state.italic; return
        case 'tt': case 'ttfamily': state.mono = true; return
        case 'sc': case 'scshape': state.smallcaps = true; return
        case 'rm': case 'rmfamily': case 'normalfont': state.bold = false; state.italic = false; state.mono = false; state.smallcaps = false; return
        case 'upshape': state.italic = false; state.smallcaps = false; return
        case 'mdseries': state.bold = false; return
        case 'color': { const value = colorHex(first, colors); if (value) state.color = value; for (const extra of required.slice(1)) inside(extra, state); return }
        case 'textbf': return inside(first, { ...state, bold: true })
        case 'textit': case 'textsl': case 'mkbibemph': return inside(first, { ...state, italic: true })
        case 'emph': return inside(first, { ...state, italic: !state.italic })
        case 'texttt': case 'nolinkurl': case 'path': case 'code': return inside(first, { ...state, mono: true })
        case 'textsc': return inside(first, { ...state, smallcaps: true })
        case 'underline': case 'uline': case 'ul': return inside(first, { ...state, underline: true })
        case 'sout': case 'st': return inside(first, { ...state, strike: true })
        case 'textup': return inside(first, { ...state, italic: false })
        case 'textmd': return inside(first, { ...state, bold: false })
        case 'textnormal': case 'textrm': return inside(first, { ...state, bold: name === 'textrm' ? state.bold : false, italic: name === 'textrm' ? state.italic : false, mono: false, smallcaps: false })
        case 'textsf': case 'mbox': case 'text': case 'hbox': case 'makebox': case 'fbox': case 'framebox': case 'centerline': case 'makecell': case 'shortstack': case 'thead': case 'hl': case 'CJKunderdot': case 'scalebox': case 'raisebox': case 'parbox': case 'multicolumn': case 'multirow': case 'adjustbox': case 'rotatebox': case 'turnbox':
          return inside(required[required.length - 1] ?? '', state)
        case 'textsuperscript': return inside(first, { ...state, sup: true, sub: false })
        case 'textsubscript': return inside(first, { ...state, sub: true, sup: false })
        case 'textquote': case 'enquote': text('“'); inside(first, state); text('”'); return
        case 'paragraph': case 'subparagraph': inside(first, { ...state, bold: true }); text(' '); return
        case 'keywords': case 'keyword': text(`${names.keywords}: `, { ...state, bold: true }); inside(first, state); return
        case 'footnote': case 'thanks': case 'footnotetext': out.push(...footnote(first, state)); return
        case 'url': out.push(...hyperlink(first, [{ k: 't', text: first, fmt: { ...state, mono: true } }])); return
        case 'href': out.push(...hyperlink(first, inline(required[1] ?? first, state, depth + 1, frame))); return
        case 'doi': out.push(...hyperlink(`https://doi.org/${first}`, [{ k: 't', text: first, fmt: state }])); return
        case 'email': out.push(...hyperlink(`mailto:${first}`, [{ k: 't', text: first, fmt: state }])); return
        case 'textcolor': case 'colorbox': { const value = name === 'textcolor' ? colorHex(first, colors) : null; return inside(required[1] ?? '', value ? { ...state, color: value } : state) }
        case 'fcolorbox': return inside(required[2] ?? '', state)
        case 'ensuremath': out.push(mathPiece(first)); return
        case 'includegraphics': out.push(graphic(args.find(arg => arg.optional)?.value ?? '', first, frame)); return
        case 'today': text(today); return
        // Declarations (read by the title block) that IEEEtran and acmart papers put after \begin{document}.
        case 'title': case 'author': case 'date': case 'affiliation': case 'institute': case 'address': case 'affil': case 'markboth': case 'authorrunning': case 'titlerunning': case 'orcid': case 'orcidID': case 'IEEEoverridecommandlockouts': case 'IEEEpubid': return
        case 'IEEEauthorblockN': inside(first, state); out.push({ k: 'br' }); return
        case 'IEEEauthorblockA': case 'institution': case 'department': case 'city': case 'country': case 'affaddr': return inside(first, state)
        case 'inst': case 'affmark': case 'IEEEauthorrefmark': case 'fnmark': return inside(args[args.length - 1]?.value ?? '', { ...state, sup: true })
        case 'and': case 'And': case 'AND': text(', '); return
        case 'begin': case 'end': if (known) report.unknownCommands[`${name}{${first}}`] = (report.unknownCommands[`${name}{${first}}`] ?? 0) + 1; return
        case 'ref': case 'eqref': case 'autoref': case 'cref': case 'Cref': case 'pageref': case 'nameref': case 'subref': case 'cpageref': case 'vref': case 'namecref':
          out.push(...reference(name === 'vref' ? 'ref' : name === 'cpageref' ? 'pageref' : name === 'namecref' ? 'cref' : name, first, { ...state })); return
        case 'crefrange': case 'Crefrange': { const pieces = reference(name.replace('range', ''), `${required[0]},${required[1]}`, { ...state }); out.push(...pieces.map(piece => piece.k === 't' && piece.text === ` ${names.and} ` ? { ...piece, text: ' to ' } : piece)); return }
        default:
      }
      if (styled && /^(cite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|footcitetexts?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite|nocite|[nN]otecite|[pP]nocite)$/.test(name) && args.length) { out.push(...styledCitation(name, args, { ...state })); return }
      if (/^(cite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|footcitetexts?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite|nocite)$/.test(name) && args.length) {
        const made = citation(/^[aA]utocite/.test(name) ? ({ footnote: 'footcite', superscript: 'supercite', inline: 'parencite', plain: 'cite' }[bib.autocite] ?? 'parencite') : name, raw, args)
        if (made) inside(made.tex, made.raised ? { ...state, sup: true } : state)
        return
      }
      const replay = () => { for (const arg of args) { if (arg.optional) { text('['); inside(arg.value, state); text(']') } else inside(arg.value, state) } }
      if (name in SYMBOLS) { text(SYMBOLS[name]); return replay() }
      if (NO_ARGUMENT.has(name)) return replay()
      if (SILENT.has(name)) return
      if (known && /^[a-zA-Z@]+$/.test(name)) report.unknownCommands[name] = (report.unknownCommands[name] ?? 0) + 1
      // An unknown command: keep its last argument, which is usually the text it formats.
      if (required.length) inside(required[required.length - 1], state)
    }

    /* -------------------------------- paragraphs ----------------------------- */

    /** A paragraph. `env` carries what the surroundings add: list indent, quote, alignment. */
    function para(content, { style, align, keepNext, num, indent, spacing, marks = '', tabs, pageBreak, borders } = {}, env = {}) {
      const left = (indent?.left ?? 0) + (num ? 0 : env.indent ?? 0)
      const used = style ?? env.style
      const props = `${used ? `<w:pStyle w:val="${used}"/>` : ''}${keepNext ? '<w:keepNext/>' : ''}${pageBreak ? '<w:pageBreakBefore/>' : ''}${num ? `<w:numPr><w:ilvl w:val="${num.level}"/><w:numId w:val="${num.id}"/></w:numPr>` : ''}${borders ?? ''}${tabs ?? ''}${spacing ?? ''}`
        + `${left || indent?.hanging || indent?.firstLine !== undefined ? `<w:ind${left ? ` w:left="${Math.round(left)}"` : ''}${indent?.hanging ? ` w:hanging="${Math.round(indent.hanging)}"` : ''}${indent?.firstLine !== undefined ? ` w:firstLine="${Math.round(indent.firstLine)}"` : ''}/>` : ''}`
        + `${align ?? env.align ? `<w:jc w:val="${align ?? env.align}"/>` : ''}`
      return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${marks}${typeof content === 'string' ? content : piecesXml(content)}</w:p>`
    }
    const standIn = (type, reason) => { if (known) report.skipped.push({ type, reason, ...where }) ; return para([{ k: 't', text: `[${type}: ${reason}]`, fmt: { style: 'LaTeXSource' } }], { style: 'Figure' }) }

    function leadPieces(lead) {
      const title = lead.proof && lead.title === 'Proof' ? names.proof : lead.title === 'Keywords' ? names.keywords : lead.title
      const fmt = lead.proof ? { italic: true } : { bold: true }
      return [{ k: 't', text: `${title}${lead.number ? ` ${lead.number}` : ''}`, fmt }, ...(lead.note ? [{ k: 't', text: ' (', fmt: {} }, ...inline(lead.note), { k: 't', text: ')', fmt: {} }] : []), { k: 't', text: lead.dash ? '—' : '. ', fmt }]
    }

    /* ---------------------------------- tables ------------------------------- */

    /** \rowcolors{first}{odd}{even} in front of a tabular: [first row, colour of odd rows, colour of even rows]. */
    const alternating = text => { const match = String(text ?? '').match(/\\rowcolors\s*(?:\[[^\]]*\])?\s*\{(\d+)\}\s*\{([^{}]*)\}\s*\{([^{}]*)\}/); return match ? [Number(match[1]), match[2], match[3]] : null }

    function tableXml(source, frame, { borderless = false, rowcolors = null } = {}) {
      let text = source.replace(/\\begin\{(longtable|supertabular|tabu|longtabu)\}/, '\\begin{tabular}').replace(/\\end\{(longtable|supertabular|tabu|longtabu)\}/, '\\end{tabular}').replace(/\\(begin|end)\{xltabular\}/g, '\\$1{tabularx}').replace(/\\(endfirsthead|endhead|endfoot|endlastfoot)\b/g, '')
      const shade = (model, value) => colorValue(model, value, colors)
      // A tabular inside a cell would end the outer one at its own \end and split its rows: taken out here, set where it stood.
      const nested = []
      const begin = text.match(/\\begin\{(tabular\*?|tabularx|tabulary|array)\}/)
      if (begin) {
        const from = begin.index + begin[0].length
        let rest = text.slice(from)
        const found = environments(rest, 'tabular\\*?|tabularx|tabulary')
        for (const range of [...found].reverse()) { nested.unshift(rest.slice(range.start, range.end)); rest = `${rest.slice(0, range.start)}\\slnested{@}${rest.slice(range.end)}` }
        let index = 0
        text = text.slice(0, from) + rest.replace(/\\slnested\{@\}/g, () => `\\slnested{${index++}}`)
      }
      // \rowcolor stands at the head of its row: it becomes a cell of its own there, read back below.
      text = text.replace(/\\rowcolor\s*(\[[^\]]*\])?\s*\{([^{}]*)\}/g, (whole, model, value) => `\\slrow{${shade(model?.slice(1, -1), value) ?? ''}}&`)
      const table = parseTabular(text)
      if (!table || !table.rows.length) return null
      for (const row of table.rows) { const mark = row.cells[0]?.source.match(/^\\slrow\{(\w*)\}$/); if (mark) { row.color = mark[1] || null; row.cells.shift() } }
      const count = Math.max(1, table.columns.length, ...table.rows.map(row => row.cells.reduce((sum, cell) => sum + cell.colspan, 0)))
      const columns = Array.from({ length: count }, (unused, index) => table.columns[index] ?? { align: 'left' })
      const columnShade = columnColours(text).map(colour => colour ? shade(...colour) : null)
      const stripes = rowcolors ?? alternating(table.prefix)
      const stripe = index => { if (!stripes || index + 1 < stripes[0]) return null; const name = (index + 1) % 2 ? stripes[1] : stripes[2]; return name ? shade(undefined, name) : null }
      const border = (side, weight) => `<w:${side} w:val="single" w:sz="${weight}" w:space="0" w:color="000000"/>`
      const none = side => `<w:${side} w:val="nil"/>`
      const cellPara = (content, align, extra = '') => `<w:p><w:pPr><w:pStyle w:val="TableText"/>${extra}<w:jc w:val="${align}"/></w:pPr>${content}</w:p>`
      const textPara = (source, align) => cellPara(piecesXml(inline(source, {}, 0, { ...frame, boxed: true })), align)
      // Word wants a paragraph after a table that ends a cell (and between two tables): one that takes no room.
      const spacer = '<w:p><w:pPr><w:pStyle w:val="TableText"/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr></w:p>'
      /** The content of a cell: its text, and the tabulars written inside it — one column as lines, more as a table of its own. */
      function cellXml(source, align) {
        const pieces = source.split(/\\slnested\{(\d+)\}/)
        if (pieces.length === 1) return textPara(source, align)
        let xml = ''
        let afterTable = false
        pieces.forEach((piece, index) => {
          if (index % 2 === 0) { if (piece.trim()) { xml += textPara(piece, align); afterTable = false } return }
          const inner = nested[Number(piece)] ?? ''
          const parsed = parseTabular(inner)
          const wide = parsed ? Math.max(parsed.columns.length, ...parsed.rows.map(row => row.cells.reduce((sum, cell) => sum + cell.colspan, 0))) : 0
          if (parsed && wide <= 1 && !/\\begin\{/.test(inner.slice(8))) {
            for (const row of parsed.rows) xml += textPara(row.cells[0]?.source ?? '', { left: 'left', center: 'center', right: 'right' }[parsed.columns[0]?.align] ?? align)
            afterTable = false
            return
          }
          const made = tableXml(inner, { ...frame, max: Math.max(72, frame.max / count - 12) })
          if (!made) return
          xml += `${afterTable ? spacer : ''}${made}`
          afterTable = true
        })
        return xml + (afterTable || !xml ? spacer : '')
      }
      const merging = Array(count).fill(0)
      const rows = table.rows.map((row, rowIndex) => {
        const top = column => {
          let weight = 0
          for (const rule of row.rules) {
            if (rule.kind === 'partial') { if (column + 1 >= rule.from && column + 1 <= rule.to) weight = Math.max(weight, rule.plain ? 4 : 6) }
            else weight = Math.max(weight, rule.kind === 'heavy' ? 12 : rule.plain ? 4 : 6)
          }
          return weight
        }
        const closing = rowIndex === table.rows.length - 1 ? Math.max(0, ...table.closing.map(rule => rule.kind === 'heavy' ? 12 : rule.plain ? 4 : 6)) : 0
        let column = 0
        let cells = ''
        let tall = 0
        const emit = (cell, span, merge) => {
          const spec = columns[column]
          const borders = borderless ? '' : `<w:tcBorders>${top(column) ? border('top', top(column)) : none('top')}${spec.borderLeft ? border('left', 4) : none('left')}${closing ? border('bottom', closing) : none('bottom')}${columns[column + span - 1]?.borderRight ? border('right', 4) : none('right')}</w:tcBorders>`
          const width = spec.width && dimension(spec.width, layout.size) ? `<w:tcW w:w="${Math.round(dimension(spec.width, layout.size) * TWIP)}" w:type="dxa"/>` : '<w:tcW w:w="0" w:type="auto"/>'
          const align = { left: 'left', center: 'center', right: 'right' }[cell?.align ?? spec.align] ?? 'left'
          // The cell's own colour, else its row's, else its column's — the order colortbl applies them in.
          let fill = null
          let content = (cell?.source ?? '').replace(/\\cellcolor\s*(\[[^\]]*\])?\s*\{([^{}]*)\}/g, (whole, model, value) => { fill = shade(model?.slice(1, -1), value) ?? fill; return '' }).trim()
          fill ??= row.color ?? stripe(rowIndex) ?? columnShade[column] ?? null
          // \rotatebox{90}{…} around the whole cell: text that reads upwards (or downwards for 270).
          let direction = ''
          const turned = content.match(/^\\rotatebox\s*(?:\[[^\]]*\])?\s*\{\s*(-?\d+)\s*\}\s*(?=\{)/)
          const turnedText = turned && readGroup(content, turned[0].length)
          const sideways = content.match(/^\\begin\{sideways\}([^]*)\\end\{sideways\}$/)
          if (turnedText && !content.slice(turnedText[1]).trim() && [90, 270].includes(((Number(turned[1]) % 360) + 360) % 360)) { direction = ((Number(turned[1]) % 360) + 360) % 360 === 90 ? 'btLr' : 'tbRl'; content = turnedText[0] }
          else if (sideways) { direction = 'btLr'; content = sideways[1].trim() }
          if (direction && merge !== 'continue') tall = Math.max(tall, Math.min(3600, 240 + 110 * piecesText(inline(content)).length))
          const body = merge === 'continue' || !cell ? cellPara('', align) : cellXml(content, align)
          cells += `<w:tc><w:tcPr>${width}${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${merge ? `<w:vMerge${merge === 'restart' ? ' w:val="restart"' : ''}/>` : ''}${borders}${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}${direction ? `<w:textDirection w:val="${direction}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>${body}</w:tc>`
          column += span
        }
        for (const cell of row.cells) {
          if (column >= count) break
          const span = Math.min(cell.colspan, count - column)
          if (merging[column] > 0) { for (let at = column; at < column + span; at += 1) merging[at] -= 1; emit(cell, span, 'continue'); continue }
          if (cell.rowspan > 1) { for (let at = column; at < column + span; at += 1) merging[at] = cell.rowspan - 1; emit(cell, span, 'restart'); continue }
          emit(cell, span, null)
        }
        while (column < count) { if (merging[column] > 0) { merging[column] -= 1; emit(null, 1, 'continue') } else emit(null, 1, null) }
        return `<w:tr><w:trPr><w:cantSplit/>${tall ? `<w:trHeight w:val="${tall}" w:hRule="atLeast"/>` : ''}</w:trPr>${cells}</w:tr>`
      })
      const grid = Math.round(Math.min(frame.max, wordWidth) * TWIP / count)
      return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:jc w:val="center"/><w:tblLayout w:type="autofit"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>`
        + `<w:tblGrid>${`<w:gridCol w:w="${grid}"/>`.repeat(count)}</w:tblGrid>${rows.join('')}</w:tbl>`
    }
    const tableGap = '<w:p><w:pPr><w:pStyle w:val="TableText"/><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>'

    /* ------------------------------ floats' content -------------------------- */

    /** What a float (or a panel of one) shows: pictures, a drawing, a table. Returns block XML. */
    function floatContent(body, frame, type) {
      const clean = stripComments(body).replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(centering|small|footnotesize|scriptsize|normalsize|large)\b/g, '').trim()
      const tabulars = environments(clean, 'tabular\\*?|tabularx|tabulary|longtable|supertabular|xltabular|tabu')
      if (tabulars.length && !DRAWN.test(clean)) {
        const made = tabulars.map(range => tableXml(clean.slice(range.start, range.end), frame, { rowcolors: alternating(clean.slice(0, range.start)) })).filter(Boolean)
        if (made.length) return made.join(tableGap) + tableGap
      }
      const pictures = [...clean.matchAll(/\\includegraphics\*?\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/g)]
      const drawn = DRAWN.test(clean) || /\\(input|include)\s*\{/.test(clean) || (!pictures.length && clean.replace(/\\[a-zA-Z]+|\s|[{}]/g, '').length > 0)
      if (drawn) {
        const picture = fragment(clean, frame, clean.match(/\\begin\{([a-zA-Z*]+)\}/)?.[1] ?? type)
        return picture ? para(picture, { style: 'Figure' }) : standIn(clean.match(/\\begin\{([a-zA-Z*]+)\}/)?.[1] ?? type, 'a drawing that needs TeX: not converted')
      }
      if (!pictures.length) return ''
      return para(pictures.flatMap((match, index) => [...(index ? [{ k: 't', text: ' ', fmt: {} }] : []), graphic(match[1] ?? '', match[2], frame)]), { style: 'Figure' })
    }

    function figureXml(block, number, kindName) {
      let body = block.source.replace(/\\(begin|end)\{[a-zA-Z*]+\}(\s*\[[^\]]*\])?/, '').replace(/\\end\{[a-zA-Z*]+\}\s*$/, '')
      const caption = floatCaption(body)
      if (caption) body = body.slice(0, caption.commandStart) + body.slice(caption.after)
      const wide = Boolean(block.wide) || layout.columns === 1
      const frame = { available: wide ? layout.text[0] : layout.columnWidth ?? layout.text[0], max: wordWidth, file: block.file, boxed: false }
      const panels = panelsOf(body)
      let content
      if (panels.length) {
        const rows = []
        let used = 2
        for (const panel of panels) {
          const share = panel.width ? (panel.width.match(/^\s*(\d*\.?\d*)\s*\\(linewidth|textwidth|columnwidth|hsize)/) ? Number(panel.width.match(/^\s*(\d*\.?\d*)/)[1] || 1) : (dimension(panel.width, layout.size) ?? frame.available / panels.length) / frame.available) : 1 / panels.length
          panel.share = clamp(share, 0.05, 1)
          if (panel.newRow || used + panel.share > 1.03) { rows.push([]); used = 0 }
          rows[rows.length - 1].push(panel)
          used += panel.share
        }
        let letter = 0
        const table = rows.map(row => {
          const cells = row.map(panel => {
            const width = frame.max * panel.share
            const mark = panel.plain ? '' : `(${String.fromCharCode(97 + letter)})`
            if (!panel.plain) { setLabels(panel.content + (panel.caption ?? ''), { kind: kindName, number: `${number}${String.fromCharCode(97 + letter)}`, anchor: kindName, base: number }); letter += 1 }
            const inner = floatContent(panel.content, { available: frame.available * panel.share, max: width - 12, file: block.file, boxed: true }, kindName)
            const text = `${mark}${panel.caption?.trim() ? `${mark ? ' ' : ''}${panel.caption.replace(/\\label\s*\{[^}]*\}/g, '')}` : ''}`
            return `<w:tc><w:tcPr><w:tcW w:w="${Math.round(width * TWIP)}" w:type="dxa"/><w:vAlign w:val="bottom"/></w:tcPr>${inner || para('', { style: 'Figure' })}${text ? para(inline(text), { style: 'Caption', spacing: '<w:spacing w:before="0" w:after="60"/>' }) : ''}</w:tc>`
          }).join('')
          return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>`
        }).join('')
        const most = Math.max(...rows.map(row => row.length))
        content = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:jc w:val="center"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${Math.round(frame.max * TWIP / most)}"/>`.repeat(most)}</w:tblGrid>${table}</w:tbl>`
      } else content = floatContent(body, frame, kindName)
      return { content, caption, frame }
    }

    /** "Figure 3: …" with the float's bookmark. */
    function captionXml(kindName, number, caption, short = null) {
      const word = kindName === 'figure' ? names.figure : kindName === 'table' ? names.table : names.algorithm
      now.floats.push({ kind: kindName, number, caption: short ?? caption ?? '' })
      const shown = number
      const separator = layout.name === 'IEEE' || layout.name === 'LNCS' ? '. ' : ': '
      return para([{ k: 't', text: `${word}${CJK_CHAR.test(word) ? ' ' : ' '}${shown}${caption ? separator : ''}`, fmt: layout.name === 'LNCS' ? { bold: true } : {} }, ...(caption ? inline(caption) : [])], { style: 'Caption', marks: bookmark(kindName, number), keepNext: kindName !== 'figure' })
    }

    /* ---------------------------------- blocks ------------------------------- */

    function subBlocks(source, file, baseLine = where.line) {
      const name = `${file}\u0000part`
      const needsFiles = /\\(input|include|subfile)\s*\{/.test(source)
      const sub = parseDocument({ ...(needsFiles ? texts : {}), [name]: `\\begin{document}\n${source}\n\\end{document}\n` }, name)
      for (const [key, value] of Object.entries(sub.labels)) if (!doc.labels[key] && !now.labels.has(key)) now.labels.set(key, value)
      return sub.blocks.map(block => ({ ...block, file: block.file === name ? file : block.file, line: block.file === name ? baseLine + block.line - 2 : block.line, sub: true }))
    }

    function listXml(block, env) {
      const level = (env.level ?? -1) + 1
      const description = /^\s*\\begin\{description\}/.test(block.source)
      const plain = description || block.items.some(item => item.label !== null && item.label !== undefined)
      const id = lists.length + 1
      // "1." for the first enumerate even inside an itemize: the marker follows the depth among lists of its own kind.
      const depth = (block.ordered ? env.ordered ?? 0 : env.bullets ?? 0)
      if (!plain) lists.push({ id, ordered: Boolean(block.ordered), level, depth })
      const left = 720 * (level + 1) - 240
      const itemBase = block.sub ? null : block.file
      return block.items.map(item => {
        const itemLine = itemBase && Number.isInteger(item.start) ? lineAt(itemBase, item.start) : where.line
        const blocks = subBlocks(item.source, block.file, itemLine)
        let out = ''
        let first = true
        const inner = { ...env, level, indent: left, style: 'ListParagraph', align: undefined, ...(plain ? {} : block.ordered ? { ordered: depth + 1 } : { bullets: depth + 1 }) }
        for (const sub of blocks) {
          if (first && sub.type === 'para' && !sub.lead) {
            const pieces = [...(plain && item.label !== null && item.label !== undefined ? [...inline(item.label, description ? { bold: true } : {}), { k: 't', text: ' ', fmt: {} }] : []), ...inline(sub.source, sub.italic ? { italic: true } : {})]
            out += plain ? para(pieces, { style: 'ListParagraph', indent: { left, hanging: 360 } }) : para(pieces, { style: 'ListParagraph', num: { id, level } })
          } else {
            if (first && !plain) out += para('', { style: 'ListParagraph', num: { id, level } })
            out += blockXml(sub, inner)
          }
          first = false
        }
        if (first) out += plain ? para(item.label ? inline(item.label, { bold: description }) : '', { style: 'ListParagraph', indent: { left, hanging: 360 } }) : para('', { style: 'ListParagraph', num: { id, level } })
        return out
      }).join('')
    }

    /** The \begin{subequations} … \end{subequations} a block stands in, or null. */
    function subequationsOf(block) {
      if (block.sub || !Number.isInteger(block.start) || !/subequations/.test(texts[block.file] ?? '')) return null
      let ranges = subequationRanges.get(block.file)
      // Comments are blanked, not removed: the offsets stay those of the file.
      if (!ranges) subequationRanges.set(block.file, ranges = environments((texts[block.file] ?? '').replace(/(^|[^\\])%[^\n]*/g, (whole, before) => before + ' '.repeat(whole.length - before.length)), 'subequations'))
      return ranges.find(range => block.start >= range.bodyStart && block.start < range.bodyEnd) ?? null
    }

    function equationXml(block, env) {
      const multi = /^(align|flalign|alignat|eqnarray|gather|multline)$/.test(block.env)
      const numbered = block.number !== null && block.number !== undefined
      let body = block.source.replace(/^\s*\\begin\{[a-zA-Z*]+\}/, '').replace(/\\end\{[a-zA-Z*]+\}\s*$/, '').replace(/^\s*(\\\[|\$\$)/, '').replace(/(\\\]|\$\$)\s*$/, '')
      body = stripComments(body)
      if (block.env === 'alignat') body = body.replace(/^\s*\{\d+\}/, '')
      if (block.env === 'eqnarray') body = body.replace(/&\s*([^&\\]{0,12}?)\s*&/g, '&$1')
      const rows = multi && block.env !== 'multline' ? splitRows(body) : [body]
      // Inside subequations the lines share one number and are lettered: (2a), (2b); a \label of the group itself names the number.
      const group = subequationsOf(block)
      let family = group ? subequations.get(group) : null
      let groupMark = ''
      if (group && !family) {
        family = { parent: next('equation', block), count: 0 }
        subequations.set(group, family)
        setLabels(texts[block.file].slice(group.bodyStart, group.bodyEnd).replace(/\\begin\{([a-zA-Z*]+)\}[^]*?\\end\{\1\}/g, ''), { kind: 'equation', number: family.parent })
        groupMark = bookmark('equation', family.parent)
      }
      const count = () => family ? `${family.parent}${String.fromCharCode(97 + family.count++)}` : next('equation', block)
      // \intertext{…} between two lines: the display is cut there and the words stand between its parts.
      const parts = [{ rows: [], labels: [], marks: [groupMark] }]
      for (let row of rows) {
        for (let match; (match = row.match(/^\s*\\(?:short)?intertext\s*(?=\{)/));) {
          const words = readGroup(row, match[0].length)
          if (!words) break
          parts.push({ words: words[0] }, { rows: [], labels: [], marks: [] })
          row = row.slice(words[1])
        }
        const part = parts[parts.length - 1]
        const tag = readTag(row)
        let label = null
        if (tag) label = tag.text
        else if (numbered && !/\\(nonumber|notag)\b/.test(row)) label = count()
        if (label !== null) { setLabels(row, { kind: 'equation', number: label }); part.marks.push(bookmark('equation', label)) }
        part.rows.push(row)
        part.labels.push(label === null ? null : math.label(label, Boolean(tag?.bare)))
      }
      return parts.map(part => {
        if (part.words !== undefined) return para(inline(part.words), { indent: { firstLine: 0 } }, env)
        if (!part.rows.some(row => row.replace(/\\label\s*\{[^}]*\}/g, '').trim())) return ''
        const labels = [...part.labels]
        // multline is one equation over several lines: its number stands on the last.
        if (block.env === 'multline' && labels[0]) labels.unshift(...Array(Math.max(0, splitRows(body).length - 1)).fill(null))
        const tex = multi ? (/^(gather|multline)$/.test(block.env) ? `\\begin{gathered}${part.rows.join('\\\\')}\\end{gathered}` : `\\begin{aligned}${part.rows.join('\\\\')}\\end{aligned}`) : part.rows[0]
        const result = math.convert(tex, true, labels)
        if (result.error) {
          if (known) report.mathFallbacks.push({ tex: block.source.slice(0, 200), error: result.error, ...where })
          return para([{ k: 't', text: (parts.length > 1 ? tex : block.source).trim(), fmt: { style: 'LaTeXSource', verbatim: true } }], { style: 'Equation', marks: part.marks.join('') }, env)
        }
        return para(`<m:oMathPara><m:oMath>${result.xml}</m:oMath></m:oMathPara>`, { style: 'Equation', marks: part.marks.join('') }, env)
      }).join('')
    }

    function codeXml(text, env) {
      const lines = text.replace(/\t/g, '    ').split('\n')
      return lines.map(line => para(line ? `<w:r><w:t xml:space="preserve">${esc(line)}</w:t></w:r>` : '', { style: 'Code' }, { indent: env.indent })).join('') + para('', { style: 'Code', spacing: '<w:spacing w:after="120"/>' })
    }

    /** An algorithm as text: its caption between rules, then one paragraph per line (number, indent, keywords in bold, remarks at the right). */
    function algorithmXml(block, number) {
      const source = stripComments(block.source)
      const made = algorithmLines(source, { defs: preamble.raw ?? '', options: algorithmOptions })
      const caption = block.caption?.source ?? floatCaptionOf(block.source)?.value ?? null
      const rule = (side, weight) => `<w:${side} w:val="single" w:sz="${weight}" w:space="2" w:color="000000"/>`
      // algorithm.sty prints "Algorithm 1 Title", algorithm2e "Algorithm 1: Title".
      const head = number === null ? '' : para([{ k: 't', text: `${names.algorithm} ${number}${made?.package === 'algorithm2e' && caption ? ':' : ''}`, fmt: { bold: true } }, ...(caption ? [{ k: 't', text: ' ', fmt: {} }, ...inline(caption)] : [])], { style: 'Caption', align: 'left', keepNext: true, marks: bookmark('algorithm', number), borders: made ? `<w:pBdr>${rule('top', 8)}${rule('bottom', 4)}</w:pBdr>` : '' })
      if (!made) {
        const frame = { available: layout.columnWidth ?? layout.text[0], max: wordWidth, file: block.file }
        const picture = fragment(source.replace(/\\begin\{algorithm\*?\}(\[[^\]]*\])?/, '\\begin{algorithm}[H]').replace(/\\end\{algorithm\*\}/, '\\end{algorithm}'), frame, 'algorithm')
        if (picture) return para(picture, { style: 'Figure' })
        if (known) report.skipped.push({ type: 'algorithm', reason: 'not written for algorithmic, algpseudocode or algorithm2e: kept as source', ...where })
        return head + codeXml(source.replace(/\\(begin|end)\{algorithm\*?\}(\[[^\]]*\])?/g, '').replace(/\\caption\s*\{[^}]*\}/, '').trim(), {})
      }
      const numbered = made.lines.some(line => line.number)
      const gutter = numbered ? 480 : 0
      const right = Math.round(wordWidth * TWIP)
      const colon = made.package === 'algorithm2e' ? '' : ':'
      const body = made.lines.map((line, index) => {
        const left = 360 * line.indent + (line.number || line.indent || made.package === 'algorithm2e' ? gutter : 0)
        const pieces = [...(line.number ? [{ k: 't', text: `${line.number}${colon}`, fmt: {} }, { k: 'x', xml: '<w:r><w:tab/></w:r>', text: ' ' }] : []), ...(line.tex ? inline(line.tex) : [])]
        // A remark stands at the right edge, as TeX sets it; alone on its line it starts where the code does.
        if (line.comment) pieces.push(...(line.tex ? [{ k: 'x', xml: '<w:r><w:tab/></w:r>', text: ' ' }] : []), ...inline(line.comment, made.package === 'algorithm2e' ? { mono: true } : {}))
        const last = index === made.lines.length - 1
        return para(pieces, { style: 'Algorithm', keepNext: !last, indent: { left, hanging: line.number ? left : 0 }, tabs: line.comment && line.tex ? `<w:tabs><w:tab w:val="right" w:pos="${right}"/></w:tabs>` : '', borders: last && number !== null ? `<w:pBdr>${rule('bottom', 8)}</w:pBdr>` : '', spacing: last ? '<w:spacing w:after="160"/>' : '' })
      }).join('')
      return head + body
    }

    function titleXml() {
      let out = ''
      if (head.title.trim()) out += para(inline(head.title), { style: 'Title' })
      const raw = head.source
      const authors = [...raw.matchAll(/\\author\s*(\[[^\]]*\])?\s*\{/g)].map(match => ({ mark: match[1]?.slice(1, -1) ?? '', group: readGroup(raw, match.index + match[0].length - 1) })).filter(item => item.group)
      const affiliations = [...raw.matchAll(/\\(affil|affiliation|address|institute)\s*(\[[^\]]*\])?\s*\{/g)].map(match => ({ mark: match[2]?.slice(1, -1) ?? '', group: readGroup(raw, match.index + match[0].length - 1) })).filter(item => item.group)
      if (authors.length > 1) {
        out += para(authors.flatMap((author, index) => [...(index ? [{ k: 't', text: ', ', fmt: {} }] : []), ...inline(author.group[0]), ...(author.mark ? [{ k: 't', text: author.mark, fmt: { sup: true } }] : [])]), { style: 'Author' })
      } else if (authors.length === 1) {
        const blocks = authors[0].group[0].split(/\\(?:and|And|AND)\b/).map(text => text.trim()).filter(Boolean)
        const multiline = blocks.some(text => /\\\\/.test(text))
        if (multiline) for (const text of blocks) out += para(inline(text), { style: 'Author' })
        else out += para(blocks.flatMap((text, index) => [...(index ? [{ k: 't', text: ', ', fmt: {} }] : []), ...inline(text)]), { style: 'Author' })
      }
      for (const affiliation of affiliations) out += para([...(affiliation.mark ? [{ k: 't', text: affiliation.mark, fmt: { sup: true } }] : []), ...inline(affiliation.group[0])], { style: 'Author', spacing: '<w:spacing w:after="60"/>' })
      const date = head.date.trim()
      if (date && !/^\\today\b/.test(date)) out += para(inline(date), { style: 'Date' })
      return out
    }

    /** \listoffigures and \listoftables: an entry per captioned float — number, caption (the short one when there is one), and its page as a field Word fills in. */
    function floatList(kindName) {
      const items = (known?.floats ?? []).filter(item => item.kind === kindName)
      let out = para([{ k: 't', text: kindName === 'figure' ? names.listfigure : names.listtable, fmt: {} }], { style: 'TOCHeading' })
      const tabs = `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${Math.round(wordWidth * TWIP)}"/></w:tabs>`
      for (const item of items) {
        const anchor = anchorName(kindName, item.number)
        const page = linkable(anchor) ? `<w:r><w:tab/></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGEREF ${anchor} \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${textRun('?', {})}<w:r><w:fldChar w:fldCharType="end"/></w:r>` : ''
        // A footnote of the caption belongs to the caption, not to its entry in the list.
        const caption = item.caption.replace(/\\(footnote|thanks)\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
        out += para([{ k: 't', text: String(item.number), fmt: {} }, { k: 'x', xml: '<w:r><w:tab/></w:r>', text: ' ' }, ...inline(caption), ...(page ? [{ k: 'x', xml: page, text: '' }] : [])], { style: 'TableofFigures', tabs })
      }
      if (items.length) note('pageref')
      return out
    }

    function bibliographyXml(block = {}) {
      let out = block.noHeading ? '' : para(block.title ? inline(block.title) : [{ k: 't', text: names.references, fmt: {} }], { style: 'Heading1', pageBreak: hasChapters })
      if (styled) {
        // The entries as shared/bibstyle.js writes them: what the Visual view shows and what TeX prints.
        for (const key of styled.keys) {
          const entry = styleEntries[key]
          const mark = style.kind === 'numeric' ? styled.number.get(key) : style.kind === 'alphabetic' ? alphaLabel(entry) : null
          out += para([...(mark === null ? [] : [{ k: 't', text: `[${mark}]`, fmt: {} }, { k: 'x', xml: '<w:r><w:tab/></w:r>', text: ' ' }]), ...partPieces(referenceParts(entry, style))], { style: 'Bibliography' })
        }
        return out
      }
      const numeric = bib.kind === 'numeric'
      for (const key of order.keys) {
        const item = order.written.get(key)
        const entry = entries[key]
        if (!item && !entry) continue
        const label = numeric ? `${item?.label && !item.names ? item.label : order.number.get(key)}` : null
        const text = item ? item.text : formatEntry(entry, bib.format, { and: names, abbreviate: bib.abbreviate, year: bib.kind === 'authoryear' ? `${entry.fields.year ?? 'n.d.'}${order.suffix?.get(key) ?? ''}` : undefined })
        out += para([...(label ? [{ k: 't', text: `[${label}]`, fmt: {} }, { k: 'x', xml: '<w:r><w:tab/></w:r>', text: ' ' }] : []), ...inline(text)], { style: 'Bibliography' })
      }
      return out
    }

    function blockXml(block, outer = {}) {
      // A block inside \begin{center} or flushright carries its alignment.
      const env = block.align && ['center', 'right', 'left'].includes(block.align) ? { ...outer, align: block.align } : outer
      const lead = block.lead && block.type !== 'para' ? para(leadPieces(block.lead), { keepNext: true }, env) : ''
      const qed = block.qed && block.type !== 'para' ? para([{ k: 't', text: '□', fmt: {} }], { align: 'right' }, env) : ''
      return lead + blockBody(block, env) + qed
    }

    function blockBody(block, env) {
      switch (block.type) {
        case 'title': return titleXml()
        case 'abstracthead': return para([{ k: 't', text: names.abstract, fmt: {} }], { style: 'AbstractTitle' })
        case 'para': {
          const pieces = [...(block.lead ? leadPieces(block.lead) : []), ...(block.source ? inline(block.source, block.italic ? { italic: true } : {}) : []), ...(block.qed ? [{ k: 't', text: ' □', fmt: {} }] : [])]
          if (!pieces.length) return ''
          if (block.lead) setLabels(block.source ?? '', { kind: 'theorem', number: block.lead.number, title: block.lead.title })
          return para(pieces, { style: env.style ?? (block.abstract ? 'Abstract' : undefined) }, env)
        }
        case 'heading': {
          const level = headingLevel(block.level)
          const title = block.text?.source ?? ''
          const chapter = block.level === 'chapter' && block.number ? (Array.isArray(names.chapter) ? `${names.chapter[0]}${block.number}${names.chapter[1]}` : `${names.chapter} ${block.number}`) : null
          // "Chapter 1", "第一章", "Appendix A": the document model's own wording when it gives one.
          const shown = block.prefix ?? chapter ?? (block.level === 'chapter' || block.level === 'part' || block.appendix ? block.number : sectionNumber(block.number, true))
          const kindName = block.level === 'chapter' || block.level === 'part' ? block.level : 'section'
          if (block.number) now.titles.set(`${kindName}:${block.number}`, piecesText(inline(title)))
          return para([...(shown ? [{ k: 't', text: `${shown}\u2002`, fmt: {} }] : []), ...inline(title)], { style: `Heading${level}`, marks: bookmark(kindName, block.number), pageBreak: block.level === 'chapter' || block.level === 'part' })
        }
        case 'list': return listXml(block, env)
        case 'equation': return equationXml(block, env)
        case 'figure': case 'table': {
          const kindName = block.type
          if (kindName === 'table' && block.bare) {
            const made = tableXml(block.source, { available: layout.columnWidth ?? layout.text[0], max: wordWidth - (env.indent ?? 0) / TWIP, file: block.file })
            return made ? made + tableGap : standIn('tabular', 'could not be read')
          }
          const captioned = Boolean(block.caption ?? floatCaptionOf(block.source))
          const counted = captioned ? next(kindName, block) : null
          // IEEEtran numbers its tables in roman, in the caption and in references to it.
          const number = counted !== null && kindName === 'table' && layout.name === 'IEEE' ? roman(counted) : counted
          if (number !== null) setLabels(block.source, { kind: kindName, number })
          const { content, caption } = figureXml(block, number, kindName)
          const captionText = number === null ? '' : captionXml(kindName, number, caption?.value ?? block.caption?.source ?? '', shortCaption(block.source))
          return kindName === 'table' && block.captionFirst ? captionText + content : content + captionText
        }
        case 'algorithm': {
          const number = next('algorithm', block)
          setLabels(block.source, { kind: 'algorithm', number })
          return algorithmXml(block, number)
        }
        case 'bibliography': return bibliographyXml(block)
        // Where a book changes its page numbering, a page ends or a page style applies: nothing Word needs told.
        case 'matter': case 'break': case 'pagestyle': return ''
        case 'toc': {
          if (block.kind !== 'toc') return floatList(block.kind === 'lof' ? 'figure' : 'table')
          note('toc')
          return para([{ k: 't', text: names.contents, fmt: {} }], { style: 'TOCHeading' })
            + `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${textRun(zh ? '（在 Word 中右键此处 → 更新域，生成目录）' : '(Right-click here in Word → Update Field to build the table of contents.)', { italic: true })}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`
        }
        case 'missing': if (known) report.skipped.push({ type: 'input', reason: `file not found: ${block.source}`, ...where }); return para([{ k: 't', text: `[\\input{${block.source}}: file not found]`, fmt: { style: 'LaTeXSource' } }])
        case 'raw': return rawXml(block, env)
        default: {
          // A block kind this exporter does not know (the document model is shared and grows): keep its text.
          const source = block.text?.source ?? block.source ?? ''
          if (known) report.skipped.push({ type: block.type, reason: 'unknown kind of block: text kept', ...where })
          return source ? para(inline(String(source)), {}, env) : ''
        }
      }
    }

    function rawXml(block, env) {
      const source = block.source
      const name = block.env ?? source.match(/\\begin\{([a-zA-Z*]+)\}/)?.[1] ?? ''
      const base = name.replace('*', '')
      const listing = source.match(LISTING)
      if (listing) {
        const end = source.lastIndexOf(`\\end{${listing[1]}}`)
        const code = source.slice(listing[0].length, end < 0 ? undefined : end).replace(/^\s*\[[^\]\n]*\]/, '').replace(/^\s*\{[^{}\n]*\}/, match => listing[1] === 'minted' ? '' : match).replace(/^[ \t]*\n/, '').replace(/\s+$/, '')
        return codeXml(code, env)
      }
      const range = environments(source, name.replace('*', '\\*'))[0]
      let inner = range ? source.slice(range.bodyStart, range.bodyEnd) : source
      const bodyLine = block.sub ? where.line : block.line
      if (base === 'thebibliography') return bibliographyXml()
      if (/^(quote|quotation|verse|displayquote)$/.test(base)) return subBlocks(inner, block.file, bodyLine).map(sub => blockXml(sub, { ...env, style: 'Quote' })).join('')
      if (/^(center|flushright|flushleft|raggedleft)$/.test(base)) return subBlocks(inner, block.file, bodyLine).map(sub => blockXml(sub, { ...env, align: base === 'center' ? 'center' : base === 'flushleft' ? 'left' : 'right' })).join('')
      if (base === 'algorithmic') { const made = algorithmXml(block, null); if (made) return made }
      if (FIGURE_LIKE.test(base) || TABLE_LIKE.test(base)) {
        const kindName = FIGURE_LIKE.test(base) ? 'figure' : 'table'
        const captioned = Boolean(floatCaptionOf(source))
        const number = captioned ? next(kindName, null) : null
        if (number !== null) setLabels(source, { kind: kindName, number })
        // wrapfigure's {r}{0.4\textwidth} and the like are not content.
        if (/^(wrapfigure|wraptable|SCfigure|SCtable)$/.test(base)) for (let option; (option = inner.match(/^\s*(\[[^\]\n]*\]|\{[^{}\n]*\})/));) inner = inner.slice(option[0].length)
        const fake = { ...block, type: kindName, source: /^(longtable|supertabular|xltabular|tabu|longtabu)$/.test(base) ? source.replace(/\\caption\*?\s*(\[[^\]]*\])?\s*\{[^]*?\}\s*(\\\\)?/, '') : inner, wide: true }
        const frame = { available: layout.text[0], max: wordWidth, file: block.file }
        const caption = floatCaptionOf(source)
        const content = /^(longtable|supertabular|xltabular|tabu|longtabu)$/.test(base) ? (tableXml(fake.source, frame) ?? standIn(base, 'could not be read')) + tableGap : figureXml({ ...fake, source: `\\begin{figure}${inner}\\end{figure}` }, number, kindName).content
        const captionText = number === null ? '' : captionXml(kindName, number, caption?.value ?? '', shortCaption(source))
        return kindName === 'table' ? captionText + content : content + captionText
      }
      const frame = { available: (block.abstract ? -20 : 0) + (layout.columnWidth ?? layout.text[0]), max: wordWidth - (env.indent ?? 0) / TWIP, file: block.file }
      if (DRAWN.test(source)) {
        const picture = fragment(stripComments(source), frame, base)
        return picture ? para(picture, { style: 'Figure' }, env) : standIn(base, 'a drawing that needs TeX: not converted')
      }
      // An environment this exporter does not know. Words are kept as text; its own formatting is lost.
      for (let option; (option = inner.match(/^[ \t]*(\[[^\]\n]*\]|\{[^{}\n]*\})/));) inner = inner.slice(option[0].length)
      if (known) report.skipped.push({ type: base, reason: 'unknown environment: its text is kept, its formatting is not', ...where })
      return subBlocks(inner, block.file, bodyLine).map(sub => blockXml(sub, env)).join('')
    }

    /* --------------------------------- document ------------------------------ */

    let body = ''
    for (const block of doc.blocks) {
      where = { file: block.file, line: block.line }
      try { body += blockXml(block, {}) } catch (problem) {
        if (known) report.skipped.push({ type: block.type, reason: `could not be converted (${String(problem?.message ?? problem).slice(0, 120)})`, ...where })
        body += para([{ k: 't', text: (block.source ?? block.text?.source ?? '').slice(0, 4000), fmt: { style: 'LaTeXSource', verbatim: true } }])
      }
    }
    // \nocite on a line of its own prints nothing where it stands; the document model recorded what it names.
    for (const key of doc.citations ?? []) cite(key)
    if (doc.nocite) now.citedAll = true
    const twips = value => Math.round(value * TWIP)
    body += `<w:sectPr><w:pgSz w:w="${twips(page[0])}" w:h="${twips(page[1])}"/><w:pgMar w:top="${twips(margins.top)}" w:right="${twips(margins.right)}" w:bottom="${twips(margins.bottom)}" w:left="${twips(margins.left)}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`
    return {
      body, footnotes, lists, media, links, report, requests, size, cjk,
      meta: { title: piecesText(inline(head.title)).slice(0, 250), author: piecesText(inline(head.author.replace(/\\(and|And|AND)\b/g, ', ').replace(/\\(thanks|footnote)\s*\{[^}]*\}/g, '').replace(/\\\\/g, ', '))).slice(0, 250), lang: layout.lang && layout.lang !== 'en' ? { zh: 'zh-CN', ja: 'ja-JP', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT', pt: 'pt-PT', ko: 'ko-KR' }[layout.lang] : undefined },
      known: { labels: now.labels, anchors: now.anchors, cited: now.cited, citedAll: now.citedAll, titles: now.titles, floats: now.floats },
    }
  }

  return { render, doc }
}
