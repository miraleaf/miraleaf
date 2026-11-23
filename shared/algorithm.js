import { readGroup, stripComments } from './texdoc.js'

/**
 * Pseudo-code of the algorithm packages as lines of text, without TeX:
 * `algorithmic` / `algpseudocode` (algorithmicx) and `algorithm2e`.
 *
 *   algorithmLines(source, { defs, options }) → { package, lines } | null
 *
 * `source` is an algorithm float or the bare environment. `defs` is where the
 * paper's own definitions are looked for (the preamble: \SetKwInOut,
 * \SetKwFunction, \renewcommand{\algorithmicrequire}, …); `options` are the
 * options of the package (`linesnumbered`, `vlined`, `noend`, …).
 *
 * A line is `{ indent, number, tex, comment, head }`: `tex` is inline LaTeX that
 * uses only ordinary commands (\textbf for keywords, \textsc and \texttt for
 * names, formulas as written), `number` the printed line number or null,
 * `comment` the remark set at the end of the line (inline LaTeX, with its mark: ▷, // or the paper's own) or null,
 * `head` true for Require / Ensure and Input / Output, which stand in front of the numbers.
 * For algorithm2e the result also says how blocks are marked (`style`: lined, vlined, noline) and how the float is
 * framed (`frame`: ruled, boxed, plain); with `emphasis` in the context the conditions of its blocks are in \emph,
 * as the package sets them.
 * No DOM, no document model: any renderer can set the lines its own way.
 */

const skipSpace = (source, at) => { let i = at; while (/\s/.test(source[i] ?? '')) i += 1; return i }
const group = (source, at) => readGroup(source, skipSpace(source, at))
const bold = word => word ? `\\textbf{${word}}` : ''
const join = (...parts) => parts.filter(part => part !== null && part !== undefined && String(part).trim() !== '').map(part => String(part).trim()).join(' ')

function bracket(source, at, open = '[', close = ']') {
  const start = skipSpace(source, at)
  if (source[start] !== open) return null
  let depth = 0
  for (let i = start; i < source.length; i += 1) {
    const c = source[i]
    if (c === '\\') { i += 1; continue }
    if (c === '{') depth += 1
    else if (c === '}') depth -= 1
    else if (c === close && depth === 0) return [source.slice(start + 1, i), i + 1]
  }
  return null
}

/** The body of the first `\begin{name}…\end{name}` and what follows `\begin{name}` directly ([1], [t], …). */
function environment(source, name) {
  const begin = source.match(new RegExp(`\\\\begin\\{${name}\\*?\\}`))
  if (!begin) return null
  const end = source.lastIndexOf(`\\end{${name}`)
  if (end < 0) return null
  let at = begin.index + begin[0].length
  const option = bracket(source, at)
  if (option) at = option[1]
  return { body: source.slice(at, end), option: option?.[0] ?? '' }
}

/* --------------------------- algorithmic(x) ---------------------------- */

const OPEN = { FOR: ['for', 'do'], For: ['for', 'do'], FORALL: ['for all', 'do'], ForAll: ['for all', 'do'], WHILE: ['while', 'do'], While: ['while', 'do'], IF: ['if', 'then'], If: ['if', 'then'], LOOP: ['loop', ''], Loop: ['loop', ''], REPEAT: ['repeat', ''], Repeat: ['repeat', ''] }
const MIDDLE = { ELSIF: ['else if', 'then'], ElsIf: ['else if', 'then'], ELSE: ['else', ''], Else: ['else', ''] }
const CLOSE = { ENDFOR: 'end for', EndFor: 'end for', ENDWHILE: 'end while', EndWhile: 'end while', ENDIF: 'end if', EndIf: 'end if', ENDLOOP: 'end loop', EndLoop: 'end loop', UNTIL: 'until', Until: 'until', EndFunction: 'end function', EndProcedure: 'end procedure', ENDFUNCTION: 'end function', ENDPROCEDURE: 'end procedure' }
const BLOCK = { Function: 'function', Procedure: 'procedure', FUNCTION: 'function', PROCEDURE: 'procedure' }
const HEAD = { REQUIRE: 'require', Require: 'require', ENSURE: 'ensure', Ensure: 'ensure', INPUT: 'input', Input: 'input', OUTPUT: 'output', Output: 'output' }
const WORD = { RETURN: 'return', Return: 'return', PRINT: 'print', Print: 'print', AND: 'and', OR: 'or', XOR: 'xor', NOT: 'not', TRUE: 'true', FALSE: 'false', TO: 'to' }
const STATEMENT = new RegExp(`\\\\(${[...Object.keys(OPEN), ...Object.keys(MIDDLE), ...Object.keys(CLOSE), ...Object.keys(BLOCK), ...Object.keys(HEAD), 'STATE', 'State', 'STATEX', 'Statex', 'RETURN', 'PRINT'].join('|')})(?![a-zA-Z])`, 'g')

/** \renewcommand{\algorithmicrequire}{\textbf{Input:}} and its kin: the paper's own wording of a keyword. */
function algorithmicNames(defs) {
  const names = {}
  for (const match of String(defs ?? '').matchAll(/\\(?:renewcommand|algrenewcommand|def|newcommand)\s*\{?\s*\\algorithmic([a-z]+)\s*\}?\s*\{/g)) {
    const value = readGroup(defs, match.index + match[0].length - 1)
    if (value) names[match[1]] = value[0].trim()
  }
  return names
}

function algorithmic(source, { defs = '', options = [] } = {}) {
  const env = environment(source, 'algorithmic')
  if (!env) return null
  // Labels, size switches and settings before the first statement print nothing.
  const body = stripComments(env.body).replace(/\\label\s*\{[^}]*\}/g, '')
  if (/\\begin\{/.test(body)) return null
  const every = /^\d+$/.test(env.option.trim()) ? Number(env.option) : 0
  const noend = options.includes('noend') || /\\algnoend\b/.test(defs)
  const own = algorithmicNames(`${defs}\n${source}`)
  const HEADS = { require: own.require ?? bold('Require:'), ensure: own.ensure ?? bold('Ensure:'), input: bold('Input:'), output: bold('Output:') }
  const commands = [...body.matchAll(STATEMENT)]
  if (!commands.length) return null
  const lines = []
  let depth = 0
  let count = 0
  const push = (tex, comment, { numbered = true, indent = depth, head = false } = {}) => {
    if (numbered) count += 1
    lines.push({ indent, number: numbered && every && count % every === 0 ? String(count) : null, tex: tex.replace(/[ \t]{2,}/g, ' '), comment: comment ? `▷ ${comment}` : null, ...(head ? { head: true } : {}) })
  }
  /** Keywords inside a statement, and its \Comment. */
  const text = raw => {
    let rest = raw
    let comment = ''
    for (const name of ['COMMENT', 'Comment']) {
      const at = rest.search(new RegExp(`\\\\${name}\\s*\\{`))
      if (at < 0) continue
      const value = group(rest, at + name.length + 1)
      if (value) { comment = value[0].trim(); rest = rest.slice(0, at) + rest.slice(value[1]) }
    }
    rest = rest.replace(/\\Call\s*\{([^{}]*)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g, '\\textsc{$1}($2)')
      .replace(/\\(RETURN|Return|PRINT|Print|AND|OR|XOR|NOT|TRUE|FALSE|TO)(?![a-zA-Z])/g, (whole, name) => `${bold(WORD[name])} `)
      .replace(/\\algorithmic(then|do|end|else|if|for|while|return|and|or|not|to|true|false)(?![a-zA-Z])/g, (whole, name) => own[name] ?? bold(name))
    return [rest.trim(), comment]
  }
  commands.forEach((command, index) => {
    const name = command[1]
    let from = command.index + command[0].length
    const end = commands[index + 1]?.index ?? body.length
    let condition = ''
    const conditional = (OPEN[name] && !/^(LOOP|Loop|REPEAT|Repeat)$/.test(name)) || /^(ELSIF|ElsIf|UNTIL|Until)$/.test(name)
    if (conditional) { const value = group(body, from); if (value && value[1] <= end) { condition = value[0]; from = value[1] } }
    if (BLOCK[name]) {
      const title = group(body, from)
      const args = title && group(body, title[1])
      const [rest, comment] = text(body.slice(args?.[1] ?? title?.[1] ?? from, end))
      push(join(bold(BLOCK[name]), `\\textsc{${title?.[0] ?? ''}}(${args?.[0] ?? ''})`, rest), comment)
      depth += 1
      return
    }
    const [rest, comment] = text(body.slice(from, end))
    const [cond] = text(condition)
    if (OPEN[name]) { push(join(bold(OPEN[name][0]), cond, bold(OPEN[name][1]), rest), comment); depth += 1 }
    else if (MIDDLE[name]) push(join(bold(MIDDLE[name][0]), cond, bold(MIDDLE[name][1]), rest), comment, { indent: Math.max(0, depth - 1) })
    else if (CLOSE[name]) {
      depth = Math.max(0, depth - 1)
      // With `noend` only "until" is printed: it carries the condition.
      if (!noend || /^(UNTIL|Until)$/.test(name)) push(join(bold(CLOSE[name]), cond, rest), comment)
    } else if (HEAD[name]) push(join(HEADS[HEAD[name]], rest), comment, { numbered: false, indent: 0, head: true })
    else if (name === 'RETURN' || name === 'PRINT') push(join(bold(name.toLowerCase()), rest), comment)
    else push(rest, comment, { numbered: !/^(STATEX|Statex)$/.test(name) })
  })
  return { package: 'algorithmic', lines }
}

/* ------------------------------ algorithm2e ---------------------------- */

/** [first word, word after the condition, closing word] of each block command; `l` forms are one line, `u` forms have no end. */
const A2E_BLOCKS = {
  If: ['if', 'then', 'end'], ElseIf: ['else if', 'then', 'end'], For: ['for', 'do', 'end'], ForEach: ['foreach', 'do', 'end'], ForAll: ['forall', 'do', 'end'],
  While: ['while', 'do', 'end'], Case: ['case', 'do', 'end'], Switch: ['switch', 'do', 'end'],
}
const A2E_PLAIN = { Else: ['else', 'end'], Other: ['otherwise', 'end'], Begin: ['begin', 'end'], Loop: ['loop', 'end'] }
const A2E_HEADS = { KwIn: 'Input', KwOut: 'Output', KwData: 'Data', KwResult: 'Result' }
/** Settings and marks that print nothing: `[number of {…} arguments, takes an optional one]`. */
const A2E_SILENT = {
  SetAlgoLined: 0, SetAlgoVlined: 0, SetAlgoNoLine: 0, SetAlgoNoEnd: 0, SetAlgoLongEnd: 0, SetAlgoShortEnd: 0, DontPrintSemicolon: 0, PrintSemicolon: 0, LinesNumbered: 0, LinesNumberedHidden: 0, LinesNotNumbered: 0,
  SetNoFillComment: 0, SetFillComment: 0, SetSideCommentLeft: 0, SetSideCommentRight: 0, NoCaptionOfAlgo: 0, RestyleAlgo: 1, SetAlgoCaptionSeparator: 1, SetAlCapSkip: 1, SetAlCapHSkip: 1, SetNlSkip: 1, SetNlSty: 3, SetInd: 2,
  SetKwSty: 1, SetArgSty: 1, SetFuncSty: 1, SetDataSty: 1, SetCommentSty: 1, SetAlFnt: 1, SetAlCapFnt: 1, SetAlCapNameFnt: 1, SetAlgoSkip: 1, SetAlgoInsideSkip: 1, SetVlineSkip: 1, SetAlgoHangIndent: 1, SetKwHangingKw: 2,
  label: 1, nllabel: 1, lnl: 1, nl: 0, nlset: 1, lnlset: 2, ShowLn: 0, ShowLnLabel: 1, DontPrintSemicolonb: 0, SetAlgorithmName: 3, SetAlgoRefName: 1, SetAlgoProcName: 2, centering: 0, small: 0, footnotesize: 0, scriptsize: 0, normalsize: 0, noindent: 0,
  IncMargin: 1, DecMargin: 1, setlength: 2, SetAlgoNlRelativeSize: 1, SetNoline: 0, SetLine: 0, SetVline: 0, linesnumbered: 0, SetStartEndCondition: 3, SetEndCharOfAlgoLine: 1, LinesNumberedHidden_: 0,
}

/** What the paper defines with \SetKw…: name → how its command prints. */
function a2eDefinitions(defs) {
  const made = { inputs: {}, words: {}, functions: {}, data: {}, programs: {}, comments: {}, loops: {}, repeats: {} }
  const source = stripComments(String(defs ?? ''))
  for (const match of source.matchAll(/\\SetKw(InOut|Input|Function|Data|Array|Prog|Comment|For|Repeat|Block)?\s*\{/g)) {
    const args = []
    let at = match.index + match[0].length - 1
    for (let value; args.length < 8 && (value = group(source, at));) { args.push(value[0]); at = value[1] }
    const [name, ...rest] = args
    if (!name || !/^[a-zA-Z@]+$/.test(name)) continue
    const kind = match[1] ?? ''
    if (kind === 'InOut' || kind === 'Input') made.inputs[name] = rest[0] ?? name
    else if (kind === '') made.words[name] = rest[0] ?? name
    else if (kind === 'Function') made.functions[name] = rest[0] ?? name
    else if (kind === 'Data' || kind === 'Array') made.data[name] = rest[0] ?? name
    else if (kind === 'Prog') made.programs[name] = [rest[0] ?? name, rest[1] ?? '', rest[2] ?? 'end']
    else if (kind === 'Block') made.programs[name] = [rest[0] ?? name, '', rest[1] ?? 'end']
    else if (kind === 'Comment') made.comments[name] = [rest[0] ?? '', rest[1] ?? '']
    else if (kind === 'For') made.loops[name] = [rest[0] ?? name, rest[1] ?? 'do', rest[2] ?? 'end']
    else if (kind === 'Repeat') made.repeats[name] = [rest[0] ?? 'repeat', rest[1] ?? 'until']
  }
  return made
}

function algorithm2e(source, { defs = '', options = [], emphasis = false } = {}) {
  const env = environment(source, 'algorithm') ?? environment(source, 'algorithm2e') ?? environment(source, 'procedure') ?? environment(source, 'function')
  if (!env) return null
  let body = stripComments(env.body)
  if (/\\begin\{(algorithmic|tikzpicture|tabular)\}/.test(body)) return null
  const made = a2eDefinitions(`${defs}\n${body}`)
  const all = `${defs}\n${body}`
  const has = option => options.includes(option)
  let numbered = has('linesnumbered') || (/\\LinesNumbered\b/.test(all) && !/\\LinesNumberedHidden\b/.test(all))
  const noend = has('vlined') || has('noend') || /\\SetAlgo(Vlined|NoEnd)\b/.test(all)
  const semicolon = /\\DontPrintSemicolon\b/.test(all) ? '' : ';'
  const lines = []
  let count = 0
  let shift = 0   // \Indp and \Indm
  const push = (indent, tex, { comment = null, number = true, head = false } = {}) => {
    const counted = number && numbered
    if (counted) count += 1
    lines.push({ indent: Math.max(0, indent + shift), number: counted ? String(count) : null, tex: tex.trim().replace(/[ \t]{2,}/g, ' '), comment, ...(head ? { head: true } : {}) })
  }

  /** Keywords, function and data names inside a statement or a condition. */
  function words(raw) {
    let out = ''
    for (let i = 0; i < raw.length; i += 1) {
      if (raw[i] !== '\\') { out += raw[i]; continue }
      const name = raw.slice(i + 1).match(/^[a-zA-Z@]+/)?.[0]
      if (!name) { out += raw.slice(i, i + 2); i += 1; continue }
      const after = i + 1 + name.length
      const one = () => { const value = group(raw, after); if (value) i = value[1] - 1; else i = after - 1; return value ? words(value[0]) : '' }
      if (name === 'KwTo') { out += `${bold('to')} `; i = after - 1 }
      else if (name === 'KwRet' || name === 'Return') { out += join(bold('return'), one()) }
      else if (name === 'KwSty') out += bold(one())
      else if (name === 'FuncSty' || name === 'CommentSty' || name === 'TitleSty') out += `\\texttt{${one()}}`
      else if (name === 'ArgSty') out += `\\emph{${one()}}`
      else if (name === 'DataSty') out += one()
      else if (name in made.words) { const value = group(raw, after); out += join(bold(made.words[name]), value ? words(value[0]) : ''); i = (value ? value[1] : after) - 1}
      else if (name in made.functions) { const value = group(raw, after); out += `\\texttt{${made.functions[name]}}${value ? `(${words(value[0])})` : ''}`; i = (value ? value[1] : after) - 1}
      else if (name in made.data) { const value = group(raw, after); out += `${made.data[name]}${value ? `[${words(value[0])}]` : ''}`; i = (value ? value[1] : after) - 1}
      else { out += `\\${name}`; i = after - 1 }
    }
    return out.replace(/\\;/g, semicolon).trim()
  }
  const remark = (text, open = '//', close = '') => join(open, words(text), close)
  // algorithm2e sets the condition of a block in its argument style — \emph, unless the paper sets another
  // (\SetArgSty{textnormal}). A renderer that wants that asks for it (`emphasis`); the words are the same either way.
  const argStyle = all.match(/\\SetArgSty\s*\{([a-zA-Z]*)\}/)?.[1] ?? 'emph'
  const condition = text => { const value = words(text); return emphasis && value && /^(emph|textit|textsl|itshape)$/.test(argStyle) ? `\\emph{${value}}` : value }

  /** One body: statements end at `\;` or a blank line, blocks are commands with braces. */
  function block(text, indent) {
    let current = ''
    const flush = ({ end = false, comment = null } = {}) => {
      const tex = words(current)
      current = ''
      if (!tex && !comment) return
      push(indent, tex ? `${tex}${end ? semicolon : ''}` : '', { comment })
    }
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i]
      if (c === '{') { const value = readGroup(text, i); if (value) { current += text.slice(i, value[1]); i = value[1] - 1; continue } }
      if (c === '$') { const close = text.indexOf('$', i + 1); if (close > 0) { current += text.slice(i, close + 1); i = close; continue } }
      if (c === '\n' && /^\n[ \t]*\n/.test(text.slice(i))) { flush(); continue }
      if (c !== '\\') { current += c; continue }
      if (text[i + 1] === ';') { flush({ end: true }); i += 1; continue }
      if (text[i + 1] === '\\') { flush(); i += 1; continue }
      const name = text.slice(i + 1).match(/^[a-zA-Z@]+/)?.[0]
      if (!name) { current += text.slice(i, i + 2); i += 1; continue }
      let at = i + 1 + name.length
      const star = text[at] === '*'
      if (star) at += 1
      const take = () => { const value = group(text, at); if (value) at = value[1]; return value ? value[0] : '' }
      const side = () => { const value = bracket(text, at, '(', ')'); if (value) at = value[1]; return value ? remark(value[0]) : null }
      const done = () => { i = at - 1 }
      const base = name.replace(/^[lu](?=[A-Z])/, '')
      const form = /^[lu](?=[A-Z])/.test(name) ? name[0] : ''
      const kw = A2E_BLOCKS[base] ?? made.loops[base]
      if (name === 'par') { flush(); done(); continue }
      if (name === 'BlankLine') { flush(); lines.push({ indent: 0, number: null, tex: '', comment: null }); done(); continue }
      if (name === 'Indp' || name === 'Indm') { flush(); shift += name === 'Indp' ? 1 : -1; done(); continue }
      if (name === 'caption' || name === 'TitleOfAlgo') { const option = bracket(text, at); if (option) at = option[1]; take(); done(); continue }
      if (name in A2E_SILENT) { const option = bracket(text, at); if (option) at = option[1]; for (let n = 0; n < A2E_SILENT[name]; n += 1) take(); if (name === 'LinesNumbered') numbered = true; done(); continue }
      if (/^SetKw/.test(name) || /^Set(Al|Alg|Algo)[A-Z]/.test(name)) { for (let value; (value = group(text, at));) at = value[1]; done(); continue }
      if (name === 'tcc' || name === 'tcp' || name in made.comments) {
        const option = bracket(text, at)
        if (option) at = option[1]
        const [open, close] = name === 'tcc' ? ['/*', '*/'] : name === 'tcp' ? ['//', ''] : made.comments[name]
        const comment = remark(take(), open.trim(), close.trim())
        // The starred form stands at the end of the line it follows, which it also ends.
        if (star) flush({ end: !/^[hf]$/.test(option?.[0] ?? ''), comment })
        else { flush(); push(indent, '', { comment, number: false }) }
        done()
        continue
      }
      if (name in A2E_HEADS || name in made.inputs) { flush(); push(0, join(bold(`${A2E_HEADS[name] ?? made.inputs[name]}:`), words(take())), { number: false, head: true }); done(); continue }
      if (kw && (base in A2E_BLOCKS || base in made.loops)) {
        flush()
        const comment = side()
        const test = condition(take())
        if (form === 'l') { push(indent, `${join(bold(kw[0]), test, bold(kw[1]), words(take()))}${semicolon}`, { comment }); done(); continue }
        push(indent, join(bold(kw[0]), test, bold(kw[1])), { comment })
        block(take(), indent + 1)
        if (!form && !noend) push(indent, bold(kw[2]))
        done()
        continue
      }
      if (name === 'eIf' || name === 'leIf') {
        flush()
        const comment = side()
        const test = condition(take())
        if (name === 'leIf') { push(indent, `${join(bold('if'), test, bold('then'), words(take()), bold('else'), words(take()))}${semicolon}`, { comment }); done(); continue }
        push(indent, join(bold('if'), test, bold('then')), { comment })
        block(take(), indent + 1)
        push(indent, bold('else'), { comment: side() })
        block(take(), indent + 1)
        if (!noend) push(indent, bold('end'))
        done()
        continue
      }
      if (base in A2E_PLAIN && (name === base || form)) {
        flush()
        const comment = side()
        const [word, close] = A2E_PLAIN[base]
        const title = base === 'Other' ? join(bold(word), bold('do')) : bold(word)
        if (form === 'l') { push(indent, `${join(title, words(take()))}${semicolon}`, { comment }); done(); continue }
        push(indent, title, { comment })
        block(take(), indent + 1)
        if (!form && !noend) push(indent, bold(close))
        done()
        continue
      }
      if (base === 'Repeat' || base in made.repeats) {
        flush()
        const [open, until] = made.repeats[base] ?? ['repeat', 'until']
        const comment = side()
        const test = condition(take())
        if (form === 'l') { push(indent, join(bold(open), words(take()), bold(until), `${test}${semicolon}`), { comment }); done(); continue }
        push(indent, bold(open), { comment })
        block(take(), indent + 1)
        push(indent, join(bold(until), `${test}${semicolon}`))
        done()
        continue
      }
      if (base in made.programs) {
        flush()
        const [word, after, close] = made.programs[base]
        const comment = side()
        const title = words(take())
        // "Function Main(x):" — the word after the title is set against it when it is punctuation.
        const headLine = `${join(bold(word), title)}${/^\s*[:;,.]/.test(after) ? after.trim() : after ? ` ${bold(after.trim())}` : ''}`
        if (form === 'l') { push(indent, join(headLine, words(take())), { comment }); done(); continue }
        push(indent, headLine, { comment })
        block(take(), indent + 1)
        if (!form && !noend && close) push(indent, bold(close))
        done()
        continue
      }
      // Anything else is part of the statement.
      current += `\\${name}${star ? '*' : ''}`
      i = at - 1
    }
    flush()
  }

  block(body, 0)
  while (lines.length && !lines[lines.length - 1].tex && !lines[lines.length - 1].comment) lines.pop()
  if (!lines.some(line => line.tex || line.comment)) return null
  // How the blocks are marked — a rule and "end" (lined, the default), a rule that ends in a hook (vlined), nothing (noline) —
  // and how the float is framed: its caption on top between rules (ruled), in a box (boxed), or below with no frame (plain, the default).
  const style = has('noline') || /\\SetAlgoNoLine\b/.test(all) ? 'noline' : has('vlined') || /\\SetAlgoVlined\b/.test(all) ? 'vlined' : 'lined'
  const restyled = all.match(/\\RestyleAlgo\s*\{([a-zA-Z]+)\}/)?.[1]
  const frame = [restyled, ...options].find(option => /^(ruled|algoruled|tworuled|boxed|boxruled|plain|plainruled)$/.test(option ?? '')) ?? 'plain'
  return { package: 'algorithm2e', lines, style, frame: /^box/.test(frame) ? 'boxed' : /ruled/.test(frame) ? 'ruled' : 'plain' }
}

/** An algorithm (the float or the bare environment) as lines; null when it is written for neither package. */
export function algorithmLines(source, context = {}) {
  const text = String(source ?? '')
  if (/\\begin\{algorithmic\}/.test(text)) return algorithmic(text, context)
  if (/\\begin\{(algorithm|algorithm2e|procedure|function)\*?\}/.test(text) && /\\(;|KwIn|KwOut|KwData|KwResult|If|eIf|uIf|lIf|For|ForEach|ForAll|While|Repeat|Return|KwRet|tcc|tcp|Switch|Begin|SetKw[A-Za-z]*)(?![a-zA-Z])/.test(text)) return algorithm2e(text, context)
  return null
}
