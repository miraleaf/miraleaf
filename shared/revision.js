/**
 * Revision rounds, the parts that need no server: reading the text of a
 * decision letter into reviewers and their points, and writing the response
 * letter from the points, the authors' answers and the changes made.
 */

import { commandReader, commandsIn, delimitedReader, environmentReader, inlineMathReader, leftmost, replaceCommands } from './texscan.js'

const NUMERAL = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const numberOf = value => value == null ? null : NUMERAL[value] ?? (/^\d+$/.test(value) ? Number(value) : value.toUpperCase().charCodeAt(0) - 64)

// What may follow "Reviewer 2" on a heading line: nothing, punctuation, a parenthesis, or a word such as "comments".
const AFTER = String.raw`(?:\s*[(（][^)）]{0,60}[)）])?\s*(?:(?:comments?|reports?|remarks?|evaluations?|review)\b[^:：]{0,40})?`
const REVIEWER = new RegExp(String.raw`^[\s*#>=_-]*(?:comments?\s+(?:from|of|by)\s+(?:the\s+)?)?(reviewer|referee|review)\s*(?:[:：]\s*)?(?:#\s*)?(\d{1,2}|[A-H])\b${AFTER}\s*[:：.]?[\s*=_-]*(.*)$`, 'i')
const EDITOR = new RegExp(String.raw`^[\s*#>=_-]*((?:associate|handling|academic|guest|senior|area|section)\s+editor|editor(?:-in-chief)?|AE|EIC)(?:['’]s)?${AFTER}\s*[:：][\s*=_-]*(.*)$`, 'i')
const REVIEWER_ZH = /^[\s*#>=_-]*(?:第\s*([一二三四五六七八九十\d]{1,2})\s*(?:位\s*)?)?(审稿人|审稿专家|评审人|评审专家|评阅人|外审专家|专家)\s*[#＃]?\s*([一二三四五六七八九十]|\d{1,2}|[A-H])?\s*(?:的)?(?:审稿|评审|评阅)?(?:意见|评语)?\s*[:：]?[\s*=_-]*(.*)$/
const REVIEW_ZH = /^[\s*#>=_-]*(?:审稿|评审|评阅)意见\s*([一二三四五六七八九十]|\d{1,2})\s*[:：]?[\s*=_-]*(.*)$/
const EDITOR_BARE = /^[\s*#>=_-]*(?:the\s+)?((?:associate|handling|academic|guest|senior|area|section)\s+editor|editor(?:-in-chief)?)(?:['’]s)?(?:\s+(?:comments?|remarks?|report|decision|summary))?[\s*=_-]*$/i
const EDITOR_ZH = /^[\s*#>=_-]*(主编|副主编|责任编辑|编辑部?|编委)\s*(?:(?:的(?:意见|评语|处理意见)?|意见|评语|处理意见)\s*)?[:：][\s*=_-]*(.*)$/

const SECTION = /^[\s*#>_-]*((?:major|minor|specific|general|detailed|additional|other|technical|main)\s+(?:comments?|concerns?|issues?|points?|remarks?|revisions?|weaknesses|suggestions)|summary(?:\s+of\s+the\s+(?:paper|manuscript|submission))?|strengths?|weaknesses|questions|recommendation|typos(?:\s+and\s+minor\s+issues)?|主要(?:问题|意见)|次要(?:问题|意见)|具体(?:问题|意见)|总体评价|总体意见|修改建议|其他(?:问题|意见)|小问题)[\s*_-]*(?:[:：][\s*_-]*)?$/i
const NUMBERED = /^\s*(?:[(（](\d{1,3})[)）]\s*|(\d{1,3})\s*[.)、．:：]\s+)(?=\S)/
const NUMBERED_TIGHT = /^\s*(\d{1,3})[、．](?=\S)/ // "1、文中…" is written without a space
const LABELLED = /^\s*(?:comment|point|question|issue|concern|remark|query|问题|意见|建议)\s*(?:#\s*)?(\d{1,3})\s*[:.：)）]\s*/i
const BULLET = /^\s*[-*•·–—]\s+(?=\S)/
// Headings a submission system puts above every report: not part of what the reviewer wrote.
const NOISE = /^[\s*#>=_-]*(?:(?:comments?|remarks?)\s+(?:to|for)\s+(?:the\s+)?authors?|(?:给|致)作者的?(?:意见|评语))[\s*=_-]*(?:[:：][\s*=_-]*)?$/i
const GREETING = /^(dear\s|sincerely|best\s+(regards|wishes)|kind\s+regards|yours\s|regards,?$|尊敬的|此致|敬礼)/i
// The line a letter is signed off with: what follows it (a name, a title) is not part of the last reviewer's last point.
const CLOSING = /^\s*(?:sincerely(?:\s+yours)?|yours\s+(?:sincerely|faithfully|truly)|(?:with\s+)?(?:best|kind|warm)(?:est)?\s+(?:regards|wishes)|regards|此致|敬礼|顺颂\S{0,4}|顺祝\S{0,4}|祝好)\s*(?:[,，!！.。]\s*)?$/i

function reviewerHeading(line) {
  if (line.length > 140) return null
  let match = line.match(REVIEWER)
  if (match) {
    // "Reviewer 2 raised the same point as …" is a sentence, not a heading: a heading's remainder starts a report.
    const rest = match[3].trim()
    const bare = /^[\s*#>=_-]*(?:comments?\s+(?:from|of|by)\s+(?:the\s+)?)?(?:reviewer|referee|review)\s*(?:[:：]\s*)?(?:#\s*)?(?:\d{1,2}|[A-H])\b(.*)$/i.exec(line)[1]
    if (rest && !/^\s*[(（:：.]/.test(bare) && !/^\s*(?:comments?|reports?|remarks?|evaluations?|review)\b/i.test(bare)) return null
    const kind = match[1].toLowerCase() === 'referee' ? 'Referee' : 'Reviewer'
    return { name: `${kind} ${match[2].toUpperCase()}`, rest }
  }
  match = line.match(REVIEW_ZH)
  if (match) return { name: `审稿人 ${numberOf(match[1])}`, rest: match[2].trim() }
  match = line.match(REVIEWER_ZH)
  if (match && (match[1] || match[3] || /[:：]/.test(line) || line.trim().length <= 12)) {
    const number = numberOf(match[1] ?? match[3])
    return { name: number ? `审稿人 ${number}` : '审稿人', rest: match[4].trim() }
  }
  match = line.match(EDITOR)
  if (match) return { name: match[1].replace(/\b\w/g, letter => letter.toUpperCase()).replace(/^Ae$/, 'Associate Editor').replace(/^Eic$/, 'Editor-in-Chief'), editor: true, rest: match[2].trim() }
  match = line.match(EDITOR_ZH)
  if (match) return { name: match[1], editor: true, rest: match[2].trim() }
  match = line.length <= 48 ? line.match(EDITOR_BARE) : null
  if (match) return { name: match[1].replace(/\b\w/g, letter => letter.toUpperCase()), editor: true, rest: '' }
  return null
}

// Spaces before a line break go (each run looked at once: `[ \t]+\n` reads a long run of spaces again from every one of them).
const clean = text => text.replace(/[ \t]+/g, (run, at) => text[at + run.length] === '\n' ? '' : run).replace(/\n{3,}/g, '\n\n').trim()

/** The points of one reviewer's report. */
function splitPoints(body) {
  const lines = body.split('\n')
  const marked = lines.some(line => NUMBERED.test(line) || NUMBERED_TIGHT.test(line) || LABELLED.test(line) || BULLET.test(line))
  const points = []
  let section = ''
  let current = null
  let expected = 1
  const open = (text, kind) => { current = { section, text, kind }; points.push(current) }
  const add = line => { if (current) current.text += `\n${line}`; else if (line.trim()) open(line, 'text') }
  for (const line of lines) {
    if (NOISE.test(line)) continue
    if (CLOSING.test(line)) break
    const heading = line.match(SECTION)
    if (heading) { section = heading[1].trim(); current = null; expected = 1; continue }
    const labelled = line.match(LABELLED)
    if (labelled) { expected = Number(labelled[1]) + 1; open(line.slice(labelled[0].length), 'point'); continue }
    const numbered = line.match(NUMBERED) ?? line.match(NUMBERED_TIGHT)
    if (numbered) {
      const number = Number(numbered[1] ?? numbered[2])
      // A number continues the list (or restarts it at 1); anything else is a sentence that happens to start with a number.
      if (number === expected || number === 1) { expected = number + 1; open(line.slice(numbered[0].length), 'point'); continue }
    }
    if (BULLET.test(line) && !/^\s*[-–—]\s*\d/.test(line)) { open(line.replace(BULLET, ''), 'point'); continue }
    if (!marked && !line.trim()) { current = null; continue } // an unmarked report: one point per paragraph
    add(line)
  }
  const out = []
  for (const point of points) {
    const text = clean(point.text)
    if (!text) continue
    // A short lead-in ("Dear authors,") or a greeting is not a point: it joins what follows, or is dropped at the end.
    const previous = out.at(-1)
    if (previous?.pending) { previous.text = `${previous.text}\n\n${text}`; previous.pending = false; previous.section ||= point.section; continue }
    out.push({ section: point.section, text, pending: point.kind === 'text' && text.length < 40 && /[:：,，]$/.test(text) && !/[.。?？!！]/.test(text) })
  }
  return out.filter(point => !(point.pending && GREETING.test(point.text)) && !GREETING.test(point.text.split('\n')[0]) || point.text.length > 200)
    .map(({ section, text }) => ({ section, text }))
}

/**
 * The text of a decision letter → `{ letter, reviewers: [{ name, editor?, points: [{ section, text }] }] }`.
 * `letter` is what precedes the first report (the editor's covering text). The
 * split follows the letter's own headings and numbering; it is meant to be
 * looked over and corrected before the points are kept.
 */
export function parseReviews(input) {
  const text = String(input ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
  const reviewers = []
  const head = []
  let current = null
  // After "Sincerely," come a name and a title — "The Editor", a journal — until the next report begins: none of it is a point.
  let signedOff = false
  for (const line of text.split('\n')) {
    const heading = reviewerHeading(line)
    if (heading && !(signedOff && heading.editor && !heading.rest)) {
      signedOff = false
      current = { name: heading.name, ...(heading.editor ? { editor: true } : {}), lines: heading.rest ? [heading.rest] : [] }
      reviewers.push(current)
      continue
    }
    if (CLOSING.test(line)) signedOff = true
    if (!current) head.push(line)
    else if (!signedOff) current.lines.push(line)
  }
  // No heading at all: the whole text is one reviewer's report.
  if (!reviewers.length && clean(head.join('\n'))) return { letter: '', reviewers: [{ name: 'Reviewer 1', points: splitPoints(head.join('\n')) }].filter(reviewer => reviewer.points.length) }
  const seen = new Map()
  const out = []
  for (const reviewer of reviewers) {
    const points = splitPoints(reviewer.lines.join('\n'))
    if (!points.length) continue
    // The same reviewer under two headings ("Reviewer 1 — major", "Reviewer 1 — minor") is one reviewer.
    const known = seen.get(reviewer.name)
    if (known) known.points.push(...points)
    else { const entry = { name: reviewer.name, ...(reviewer.editor ? { editor: true } : {}), points }; seen.set(reviewer.name, entry); out.push(entry) }
  }
  return { letter: clean(head.join('\n')), reviewers: out }
}

/** The heading a line of a LaTeX source stands under (the nearest \chapter, \section … above it), or ''. `line` counts from 0. */
export function headingBefore(text, line) {
  const { lines, headings } = headingsOf(String(text ?? ''))
  const at = Math.min(line, lines.length - 1)
  // The last heading on a line at or above this one.
  let low = 0
  let high = headings.length
  while (low < high) { const middle = (low + high) >> 1; if (headings[middle].line <= at) low = middle + 1; else high = middle }
  return low ? headings[low - 1].title : ''
}

/**
 * A text's lines, kept for the texts last asked about (a change is asked about hunk by hunk, each time with the whole
 * of both texts: splitting them again per hunk made a long diff cost the product of its hunks and the file).
 */
const kept = []
function linesOf(text) {
  let entry = kept.find(candidate => candidate.text === text)
  if (!entry) { entry = { text, lines: text.split('\n') }; kept.unshift(entry); kept.length = Math.min(kept.length, 4) }
  return entry
}

/** The first heading of each line that has one (\chapter … \subsubsection, on one line), in order. */
function headingsOf(text) {
  const entry = linesOf(text)
  if (!entry.headings) {
    entry.headings = []
    let line = 0
    let newline = text.indexOf('\n')
    for (const heading of commandsIn(text, /\\(?:chapter|section|subsection|subsubsection)\*?(?=[[{])/g, { optional: 1, line: true })) {
      while (newline >= 0 && newline < heading.index) { line += 1; newline = text.indexOf('\n', newline + 1) }
      if (entry.headings.at(-1)?.line !== line) entry.headings.push({ line, title: heading.argument.trim().slice(0, 200) })
    }
  }
  return entry
}

/** "R2.3", "E.1": how a point is referred to in threads and in the letter. */
export function pointLabel(reviewerIndex, number, editor = false) {
  return editor ? `E.${number}` : `R${reviewerIndex}.${number}`
}

/* ------------------------------ the letter ------------------------------ */

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/
const TEX_SPECIAL = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '%': '\\%', '#': '\\#', _: '\\_', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}', '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}' }

/** Plain text → LaTeX that prints it as written. */
export function escapeTex(text) {
  return String(text ?? '').replace(/[\\{}$&%#_^~<>|]/g, char => TEX_SPECIAL[char])
}

/** What a `\ref` prints: the number of its target when the document's labels are known (`labels`: key → number), else the key. */
const refText = (command, key, labels) => {
  const number = labels?.[key.trim()]
  if (number === undefined || number === null || number === '') return `(${key.trim()})`
  return /^eqref/.test(command) ? `(${number})` : String(number)
}
/** What a `\cite` prints in a document that has no bibliography of its own (`cites`: key → "He et al., 2022"). */
const citeText = (keys, cites) => `[${keys.split(',').map(key => key.trim()).filter(Boolean).map(key => cites?.[key] ?? key).join('; ')}]`

/**
 * An author's answer → LaTeX: it is prose, but may hold `$…$`, `\cite{…}`,
 * `\ref{…}` and simple formatting commands, which are kept; everything else
 * that TeX would trip over is escaped. The letter is a document of its own:
 * a reference is printed as its number in the manuscript and a citation as
 * author and year (`labels`, `cites`), since neither would resolve there.
 */
export function responseTex(text, { labels, cites } = {}) {
  // What is kept as typed — $$…$$, $…$ and \cite[…]{…}, \ref{…}, \textbf{…} … on one line — as the expression
  //   (\$\$[^$]+\$\$|\$[^$\n]+\$|\\(?:cite[a-z]*|ref|eqref|autoref|cref|Cref|textbf|textit|emph|texttt|url)\*?(?:\[[^\]\n]*\])*\{[^{}\n]*\})
  // splits a text, read in one pass (shared/texscan.js).
  const source = String(text ?? '')
  const parts = []
  let at = 0
  for (const piece of leftmost([displayDollars(source), inlineMathReader(source), commandReader(source, /\\(?:cite[a-z]*|ref|eqref|autoref|cref|Cref|textbf|textit|emph|texttt|url)\*?(?=[[{])/g, { plain: true, line: true })])) {
    parts.push(source.slice(at, piece.index), source.slice(piece.index, piece.end))
    at = piece.end
  }
  parts.push(source.slice(at))
  return parts.map((part, index) => {
    if (!(index % 2)) return part.replace(/[{}&%#_^~<>|]|\\(?![%&#_{}$])/g, char => char === '~' ? '~' : TEX_SPECIAL[char])
    const command = part.match(/^\\(cite[a-z]*|ref|eqref|autoref|cref|Cref)\*?(?:\[[^\]\n]*\])*\{([^{}\n]*)\}$/)
    if (!command) return part
    return escapeTex(/^cite/.test(command[1]) ? citeText(command[2], cites) : refText(command[1], command[2], labels))
  }).join('')
}

/** A reader of `$$…$$` with no $ inside and something in it (an expression's `\$\$[^$]+\$\$`). */
function displayDollars(text) {
  return from => {
    for (let index = text.indexOf('$$', from); index >= 0; index = text.indexOf('$$', index + 1)) {
      const stop = text.indexOf('$', index + 2)
      if (stop < 0) return null
      if (stop > index + 2 && text[stop + 1] === '$') return { index, end: stop + 2 }
    }
    return null
  }
}

const paragraphs = (text, convert) => String(text ?? '').trim().split(/\n\s*\n/).map(part => convert(part.trim()).replace(/\n/g, '\n')).filter(Boolean).join('\n\n')

const MATH_ENVIRONMENTS = 'equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat'
/**
 * The formulas of a text, as the expression
 *   \$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\\begin\{(equation|…)(\*?)\}[\s\S]*?\\end\{\1\2\}
 * finds them, read in one pass (the expression reads on to the end of the text from every opening that never closes).
 */
const formulasIn = text => leftmost([
  delimitedReader(text, '$$', '$$', { filled: true }), inlineMathReader(text), delimitedReader(text, '\\(', '\\)', { filled: true }),
  delimitedReader(text, '\\[', '\\]', { filled: true }), environmentReader(text, MATH_ENVIRONMENTS),
])

/** `\footnote{…}` (no braces inside) with the white space before it, said in passing: not part of the sentence it hangs on. */
function footnotesSaid(text) {
  let out = ''
  let from = 0
  for (const note of commandsIn(text, /\\footnote(?=\{)/g, { optional: 0, plain: true })) {
    let start = note.index
    while (start > from && /\s/.test(text[start - 1])) start -= 1
    out += text.slice(from, start) + (CJK.test(note.argument) ? `（脚注：${note.argument.trim()}）` : ` (footnote: ${note.argument.trim()})`)
    from = note.end
  }
  return out + text.slice(from)
}

/**
 * LaTeX source as a reader would say it: formatting commands dropped,
 * citations and references as they print (`labels`, `cites`; by their key
 * when unknown), formulas left exactly as typed.
 */
export function plainTex(source, { labels, cites } = {}) {
  const text = String(source ?? '').replace(/(^|[^\\])%.*$/gm, '$1')
  // Commands with their arguments are read by shared/texscan.js: an expression for a whole \cite[…]{…} costs the square of a text of unclosed ones.
  const prose = part => {
    let out = replaceCommands(part, /\\(?:cite[a-zA-Z]*|parencite|textcite|autocite|footcite)\*?(?=[[{])/g, {}, command => citeText(command.argument, cites))
    out = replaceCommands(out, /\\(ref|eqref|autoref|cref|Cref|pageref)\*?(?=\{)/g, { optional: 0 }, command => refText(command.match[1], command.argument, labels))
    out = replaceCommands(out, /\\label(?=\{)/g, { optional: 0 }, '').replace(/\\(?:item)\b\s*/g, '• ')
    out = replaceCommands(out, /\\(?:begin|end)(?=\{)/g, { optional: 0, trailing: true }, '')
    for (let pass = 0; pass < 4; pass += 1) {
      out = footnotesSaid(out.replace(/\\(?:textbf|textit|emph|texttt|textsc|textrm|textsf|underline|mbox|text|section|subsection|subsubsection|paragraph|caption)\*?\{([^{}]*)\}/g, '$1'))
    }
    // Spaces TeX is told to make (`i.e.\ the`, `\,`) are spaces; `\@` prints nothing.
    return out.replace(/\\([%&#_{}$])/g, '$1').replace(/~/g, ' ').replace(/\\\\/g, '\n').replace(/\\[ ,;:]/g, ' ').replace(/\\[@!]/g, '')
  }
  let out = ''
  let at = 0
  for (const formula of formulasIn(text)) {
    out += prose(text.slice(at, formula.index))
    // A display environment: its body, without the label it carries.
    out += formula.name ? replaceCommands(formula.body, /\\label(?=\{)/g, { optional: 0 }, '').trim() : text.slice(formula.index, formula.end)
    at = formula.end
  }
  out += prose(text.slice(at))
  return out.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

const WIDE = '\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef“”‘’'
/** The source's line breaks inside a passage, as a reader sees them: a space, or nothing between two Chinese characters. */
export const joinLines = text => String(text ?? '').replace(new RegExp(`([${WIDE}])[ \\t]*\\n[ \\t]*(?=[${WIDE}])`, 'g'), '$1').replace(/\s+/g, space => space.includes('\n') ? ' ' : space)

// Where a sentence ends: its mark, any closing quote or bracket, then space and the start of another (not after "Fig." or "et al.").
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|et al|cf|vs|resp|approx|Fig|Figs|Eq|Eqs|Sec|Tab|No|Dr|Prof|Ref|Refs))[.!?]["'”’)\]]*\s+(?=["'“‘(\[]?[A-Z\\$])|[。！？][”’）」』]*/g
const sentences = text => {
  const out = []
  let at = 0
  // Inside braces (a footnote has sentences of its own) and inside a formula nothing ends.
  let depth = 0
  let math = false
  let scanned = 0
  const scan = to => {
    for (; scanned < to; scanned += 1) {
      const char = text[scanned]
      if (char === '\\') { scanned += 1; continue }
      if (char === '{') depth += 1
      else if (char === '}') depth = Math.max(0, depth - 1)
      else if (char === '$') math = !math
    }
  }
  for (const match of text.matchAll(SENTENCE_END)) {
    scan(match.index)
    if (depth || math) continue
    out.push(text.slice(at, match.index + match[0].length))
    at = match.index + match[0].length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}
const BREAKS_PARAGRAPH = /^\s*(?:$|\\(?:begin|end|section|subsection|subsubsection|chapter|paragraph|item|caption|label|\[|\])|%)/
// Environments whose lines are not sentences.
const NOT_PROSE = /^(?:tabular[xy*]?|longtable|array|equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|math|split|cases|[pbvBV]?matrix|verbatim|lstlisting|minted|tikzpicture|axis|algorithm|algorithmic|algorithm2e|thebibliography|filecontents)\*?$/
// How far a paragraph is read around a change: one that runs on for more lines either way, or holds more characters, is quoted by its lines.
const PARAGRAPH_LINES = 400
const PARAGRAPH_CHARACTERS = 20_000
/** The innermost environment line `index` of `lines` stands in, or ''. */
function environmentAt(lines, index) {
  // Asked hunk after hunk of one text: the environments open so far are kept and read on from, not read again from the top.
  let state = environments.get(lines)
  if (!state || state.upto > index) environments.set(lines, state = { upto: 0, open: [] })
  for (; state.upto < index && state.upto < lines.length; state.upto += 1) {
    const line = lines[state.upto]
    if (!line.includes('\\begin') && !line.includes('\\end')) continue
    for (const command of commandsIn(line.replace(/(^|[^\\])%.*$/, '$1'), /\\(begin|end)(?=\{)/g, { optional: 0 })) {
      if (command.match[1] === 'begin') state.open.push(command.argument)
      else if (state.open.at(-1) === command.argument) state.open.pop()
    }
  }
  return state.open.at(-1) ?? ''
}
const environments = new WeakMap()

/**
 * A change as a letter quotes it: the sentences it touches, whole, before
 * and after — not the lines of the diff, which start and stop in the middle
 * of sentences. `hunk`: line ranges `oldStart`…`oldEnd` in `oldText` and
 * `newStart`…`newEnd` in `newText` (lines from 0, ends exclusive). A change
 * that is no prose (an equation, rows of a table), or whose sentences run
 * long, is quoted by its lines as before.
 */
export function changedSentences(oldText, newText, hunk) {
  const lines = (hunk.removed ?? []).join('\n')
  const added = (hunk.added ?? []).join('\n')
  const whole = (text, from, to) => {
    const all = linesOf(String(text ?? '')).lines
    let [start, end] = [from, to]
    // An insertion stands between two lines: it belongs to the paragraph around it.
    // A paragraph of hundreds of lines is not prose to quote by the sentence (null): each hunk of a long diff would read all of it again.
    while (start > 0 && !BREAKS_PARAGRAPH.test(all[start - 1])) { if (from - start >= PARAGRAPH_LINES) return null; start -= 1 }
    while (end < all.length && !BREAKS_PARAGRAPH.test(all[end])) { if (end - to >= PARAGRAPH_LINES) return null; end += 1 }
    const passage = all.slice(start, end).join('\n')
    return passage.length > PARAGRAPH_CHARACTERS ? null : passage
  }
  const touched = [...(hunk.removed ?? []), ...(hunk.added ?? [])]
  if (!touched.length || touched.some(line => BREAKS_PARAGRAPH.test(line) && line.trim())) return { before: lines, after: added }
  if (NOT_PROSE.test(environmentAt(linesOf(String(newText ?? '')).lines, hunk.newStart)) || NOT_PROSE.test(environmentAt(linesOf(String(oldText ?? '')).lines, hunk.oldStart))) return { before: lines, after: added }
  const [paragraphBefore, paragraphAfter] = [whole(oldText, hunk.oldStart, hunk.oldEnd), whole(newText, hunk.newStart, hunk.newEnd)]
  if (paragraphBefore === null || paragraphAfter === null) return { before: lines, after: added }
  const [before, after] = [sentences(paragraphBefore), sentences(paragraphAfter)]
  let head = 0
  while (head < before.length && head < after.length && before[head].trim() === after[head].trim()) head += 1
  let tail = 0
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail].trim() === after[after.length - 1 - tail].trim()) tail += 1
  // Prose: the source's line breaks inside a sentence are spaces to the reader.
  const flow = parts => joinLines(parts.join('')).trim()
  const [was, now] = [flow(before.slice(head, before.length - tail)), flow(after.slice(head, after.length - tail))]
  if ((!was && !now) || was.length > 1500 || now.length > 1500) return { before: lines, after: added }
  return { before: was, after: now }
}

const STRINGS = {
  en: {
    title: 'Response to the Reviewers', manuscript: 'Manuscript', comment: 'Comment', response: 'Response', stop: '.', colon: ':', changes: 'Changes in the manuscript', was: 'Before', now: 'Now',
    opening: 'We thank the editor and the reviewers for their careful reading of our manuscript. Below we answer each comment in turn; the changes are marked in the revised manuscript.',
    noResponse: '(no response written yet)',
  },
  zh: {
    title: '审稿意见答复', manuscript: '稿件', comment: '意见', response: '答复', stop: '：', colon: '：', changes: '稿件中的修改', was: '修改前', now: '修改后',
    opening: '感谢编辑和各位审稿专家对本文的细致审阅。以下逐条答复各项意见，相应修改已在修改稿中标出。',
    noResponse: '（尚未填写答复）',
  },
}

/** The language a letter is written in: Chinese when the reviews are. */
export function letterLanguage(round) {
  const sample = round.reviewers.flatMap(reviewer => reviewer.points.map(point => point.text)).join(' ').slice(0, 4000)
  const han = (sample.match(new RegExp(CJK, 'g')) ?? []).length
  return han > sample.length * 0.2 ? 'zh' : 'en'
}

const shorten = (text, limit = 1500) => text.length > limit ? `${text.slice(0, limit).trimEnd()} …` : text

/**
 * The response letter.
 * `round`: { title, journal, manuscript, opening, closing, reviewers: [{ name, points: [{ label, text, response, changes: [{ path, location, before, after }] }] }] }
 * `format`: 'tex' (compiles on its own, whatever the reviewers and the changed passages contain), 'md', 'txt', or
 * 'doc' — the letter in the plainest LaTeX (headings, quotes, lists), which is what the Word exporter converts.
 * `labels` (label → its number in the manuscript) and `cites` (key → "He et al., 2022"): what `\ref` and `\cite` in
 * the answers and in the quoted changes print as, since the letter cannot resolve them itself.
 */
export function responseLetter(round, { format = 'tex', lang = letterLanguage(round), labels = {}, cites = {} } = {}) {
  const known = { labels, cites }
  const answer = text => responseTex(text, known)
  const s = STRINGS[lang] ?? STRINGS.en
  const opening = round.opening?.trim() || s.opening
  const heading = [round.journal, round.manuscript ? `${s.manuscript} ${round.manuscript}` : ''].filter(Boolean).join(' · ')
  const changesOf = point => (point.changes ?? []).map(change => ({ where: [change.path, change.location].filter(Boolean).join(' — '), before: shorten(plainTex(change.before, known)), after: shorten(plainTex(change.after, known)) })).filter(change => change.before || change.after)

  if (format === 'doc') {
    // For Word a quoted formula can be a formula: the exporter typesets what it can read and shows the rest as its source,
    // where the letter as LaTeX has to print it as typed (a macro of the paper would stop it compiling).
    const mathKept = text => text.split(/(\$[^$\n]+\$)/).map((part, index) => index % 2 ? part : escapeTex(part)).join('')
    const cjk = CJK.test(JSON.stringify(round))
    const out = [
      cjk ? '\\documentclass{ctexart}' : '\\documentclass{article}',
      `\\title{${escapeTex(s.title)}}`, '\\date{}', '\\begin{document}', '\\maketitle', '',
      ...([round.title, heading].filter(Boolean).length ? [`\\textit{${escapeTex([round.title, heading].filter(Boolean).join(' · '))}}`, ''] : []),
      paragraphs(opening, answer), '',
    ]
    for (const reviewer of round.reviewers) {
      out.push(`\\section*{${escapeTex(reviewer.name)}}`, '')
      for (const point of reviewer.points) {
        out.push(`\\subsection*{${escapeTex(`${s.comment} ${point.label}`)}}`, '', '\\begin{quote}', paragraphs(point.text, escapeTex), '\\end{quote}', '')
        out.push(`\\textbf{${escapeTex(s.response)}${s.stop}}${s.stop === '.' ? ' ' : ''}${point.response?.trim() ? paragraphs(point.response, answer) : `\\textit{${escapeTex(s.noResponse)}}`}`, '')
        const changes = changesOf(point)
        if (changes.length) {
          out.push(`\\textbf{${escapeTex(s.changes)}}`, '', '\\begin{itemize}')
          for (const change of changes) {
            out.push(`\\item ${[change.where ? `\\texttt{${escapeTex(change.where)}}.` : '', change.before ? `\\textbf{${escapeTex(s.was)}${s.colon}}${s.colon === ':' ? ' ' : ''}${mathKept(joinLines(change.before))}` : '', change.after ? `\\textbf{${escapeTex(s.now)}${s.colon}}${s.colon === ':' ? ' ' : ''}${mathKept(joinLines(change.after))}` : ''].filter(Boolean).join(' ')}`)
          }
          out.push('\\end{itemize}', '')
        }
      }
    }
    if (round.closing?.trim()) out.push(paragraphs(round.closing, answer), '')
    out.push('\\end{document}', '')
    return out.join('\n')
  }

  if (format === 'tex') {
    const cjk = CJK.test(JSON.stringify(round))
    const out = [
      ...(cjk ? ['% !TEX program = xelatex', '\\documentclass[11pt,fontset=fandol]{ctexart}'] : ['\\documentclass[11pt]{article}', '\\usepackage[T1]{fontenc}']),
      '\\usepackage[margin=1in]{geometry}', '\\usepackage{amsmath,amssymb}', '\\usepackage{xcolor}',
      '\\setlength{\\parindent}{0pt}', '\\setlength{\\parskip}{0.6em}',
      '\\definecolor{point}{HTML}{1F3A5F}', '\\definecolor{change}{HTML}{1A5E2E}', '\\definecolor{was}{HTML}{8A1F1F}',
      '\\newcommand{\\reviewpoint}[2]{\\par\\medskip{\\bfseries\\color{point}#1\\par}{\\itshape #2\\par}}',
      `\\newcommand{\\response}[1]{\\par\\textbf{#1${s.stop}}${s.stop === '.' ? '\\ ' : ''}}`,
      `\\newcommand{\\changed}[3]{\\par\\begingroup\\leftskip=1.5em\\small\\textbf{#1${s.colon === ':' ? '' : s.colon}}${s.colon === ':' ? '\\ ' : ''}\\color{#2}#3\\par\\endgroup}`,
      '\\begin{document}',
      `\\begin{center}{\\Large\\bfseries ${escapeTex(s.title)}}${round.title ? `\\\\[0.4em]{\\large ${escapeTex(round.title)}}` : ''}${heading ? `\\\\[0.3em]${escapeTex(heading)}` : ''}\\end{center}`,
      '', paragraphs(opening, answer), '',
    ]
    for (const reviewer of round.reviewers) {
      out.push(`\\section*{${escapeTex(reviewer.name)}}`, '')
      for (const point of reviewer.points) {
        out.push(`\\reviewpoint{${escapeTex(`${s.comment} ${point.label}`)}}{${paragraphs(point.text, escapeTex).replace(/\n\n/g, '\\par\n')}}`, '')
        out.push(`\\response{${escapeTex(s.response)}}${point.response?.trim() ? paragraphs(point.response, answer) : `\\textit{${escapeTex(s.noResponse)}}`}`, '')
        const changes = changesOf(point)
        if (changes.length) out.push(`\\par\\textbf{${escapeTex(s.changes)}}`)
        for (const change of changes) {
          if (change.where) out.push(`\\par{\\small\\texttt{${escapeTex(change.where)}}}`)
          if (change.before) out.push(`\\changed{${escapeTex(s.was)}}{was}{${escapeTex(change.before).replace(/\n+/g, '\\par ')}}`)
          if (change.after) out.push(`\\changed{${escapeTex(s.now)}}{change}{${escapeTex(change.after).replace(/\n+/g, '\\par ')}}`)
        }
        if (changes.length) out.push('')
      }
    }
    if (round.closing?.trim()) out.push(paragraphs(round.closing, answer), '')
    out.push('\\end{document}', '')
    return out.join('\n')
  }

  const md = format === 'md'
  const quote = text => md ? text.split('\n').map(line => `> ${line}`).join('\n') : text
  const out = [md ? `# ${s.title}` : s.title.toUpperCase(), ...(round.title ? [md ? `**${round.title}**` : round.title] : []), ...(heading ? [heading] : []), '', opening, '']
  for (const reviewer of round.reviewers) {
    out.push(md ? `## ${reviewer.name}` : `${reviewer.name}\n${'-'.repeat(Math.max(8, reviewer.name.length))}`, '')
    for (const point of reviewer.points) {
      out.push(md ? `**${s.comment} ${point.label}**` : `${s.comment} ${point.label}`, '', quote(point.text.trim()), '')
      out.push(`${md ? `**${s.response}${s.stop}**` : `${s.response}${s.colon}`}${s.colon === ':' ? ' ' : ''}${point.response?.trim() ? plainTex(point.response, known) : s.noResponse}`, '')
      const changes = changesOf(point)
      if (changes.length) out.push(md ? `**${s.changes}**` : `${s.changes}${s.colon}`, '')
      for (const change of changes) {
        if (change.where) out.push(md ? `\`${change.where}\`` : change.where)
        if (change.before) out.push(`${md ? '- ' : '  '}${s.was}${s.colon}${s.colon === ':' ? ' ' : ''}${joinLines(change.before)}`)
        if (change.after) out.push(`${md ? '- ' : '  '}${s.now}${s.colon}${s.colon === ':' ? ' ' : ''}${joinLines(change.after)}`)
        out.push('')
      }
    }
  }
  if (round.closing?.trim()) out.push(round.closing.trim(), '')
  return out.join('\n').replace(/\n{3,}/g, '\n\n')
}
