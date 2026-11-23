import katex from 'katex'
import { expandSpecial, withoutTags } from '../texmath.js'
import { parseXml } from './xml.js'
import { displayOmml, mathmlToOmml, normalRun } from './omml.js'

/**
 * LaTeX mathematics → Office Math. KaTeX reads the formula (with the paper's
 * own macros, as the Visual view does) and writes MathML; omml.js turns that
 * into what Word edits. A formula neither can handle is reported with
 * `error`, and the caller keeps its LaTeX source in the text.
 */

// What a preamble defines that KaTeX cannot be told as a plain macro, and its expansion, are read in shared/texmath.js:
// the Visual view reads formulas through the same code.
export { expandOptional, readTag, specialMacros } from '../texmath.js'

export function createMath(macros = {}, special = { optional: {}, paired: {}, operators: {} }) {
  const base = { '\\textsc': '\\text{#1}', '\\bm': '\\boldsymbol{#1}', '\\mbox': '\\text{#1}', '\\ensuremath': '#1', '\\textnormal': '\\text{#1}', '\\hbox': '\\text{#1}', '\\bbm': '\\mathbb{#1}', '\\mathbbm': '\\mathbb{#1}', '\\mathds': '\\mathbb{#1}', '\\dif': '\\mathrm{d}' }
  for (const [name, macro] of Object.entries(macros)) if (!special.optional[name] && !special.paired[name]) base[`\\${name}`] = macro.body
  // An operator made of letters is \operatorname, which Word sets as a function name. One that carries a font or a symbol
  // (\mathbb{E}) would lose it there: it is \mathop, with its limits below in a display when it was declared with a star.
  const placed = { display: {}, inline: {} }
  for (const [name, operator] of Object.entries(special.operators)) {
    if (!/\\[a-zA-Z]/.test(operator.body)) { base[`\\${name}`] = `\\operatorname${operator.star ? '*' : ''}{${operator.body}}`; continue }
    placed.display[`\\${name}`] = `\\mathop{${operator.body}}${operator.star ? '\\limits' : '\\nolimits'}`
    placed.inline[`\\${name}`] = `\\mathop{${operator.body}}\\nolimits`
  }
  const cache = new Map()

  /**
   * `{ xml }` — the children of an <m:oMath> — or `{ error }`. With `numbers`
   * (displayed equations) each line carries its label: a string, or what `label` made.
   */
  function convert(tex, display = false, numbers = null) {
    const key = `${display ? 'D' : 'I'}${numbers ? JSON.stringify(numbers) : ''}${tex}`
    if (cache.has(key)) return cache.get(key)
    let result
    try {
      const source = expandSpecial(withoutTags(tex.replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(nonumber|notag)\b/g, '')), special).trim()
      const html = katex.renderToString(source, { output: 'mathml', displayMode: display, throwOnError: true, strict: 'ignore', macros: { ...base, ...(display ? placed.display : placed.inline) } })
      const mathml = html.slice(html.indexOf('<math'), html.lastIndexOf('</math>') + 7)
      const tree = parseXml(mathml)
      result = { xml: numbers ? displayOmml(tree, numbers) : mathmlToOmml(tree) }
    } catch (problem) {
      result = { error: String(problem?.message ?? problem).replace(/^KaTeX parse error: /, '').slice(0, 200) }
    }
    cache.set(key, result)
    return result
  }

  /** The label of a displayed line: "(3)", "(1a)", or runs when the tag holds a formula (`\tag{$\star$}`). */
  function label(text, bare = false) {
    const [open, close] = bare ? ['', ''] : ['(', ')']
    if (!/\$/.test(text)) return `${open}${text}${close}`
    let xml = normalRun(open)
    for (const [index, part] of text.split(/\$([^$]*)\$/).entries()) {
      if (index % 2 === 0) { xml += normalRun(part); continue }
      const made = convert(part)
      xml += made.error ? normalRun(part) : made.xml
    }
    return { xml: xml + normalRun(close) }
  }

  return { convert, label }
}
