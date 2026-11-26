/**
 * LaTeX helpers shared by the server, the agent tools, the desktop app and the
 * browser: the compile log parser, a file's outline, the label map, the numbers
 * written in prose and the citations of a source. The Visual view's own document
 * model is shared/texdoc.js.
 */

import { commandsIn, replaceCommands } from './texscan.js'

/* ----------------------------- log parser ----------------------------- */

const FILE_LINE_ERROR = /^(\.{0,2}\/?[^\s:()]+\.(?:tex|sty|cls|bib|bbl|def|cfg|ltx)):(\d+):\s*(.*)$/
const WARNING = /^(?:LaTeX|Package|Class)(?: ([\w-]+))? Warning: (.*)$/
const ON_LINE = /on input line (\d+)/
const BOX = /^(Overfull|Underfull) \\[hv]box .*? (?:in paragraph |in alignment |detected )?at lines? (\d+)/

/**
 * Turn a TeX log into `{ level, file, line, message }` issues. The file stack
 * is tracked from TeX's `(./file.tex … )` nesting, which is approximate but
 * good enough to jump from most warnings to the right file.
 */
export function parseLatexLog(log) {
  const issues = []
  const seen = new Set()
  const stack = []
  const lines = String(log ?? '').split('\n')
  const add = issue => {
    const key = `${issue.level}|${issue.file}|${issue.line}|${issue.message}`
    if (seen.has(key)) return
    seen.add(key)
    issues.push(issue)
  }
  const current = () => stack[stack.length - 1] ?? null
  const clean = file => file ? file.replace(/^\.\//, '') : null

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const fileLine = line.match(FILE_LINE_ERROR)
    if (fileLine && !/^\.?\/?usr\//.test(fileLine[1])) {
      let message = fileLine[3]
      // TeX prints the offending source on the following `l.<n>` line.
      const context = lines.slice(index + 1, index + 4).find(next => /^l\.\d+/.test(next))
      if (context) message += ` — ${context.replace(/^l\.\d+\s*/, '').trim()}`
      if (!/==> Fatal error occurred/.test(message) && !/^Emergency stop/.test(message)) {
        add({ level: 'error', file: clean(fileLine[1]), line: Number(fileLine[2]), message })
      }
      continue
    }
    if (line.startsWith('! ')) {
      const context = lines.slice(index + 1, index + 6).find(next => /^l\.\d+/.test(next))
      const lineNo = context ? Number(context.match(/^l\.(\d+)/)[1]) : null
      if (!issues.some(issue => issue.level === 'error' && issue.line === lineNo && issue.message.startsWith(line.slice(2, 40)))) {
        add({ level: 'error', file: clean(current()), line: lineNo, message: line.slice(2) })
      }
      continue
    }
    const warning = line.match(WARNING)
    if (warning) {
      let message = warning[2]
      // Package warnings continue on lines prefixed with "(package)".
      for (let next = index + 1; next < lines.length && /^\([\w-]+\)\s+/.test(lines[next]); next += 1) {
        message += ' ' + lines[next].replace(/^\([\w-]+\)\s+/, '')
      }
      const lineNo = message.match(ON_LINE)?.[1]
      add({ level: 'warning', file: clean(current()), line: lineNo ? Number(lineNo) : null,
        message: (warning[1] ? `${warning[1]}: ` : '') + message.replace(/\s+/g, ' ').trim() })
      continue
    }
    const box = line.match(BOX)
    if (box) {
      add({ level: 'typesetting', file: clean(current()), line: Number(box[2]), message: line.trim() })
      continue
    }
    // Track the file stack: "(./sections/intro.tex" opens, ")" closes.
    for (const match of line.matchAll(/\((\.{0,2}\/[^\s()]+|[\w-]+\.(?:tex|sty|cls|bbl|aux|def|cfg|clo|fd|ldf))|\)/g)) {
      if (match[0] === ')') stack.pop()
      else stack.push(match[1])
    }
  }
  const order = { error: 0, warning: 1, typesetting: 2 }
  return issues.sort((a, b) => order[a.level] - order[b.level]).slice(0, 300)
}

/* ------------------------------ structure ----------------------------- */

/** Section outline with 1-based line numbers. */
export function outline(source) {
  const items = []
  const lines = String(source ?? '').split('\n')
  lines.forEach((line, index) => {
    const match = line.match(/^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/)
    if (match && !line.trimStart().startsWith('%')) items.push({ level: match[1], title: match[2].replace(/\\[a-zA-Z]+\*?\{([^}]*)\}/g, '$1'), line: index + 1 })
  })
  return items
}

/** `\label{key}` → display name ("Figure 2", "Section 3", "Eq. 1"), numbered in source order. */
export function labelMap(sources) {
  const counters = { section: 0, figure: 0, table: 0, equation: 0, algorithm: 0 }
  const map = {}
  for (const source of sources) {
    let env = null
    for (const line of String(source ?? '').split('\n')) {
      if (/^\s*\\section\*?\{/.test(line)) { counters.section += 1; env = 'section' }
      const begin = line.match(/\\begin\{(figure|table|equation|align|algorithm)\*?\}/)
      if (begin) {
        const kind = begin[1] === 'align' ? 'equation' : begin[1]
        counters[kind] += 1
        env = kind
      }
      for (const label of commandsIn(line, LABEL, ONE_FILLED)) {
        const prefix = { section: '§', figure: 'Figure ', table: 'Table ', equation: 'Eq. ', algorithm: 'Algorithm ' }[env ?? 'section']
        map[label.argument] = `${prefix}${counters[env ?? 'section']}`
      }
      if (/\\end\{(figure|table|equation|align|algorithm)\*?\}/.test(line)) env = 'section'
    }
  }
  return map
}

// \label{key}: a command with one argument that is not empty, and no [ … ] before it.
const LABEL = /\\label(?=\{)/g
const ONE_FILLED = { optional: 0, filled: true }

/** Numbers that appear in prose (used to cross-check claims against logged metrics). */
export function proseNumbers(text) {
  let prose = String(text ?? '')
    .replace(/\$[^$]*\$/g, ' ')
  // \label{…}, \ref{…}, \cite[…]{…}: their arguments are not prose (read by shared/texscan.js: one expression for the whole command costs the square of a text of unclosed ones).
  prose = replaceCommands(prose, /\\(?:label|ref|eqref|cref|Cref|autoref|cite[a-zA-Z]*)\*?(?=[[{])/g, {}, ' ')
  return [...prose.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)\s*(\\?%)?(?![\w.])/g)].map(match => ({
    value: Number(match[1]), raw: match[1], percent: Boolean(match[2]),
  }))
}

/** Paths referenced by \includegraphics, \input and \include. */
export function references(source) {
  const text = String(source ?? '')
  return {
    graphics: [...commandsIn(text, /\\includegraphics\*?(?=[[{])/g, { optional: 1, filled: true })].map(command => command.argument.trim()),
    inputs: [...commandsIn(text, /\\(?:input|include)(?=\{)/g, ONE_FILLED)].map(command => command.argument.trim()),
    labels: [...commandsIn(text, LABEL, ONE_FILLED)].map(command => command.argument.trim()),
  }
}
