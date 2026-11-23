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
 * The markup commands latexdiff writes into a marked-up manuscript (\DIFadd, \DIFdel,
 * the markers around changed blocks, their float variants), defined for a XeLaTeX
 * document that loads xeCJK (ctex does): ulem's underline cannot break Chinese text,
 * xeCJKfntef's can. Added text is blue with a wavy line under it, removed text red
 * and struck through; the block markers draw nothing.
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
