/**
 * Word counts of a LaTeX project, the way a journal's limits are stated:
 * the abstract, the main text, each section, captions, footnotes, the
 * appendix; Latin words and CJK characters (one character counts as one
 * word); floats, equations, citations. The scan follows \input from the main
 * file and also collects what the submission checks need (labels, references,
 * graphics, headings, leftover markers), each with its file and line.
 *
 * What is a word follows texcount's conventions: comments, commands, labels,
 * math, \ref and \cite are not words; a hyphenated compound is one word.
 * Chinese and Japanese follow the word processors: every character counts,
 * punctuation marks too.
 * Pure functions, shared by the server, the browser and the tests.
 */
import { braceIndex, parsePreamble } from './texdoc.js'
import { commandsIn, firstFrom, placesOf } from './texscan.js'

/* -------------------------------- words -------------------------------- */

const CJK_LETTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
/** East Asian punctuation: 、。〈〉《》「」【】 and the full-width forms ，．：；？！（）. */
const CJK_PUNCTUATION = /[\u3001-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/
/** Marks both scripts use: they count as characters only next to Chinese or Japanese text. */
const SHARED_PUNCTUATION = /[\u2018\u2019\u201c\u201d\u2014\u2026\u00b7]/
const WORD = /[\p{L}\p{N}]+(?:(?:[-'’._/@]|(?<=\d),(?=\d))[\p{L}\p{N}]+)*/gu

/**
 * Words of plain text. Latin (and any other spaced script) counts by word.
 * Chinese and Japanese count by character, punctuation marks included, which
 * is what a word processor reports as 字数; `punct` says how many of the
 * `cjk` characters are punctuation.
 */
export function countText(text) {
  const chars = [...String(text ?? '')]
  const eastAsian = char => char !== undefined && (CJK_LETTER.test(char) || CJK_PUNCTUATION.test(char))
  // The nearest character either side that is neither white space nor a mark both scripts use, found for every place in
  // two passes (looked for from each mark, a run of quotes and spaces cost the square of its length: 30,000 of them, twelve seconds).
  let nearest = null
  const neighbour = (from, step) => {
    if (!nearest) {
      const passed = char => /\s/.test(char) || SHARED_PUNCTUATION.test(char)
      const [before, after] = [new Array(chars.length), new Array(chars.length)]
      for (let at = 1; at < chars.length; at += 1) before[at] = passed(chars[at - 1]) ? before[at - 1] : chars[at - 1]
      for (let at = chars.length - 2; at >= 0; at -= 1) after[at] = passed(chars[at + 1]) ? after[at + 1] : chars[at + 1]
      nearest = { before, after }
    }
    return step < 0 ? nearest.before[from] : nearest.after[from]
  }
  let cjk = 0
  let punct = 0
  let rest = ''
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]
    if (CJK_LETTER.test(char)) cjk += 1
    else if (CJK_PUNCTUATION.test(char) || (SHARED_PUNCTUATION.test(char) && (eastAsian(neighbour(index, -1)) || eastAsian(neighbour(index, 1))))) { cjk += 1; punct += 1 } else { rest += char; continue }
    rest += ' '
  }
  const latin = rest.match(WORD)?.length ?? 0
  return { latin, cjk, punct, words: latin + cjk }
}

const zero = () => ({ latin: 0, cjk: 0, punct: 0, words: 0 })
const add = (total, part) => { total.latin += part.latin; total.cjk += part.cjk; total.punct += part.punct ?? 0; total.words += part.words; return total }

/* ------------------------------ statements ----------------------------- */

/**
 * The end-matter statements journals ask for, recognised by the title of a
 * heading, a paragraph title or a bold lead-in, in English and Chinese.
 */
export const STATEMENTS = {
  dataAvailability: { zh: '数据可用性', en: 'Data availability', pattern: /data(,? (code|materials?))?( and (code|materials?|software))? (availab|access|sharing)|availability of (data|materials)|open (data|research)|数据(及|和|与)?(代码|材料)?的?(可用性|可获得性|可获取性|可得性|可及性|获取|共享|声明)/i },
  codeAvailability: { zh: '代码可用性', en: 'Code availability', pattern: /(code|software)( and data)? availab|availability of (code|software)|data and code availab|代码(及|和|与)?(数据)?的?(可用性|可获得性|可获取性|获取|共享|声明)/i },
  competingInterests: { zh: '利益冲突', en: 'Competing interests', pattern: /(competing|conflicts?|conflicting|declarations?) of (competing )?interests?|competing (financial )?interests?|conflicts? of interests?|利益冲突|利益声明|竞争(性)?利益|利益关系/i },
  authorContributions: { zh: '作者贡献', en: 'Author contributions', pattern: /authors?['’]?s?['’]? contributions?|contributions? of (the )?authors|credit (authorship|author) (contribution )?statement|contributorship|作者(的)?贡献/i },
  funding: { zh: '基金 / 资助', en: 'Funding', pattern: /^funding\b|\bfunding (sources?|statement|information|acknowledge?ments?)|financial (support|disclosure)|grant (support|information)|基金(项目|资助|支持)|资助(项目|信息|来源|声明)|项目资助|经费(来源|支持)/i },
  ethics: { zh: '伦理声明', en: 'Ethics', pattern: /ethic(s|al) (statement|approval|declarations?|considerations?|review|compliance)|^ethics\b|institutional review board|\birb (approval|statement)|informed consent|consent to participate|compliance with ethical standards|伦理(学)?(声明|审查|审批|批准|委员会)|知情同意/i },
  acknowledgements: { zh: '致谢', en: 'Acknowledgements', pattern: /^acknowledge?ments?\b|^acknowledge?ments? and|^acks?$|致\s*谢|鸣\s*谢/i },
  aiUse: { zh: 'AI 使用声明', en: 'AI use', pattern: /(use|usage|disclosure|declaration|statement) (of|on) (generative )?(ai|artificial intelligence|llms?|large language models?|ai[- ]assisted tech)|(generative )?\bai\b[- ](use|usage|disclosure|assistance|statement)|\bllms? (use|usage|disclosure)|(人工智能|生成式人工智能|\bAI\b|AIGC|大语言模型|大模型)\s*(?:(工具)\s*)?(?:(使用|应用)\s*)?(说明|声明|情况)/i },
}

/** Headings that only hold statements ("Declarations" with sub-headings). */
const STATEMENT_CONTAINER = /^(declarations?|statements( and declarations)?|end ?notes|additional information|声明)$/i

/** Commands and environments of journal classes that are a statement by themselves. */
const STATEMENT_NAMES = {
  acks: 'acknowledgements', acknowledgments: 'acknowledgements', acknowledgements: 'acknowledgements', acknowledgment: 'acknowledgements', acknowledgement: 'acknowledgements', ack: 'acknowledgements',
  funding: 'funding', authorcontributions: 'authorContributions', contributions: 'authorContributions', authorcontribution: 'authorContributions',
  dataavailability: 'dataAvailability', codeavailability: 'codeAvailability', conflictsofinterest: 'competingInterests', competinginterests: 'competingInterests', conflictofinterest: 'competingInterests',
  institutionalreview: 'ethics', informedconsent: 'ethics', ethics: 'ethics',
  aiuse: 'aiUse', aidisclosure: 'aiUse', llmusage: 'aiUse', aistatement: 'aiUse',
}

/** The statements a title names, e.g. "Data and code availability" → both. */
export function statementsIn(title) {
  const clean = String(title ?? '').replace(/(?<![\s.:：。])[\s.:：。]+$/u, '').trim()
  if (!clean || clean.length > 90) return []
  return Object.keys(STATEMENTS).filter(key => STATEMENTS[key].pattern.test(clean))
}

/* -------------------------------- tables ------------------------------- */

const SECTION_LEVEL = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 }
const FLOATS = {
  figure: 'figure', 'figure*': 'figure', wrapfigure: 'figure', sidewaysfigure: 'figure', 'sidewaysfigure*': 'figure', SCfigure: 'figure', teaserfigure: 'figure',
  table: 'table', 'table*': 'table', wraptable: 'table', sidewaystable: 'table', 'sidewaystable*': 'table', SCtable: 'table',
  algorithm: 'algorithm', 'algorithm*': 'algorithm', listing: 'listing', 'listing*': 'listing',
}
const TABULAR = new Set(['tabular', 'tabular*', 'tabularx', 'tabulary', 'longtable', 'longtable*', 'supertabular', 'xltabular', 'tblr', 'longtblr', 'NiceTabular', 'NiceTabular*', 'array'])
const DISPLAY_MATH = /^(equation|align|gather|multline|eqnarray|displaymath|flalign|alignat|xalignat|IEEEeqnarray|dmath|empheq)\*?$/
/** Environments whose content is not prose and is skipped as a whole. */
const OPAQUE = new Set(['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted', 'comment', 'filecontents', 'filecontents*', 'tikzpicture', 'pgfpicture', 'tikzcd', 'forest', 'algorithmic', 'algorithm2e', 'CCSXML', 'picture', 'asy', 'luacode', 'pycode', 'links'])
/** How many {arguments} follow \begin{name} ([optional] ones are skipped anyway). */
const ENV_ARGS = {
  minipage: 1, subfigure: 1, subtable: 1, wrapfigure: 2, wraptable: 2, multicols: 1, spacing: 1, adjustbox: 1, adjustwidth: 2, tabular: 1, 'tabular*': 2, tabularx: 2, tabulary: 2,
  longtable: 1, 'longtable*': 1, array: 1, supertabular: 1, xltabular: 2, tblr: 1, longtblr: 1, NiceTabular: 1, 'NiceTabular*': 2, thebibliography: 1, list: 2, CJK: 2, 'CJK*': 2, textblock: 1, column: 1,
  restatable: 2, SCfigure: 1, SCtable: 1, tcolorbox: 0, mdframed: 0, lrbox: 1, otherlanguage: 1, 'otherlanguage*': 1, IEEEbiography: 1, IEEEbiographynophoto: 1, alertblock: 1, block: 1, exampleblock: 1,
}
/** Commands whose {arguments} are not text: name → how many to skip. */
const SKIP_ARGS = {
  usepackage: 1, documentclass: 1, RequirePackage: 1, vspace: 1, hspace: 1, vskip: 0, hskip: 0, url: 1, nolinkurl: 1, path: 1, pagestyle: 1, thispagestyle: 1, setlength: 2, addtolength: 2, setcounter: 2,
  addtocounter: 2, stepcounter: 1, refstepcounter: 1, color: 1, definecolor: 3, colorlet: 2, pagecolor: 1, hypersetup: 1, geometry: 1, captionsetup: 1, bibliographystyle: 1, rule: 2, cline: 1, cmidrule: 1,
  specialrule: 3, arrayrulecolor: 1, rowcolor: 1, cellcolor: 1, columncolor: 1, fontsize: 2, linespread: 1, pagenumbering: 1, markboth: 2, markright: 1, numberwithin: 2, counterwithin: 2, theoremstyle: 1,
  crefname: 3, Crefname: 3, crefformat: 2, newtheorem: 2, newcolumntype: 2, phantom: 1, hphantom: 1, vphantom: 1, includeonly: 1, pgfplotsset: 1, usetikzlibrary: 1, tikzset: 1, lstset: 1, sisetup: 1,
  DeclareMathOperator: 2, DeclareRobustCommand: 2, newcounter: 1, newlength: 1, input: 1, date: 1, thanks: 1, email: 1, affiliation: 1, address: 1, institute: 1, affil: 1, orcid: 1,
  orcidlink: 1, authorrunning: 1, titlerunning: 1, shorttitle: 1, shortauthors: 1, received: 1, accepted: 1, doi: 1, copyrightyear: 1, acmYear: 1, acmDOI: 1, acmConference: 4, acmISBN: 1, setcopyright: 1,
  ccsdesc: 1, pdfinfo: 1, hyphenation: 1, graphicspath: 1, addbibresource: 1, nocite: 1, tag: 1, ce: 1, num: 1, si: 1, unit: 1, ang: 1, gls: 1, Gls: 1, glspl: 1, Glspl: 1, acrshort: 1, acrlong: 1,
  acrfull: 1, ac: 1, acp: 1, acf: 1, acs: 1, acl: 1, IfFileExists: 1, raisebox: 1, parbox: 1, resizebox: 2, scalebox: 1, rotatebox: 1, multicolumn: 2, multirow: 2, textcolor: 1, colorbox: 1, fcolorbox: 2,
  href: 1, hyperlink: 1, hypertarget: 1, bibpunct: 6, setcitestyle: 1, footnotemark: 0, vref: 1, SI: 2, qty: 2, SIrange: 3, numrange: 2, enlargethispage: 1, looseness: 0, selectlanguage: 1,
  foreignlanguage: 1, setmainfont: 1, setCJKmainfont: 1, setsansfont: 1, setmonofont: 1, newfontfamily: 2, fancyhead: 1, fancyfoot: 1, fancyhf: 1, titleformat: 5, titlespacing: 4, setlist: 1, lstinputlisting: 1,
  inputminted: 2, includepdf: 1, bibitem: 1, newacronym: 3, newglossaryentry: 2, makeatletter: 0, index: 1, glsadd: 1, linenumbers: 0, todototoc: 0, listoftodos: 0, externaldocument: 1,
}
/** Commands that print one word themselves (after their skipped arguments). */
const ONE_WORD = new Set(['LaTeX', 'TeX', 'BibTeX', 'XeTeX', 'LuaTeX', 'LaTeXe', 'ce', 'num', 'si', 'unit', 'ang', 'gls', 'Gls', 'glspl', 'Glspl', 'acrshort', 'acrlong', 'acrfull', 'ac', 'acp', 'acf', 'acs', 'acl', 'SI', 'qty', 'SIrange', 'numrange', 'today'])
const SPACE_COMMANDS = new Set(['par', 'newline', 'linebreak', 'item', 'quad', 'qquad', 'hfill', 'vfill', 'smallskip', 'medskip', 'bigskip', 'noindent', 'indent', 'and', 'And', 'AND', 'sep', 'enspace', 'space', 'tabularnewline', 'hline', 'toprule', 'midrule', 'bottomrule', 'newpage', 'clearpage', 'pagebreak', 'centering', 'raggedright', 'maketitle', 'tableofcontents', 'footnotesize', 'small', 'large', 'dots', 'ldots', 'cdots', 'textbackslash'])
const LETTERS = { ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', i: 'i', j: 'j' }
const CITE = /^(?:paren|text|foot|footfull|auto|smart|super|full|no|short|online|Paren|Text|Foot|Auto|Smart|Super)?[cC]ite(?:s|p|t|alp|alt|author|year|yearpar|title|num|text|A|N|NP)?$/
const REFS = new Set(['ref', 'eqref', 'cref', 'Cref', 'autoref', 'pageref', 'nameref', 'vref', 'Vref', 'cpageref', 'Cpageref', 'subref', 'labelcref', 'namecref', 'fref', 'Fref', 'zcref', 'crefrange', 'Crefrange', 'autopageref', 'vpageref'])
const MARKER_COMMANDS = new Set(['todo', 'TODO', 'fixme', 'FIXME', 'fxnote', 'fxwarning', 'fxerror', 'fxfatal', 'missingfigure', 'lipsum', 'blindtext', 'Blindtext', 'blinddocument', 'kant'])
const LEAD_COMMANDS = new Set(['textbf', 'textit', 'emph', 'textsc', 'underline', 'bmhead', 'runinhead'])
const KEYWORD_ENVS = new Set(['keywords', 'IEEEkeywords', 'keyword', 'keywords*'])
/** A heading or bold lead-in that opens the abstract where there is no abstract environment (theses, contest papers). */
const ABSTRACT_TITLE = /^(abstract|summary|english abstract|摘\s*要|中文摘要|英文摘要|内容摘要|内容提要)$/i
const KEYWORD_LEAD = /^(key\s?-?words?( and phrases)?|index terms|关键词|关键字|關鍵詞)$/i
const KEYWORD_TEXT = /^(?:key\s?-?words?(?: and phrases)?|index terms|关键词|关键字|關鍵詞)\s*[:：]/i
const PARAGRAPH_END = /\n[ \t]*\n|\\(?:section|subsection|chapter|paragraph|begin|end|maketitle|par)\b/

/* ------------------------------- the scan ------------------------------ */

/**
 * What is looked up in a text while it is counted, read once per text: where a group and a bracket close, and where
 * a mark next stands. Each used to be read for from the place of the asking — to the end of the text when a brace,
 * a bracket or a \\[ never closes, so that a megabyte of `\\cite[` or `\\[` took minutes.
 */
function textIndex(src) {
  const braces = braceIndex(src)
  const marks = new Map()
  let every = null
  let brackets = null
  const index = {
    group: braces.group,
    /** The first `mark` at or after `from`, or -1 (src.indexOf(mark, from)). */
    next(mark, from) {
      let places = marks.get(mark)
      if (!places) {
        // Many different one-character marks (the delimiters of \\verb): every character's places are listed in one pass.
        if (mark.length === 1 && marks.size >= 24) {
          if (!every) { every = new Map(); for (let at = 0; at < src.length; at += 1) { const list = every.get(src[at]); if (list) list.push(at); else every.set(src[at], [at]) } }
          places = every.get(mark) ?? []
        } else places = placesOf(src, mark)
        marks.set(mark, places)
      }
      return firstFrom(places, from)
    },
    /**
     * Where the [ at `i` closes: the first ] after it that stands outside every brace opened since, unless a
     * paragraph ends first (-1). A character after a backslash is neither.
     */
    bracket(i) {
      if (!brackets) {
        const [closes, breaks] = [[], []]
        for (let at = 0; at < src.length; at += 1) {
          const c = src[at]
          if (c === '\\') at += 1
          else if (c === ']') closes.push(at)
          else if (c === '\n' && src[at + 1] === '\n') breaks.push(at)
        }
        // A tree of the least depth among the ] of each stretch: the first ] no deeper than the [ is found without reading up to it.
        let size = 1
        while (size < closes.length) size *= 2
        const least = new Int32Array(2 * size).fill(2147483647)
        closes.forEach((at, place) => { least[size + place] = braces.depth[at] })
        for (let node = size - 1; node > 0; node -= 1) least[node] = Math.min(least[2 * node], least[2 * node + 1])
        const find = (node, low, high, from, limit) => {
          if (high <= from || least[node] > limit) return -1
          if (high - low === 1) return low
          const middle = (low + high) >> 1
          const left = find(2 * node, low, middle, from, limit)
          return left >= 0 ? left : find(2 * node + 1, middle, high, from, limit)
        }
        brackets = { closes, breaks, first: (from, limit) => find(1, 0, size, from, limit) }
      }
      // The place of the first ] after i in the list, by halving.
      let low = 0
      let high = brackets.closes.length
      while (low < high) { const middle = (low + high) >> 1; if (brackets.closes[middle] <= i) low = middle + 1; else high = middle }
      const place = brackets.first(low, braces.depth[i])
      if (place < 0) return -1
      const close = brackets.closes[place]
      const end = firstFrom(brackets.breaks, i + 1)
      return end >= 0 && end < close ? -1 : close
    },
  }
  return index
}

/** Replace comments by spaces (offsets and lines stay) and blank %TC:ignore … %TC:endignore regions. */
function blankComments(text) {
  const index = textIndex(text)
  const out = text.split('')
  let ignoring = false
  let i = 0
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (ignoring && c !== '%') { if (c !== '\n') out[i] = ' '; i += 1; continue }
    if (c === '\\') {
      // \url{…%20…}: a percent sign inside a URL is not a comment.
      const url = /^\\(?:url|href|path|nolinkurl)\s*\{/.exec(text.slice(i, i + 16))
      if (url && !ignoring) {
        const group = index.group(i + url[0].length - 1)
        const newline = group ? index.next('\n', i) : -1
        if (group && !(newline >= 0 && newline < group[1])) { i = group[1]; continue }
      }
      i += 2
      continue
    }
    if (c === '%') {
      let end = text.indexOf('\n', i)
      if (end < 0) end = n
      const comment = text.slice(i, end)
      if (/^%+\s*TC:\s*ignore\b/i.test(comment)) ignoring = true
      else if (/^%+\s*TC:\s*endignore\b/i.test(comment)) ignoring = false
      for (let j = i; j < end; j += 1) out[j] = ' '
      i = end
      continue
    }
    i += 1
  }
  return out.join('')
}

function lineIndex(text) {
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return offset => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle] <= offset) low = middle
      else high = middle - 1
    }
    return low + 1
  }
}

const dirOf = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''

/**
 * Scan a project. `texts` maps paths to file contents; `main` is the main
 * .tex file. Returns the raw analysis: `summarize` turns it into the counts a
 * person reads, shared/submission.js checks it against a journal's rules.
 */
export function analyzeProject(texts, main) {
  const mainSource = String(texts[main] ?? '')
  const preamble = parsePreamble(mainSource)
  const macros = { ...preamble.macros }
  for (const pkg of preamble.packages) {
    const local = Object.keys(texts).find(path => path.split('/').pop() === `${pkg.name}.sty`)
    if (local) for (const [name, macro] of Object.entries(parsePreamble(String(texts[local])).macros)) macros[name] ??= macro
  }
  const blanked = new Map()
  const sourceOf = path => { if (!blanked.has(path)) blanked.set(path, blankComments(String(texts[path] ?? ''))); return blanked.get(path) }
  const lines = new Map()
  const lineOf = (path, offset) => { if (!lines.has(path)) lines.set(path, lineIndex(String(texts[path] ?? ''))); return lines.get(path)(offset) }

  const st = {
    files: [main], region: 'body', targets: [], captures: [], run: '', paraStart: true, paraKind: null, statementLevel: null,
    buckets: { title: zero(), abstract: zero(), headings: zero(), captions: zero(), footnotes: zero(), tables: zero(), discard: zero() },
    segments: [], segment: null, headings: [], leads: [], statements: [],
    title: null, authors: null, keywords: null, abstract: null, abstractHeads: [],
    floats: [], floatStack: [], widths: [], envs: [], graphics: [], graphicsPath: [], labels: {}, duplicateLabels: [], refs: [], cites: new Map(), citeCommands: 0, nocite: new Set(), nociteAll: false,
    equations: 0, inlineMath: 0, markers: [], bibFiles: [], bibItems: [], bibliography: null, longtables: 0, depth: 0, mathChars: 0,
  }
  /** An abstract that is a section keeps its text, as the abstract environment does. */
  function closeSegment() {
    const buffer = st.segment?.buffer
    if (!buffer || !st.captures.includes(buffer)) return
    st.captures.splice(st.captures.indexOf(buffer), 1)
    st.segment.text = buffer.text.replace(/\s+/g, ' ').trim()
  }
  function newSegment(heading, kind) {
    closeSegment()
    st.segment = { heading, kind, counts: zero() }
    if (kind === 'abstract') { st.segment.buffer = { text: '' }; st.captures.push(st.segment.buffer) }
    st.segments.push(st.segment)
  }
  newSegment(null, 'body')

  const target = () => st.targets.length ? st.targets[st.targets.length - 1] : null
  function flush() {
    if (!st.run) return
    const counted = countText(st.run)
    st.run = ''
    if (!counted.words) return
    const name = target()
    if (name) add(st.buckets[name], counted)
    else if (st.paraKind === 'discard') return
    else if (st.paraKind === 'statements' && st.segment.kind !== 'statements') { st.paraCounts ??= zero(); add(st.paraCounts, counted) } else add(st.segment.counts, counted)
  }
  const emit = text => {
    st.run += text
    for (const capture of st.captures) capture.text += text
    if (st.paraStart && /\S/.test(text)) st.paraStart = false
  }
  const space = () => emit(' ')
  const paragraphBreak = () => { flush(); st.paraStart = true; st.paraKind = null }
  function withTarget(name, run) { flush(); st.targets.push(name); try { run() } finally { flush(); st.targets.pop() } }
  function capture(run) {
    const buffer = { text: '' }
    st.captures.push(buffer)
    try { run() } finally { st.captures.splice(st.captures.indexOf(buffer), 1) }
    return buffer.text.replace(/\s+/g, ' ').trim()
  }
  const currentFloat = () => st.floatStack[st.floatStack.length - 1] ?? null

  function resolveInput(name, from) {
    const clean = name.trim().replace(/^\.\//, '')
    for (const base of ['', dirOf(main), dirOf(from)]) {
      for (const candidate of [clean, `${clean}.tex`]) if (typeof texts[base + candidate] === 'string') return base + candidate
    }
    return null
  }

  function startHeading(level, title, where, starred) {
    flush()
    const kinds = statementsIn(title)
    const heading = { level, title, starred, path: where.path, line: where.line, statements: kinds, appendix: st.region === 'appendix' }
    st.headings.push(heading)
    for (const kind of kinds) st.statements.push({ kind, path: where.path, line: where.line, title })
    if (st.statementLevel !== null && level <= st.statementLevel) st.statementLevel = null
    if (st.statementLevel === null && (kinds.length || STATEMENT_CONTAINER.test(title.trim()))) st.statementLevel = level
    newSegment(heading, ABSTRACT_TITLE.test(title.trim()) ? 'abstract' : st.statementLevel !== null ? 'statements' : st.region)
    st.paraStart = true
    st.paraKind = null
    return heading
  }
  function markStatement(kind, where, title) {
    flush()
    st.statements.push({ kind, path: where.path, line: where.line, title })
    newSegment({ level: 5, title, path: where.path, line: where.line, statements: [kind], appendix: st.region === 'appendix', lead: true }, 'statements')
    if (st.statementLevel === null) st.statementLevel = 5
  }

  const skipSpaces = (src, i, to) => { while (i < to && (src[i] === ' ' || src[i] === '\t' || (src[i] === '\n' && src[i + 1] !== '\n'))) i += 1; return i }
  // One index per text that is scanned (a file, the expansion of a macro): see textIndex.
  const indexes = new Map()
  const indexed = src => { let index = indexes.get(src); if (!index) indexes.set(src, index = textIndex(src)); return index }
  function bracket(src, i, to) {
    if (src[i] !== '[') return null
    const close = indexed(src).bracket(i)
    return close < 0 || close >= to ? null : [src.slice(i + 1, close), close + 1]
  }
  const group = (src, i, to) => { const found = src[i] === '{' ? indexed(src).group(i) : null; return found && found[1] <= to ? found : null }
  /** Skip [optional] arguments at i, returning the last one's content. */
  function optionals(src, i, to) {
    let last = null
    for (;;) {
      const at = skipSpaces(src, i, to)
      const found = bracket(src, at, to)
      if (!found) return [last, i]
      last = found[0]
      i = found[1]
    }
  }
  /** Read `count` {arguments} (skipping [optional] ones between them). Returns their ranges. */
  function args(src, i, to, count) {
    const found = []
    for (let k = 0; k < count; k += 1) {
      ;[, i] = optionals(src, i, to)
      const at = skipSpaces(src, i, to)
      const one = group(src, at, to)
      if (!one) break
      found.push({ value: one[0], start: at + 1, end: one[1] - 1 })
      i = one[1]
    }
    return [found, i]
  }

  function keywordsFrom(text, where) {
    const items = text.replace(/\\sep\b|\\and\b|\\\\|\\,/g, ';').replace(/\\[`'^"~=.]\s*\{?\\?([a-zA-Z])\}?/g, '$1').replace(/\\[a-zA-Z]+\*?|[{}]/g, ' ').split(/[;,；，、·•|\n]+/).map(item => item.replace(/\s+/g, ' ').replace(/^[\s:：.—-]+|[\s.。]+$/g, '')).filter(Boolean)
    if (items.length && !st.keywords) st.keywords = { items, path: where.path, line: where.line }
  }

  /** 基金项目：… in a first-page footnote is how Chinese journals state funding. */
  function noteStatement(text, where) {
    const lead = /^\s*([^:：]{2,40})[:：]/.exec(text)
    for (const kind of statementsIn(lead?.[1] ?? '')) st.statements.push({ kind, path: where.path, line: where.line, title: lead[1].trim() })
  }
  function mathLabels(body, where, offset) {
    for (const label of commandsIn(body, /\\label\s*(?=\{)/g, { optional: 0, filled: true })) defineLabel(label.argument.trim(), where(offset + label.index), 'equation')
  }
  function defineLabel(key, where, kind) {
    const float = currentFloat()
    if (float) float.labels.push(key)
    if (st.labels[key]) st.duplicateLabels.push({ key, path: where.path, line: where.line })
    else st.labels[key] = { path: where.path, line: where.line, kind: float?.type ?? kind ?? 'text' }
  }

  /** Scan src[from, to). `where(offset)` gives { path, line }. */
  function scan(src, from, to, where) {
    let i = from
    const path = where(from).path
    while (i < to) {
      const c = src[i]
      if (c === '\\') { i = command(src, i, to, where, path); continue }
      if (c === '$') {
        const display = src[i + 1] === '$'
        const close = display ? indexed(src).next('$$', i + 2) : closingDollar(src, i + 1, to)
        if (close < 0 || close >= to) { i += display ? 2 : 1; continue }
        if (display) { st.equations += 1; mathLabels(src.slice(i + 2, close), where, i + 2) } else st.inlineMath += 1
        mathText(src.slice(i + (display ? 2 : 1), close))
        i = close + (display ? 2 : 1)
        continue
      }
      if (c === '\n') {
        if (src[i + 1] === '\n' || /^\n[ \t]*\n/.test(src.slice(i, i + 40))) paragraphBreak()
        else space()
        i += 1
        continue
      }
      if (c === '{' || c === '}') { i += 1; continue }
      if (st.paraStart && !target() && /[\p{L}]/u.test(c) && KEYWORD_TEXT.test(src.slice(i, i + 40))) {
        const stop = src.slice(i, to).search(PARAGRAPH_END)
        const end = stop < 0 ? to : i + stop
        keywordsFrom(src.slice(i, end).replace(KEYWORD_TEXT, ''), where(i))
        flush()
        i = end
        continue
      }
      if (c === '~' || c === '&') { space(); i += 1; continue }
      if (c === '-' && src[i + 1] === '-') { space(); i += src[i + 2] === '-' ? 3 : 2; continue }
      if (c === '?' && src[i + 1] === '?') {
        st.markers.push({ kind: 'unresolved', text: '??', ...where(i) })
        while (src[i] === '?') i += 1
        space()
        continue
      }
      emit(c)
      i += 1
    }
  }
  function closingDollar(src, i, to) {
    for (let j = i; j < to; j += 1) {
      if (src[j] === '\\') { j += 1; continue }
      if (src[j] === '$') return j
      if (src[j] === '\n' && src[j + 1] === '\n') return -1
    }
    return -1
  }
  /** Math is not words; a captured title or abstract still gets its length. */
  function mathText(body) {
    flush()
    const visible = body.replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}^_\s\\]/g, '')
    for (const buffer of st.captures) { buffer.text += ` ${visible} `; buffer.math = (buffer.math ?? 0) + visible.length }
    st.run += ' '
    if (st.paraStart) st.paraStart = false
  }

  function command(src, i, to, where, path) {
    const next = src[i + 1]
    if (next === undefined) return i + 1
    if (!/[a-zA-Z]/.test(next)) {
      if (next === '\\') { space(); const [, after] = optionals(src, src[i + 2] === '*' ? i + 3 : i + 2, to); return after }
      if (next === '(' || next === '[') {
        const close = indexed(src).next(next === '(' ? '\\)' : '\\]', i + 2)
        if (close < 0 || close >= to) return i + 2
        if (next === '(') st.inlineMath += 1
        else { st.equations += 1; mathLabels(src.slice(i + 2, close), where, i + 2) }
        mathText(src.slice(i + 2, close))
        return close + 2
      }
      if ("'`^\"~=.".includes(next)) {
        // An accent: the letter it sits on belongs to the word.
        let at = i + 2
        const one = group(src, at, to)
        if (one) { emit(one[0].replace(/\\([ij])\b/g, '$1').replace(/[^\p{L}]/gu, '')); return one[1] }
        if (src[at] === '\\' && /[ij]/.test(src[at + 1] ?? '')) { emit(src[at + 1]); return at + 2 }
        if (/\p{L}/u.test(src[at] ?? '')) { emit(src[at]); at += 1 }
        return at
      }
      if (next === ',') { if (!(/\d/.test(src[i - 1] ?? '') && /\d/.test(src[i + 2] ?? ''))) space(); return i + 2 }
      if (next === '-' || next === '/') return i + 2
      if ('%&$#_'.includes(next)) { emit(next === '_' ? '_' : next === '%' ? '%' : ' '); return i + 2 }
      space()
      return i + 2
    }
    let end = i + 1
    while (end < to && /[a-zA-Z@]/.test(src[end])) end += 1
    const name = src.slice(i + 1, end)
    const starred = src[end] === '*'
    if (starred) end += 1
    const here = where(i)

    if (name === 'begin' || name === 'end') {
      const env = group(src, skipSpaces(src, end, to), to)
      if (!env) return end
      return name === 'begin' ? beginEnv(src, env[0].trim(), env[1], to, where, here) : endEnv(env[0].trim(), env[1])
    }
    if (name === 'input' || name === 'include' || name === 'subfile' || name === 'subfileinclude' || name === 'import' || name === 'subimport' || name === 'includefrom' || name === 'inputfrom') {
      const double = /import|from/.test(name)
      const [found, after] = args(src, end, to, double ? 2 : 1)
      let file = found.map(arg => arg.value.trim()).join('')
      if (!found.length) { const bare = /^\s*([^\s{}\\]+)/.exec(src.slice(end, Math.min(to, end + 200))); if (bare) { file = bare[1]; end += bare[0].length } }
      if (name === 'include') paragraphBreak()
      if (file) include(file, path)
      return found.length ? after : end
    }
    if (SECTION_LEVEL[name] !== undefined) {
      const [, afterOptional] = optionals(src, end, to)
      const open = skipSpaces(src, afterOptional, to)
      const title = group(src, open, to)
      if (!title) return end
      if (target()) {
        // \paragraph{Background} inside an abstract or a caption is a run-in title, not a section.
        const text = capture(() => scan(src, open + 1, title[1] - 1, where))
        if (target() === 'abstract') st.abstractHeads.push(text.replace(/(?<![\s.:：。—-])[\s.:：。—-]+$/u, ''))
        space()
        return title[1]
      }
      let text = ''
      flush()
      closeSegment()
      withTarget('headings', () => { text = capture(() => scan(src, open + 1, title[1] - 1, where)) })
      startHeading(SECTION_LEVEL[name], text, here, starred).command = name
      return title[1]
    }
    if (name === 'title' || name === 'icmltitle' || name === 'aistatstitle') {
      const [, afterOptional] = optionals(src, end, to)
      const at = skipSpaces(src, afterOptional, to)
      const title = group(src, at, to)
      if (!title) return end
      withTarget('title', () => { const text = capture(() => scan(src, at + 1, title[1] - 1, where)); if (!st.title || !st.title.text) st.title = { text, path: here.path, line: here.line } })
      return title[1]
    }
    if (name === 'author' || name === 'icmlauthor' || name === 'IEEEauthorblockN') {
      const [found, after] = args(src, end, to, 1)
      if (found[0] && !st.authors) st.authors = { raw: found[0].value, path: here.path, line: here.line }
      if (found[0]) for (const match of found[0].value.matchAll(/\\(?:thanks|footnote)\s*\{/g)) { const inner = indexed(src).group(found[0].start + match.index + match[0].length - 1); const note = inner && inner[1] <= found[0].end ? inner : null; if (note) noteStatement(note[0].replace(/\\[a-zA-Z]+\*?|[{}]/g, ' '), here) }
      return found.length ? after : end
    }
    if (name === 'abstract' && src[skipSpaces(src, end, to)] === '{') {
      const at = skipSpaces(src, end, to)
      const body = group(src, at, to)
      if (!body) return end
      abstractOf(() => scan(src, at + 1, body[1] - 1, where), here)
      return body[1]
    }
    if (name === 'keywords' || name === 'keyword' || name === 'IEEEkeywords') {
      const [found, after] = args(src, end, to, 1)
      if (found[0]) keywordsFrom(found[0].value, here)
      return found.length ? after : end
    }
    if (name === 'caption' || name === 'captionof' || name === 'subcaption' || name === 'subcaptionbox' || name === 'bicaption' || name === 'tbl' || name === 'figcaption') {
      let at = end
      if (name === 'captionof') { const [, after] = args(src, at, to, 1); at = after }
      const [, afterOptional] = optionals(src, at, to)
      const open = skipSpaces(src, afterOptional, to)
      const body = group(src, open, to)
      if (!body) return end
      const before = st.buckets.captions.words
      let text = ''
      withTarget('captions', () => { text = capture(() => scan(src, open + 1, body[1] - 1, where)) })
      const float = currentFloat()
      if (float && name !== 'subcaption' && name !== 'subcaptionbox' && !st.envs.some(env => env.name === 'subfigure' || env.name === 'subtable')) float.captions.push({ text, words: st.buckets.captions.words - before, path: here.path, line: here.line })
      return body[1]
    }
    if (name === 'footnote' || name === 'footnotetext' || name === 'endnote' || name === 'sidenote' || name === 'marginpar' || name === 'marginnote' || name === 'thanks') {
      const [, afterOptional] = optionals(src, end, to)
      const open = skipSpaces(src, afterOptional, to)
      const body = group(src, open, to)
      if (!body) return end
      let text = ''
      const outer = st.paraStart
      withTarget(name === 'thanks' ? 'discard' : 'footnotes', () => { text = capture(() => scan(src, open + 1, body[1] - 1, where)) })
      st.paraStart = outer
      noteStatement(text, here)
      return body[1]
    }
    if (CITE.test(name)) {
      let at = end
      for (let k = 0; k < 2; k += 1) { const found = bracket(src, skipSpaces(src, at, to), to); if (found) at = found[1]; else break }
      const keys = group(src, skipSpaces(src, at, to), to)
      if (!keys) return end
      const list = keys[0].split(',').map(key => key.trim()).filter(Boolean)
      if (name === 'nocite') { for (const key of list) { if (key === '*') st.nociteAll = true; else st.nocite.add(key) } } else {
        st.citeCommands += 1
        for (const key of list) { if (!st.cites.has(key)) st.cites.set(key, { path: here.path, line: here.line }) }
      }
      space()
      return keys[1]
    }
    if (REFS.has(name) || name === 'hyperref') {
      if (name === 'hyperref') {
        const label = bracket(src, skipSpaces(src, end, to), to)
        if (!label) return end
        st.refs.push({ key: label[0].trim(), path: here.path, line: here.line })
        return label[1]
      }
      const [found, after] = args(src, end, to, /range/.test(name) ? 2 : 1)
      for (const arg of found) for (const key of arg.value.split(',')) if (key.trim()) st.refs.push({ key: key.trim(), path: here.path, line: here.line })
      space()
      return found.length ? after : end
    }
    if (name === 'label') {
      const [found, after] = args(src, end, to, 1)
      if (found[0]) defineLabel(found[0].value.trim(), here)
      return found.length ? after : end
    }
    if (name === 'includegraphics' || name === 'includesvg' || name === 'epsfig' || name === 'psfig' || name === 'epsfbox') {
      const [options, afterOptional] = optionals(src, end, to)
      const file = group(src, skipSpaces(src, afterOptional, to), to)
      if (!file) return end
      const float = currentFloat()
      const graphic = { file: file[0].trim(), options: options ?? '', path: here.path, line: here.line, float: float ? st.floats.indexOf(float) : null, wide: Boolean(float?.wide), container: st.widths[st.widths.length - 1] ?? null, svg: name === 'includesvg' }
      st.graphics.push(graphic)
      if (float) float.graphics.push(st.graphics.length - 1)
      return file[1]
    }
    if (name === 'graphicspath') {
      const [found, after] = args(src, end, to, 1)
      if (found[0]) for (const match of found[0].value.matchAll(/\{([^{}]*)\}/g)) st.graphicsPath.push(match[1].trim())
      return found.length ? after : end
    }
    if (name === 'bibliography' || name === 'addbibresource' || name === 'printbibliography' || name === 'bibliographyS') {
      let after = end
      if (name !== 'printbibliography') {
        const [found, next] = args(src, end, to, 1)
        if (found[0]) for (const file of found[0].value.split(',')) if (file.trim()) st.bibFiles.push(file.trim())
        if (found.length) after = next
      } else [, after] = optionals(src, end, to)
      if (name !== 'addbibresource') endOfBody(here)
      return after
    }
    if (name === 'appendix' || name === 'appendices' || name === 'backmatter') { if (name !== 'backmatter') beginAppendix(); return end }
    if (name === 'bibitem') {
      const [found, after] = args(src, end, to, 1)
      if (found[0]) st.bibItems.push(found[0].value.trim())
      return found.length ? after : end
    }
    if (MARKER_COMMANDS.has(name)) {
      const [, afterOptional] = optionals(src, end, to)
      const note = /lipsum|blind|kant/.test(name) ? null : group(src, skipSpaces(src, afterOptional, to), to)
      st.markers.push({ kind: /lipsum|blind|kant/i.test(name) ? 'filler' : 'todo', text: `\\${name}${note ? `{${note[0].replace(/\s+/g, ' ').slice(0, 60)}}` : ''}`, path: here.path, line: here.line })
      return note ? note[1] : afterOptional
    }
    if (/^(re|provide)?newcommand$|^DeclareRobustCommand$|^(re)?newenvironment$|^def$|^gdef$|^edef$|^let$|^newcolumntype$|^NewDocumentCommand$|^RenewDocumentCommand$/.test(name)) return definition(src, end, to, name)
    if (name === 'verb' || name === 'lstinline' || name === 'mintinline') {
      let at = end
      if (name === 'mintinline') { const [, after] = args(src, at, to, 1); at = after }
      ;[, at] = optionals(src, at, to)
      const open = src[at]
      if (open === '{') { const body = group(src, at, to); emit(' x '); return body ? body[1] : at + 1 }
      const close = open ? indexed(src).next(open, at + 1) : -1
      emit(' x ')
      return close < 0 || close >= to ? at + 1 : close + 1
    }
    if (name === 'ensuremath') { const [found, after] = args(src, end, to, 1); if (found.length) { st.inlineMath += 1; mathText(found[0].value) } return found.length ? after : end }
    if (name === 'texorpdfstring') {
      const [found, after] = args(src, end, to, 2)
      if (found[0]) scan(src, found[0].start, found[0].end, where)
      return found.length ? after : end
    }
    if (STATEMENT_NAMES[name] && !macros[name]) {
      // MDPI's \funding{…}, revtex's \acknowledgments, Springer's \bmhead{Acknowledgements} (as a lead, below).
      markStatement(STATEMENT_NAMES[name], here, name)
      return end
    }
    if (LETTERS[name] !== undefined) { emit(LETTERS[name]); return src[end] === ' ' ? end + 1 : end }
    if (SPACE_COMMANDS.has(name)) {
      if (name === 'par') paragraphBreak()
      else { space(); if (name === 'item' || name === 'noindent') { flush(); st.paraStart = true } }
      if (name === 'item') { const label = bracket(src, skipSpaces(src, end, to), to); if (label) { scan(src, skipSpaces(src, end, to) + 1, label[1] - 1, where); space(); return label[1] } }
      return end
    }
    if (SKIP_ARGS[name] !== undefined && !macros[name]) {
      const [, after] = args(src, end, to, SKIP_ARGS[name])
      const [, done] = SKIP_ARGS[name] === 0 ? optionals(src, after, to) : [null, after]
      if (ONE_WORD.has(name)) emit(' x ')
      else if (!['textcolor', 'colorbox', 'fcolorbox', 'href', 'raisebox', 'parbox', 'resizebox', 'scalebox', 'rotatebox', 'multicolumn', 'multirow', 'foreignlanguage', 'hyperlink', 'hypertarget'].includes(name)) space()
      return done
    }
    if (ONE_WORD.has(name)) { emit(' x '); return end }
    const macro = macros[name]
    if (macro && !macro.math && st.depth < 6) {
      const [found, after] = macro.args ? args(src, end, to, macro.args) : [[], end]
      const expansion = blankComments(macro.body.replace(/#(\d)/g, (whole, index) => found[Number(index) - 1]?.value ?? ''))
      st.depth += 1
      try { scan(expansion, 0, expansion.length, () => here) } finally { st.depth -= 1 }
      return macro.args ? after : (src[end] === '{' && src[end + 1] === '}' ? end + 2 : end)
    }
    if (LEAD_COMMANDS.has(name) && target() === 'abstract') {
      // Structured abstracts: "\\textbf{Background:} …".
      const open = skipSpaces(src, end, to)
      const body = group(src, open, to)
      if (body) {
        const title = capture(() => scan(src, open + 1, body[1] - 1, where)).replace(/(?<![\s.:：。—-])[\s.:：。—-]+$/u, '')
        if (title && title.length <= 60) st.abstractHeads.push(title)
        return body[1]
      }
    }
    if (LEAD_COMMANDS.has(name) && st.paraStart && !target()) {
      // A bold lead-in at the start of a paragraph is a title too: "\\textbf{Data availability.} The data …".
      const open = skipSpaces(src, end, to)
      const body = group(src, open, to)
      if (body) {
        flush()
        const before = { ...st.buckets.discard }
        let title = ''
        // Read on its own: whether its words are text is decided by what the title is.
        const outer = st.captures
        st.captures = []
        try { withTarget('discard', () => { title = capture(() => scan(src, open + 1, body[1] - 1, where)) }) } finally { st.captures = outer }
        const shown = title
        const counted = { latin: st.buckets.discard.latin - before.latin, cjk: st.buckets.discard.cjk - before.cjk, punct: st.buckets.discard.punct - before.punct, words: st.buckets.discard.words - before.words }
        st.buckets.discard = before
        title = title.replace(/(?<![\s.:：。—-])[\s.:：。—-]+$/u, '')
        st.paraStart = false
        if (ABSTRACT_TITLE.test(title)) {
          // "\\textbf{摘要}" opens the abstract of a paper that has no abstract environment.
          newSegment({ level: 5, title, path: here.path, line: here.line, statements: [], lead: true, appendix: false }, 'abstract')
          st.paraStart = true
          return body[1]
        }
        const kinds = title.length <= 80 ? statementsIn(title) : []
        if (title && title.length <= 80) st.leads.push({ title, path: here.path, line: here.line })
        if (kinds.length && st.segment.kind !== 'statements') {
          // The paragraph it opens is that statement, not main text.
          for (const kind of kinds) st.statements.push({ kind, path: here.path, line: here.line, title })
          st.paraKind = 'statements'
        } else if (kinds.length) for (const kind of kinds) st.statements.push({ kind, path: here.path, line: here.line, title })
        else if (KEYWORD_LEAD.test(title)) {
          const stop = src.slice(body[1], to).search(PARAGRAPH_END)
          const end = stop < 0 ? to : body[1] + stop
          keywordsFrom(src.slice(body[1], end), here)
          return end
        }
        if (st.paraKind === 'statements' && st.segment.kind !== 'statements') { st.paraCounts ??= zero(); add(st.paraCounts, counted) } else add(st.segment.counts, counted)
        for (const buffer of st.captures) buffer.text += ` ${shown} `
        return body[1]
      }
    }
    // Any other command: its name prints nothing, its [options] are skipped, its {arguments} are read as text.
    const option = src[end] === '[' ? bracket(src, end, to) : null
    return option ? option[1] : end
  }

  function definition(src, i, to, name) {
    let at = skipSpaces(src, i, to)
    if (name === 'let') { for (let k = 0; k < 2; k += 1) { at = skipSpaces(src, at, to); if (src[at] === '=') at += 1; const m = /^\\[a-zA-Z@]+|^\\./.exec(src.slice(at, at + 60)); if (m) at += m[0].length } return at }
    const first = group(src, at, to)
    if (first) at = first[1]
    else { const m = /^\\[a-zA-Z@]+/.exec(src.slice(at, at + 80)); if (m) at += m[0].length }
    if (/def$/.test(name)) { const open = indexed(src).next('{', at); if (open < 0 || open >= to) return at; const body = group(src, open, to); return body ? body[1] : open + 1 }
    const count = /environment$|DocumentCommand$/.test(name) ? 2 : 1
    for (let k = 0; k < count; k += 1) {
      ;[, at] = optionals(src, at, to)
      const body = group(src, skipSpaces(src, at, to), to)
      if (!body) break
      at = body[1]
    }
    return at
  }

  function include(file, from) {
    const found = resolveInput(file, from)
    if (!found || st.files.filter(path => path === found).length > 3 || st.files.length > 400) return
    st.files.push(found)
    const src = sourceOf(found)
    const begin = src.indexOf('\\begin{document}')
    const end = src.indexOf('\\end{document}')
    scan(src, begin >= 0 ? begin + 16 : 0, begin >= 0 && end >= 0 ? end : src.length, offset => ({ path: found, line: lineOf(found, offset) }))
  }

  function abstractOf(run, where) {
    flush()
    st.targets.push('abstract')
    const buffer = { text: '' }
    st.captures.push(buffer)
    try { run() } finally { flush(); st.targets.pop(); st.captures.splice(st.captures.indexOf(buffer), 1) }
    const text = buffer.text.replace(/\s+/g, ' ').trim()
    if (!st.abstract) st.abstract = { text, path: where.path, line: where.line }
    else st.abstract.text += ` ${text}`
    st.paraStart = true
  }
  function beginAppendix() { flush(); st.region = 'appendix'; st.statementLevel = null; newSegment(null, 'appendix') }
  function endOfBody(where) {
    if (!st.bibliography) st.bibliography = { path: where.path, line: where.line }
    beginAppendix()
  }

  function beginEnv(src, name, i, to, where, here) {
    const end = `\\end{${name}}`
    const closing = () => { const at = src.indexOf(end, i); return at < 0 || at > to ? to : at }
    if (name === 'document') return i
    if (DISPLAY_MATH.test(name) || name === 'math') {
      const close = closing()
      if (name === 'math') st.inlineMath += 1
      else { st.equations += 1; mathLabels(src.slice(i, close), where, i) }
      mathText(src.slice(i, close))
      return Math.min(to, close + end.length)
    }
    if (OPAQUE.has(name)) { flush(); space(); return Math.min(to, closing() + end.length) }
    if (name === 'thebibliography') {
      const close = closing()
      for (const match of src.slice(i, close).matchAll(/\\bibitem\s*(?:\[[^\]]*\]\s*)?\{([^}]+)\}/g)) st.bibItems.push(match[1].trim())
      endOfBody(here)
      return Math.min(to, close + end.length)
    }
    const [optional, afterOptional] = optionals(src, i, to)
    const [found, after] = ENV_ARGS[name] ? args(src, afterOptional, to, ENV_ARGS[name]) : [[], afterOptional]
    const entry = { name }
    st.envs.push(entry)
    if (name === 'abstract') {
      flush()
      entry.abstract = { buffer: { text: '' }, where: here }
      st.targets.push('abstract')
      st.captures.push(entry.abstract.buffer)
    } else if (FLOATS[name]) {
      flush()
      const float = { type: FLOATS[name], env: name, wide: name.endsWith('*') || /^sideways/.test(name), path: here.path, line: here.line, labels: [], captions: [], graphics: [], placement: optional }
      st.floats.push(float)
      st.floatStack.push(float)
      st.targets.push('discard')
      entry.float = true
    } else if (TABULAR.has(name)) {
      flush()
      if (/^(longtable|xltabular|longtblr|supertabular)/.test(name) && !st.floatStack.length) st.longtables += 1
      st.targets.push(name === 'array' ? 'discard' : 'tables')
      entry.target = true
    } else if (name === 'appendix' || name === 'appendices') beginAppendix()
    else if (KEYWORD_ENVS.has(name)) {
      const close = closing()
      keywordsFrom(src.slice(after, close), here)
      st.envs.pop()
      return Math.min(to, close + end.length)
    } else if (STATEMENT_NAMES[name]) { markStatement(STATEMENT_NAMES[name], here, name); entry.statement = true } else paragraphBreak()
    if ((name === 'subfigure' || name === 'subtable' || name === 'minipage') && found[found.length - 1]) { st.widths.push(found[found.length - 1].value.trim()); entry.width = true }
    return found.length ? after : afterOptional
  }
  function endEnv(name, i) {
    const at = st.envs.map(env => env.name).lastIndexOf(name)
    if (at < 0) return i
    for (const entry of st.envs.splice(at).reverse()) {
      flush()
      if (entry.abstract) {
        st.targets.pop()
        st.captures.splice(st.captures.indexOf(entry.abstract.buffer), 1)
        const text = entry.abstract.buffer.text.replace(/\s+/g, ' ').trim()
        if (!st.abstract) st.abstract = { text, math: entry.abstract.buffer.math ?? 0, ...entry.abstract.where }
        else st.abstract.text += ` ${text}`
      }
      if (entry.float) { st.targets.pop(); st.floatStack.pop() }
      if (entry.target) st.targets.pop()
      if (entry.width) st.widths.pop()
      if (entry.statement) { st.statementLevel = null; newSegment(null, st.region) }
    }
    st.paraStart = true
    st.paraKind = null
    return i
  }

  // The preamble: title, authors, keywords, where graphics and references live.
  const begin = mainSource.indexOf('\\begin{document}')
  const mainBlank = sourceOf(main)
  const whereMain = offset => ({ path: main, line: lineOf(main, offset) })
  if (begin >= 0) {
    const pre = mainBlank.slice(0, begin)
    for (const match of pre.matchAll(/\\(title|author|keywords|graphicspath|addbibresource|icmltitle)\b/g)) {
      st.targets.push('discard')
      try { command(mainBlank, match.index, begin, whereMain, main) } finally { flush(); st.targets.pop() }
    }
    st.buckets.discard = zero()
  }
  const finish = mainBlank.indexOf('\\end{document}', Math.max(0, begin))
  st.paraStart = true
  scan(mainBlank, begin >= 0 ? begin + 16 : 0, finish >= 0 ? finish : mainBlank.length, whereMain)
  flush()
  closeSegment()
  if (!st.abstract) {
    const first = st.segments.find(segment => segment.kind === 'abstract')
    if (first) st.abstract = { text: first.text ?? '', path: first.heading.path, line: first.heading.line, heading: true }
  }
  if (st.paraCounts) st.statementExtra = st.paraCounts

  // Markers left in the text itself (comments are gone already).
  for (const path of new Set(st.files)) {
    const src = sourceOf(path)
    const from = path === main && begin >= 0 ? begin : 0
    for (const match of src.slice(from).matchAll(/(?<![\\\p{L}])(TODO|FIXME|XXX|TBD)(?!\p{L})|[Ll]orem ipsum/gu)) {
      const line = lineOf(path, from + match.index)
      if (!st.markers.some(marker => marker.path === path && marker.line === line)) st.markers.push({ kind: /orem/.test(match[0]) ? 'filler' : 'todo', text: match[0], path, line })
    }
  }

  // Keywords written as plain text: "Keywords: a, b, c".
  if (!st.keywords) {
    for (const path of new Set(st.files)) {
      const match = /(?:^|\n)[ \t]*(?:\\noindent\s*)?(?:Key\s?words|Index Terms|关键词|关键字)\s*[:：]\s*([^\n]+(?:\n(?![ \t]*\n)[^\n\\]+)*)/i.exec(sourceOf(path))
      if (match) { keywordsFrom(match[1], { path, line: lineOf(path, match.index + 1) }); break }
    }
  }
  return { main, preamble, macros, ...st, cites: [...st.cites.entries()].map(([key, at]) => ({ key, ...at })), nocite: [...st.nocite] }
}

/* ------------------------------- summary ------------------------------- */

const plainTitle = text => String(text ?? '').replace(/\s+/g, ' ').trim()

/** The counts a person reads, from an analysis. Everything is JSON. */
export function summarize(analysis) {
  const counts = bucket => ({ ...bucket })
  const kinds = { body: zero(), appendix: zero(), statements: zero(), abstract: zero() }
  for (const segment of analysis.segments) add(kinds[segment.kind] ?? kinds.body, segment.counts)
  if (analysis.statementExtra) add(kinds.statements, analysis.statementExtra)
  // Per top-level section: the shallowest heading level the body uses.
  const numbered = analysis.segments.filter(segment => segment.heading && !segment.heading.lead && segment.heading.level <= 4)
  const top = numbered.length ? Math.min(...numbered.map(segment => segment.heading.level)) : null
  const sections = []
  const lead = zero()
  let current = null
  for (const segment of analysis.segments) {
    const heading = segment.heading
    if (heading && !heading.lead && heading.level === top) {
      current = { title: heading.title, path: heading.path, line: heading.line, kind: segment.kind, ...zero() }
      sections.push(current)
    } else if (!heading && segment.kind === 'appendix' && current && current.kind !== 'appendix') current = null
    if (segment.kind === 'abstract' && heading?.lead) continue
    if (current) add(current, segment.counts)
    else if (segment.kind === 'abstract') continue
    else if (segment.kind !== 'appendix') add(lead, segment.counts)
    else if (segment.counts.words) {
      current = { title: '', path: null, line: null, kind: 'appendix', ...zero() }
      sections.push(current)
      add(current, segment.counts)
    }
  }
  const { buckets } = analysis
  const title = analysis.title?.text ? plainTitle(analysis.title.text) : (analysis.preamble.title ? plainTitle(analysis.preamble.title.replace(/\\\\/g, ' ').replace(/\\[a-zA-Z]+\*?|[{}]/g, '')) : '')
  const abstractText = analysis.abstract?.text ?? ''
  const figures = analysis.floats.filter(float => float.type === 'figure').length
  const tables = analysis.floats.filter(float => float.type === 'table').length + analysis.longtables
  // The abstract: the abstract environment, or the sections that are one (a thesis may have two, the first is "the" abstract).
  const abstracts = [
    ...(analysis.abstract && !analysis.abstract.heading ? [{ title: '', ...buckets.abstract, chars: [...abstractText].length, path: analysis.abstract.path, line: analysis.abstract.line }] : []),
    ...analysis.segments.filter(segment => segment.kind === 'abstract').map(segment => ({ title: segment.heading.title, ...segment.counts, chars: [...(segment.text ?? '')].length, path: segment.heading.path, line: segment.heading.line })),
  ]
  const total = add(add(add(add(zero(), buckets.abstract), kinds.abstract), kinds.body), buckets.footnotes)
  return {
    main: analysis.main, files: [...new Set(analysis.files)],
    title: title ? { text: title, chars: [...title].length, words: countText(title).words, path: analysis.title?.path ?? analysis.main, line: analysis.title?.line ?? null } : null,
    keywords: analysis.keywords ? { items: analysis.keywords.items, count: analysis.keywords.items.length, path: analysis.keywords.path, line: analysis.keywords.line } : null,
    abstract: abstracts.length ? (({ title: ignored, ...first }) => first)(abstracts[0]) : null, ...(abstracts.length > 1 ? { abstracts } : {}),
    body: counts(kinds.body), headings: counts(buckets.headings), captions: counts(buckets.captions), footnotes: counts(buckets.footnotes), tableCells: counts(buckets.tables),
    statements: counts(kinds.statements), appendix: counts(kinds.appendix), total: counts(total),
    lead: lead.words ? counts(lead) : null, sections,
    abstractHeads: analysis.abstractHeads,
    figures, tables, equations: analysis.equations, inlineMath: analysis.inlineMath,
    citations: analysis.cites.length, citeCommands: analysis.citeCommands, bibItems: analysis.bibItems.length,
    cjk: total.cjk > total.latin,
  }
}

/** Counts of a project in one call. */
export const countProject = (texts, main) => summarize(analyzeProject(texts, main))
