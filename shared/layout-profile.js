// Layout profiles: what TeX itself sets for a document's preamble, read back from a compile of an empty skeleton.
//
// The Visual view lays pages out in the browser from a handful of numbers — page and text block, columns, the sizes and
// leadings of the fonts, the styles of the headings and the space around them. They used to come only from a hand-kept
// table of nine conference styles and from regular expressions over the project's .sty files. Here they come from TeX:
//
//   exact    the project's own preamble, class and style files compiled around `probeSource`'s skeleton (a title, an
//            abstract, headings, a list, a figure, a table — no paper text) by the desktop app or the server's fragment
//            sandbox; `parseProbe` reads the result from the log. Kept under `profileKey`, so it is compiled once.
//   preset   the same measurement made ahead of time for known style files (by the hash of their content) and for the
//            classes of the TeX distribution (by name and options): shared/layout-presets.js, written by
//            bin/layout-presets.mjs. What the preamble adds (geometry, titlesec, \setlength) is still applied on top.
//   formula  article, report and book set their page by a rule (size1x.clo); `standardProfile` is that rule.
//
// Used by shared/texdoc.js (`detectLayout`), desktop/compiler.mjs, lib/snippets.mjs and the tests.
import { PRESETS } from './layout-presets.js'

/** Bump when the skeleton or the shape of a profile changes: cached and preset profiles of another version are not used. */
export const PROFILE_VERSION = 1

/* --------------------------------- hashing -------------------------------- */

const K = new Uint32Array(64)
const H0 = new Uint32Array(8)
{
  // The fractional parts of the cube roots (K) and square roots (H0) of the first primes, as SHA-256 defines them.
  let found = 0
  for (let candidate = 2; found < 64; candidate += 1) {
    let prime = true
    for (let d = 2; d * d <= candidate; d += 1) if (candidate % d === 0) { prime = false; break }
    if (!prime) continue
    if (found < 8) H0[found] = ((Math.sqrt(candidate) % 1) * 4294967296) >>> 0
    K[found] = ((Math.cbrt(candidate) % 1) * 4294967296) >>> 0
    found += 1
  }
}

/** SHA-256 of a string (as UTF-8), hex. Synchronous, so that layout detection stays a plain function in the browser too. */
export function sha256(text) {
  const data = new TextEncoder().encode(String(text))
  const length = data.length
  const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6)
  padded.set(data)
  padded[length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000))
  view.setUint32(padded.length - 4, (length << 3) >>> 0)
  const h = new Uint32Array(H0)
  const w = new Uint32Array(64)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const a = w[i - 15], b = w[i - 2]
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (hh + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh
  }
  return [...h].map(word => word.toString(16).padStart(8, '0')).join('')
}

/** A style file as it is compared: line ends, trailing blanks and a byte-order mark do not make it another file. */
export function normalizeStyle(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/[ \t]+$/, ''))
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  return lines.join('\n')
}

const hashed = new Map()
/** The identity of a style or class file: the hash of its normalized content (32 hex digits). */
export function styleHash(text) {
  const source = String(text ?? '')
  let hash = hashed.get(source)
  if (!hash) {
    hash = sha256(normalizeStyle(source)).slice(0, 32)
    hashed.set(source, hash)
    if (hashed.size > 64) hashed.delete(hashed.keys().next().value)
  }
  return hash
}

/* --------------------------------- the key -------------------------------- */

const uncomment = text => String(text ?? '').split('\n').map(line => {
  for (let i = 0; i < line.length; i += 1) { if (line[i] === '\\') { i += 1; continue } if (line[i] === '%') return line.slice(0, i) }
  return line
}).join('\n')

/** Where the document starts: the first \begin{document} that is not in a comment (-1 when there is none). */
function documentStart(source) {
  const text = String(source ?? '')
  for (let from = 0; ;) {
    const at = text.indexOf('\\begin{document}', from)
    if (at < 0) return -1
    const line = text.slice(text.lastIndexOf('\n', at) + 1, at)
    if (uncomment(line) === line) return at
    from = at + 1
  }
}

/** The preamble of a main file, as written. */
export function preambleSource(main) {
  const at = documentStart(main)
  return at < 0 ? '' : String(main).slice(0, at)
}

/** Commands whose arguments are the paper's words, not its layout: editing a title must not ask TeX for the layout again. */
const CONTENT = /\\(title|author|date|affiliations?|address|email|institute|keywords|thanks|pdfinfo|icmltitlerunning|icmltitle|shorttitle|shortauthors|titlerunning|authorrunning|subtitle|dedicatory)(?![a-zA-Z@])/g

/** The preamble as it matters to the layout: no comments, no title data, spacing collapsed. */
export function layoutPreamble(main) {
  let pre = uncomment(preambleSource(main))
  CONTENT.lastIndex = 0
  for (let match; (match = CONTENT.exec(pre));) {
    let i = match.index + match[0].length
    for (;;) {
      while (pre[i] === ' ' || pre[i] === '\n' || pre[i] === '\t') i += 1
      if (pre[i] === '[') { const close = pre.indexOf(']', i); if (close < 0) break; i = close + 1; continue }
      if (pre[i] === '{') {
        let depth = 0, j = i
        for (; j < pre.length; j += 1) { if (pre[j] === '\\') { j += 1; continue } if (pre[j] === '{') depth += 1; else if (pre[j] === '}') { depth -= 1; if (depth === 0) break } }
        i = j + 1
        continue
      }
      break
    }
    pre = pre.slice(0, match.index) + pre.slice(i)
    CONTENT.lastIndex = match.index
  }
  return pre.replace(/\s+/g, ' ').trim()
}

/** The document class a main file names ('' when it names none). */
const classOf = main => uncomment(preambleSource(main)).match(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/)?.[1].trim() ?? ''

/**
 * The engine a probe runs under: the project's own when that is XeLaTeX or LuaLaTeX, else what the main file asks
 * for — a `% !TEX program = …` line, or a class or package that only those engines run (ctex, xeCJK, fontspec, luatexja).
 */
export function probeEngine(main, projectEngine = null) {
  if (projectEngine === 'xelatex' || projectEngine === 'lualatex') return projectEngine
  const text = String(main ?? '')
  const magic = text.slice(0, 2000).match(/^%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(pdflatex|xelatex|lualatex)\b/mi)
  if (magic) return magic[1].toLowerCase()
  const pre = uncomment(preambleSource(text))
  const cls = classOf(text)
  const uses = name => new RegExp(`\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`).test(pre)
  if (/^ltjs|^jlreq$/.test(cls) || uses('luatexja') || uses('luacode')) return 'lualatex'
  if (/^ctex(art|rep|book)$/.test(cls) || ['ctex', 'xeCJK', 'fontspec', 'polyglossia', 'unicode-math'].some(uses)) return 'xelatex'
  return 'pdflatex'
}

/** The hash of `layoutPreamble`: what the browser and whoever ran TeX compare, to know they speak of the same preamble. */
export const preambleHash = main => sha256(layoutPreamble(main)).slice(0, 32)

/** Files TeX may read while it sets the page up: classes, packages, their option files, font definitions. */
export const STYLE_FILE = /\.(sty|cls|clo|def|cfg|fd|ldf)$/i

/**
 * The key an exact profile is kept under: the preamble that matters, the engine, and every style file of the project
 * (by content) together with the .tex files the preamble reads. The body of the paper is not part of it.
 */
export function profileKey(main, texts = {}, engine = 'pdflatex') {
  const pre = layoutPreamble(main)
  const read = new Set([...pre.matchAll(/\\(?:input|include|subfile)\s*\{([^}]+)\}/g)].map(match => match[1].trim().replace(/^\.\//, '')))
  const files = Object.keys(texts).filter(path => STYLE_FILE.test(path) || read.has(path) || read.has(path.replace(/\.tex$/i, ''))).sort()
  return sha256(JSON.stringify([PROFILE_VERSION, engine, pre, files.map(path => [path, styleHash(texts[path])])])).slice(0, 32)
}

/* ------------------------------- the skeleton ------------------------------ */

const LENGTHS = ['paperwidth', 'paperheight', 'textwidth', 'textheight', 'columnsep', 'hoffset', 'voffset', 'oddsidemargin', 'evensidemargin', 'topmargin', 'headheight', 'headsep', 'footskip', 'topskip',
  'parindent', 'parskip', 'floatsep', 'textfloatsep', 'intextsep', 'dblfloatsep', 'dbltextfloatsep', 'abovecaptionskip', 'belowcaptionskip', 'abovedisplayskip', 'belowdisplayskip', 'footnotesep', 'leftmargini', 'tabcolsep', 'arrayrulewidth']
const SIZES = ['tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge']
const COUNTERS = ['topnumber', 'bottomnumber', 'totalnumber', 'dbltopnumber', 'secnumdepth']
const FRACTIONS = ['topfraction', 'bottomfraction', 'textfraction', 'floatpagefraction', 'dbltopfraction', 'dblfloatpagefraction', 'arraystretch', 'baselinestretch']
const NAMES = ['figurename', 'tablename', 'abstractname', 'refname']
/** Classes that want the abstract before \maketitle. */
const ABSTRACT_FIRST = /^(acmart|revtex4(-[12])?|aastex\d*|emulateapj|apsrev\d*)$/

const BEGIN_MARK = 'mark=begin'
const BODY_MARK = 'mark=body'

/**
 * The document TeX is asked to set: the main file's preamble as it is, then the skeleton. Every fact is one line of the
 * log, `@@ name=value`; a position is written when its page is shipped, so it is where the thing really landed.
 * Works under pdfTeX, XeTeX and LuaTeX. The document class decides where the abstract goes.
 */
export function probeSource(main, { cls = classOf(main) } = {}) {
  const guard = (name, body) => `\\@ifundefined{${name}}{}{${body}}`
  const abstract = '\\@ifundefined{abstract}{}{\\begin{abstract}\\slpfont{abstract}\\slppos{abs}Abstract text of the probe, set as the class sets an abstract.\\end{abstract}}'
  const title = '\\@ifundefined{maketitle}{}{\\maketitle}'
  return [
    preambleSource(main),
    '\\makeatletter',
    '\\def\\slp@w#1{\\immediate\\write\\m@ne{@@ #1}}',
    '\\ifdefined\\pdfsavepos\\let\\slp@save\\pdfsavepos\\def\\slp@xy{\\the\\pdflastxpos,\\the\\pdflastypos}\\else\\ifdefined\\savepos\\let\\slp@save\\savepos\\def\\slp@xy{\\the\\lastxpos,\\the\\lastypos}\\else\\let\\slp@save\\relax\\def\\slp@xy{}\\fi\\fi',
    '\\def\\slp@page{\\ifdefined\\pdfpagewidth\\the\\pdfpagewidth,\\the\\pdfpageheight\\else\\ifdefined\\pagewidth\\the\\pagewidth,\\the\\pageheight\\fi\\fi}',
    '\\DeclareRobustCommand\\slpfont[1]{\\slp@w{font.#1=\\f@family/\\f@series/\\f@shape/\\f@size/\\the\\baselineskip/\\the\\leftskip/\\the\\rightskip/\\the\\hsize}}',
    '\\DeclareRobustCommand\\slppos[1]{\\leavevmode\\slp@save\\write\\m@ne{@@ pos.#1=\\slp@xy}}',
    `\\slp@w{${BEGIN_MARK}}`,
    '\\begin{document}',
    ...LENGTHS.map(name => `\\slp@w{len.${name}=\\the\\${name}}`),
    '\\slp@w{page=\\slp@page}',
    // By number: \large, \Large and \LARGE differ only in case, and a class that sets headings in capitals changes the case of what it is given.
    ...SIZES.map((name, index) => guard(name, `{\\csname ${name}\\endcsname\\slp@w{size.s${index}=\\f@size/\\the\\baselineskip}}`)),
    '\\slp@w{font.body=\\f@family/\\f@series/\\f@shape/\\f@size/\\the\\baselineskip}',
    '\\slp@w{twocolumn=\\if@twocolumn 1\\else 0\\fi}\\slp@w{twoside=\\if@twoside 1\\else 0\\fi}',
    ...COUNTERS.map(name => guard(`c@${name}`, `\\slp@w{count.${name}=\\the\\csname c@${name}\\endcsname}`)),
    ...FRACTIONS.map(name => guard(name, `\\slp@w{frac.${name}=\\csname ${name}\\endcsname}`)),
    ...NAMES.map(name => guard(name, `\\slp@w{name.${name}=\\expandafter\\meaning\\csname ${name}\\endcsname}`)),
    // Title data after \begin{document}: every class takes it there, and some (revtex) only there.
    '\\title{\\slpfont{title}\\slppos{title}Probe Title}',
    '\\author{A. Author}',
    // AAAI's title block names the affiliations; without them \\maketitle stops on an undefined command.
    '\\@ifundefined{affiliations}{}{\\affiliations{An Institute}}',
    ABSTRACT_FIRST.test(cls) ? `${abstract}\n${title}` : `${title}\n${abstract}`,
    `\\slp@w{${BODY_MARK}}`,
    // A page of their own for the parts whose distances are read: on a page TeX has to fill, glue is stretched or
    // shrunk to make the break, and every distance on it is a little off (0.6pt before a section of a 12pt article).
    '\\clearpage',
    guard('section', '\\section[First]{\\slpfont{section}\\slppos{sec1}First}'),
    '\\slppos{p1}First paragraph of the probe, long enough to take more than one line of a column, so that the distance between the lines of a paragraph can be read as well.\\slppos{p1e}%',
    '\\slp@w{body.twocolumn=\\if@twocolumn 1\\else 0\\fi}\\slp@w{body.columnwidth=\\the\\columnwidth}\\slp@w{body.baselineskip=\\the\\baselineskip}\\slp@w{body.parindent=\\the\\parindent}\\slp@w{body.parskip=\\the\\parskip}',
    '',
    `\\slppos{p2}Second paragraph.${guard('footnote', '\\footnote{\\slpfont{footnote}Note.}')}\\slppos{p2e}`,
    guard('subsection', '\\subsection[Second]{\\slpfont{subsection}\\slppos{sub1}Second}'),
    '\\slppos{p3}Third paragraph.\\slppos{p3e}',
    guard('subsubsection', '\\subsubsection[Third]{\\slpfont{subsubsection}\\slppos{ssub1}Third}'),
    '\\slppos{p4}Fourth paragraph.\\slppos{p4e}',
    guard('section', '\\section[Another]{\\slpfont{sectionb}\\slppos{sec2}Another}'),
    '\\slppos{p5}Fifth paragraph.\\slppos{p5e}',
    guard('itemize', '\\begin{itemize}\\item\\slp@w{list=\\the\\topsep/\\the\\itemsep/\\the\\parsep/\\the\\leftmargin}\\slppos{i1}One \\item\\slppos{i2}Two\\end{itemize}'),
    '\\slppos{p6}Sixth paragraph.',
    '\\clearpage',
    guard('figure', '\\begin{figure}[h]\\centering\\slppos{fig}\\rule{2cm}{1cm}\\caption[A figure]{\\slpfont{figcaption}\\slppos{figcap}A figure.}\\end{figure}'),
    guard('table', '\\begin{table}[h]\\caption[A table]{\\slpfont{tabcaption}\\slppos{tabcap}A table.}\\centering\\begin{tabular}{ll}a&b\\\\\\end{tabular}\\end{table}'),
    'Last paragraph.',
    '\\makeatother',
    '\\end{document}',
    '',
  ].join('\n')
}

const points = value => {
  const match = String(value ?? '').match(/^\s*(-?\d*\.?\d+)\s*pt/)
  return match ? Number(match[1]) : null
}
const round = value => value === null || value === undefined || Number.isNaN(value) ? null : Math.round(value * 100) / 100
const compact = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined && !(typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length)))

/**
 * Read a profile from the log of a probe run: `{ ok: true, profile }`, or `{ ok: false, error }` when TeX could not
 * set the page up as the real compile would (a class or package it does not have), so the numbers would mislead.
 */
export function parseProbe(log) {
  const text = String(log ?? '')
  const facts = {}
  for (const match of text.matchAll(/^@@ ([\w.]+)=(.*)$/gm)) facts[match[1].toLowerCase()] ??= match[2].trim()
  const begin = text.indexOf(`@@ ${BEGIN_MARK}`)
  const body = text.indexOf(`@@ ${BODY_MARK}`)
  const errorIn = part => part.match(/^!.*(\n.*){0,2}/m)?.[0].slice(0, 400) ?? null
  const missing = text.match(/^! (?:LaTeX Error: File `[^']+' not found|.*[Ee]mergency stop|.*Fatal error).*(\n.*){0,2}/m)?.[0].slice(0, 400)
  if (missing) return { ok: false, error: missing }
  if (begin < 0 || !facts['len.textwidth']) return { ok: false, error: errorIn(text) ?? 'the probe did not reach the document' }
  const len = name => points(facts[`len.${name}`])
  const bodyFont = facts['font.body']?.split('/') ?? []
  const font = name => {
    const parts = facts[`font.${name}`]?.split('/')
    if (!parts || parts.length < 4) return null
    const [family, series, shape, size, leading, left = '', right = ''] = parts
    const fil = value => /fil/.test(value)
    // Only what differs from upright text of medium weight set flush left is written down.
    return compact({
      family: family !== bodyFont[0] ? family : null, size: round(Number(size)), leading: round(points(leading)), weight: /^b/.test(series) ? 'bold' : null,
      shape: shape === 'sc' ? 'smallcaps' : shape === 'it' || shape === 'sl' ? 'italic' : null, align: fil(left) && fil(right) ? 'center' : fil(left) ? 'right' : null,
      width: name === 'abstract' ? round(points(parts[7])) : null, indent: round(points(left)) || null,
    })
  }
  const y = name => { const value = Number(facts[`pos.${name}`]?.split(',')[1]); return Number.isFinite(value) && facts[`pos.${name}`]?.includes(',') ? value / 65536 : null }
  const gap = (above, below) => { const a = y(above), b = y(below); return a === null || b === null || a - b <= 0 || a - b > 200 ? null : round(a - b) }
  const [pageWidth, pageHeight] = (facts.page ?? '').split(',').map(points)
  const twoside = facts.twoside === '1'
  // Two columns: LaTeX's own switch, or a class that sets columns its own way (revtex) and so only shows it in the column width.
  const columnWidth = points(facts['body.columnwidth'])
  const columns = (facts['body.twocolumn'] ?? facts.twocolumn) === '1' || (columnWidth && columnWidth < 0.6 * len('textwidth')) ? 2 : 1
  const normal = facts['size.s4']?.split('/') ?? []
  // Errors after the skeleton's body starts mean the class and the skeleton disagree somewhere: the page set-up read
  // before them stands, the distances between the skeleton's parts do not.
  const broken = body < 0 || Boolean(errorIn(text.slice(body)))
  // A class that balances or stretches the columns of the last page (revtex) pulls the skeleton's parts apart: when two
  // paragraphs are not one line apart, no distance on that page is the one a full page would show.
  const natural = (points(facts['body.baselineskip']) ?? 0) + (points(facts['body.parskip']) ?? 0)
  const stretched = gap('p1e', 'p2') !== null && natural > 0 && Math.abs(gap('p1e', 'p2') - natural) > 0.6
  const partial = broken || stretched
  const number = (kind, name) => { const value = Number(facts[`${kind}.${name}`]); return facts[`${kind}.${name}`] && Number.isFinite(value) ? value : null }
  const list = facts.list?.split('/').map(points)
  const profile = compact({
    v: PROFILE_VERSION,
    paper: [round(len('paperwidth')), round(len('paperheight'))],
    page: [round(pageWidth || len('paperwidth')), round(pageHeight || len('paperheight'))],
    text: [round(len('textwidth')), round(len('textheight'))],
    columns,
    sep: round(len('columnsep')),
    columnWidth: round(columnWidth) ?? (columns === 2 ? round((len('textwidth') - len('columnsep')) / 2) : round(len('textwidth'))),
    margin: compact({ left: round(72.27 + len('hoffset') + len('oddsidemargin')), top: round(72.27 + len('voffset') + len('topmargin') + len('headheight') + len('headsep')), leftEven: twoside ? round(72.27 + len('hoffset') + len('evensidemargin')) : null }),
    twoside: twoside || null,
    family: bodyFont[0] ?? null,
    size: round(Number(normal[0] ?? bodyFont[3])),
    leading: round(points(facts['body.baselineskip']) ?? points(normal[1])),
    sizes: Object.fromEntries(SIZES.map((name, index) => [name, facts[`size.s${index}`]?.split('/')]).filter(([, value]) => value).map(([name, [size, leading]]) => [name, [round(Number(size)), round(points(leading))]])),
    parindent: round(points(facts['body.parindent']) ?? len('parindent')),
    parskip: round(points(facts['body.parskip']) ?? len('parskip')),
    secnum: number('count', 'secnumdepth'),
    headings: compact({ title: font('title'), section: font('section') ?? font('sectionb'), subsection: font('subsection'), subsubsection: font('subsubsection') }),
    abstract: font('abstract'),
    caption: compact({ figure: font('figcaption'), table: font('tabcaption'), above: round(len('abovecaptionskip')), below: round(len('belowcaptionskip')), gap: partial ? null : gap('fig', 'figcap') }),
    footnote: font('footnote'),
    gaps: partial ? null : compact({
      paragraph: gap('p1e', 'p2'),
      textToSection: gap('p4e', 'sec2'), sectionToText: gap('sec2', 'p5') ?? gap('sec1', 'p1'),
      textToSubsection: gap('p2e', 'sub1'), subsectionToText: gap('sub1', 'p3'),
      textToSubsubsection: gap('p3e', 'ssub1'), subsubsectionToText: gap('ssub1', 'p4'), item: gap('i1', 'i2'),
    }),
    floats: compact({
      ...Object.fromEntries(['topnumber', 'bottomnumber', 'totalnumber', 'dbltopnumber'].map(name => [name, number('count', name)])),
      ...Object.fromEntries(['topfraction', 'bottomfraction', 'textfraction', 'floatpagefraction', 'dbltopfraction', 'dblfloatpagefraction'].map(name => [name, number('frac', name)])),
      ...Object.fromEntries(['floatsep', 'textfloatsep', 'intextsep', 'dblfloatsep', 'dbltextfloatsep'].map(name => [name, round(len(name))])),
    }),
    list: list ? compact({ topsep: round(list[0]), itemsep: round(list[1]), parsep: round(list[2]), leftmargin: round(list[3]) }) : null,
    table: compact({ tabcolsep: round(len('tabcolsep')), rule: round(len('arrayrulewidth')), stretch: number('frac', 'arraystretch') }),
    stretch: number('frac', 'baselinestretch'),
    names: compact(Object.fromEntries(NAMES.map(name => [name.replace(/name$/, ''), facts[`name.${name}`]?.replace(/^(\\long\s*)?macro:.*?->/, '') || null]))),
    partial: broken || null,
  })
  if (!(profile.text?.[0] > 0) || !(profile.text?.[1] > 0) || !(profile.size > 0)) return { ok: false, error: 'the probe gave no text block' }
  return { ok: true, profile }
}

/* ---------------------------- standard classes ----------------------------- */

const PAPERS = { letterpaper: [614.295, 794.97], a4paper: [597.50787, 845.04684], a5paper: [421.10078, 597.50787], b5paper: [500.76262, 711.3189], legalpaper: [614.295, 1011.78], executivepaper: [523.9575, 758.835] }
const CLO = {
  10: { leading: 12, indent: [15, 10], width: 345, ex: 4.30554, em: 10, sizes: { tiny: [5, 6], scriptsize: [7, 8], footnotesize: [8, 9.5], small: [9, 11], normalsize: [10, 12], large: [12, 14], Large: [14.4, 18], LARGE: [17.28, 22], huge: [20.74, 25], Huge: [24.88, 30] } },
  11: { leading: 13.6, indent: [17, 10.95], width: 360, ex: 4.71457, em: 10.95, sizes: { tiny: [6, 7], scriptsize: [8, 9.5], footnotesize: [9, 11], small: [10, 12], normalsize: [10.95, 13.6], large: [12, 14], Large: [14.4, 18], LARGE: [17.28, 22], huge: [20.74, 25], Huge: [24.88, 30] } },
  12: { leading: 14.5, indent: [17.62, 11.75], width: 390, ex: 5.16667, em: 11.74988, sizes: { tiny: [6, 7], scriptsize: [8, 9.5], footnotesize: [10, 12], small: [10.95, 13.6], normalsize: [12, 14.5], large: [14.4, 18], Large: [17.28, 22], LARGE: [20.74, 25], huge: [24.88, 30], Huge: [24.88, 30] } },
}
const STANDARD_CLASS = /^(article|report|book)$/

/**
 * What article, report and book set by themselves (classes.dtx, size10/11/12.clo and bk1x.clo): the text block from the
 * paper and the font size, the margins that centre it, the sizes with their leadings, the space around headings.
 * Null for any other class.
 */
export function standardProfile(cls, options = []) {
  if (!STANDARD_CLASS.test(cls)) return null
  const has = name => options.includes(name)
  const size = has('12pt') ? 12 : has('11pt') ? 11 : 10
  const clo = CLO[size]
  let [paperWidth, paperHeight] = PAPERS[Object.keys(PAPERS).find(has) ?? 'letterpaper']
  if (has('landscape')) [paperWidth, paperHeight] = [paperHeight, paperWidth]
  const book = cls === 'book'
  const twocolumn = has('twocolumn')
  const twoside = has('twoside') || (book && !has('oneside'))
  const room = paperWidth - 144.54
  const textWidth = Math.trunc(twocolumn ? Math.min(room, 2 * clo.width) : Math.min(room, clo.width))
  const textHeight = Math.floor((paperHeight - 252.945) / clo.leading) * clo.leading + size
  const headheight = 12
  // bk10/11/12.clo: a book's head is 0.25in or 0.275in above the text and its foot 0.35in, 0.38in or 30pt under it; article and report: 25pt and 30pt.
  const headsep = book ? { 10: 18.0675, 11: 19.8743, 12: 19.8743 }[size] : 25
  const footskip = book ? { 10: 25.2945, 11: 27.4626, 12: 30 }[size] : 30
  const topmargin = Math.trunc((paperHeight - 144.54 - headheight - headsep - textHeight - footskip) / 2)
  const white = paperWidth - textWidth
  // One-sided: centred. Two-sided: the inner margin gets two fifths, the outer one the rest. (Cut to a whole point, as \@settopoint does.)
  const odd = Math.trunc((twoside ? 0.4 * white : 0.5 * white) - 72.27)
  const even = twoside ? Math.trunc(paperWidth - 144.54 - textWidth - odd) : odd
  const sizes = clo.sizes
  const headings = {
    title: { size: sizes.LARGE[0], leading: sizes.LARGE[1], align: 'center' },
    section: { size: sizes.Large[0], leading: sizes.Large[1], weight: 'bold' },
    subsection: { size: sizes.large[0], leading: sizes.large[1], weight: 'bold' },
    subsubsection: { size: sizes.normalsize[0], leading: sizes.normalsize[1], weight: 'bold' },
  }
  // \@startsection: the skip before a heading and the heading's own baseline skip above it; the skip after it and the text's below.
  const gaps = {
    paragraph: clo.leading,
    textToSection: round(3.5 * clo.ex + sizes.Large[1]), sectionToText: round(2.3 * clo.ex + clo.leading),
    textToSubsection: round(3.25 * clo.ex + sizes.large[1]), subsectionToText: round(1.5 * clo.ex + clo.leading),
    textToSubsubsection: round(3.25 * clo.ex + clo.leading), subsubsectionToText: round(1.5 * clo.ex + clo.leading),
  }
  return {
    v: PROFILE_VERSION, source: 'formula',
    paper: [round(paperWidth), round(paperHeight)], page: [round(paperWidth), round(paperHeight)], text: [textWidth, round(textHeight)],
    columns: twocolumn ? 2 : 1, sep: 10, columnWidth: twocolumn ? (textWidth - 10) / 2 : textWidth,
    margin: compact({ left: round(72.27 + odd), top: round(72.27 + topmargin + headheight + headsep), leftEven: twoside ? round(72.27 + even) : null }),
    ...(twoside ? { twoside: true } : {}), family: 'cmr', size: sizes.normalsize[0], leading: clo.leading, sizes,
    parindent: clo.indent[twocolumn ? 1 : 0], parskip: 0, secnum: cls === 'article' ? 3 : 2, headings, gaps,
    list: { leftmargin: round((twocolumn ? 2 : 2.5) * clo.em) },
  }
}

/* --------------------------------- presets --------------------------------- */

const sameSet = (left, right) => left.length === right.length && left.every(item => right.includes(item))
const without = (options, neutral = []) => [...new Set(options.map(option => option.trim()).filter(option => option && !neutral.includes(option)))]

/**
 * The profile measured ahead of time for this preamble, or null: a style or class file of the project whose content
 * is a known one, else the document class by name. A preset is used only for the options it was measured with — the
 * options the generator found to change nothing (`neutral`) or to be what the class does anyway (`defaults`) are left
 * out of the comparison — so an unusual combination falls through to the older detection, and to the exact probe.
 */
export function presetProfile(preamble, texts = {}, presets = PRESETS) {
  if (!presets || presets.version !== PROFILE_VERSION) return null
  const used = [{ name: preamble.cls, options: preamble.options, cls: true }, ...preamble.packages.map(pkg => ({ name: pkg.name, options: pkg.options }))]
  const pick = (entry, item) => {
    const mine = without(item.options, [...(entry.neutral ?? []), ...(entry.defaults ?? [])])
    const classOptions = without(preamble.options, entry.classNeutral)
    return entry.variants.find(variant => sameSet(variant.options, mine) && (item.cls || (variant.cls === preamble.cls && sameSet(variant.classOptions ?? [], classOptions))))
  }
  for (const item of used) {
    const file = Object.keys(texts).find(path => path.split('/').pop() === `${item.name}.${item.cls ? 'cls' : 'sty'}`)
    if (!file) continue
    const entry = presets.files?.[styleHash(texts[file])]
    const variant = entry && pick(entry, item)
    if (variant && presets.profiles?.[variant.p]) return { ...presets.profiles[variant.p], source: 'preset', preset: entry.name, file }
  }
  // A class of the TeX distribution — also when the project carries a copy of another release: closer than no measurement.
  const entry = presets.classes?.[preamble.cls]
  const variant = entry && pick(entry, used[0])
  return variant && presets.profiles?.[variant.p] ? { ...presets.profiles[variant.p], source: 'preset', preset: preamble.cls } : null
}

/**
 * The measured starting point for a preamble, before its own geometry and \setlength lines are applied: a preset, or
 * the rule of a standard class when no known template and no style file of the project shapes the page.
 */
export function baseProfile(preamble, texts = {}, { shaped = false, presets = PRESETS } = {}) {
  return presetProfile(preamble, texts, presets) ?? (shaped ? null : standardProfile(preamble.cls, preamble.options))
}

/* ------------------------------ onto the layout ---------------------------- */

const FAMILY = [
  [/^(ptm|ntx|qtm|TimesNewRoman|Times|txr|stix|XITS|Nimbus)/i, 'times'],
  [/^(ppl|pplx|pplj|zpl|qpl|Palatino|TeXGyrePagella)/i, 'palatino'],
  [/^(LinuxLibertine|Libertin|LinLibertine|fxl)/i, 'libertine'],
  [/^(cmr|lmr|ccr|cmss|LatinModern)/i, 'cm'],
]

/**
 * The share of a line's leading that lies above the baseline, beyond half of it, per point of font size: where a
 * browser puts the baseline of a serif face in its line box ((ascent - descent) / 2 of the content area).
 */
const BASELINE = 0.34
/** The line height the Visual page gives a heading (`.vh` in web/src/visual/engine.js). */
const HEADING_LINE = 1.15

/**
 * CSS margins above and under a heading that put its baseline where TeX does: `before` is the distance from the last
 * baseline of the text above to the heading's, `after` from the heading's to the first baseline under it.
 */
function headingMargins(before, after, heading, size, leading, fallback) {
  const top = before === undefined || before === null ? fallback[0] : before - leading / 2 + BASELINE * size - (HEADING_LINE / 2 + BASELINE) * heading
  const bottom = after === undefined || after === null ? fallback[1] : after - (HEADING_LINE / 2 - BASELINE) * heading - leading / 2 - BASELINE * size
  return [Math.max(0, round(top)), Math.max(0, round(bottom))]
}

/** The profile in the words `detectLayout` and the Visual engine use. Only what the profile measured is present. */
function layoutFields(profile, layout) {
  const out = {}
  if (profile.text) out.text = [...profile.text]
  if (profile.columns) out.columns = profile.columns
  if (profile.sep !== undefined) out.sep = profile.sep
  for (const key of ['size', 'leading', 'parindent', 'parskip']) if (profile[key] !== undefined) out[key] = profile[key]
  // A class that numbers nothing sets the depth far below zero (revtex for PRL).
  if (profile.secnum !== undefined) out.secnum = Math.max(-1, profile.secnum)
  const kind = FAMILY.find(([test]) => test.test(profile.family ?? ''))?.[1]
  if (kind) out.font = kind
  const overrides = {}
  for (const [name, value] of Object.entries(profile.sizes ?? {})) overrides[name] = { size: value[0], leading: value[1] }
  // A heading is named by the size command it is set in when there is one of that size; otherwise by a size of its own.
  const named = (heading, key) => {
    const name = Object.keys(overrides).find(candidate => Math.abs(overrides[candidate].size - heading.size) < 0.06 && !candidate.startsWith('@'))
    if (name) return name
    overrides[`@${key}`] = { size: heading.size, leading: heading.leading ?? heading.size * 1.2 }
    return `@${key}`
  }
  const style = heading => heading.shape === 'smallcaps' ? 'smallcaps' : heading.shape === 'italic' ? 'italic' : heading.weight === 'bold' ? 'bold' : 'plain'   // absent: upright, medium
  const headings = profile.headings ?? {}
  for (const level of ['section', 'subsection']) {
    if (!headings[level]?.size) continue
    // Capitals and a rule under the heading are not something a font tells: keep what the style's definition said.
    const extra = (layout[level]?.[2] ?? '').split(' ').filter(word => word === 'upper' || word === 'rule')
    out[level] = [named(headings[level], level), headings[level].align === 'center' ? 'center' : 'left', [style(headings[level]), ...extra].join(' ')]
  }
  if (headings.title?.size) out.title = [named(headings.title, 'title'), headings.title.align === 'left' ? 'left' : 'center', headings.title.shape === 'smallcaps' ? 'smallcaps' : headings.title.weight === 'bold' ? 'bold' : 'normal', ...(layout.title?.[3] ? [layout.title[3]] : [])]
  if (Object.keys(overrides).length) out.sizeOverrides = overrides
  const size = profile.size ?? layout.size
  const leading = profile.leading ?? layout.leading
  const gaps = profile.gaps
  if (gaps && size && leading) {
    const space = {}
    for (const [level, before, after, fallback] of [['section', gaps.textToSection, gaps.sectionToText, [11, 5]], ['subsection', gaps.textToSubsection, gaps.subsectionToText, [9, 4]], ['subsubsection', gaps.textToSubsubsection, gaps.subsubsectionToText, [9, 4]]]) {
      const heading = headings[level]?.size ?? (level === 'subsubsection' ? size : null)
      // Both distances, or nothing: a run-in heading (IEEE's third level) has no line of its own to space.
      if (heading && before && after) space[level] = headingMargins(before, after, heading, size, leading, fallback)
    }
    if (Object.keys(space).length) out.headingSpace = space
  }
  const caption = profile.caption?.figure
  if (caption?.size && size) {
    const captionLeading = caption.leading ?? caption.size * 1.2
    const skip = profile.caption.gap ? profile.caption.gap - captionLeading / 2 - BASELINE * caption.size : null
    out.captionStyle = compact({ size: caption.size, leading: captionLeading, table: profile.caption.table?.size ?? null, skip: skip !== null && skip >= 0 && skip < 40 ? round(skip) : null })
  }
  if (profile.list?.leftmargin > 0) out.listIndent = profile.list.leftmargin
  return out
}

/**
 * Start a layout from a measured profile (a preset or a standard class's rule). `detectLayout` calls it after the
 * class defaults, the table of known templates and the regular expressions over local style files, and before the
 * preamble's own settings: what was measured replaces what was guessed, and the preamble still has the last word.
 */
export function applyBaseProfile(layout, profile) {
  const fields = layoutFields(profile, layout)
  const { sizeOverrides, ...plain } = fields
  Object.assign(layout, plain)
  // Sizes only: the body's leading is still to be spread by \\linespread or setspace further on, and a leading given
  // here would be taken as final (for \\normalsize by `detectLayout`, for footnotes by the engine).
  if (sizeOverrides) layout.sizeOverrides = { ...layout.sizeOverrides, ...Object.fromEntries(Object.entries(sizeOverrides).filter(([name]) => name !== 'normalsize').map(([name, value]) => [name, { size: value.size }])) }
  // The paper as the class sees it; `detectLayout` makes the page from it unless geometry names another.
  if (profile.paper) layout.paperSize = [...profile.paper]
  if (profile.margin?.left !== undefined) layout.leftFromStyle = profile.margin.left
  if (profile.margin?.top !== undefined) layout.topFromStyle = profile.margin.top
  layout.measured = profile
  layout.profile = profile.source ?? 'preset'
  return layout
}

/**
 * Put an exact profile — the project's whole preamble as TeX set it — over a finished layout. Nothing the preamble
 * says is applied after it: geometry, \setlength and titlesec are already in the numbers.
 */
export function applyExactProfile(layout, profile) {
  const fields = layoutFields(profile, layout)
  const { sizeOverrides, ...plain } = fields
  Object.assign(layout, plain)
  if (profile.page) layout.page = [...profile.page]
  if (profile.margin) {
    layout.margin = { ...layout.margin, left: profile.margin.left ?? layout.margin?.left, top: profile.margin.top ?? layout.margin?.top }
    if (profile.margin.leftEven !== undefined) layout.margin.leftEven = profile.margin.leftEven
    else delete layout.margin.leftEven
  }
  if (sizeOverrides) {
    // Measured inside a footnote: its leading as set there, whatever spreads the lines of the text.
    if (profile.footnote?.size) sizeOverrides.footnotesize = { size: profile.footnote.size, leading: profile.footnote.leading ?? sizeOverrides.footnotesize?.leading }
    layout.sizeOverrides = { ...layout.sizeOverrides, ...sizeOverrides }
    layout.sizes = { ...layout.sizes, ...Object.fromEntries(Object.entries(sizeOverrides).map(([name, value]) => [name, value.size])) }
  }
  layout.columnWidth = profile.columnWidth ?? (layout.columns === 2 ? (layout.text[0] - layout.sep) / 2 : layout.text[0])
  layout.measured = profile
  layout.profile = 'exact'
  return layout
}
