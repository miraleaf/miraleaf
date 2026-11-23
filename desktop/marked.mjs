import fs from 'node:fs'
import path from 'node:path'

/**
 * What latexdiff needs to mark a manuscript written in Chinese, Japanese or
 * Korean. It compares word by word and takes a word to be what stands between
 * spaces, so a sentence without spaces is one word: a changed character would
 * strike out the whole sentence. The text is therefore cut into words first
 * (a space between them, which is taken out again afterwards), and the marks
 * use xeCJK's own underline and strike-out, which break lines inside CJK text
 * where ulem's do not.
 */

const HAN = '\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u3040-\\u30ff\\uac00-\\ud7af'
const PUNCT = '\\u3000-\\u303f\\uff00-\\uffef\\u2018\\u2019\\u201c\\u201d\\u2026\\u2014'
const RUN = new RegExp(`[${HAN}${PUNCT}]{2,}`, 'g')
const HAN_RUN = new RegExp(`[${HAN}]+|[${PUNCT}]`, 'g')
const HAN_CHAR = new RegExp(`[${HAN}]`, 'g')

/** Whether a LaTeX source is CJK writing: it loads a CJK package or class, or a good part of its letters are CJK. */
export function isCjk(source) {
  if (/\\documentclass(?:\[[^\]]*\])?\{ctex(?:art|rep|book|beamer)\}|\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(?:ctex|xeCJK|CJKutf8|CJK|luatexja[a-z-]*|kotex)\b[^}]*\}/.test(source)) return true
  const han = source.match(HAN_CHAR)?.length ?? 0
  return han > 20 && han > (source.match(/[A-Za-z]/g)?.length ?? 0) * 0.15
}

// Left as written: comments, verbatim material, mathematics, and the arguments of commands that name something
// (a label, a file, a citation key, an environment) rather than say something.
const KEEP = new RegExp([
  String.raw`(?<!\\)%[^\n]*`,
  String.raw`\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment|tikzpicture|filecontents\*?)\}[\s\S]*?\\end\{\1\}`,
  String.raw`\\verb\*?([^a-zA-Z\s])[^\n]*?\2`,
  String.raw`\\begin\{(equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|math)\*?\}[\s\S]*?\\end\{\3\*?\}`,
  String.raw`\$\$[\s\S]*?\$\$`, String.raw`(?<!\\)\$[^$\n]*\$`, String.raw`\\\[[\s\S]*?\\\]`, String.raw`\\\([\s\S]*?\\\)`,
  String.raw`\\(?:label|ref|eqref|pageref|autoref|[cC]ref|nameref|cite[a-zA-Z]*|parencite|textcite|autocite|footcite|nocite|includegraphics|includesvg|includepdf|input|include|includeonly|subfile|bibliography|bibliographystyle|addbibresource|url|href|hyperref|hypertarget|hyperlink|begin|end|usepackage|RequirePackage|documentclass|graphicspath|(?:re|provide)?newcommand|def|setlength|setcounter|newtheorem|index|pagestyle|lstinputlisting|verbatiminput|ctexset|setCJK[a-z]*font|set(?:main|sans|mono)font|newfontfamily)\*?(?:\s*\[[^\]]*\])*(?:\s*\{[^{}]*\})*`,
].join('|'), 'g')

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
const words = run => segmenter ? [...segmenter.segment(run)].map(part => part.segment) : [...run]

function spaceText(text) {
  return text.replace(RUN, run => run.match(HAN_RUN).flatMap(piece => piece.length > 1 ? words(piece) : [piece]).join(' '))
}

/** A space between the words of CJK text, in the body of the document only, so that a word-by-word comparison sees words. */
export function spaceCjk(source) {
  const start = source.indexOf('\\begin{document}')
  const head = start < 0 ? '' : source.slice(0, start)
  const body = start < 0 ? source : source.slice(start)
  let out = ''
  let last = 0
  for (const match of body.matchAll(KEEP)) {
    out += spaceText(body.slice(last, match.index)) + match[0]
    last = match.index + match[0].length
  }
  return head + out + spaceText(body.slice(last))
}

const CJK_CHAR = `[${HAN}${PUNCT}]`
const BETWEEN = new RegExp(`(${CJK_CHAR}) (?=${CJK_CHAR}|\\\\DIF(?:add|del)begin\\b)`, 'g')

/** Take those spaces out of latexdiff's output: between CJK characters, and before a mark that follows one. */
export const unspaceCjk = source => source.replace(BETWEEN, '$1')

/**
 * Definitions for the commands latexdiff writes into a marked-up manuscript, for a XeLaTeX
 * document that loads xeCJK (ctex does): ulem's underline cannot break Chinese text,
 * xeCJKfntef's can. Added text is blue with a wavy line under it, removed text red and
 * struck through; in floats the same; the markers around a changed stretch draw nothing.
 */
const CJK_MARK = (name, colour, line) => `\\providecommand{\\${name}}[1]{{\\color{${colour}}\\${line}[format=\\color{${colour}},textformat=\\color{${colour}}]{#1}}}`
const CJK_MARKERS = ['add', 'del', 'mod'].flatMap(kind => ['begin', 'end'].map(edge => `${kind}${edge}`))
export const CJK_PREAMBLE = [
  String.raw`\RequirePackage[normalem]{ulem}`,
  String.raw`\RequirePackage{color}`,
  String.raw`\RequirePackage{xeCJKfntef}`,
  CJK_MARK('DIFadd', 'blue', 'CJKunderwave'),
  CJK_MARK('DIFdel', 'red', 'CJKsout'),
  String.raw`\providecommand{\DIFaddFL}{\DIFadd}`,
  String.raw`\providecommand{\DIFdelFL}{\DIFdel}`,
  ...[...CJK_MARKERS, ...CJK_MARKERS.filter(name => !name.startsWith('mod')).map(name => `${name}FL`)].map(name => `\\providecommand{\\DIF${name}}{}`),
  '',
].join('\n')

/*
 * One file from a document of many, for latexdiff to compare: what the main file brings in is put where the
 * command stands, as TeX would read it. Written here rather than left to latexdiff's own option for it, which
 * follows a name wherever it points (`../../../.ssh/…` included; TeX's own sandbox, openin_any=p, would refuse),
 * so that the marked PDF would carry that file to the project. Here every file read lies inside the build
 * directory of its side; a command naming anything else, or a file that is not there, stays as written, for TeX
 * to deal with.
 *
 * The rules are TeX's and the packages':
 *   \input{name}            name.tex, else name, looked for from the main file's folder (TeX's working directory);
 *                           reading stops at the end of a line that holds \endinput; the end of the file is the
 *                           end of a line (a space)
 *   \include{name}          name.tex between two \clearpage; left alone when \includeonly does not list it
 *   \import{dir}{name}      (import) dir from the main file's folder; \subimport from the folder in force; what
 *   \inputfrom, …           the file itself brings in is looked for in dir first; the \include… forms clear the page
 *   \subfile{name}          (subfiles) the body of that document, its own folder in force inside it
 *   \bibliography{…}        the .bbl BibTeX wrote for the main file, when there is one
 *   \verbatiminput{file}    (verbatim, listings) the file as the environment of the same kind, so that a change
 *   \lstinputlisting{file}  inside it is seen
 * Nothing is touched in a comment, in \verb or in a verbatim environment, nor after \end{document}.
 */

const VERBATIM = /^(?:verbatim\*?|Verbatim\*?|BVerbatim|LVerbatim|lstlisting|minted|comment|filecontents\*?)$/
const FOLDED = new Set(['verb', 'begin', 'end', 'endinput', 'includeonly', 'input', 'include', 'subfile', 'bibliography', 'verbatiminput', 'lstinputlisting', 'import', 'inputfrom', 'includefrom', 'subimport', 'subinputfrom', 'subincludefrom'])
const IMPORTS = { import: [false, false], inputfrom: [false, false], includefrom: [false, true], subimport: [true, false], subinputfrom: [true, false], subincludefrom: [true, true] }

/** The index after the line `at` is on (after its line break; the text's length on the last line). */
const afterLine = (text, at) => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end + 1 }

/** `{…}` at `at` (spaces before it allowed), braces inside matched: [what is inside, the index after it], or null. */
function braced(text, at) {
  while (text[at] === ' ' || text[at] === '\t') at++
  if (text[at] !== '{') return null
  let depth = 0
  for (let i = at; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\') i++
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return [text.slice(at + 1, i), i + 1]
    else if (ch === '\n' && text[i + 1] === '\n') return null
  }
  return null
}

/** `[…]` at `at`, kept whole with its brackets: [the text, the index after it]; ['', at] when there is none. */
function bracketed(text, at) {
  if (text[at] !== '[') return ['', at]
  let depth = 0
  for (let i = at; i < text.length && text[i] !== '\n'; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}') depth--
    else if (text[i] === ']' && depth === 0) return [text.slice(at, i + 1), i + 1]
  }
  return ['', at]
}

/** Where the first `word` stands that no `%` precedes on its line, from `from` on; -1 if none. */
function findWord(text, word, from = 0) {
  for (let at = text.indexOf(word, from); at >= 0; at = text.indexOf(word, at + 1)) {
    const lineStart = Math.max(from, text.lastIndexOf('\n', at - 1) + 1)
    if (!text.slice(lineStart, at).includes('%')) return at
  }
  return -1
}

/** Preamble, body and what follows \end{document}; `split` false when the text is not a whole document. */
export function splitDocument(text) {
  const begin = findWord(text, '\\begin{document}')
  const rest = begin + '\\begin{document}'.length
  const end = begin < 0 ? -1 : findWord(text, '\\end{document}', rest)
  if (end < 0) return { preamble: '', body: text, post: '', split: false }
  return { preamble: text.slice(0, begin), body: text.slice(rest, end), post: text.slice(end + '\\end{document}'.length), split: true }
}

/**
 * The main file `main` of the build directory `root` with what it brings in folded into it, reading nothing
 * outside `root`. `transform(text, file)` is applied to each file read as LaTeX (the CJK spacing). At most
 * `maxBytes` are read and `maxDepth` levels followed (a file that brings itself in again would otherwise never
 * end); what lies beyond stays as the command.
 */
export function flattenTex(root, main, { transform = text => text, maxDepth = 20, maxBytes = 50 * 1024 * 1024 } = {}) {
  const base = path.resolve(root)
  const within = file => { const target = path.resolve(file); return target.startsWith(base + path.sep) ? target : null }
  const isFile = file => { try { return fs.statSync(file).isFile() } catch { return false } }
  const mainFile = within(path.join(base, main))
  if (!mainFile || !isFile(mainFile)) throw new Error('main file not found')
  const home = path.dirname(mainFile)
  let budget = maxBytes
  const raw = file => {
    const text = fs.readFileSync(file, 'utf8')
    budget -= Buffer.byteLength(text)
    return text
  }
  const latex = file => transform(raw(file), file)
  /** The first of `names` that is a file of the build, looked for in each of `folders` in turn. */
  const find = (folders, names) => {
    if (budget <= 0) return null
    for (const folder of folders) for (const name of names) { const file = within(path.resolve(folder, name)); if (file && isFile(file)) return file }
    return null
  }
  const texNames = name => (/\.tex$/i.test(name) ? [name] : [`${name}.tex`, name])
  let only = null   // the names \includeonly lists, once the preamble has said so

  /**
   * `text` as TeX would read it. `folders`: where names are looked for, the folder in force first. `whole`: the text
   * is a file read to its end (\endinput counts, and its end is the end of a line); otherwise it is the main file,
   * read up to \end{document}.
   */
  function fold(text, folders, depth, whole) {
    let out = ''
    let at = 0
    let ended = false
    const special = /[%\\]/g
    while (at < text.length) {
      special.lastIndex = at
      const next = special.exec(text)
      if (!next) break
      out += text.slice(at, next.index)
      at = next.index
      if (text[at] === '%') { const end = afterLine(text, at); out += text.slice(at, end); at = end; continue }
      const command = /^\\([A-Za-z@]+)(\*?)/.exec(text.slice(at, at + 40))
      if (!command) { out += text.slice(at, at + 2); at += 2; continue }   // \%, \\, \{ …
      const [, name, star] = command
      const after = at + command[0].length
      const keep = () => { out += command[0]; at = after }
      if (!FOLDED.has(name)) { keep(); continue }
      const group = braced(text, after)
      const bring = (content, paged, resume) => { const [put, next] = place(content, paged, text, resume); out += put; at = next }

      if (name === 'verb') {
        const close = text.indexOf(text[after], after + 1)
        const end = close < 0 || close > afterLine(text, after) ? after : close + 1
        out += text.slice(at, end); at = end
      } else if (name === 'begin' && group && VERBATIM.test(group[0])) {
        const close = text.indexOf(`\\end{${group[0]}}`, group[1])
        const end = close < 0 ? text.length : close
        out += text.slice(at, end); at = end
      } else if (name === 'end' && group?.[0] === 'document' && !whole) {
        break
      } else if (name === 'endinput' && whole) {
        const end = afterLine(text, after)
        out += text.slice(after, end); at = text.length; ended = true
      } else if (name === 'includeonly' && group) {
        only = new Set(group[0].split(',').map(item => item.trim()).filter(Boolean))
        keep()
      } else if ((name === 'input' || name === 'include') && !star && group) {
        const target = group[0].trim()
        const paged = name === 'include'
        const file = paged && only && !only.has(target) ? null : depth < maxDepth ? find(folders, paged ? [`${target}.tex`] : texNames(target)) : null
        if (!file) { keep(); continue }
        bring(fold(latex(file), folders, depth + 1, true), paged, group[1])
      } else if (IMPORTS[name] && !star && group) {
        const [relative, paged] = IMPORTS[name]
        const second = braced(text, group[1])
        const folder = second && path.resolve(relative ? folders[0] : home, group[0].trim())
        const file = second && depth < maxDepth ? find([folder], texNames(second[0].trim())) : null
        if (!file) { keep(); continue }
        bring(fold(latex(file), [folder, ...folders.filter(entry => entry !== folder)], depth + 1, true), paged, second[1])
      } else if (name === 'subfile' && !star && group) {
        const file = depth < maxDepth ? find([folders[0]], texNames(group[0].trim())) : null
        if (!file) { keep(); continue }
        const folder = path.dirname(file)
        const { body, split } = splitDocument(latex(file))
        bring(fold(split ? body.replace(/^\n/, '') : body, [folder, ...folders.filter(entry => entry !== folder)], depth + 1, true), false, group[1])
      } else if (name === 'bibliography' && !star && group) {
        const file = find([home], [`${path.basename(mainFile).replace(/\.tex$/i, '')}.bbl`])
        if (!file) { keep(); continue }
        bring(raw(file), false, group[1])
      } else if (name === 'verbatiminput' || name === 'lstinputlisting') {
        const [options, from] = name === 'lstinputlisting' ? bracketed(text, after) : ['', after]
        const named = braced(text, from)
        const environment = name === 'lstinputlisting' ? 'lstlisting' : `verbatim${star}`
        const file = named && (name === 'verbatiminput' || !star) ? find(folders, [named[0].trim()]) : null
        const content = file ? raw(file) : null
        if (content === null || content.includes(`\\end{${environment}}`)) { keep(); continue }
        out += `\\begin{${environment}}${options}\n${content}${content.endsWith('\n') || !content ? '' : '\n'}\\end{${environment}}`
        at = named[1]
      } else keep()
    }
    if (!ended) out += text.slice(at)
    return out
  }

  /**
   * A file's text as it goes where its command stood, and where reading goes on in `text`. The end of a file is
   * the end of a line: a space; and a comment on the file's last line must not swallow what follows the command.
   */
  function place(content, paged, text, resume) {
    const body = content.endsWith('\n') ? content.slice(0, -1) : content
    const lastLine = body.slice(body.lastIndexOf('\n') + 1)
    const commented = /(?:^|[^\\])(?:\\\\)*%/.test(lastLine)
    const page = paged ? '\\clearpage ' : ''
    const put = `${page}${body}${commented ? '\n' : ' '}${page}`
    if (!commented) return [put, resume]
    // The rest of the command's line, when it is blank, goes with it: an empty line would start a paragraph.
    let end = resume
    while (text[end] === ' ' || text[end] === '\t') end++
    return [put, !paged && text[end] === '\n' ? end + 1 : resume]
  }

  return fold(latex(mainFile), [home], 0, false)
}
