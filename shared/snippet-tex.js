// The LaTeX document that renders one fragment of a paper (a TikZ picture, a
// plot, an algorithm, any environment) as a tightly cropped PDF. The desktop
// app compiles it on the user's computer and the server compiles it for people
// in a plain browser; both must produce the same picture, so the document is
// built here.

/** Bump when the template changes, so cached PDFs of the old template are not reused. */
export const SNIPPET_VERSION = 7

const BODY_MARK = 'MIRALEAF-FRAGMENT-BEGINS'

/**
 * The first TeX error that belongs to the fragment itself, or null.
 *
 * A paper's preamble is written for its own class: without that class it may
 * call commands that no longer exist (\\nipsfinalcopy, \\affil, …). TeX steps
 * over those, so the run is not stopped at the first error; only errors after
 * the fragment starts mean that the picture is wrong.
 */
export function fragmentError(log) {
  const at = log.indexOf(BODY_MARK)
  const found = (at < 0 ? log : log.slice(at)).match(/^!.*(\n.*){0,2}/m)
  return found ? found[0].slice(0, 400) : null
}

/** The main file's preamble minus what cannot work inside a standalone snippet (class, template styles, title data). */
export function snippetPreamble(main) {
  const end = main.indexOf('\\begin{document}')
  let pre = (end >= 0 ? main.slice(0, end) : '').split('\n').map(line => {
    for (let i = 0; i < line.length; i += 1) { if (line[i] === '\\') { i += 1; continue } if (line[i] === '%') return line.slice(0, i) }
    return line
  }).join('\n')
  const drop = pattern => {
    for (let match; (match = pattern.exec(pre));) {
      let i = match.index + match[0].length
      // Swallow following [..] and balanced {..} arguments.
      for (;;) {
        while (pre[i] === ' ' || pre[i] === '\n') i += 1
        if (pre[i] === '[') { const close = pre.indexOf(']', i); if (close < 0) break; i = close + 1; continue }
        if (pre[i] === '{') {
          let depth = 0
          let j = i
          for (; j < pre.length; j += 1) { if (pre[j] === '\\') { j += 1; continue } if (pre[j] === '{') depth += 1; else if (pre[j] === '}') { depth -= 1; if (depth === 0) break } }
          i = j + 1
          continue
        }
        break
      }
      pre = pre.slice(0, match.index) + pre.slice(i)
      pattern.lastIndex = match.index
    }
  }
  // Both fragment renderers use pdfLaTeX even for a XeLaTeX or LuaLaTeX paper.
  // fontspec stops that engine before the first drawing can be rendered.
  drop(/\\(?:setmainfont|setsansfont|setmonofont|setmathfont|defaultfontfeatures)(?![a-zA-Z])/g)
  drop(/\\documentclass(?![a-zA-Z])/g)
  drop(/\\(title|author|affiliations|affiliation|date|pdfinfo|icmltitlerunning|address|email|institute|keywords|thanks|bibliographystyle|setcounter|linenumbers|nocopyright|frenchspacing|urlstyle)(?![a-zA-Z])/g)
  pre = pre.replace(/\\usepackage\s*(?:(\[[^\]]*\])\s*)?\{([^}]*)\}/g, (whole, options, names) => {
    const keep = names.split(',').map(name => name.trim()).filter(name => !/^(aaai|neurips|nips|icml|iclr|acl|emnlp|naacl|eacl|coling|cvpr|iccv|eccv|wacv|geometry|natbib|hyperref|cleveref|url|times|helvet|courier|fullpage|authblk|lineno|fancyhdr|titlesec|setspace|balance|flushend|microtype|inputenc|fontenc|fontspec$|unicode-math$|newtxtext|newtxmath|biblatex|cite)/.test(name))
    return keep.length ? `\\usepackage${keep.length === names.split(',').length ? options ?? '' : ''}{${keep.join(',')}}` : ''
  })
  return pre.replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * article + preview (not standalone): floats with [H], captions and lists all
 * work inside. `width` is the line width the fragment is set in (pt).
 */
export function snippetSource({ preamble, tex, width, font, textWidth = width, columnWidth = width }) {
  return [
    '\\documentclass[10pt]{article}',
    preamble,
    // Times text and math when the paper uses them; the PSNFSS fonts every TeX has when newtx is not installed.
    font === 'times' ? '\\let\\Bbbk\\relax\\IfFileExists{newtxtext.sty}{\\usepackage{newtxtext,newtxmath}}{\\usepackage{mathptmx}}' : '',
    // Packages that only make sense for the whole paper were dropped from the preamble; fragments may still call their commands.
    '\\providecommand\\hypersetup[1]{}\\providecommand\\url[1]{\\texttt{\\detokenize{#1}}}\\providecommand\\href[2]{#2}\\providecommand\\cite[2][]{[#2]}\\providecommand\\citep[2][]{[#2]}\\providecommand\\citet[2][]{[#2]}\\providecommand\\citeauthor[1]{[#1]}\\providecommand\\citeyear[1]{[#1]}\\providecommand\\cref[1]{\\ref{#1}}\\providecommand\\Cref[1]{\\ref{#1}}\\providecommand\\autoref[1]{\\ref{#1}}\\providecommand\\eqref[1]{(\\ref{#1})}',
    '\\usepackage[active,tightpage]{preview}\\setlength\\PreviewBorder{1pt}\\pagestyle{empty}',
    // Sub-captions need to know which float they are in; a fragment has none around it.
    `\\begin{document}\\typeout{${BODY_MARK}}\\makeatletter\\@ifundefined{@captype}{\\def\\@captype{figure}}{}\\makeatother\\setlength\\textwidth{${Math.round(textWidth)}pt}\\setlength\\columnwidth{${Math.round(columnWidth)}pt}\\begin{preview}\\begin{minipage}{${Math.round(width)}pt}\\setlength\\parindent{0pt}\\centering`,
    tex,
    '\\end{minipage}\\end{preview}\\end{document}',
  ].join('\n')
}
