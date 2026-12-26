/**
 * LaTeX document model for the Visual view: preamble and template analysis
 * (page geometry, columns, fonts, heading styles — read from the document
 * class, known conference styles, the project's own .sty/.cls files and
 * geometry options), a block parser that follows \input across files and
 * keeps source ranges, a lossless inline parser, tabular and BibTeX parsing.
 * Pure functions: shared by the browser and the tests.
 */
import { applyBaseProfile, applyExactProfile, baseProfile } from './layout-profile.js'
import { commandReader, commandsIn, firstFrom, placesOf } from './texscan.js'

/* ------------------------------ utilities ------------------------------ */

/** Read a balanced {group} starting at s[i] === '{'. Returns [content, indexAfter] or null. */
export function readGroup(s, i) {
  if (s[i] !== '{') return null
  let depth = 0
  for (let j = i; j < s.length; j += 1) {
    const c = s[j]
    if (c === '\\') { j += 1; continue }
    if (c === '{') depth += 1
    else if (c === '}') { depth -= 1; if (depth === 0) return [s.slice(i + 1, j), j + 1] }
  }
  return null
}

/**
 * The braces of a text read once, for a text asked about again and again: `group(i)` answers as readGroup(s, i)
 * does, by looking the closing brace up (readGroup reads on from i, to the end of the text when the group never
 * closes: a megabyte of `\\label{` cost the square of its length). `depth[i]`: braces opened less braces closed
 * before character i; `close[i]`: where the { at i closes, or -1.
 */
export function braceIndex(s) {
  const close = new Int32Array(s.length).fill(-1)
  const depth = new Int32Array(s.length + 1)
  // } that close nothing, in order; and each { that stands after a backslash, with the { it stands in (or -1).
  const loose = []
  const escaped = new Map()
  const open = []
  let level = 0
  for (let i = 0; i < s.length; i += 1) {
    depth[i] = level
    const c = s[i]
    if (c === '\\') {
      if (i + 1 < s.length) { depth[i + 1] = level; if (s[i + 1] === '{') escaped.set(i + 1, open.length ? open[open.length - 1] : -1) }
      i += 1
    } else if (c === '{') { open.push(i); level += 1 } else if (c === '}') {
      level -= 1
      if (open.length) close[open.pop()] = i
      else loose.push(i)
    }
  }
  depth[s.length] = level
  const group = i => {
    if (s[i] !== '{') return null
    // Asked at a { that follows a backslash, readGroup takes it for an opening all the same: it closes where what it stands in does.
    const outer = escaped.get(i)
    const j = outer === undefined ? close[i] : outer >= 0 ? close[outer] : firstFrom(loose, i)
    return j < 0 ? null : [s.slice(i + 1, j), j + 1]
  }
  return { group, close, depth }
}

function readBracket(s, i) {
  if (s[i] !== '[') return null
  let depth = 0
  for (let j = i; j < s.length; j += 1) {
    const c = s[j]
    if (c === '\\') { j += 1; continue }
    if (c === '{') depth += 1
    else if (c === '}') depth -= 1
    else if (c === ']' && depth === 0) return [s.slice(i + 1, j), j + 1]
  }
  return null
}

/** Remove a TeX comment from one line (an unescaped % to the end). */
export function stripComment(line) {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\') { i += 1; continue }
    if (line[i] === '%') return line.slice(0, i)
  }
  return line
}

const stripComments = text => text.split('\n').map(stripComment).join('\n')

// The parts of a text between its commas, less the white space about each comma: what splitting at white space,
// a comma and white space gives (the expression for that read a run of spaces that no comma follows from each of
// its characters).
const commaParts = text => text.split(',').map((part, index, all) => { const kept = index < all.length - 1 ? part.trimEnd() : part; return index ? kept.trimStart() : kept })

/** The \label{key} commands of a stretch of source, each as { 1: key } (what the expression \\label\{([^}]+)\} finds, read in one pass). */
function* labelsIn(source) {
  for (const command of commandsIn(source, /\\label(?=\{)/g, { optional: 0, filled: true })) yield { 1: command.argument, index: command.index }
}

/** First argument of \command{...} in text (balanced), with its absolute range. */
export function commandArg(text, command, from = 0) {
  // \command*[…]{ — read by shared/texscan.js (the expression \\command\*?\s*(?:\[[^\]]*\])?\s*\{ reads on to the end of the text from every [ that never closes).
  const match = commandReader(text, new RegExp(`\\\\${command}\\*?\\s*(?=[[{])`), { optional: 1, spaced: true })(from)
  if (!match) return null
  const open = match.open
  const group = readGroup(text, open)
  return group ? { value: group[0], start: open + 1, end: group[1] - 1, commandStart: match.index, after: group[1] } : null
}

/**
 * The caption of a float itself: `\caption` inside a sub-figure, sub-table or
 * minipage belongs to that panel. Same result shape as commandArg.
 */
export function floatCaption(body) {
  // Each panel, from its \\begin to the first \\end of its kind after it, is blanked; the stretches are found first and
  // the text made once (it was made anew for every panel, and read to its end for every panel that never closes: a
  // figure of thousands of them cost the square of its length).
  const spans = []
  const ends = {}
  for (const match of body.matchAll(/\\begin\{(subfigure|subtable|minipage)\}/g)) {
    const end = firstFrom(ends[match[1]] ??= placesOf(body, `\\end{${match[1]}}`), match.index)
    if (end > 0) spans.push([match.index, end])
  }
  let masked = body
  if (spans.length) {
    masked = ''
    let at = 0
    for (const [start, end] of spans) {
      if (end <= at) continue
      const from = Math.max(start, at)
      masked += body.slice(at, from) + ' '.repeat(end - from)
      at = end
    }
    masked += body.slice(at)
  }
  const found = commandArg(masked, 'caption')
  return found && { ...found, value: body.slice(found.start, found.end) }
}

const UNIT = { pt: 1, bp: 1.00375, in: 72.27, cm: 28.4528, mm: 2.84528, pc: 12, em: 10, ex: 4.3, sp: 1 / 65536 }
/** "7.0in" → TeX points. Font-relative units use `em` (the body size). */
export function dimension(value, em = 10) {
  const match = String(value ?? '').trim().match(/^(-?\d*\.?\d+)\s*(pt|bp|in|cm|mm|pc|em|ex|sp)\b/)
  if (!match) return null
  const unit = match[2] === 'em' ? em : match[2] === 'ex' ? em * 0.43 : UNIT[match[2]]
  return Number(match[1]) * unit
}

/* ------------------------------- layout -------------------------------- */

const SIZES = base => {
  const table = {
    10: { tiny: 5, scriptsize: 7, footnotesize: 8, small: 9, normalsize: 10, large: 12, Large: 14.4, LARGE: 17.28, huge: 20.74, Huge: 24.88 },
    11: { tiny: 6, scriptsize: 8, footnotesize: 9, small: 10, normalsize: 10.95, large: 12, Large: 14.4, LARGE: 17.28, huge: 20.74, Huge: 24.88 },
    12: { tiny: 6, scriptsize: 8, footnotesize: 10, small: 10.95, normalsize: 12, large: 14.4, Large: 17.28, LARGE: 20.74, huge: 24.88, Huge: 24.88 },
  }
  return table[base] ?? table[10]
}

const PAPER = { letterpaper: [614.295, 794.97], a4paper: [597.5, 845.05] }

/**
 * Known styles. Dimensions in TeX points. `heading` entries are
 * [size command, alignment, extra]; `secnum` is the default secnumdepth.
 */
const TEMPLATES = [
  { test: /^aaai/i, name: 'AAAI', paper: 'letterpaper', text: [505.89, 650.43], columns: 2, sep: 27.1, font: 'times', size: 10, leading: 12, parindent: 10, secnum: 0,
    title: ['LARGE', 'center', 'bold'], section: ['Large', 'center'], subsection: ['large', 'left'], abstract: 'column', cite: 'authoryear', caption: 'normalsize' },
  { test: /^(neurips|nips)/i, name: 'NeurIPS', paper: 'letterpaper', text: [397.48, 650.43], columns: 1, font: 'times', size: 10, leading: 11, parindent: 0, parskip: 5.5, secnum: 3,
    title: ['LARGE', 'center', 'bold', 'rules'], section: ['large', 'left'], subsection: ['normalsize', 'left'], abstract: 'centered', cite: 'numeric' },
  { test: /^iclr/i, name: 'ICLR', paper: 'letterpaper', text: [397.48, 650.43], columns: 1, font: 'times', size: 10, leading: 11, parindent: 0, parskip: 5.5, secnum: 3,
    title: ['LARGE', 'left', 'smallcaps'], section: ['large', 'left', 'smallcaps'], subsection: ['normalsize', 'left', 'smallcaps'], abstract: 'centered', cite: 'authoryear' },
  { test: /^icml/i, name: 'ICML', paper: 'letterpaper', text: [487.8, 650.43], columns: 2, sep: 18.07, font: 'times', size: 10, leading: 11, parindent: 0, parskip: 5, secnum: 3,
    title: ['Large', 'center', 'bold', 'rules'], section: ['large', 'left'], subsection: ['normalsize', 'left'], abstract: 'column', cite: 'authoryear' },
  { test: /^(acl|emnlp|naacl|eacl|coling|aclhub)/i, name: 'ACL', paper: 'a4paper', text: [455.24, 702.78], columns: 2, sep: 17.07, font: 'times', size: 11, leading: 13.6, parindent: 11, secnum: 3,
    title: ['Large', 'center', 'bold'], section: ['large', 'left'], subsection: ['normalsize', 'left'], abstract: 'column', cite: 'authoryear' },
  { test: /^(cvpr|iccv|eccv|wacv)/i, name: 'CVPR', paper: 'letterpaper', text: [496.85, 641.4], columns: 2, sep: 22.58, font: 'times', size: 10, leading: 12, parindent: 10, secnum: 3,
    title: ['Large', 'center', 'bold'], section: ['large', 'left'], subsection: ['normalsize', 'left'], abstract: 'column', cite: 'numeric' },
  { test: /^IEEEtran/i, cls: true, name: 'IEEE', paper: 'letterpaper', text: [516, 696], columns: 2, sep: 12, font: 'times', size: 10, leading: 12, parindent: 10, secnum: 3,
    title: ['huge', 'center'], section: ['normalsize', 'center', 'smallcaps'], subsection: ['normalsize', 'left', 'italic'], abstract: 'column', cite: 'numeric' },
  { test: /^acmart/i, cls: true, name: 'ACM', paper: 'letterpaper', text: [506, 646], columns: 2, sep: 24, font: 'libertine', size: 9, leading: 10.5, parindent: 10, secnum: 3,
    title: ['LARGE', 'left', 'bold'], section: ['large', 'left'], subsection: ['normalsize', 'left'], abstract: 'full', cite: 'numeric' },
  { test: /^llncs/i, cls: true, name: 'LNCS', paper: 'letterpaper', text: [347.12, 549.14], columns: 1, font: 'cm', size: 10, leading: 12, parindent: 15, secnum: 2,
    title: ['Large', 'center', 'bold'], section: ['large', 'left'], subsection: ['normalsize', 'left'], abstract: 'centered', cite: 'numeric' },
]

/** Preamble facts: class, options, packages, title, authors, macros, counters. */
export function parsePreamble(source) {
  const end = source.indexOf('\\begin{document}')
  const raw = end >= 0 ? source.slice(0, end) : source
  const pre = stripComments(raw)
  // \documentclass[options]{class}, \usepackage[options]{names}: read by shared/texscan.js, as [, the [ … ] if there is one, and the { … }
  // (an expression for the whole command reads on to the end of the preamble from every one whose bracket or brace never closes).
  const withOptions = command => ({ 1: pre[command.match.index + command.match[0].length] === '[' ? pre.slice(command.match.index + command.match[0].length + 1, pre.lastIndexOf(']', command.open)) : undefined, 2: command.argument })
  const declared = { optional: 1, spaced: true, filled: true }
  const first = commandsIn(pre, /\\documentclass\s*(?=[[{])/g, declared).next().value
  const cls = first ? withOptions(first) : null
  const options = (cls?.[1] ?? '').split(',').map(option => option.trim()).filter(Boolean)
  const packages = []
  for (const command of commandsIn(pre, /\\usepackage\s*(?=[[{])/g, declared)) {
    const match = withOptions(command)
    for (const name of match[2].split(',')) packages.push({ name: name.trim(), options: (match[1] ?? '').split(',').map(option => option.trim()).filter(Boolean) })
  }
  // Where each { of the preamble closes, found once: a definition's body is looked up (readGroup reads on to the end from every body that never closes).
  let closes = null
  const bodyAt = open => {
    if (!closes) {
      closes = new Int32Array(pre.length).fill(-1)
      const stack = []
      for (let at = 0; at < pre.length; at += 1) {
        const char = pre[at]
        if (char === '\\') at += 1
        else if (char === '{') stack.push(at)
        else if (char === '}' && stack.length) closes[stack.pop()] = at
      }
    }
    return closes[open] < 0 ? null : [pre.slice(open + 1, closes[open]), closes[open] + 1]
  }
  const macros = {}
  // \newcommand{\x}[2][default]{body}: the name by the expression, then [n], [default] and the { of the body by hand — as
  //   …\s*(?:\[(\d)\])?\s*(?:\[[^\]]*\])?\s*\{   reads them, which reads on to the end of the preamble from every [ that never closes.
  const define = /\\(?:(?:re|provide)?newcommand|DeclareRobustCommand)\*?\s*(?:\{\s*)?\\([a-zA-Z@]+)\s*\}?\s*/g
  let brackets = null
  for (let match; (match = define.exec(pre));) {
    let at = match.index + match[0].length
    const space = () => { while (at < pre.length && /\s/.test(pre[at])) at += 1 }
    const args = /^\[\d\]/.test(pre.slice(at, at + 3)) ? pre[at + 1] : undefined
    if (args !== undefined) { at += 3; space() }
    if (pre[at] === '[') { const close = firstFrom(brackets ??= placesOf(pre, ']'), at + 1); if (close >= 0) { at = close + 1; space() } }
    if (pre[at] !== '{') continue
    const group = bodyAt(at)
    if (group) macros[match[1]] = { args: Number(args ?? 0), body: group[0] }
    define.lastIndex = at + 1
  }
  const def = /\\def\s*\\([a-zA-Z@]+)\s*(?:((?:#\d)+)\s*)?\{/g
  for (let match; (match = def.exec(pre));) {
    const group = bodyAt(match.index + match[0].length - 1)
    if (group) macros[match[1]] = { args: (match[2] ?? '').length / 2, body: group[0] }
  }
  for (const match of pre.matchAll(/\\DeclareMathOperator\*?\s*\{\s*\\([a-zA-Z]+)\s*\}\s*\{([^}]*)\}/g)) macros[match[1]] = { args: 0, body: `\\operatorname{${match[2]}}`, math: true }
  const secnum = pre.match(/\\setcounter\{secnumdepth\}\{(-?\d+)\}/)
  // \numberwithin{equation}{section}, \counterwithin{figure}{chapter}: where a counter starts again.
  const within = {}
  for (const match of pre.matchAll(/\\(?:numberwithin|counterwithin\*?)\s*\{(\w+)\}\s*\{(\w+)\}/g)) within[match[1]] = match[2]
  for (const match of pre.matchAll(/\\counterwithout\*?\s*\{(\w+)\}\s*\{(\w+)\}/g)) within[match[1]] = null
  // \renewcommand{\figurename}{Fig.}, \def\refname{Works cited}: names the document sets itself.
  const names = {}
  for (const match of pre.matchAll(/\\(?:renewcommand\*?|def|providecommand)\s*(?:\{\s*)?\\(figure|table|abstract|contents|listfigure|listtable|ref|bib|chapter|appendix|part|proof|index)name\s*(?:\}\s*)?\{/g)) {
    const group = bodyAt(match.index + match[0].length - 1)
    if (group) names[match[1]] = group[0].trim()
  }
  return {
    raw, cls: cls?.[2] ?? 'article', options, packages, macros, within, names,
    bibresources: [...commandsIn(pre, /\\addbibresource\s*(?=[[{])/g, declared)].map(command => command.argument.trim()),
    bibstyle: commandsIn(stripComments(source), /\\bibliographystyle\s*(?=\{)/g, { optional: 0, filled: true }).next().value?.argument.trim() ?? null,
    citestyle: commandsIn(stripComments(source), /\\citestyle\s*(?=\{)/g, { optional: 0, filled: true }).next().value?.argument.trim() ?? null,
    title: commandArg(pre, 'title')?.value ?? null,
    author: commandArg(pre, 'author')?.value ?? null,
    date: commandArg(pre, 'date')?.value ?? null,
    secnumdepth: secnum ? Number(secnum[1]) : null,
  }
}

/**
 * Which offsets of a style file or preamble are executed when it is read: outside every {group}, or in a group that
 * only postpones its content (\AtBeginDocument{…}). A setting inside the body of a definition applies where that
 * command or environment is used, not to the document.
 */
function outerScope(clean) {
  const inner = new Uint8Array(clean.length + 1)
  const stack = []
  for (let i = 0; i < clean.length; i += 1) {
    inner[i] = stack.includes(false) ? 1 : 0
    if (clean[i] === '\\') { i += 1; inner[i] = inner[i - 1]; continue }
    if (clean[i] === '{') stack.push(/\\(AtBeginDocument|AtEndOfPackage|AtEndOfClass|AtEndPreamble|AtEndDocument)\s*$/.test(clean.slice(Math.max(0, i - 24), i)))
    else if (clean[i] === '}') stack.pop()
  }
  return at => !inner[at]
}

/** Geometry-like settings found in a .sty/.cls file or the preamble. */
function styleFacts(text, em) {
  const facts = {}
  const clean = stripComments(text)
  let outer = null
  for (const name of ['textwidth', 'textheight', 'columnsep', 'parindent', 'parskip']) {
    const forms = [new RegExp(`\\\\setlength\\s*\\{?\\\\${name}\\}?\\s*\\{([^}]+)\\}`, 'g'), new RegExp(`(?:^|[^a-zA-Z\\\\])\\\\${name}\\s*=?\\s*(-?\\d*\\.?\\d+\\s*(?:pt|in|cm|mm|em|pc|bp))`, 'gm')]
    // The paragraph settings are also set locally, inside lists and environments of the style's own (AAAI's `links`): only one the file itself executes counts.
    const local = name === 'parindent' || name === 'parskip'
    if (local) outer ??= outerScope(clean)
    const match = forms.map(form => [...clean.matchAll(form)].find(found => !local || outer(found.index + found[0].indexOf('\\')))).find(Boolean)
    const value = match && dimension(match[1], em)
    if (value !== null && value !== undefined && value !== false) facts[name] = value
  }
  for (const name of ['topmargin', 'headheight', 'headsep', 'oddsidemargin']) {
    const match = clean.match(new RegExp(`\\\\setlength\\s*\\{?\\\\${name}\\}?\\s*\\{([^}]+)\\}`)) ?? clean.match(new RegExp(`\\\\${name}\\s*=?\\s*(-?\\d*\\.?\\d+\\s*(?:pt|in|cm|mm|pc|bp))`))
    const value = match && dimension(match[1], em)
    if (value !== null && value !== undefined && value !== false) facts[name] = value
  }
  // Font-size commands redefined by the style: \def\Large{\@setfontsize\Large\@xiipt{14}}
  const points = { v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 10.95, xii: 12, xiv: 14.4, xvii: 17.28, xx: 20.74, xxv: 24.88 }
  for (const match of clean.matchAll(/\\(?:def|renewcommand)\s*\{?\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\}?\s*\{\s*\\@setfontsize\s*\\[a-zA-Z]+\s*(?:\\@([a-z]+)pt|\{([\d.]+)(?:pt)?\})\s*(?:\{\s*)?([\d.]+)/g)) {
    const size = match[2] ? points[match[2]] : Number(match[3])
    if (size) (facts.sizes ??= {})[match[1]] = { size, leading: Number(match[4]) }
  }
  if (/\\twocolumn\b/.test(clean)) facts.columns = 2
  for (const level of ['section', 'subsection']) {
    const match = clean.match(new RegExp(`\\\\(?:def|renewcommand\\*?)\\s*\\{?\\\\${level}\\}?\\s*\\{\\s*\\\\@startsection\\s*\\{[^}]*\\}\\s*\\{[^}]*\\}\\s*\\{[^}]*\\}\\s*\\{[^}]*\\}\\s*\\{[^}]*\\}\\s*\\{([^}]*)\\}`))
    if (match) {
      const style = match[1]
      const size = style.match(/\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\b/)?.[1] ?? 'normalsize'
      const align = /\\centering/.test(style) ? 'center' : 'left'
      const extra = /\\(sc|scshape)\b/.test(style) ? 'smallcaps' : /\\(it|itshape)\b/.test(style) ? 'italic' : 'bold'
      facts[level] = [size, align, extra]
    }
  }
  // titlesec: \titleformat{\section}[shape]{format}{label}{sep}{before}[after] and \titlespacing*{\section}{left}{before}{after}.
  const blank = at => at + clean.slice(at).match(/^\s*/)[0].length
  for (const match of clean.matchAll(/\\titleformat\*?\s*\{\s*\\(section|subsection)\s*\}/g)) {
    let at = blank(match.index + match[0].length)
    const shape = readBracket(clean, at)
    if (shape) at = shape[1]
    const groups = []
    for (let group; groups.length < 4 && (group = readGroup(clean, blank(at)));) { groups.push(group[0]); at = group[1] }
    if (!groups.length) continue
    const style = groups[0]
    const after = groups.length === 4 ? readBracket(clean, blank(at))?.[0] ?? '' : ''
    const size = style.match(/\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\b/)?.[1] ?? 'normalsize'
    const weight = /\\(sc|scshape)\b/.test(style) ? 'smallcaps' : /\\(it|itshape)\b/.test(style) ? 'italic' : /\\(bf|bfseries)\b/.test(style) ? 'bold' : 'plain'
    // A rule under the heading and capitals are extra classes next to the weight.
    const extra = [weight, /\\titlerule\b/.test(after) ? 'rule' : '', /\\(MakeUppercase|uppercase)\b/.test(style + (groups[3] ?? '')) ? 'upper' : ''].filter(Boolean).join(' ')
    facts[match[1]] = [size, /\\(centering|filcenter)\b/.test(style) ? 'center' : 'left', extra]
  }
  for (const match of clean.matchAll(/\\titlespacing\*?\s*\{\s*\\(section|subsection)\s*\}\s*\{[^}]*\}\s*\{([^}]*)\}\s*\{([^}]*)\}/g)) {
    const before = dimension(match[2], em)
    const below = dimension(match[3], em)
    if (before !== null && below !== null) (facts.headingSpace ??= {})[match[1]] = [Math.abs(before), Math.abs(below)]
  }
  const title = clean.match(/\{\s*\\(Large|LARGE|huge|Huge|large)\s*(?:\\(bf|bfseries|sc)\s*)?\\@title/)
  if (title) facts.title = [title[1], /\\raggedright|flushleft/.test(clean.slice(Math.max(0, title.index - 300), title.index)) ? 'left' : 'center', title[2] === 'sc' ? 'smallcaps' : title[2] ? 'bold' : 'normal']
  return facts
}

/** Classes that have chapters (and a title page, and number floats within the chapter). */
const BOOK_CLASS = /^(book|report|ctexbook|ctexrep|memoir|scrbook|scrreprt|amsbook|extbook|extreport|jsbook|ltjsbook|bxjsbook|jlreq)$/
const CTEX_CLASS = /^ctex(art|rep|book)$/
const JA_CLASS = /^(jsarticle|jsbook|jsreport|ltjsarticle|ltjsbook|ltjsreport|bxjsarticle|bxjsbook|bxjsreport|jarticle|jbook|jreport|tarticle|tbook|jlreq|ujarticle|ujbook)$/

/** What a class or language calls the parts of a document (\figurename, \contentsname, …). */
const NAMES = {
  en: { figure: 'Figure', table: 'Table', abstract: 'Abstract', contents: 'Contents', listfigure: 'List of Figures', listtable: 'List of Tables', ref: 'References', bib: 'Bibliography', chapter: 'Chapter', appendix: 'Appendix', part: 'Part', proof: 'Proof', algorithm: 'Algorithm', keywords: 'Keywords', and: 'and', etal: 'et al.' },
  zh: { figure: '图', table: '表', abstract: '摘要', contents: '目录', listfigure: '插图', listtable: '表格', ref: '参考文献', bib: '参考文献', chapter: ['第', '章'], appendix: '附录', part: ['第', '部分'], proof: '证明', algorithm: '算法', keywords: '关键词', and: '和', etal: '等' },
  ja: { figure: '図', table: '表', abstract: '概要', contents: '目次', listfigure: '図目次', listtable: '表目次', ref: '参考文献', bib: '参考文献', chapter: ['第', '章'], appendix: '付録', part: ['第', '部'], proof: '証明', algorithm: 'アルゴリズム', keywords: 'キーワード', and: '・', etal: 'ほか' },
  fr: { figure: 'Figure', table: 'Table', abstract: 'Résumé', contents: 'Table des matières', listfigure: 'Table des figures', listtable: 'Liste des tableaux', ref: 'Références', bib: 'Bibliographie', chapter: 'Chapitre', appendix: 'Annexe', part: 'Partie', proof: 'Démonstration', algorithm: 'Algorithme', keywords: 'Mots-clés', and: 'et', etal: 'et al.' },
  de: { figure: 'Abbildung', table: 'Tabelle', abstract: 'Zusammenfassung', contents: 'Inhaltsverzeichnis', listfigure: 'Abbildungsverzeichnis', listtable: 'Tabellenverzeichnis', ref: 'Literatur', bib: 'Literaturverzeichnis', chapter: 'Kapitel', appendix: 'Anhang', part: 'Teil', proof: 'Beweis', algorithm: 'Algorithmus', keywords: 'Schlüsselwörter', and: 'und', etal: 'et al.' },
  es: { figure: 'Figura', table: 'Cuadro', abstract: 'Resumen', contents: 'Índice', listfigure: 'Índice de figuras', listtable: 'Índice de cuadros', ref: 'Referencias', bib: 'Bibliografía', chapter: 'Capítulo', appendix: 'Apéndice', part: 'Parte', proof: 'Demostración', algorithm: 'Algoritmo', keywords: 'Palabras clave', and: 'y', etal: 'et al.' },
  it: { figure: 'Figura', table: 'Tabella', abstract: 'Sommario', contents: 'Indice', listfigure: 'Elenco delle figure', listtable: 'Elenco delle tabelle', ref: 'Riferimenti bibliografici', bib: 'Bibliografia', chapter: 'Capitolo', appendix: 'Appendice', part: 'Parte', proof: 'Dimostrazione', algorithm: 'Algoritmo', keywords: 'Parole chiave', and: 'e', etal: 'et al.' },
  pt: { figure: 'Figura', table: 'Tabela', abstract: 'Resumo', contents: 'Conteúdo', listfigure: 'Lista de Figuras', listtable: 'Lista de Tabelas', ref: 'Referências', bib: 'Bibliografia', chapter: 'Capítulo', appendix: 'Apêndice', part: 'Parte', proof: 'Demonstração', algorithm: 'Algoritmo', keywords: 'Palavras-chave', and: 'e', etal: 'et al.' },
}
const BABEL = { french: 'fr', francais: 'fr', frenchb: 'fr', acadian: 'fr', german: 'de', ngerman: 'de', austrian: 'de', naustrian: 'de', spanish: 'es', italian: 'it', portuguese: 'pt', brazilian: 'pt', portuges: 'pt', brazil: 'pt', english: 'en', american: 'en', british: 'en', USenglish: 'en', UKenglish: 'en' }

/** ctex's 字号 in bp (big points): 五号 = 5, 小四 = -4, … */
const ZIHAO = { 0: 42, '-0': 36, 1: 26, '-1': 24, 2: 22, '-2': 18, 3: 16, '-3': 15, 4: 14, '-4': 12, 5: 10.5, '-5': 9, 6: 7.5, '-6': 6.5, 7: 5.5, 8: 5 }
const ZIHAO_SIZES = {
  5: { tiny: 7, scriptsize: '-6', footnotesize: 6, small: '-5', normalsize: 5, large: '-4', Large: '-3', LARGE: '-2', huge: 2, Huge: 1 },
  '-4': { tiny: '-6', scriptsize: 6, footnotesize: '-5', small: 5, normalsize: '-4', large: '-3', Large: '-2', LARGE: 2, huge: '-1', Huge: 1 },
}

/** Chinese numerals as ctex's \chinese writes them: 1 → 一, 12 → 十二, 20 → 二十, 101 → 一百零一. */
export function chineseNumber(n) {
  const digit = '零一二三四五六七八九'
  if (!Number.isInteger(n) || n < 0 || n > 9999) return String(n)
  if (n < 10) return digit[n]
  if (n < 20) return `十${n % 10 ? digit[n % 10] : ''}`
  let out = ''
  let zero = false
  for (const [value, unit] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']]) {
    const d = Math.floor(n / value) % 10
    if (d) { out += `${zero ? '零' : ''}${digit[d]}${unit}`; zero = false } else if (out) zero = true
  }
  return out
}

/**
 * How citations and the reference list are styled: which system (biblatex, natbib, plain BibTeX), the
 * kind of label, the format of the entries, and what \autocite does.
 */
function bibStyle(preamble) {
  const pkg = name => preamble.packages.find(item => item.name === name)
  const optionsOf = item => Object.fromEntries((item?.options ?? []).map(option => { const [key, value = 'true'] = option.split('=').map(part => part.trim()); return [key, value] }))
  const bst = (preamble.bibstyle ?? '').toLowerCase()
  const biblatex = pkg('biblatex') ?? pkg('biblatex-chicago')
  if (biblatex) {
    const options = optionsOf(biblatex)
    const chicago = biblatex.name === 'biblatex-chicago'
    const style = (options.style ?? options.citestyle ?? options.bibstyle ?? (chicago ? ('authordate' in options ? 'chicago-authordate' : 'chicago-notes') : 'numeric')).toLowerCase()
    const format = /^gb7714/.test(style) ? 'gb7714' : /^apa/.test(style) ? 'apa' : /chicago/.test(style) ? 'chicago' : /^ieee/.test(style) ? 'ieee' : /^mla/.test(style) ? 'mla' : 'biblatex'
    const kind = /gb7714.*ay|authoryear|authordate|^apa|^mla/.test(style) ? 'authoryear' : /^alphabetic/.test(style) ? 'alphabetic' : /^(verbose|chicago-notes|footnote-dw|oscola)|notes/.test(style) ? 'verbose' : /^authortitle/.test(style) ? 'authortitle' : 'numeric'
    const superscript = format === 'gb7714' && kind === 'numeric'
    return {
      system: 'biblatex', style, kind, format, superscript, brackets: kind === 'numeric' || kind === 'alphabetic' ? ['[', ']'] : ['(', ')'],
      // biblatex sorts the list by name, title, year unless told otherwise; gb7714-2015 keeps the order of citation.
      sort: options.sorting ? (options.sorting === 'none' ? 'cite' : 'name') : format === 'gb7714' && kind === 'numeric' ? 'cite' : 'name',
      compress: /-comp$|^gb7714/.test(style),
      autocite: options.autocite ?? (kind === 'verbose' || kind === 'authortitle' ? 'footnote' : superscript ? 'superscript' : kind === 'numeric' || kind === 'alphabetic' ? 'plain' : 'inline'),
    }
  }
  const natbib = pkg('natbib')
  const gbt = pkg('gbt7714')
  if (gbt || /^gbt7714/.test(bst)) {
    const options = optionsOf(gbt)
    const cite = (preamble.citestyle ?? '').toLowerCase()
    const authoryear = /author-?year/.test(bst) || 'authoryear' in options || cite === 'authoryear'
    return {
      system: 'natbib', style: bst || 'gbt7714-numerical', kind: authoryear ? 'authoryear' : 'numeric', format: 'gb7714',
      superscript: !authoryear && !('numbers' in options) && cite !== 'numbers', brackets: authoryear ? ['(', ')'] : ['[', ']'],
      sort: authoryear ? 'name' : 'cite', compress: true, autocite: 'inline',
    }
  }
  const SORTED = /^(plain|abbrv|alpha|acm|siam|apalike|plainnat|abbrvnat|splncs\d*|acm-reference-format|amsplain|amsalpha|chicago|apa|agsm|dcu|kluwer|named|newapa|humannat)$/
  const AUTHOR_YEAR = /^(apalike|plainnat|abbrvnat|unsrtnat|chicago|apa|agsm|dcu|kluwer|named|newapa|humannat|aaai\d*|icml\d*|iclr\d*|acl_natbib|acl|ecta|aer|jf)$/
  if (natbib) {
    const options = optionsOf(natbib)
    const numeric = 'numbers' in options || 'super' in options || (bst && !AUTHOR_YEAR.test(bst) && /^(plain|abbrv|unsrt|alpha|ieeetr|acm|siam|ieeetran)$/.test(bst))
    return {
      system: 'natbib', style: bst, kind: numeric ? 'numeric' : 'authoryear', format: 'plain', superscript: 'super' in options,
      brackets: 'square' in options || (numeric && !('round' in options)) ? ['[', ']'] : ['(', ')'], separator: 'comma' in options ? ',' : numeric ? ',' : ';',
      sort: numeric && !SORTED.test(bst) ? 'cite' : 'name', compress: 'sort&compress' in options || 'compress' in options, autocite: 'inline',
    }
  }
  const kind = bst === 'alpha' || bst === 'amsalpha' ? 'alphabetic' : AUTHOR_YEAR.test(bst) ? 'authoryear' : 'numeric'
  return { system: 'bibtex', style: bst, kind, format: 'plain', superscript: false, brackets: kind === 'authoryear' ? ['(', ')'] : ['[', ']'], sort: SORTED.test(bst) ? 'name' : 'cite', compress: Boolean(pkg('cite')), autocite: 'inline' }
}

/** The script a document is mostly written in, when its preamble does not say: 'zh' / 'ja' / 'ko' or null. */
export function scriptOf(text) {
  const sample = stripComments(String(text ?? '')).replace(/\\[a-zA-Z@]+|\$[^$]*\$/g, ' ').slice(0, 60000)
  const han = (sample.match(/[一-鿿㐀-䶿]/g) ?? []).length
  const kana = (sample.match(/[぀-ヿ]/g) ?? []).length
  const hangul = (sample.match(/[가-힯]/g) ?? []).length
  const latin = (sample.match(/[a-zA-Z]{2,}/g) ?? []).length
  if (han + kana + hangul < 40 || han + kana + hangul < latin) return null
  return hangul > han ? 'ko' : kana > han / 12 ? 'ja' : 'zh'
}

/**
 * The engine a project needs, as far as its source says: a `% !TEX program = xelatex` line, or a class or
 * package that only runs under XeTeX / LuaTeX (ctex, xeCJK, fontspec, luatexja). Null when pdfLaTeX will do.
 */
export function engineHint(source) {
  const text = String(source ?? '')
  const magic = text.slice(0, 2000).match(/^%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(pdflatex|xelatex|lualatex)\b/mi)
  if (magic) return magic[1].toLowerCase()
  const preamble = parsePreamble(text)
  const has = name => preamble.packages.some(item => item.name === name)
  if (/^ltjs|^jlreq$/.test(preamble.cls) || has('luatexja') || has('luatexja-fontspec') || has('luacode')) return 'lualatex'
  if (CTEX_CLASS.test(preamble.cls) || ['ctex', 'xeCJK', 'fontspec', 'xltxtra', 'polyglossia', 'unicode-math', 'zxjatype'].some(has)) return 'xelatex'
  return null
}

/**
 * Work out how the compiled document is laid out. `texts` maps project
 * paths to file contents so local style files can be inspected.
 * `options.profile` is an exact layout profile (shared/layout-profile.js) when TeX has measured this preamble.
 */
export function detectLayout(preamble, texts = {}, options = {}) {
  const classSize = Number(preamble.options.find(option => /^1[012]pt$/.test(option))?.slice(0, 2) ?? 10)
  const paperName = preamble.options.find(option => PAPER[option]) ?? 'letterpaper'
  const twocolumn = preamble.options.includes('twocolumn')
  // Standard article class defaults.
  const articleWidth = twocolumn ? { 10: 469, 11: 469, 12: 469 }[classSize] : { 10: 345, 11: 360, 12: 390 }[classSize]
  const layout = {
    name: preamble.cls, paper: paperName, text: [articleWidth, { 10: 550, 11: 598, 12: 584 }[classSize]], columns: twocolumn ? 2 : 1, sep: 10,
    font: 'cm', size: classSize, leading: classSize * 1.2, parindent: { 10: 15, 11: 17, 12: 18 }[classSize], parskip: 0, secnum: 3,
    title: ['LARGE', 'center', 'normal'], section: ['Large', 'left', 'bold'], subsection: ['large', 'left', 'bold'], abstract: twocolumn ? 'column' : 'centered', cite: 'numeric', caption: 'normalsize',
  }
  const names = [{ name: preamble.cls, cls: true }, ...preamble.packages.map(pkg => ({ name: pkg.name }))]
  const known = TEMPLATES.find(template => names.some(item => template.test.test(item.name) && (!template.cls || item.cls)))
  if (known) Object.assign(layout, known, { test: undefined })
  // AAAI 等模板虽以 article 为基类，却会自行排版标题。只在标准标题中应用默认日期。
  layout.titleDate = known ? '' : preamble.date ?? '\\today'
  if (twocolumn) layout.columns = 2
  if (preamble.options.includes('onecolumn')) layout.columns = 1
  // Local style/class files override: they are the ground truth for unknown templates.
  for (const item of names) {
    const file = Object.keys(texts).find(path => path.split('/').pop() === `${item.name}.${item.cls ? 'cls' : 'sty'}`)
    if (!file) continue
    const facts = styleFacts(texts[file], layout.size)
    if (facts.textwidth && facts.textheight) layout.text = [facts.textwidth, facts.textheight]
    else if (facts.textwidth) layout.text = [facts.textwidth, layout.text[1]]
    for (const key of ['columns', 'parindent', 'parskip', 'section', 'subsection', 'headingSpace', 'title']) if (facts[key] !== undefined) layout[key] = facts[key]
    if (facts.columnsep) layout.sep = facts.columnsep
    if (facts.sizes) layout.sizeOverrides = { ...layout.sizeOverrides, ...facts.sizes }
    if (facts.topmargin !== undefined) layout.topFromStyle = 72.27 + facts.topmargin + (facts.headheight ?? 12) + (facts.headsep ?? 25)
    if (facts.oddsidemargin !== undefined) layout.leftFromStyle = 72.27 + facts.oddsidemargin
    layout.styleFile = file
    if (Object.keys(facts).length) layout.styled = true
  }
  // What TeX measured (shared/layout-profile.js) replaces what the table and the regular expressions above made out:
  // a preset for this style file or class, else — when nothing above shaped the page — the rule of a standard class.
  const measured = baseProfile(preamble, texts, { shaped: Boolean(known) || Boolean(layout.styled) })
  if (measured) applyBaseProfile(layout, measured)
  const hasPackage = name => preamble.packages.some(pkg => pkg.name === name)
  if (layout.font === 'cm' && ['times', 'mathptmx', 'newtxtext', 'txfonts', 'ptm'].some(hasPackage)) layout.font = 'times'
  if (['palatino', 'mathpazo', 'newpxtext'].some(hasPackage)) layout.font = 'palatino'
  if (hasPackage('libertine') || hasPackage('libertinus')) layout.font = 'libertine'
  if (hasPackage('natbib') && !known) layout.cite = preamble.packages.find(pkg => pkg.name === 'natbib').options.includes('numbers') ? 'numeric' : 'authoryear'

  // Long documents: classes with chapters number sections, floats and equations within the chapter.
  layout.chapters = BOOK_CLASS.test(preamble.cls)
  if (layout.chapters) {
    if (!known) layout.secnum = 2
    layout.titlepage = !preamble.options.includes('notitlepage')
    layout.abstract = 'centered'
    // book opens chapters on right-hand pages unless told otherwise; report and one-sided books do not.
    layout.twoside = /book$/.test(preamble.cls) ? !preamble.options.includes('oneside') : preamble.options.includes('twoside')
    layout.openright = preamble.options.includes('openright') || (/book$/.test(preamble.cls) && layout.twoside && !preamble.options.includes('openany'))
    layout.headings = /book$/.test(preamble.cls) ? 'headings' : 'plain'
  } else if (preamble.options.includes('titlepage')) layout.titlepage = true
  layout.within = { equation: layout.chapters ? 'chapter' : null, figure: layout.chapters ? 'chapter' : null, table: layout.chapters ? 'chapter' : null, footnote: layout.chapters ? 'chapter' : null, ...preamble.within }

  // Language: CJK classes and packages, babel / polyglossia for the names of things.
  const optionMap = pkg => Object.fromEntries((pkg?.options ?? []).map(option => { const [key, value = 'true'] = option.split('=').map(part => part.trim()); return [key, value] }))
  const ctexPackage = preamble.packages.find(pkg => pkg.name === 'ctex' || pkg.name === 'ctexcap')
  const ctexClass = CTEX_CLASS.test(preamble.cls)
  const ctexOptions = { ...optionMap({ options: ctexClass ? preamble.options : [] }), ...optionMap(ctexPackage) }
  const cjkPackage = ['xeCJK', 'CJKutf8', 'CJK', 'luatexja', 'luatexja-fontspec', 'zxjatype', 'kotex'].find(hasPackage)
  layout.cjk = ctexClass || ctexPackage ? 'zh' : JA_CLASS.test(preamble.cls) || /^(luatexja|zxjatype)/.test(cjkPackage ?? '') ? 'ja' : cjkPackage === 'kotex' ? 'ko' : cjkPackage ? 'zh' : null
  const babel = preamble.packages.find(pkg => pkg.name === 'babel')
  const polyglossia = stripComments(preamble.raw).match(/\\set(?:default|main)language\s*(?:\[[^\]]*\]\s*)?\{([a-zA-Z]+)\}/)?.[1]
  const language = BABEL[polyglossia] ?? [...(babel?.options ?? []), ...preamble.options].map(option => BABEL[option.replace(/^main=/, '')]).filter(Boolean).pop() ?? null
  const chinese = (ctexClass || ctexPackage) && ctexOptions.scheme !== 'plain'
  layout.lang = chinese ? 'zh' : JA_CLASS.test(preamble.cls) ? 'ja' : language ?? 'en'
  layout.names = { ...NAMES[layout.lang] ?? NAMES.en, ...preamble.names }
  if (ctexClass || ctexPackage) {
    // ctex: 五号 or 小四 body, lines spread by 1.3, two characters of indent, also after a heading.
    const zihao = ctexOptions.zihao ?? (ctexOptions.cs4size ? '-4' : ctexOptions.c5size ? '5' : ctexClass ? (preamble.options.includes('12pt') ? '-4' : '5') : null)
    const spread = Number(stripComments(preamble.raw).match(/\\linespread\s*\{([\d.]+)\}/)?.[1]) || Number(ctexOptions.linespread) || (chinese ? 1.3 : 1)
    if (zihao && ZIHAO_SIZES[zihao]) {
      const sizes = Object.fromEntries(Object.entries(ZIHAO_SIZES[zihao]).map(([name, hao]) => [name, { size: ZIHAO[hao] * 1.00375, leading: ZIHAO[hao] * 1.00375 * 1.2 * spread }]))
      layout.sizeOverrides = { ...sizes, ...layout.sizeOverrides }
      layout.size = sizes.normalsize.size
      layout.leading = sizes.normalsize.leading
    } else layout.leading *= spread
    layout.stretched = true
    if (ctexOptions.autoindent !== 'false') layout.parindent = 2 * layout.size
    layout.indentfirst = chinese
    if (ctexClass && chinese) {
      layout.section = ['Large', 'center', 'bold']
      layout.subsection = ['large', 'left', 'bold']
      layout.title = ['LARGE', 'center', 'normal']
      // ctexart names the section on top of its pages; ctexrep keeps report's plain pages.
      if (!layout.chapters) layout.headings = 'headings'
    }
    layout.ctexHeadings = Boolean(chinese && (ctexClass || ctexOptions.heading === 'true'))
  }
  if (hasPackage('indentfirst')) layout.indentfirst = true
  // \linespread{1.5}, \renewcommand{\baselinestretch}{1.5}, setspace: theses are rarely set solid.
  if (!layout.stretched) {
    const clean = stripComments(preamble.raw)
    const setspace = preamble.packages.find(pkg => pkg.name === 'setspace')
    const half = { 10: 1.25, 11: 1.213, 12: 1.241 }[classSize]
    const double = { 10: 1.667, 11: 1.618, 12: 1.655 }[classSize]
    const stretch = Number(clean.match(/\\linespread\s*\{([\d.]+)\}/)?.[1] ?? clean.match(/\\(?:renewcommand|def)\s*\{?\\baselinestretch\}?\s*\{([\d.]+)\}/)?.[1] ?? clean.match(/\\setstretch\s*\{([\d.]+)\}/)?.[1])
      || (/\\onehalfspacing\b/.test(clean) || setspace?.options.includes('onehalfspacing') ? half : /\\doublespacing\b/.test(clean) || setspace?.options.includes('doublespacing') ? double : 1)
    if (stretch && stretch !== 1) { layout.leading *= stretch; layout.stretch = stretch }
  }
  layout.bib = bibStyle(preamble)
  // The coarse label kind older code asks for; a known template keeps the one in its entry unless the paper loads biblatex or gbt7714.
  if (!known || layout.bib.system === 'biblatex' || layout.bib.format === 'gb7714') layout.cite = layout.bib.kind === 'numeric' || layout.bib.kind === 'alphabetic' ? 'numeric' : 'authoryear'
  else layout.bib = { ...layout.bib, kind: layout.cite, superscript: false, brackets: layout.cite === 'numeric' ? ['[', ']'] : ['(', ')'], sort: layout.cite === 'numeric' ? 'cite' : 'name' }
  const [paperWidth, paperHeight] = layout.paperSize ?? PAPER[layout.paper] ?? PAPER.letterpaper
  layout.page = [paperWidth, paperHeight]
  // geometry: explicit margins and text sizes win over everything.
  const geometry = preamble.packages.find(pkg => pkg.name === 'geometry')
  const inline = stripComments(preamble.raw).match(/\\geometry\s*\{([^}]*)\}/)?.[1]
  const settings = Object.fromEntries([...(geometry?.options ?? []), ...(inline ? inline.split(',') : [])].map(option => option.split('=').map(part => part.trim())))
  let margins = null
  if (geometry || inline) {
    if (settings.a4paper !== undefined) layout.page = PAPER.a4paper
    if (settings.letterpaper !== undefined) layout.page = PAPER.letterpaper
    const dim = key => dimension(settings[key], layout.size)
    const all = dim('margin')
    const left = dim('left') ?? dim('lmargin') ?? dim('inner') ?? dim('hmargin') ?? all
    const right = dim('right') ?? dim('rmargin') ?? dim('outer') ?? dim('hmargin') ?? all
    const top = dim('top') ?? dim('tmargin') ?? dim('vmargin') ?? all
    const bottom = dim('bottom') ?? dim('bmargin') ?? dim('vmargin') ?? all
    const width = dim('textwidth') ?? dim('width') ?? (left !== null && right !== null ? layout.page[0] - left - right : null)
    const height = dim('textheight') ?? dim('height') ?? (top !== null && bottom !== null ? layout.page[1] - top - bottom : null)
    if (width) layout.text = [width, layout.text[1]]
    if (height) layout.text = [layout.text[0], height]
    if (left !== null || top !== null) margins = { left, top }
    if (settings.columnsep) layout.sep = dim('columnsep') ?? layout.sep
    if (settings.twocolumn !== undefined) layout.columns = 2
  }
  const pre = styleFacts(preamble.raw, layout.size)
  for (const key of ['parindent', 'parskip']) if (pre[key] !== undefined) layout[key] = pre[key]
  // Headings redefined in the preamble itself (titlesec in a CV, \@startsection) win over the class.
  for (const key of ['section', 'subsection', 'headingSpace']) if (pre[key] !== undefined) layout[key] = pre[key]
  layout.margin = {
    left: margins?.left ?? layout.leftFromStyle ?? (layout.page[0] - layout.text[0]) / 2,
    top: margins?.top ?? layout.topFromStyle ?? Math.max(36, (layout.page[1] - layout.text[1]) / 2 - 6),
  }
  // Two-sided: the inner margin is on the left of right-hand (odd) pages and on the right of the others. Unless the
  // margins are set, the standard classes and geometry give the inner one two fifths of the white.
  if (layout.twoside ?? (preamble.options.includes('twoside') || settings.twoside !== undefined)) {
    const white = layout.page[0] - layout.text[0]
    if ((margins?.left ?? null) === null && layout.leftFromStyle === undefined) layout.margin.left = white * 0.4
    layout.margin.leftEven = white - layout.margin.left
  }
  layout.secnum = preamble.secnumdepth ?? layout.secnum
  layout.sizes = SIZES(Math.round(layout.size))
  for (const [name, value] of Object.entries(layout.sizeOverrides ?? {})) layout.sizes[name] = value.size
  if (layout.sizeOverrides?.normalsize) { layout.size = layout.sizeOverrides.normalsize.size; layout.leading = layout.sizeOverrides.normalsize.leading }
  layout.columnWidth = layout.columns === 2 ? (layout.text[0] - layout.sep) / 2 : layout.text[0]
  // The whole preamble as TeX set it (an exact profile, from the desktop app or the server): nothing is guessed after it.
  if (options.profile) applyExactProfile(layout, options.profile)
  return layout
}

/* ---------------------------- inline parser ---------------------------- */

const ONE_ARG = new Set(['textbf', 'textit', 'emph', 'texttt', 'textsc', 'underline', 'textrm', 'textsf', 'textmd', 'textup', 'textsl', 'mbox', 'text', 'textnormal', 'paragraph', 'subparagraph', 'textsuperscript', 'textsubscript', 'uline',
  'footnote', 'url', 'label', 'ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'nameref', 'ensuremath', 'vspace', 'hspace', 'caption', 'section', 'subsection', 'subsubsection', 'input', 'include', 'includegraphics', 'bibliography', 'bibliographystyle', 'thanks',
  'footnotetext', 'chapter', 'part', 'addbibresource', 'textquote', 'enquote', 'mkbibemph', 'CJKunderdot', 'kaishu', 'songti', 'heiti', 'fangsong'])
/** Commands whose only argument is an optional one: \footnotemark[2]. */
const OPTIONAL_ONLY = new Set(['footnotemark'])
/**
 * Citation commands of LaTeX, natbib and biblatex: \cite, \citep, \citet, \parencite, \textcite, \footcite,
 * \autocite, \fullcite, \citeauthor, … and the multi-cite forms \cites, \parencites, \autocites, ….
 */
const CITE = /^(?:[cC]ite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|footcitetexts?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite|nocite|[nN]otecite|[pP]nocite)$/
export const isCiteCommand = name => CITE.test(name)
const MULTI_CITE = /cites$/
const TWO_ARG = new Set(['href', 'textcolor', 'colorbox', 'resizebox', 'scalebox', 'setlength', 'multirow', 'rule'])
const NO_ARG = new Set(['item', 'noindent', 'centering', 'raggedright', 'small', 'footnotesize', 'scriptsize', 'tiny', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'bf', 'it', 'em', 'tt', 'sc', 'rm', 'sf', 'bfseries', 'itshape', 'ttfamily', 'scshape',
  'LaTeX', 'TeX', 'ldots', 'dots', 'S', 'P', 'copyright', 'textasciitilde', 'textbackslash', 'textbar', 'textgreater', 'textless', 'checkmark', 'quad', 'qquad', 'newline', 'hfill', 'par', 'indent', 'linebreak', 'maketitle', 'appendix', 'newpage', 'clearpage', 'toprule', 'midrule', 'bottomrule', 'hline', 'textendash', 'textemdash', 'textbullet', 'dag', 'ddag', 'pounds', 'textdollar', 'texttimes', 'textrightarrow', 'textleftarrow', 'hookrightarrow', 'rightarrow', 'leftarrow', 'times', 'frenchspacing'])

/**
 * Parse inline LaTeX into nodes that keep their exact source (`raw`), so an
 * edited paragraph can be written back without touching what the user did
 * not change. `macros` gives the arity of user-defined commands.
 */
export function parseInline(source, macros = {}) {
  const nodes = []
  let text = ''
  const flush = () => { if (text) { nodes.push({ t: 'text', v: text }); text = '' } }
  const s = source
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '%') { while (i < s.length && s[i] !== '\n') i += 1; continue }
    if (c === '$') {
      const double = s[i + 1] === '$'
      let j = i + (double ? 2 : 1)
      while (j < s.length && !(s[j] === '$' && s[j - 1] !== '\\' && (!double || s[j + 1] === '$'))) j += 1
      if (j >= s.length) { text += c; i += 1; continue }
      const end = j + (double ? 2 : 1)
      flush()
      nodes.push({ t: 'math', tex: s.slice(i + (double ? 2 : 1), j), display: double, raw: s.slice(i, end) })
      i = end
      continue
    }
    if (c === '{') {
      const group = readGroup(s, i)
      if (!group) { text += c; i += 1; continue }
      flush()
      nodes.push({ t: 'group', children: parseInline(group[0], macros), raw: s.slice(i, group[1]) })
      i = group[1]
      continue
    }
    if (c === '}') { i += 1; continue }
    if (c === '~') { text += ' '; i += 1; continue }
    if (c !== '\\') { text += c; i += 1; continue }
    const next = s[i + 1]
    if (next === undefined) { i += 1; continue }
    if (next === '(' || next === '[') {
      const close = next === '(' ? '\\)' : '\\]'
      const j = s.indexOf(close, i + 2)
      if (j < 0) { text += c; i += 1; continue }
      flush()
      nodes.push({ t: 'math', tex: s.slice(i + 2, j), display: next === '[', raw: s.slice(i, j + 2) })
      i = j + 2
      continue
    }
    if ('%$&#_{}'.includes(next)) { text += next; i += 2; continue }
    if (next === '\\') {
      let j = i + 2
      if (s[j] === '*') j += 1
      const bracket = readBracket(s, j)
      if (bracket) j = bracket[1]
      flush()
      nodes.push({ t: 'br', raw: s.slice(i, j) })
      i = j
      continue
    }
    if (!/[a-zA-Z@]/.test(next)) {
      flush()
      nodes.push({ t: 'cmd', name: next, args: [], raw: s.slice(i, i + 2) })
      i += 2
      continue
    }
    let j = i + 1
    while (j < s.length && /[a-zA-Z@]/.test(s[j])) j += 1
    const name = s.slice(i + 1, j)
    if (s[j] === '*') j += 1
    const args = []
    // A macro of the paper whose first argument has a default takes that one in brackets, if at all, and the others in braces.
    const defaulted = macros[name]?.default !== undefined
    const limit = defaulted ? macros[name].args - 1 : macros[name] ? macros[name].args : NO_ARG.has(name) || OPTIONAL_ONLY.has(name) ? 0 : MULTI_CITE.test(name) && CITE.test(name) ? 9 : ONE_ARG.has(name) || CITE.test(name) ? 1 : TWO_ARG.has(name) ? 2 : name === 'multicolumn' ? 3 : 9
    let taken = 0
    let k = j
    if ((OPTIONAL_ONLY.has(name) && !macros[name]) || defaulted) { const bracket = readBracket(s, k); if (bracket) { args.push({ optional: true, value: bracket[0] }); k = bracket[1] } }
    for (;;) {
      if (limit > 0 && taken < limit && !defaulted) {
        const bracket = readBracket(s, k)
        if (bracket) { args.push({ optional: true, value: bracket[0] }); k = bracket[1]; continue }
      }
      if (taken >= limit) break
      const group = readGroup(s, k)
      if (!group) break
      args.push({ value: group[0] })
      taken += 1
      k = group[1]
    }
    // As in TeX, a control word without arguments swallows the spaces after it (or an empty {}).
    if (args.length === 0) {
      if (s.startsWith('{}', k)) k += 2
      else { while (s[k] === ' ' || s[k] === '\t') k += 1; if (s[k] === '\n' && s[k + 1] !== '\n') k += 1 }
    }
    flush()
    nodes.push({ t: 'cmd', name, args, raw: s.slice(i, k) })
    i = k
  }
  flush()
  return nodes
}

/**
 * Where the footnotes of a stretch of source are, in order and outside comments:
 * `{ command, start, end, textStart, textEnd }` for each \footnote{…} and \footnotetext{…}
 * (a footnote inside another one belongs to the outer one). This is what lets a
 * footnote be edited where it is printed, at the foot of the page.
 */
export function footnoteRanges(source) {
  const out = []
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i]
    if (c === '%') { while (i < source.length && source[i] !== '\n') i += 1; continue }
    if (c !== '\\') continue
    const match = source.slice(i, i + 14).match(/^\\(footnotetext|footnote)(?![a-zA-Z@])/)
    if (!match) { i += 1; continue }
    let k = i + match[0].length
    const bracket = readBracket(source, k)
    if (bracket) k = bracket[1]
    const group = readGroup(source, k)
    if (!group) { i += 1; continue }
    out.push({ command: match[1], start: i, end: group[1], textStart: k + 1, textEnd: group[1] - 1 })
    i = group[1] - 1
  }
  return out
}

/**
 * Where the \thanks{…} of the title block are in a file, in the order they are
 * printed: those of \title, then of \author, then of \date — each
 * `{ start, end, textStart, textEnd }`. This is what lets a note of the title be
 * edited where it is printed, at the foot of the title's page.
 */
export function thanksRanges(source) {
  const outside = (name, from, to) => {
    for (let i = from; i < to; i += 1) {
      const c = source[i]
      if (c === '%' && source[i - 1] !== '\\') { while (i < to && source[i] !== '\n') i += 1; continue }
      if (c !== '\\' || !source.startsWith(name, i + 1) || /[a-zA-Z@]/.test(source[i + 1 + name.length] ?? '')) continue
      let k = i + 1 + name.length
      while (/\s/.test(source[k] ?? '')) k += 1
      const bracket = readBracket(source, k)
      if (bracket) { k = bracket[1]; while (/\s/.test(source[k] ?? '')) k += 1 }
      const group = readGroup(source, k)
      if (group) return { start: i, end: group[1], textStart: k + 1, textEnd: group[1] - 1 }
    }
    return null
  }
  const out = []
  for (const name of ['title', 'author', 'date']) {
    const block = outside(name, 0, source.length)
    if (!block) continue
    for (let at = block.textStart; at < block.textEnd;) {
      const note = outside('thanks', at, block.textEnd)
      if (!note) break
      out.push(note)
      at = note.end
    }
  }
  return out
}

/** Expand a user macro call to source text. */
export function expandMacro(macro, args) {
  const values = args.filter(arg => !arg.optional).map(arg => arg.value)
  // \newcommand{\x}[2][d]{…}: #1 is what stands in brackets, or the default.
  if (macro.default !== undefined) values.unshift(args.find(arg => arg.optional)?.value ?? macro.default)
  return macro.body.replace(/#(\d)/g, (whole, index) => values[Number(index) - 1] ?? '')
}

/* -------------------------------- BibTeX ------------------------------- */

/** Han, kana and hangul: text that is set without spaces between words. */
export const CJK = /[⺀-⿟぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/
const ACCENTS = { '`': '̀', "'": '́', '^': '̂', '~': '̃', '"': '̈', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋', c: '̧', k: '̨', r: '̊', d: '̣', b: '̱', t: '͡' }
const LETTERS = { L: 'Ł', l: 'ł', O: 'Ø', o: 'ø', AA: 'Å', aa: 'å', AE: 'Æ', ae: 'æ', OE: 'Œ', oe: 'œ', ss: 'ß', i: 'ı', j: 'ȷ' }

/** TeX accents and special letters as characters: \"o → ö, {\L} → Ł. */
function texChars(value) {
  return String(value ?? '')
    .replace(/\\([`'^~"=.])\s*(?:\{\s*)?\\?([a-zA-Z])\s*\}?|\\([uvHckrdbt])\s*\{\s*\\?([a-zA-Z])\s*\}|\\([uvHckrdbt])\s+\\?([a-zA-Z])/g, (whole, a, x, b, y, c, z) => `${x ?? y ?? z}${ACCENTS[a ?? b ?? c]}`.normalize('NFC'))
    .replace(/\\(AA|aa|AE|ae|OE|oe|ss|[LlOoij])(?![a-zA-Z])(\s*\{\})?/g, (whole, name) => LETTERS[name])
}

/** A BibTeX value as text: accents and special letters become characters, protecting braces and TeX escapes go. */
export function bibText(value) {
  return texChars(value)
    .replace(/\\(?:emph|textit|textbf|textsc|texttt|mkbibemph|mkbibquote|enquote|url)\s*\{([^{}]*)\}/g, '$1')
    .replace(/``|''/g, m => m === '``' ? '“' : '”').replace(/---/g, '—').replace(/--/g, '–')
    .replace(/[{}]/g, '').replace(/\\([&%$#_])/g, '$1').replace(/\\,|~/g, ' ').replace(/\\ /g, ' ').replace(/\s+/g, ' ').trim()
}

/** `name = value` pairs of one entry body (after the key), values still raw. Handles {…}, "…", bare words and # concatenation. */
function bibFields(body) {
  const fields = {}
  let i = body.indexOf(',') + 1
  if (i === 0) return fields
  while (i < body.length) {
    const name = body.slice(i).match(/^[\s,]*([a-zA-Z][\w:.+-]*)\s*=\s*/)
    if (!name) break
    i += name[0].length
    let value = ''
    for (;;) {
      if (body[i] === '{') { const group = readGroup(body, i); if (!group) { value += body.slice(i + 1); i = body.length; break } value += group[0]; i = group[1] }
      else if (body[i] === '"') {
        let depth = 0
        let j = i + 1
        for (; j < body.length; j += 1) { const c = body[j]; if (c === '\\') j += 1; else if (c === '{') depth += 1; else if (c === '}') depth -= 1; else if (c === '"' && depth === 0) break }
        value += body.slice(i + 1, j)
        i = j + 1
      } else { const bare = body.slice(i).match(/^[^,#\n}]*/)[0]; value += bare.trim(); i += bare.length }
      const more = body.slice(i).match(/^\s*#\s*/)
      if (!more) break
      i += more[0].length
    }
    fields[name[1].toLowerCase()] ??= value
  }
  return fields
}

/** Split a BibTeX name list on top-level " and ". */
function bibNames(value) {
  const names = []
  let depth = 0
  let last = 0
  let dull = 0
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i]
    if (c === '\\') i += 1
    else if (c === '{') depth += 1
    else if (c === '}') depth -= 1
    else if (depth === 0 && i >= dull && /\s/.test(c)) {
      if (/^\s+and\s/i.test(value.slice(i))) { names.push(value.slice(last, i)); i += value.slice(i).match(/^\s+and\s+/i)[0].length - 1; last = i + 1 } else {
        // No "and" after this run of white space: nor after what is left of it at its next characters (each was asked, and read the run again).
        dull = i + 1
        while (dull < value.length && /\s/.test(value[dull])) dull += 1
      }
    }
  }
  names.push(value.slice(last))
  return names.map(name => name.trim()).filter(Boolean).map(personOf)
}

/** One name as `{ family, given, cjk, literal }`: "Last, First", "First von Last", a braced institution, or a Chinese name. */
function personOf(raw) {
  if (/^others$/i.test(raw)) return { others: true, family: 'others', given: '' }
  if (/^\{[^]*\}$/.test(raw) && readGroup(raw, 0)?.[1] === raw.length) return { family: bibText(raw), given: '', literal: true, cjk: CJK.test(raw) }
  const text = bibText(texChars(raw).replace(/\{([^{}]*)\}/g, (whole, inner) => inner.replace(/\s+/g, ' ')))
  const back = part => part.replace(/ /g, ' ')
  if (CJK.test(text) && !/[a-zA-Z]{2}/.test(text)) {
    const [family, given = ''] = commaParts(text)
    return { family: back(family), given: back(given), cjk: true }
  }
  if (text.includes(',')) {
    const parts = commaParts(text)
    return { family: back(parts[0]), given: back(parts.length > 2 ? parts[2] : parts[1] ?? ''), ...(parts.length > 2 ? { suffix: back(parts[1]) } : {}) }
  }
  const words = text.split(' ')
  if (words.length === 1) return { family: back(words[0]), given: '' }
  // "First von Last": the family name starts at the first lower-case particle, else it is the last word.
  let at = words.length - 1
  for (let index = 1; index < words.length - 1; index += 1) if (/^[a-z]/.test(words[index])) { at = index; break }
  return { family: back(words.slice(at).join(' ')), given: back(words.slice(0, at).join(' ')) }
}

/**
 * Entries of a .bib file by key. `authors` (family names), `authorText`, `year`, `title` and `venue` are what
 * short labels need; `people`, `editors` and `fields` (every field as text) are what a formatted reference list needs.
 */
export function parseBib(text) {
  const entries = {}
  const source = stripComments(text)
  const pattern = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g
  // Where each entry's brace closes is looked up (see braceIndex: a file of entries that never close was read to its end for each).
  let braces = null
  for (let match; (match = pattern.exec(source));) {
    if (/^(comment|string|preamble)$/i.test(match[1])) continue
    const body = (braces ??= braceIndex(source)).group(match.index + match[0].indexOf('{'))?.[0] ?? ''
    const raw = bibFields(body)
    const field = name => raw[name] ?? ''
    const clean = value => value.replace(/\\[`'^"~=.uvHtcdbk]\s*\{?([a-zA-Z])\}?/g, '$1').replace(/[{}]/g, '').replace(/\\&/g, '&').replace(/~/g, ' ').replace(/\s+/g, ' ').trim()
    const authors = clean(field('author')).split(/(?<!\s)\s+and\s+/).filter(Boolean).map(author => author.includes(',') ? author.split(',')[0].trim() : author.split(' ').pop())
    const fields = Object.fromEntries(Object.entries(raw).filter(([name]) => name !== 'author' && name !== 'editor' && name !== 'abstract').map(([name, value]) => [name, name === 'url' || name === 'doi' || name === 'eprint' ? value.replace(/[{}]/g, '').trim() : bibText(value)]))
    const date = fields.date || ''
    const language = `${fields.langid ?? ''} ${fields.language ?? ''}`.trim().toLowerCase()
    entries[match[2]] = {
      key: match[2], type: match[1].toLowerCase(), authors, authorText: clean(field('author')).replace(/(?<!\s)\s+and\s+/g, '; '),
      year: clean(field('year')) || date.match(/\d{4}/)?.[0] || 'n.d.', title: clean(field('title')), venue: clean(field('booktitle') || field('journal') || field('journaltitle') || field('howpublished') || field('publisher')),
      people: bibNames(field('author')), editors: bibNames(field('editor')), fields, rawTitle: field('title'),
      // The language decides "et al." or 等, and how names are written.
      lang: /chinese|zh|中文|pinyin/.test(language) ? 'zh' : /english|american|british|^en/.test(language) ? 'en' : /japanese|^ja/.test(language) ? 'ja' : CJK.test(`${field('title')}${field('author')}`) ? 'zh' : 'en',
    }
  }
  return entries
}

export function citeLabel(entry, key) {
  if (!entry) return { names: key, year: '?' }
  const names = entry.authors.length === 0 ? key : entry.authors.length === 1 ? entry.authors[0] : entry.authors.length === 2 ? `${entry.authors[0]} and ${entry.authors[1]}` : `${entry.authors[0]} et al.`
  return { names, year: entry.year }
}

/* ------------------------------- tabular ------------------------------- */

function splitTop(text, separator) {
  const parts = []
  let depth = 0
  let env = 0   // inside an environment of the cell (a nested tabular, a minipage): its own \\ and & are not the table's
  let last = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (c === '\\') {
      if (text.startsWith('\\begin{', i)) { env += 1; i += 1; continue }
      if (text.startsWith('\\end{', i)) { env = Math.max(0, env - 1); i += 1; continue }
      if (separator === '\\\\' && depth === 0 && env === 0 && text[i + 1] === '\\') {
        parts.push(text.slice(last, i))
        i += 1
        if (text[i + 1] === '*') i += 1
        const bracket = text[i + 1] === '[' ? readBracket(text, i + 1) : null
        // \\[len]: the extra space after the row that just ended, kept beside the parts.
        if (bracket) { (parts.gaps ??= [])[parts.length - 1] = bracket[0].trim(); i = bracket[1] - 1 }
        last = i + 1
        continue
      }
      i += 1
      continue
    }
    if (c === '{') depth += 1
    else if (c === '}') depth -= 1
    else if (c === '$') { const close = text.indexOf('$', i + 1); if (close > 0) i = close }
    else if (separator === '&' && c === '&' && depth === 0 && env === 0) { parts.push(text.slice(last, i)); last = i + 1 }
  }
  parts.push(text.slice(last))
  return parts
}

/** Where the environment `name`, open at `from`, closes: the index of its own `\end` (nested ones of the same name skipped), or -1. */
function closingOf(source, name, from) {
  const pattern = new RegExp(`\\\\(begin|end)\\{${name.replace('*', '\\*')}\\}`, 'g')
  pattern.lastIndex = from
  let depth = 1
  for (let match; (match = pattern.exec(source));) { depth += match[1] === 'begin' ? 1 : -1; if (depth === 0) return match.index }
  return -1
}

/** A colour as colortbl takes it — `[model]{value}` or `{name}` — as `[model | null, value]`. */
const COLOUR_ARG = String.raw`\s*(?:\[([^\]]*)\]\s*)?\{([^{}]*)\}`

function columnSpec(spec) {
  const columns = []
  let border = false
  let fill = null   // >{\columncolor{…}} in front of a column
  const column = made => { columns.push(fill ? { ...made, fill } : made); fill = null }
  for (let i = 0; i < spec.length; i += 1) {
    const c = spec[i]
    if ('lcr'.includes(c)) column({ align: { l: 'left', c: 'center', r: 'right' }[c], borderLeft: border }), border = false
    else if ('pmbXSCLR'.includes(c)) {
      const group = spec[i + 1] === '{' ? readGroup(spec, i + 1) : null
      column({ align: c === 'S' || c === 'C' ? 'center' : c === 'R' ? 'right' : 'left', width: group?.[0], wrap: 'pmbX'.includes(c), borderLeft: border })
      border = false
      if (group) i = group[1] - 1
    } else if (c === '|') { if (columns.length) columns[columns.length - 1].borderRight = true; else border = true }
    else if (c === '@' || c === '!' || c === '>' || c === '<') {
      const group = spec[i + 1] === '{' ? readGroup(spec, i + 1) : null
      const colour = c === '>' && group ? group[0].match(new RegExp(`\\\\columncolor${COLOUR_ARG}`)) : null
      if (colour) fill = [colour[1] ?? null, colour[2]]
      if (group) i = group[1] - 1
    }
    else if (c === '*') {
      const count = readGroup(spec, i + 1)
      const inner = count && readGroup(spec, count[1])
      if (inner) { for (let n = 0; n < Number(count[0]); n += 1) columns.push(...columnSpec(inner[0])); i = inner[1] - 1 }
    }
  }
  return columns
}

/** Parse the first tabular in `source` into columns, rows, cells and rules. */
export function parseTabular(source) {
  const begin = source.match(/\\begin\{(tabular\*?|tabularx|tabulary|array)\}/)
  if (!begin) return null
  let i = begin.index + begin[0].length
  if (begin[1] !== 'tabular' && begin[1] !== 'array') { const width = readGroup(source, i); if (width) i = width[1] }
  const position = readBracket(source, i)
  if (position) i = position[1]
  const spec = readGroup(source, i)
  if (!spec) return null
  // The table's own \end: a tabular inside one of its cells has one too.
  const end = closingOf(source, begin[1], spec[1])
  const body = stripComments(source.slice(spec[1], end < 0 ? source.length : end))
  const columns = columnSpec(spec[0])
  const rows = []
  let pending = []
  const chunks = splitTop(body, '\\\\')
  for (const [chunkIndex, chunk] of chunks.entries()) {
    let line = chunk
    for (;;) {
      const rule = line.match(/^\s*\\(toprule|midrule|bottomrule|hline|specialrule\{[^}]*\}\{[^}]*\}\{[^}]*\}|addlinespace(?:\[[^\]]*\])?|cmidrule\s*(?:\([lr]+\)\s*)?\{(\d+)-(\d+)\}|cline\s*\{(\d+)-(\d+)\})/)
      if (!rule) break
      const name = rule[1].match(/^[a-z]+/)[0]
      if (name === 'cmidrule' || name === 'cline') pending.push({ kind: 'partial', from: Number(rule[2] ?? rule[4]), to: Number(rule[3] ?? rule[5]), ...(name === 'cline' ? { plain: true } : {}) })
      else if (name !== 'addlinespace') pending.push({ kind: name === 'toprule' || name === 'bottomrule' ? 'heavy' : 'light', ...(name === 'hline' ? { plain: true } : {}) })
      line = line.slice(rule[0].length)
    }
    if (!line.trim()) continue
    const cells = splitTop(line, '&').map(raw => {
      let content = raw.trim()
      const cell = { colspan: 1, rowspan: 1 }
      const multi = content.match(/^\\multicolumn\s*\{(\d+)\}\s*\{([^}]*)\}\s*\{/)
      if (multi) {
        const group = readGroup(content, multi[0].length - 1)
        cell.colspan = Number(multi[1])
        cell.align = columnSpec(multi[2])[0]?.align
        content = group ? group[0].trim() : content
      }
      const row = content.match(/^\\multirow\s*(?:\[[^\]]*\]\s*)?\{(-?\d+)\}\s*\{[^}]*\}\s*\{/)
      if (row) {
        const group = readGroup(content, row[0].length - 1)
        cell.rowspan = Math.abs(Number(row[1]))
        content = group ? group[0].trim() : content
      }
      cell.source = content
      // colortbl and rotating say how the cell looks, not what it holds: `text` is the cell without them (`source` stays as written).
      let text = content.replace(new RegExp(`\\\\cellcolor${COLOUR_ARG}`, 'g'), (whole, model, value) => { cell.fill = [model ?? null, value]; return '' })
      text = text.replace(new RegExp(`^\\s*\\\\rowcolor${COLOUR_ARG}`), (whole, model, value) => { cell.rowFill = [model ?? null, value]; return '' }).trim()
      const turned = text.match(/^\\rotatebox\s*(?:\[[^\]]*\]\s*)?\{\s*(-?\d+)\s*\}\s*(?=\{)/)
      const turnedText = turned && readGroup(text, turned[0].length)
      const angle = turned ? ((Number(turned[1]) % 360) + 360) % 360 : null
      const sideways = text.match(/^\\begin\{sideways\}([^]*)\\end\{sideways\}$/)
      if (turnedText && !text.slice(turnedText[1]).trim() && (angle === 90 || angle === 270)) { cell.rotate = angle; text = turnedText[0].trim() }
      else if (sideways) { cell.rotate = 90; text = sideways[1].trim() }
      if (text !== content) cell.text = text
      return cell
    })
    // \rowcolor stands at the head of its row and colours all of it.
    const rowFill = cells[0]?.rowFill
    if (rowFill) delete cells[0].rowFill
    rows.push({ cells, rules: pending, ...(rowFill ? { fill: rowFill } : {}), ...(chunks.gaps?.[chunkIndex] ? { after: chunks.gaps[chunkIndex] } : {}) })
    pending = []
  }
  const prefix = source.slice(0, begin.index)
  // \rowcolors{first}{odd}{even} in front of the tabular: rows alternate from `first` on.
  const striped = stripComments(prefix).match(/\\rowcolors\s*(?:\[[^\]]*\]\s*)?\{(\d+)\}\s*\{([^{}]*)\}\s*\{([^{}]*)\}/)
  return { columns, rows, closing: pending, resize: /\\resizebox\s*\{[^}]*(?:width|hsize)\}/.test(prefix), prefix, ...(striped ? { stripes: [Number(striped[1]), striped[2], striped[3]] } : {}) }
}

const RULE = /^\s*\\(toprule|midrule|bottomrule|hline|specialrule\{[^}]*\}\{[^}]*\}\{[^}]*\}|addlinespace(?:\[[^\]]*\])?|cmidrule\s*(?:\([lr]+\)\s*)?\{(\d+)-(\d+)\}|cline\s*\{(\d+)-(\d+)\})/

/**
 * Source offsets of every row and cell of the first tabular in `source`,
 * aligned with parseTabular(source).rows. `outer` spans the raw cell,
 * `start..end` the editable content (inside \multicolumn / \multirow).
 * Returns null when the two views disagree, so callers can fall back to read-only.
 */
export function tabularCells(source) {
  const begin = source.match(/\\begin\{(tabular\*?|tabularx|tabulary|array)\}/)
  if (!begin) return null
  let i = begin.index + begin[0].length
  if (begin[1] !== 'tabular' && begin[1] !== 'array') { const width = readGroup(source, i); if (width) i = width[1] }
  const position = readBracket(source, i)
  if (position) i = position[1]
  const spec = readGroup(source, i)
  if (!spec) return null
  const bodyStart = spec[1]
  const found = closingOf(source, begin[1], bodyStart)
  const bodyEnd = found < 0 ? source.length : found
  const raw = []
  let cells = []
  let cellStart = bodyStart
  let depth = 0
  let env = 0
  const closeRow = end => { cells.push([cellStart, end]); raw.push(cells); cells = [] }
  for (let k = bodyStart; k < bodyEnd; k += 1) {
    const char = source[k]
    if (char === '%') { while (k < bodyEnd && source[k] !== '\n') k += 1; continue }
    if (char === '\\') {
      if (source.startsWith('\\begin{', k)) env += 1
      else if (source.startsWith('\\end{', k)) env -= 1
      else if (source[k + 1] === '\\' && depth === 0 && env === 0) {
        closeRow(k)
        k += 1
        const skip = source.slice(k + 1).match(/^\s*\[[^\]]*\]/)
        if (skip) k += skip[0].length
        cellStart = k + 1
        continue
      }
      k += 1
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') depth -= 1
    else if (char === '&' && depth === 0 && env === 0) { cells.push([cellStart, k]); cellStart = k + 1 }
  }
  closeRow(bodyEnd)
  const rows = []
  for (const row of raw) {
    // Rules sit in front of the first cell of the row that follows them.
    let [first, firstEnd] = row[0]
    for (;;) {
      const text = source.slice(first, firstEnd)
      const comment = text.match(/^\s*%[^\n]*\n?/)
      if (comment) { first += comment[0].length; continue }
      const rule = text.match(RULE)
      if (!rule) break
      first += rule[0].length
    }
    row[0] = [first, firstEnd]
    if (row.length === 1 && !stripComments(source.slice(first, firstEnd)).trim()) continue
    const out = row.map(([from, to]) => {
      let start = from
      let end = to
      while (start < end && /\s/.test(source[start])) start += 1
      while (end > start && /\s/.test(source[end - 1])) end -= 1
      const cell = { outerStart: start, outerEnd: end, start, end }
      for (const pattern of [/^\\multicolumn\s*\{\d+\}\s*\{[^}]*\}\s*\{/, /^\\multirow\s*(?:\[[^\]]*\]\s*)?\{-?\d+\}\s*\{[^}]*\}\s*\{/]) {
        const wrapper = source.slice(cell.start, cell.end).match(pattern)
        if (!wrapper) continue
        const group = readGroup(source, cell.start + wrapper[0].length - 1)
        if (!group) break
        const innerEnd = group[1] - 1
        let innerStart = cell.start + wrapper[0].length
        let trimmedEnd = innerEnd
        while (innerStart < trimmedEnd && /\s/.test(source[innerStart])) innerStart += 1
        while (trimmedEnd > innerStart && /\s/.test(source[trimmedEnd - 1])) trimmedEnd -= 1
        cell.start = innerStart
        cell.end = trimmedEnd
      }
      // A comment inside the cell cannot be shown in place; such cells stay read-only.
      cell.plain = !/(^|[^\\])%/.test(source.slice(cell.start, cell.end))
      return cell
    })
    rows.push({ start: out[0].outerStart, end: out[out.length - 1].outerEnd, cells: out })
  }
  const parsed = parseTabular(source)
  if (!parsed || parsed.rows.length !== rows.length || parsed.rows.some((row, index) => row.cells.length !== rows[index].cells.length)) return null
  for (const [index, row] of rows.entries()) {
    for (const [column, cell] of row.cells.entries()) {
      if (cell.plain && source.slice(cell.start, cell.end) !== parsed.rows[index].cells[column].source) cell.plain = false
    }
  }
  return { rows, bodyStart, bodyEnd }
}

/** Formatting that can be switched on a whole table cell, with the old-style switches that mean the same. */
const CELL_FORMATS = { textbf: ['bf', 'bfseries'], textit: ['it', 'itshape'], emph: ['em'], texttt: ['tt', 'ttfamily'], textsc: ['sc', 'scshape'], underline: [] }

/** The formatting commands that wrap the whole of a cell's source (outermost first) and what they wrap. */
export function cellFormats(source) {
  const layers = []
  let inner = source.trim()
  for (;;) {
    const command = inner.match(/^\\([a-zA-Z]+)\s*\{/)
    if (command && command[1] in CELL_FORMATS) {
      const group = readGroup(inner, command[0].length - 1)
      if (group && group[1] === inner.length) { layers.push(command[1]); inner = group[0]; continue }
    }
    const old = inner.match(/^\{\s*\\([a-zA-Z]+)(?![a-zA-Z])\s*/)
    const name = old && Object.keys(CELL_FORMATS).find(key => CELL_FORMATS[key].includes(old[1]))
    if (name && readGroup(inner, 0)?.[1] === inner.length) { layers.push(name); inner = inner.slice(old[0].length, -1); continue }
    // A cell written as math is bold when the whole formula is: $\mathbf{.824}$.
    const bold = inner.match(/^\$\s*\\(mathbf|boldsymbol|bm)\s*\{/)
    if (bold && !layers.includes('textbf') && mathBody(inner) !== null) {
      const group = readGroup(inner, bold[0].length - 1)
      if (group && !inner.slice(group[1], -1).trim()) { layers.push('textbf'); inner = `$${group[0]}$`; continue }
    }
    break
  }
  return { layers, inner }
}

/** The formula of a cell that is one inline formula `$…$` and nothing else; null otherwise. */
function mathBody(source) {
  if (source.length < 3 || source[0] !== '$' || source[source.length - 1] !== '$' || source[1] === '$') return null
  const body = source.slice(1, -1)
  return /(^|[^\\])\$/.test(body) || body.endsWith('\\') ? null : body
}

/** A cell's source with `command` (\textbf, \textit, …) switched on or off for the whole cell; `command` null removes all of them. */
export function setCellFormat(source, command, on) {
  const { layers, inner } = cellFormats(source)
  if (!source.trim()) return source
  if (command === null) return layers.length ? inner.trim() : source
  if (layers.includes(command) === Boolean(on)) return source
  const wrap = (text, layer) => {
    // \textbf does not reach into math: a formula is made bold from the inside.
    const body = layer === 'textbf' ? mathBody(text) : null
    return body !== null ? `$\\mathbf{${body.trim()}}$` : `\\${layer}{${text}}`
  }
  const kept = on ? [...layers, command] : layers.filter(layer => layer !== command)
  // Bold goes innermost so that it can reach a formula; the other layers keep their order.
  return [...kept.filter(layer => layer !== 'textbf'), ...kept.filter(layer => layer === 'textbf')].reduceRight(wrap, inner.trim())
}

/* ----------------------------- block parser ---------------------------- */

/** Theorem-like environments that classes and packages define without a \newtheorem in the paper. */
const THEOREM_NAMES = { theorem: 'Theorem', lemma: 'Lemma', proposition: 'Proposition', corollary: 'Corollary', definition: 'Definition', remark: 'Remark', example: 'Example', claim: 'Claim', conjecture: 'Conjecture', assumption: 'Assumption', fact: 'Fact', observation: 'Observation' }
/** Bodies set upright (amsthm's definition and remark styles); the others are italic. */
const UPRIGHT_THEOREMS = /^(definition|remark|example|note|notation|assumption|problem|exercise|observation|fact)/i
/** Environments that only change how their content is set: the content is ordinary text and is read as such. */
const TRANSPARENT = /^(appendices|sloppypar|spacing|singlespace|doublespace|onehalfspace|onecolumn|multicols|strip|flushleft|raggedright|small|footnotesize|normalsize|large|samepage|minipage)$/
/** Environments that set their content centred or flush right. Around text, lists or a table, the content is ordinary blocks with that alignment. */
const ALIGNED = { center: 'center', flushright: 'right' }

/** \newtheorem{name}[shared counter]{Title}[numbered within] declarations of the paper, plus the usual names. */
export function theoremStyles(preambleSource) {
  const styles = {}
  for (const [name, title] of Object.entries(THEOREM_NAMES)) styles[name] = { title, counter: name, within: null, implied: true }
  // Read as the expression  \\newtheorem(\*)?\s*\{([^}]+)\}\s*(?:\[([^\]]+)\])?\s*\{([^}]*)\}\s*(?:\[([^\]]+)\])?  reads them, with the closing
  // marks looked up: the expression reads on to the end of the text from every declaration whose brace or bracket never closes.
  const source = String(preambleSource ?? '')
  let marks = null
  const closing = (mark, from) => firstFrom((marks ??= {})[mark] ??= placesOf(source, mark), from)
  const spaces = at => { while (at < source.length && /\s/.test(source[at])) at += 1; return at }
  /** [something] at `at`: its content and where it ends, or null. */
  const bracketed = at => { if (source[at] !== '[') return null; const close = closing(']', at + 1); return close > at + 1 ? [source.slice(at + 1, close), close + 1] : null }
  const head = /\\newtheorem(\*)?\s*(?=\{)/g
  for (let match; (match = head.exec(source));) {
    const open = match.index + match[0].length
    const close = closing('}', open + 1)
    if (close <= open + 1) continue
    let at = spaces(close + 1)
    const shared = bracketed(at)
    if (shared) at = spaces(shared[1])
    if (source[at] !== '{') continue
    const end = closing('}', at + 1)
    if (end < 0) continue
    const within = bracketed(spaces(end + 1))
    styles[source.slice(open + 1, close)] = { title: source.slice(at + 1, end), counter: match[1] ? null : shared?.[0] ?? source.slice(open + 1, close), within: within?.[0] ?? null }
    head.lastIndex = within ? within[1] : end + 1
  }
  return styles
}

/* ------------------------------ displays ------------------------------ */

/** `\tag{…}` and `\tag*{…}` of a row: `{ text, bare }` (bare = without parentheses), or null. */
export function readTag(row) {
  const match = row.match(/\\tag(\*?)\s*(?=\{)/)
  const value = match && readGroup(row, match.index + match[0].length)
  return value ? { text: value[0].trim(), bare: match[1] === '*', start: match.index, end: value[1] } : null
}
/** Rows of a multi-line display: split at `\\` outside braces and inner environments. */
export function splitRows(body) {
  const rows = []
  let depth = 0
  let env = 0
  let from = 0
  // The [2pt] after a row's \\, as body.slice(at).match(/^\s*\[[^\]]*\]/) finds it (its length, or 0): the ] is looked up
  // (a display of thousands of `\\[` read its rest for one at every row).
  let brackets = null
  const gapAt = at => {
    let open = at
    while (open < body.length && /\s/.test(body[open])) open += 1
    if (body[open] !== '[') return 0
    const close = firstFrom(brackets ??= placesOf(body, ']'), open + 1)
    return close < 0 ? 0 : close + 1 - at
  }
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i]
    if (char === '%') { while (i < body.length && body[i] !== '\n') i += 1; continue }
    if (char === '{') depth += 1
    else if (char === '}') depth -= 1
    else if (char === '\\') {
      if (body.startsWith('\\begin{', i)) env += 1
      else if (body.startsWith('\\end{', i)) env -= 1
      else if (body[i + 1] === '\\' && depth === 0 && env === 0) {
        rows.push(body.slice(from, i))
        i += 1
        if (body[i + 1] === '*') i += 1
        i += gapAt(i + 1)
        from = i + 1
        continue
      }
      i += 1
    }
  }
  rows.push(body.slice(from))
  while (rows.length > 1 && !withoutLabels(rows[rows.length - 1]).trim()) rows.pop()
  return rows
}

/** `text` less its labels, as text.replace(/\\label\s*\{[^}]*\}/g, '') leaves it, with each closing brace looked up (a row of labels that never close was read to its end for each). */
function withoutLabels(text) {
  const opener = /\\label\s*\{/g
  let closes = null
  let out = ''
  let from = 0
  for (let match; (match = opener.exec(text));) {
    const close = firstFrom(closes ??= placesOf(text, '}'), opener.lastIndex)
    if (close < 0) break
    out += text.slice(from, match.index)
    from = opener.lastIndex = close + 1
  }
  return from ? out + text.slice(from) : text
}

/** The keys of a row's labels, as [...text.matchAll(/\\label\s*\{([^}]+)\}/g)] finds them, with each closing brace looked up. */
function labelKeys(text) {
  const opener = /\\label\s*\{/g
  let closes = null
  const keys = []
  for (let match; (match = opener.exec(text));) {
    const from = opener.lastIndex
    const close = firstFrom(closes ??= placesOf(text, '}'), from)
    if (close < 0) break
    // \label{} names nothing, and is read on from.
    if (close === from) continue
    keys.push(text.slice(from, close).trim())
    opener.lastIndex = close + 1
  }
  return keys
}

/** `text` less its environments, as text.replace(/\\begin\{([a-zA-Z*]+)\}[^]*?\\end\{\1\}/g, '') leaves it: each \begin with the first \end of its name after it, looked up by name (a \begin with no such \end was read on to the end of the text). */
function withoutEnvironments(text) {
  const ends = new Map()
  for (const match of text.matchAll(/\\end\{([a-zA-Z*]+)\}/g)) {
    const list = ends.get(match[1])
    if (list) list.push(match.index); else ends.set(match[1], [match.index])
  }
  if (!ends.size) return text
  const begin = /\\begin\{([a-zA-Z*]+)\}/g
  let out = ''
  let from = 0
  for (let match; (match = begin.exec(text));) {
    const list = ends.get(match[1])
    const end = list ? firstFrom(list, begin.lastIndex) : -1
    if (end < 0) continue
    out += text.slice(from, match.index)
    from = begin.lastIndex = end + match[1].length + 6
  }
  return from ? out + text.slice(from) : text
}

const MULTI = /^(align|flalign|alignat|eqnarray|gather)$/

/**
 * The lines of a displayed formula as TeX numbers them. `source` is the whole
 * environment (or `\[ … \]`), `env` its name without the star, `numbered`
 * whether the environment numbers its lines at all. Returns
 * `[{ tex, words, tag, bare, numbered, labels }]`: `tex` the line (without
 * `\intertext`, with its `\label` and `\tag` still in it), `words` the
 * `\intertext{…}` passages that stand before it, `tag` its `\tag` text (`bare`
 * for `\tag*`), `numbered` whether it takes the next equation number, `labels`
 * the keys of its `\label`s. `align`, `gather` and their kin number every
 * line; `equation`, `multline` and `split` are one equation.
 */
export function equationRows(source, env, numbered = true) {
  let body = String(source ?? '').replace(/^\s*\\begin\{[a-zA-Z*]+\}/, '').replace(/\\end\{[a-zA-Z*]+\}\s*$/, '').replace(/^\s*(\\\[|\$\$)/, '').replace(/(\\\]|\$\$)\s*$/, '')
  body = stripComments(body)
  if (env === 'alignat') body = body.replace(/^\s*\{\d+\}/, '')
  const rows = MULTI.test(env) ? splitRows(body) : [body]
  return rows.map(row => {
    const words = []
    let tex = row
    for (let match; (match = tex.match(/^\s*\\(?:short)?intertext\s*(?=\{)/));) {
      const group = readGroup(tex, match[0].length)
      if (!group) break
      words.push(group[0])
      tex = tex.slice(group[1])
    }
    const tag = readTag(tex)
    return {
      tex, words, tag: tag ? tag.text : null, bare: Boolean(tag?.bare),
      numbered: !tag && numbered && !/\\(nonumber|notag)(?![a-zA-Z])/.test(tex),
      labels: labelKeys(tex),
    }
  })
}

const EQUATION = /^(equation|align|gather|multline|eqnarray|displaymath|flalign|alignat)\*?$/
const SKIP_LINE = /^\\(vspace|vskip|noindent|centering|bibliographystyle|citestyle|smallskip|medskip|bigskip|setlength|setcounter|addtocounter|thispagestyle|pagestyle|pagenumbering|raggedbottom|flushbottom|balance|nocite|input@path|graphicspath|FloatBarrier|linenumbers|small|footnotesize|normalsize|addcontentsline|phantomsection|markboth|markright|listofalgorithms|printindex|makeatletter|makeatother|ctexset|zihao|songti|heiti|kaishu|fangsong|CJKfamily|sloppy|fussy|null|selectlanguage|hypersetup|let|def|newcommand|renewcommand|providecommand)\b/
/** Explicit breaks: \newpage ends the column in two-column text, the others end the page. */
const BREAK = /^\\(newpage|clearpage|cleardoublepage|pagebreak|vfill\s*\\(?:newpage|clearpage|pagebreak)|eject)\b/
const roman = n => ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][n] ?? String(n)

/**
 * Flatten the document into blocks in reading order, following \input.
 * Every block keeps `file`, `start`, `end` (source offsets) and `line`.
 */
export function parseDocument(texts, main, options = {}) {
  const preamble = parsePreamble(texts[main] ?? '')
  const layout = detectLayout(preamble, texts, options)
  const ctx = {
    texts, preamble, layout, blocks: [], labels: {}, footnotes: 0, appendix: false, matter: null, citations: [], nocite: false,
    // `budgetMs`: give up (an Error) once the reading has taken that long. The server asks for it: text made to be slow to
    // read (thousands of displays on one line, of environments that never end) still costs this parser the square of its length.
    deadline: options.budgetMs ? performance.now() + options.budgetMs : 0,
    counters: { part: 0, chapter: 0, section: 0, subsection: 0, subsubsection: 0, figure: 0, table: 0, equation: 0, algorithm: 0 },
    // The printed number of the chapter and section we are in: what counters numbered "within" them start with.
    heads: { chapter: layout.chapters ? '0' : '', section: '' },
    theorems: theoremStyles(Object.entries(texts).filter(([path]) => /\.(tex|sty|cls)$/.test(path)).map(([, text]) => text).join('\n')), theoremCounters: {}, lead: null,
    current: { kind: 'section', number: '' }, seen: new Set(),
  }
  const source = texts[main] ?? ''
  const begin = source.indexOf('\\begin{document}')
  const end = source.indexOf('\\end{document}')
  // A document without a CJK class or package that is written in Chinese, Japanese or Korean all the same.
  if (!layout.cjk) layout.cjk = scriptOf(source.slice(begin >= 0 ? begin : 0)) ?? (Object.keys(texts).length > 1 ? scriptOf(Object.entries(texts).filter(([path]) => /\.tex$/.test(path) && path !== main).map(([, text]) => text).join('\n').slice(0, 60000)) : null)
  parseRegion(ctx, main, begin >= 0 ? begin + '\\begin{document}'.length : 0, end >= 0 ? end : source.length, {})
  return { preamble, layout, blocks: ctx.blocks, labels: ctx.labels, main, citations: ctx.citations, nocite: ctx.nocite }
}

function resolveInput(ctx, name, from) {
  const candidates = [name, `${name}.tex`]
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : ''
  for (const candidate of candidates) {
    if (ctx.texts[candidate] !== undefined) return candidate
    if (ctx.texts[dir + candidate] !== undefined) return dir + candidate
  }
  return null
}

const alpha = n => n > 0 && n <= 26 ? String.fromCharCode(64 + n) : String(n)
const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
/** 4 → IV. */
export function romanNumeral(n) {
  let out = ''
  let left = Math.max(0, Math.floor(n))
  for (const [value, letters] of ROMAN) while (left >= value) { out += letters; left -= value }
  return out
}

/**
 * How a class or a paper prints its section numbers. The document model counts 4.1.2; IEEEtran refers to that section
 * as "IV-A2" and heads it "IV.", "A.", "2)", and a paper may redefine \thesection itself. Returns
 * `{ own, reference(number), heading(number), table(number) }`: a number as a \ref prints it, as it stands at the head
 * of its section, and a table's number (roman in IEEEtran). `own` is false when everything is the usual arabic.
 */
export function sectionForms(preamble, layout, hasChapters = false) {
  const LEVELS = ['section', 'subsection', 'subsubsection']
  const counterForms = { section: '\\arabic{section}', subsection: '\\thesection.\\arabic{subsection}', subsubsection: '\\thesubsection.\\arabic{subsubsection}' }
  const headingForms = {}
  let own = false
  const ieee = layout?.name === 'IEEE' && !hasChapters
  if (ieee) {
    Object.assign(counterForms, { section: '\\Roman{section}', subsection: '\\thesection-\\Alph{subsection}', subsubsection: '\\thesubsection\\arabic{subsubsection}' })
    Object.assign(headingForms, { section: '\\Roman{section}.', subsection: '\\Alph{subsection}.', subsubsection: '\\arabic{subsubsection})' })
    own = true
  }
  if (!hasChapters) {
    const declared = stripComments(preamble?.raw ?? '')
    for (const match of declared.matchAll(/\\(?:renewcommand\*?|def|gdef)\s*(?:\{\s*)?\\the((?:sub){0,2}section)(dis)?\s*(?:\}\s*)?(?=\{)/g)) {
      const body = readGroup(declared, match.index + match[0].length)
      if (!body) continue
      if (match[2]) headingForms[match[1]] = body[0]
      else { counterForms[match[1]] = body[0]; if (layout?.name !== 'IEEE') delete headingForms[match[1]] }
      own = true
    }
  }
  const counterText = (form, value) => form === 'Roman' ? romanNumeral(value) || String(value) : form === 'roman' ? (romanNumeral(value) || String(value)).toLowerCase() : form === 'Alph' ? String.fromCharCode(64 + value) : form === 'alph' ? String.fromCharCode(96 + value) : String(value)
  const counterValue = (template, values, depth = 0) => template
    .replace(/\\(Roman|roman|Alph|alph|arabic)\s*\{((?:sub){0,2}section)\}/g, (whole, form, counter) => counterText(form, values[counter] ?? 0))
    .replace(/\\the((?:sub){0,2}section)(?![a-zA-Z])\s*/g, (whole, counter) => depth < 3 ? counterValue(counterForms[counter], values, depth + 1) : '')
    .replace(/\\(?:quad|qquad|enspace|,|;| )/g, ' ').replace(/\\[a-zA-Z]+\s*|[{}$]/g, '').trim()
  const shown = (number, heading) => {
    const parts = String(number ?? '').split('.')
    if (!own || parts.length > 3 || !parts.every(part => /^\d+$/.test(part))) return number
    const level = LEVELS[parts.length - 1]
    return counterValue((heading && headingForms[level]) || counterForms[level], Object.fromEntries(LEVELS.map((name, index) => [name, Number(parts[index] ?? 0)])))
  }
  return {
    own, ieee,
    reference: number => shown(number, false),
    heading: number => shown(number, true),
    // IEEEtran numbers its tables in roman, in the caption and in references to it.
    table: number => ieee && /^\d+$/.test(String(number)) ? romanNumeral(Number(number)) : number,
  }
}

/** Counters that start again with `parent` (a chapter or a section). */
function resetWithin(ctx, parent) {
  for (const [name, within] of Object.entries(ctx.layout.within ?? {})) if (within === parent && name in ctx.counters) ctx.counters[name] = 0
}

function sectionNumber(ctx, level) {
  const c = ctx.counters
  if (level === 'section') { c.section += 1; c.subsection = 0; c.subsubsection = 0 }
  else if (level === 'subsection') { c.subsection += 1; c.subsubsection = 0 }
  else c.subsubsection += 1
  // In a class with chapters the section number starts with the chapter's; in an article the appendix letters the sections.
  const head = ctx.layout.chapters ? `${ctx.heads.chapter}.${c.section}` : ctx.appendix ? alpha(c.section) : String(c.section)
  if (level === 'section') { ctx.heads.section = head; resetWithin(ctx, 'section') }
  return level === 'section' ? head : level === 'subsection' ? `${head}.${c.subsection}` : `${head}.${c.subsection}.${c.subsubsection}`
}

/** Step a figure, table, equation or algorithm counter: "3" in an article, "2.3" within chapter 2, "A.1" in an appendix. */
function stepCounter(ctx, name) {
  ctx.counters[name] += 1
  const within = ctx.layout.within?.[name]
  const head = within ? ctx.heads[within] : ''
  return head ? `${head}.${ctx.counters[name]}` : ctx.counters[name]
}

/** Keys of the citation commands in a stretch of source, in order (for numbering and for the reference list). */
function collectCitations(ctx, source) {
  if (!source.includes('cite')) return
  // Where the further [note]{keys} groups of a multi-cite command end — what  ^(?:\s*(?:\[[^\]]*\]\s*)*\{[^{}]*\})*  takes from `at` —
  // with the closing marks looked up (the expression reads on to the end of the text from every [ that never closes).
  let marks = null
  const mark = (char, from) => firstFrom((marks ??= {})[char] ??= placesOf(source, char), from)
  const moreGroups = at => {
    for (let end = at; ;) {
      let next = end
      const spaces = () => { while (next < source.length && /\s/.test(source[next])) next += 1 }
      spaces()
      while (source[next] === '[') { const close = mark(']', next + 1); if (close < 0) return end; next = close + 1; spaces() }
      if (source[next] !== '{') return end
      const close = mark('}', next + 1)
      const inner = mark('{', next + 1)
      if (close < 0 || (inner >= 0 && inner < close)) return end
      end = close + 1
    }
  }
  // The keys met so far, to tell a new one without going through the list (a paper of a hundred thousand keys did so for each).
  const seen = ctx.cited ??= new Set(ctx.citations)
  // \cite[…][…]{keys}, read by shared/texscan.js: the expression \\([a-zA-Z]*[cC]ite[a-zA-Z]*)\*?\s*((?:\[[^\]]*\]\s*)*)\{([^{}]*)\} costs the square of a text of unclosed commands.
  for (const command of commandsIn(source, /\\([a-zA-Z]*[cC]ite[a-zA-Z]*)\*?\s*(?=[[{])/g, { spaced: true, plain: true })) {
    const match = { 1: command.match[1], 3: command.argument, 0: { length: command.end - command.index }, index: command.index }
    if (!CITE.test(match[1])) continue
    let keys = match[3]
    // Multi-cite commands carry several {key} groups.
    if (MULTI_CITE.test(match[1])) { const rest = source.slice(match.index + match[0].length, moreGroups(match.index + match[0].length)); keys += `,${[...rest.matchAll(/\{([^{}]*)\}/g)].map(group => group[1]).join(',')}` }
    for (const key of keys.split(',').map(item => item.trim()).filter(Boolean)) {
      if (key === '*') ctx.nocite = true
      else if (!seen.has(key)) { seen.add(key); ctx.citations.push(key) }
    }
  }
}

/**
 * Where a displayed formula opens in a line that starts with something else: the offset of its `\[`, `$$` or
 * `\begin{equation}` (and kin), or -1. Not inside a comment or an inline formula, and `\\[2pt]` is a line break.
 */
/** How deep environments are read into one another: TeX's grouping levels. */
export const MAX_NESTING = 255
const DISPLAY_BEGIN = /^\\begin\{(?:equation|align|gather|multline|eqnarray|displaymath|flalign|alignat|subequations)\*?\}/
function displayOpening(line, open = 0, pause = null) {
  let math = false
  let text = false
  let depth = open   // inside the braces of a command (a footnote, a definition) a display is that command's business
  for (let i = 0; i < line.length; i += 1) {
    // `pause`: the reading is handed back as it stands, at a place (`at`) or once something printed (`text`), to be taken
    // up from what an earlier reading of the same line found (parseRegion's firstOpening).
    if (pause && (i === pause.at || (pause.text && text))) return { at: i, math, text, depth }
    const c = line[i]
    if (c === '%') return -1
    if (c === '{') { depth += 1; continue }
    if (c === '}') { depth = Math.max(0, depth - 1); continue }
    if (depth) { if (c === '\\') i += 1; continue }
    if (c === '\\') {
      const next = line[i + 1]
      if (next === '[' && !math) { if (text) return i; return -1 }
      if (!math && text && DISPLAY_BEGIN.test(line.slice(i))) return i
      // A control word or symbol: its letters are not text of their own, but they do print (\noindent aside).
      const word = line.slice(i + 1).match(/^[a-zA-Z@]+/)?.[0]
      if (!(word && /^(noindent|centering|indent|par|small|footnotesize|normalsize|large|bigskip|medskip|smallskip)$/.test(word))) text = true
      i += word ? word.length : 1
      continue
    }
    if (c === '$') {
      if (line[i + 1] === '$' && !math) { if (text) return i; return -1 }
      math = !math
      text = true
      continue
    }
    if (!/\s/.test(c)) text = true
  }
  return -1
}
/** Whether what follows a display on its closing line is text to go on with (not just a brace or a comment). */
function wordsAfter(rest) {
  // As  /[^\s{}]/.test(stripComment(rest).replace(/\\label\{[^}]*\}/g, ''))  — read only as far as the answer: a long line of displays asked this of its whole rest after each one.
  for (let i = 0; i < rest.length; i += 1) {
    const c = rest[i]
    if (c === '%') return false
    if (c === '{' || c === '}' || /\s/.test(c)) continue
    if (c !== '\\' || !rest.startsWith('\\label{', i)) return true
    // A \label{…} that closes before any comment starts is skipped; one that does not is words.
    let close = -1
    for (let j = i + 7, escaped = false; j < rest.length; j += 1) {
      if (rest[j] === '}') { close = j; break }
      if (rest[j] === '%' && !escaped) return true
      escaped = rest[j] === '\\' && !escaped
    }
    if (close < 0) return true
    i = close
  }
  return false
}

/**
 * Text that goes on after a display, a list or another environment without a blank
 * line is the same paragraph to TeX (or, after a list-like environment, one that
 * \@endparenv does not indent): it must not be indented as a new one.
 * A float in the middle of a paragraph does not end it either.
 */
function continuesParagraph(ctx, source, block) {
  const previous = ctx.blocks[ctx.blocks.length - 1]
  if (!previous || previous.file !== block.file || !(previous.end <= block.start)) return false
  const blank = text => /\n[ \t]*\n|\\par\b/.test(text)
  const gap = stripComments(source.slice(previous.end, block.start))
  if (blank(gap)) return false
  const closed = /\\end\{[a-zA-Z*]+\}/.test(gap)
  if (gap.replace(/\\end\{[a-zA-Z*]+\}/g, '').replace(/\\label\{[^}]*\}/g, '').trim()) return false
  if (previous.type === 'equation' || previous.type === 'list' || previous.type === 'raw' || (previous.type === 'table' && previous.bare)) return true
  if (previous.type === 'figure' || previous.type === 'table' || previous.type === 'algorithm') {
    // A float between two lines of text: the paragraph before it must run into it as well.
    const before = ctx.blocks[ctx.blocks.length - 2]
    return Boolean(before && before.type === 'para' && before.file === block.file && before.end <= previous.start && !blank(stripComments(source.slice(before.end, previous.start))))
  }
  // The end of a quotation, a centred block, a theorem: what was last inside it is the block before.
  return closed && previous.type !== 'heading' && previous.type !== 'title' && previous.type !== 'abstracthead'
}

/**
 * Where each \begin{name} of a file ends: the place of the \end{name} that closes it and the place after that, by
 * the place of the \begin — environments of one name nest, and an \end with nothing open closes nothing. Found for
 * the whole file in one reading, as counting \begin and \end of that name from the \begin on finds it.
 */
function environmentEnds(ctx, file) {
  const kept = (ctx.environments ??= {})[file]
  if (kept) return kept
  const ends = new Map()
  const open = new Map()
  for (const match of ctx.texts[file].matchAll(/\\(begin|end)\{([a-zA-Z*]+)\}/g)) {
    let stack = open.get(match[2])
    if (!stack) open.set(match[2], stack = [])
    if (match[1] === 'begin') stack.push(match.index)
    else if (stack.length) ends.set(stack.pop(), [match.index, match.index + match[0].length])
  }
  return (ctx.environments[file] = ends)
}

// A text less its commands and the { … } groups that follow each (the expression \\[a-zA-Z]+(\{[^}]*\})* replaced by nothing), with the closing braces looked up.
function withoutCommands(text) {
  let closes = null
  const command = /\\[a-zA-Z]+/g
  let out = ''
  let from = 0
  for (let match; (match = command.exec(text));) {
    let end = match.index + match[0].length
    while (text[end] === '{') { const close = firstFrom(closes ??= placesOf(text, '}'), end + 1); if (close < 0) break; end = close + 1 }
    out += text.slice(from, match.index)
    from = command.lastIndex = end
  }
  return out + text.slice(from)
}

function parseRegion(ctx, file, from, to, flags) {
  const source = ctx.texts[file]
  // The line of a place: one more than the line breaks before it, which are listed once per file (the text before every block was split again).
  const breaks = (ctx.breaks ??= {})[file] ??= placesOf(source, '\n')
  const lineAt = offset => {
    let low = 0
    let high = breaks.length
    while (low < high) { const middle = (low + high) >> 1; if (breaks[middle] < offset) low = middle + 1; else high = middle }
    return low + 1
  }
  const push = block => {
    block.file = file
    block.line = lineAt(block.start)
    Object.assign(block, flags)
    // The first block of a theorem or proof carries its heading ("Theorem 2 (name).").
    if (ctx.lead) { block.lead = ctx.lead; ctx.lead = null }
    if (block.type === 'para' && !block.fixed && continuesParagraph(ctx, source, block)) block.continues = true
    collectCitations(ctx, stripComments(source.slice(block.start, block.end)))
    for (const match of labelsIn(source.slice(block.start, block.end))) {
      if (block.number !== undefined && block.number !== null) ctx.labels[match[1]] = { number: String(block.number), kind: block.kind ?? block.type }
      else ctx.labels[match[1]] ??= { ...ctx.current }
    }
    ctx.blocks.push(block)
    return block
  }
  /**
   * A displayed formula. Every line TeX numbers gets its number here — one per line in `align` and `gather`, lettered
   * inside `subequations`, the `\tag` where there is one — and the labels of a line answer to that line's number.
   * `rows`: `[{ tex, words, number, tag, bare }]` (see equationRows); `number` is that of the first numbered line.
   */
  const pushEquation = (start, end, body, env, numbering) => {
    const rows = equationRows(body, env, numbering)
    for (const row of rows) {
      row.number = row.tag ?? (row.numbered ? (ctx.sub ? `${ctx.sub.parent}${String.fromCharCode(97 + ctx.sub.count++)}` : stepCounter(ctx, 'equation')) : null)
    }
    const first = rows.find(row => row.number !== null)
    const block = push({ type: 'equation', kind: 'equation', start, end, source: body, env, number: first ? first.number : null, rows: rows.map(row => ({ tex: row.tex, words: row.words, number: row.number, ...(row.tag !== null ? { tag: true, bare: row.bare } : {}) })) })
    for (const row of rows) if (row.number !== null) for (const key of row.labels) ctx.labels[key] = { number: String(row.number), kind: 'equation' }
    return block
  }
  let paraStart = -1
  let paraEnd = -1
  let paraText = ''
  // Braces the paragraph has opened and not closed, kept as its lines come (counted over the whole paragraph again at
  // every line, a paragraph of thousands of lines cost the square of its length). A character after a backslash does not count.
  let paraOpen = 0
  const bracesOf = text => { let depth = 0; for (const char of text.replace(/\\./g, '')) depth += char === '{' ? 1 : char === '}' ? -1 : 0; return depth }
  const flush = () => {
    if (paraStart >= 0 && paraText.trim()) push({ type: 'para', start: paraStart, end: paraEnd, source: paraText.trim() })
    paraStart = -1
    paraText = ''
    paraOpen = 0
  }
  // A line that holds many displays is read in as many goes, each from where the last display closed to the line's
  // end. Where its comment starts is found at the first go and looked up at the others (each go read the whole rest
  // of the line for it: a line of thousands of displays cost the square of its length).
  // (Kept for the file, not for this region: environments nested on one line each read the same line on.)
  const restOfLine = (start, end, rawLine) => {
    const known = (ctx.lineRead ??= {})[file]
    if (known && start > known.from && end <= known.end && known.comment >= start) {
      // Read from here the comment starts at the same place, unless this character stands after a backslash that the first reading took with it.
      let slashes = 0
      for (let at = start - 1; at >= known.from && source[at] === '\\'; at -= 1) slashes += 1
      return slashes % 2 ? stripComment(rawLine).trim() : source.slice(start, Math.min(known.comment, end)).trim()
    }
    const stripped = stripComment(rawLine)
    ctx.lineRead[file] = { end, from: start, comment: start + stripped.length }
    return stripped.trim()
  }
  // readGroup(source, at) for a file asked at many places: read for as far as a title goes, and looked up in the file's
  // braces (braceIndex) where it has not closed by then (a heading whose brace never closes read the file to its end:
  // thousands of them, each on its line, cost the square of the file's length).
  const groupAt = at => {
    if (source[at] !== '{') return null
    const limit = Math.min(source.length, at + 2000)
    let depth = 0
    for (let j = at; j < limit; j += 1) {
      const c = source[j]
      if (c === '\\') { j += 1; continue }
      if (c === '{') depth += 1
      else if (c === '}') { depth -= 1; if (depth === 0) return [source.slice(at + 1, j), j + 1] }
    }
    return limit === source.length ? null : ((ctx.braces ??= {})[file] ??= braceIndex(source)).group(at)
  }
  // Where a mark of the file next stands (the closing of a display), from a list made once per file and mark.
  const nextMark = (mark, at) => firstFrom(((ctx.marks ??= {})[file] ??= {})[mark] ??= placesOf(source, mark), at)
  const noteAt = (at, end) => {
    let open = at
    while (open < end && /\s/.test(source[open])) open += 1
    if (open >= end || source[open] !== '[') return null
    const shut = nextMark(']', open + 1)
    return shut >= 0 && shut < end ? [source.slice(at, shut + 1), source.slice(open + 1, shut)] : null
  }
  // displayOpening answers with the place of a \[, a $$ or a \begin{equation} (and kin), or with none: where a stretch
  // holds none of the three, it is not read for one (every environment nested on one line read the rest of that line).
  const displayBegins = () => ((ctx.displays ??= {})[file] ??= [...source.matchAll(/\\begin\{(?:equation|align|gather|multline|eqnarray|displaymath|flalign|alignat|subequations)\*?\}/g)].map(match => match.index))
  const within = (at, end) => at >= 0 && at < end
  const mayOpenDisplay = (start, end) => within(nextMark('\\[', start), end) || within(nextMark('$$', start), end) || within(firstFrom(displayBegins(), start), end)
  // Environments opened one in another on one line each read that line on for a display, from their own first
  // character: hundreds of them before a long line cost their number times its length. The reading of the outer one is
  // handed on instead (`handOn`): from the first character of the inner one it went on with something printed, in no
  // formula and no braces, and found a display at `result` or none up to `end`. The inner reading differs from that
  // only until something prints, so it is read that far and the rest is taken from the outer one (`firstOpening`).
  const firstOpening = (start, end, rawLine, opened) => {
    const known = (ctx.opened ??= {})[file]
    if (known && known.at === start && start === from && !opened && end <= known.end) {
      const state = displayOpening(rawLine, 0, { text: true })
      if (typeof state === 'number') return state
      if (known.result < 0) return -1
      if (known.result >= start + state.at) {
        const at = known.result
        if (at >= end) return -1
        // A display whose opening the end of this region cuts is none.
        return (source[at] === '$' || source[at + 1] === '[' ? at + 2 <= end : DISPLAY_BEGIN.test(source.slice(at, end))) ? at - start : -1
      }
    }
    return displayOpening(rawLine, opened)
  }
  const handOn = (inner, start, end, opening, opened) => {
    if (inner >= end || (opening > 0 && inner > start + opening)) return
    const state = displayOpening(source.slice(start, end), opened, { at: inner - start })
    if (typeof state === 'object' && !state.math && state.text && !state.depth) (ctx.opened ??= {})[file] = { at: inner, end, result: opening > 0 ? start + opening : -1 }
  }
  let cursor = from
  while (cursor < to) {
    if (ctx.deadline && performance.now() > ctx.deadline) throw new Error('parseDocument: out of time')
    let lineEnd = firstFrom(breaks, cursor)
    if (lineEnd < 0 || lineEnd > to) lineEnd = to
    let rawLine = source.slice(cursor, lineEnd)
    const lineStart = cursor
    cursor = lineEnd + 1
    // A display that opens in the middle of a line ("so that \[ a = b \]"): the line ends in front of it, and the display is read next.
    // (Braces the paragraph opened on an earlier line and has not closed — a footnote over several lines — still count.)
    const opened = paraStart >= 0 ? Math.max(0, paraOpen) : 0
    const fullEnd = lineEnd
    const scanned = mayOpenDisplay(lineStart, lineEnd)
    const opening = scanned ? firstOpening(lineStart, lineEnd, rawLine, opened) : -1
    // What this line's reading found is handed on to an environment that opens on it and is read as a region of its own.
    const nested = inner => { if (scanned) handOn(inner, lineStart, fullEnd, opening, opened); return inner }
    if (opening > 0) { lineEnd = lineStart + opening; rawLine = rawLine.slice(0, opening); cursor = lineEnd }
    const line = restOfLine(lineStart, lineEnd, rawLine)
    if (!line) { if (!rawLine.trim() || paraStart < 0) flush(); continue }

    const env = line.match(/^\\begin\{([a-zA-Z*]+)\}/)
    if (env) {
      flush()
      const name = env[1]
      // Find the matching \end, counting nested environments of the same name.
      let depth = 0
      let scan = lineStart
      let close = -1
      if (name.indexOf('*') === name.lastIndexOf('*')) {
        // Looked up in the file's list of environments (environmentEnds): read for from here, an environment that never ends cost the rest of the file.
        const end = environmentEnds(ctx, file).get(lineStart + rawLine.length - rawLine.trimStart().length)
        if (end && end[0] < to) close = end[1]
      } else {
        const pattern = new RegExp(`\\\\(begin|end)\\{${name.replace('*', '\\*')}\\}`, 'g')
        pattern.lastIndex = scan
        for (let match; (match = pattern.exec(source)) && match.index < to;) {
          depth += match[1] === 'begin' ? 1 : -1
          if (depth === 0) { close = match.index + match[0].length; break }
        }
      }
      if (close < 0) close = to
      let blockEnd = firstFrom(breaks, close)
      if (blockEnd < 0 || blockEnd > to) blockEnd = to
      const body = source.slice(lineStart, close)
      const base = name.replace('*', '')
      // thm-restate: \begin{restatable}[note]{theorem}{name} is a theorem of that kind.
      const restated = base === 'restatable' ? source.slice(lineStart, close).match(/^\\begin\{restatable\}\s*(?:(\[[^\]]*\])\s*)?\{([a-zA-Z]+)\}\s*\{[^}]*\}/) : null
      const keywords = /^(IEEEkeywords|keywords|keyword)$/.test(base) ? { title: base === 'IEEEkeywords' ? 'Index Terms' : 'Keywords', counter: null, upright: true, dash: true } : null
      const theorem = keywords ?? (/proof$/i.test(base) ? { title: 'Proof', counter: null, proof: true } : restated ? ctx.theorems[restated[2]] ?? { title: restated[2][0].toUpperCase() + restated[2].slice(1), counter: restated[2] } : ctx.theorems[base])
      // Environments are read into one another MAX_NESTING deep (TeX's own limit on its grouping levels: what nests deeper
      // does not compile). A deeper one is kept as source, like an environment the page does not know: the parser reads a
      // file of any nesting without running out of stack, and no text is read once per level more than that many times.
      const deep = (ctx.depth ?? 0) >= MAX_NESTING
      if (base === 'comment') {
        // comment environment: nothing is typeset
      } else if (!deep && ALIGNED[base] && !/\\includegraphics|\\begin\{(?!tabular|itemize|enumerate|description)/.test(source.slice(lineStart + rawLine.indexOf(env[0]) + env[0].length, close))) {
        // A name on a CV, a letterhead, a title set by hand: paragraphs (and tables) that are edited in place like any other.
        ctx.depth = (ctx.depth ?? 0) + 1
        parseRegion(ctx, file, nested(lineStart + rawLine.indexOf(env[0]) + env[0].length), close - `\\end{${name}}`.length, { ...flags, align: ALIGNED[base] })
        ctx.depth -= 1
      } else if (!deep && TRANSPARENT.test(base) && !/\\begin\{(tabular|tikzpicture)/.test(body.slice(0, 200))) {
        let inner = lineStart + rawLine.indexOf(env[0]) + env[0].length
        // Skip the environment's own arguments ({0.5\linewidth}, [t], {2}).
        for (let argument; (argument = source.slice(inner, close).match(/^\s*(\[[^\]\n]*\]|\{[^{}\n]*\})/));) inner += argument[0].length
        ctx.depth = (ctx.depth ?? 0) + 1
        parseRegion(ctx, file, nested(inner), close - `\\end{${name}}`.length, flags)
        ctx.depth -= 1
      } else if (!deep && theorem) {
        let inner = lineStart + rawLine.indexOf(env[0]) + env[0].length
        // The [note] after the opening, as source.slice(inner, close).match(/^\s*\[([^\]]*)\]/) finds it, its ] looked up (theorems nested in one another, each with a [ that never closes, each read all the rest for one).
        const note = noteAt(inner, close)
        if (note) inner += note[0].length
        if (restated) inner = lineStart + rawLine.indexOf(env[0]) + restated[0].length
        let number = null
        if (theorem.counter && !name.endsWith('*')) {
          const within = theorem.within ?? ctx.theorems[theorem.counter]?.within ?? null
          const scope = within ? (ctx.heads[within] || String(ctx.counters[within] ?? '')) : ''
          const counter = ctx.theoremCounters[theorem.counter] ??= { value: 0, scope }
          if (counter.scope !== scope) { counter.value = 0; counter.scope = scope }
          counter.value += 1
          number = within && scope ? `${scope}.${counter.value}` : String(counter.value)
        }
        const before = ctx.blocks.length
        const outer = ctx.current
        if (number) ctx.current = { kind: 'theorem', number }
        ctx.lead = { title: theorem.title, number, note: restated ? (restated[1] ? restated[1].slice(1, -1) : null) : note ? note[1] : null, proof: Boolean(theorem.proof), dash: Boolean(theorem.dash) }
        ctx.depth = (ctx.depth ?? 0) + 1
        parseRegion(ctx, file, nested(inner), close - `\\end{${name}}`.length, { ...flags, ...(theorem.proof || theorem.upright || UPRIGHT_THEOREMS.test(restated ? restated[2] : base) ? {} : { italic: true }) })
        ctx.depth -= 1
        ctx.current = outer
        if (ctx.lead) { push({ type: 'para', start: lineStart, end: lineStart + env[0].length, source: '', lead: ctx.lead, fixed: true }); ctx.lead = null }
        if (theorem.proof && ctx.blocks.length > before) ctx.blocks[ctx.blocks.length - 1].qed = true
        void before
      } else if (!deep && base === 'titlepage') {
        // A title page the author laid out by hand: its content is ordinary text on a page of its own.
        push({ type: 'break', kind: 'page', start: lineStart, end: lineStart + env[0].length })
        ctx.depth = (ctx.depth ?? 0) + 1
        parseRegion(ctx, file, nested(lineStart + (rawLine.indexOf(env[0]) + env[0].length)), close - `\\end{${name}}`.length, { ...flags, titlepage: true, ...(/\\centering\b|\\begin\{center\}/.test(body) ? { centered: true } : {}) })
        ctx.depth -= 1
        push({ type: 'break', kind: 'page', start: close - `\\end{${name}}`.length, end: close })
      } else if (!deep && base === 'abstract') {
        push({ type: 'abstracthead', start: lineStart, end: lineStart + env[0].length })
        ctx.depth = (ctx.depth ?? 0) + 1
        parseRegion(ctx, file, nested(lineStart + (rawLine.indexOf(env[0]) + env[0].length)), close - `\\end{${name}}`.length, { ...flags, abstract: true })
        ctx.depth -= 1
      } else if (base === 'figure' || base === 'table' || base === 'algorithm') {
        const caption = floatCaption(body)
        push({
          type: base, kind: base, start: lineStart, end: close, source: body, wide: name.endsWith('*'), number: stepCounter(ctx, base),
          // `short`: \caption[short]{long} — what the list of figures or tables prints.
          caption: caption && { source: caption.value, start: lineStart + caption.start, end: lineStart + caption.end, ...(/^\\caption\*?\s*\[/.test(body.slice(caption.commandStart, caption.start)) ? { short: body.slice(caption.commandStart, caption.start).match(/\[([^\]]*)\]/)?.[1] ?? '' } : {}) },
          captionFirst: caption ? caption.commandStart < (body.search(/\\begin\{(tabular|tikzpicture|algorithmic)|\\includegraphics/) >>> 0) : false,
        })
      } else if (!deep && base === 'subequations') {
        // The displays of the group share one number and letter their lines: (2a), (2b). A \label of the group itself names the number.
        const parent = String(stepCounter(ctx, 'equation'))
        const [outerGroup, outerCurrent] = [ctx.sub, ctx.current]
        ctx.sub = { parent, count: 0 }
        ctx.current = { kind: 'equation', number: parent }
        const innerStart = lineStart + rawLine.indexOf(env[0]) + env[0].length
        const innerEnd = close - `\\end{${name}}`.length
        ctx.depth = (ctx.depth ?? 0) + 1
        parseRegion(ctx, file, nested(innerStart), innerEnd, flags)
        ctx.depth -= 1
        // (Groups nested in one another each read what they hold: the time allowed is looked at between two of them.)
        if (ctx.deadline && performance.now() > ctx.deadline) throw new Error('parseDocument: out of time')
        // A group that holds no \label has no label of its own to name, unless taking an environment out puts one together
        // (\la\begin{x}…\end{x}bel{key}: its end then stands right after an \end{…}). Both are looked up, not read for
        // (groups nested in one another each read all they hold for a label).
        const joined = (ctx.joined ??= {})[file] ??= [...source.matchAll(/\\end\{[a-zA-Z*]+\}(?:label|abel|bel|el|l)\{/g)].map(match => match.index)
        const bare = !within(nextMark('\\label', innerStart), innerEnd) && !within(firstFrom(joined, innerStart), innerEnd)
        if (!bare) for (const match of labelsIn(withoutEnvironments(stripComments(source.slice(innerStart, innerEnd))))) ctx.labels[match[1]] = { kind: 'equation', number: parent }
        ctx.sub = outerGroup
        ctx.current = outerCurrent
      } else if (EQUATION.test(name)) {
        pushEquation(lineStart, close, body, base, !name.endsWith('*') && base !== 'displaymath')
      } else if (base === 'itemize' || base === 'enumerate' || base === 'description') {
        push({ type: 'list', start: lineStart, end: close, source: body, ordered: base === 'enumerate', items: listItems(source, lineStart, close, base) })
      } else if (/^tabular|^array$/.test(base)) {
        push({ type: 'table', kind: 'tabular', start: lineStart, end: close, source: body, bare: true })
      } else if (base === 'thebibliography') {
        push({ type: 'raw', start: lineStart, end: close, source: body, env: base })
      } else {
        push({ type: 'raw', start: lineStart, end: close, source: body, env: base })
      }
      // Words after a display on its closing line ("\end{equation} where $x$ …") are read next: they go on with the paragraph.
      cursor = (EQUATION.test(name) || base === 'subequations') && wordsAfter(source.slice(close, blockEnd)) ? close : blockEnd + 1
      continue
    }

    if (line.startsWith('\\[') || line.startsWith('$$')) {
      flush()
      const closeToken = line.startsWith('\\[') ? '\\]' : '$$'
      const open = source.indexOf(closeToken === '\\]' ? '\\[' : '$$', lineStart)
      let close = nextMark(closeToken, open + 2)
      close = close < 0 || close > to ? to : close + 2
      pushEquation(open, close, source.slice(open, close), 'display', false)
      const rest = firstFrom(breaks, close)
      const lineClose = rest < 0 || rest > to ? to : rest
      cursor = wordsAfter(source.slice(close, lineClose)) ? close : lineClose + 1
      continue
    }

    const heading = line.match(/^\\(part|chapter|section|subsection|subsubsection)(\*?)\s*(?:\[[^\]]*\]\s*)?\{/)
    if (heading) {
      flush()
      const at = lineStart + rawLine.indexOf(heading[0])
      const group = groupAt(at + heading[0].length - 1)
      const depth = { part: -1, chapter: 0, section: 1, subsection: 2, subsubsection: 3 }[heading[1]]
      const names = ctx.layout.names ?? {}
      let number = null
      let prefix = null
      if (heading[1] === 'chapter' || heading[1] === 'part') {
        // Chapters are numbered in the main matter only; an appendix letters them. \chapter* and front/back matter leave the counters alone.
        const numbered = !heading[2] && depth <= ctx.layout.secnum && ctx.matter !== 'front' && ctx.matter !== 'back'
        if (numbered) {
          const counter = heading[1]
          ctx.counters[counter] += 1
          const value = ctx.counters[counter]
          if (counter === 'chapter') {
            number = ctx.appendix ? alpha(value) : String(value)
            ctx.heads.chapter = number
            ctx.heads.section = ''
            ctx.counters.section = 0; ctx.counters.subsection = 0; ctx.counters.subsubsection = 0
            resetWithin(ctx, 'chapter')
            const name = ctx.appendix ? names.appendix : names.chapter
            // ctex writes 第一章; an appendix is 附录 A there as elsewhere.
            prefix = Array.isArray(name) ? `${name[0]}${chineseNumber(value)}${name[1]}` : `${name ?? 'Chapter'} ${number}`
          } else {
            number = romanNumeral(value)
            prefix = Array.isArray(names.part) ? `${names.part[0]}${chineseNumber(value)}${names.part[1]}` : `${names.part ?? 'Part'} ${number}`
          }
          ctx.current = { kind: counter, number }
        }
      } else {
        const numbered = !heading[2] && depth <= ctx.layout.secnum
        number = numbered ? sectionNumber(ctx, heading[1]) : null
        if (numbered) ctx.current = { kind: 'section', number }
      }
      const end = group ? group[1] : lineEnd
      push({ type: 'heading', level: heading[1], start: at, end, number, text: { source: group?.[0] ?? '', start: at + heading[0].length, end: end - 1 }, ...(prefix ? { prefix } : {}), ...(heading[2] ? { starred: true } : {}), ...(ctx.matter ? { matter: ctx.matter } : {}), ...(ctx.appendix ? { appendix: true } : {}) })
      const trailing = source.slice(end, lineEnd)
      for (const match of labelsIn(trailing)) ctx.labels[match[1]] = { ...ctx.current }
      const rest = stripComment(trailing).replace(/\\label\{[^}]*\}/g, '').trim()
      if (rest) { paraStart = end; paraEnd = lineEnd; paraText = rest; paraOpen = bracesOf(rest) }
      continue
    }

    const include = line.match(/^\\(input|include|subfile)\s*\{([^}]+)\}/)
    if (include) {
      flush()
      const target = resolveInput(ctx, include[2].trim(), file)
      if (target && !ctx.seen.has(target)) {
        // \include starts a new page before the file and after it; \input does not.
        const pages = include[1] === 'include'
        if (pages) push({ type: 'break', kind: 'page', start: lineStart, end: lineEnd })
        ctx.seen.add(target)
        parseRegion(ctx, target, 0, ctx.texts[target].length, flags)
        ctx.seen.delete(target)
        if (pages) push({ type: 'break', kind: 'page', start: lineStart, end: lineEnd })
      } else push({ type: 'missing', start: lineStart, end: lineEnd, source: include[2] })
      continue
    }
    if (/^\\maketitle\b/.test(line)) { flush(); push({ type: 'title', start: lineStart, end: lineEnd, wide: true, ...(ctx.layout.titlepage ? { page: true } : {}) }); continue }
    if (/^\\appendix\b/.test(line)) { flush(); ctx.appendix = true; ctx.counters.section = 0; if (ctx.layout.chapters) ctx.counters.chapter = 0; continue }
    // \frontmatter, \mainmatter, \backmatter: which part of a book we are in (page numbers, numbered chapters). They start a new page.
    const matter = line.match(/^\\(front|main|back)matter\b/)
    if (matter) { flush(); ctx.matter = matter[1]; if (matter[1] === 'main') { ctx.counters.chapter = 0; ctx.appendix = false } push({ type: 'matter', value: matter[1], start: lineStart, end: lineEnd }); continue }
    // \thispagestyle{empty}: the page this stands on carries no number (a cover).
    const pageStyle = line.match(/^\\thispagestyle\s*\{(\w+)\}\s*$/)
    if (pageStyle && paraStart < 0) { push({ type: 'pagestyle', value: pageStyle[1], start: lineStart, end: lineEnd }); continue }
    // placeins: the floats that wait are put out before what follows.
    if (/^\\FloatBarrier\b/.test(line) && paraStart < 0) { push({ type: 'break', kind: 'barrier', start: lineStart, end: lineEnd }); continue }
    if (BREAK.test(line) && paraStart < 0) { push({ type: 'break', kind: /^\\newpage|^\\pagebreak/.test(line) ? 'column' : 'page', start: lineStart, end: lineEnd }); continue }
    const contents = line.match(/^\\(tableofcontents|listoffigures|listoftables)\b/)
    if (contents && paraStart < 0) { push({ type: 'toc', kind: { tableofcontents: 'toc', listoffigures: 'lof', listoftables: 'lot' }[contents[1]], start: lineStart, end: lineEnd, ...(ctx.matter ? { matter: ctx.matter } : {}) }); continue }
    const bibliography = line.match(/^\\(bibliography|printbibliography)\b\s*(?:\[([^\]]*)\])?\s*(?:\{([^}]*)\})?/)
    if (bibliography && !line.startsWith('\\bibliographystyle')) {
      flush()
      const options = bibliography[2] ?? ''
      // \printbibliography[title={Works cited}], [heading=none]: the heading biblatex is asked for.
      const title = options.match(/title\s*=\s*(?:\{([^}]*)\}|([^,\]]*))/)
      push({ type: 'bibliography', start: lineStart, end: lineEnd, files: (bibliography[3] ?? '').split(',').map(name => name.trim()).filter(Boolean), ...(title ? { title: (title[1] ?? title[2]).trim() } : {}), ...(/heading\s*=\s*none/.test(options) ? { noHeading: true } : {}), ...(ctx.matter ? { matter: ctx.matter } : {}) })
      continue
    }
    if (/^\\label\{[^}]*\}$/.test(line)) { const key = line.slice(7, -1); ctx.labels[key] = { ...ctx.current }; if (paraStart < 0) continue }
    // A line that only sets layout is not text. \noindent, \centering and the size switches take no argument, so what follows them on
    // the line is judged on its own: "\noindent{\large \textbf{Name}} \hfill 2026" is a paragraph, however short its words are.
    // \nocite on a line of its own draws nothing there, but what it names goes into the reference list (\nocite{*}: every entry).
    if (/^\\nocite\b/.test(line)) collectCitations(ctx, line)
    const afterSwitch = line.replace(/^(?:\\(?:noindent|centering|small|footnotesize|normalsize)\b\s*)+/, '')
    const layoutOnly = text => SKIP_LINE.test(text) && !/[a-zA-Z]{4,}\s+[a-zA-Z]{3,}/.test(withoutCommands(text))
    if (paraStart < 0 && (afterSwitch === line ? layoutOnly(line) : !afterSwitch || layoutOnly(afterSwitch))) continue

    if (paraStart < 0) paraStart = lineStart + (rawLine.length - rawLine.trimStart().length)
    paraEnd = lineStart + rawLine.trimEnd().length
    const more = stripComment(rawLine).trim()
    paraText += (paraText ? '\n' : '') + more
    paraOpen += bracesOf(more)
  }
  flush()
}

/** Top-level \item ranges of a list (nested lists stay inside their item). */
function listItems(source, start, end, base) {
  const items = []
  // \item[label]: the label's closing bracket is looked up (as part of the expression, `(?:\[([^\]]*)\])?` read on to the end of the text from every [ that never closes).
  const pattern = /\\(begin|end)\{(itemize|enumerate|description)\}|\\item\b\s*/g
  let brackets = null
  pattern.lastIndex = start
  let depth = 0
  let open = null
  for (let match; (match = pattern.exec(source)) && match.index < end;) {
    if (!match[1] && source[pattern.lastIndex] === '[') {
      const close = firstFrom(brackets ??= placesOf(source, ']'), pattern.lastIndex + 1)
      if (close >= 0) { match = Object.assign([source.slice(match.index, close + 1)], { index: match.index, 3: source.slice(pattern.lastIndex + 1, close) }); pattern.lastIndex = close + 1 }
    }
    if (match[1] === 'begin') { depth += 1; continue }
    if (match[1] === 'end') {
      depth -= 1
      if (depth === 0 && open) { open.end = match.index; items.push(open); open = null }
      continue
    }
    if (depth !== 1) continue
    if (open) { open.end = match.index; items.push(open) }
    open = { start: match.index + match[0].length, label: match[3] ?? null }
  }
  return items.map(item => {
    const raw = source.slice(item.start, item.end)
    const lead = raw.length - raw.trimStart().length
    const text = raw.trim()
    return { start: item.start + lead, end: item.start + lead + text.length, source: stripComments(text), label: item.label, nested: /\\begin\{(itemize|enumerate|description)\}/.test(text) }
  })
}

export { roman, stripComments }
