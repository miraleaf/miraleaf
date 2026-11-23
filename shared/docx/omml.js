import { esc, attr, textOf } from './xml.js'

/**
 * MathML (as KaTeX writes it) → Office Math (OMML), the equations Word edits
 * natively. Returns the children of an <m:oMath>. Throws on what it cannot
 * express, so the caller can fall back to the LaTeX source.
 */

const NARY = new Set([...'∑∏∐∫∬∭∮∯∰⋃⋂⨁⨂⨀⋁⋀⨆⨄⨃'])
const INTEGRAL = new Set([...'∫∬∭∮∯∰'])
/** Where the operand of a sum or the argument of a function ends. */
const STOP = new Set([...'=<>≤≥≠≈≡∼≃≅∝→←⇒⇐⇔↦∈∉⊂⊆⊃⊇,;.:+−-±∓⟩'])
const INVISIBLE = /[⁡-⁤]/g
// Accents: what KaTeX writes above a symbol → the combining character Word's accent object takes.
const ACCENT = { '^': '̂', 'ˆ': '̂', '~': '̃', '˜': '̃', 'ˉ': '̄', '¯': '̄', '⃗': '⃗', '→': '⃗', '←': '⃖', '˙': '̇', '¨': '̈', 'ˇ': '̌', '˘': '̆', '´': '́', '`': '̀', '˚': '̊', '↔': '⃡' }
const BAR = new Set(['‾', '_', '̲', '̅'])
const BRACE = new Set(['⏞', '⏟', '⎴', '⎵', '⏜', '⏝'])
const VARIANT = {
  normal: { sty: 'p' }, bold: { sty: 'b' }, italic: { sty: 'i' }, 'bold-italic': { sty: 'bi' },
  'double-struck': { scr: 'double-struck', sty: 'p' }, script: { scr: 'script', sty: 'p' }, fraktur: { scr: 'fraktur', sty: 'p' },
  'sans-serif': { scr: 'sans-serif', sty: 'p' }, monospace: { scr: 'monospace', sty: 'p' },
  'bold-script': { scr: 'script', sty: 'b' }, 'bold-fraktur': { scr: 'fraktur', sty: 'b' },
  'bold-sans-serif': { scr: 'sans-serif', sty: 'b' }, 'sans-serif-italic': { scr: 'sans-serif', sty: 'i' }, 'sans-serif-bold-italic': { scr: 'sans-serif', sty: 'bi' },
}
const MATH_FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>'

const isElement = node => node !== null && typeof node === 'object'
const elements = node => node.children.filter(isElement)
/** KaTeX sometimes wraps a whole construct in an <mo> or <mi> (\overset, \underset): such a wrapper is a group, not a token. */
const leaf = node => isElement(node) && !node.children.some(isElement)
const GROUPS = ['mrow', 'mstyle', 'semantics', 'mpadded']
const grouping = node => isElement(node) && (GROUPS.includes(node.name) || (['mo', 'mi', 'mn', 'mtext'].includes(node.name) && !leaf(node)))
const isMo = (node, text) => isElement(node) && node.name === 'mo' && leaf(node) && (text === undefined || textOf(node) === text)

// KaTeX writes |x| and \|x\| with the "divides" and "parallel" signs; Word spaces those as relations.
const delimiter = text => text.replace(/\u2223/g, '|').replace(/\u2225/g, '\u2016')

function run(text, { sty, scr, nor } = {}) {
  const value = delimiter(text.replace(INVISIBLE, ''))
  if (!value) return ''
  const props = nor ? '<m:nor/>' : `${scr ? `<m:scr m:val="${scr}"/>` : ''}${sty ? `<m:sty m:val="${sty}"/>` : ''}`
  return `<m:r>${props ? `<m:rPr>${props}</m:rPr>` : ''}${nor ? '' : MATH_FONT}<m:t xml:space="preserve">${esc(value)}</m:t></m:r>`
}

/** An argument must not be left empty: Word draws a dotted placeholder box for it. */
const filled = xml => xml || run('​')

function space(width) {
  const em = Number.parseFloat(width ?? '0')
  if (!(em > 0.05)) return ''
  return run(em < 0.2 ? ' ' : em < 0.25 ? ' ' : em < 0.6 ? ' ' : em < 1.5 ? ' ' : '  ')
}

/** A row whose first and last children are fences written by \left … \right. */
function fenced(node) {
  if (!isElement(node) || node.name !== 'mrow') return null
  const kids = elements(node)
  if (kids.length < 2) return null
  const [first, last] = [kids[0], kids[kids.length - 1]]
  if (!(isMo(first) && first.attrs.fence === 'true')) return null
  // `cases` has only an opening brace.
  const closed = isMo(last) && last.attrs.fence === 'true'
  return { open: delimiter(textOf(first)), close: closed ? delimiter(textOf(last)) : '', inner: kids.slice(1, closed ? -1 : undefined) }
}

/** Rows that only group are read as part of the row around them. */
function flatten(nodes) {
  const out = []
  for (const node of nodes) {
    if (!isElement(node) || node.name === 'annotation' || node.name === 'annotation-xml') continue
    if (grouping(node) && !fenced(node)) out.push(...flatten(node.children))
    else out.push(node)
  }
  return out
}

const inner = node => flatten(node.children)
/** The single operator a (possibly wrapped) node consists of, or null. */
function operator(node) {
  if (!isElement(node)) return null
  if (isMo(node)) return textOf(node).replace(INVISIBLE, '')
  if (grouping(node)) { const kids = inner(node); return kids.length === 1 ? operator(kids[0]) : null }
  return null
}

/** A big operator, alone or with limits: { chr, sub, sup, location }. */
function nary(node) {
  if (!isElement(node)) return null
  if (isMo(node) && NARY.has(textOf(node))) return { chr: textOf(node), sub: null, sup: null, location: INTEGRAL.has(textOf(node)) ? 'subSup' : 'undOvr' }
  const kids = elements(node)
  const chr = kids.length ? operator(kids[0]) : null
  if (!chr || !NARY.has(chr)) return null
  const location = node.name.startsWith('mu') || node.name === 'mover' ? 'undOvr' : 'subSup'
  if (node.name === 'msub' || node.name === 'munder') return { chr, sub: kids[1], sup: null, location }
  if (node.name === 'msup' || node.name === 'mover') return { chr, sub: null, sup: kids[1], location }
  if (node.name === 'msubsup' || node.name === 'munderover') return { chr, sub: kids[1], sup: kids[2], location }
  return null
}

/** A function name: `sin` followed by the invisible function-application sign, or such a name carrying limits or scripts. */
function functionName(node, next) {
  if (!isElement(node)) return false
  const named = item => isElement(item) && item.name === 'mi' && leaf(item) && [...textOf(item)].length > 1
  if (named(node)) return isMo(next) && /[⁡]/.test(textOf(next))
  if (['msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover'].includes(node.name)) {
    const base = elements(node)[0]
    if (!base || !grouping(base)) return false
    const kids = inner(base)
    return kids.length === 2 && named(kids[0]) && isMo(kids[1]) && /[⁡]/.test(textOf(kids[1]))
  }
  return false
}

const stops = node => isMo(node) && [...textOf(node)].some(char => STOP.has(char))

function sequence(nodes) {
  const flat = flatten(nodes)
  let out = ''
  for (let i = 0; i < flat.length; i += 1) {
    const node = flat[i]
    const big = nary(node)
    if (big) {
      let end = i + 1
      // The operand runs to the next relation or sign outside brackets.
      for (let depth = 0; end < flat.length; end += 1) {
        const text = isMo(flat[end]) ? textOf(flat[end]) : ''
        if (['(', '[', '{'].includes(text)) depth += 1
        else if ([')', ']', '}'].includes(text)) { if (depth === 0) break; depth -= 1 }
        else if (depth === 0 && stops(flat[end])) break
      }
      out += `<m:nary><m:naryPr><m:chr m:val="${attr(big.chr)}"/><m:limLoc m:val="${big.location}"/>${big.sub ? '' : '<m:subHide m:val="1"/>'}${big.sup ? '' : '<m:supHide m:val="1"/>'}</m:naryPr>`
        + `<m:sub>${big.sub ? convert(big.sub) : ''}</m:sub><m:sup>${big.sup ? convert(big.sup) : ''}</m:sup><m:e>${filled(sequence(flat.slice(i + 1, end)))}</m:e></m:nary>`
      i = end - 1
      continue
    }
    if (functionName(node, flat[i + 1])) {
      let from = i + 1
      if (isMo(flat[from]) && /[⁡]/.test(textOf(flat[from]))) from += 1
      // The argument: one symbol, or a parenthesised group.
      let end = from
      if (isMo(flat[from]) && ['(', '['].includes(textOf(flat[from]))) {
        let depth = 0
        for (end = from; end < flat.length; end += 1) {
          if (isMo(flat[end]) && ['(', '['].includes(textOf(flat[end]))) depth += 1
          else if (isMo(flat[end]) && [')', ']'].includes(textOf(flat[end]))) { depth -= 1; if (depth === 0) { end += 1; break } }
        }
      } else if (from < flat.length && !isMo(flat[from])) end = from + 1
      if (end > from) {
        out += `<m:func><m:fName>${convert(node)}</m:fName><m:e>${sequence(flat.slice(from, end))}</m:e></m:func>`
        i = end - 1
        continue
      }
    }
    out += convert(node)
  }
  return out
}

const arg = (tag, node) => `<m:${tag}>${node ? convert(node) : ''}</m:${tag}>`
const base = node => `<m:e>${filled(node ? convert(node) : '')}</m:e>`

const tableRows = node => elements(node).filter(row => row.name === 'mtr' || row.name === 'mlabeledtr').map(row => elements(row).filter(cell => cell.name === 'mtd'))

/** aligned / align / split: right–left column pairs with no gap between them. */
function alignedTable(node) {
  const columns = Math.max(1, ...tableRows(node).map(row => row.length))
  const aligns = String(node.attrs.columnalign ?? '').trim().split(/\s+/).filter(Boolean)
  return columns > 1 && aligns.length >= columns && aligns.slice(0, columns).every((value, index) => value === (index % 2 ? 'left' : 'right')) && /^0(em)?$/.test(String(node.attrs.columnspacing ?? '').trim().split(/\s+/)[0] ?? '')
}

/** Upright text inside a formula. */
export const normalRun = text => run(text, { nor: true })

/** The number of a displayed equation: after "#", Word sets it flush right. A label is text, or `{ xml }` when it holds a formula. */
const numberRun = label => label ? `${run('#')}${typeof label === 'string' ? normalRun(label) : label.xml}` : ''

/** An equation array: one row per line, "&" marks the alignment points, `numbers[i]` is the label of row i. */
function equationArray(rows, numbers = []) {
  const numbered = numbers.some(Boolean)
  return `<m:eqArr>${numbered ? '<m:eqArrPr><m:maxDist m:val="1"/></m:eqArrPr>' : ''}${rows.map((row, index) => `<m:e>${filled(row)}${numberRun(numbers[index])}</m:e>`).join('')}</m:eqArr>`
}

function table(node) {
  const rows = tableRows(node)
  const columns = Math.max(1, ...rows.map(row => row.length))
  const aligns = String(node.attrs.columnalign ?? '').trim().split(/\s+/).filter(Boolean)
  if (alignedTable(node)) return equationArray(rows.map(row => row.map(cell => sequence(cell.children)).join(run('&'))))
  const spec = Array.from({ length: columns }, (unused, index) => `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${{ left: 'left', right: 'right' }[aligns[index] ?? aligns[aligns.length - 1]] ?? 'center'}"/></m:mcPr></m:mc>`).join('')
  return `<m:m><m:mPr><m:mcs>${spec}</m:mcs></m:mPr>${rows.map(row => `<m:mr>${Array.from({ length: columns }, (unused, index) => `<m:e>${row[index] ? sequence(row[index].children) : ''}</m:e>`).join('')}</m:mr>`).join('')}</m:m>`
}

function convert(node) {
  if (!isElement(node)) return ''
  const kids = elements(node)
  if (grouping(node) && node.name !== 'mrow') return sequence(node.children)
  switch (node.name) {
    case 'math': case 'semantics': case 'mstyle': case 'mpadded': return sequence(node.children)
    case 'mrow': {
      const fence = fenced(node)
      if (!fence) return sequence(node.children)
      return `<m:d><m:dPr><m:begChr m:val="${attr(fence.open)}"/><m:endChr m:val="${attr(fence.close)}"/></m:dPr><m:e>${sequence(fence.inner)}</m:e></m:d>`
    }
    case 'mi': {
      const text = textOf(node)
      const variant = VARIANT[node.attrs.mathvariant]
      if (node.attrs.mathvariant && !variant) throw new Error(`mathvariant ${node.attrs.mathvariant}`)
      return run(text, variant ?? ([...text].length > 1 ? { sty: 'p' } : {}))
    }
    case 'mn': return run(textOf(node), VARIANT[node.attrs.mathvariant] ?? {})
    case 'mo': return run(textOf(node), VARIANT[node.attrs.mathvariant] && node.attrs.mathvariant !== 'normal' ? VARIANT[node.attrs.mathvariant] : {})
    case 'mtext': case 'ms': return run(textOf(node).replace(/ /g, ' '), { nor: true })
    case 'mspace': return node.attrs.linebreak === 'newline' ? '' : space(node.attrs.width)
    case 'mfrac': {
      const thickness = String(node.attrs.linethickness ?? '')
      return `<m:f>${/^0/.test(thickness) ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : ''}<m:num>${filled(convert(kids[0]))}</m:num><m:den>${filled(convert(kids[1]))}</m:den></m:f>`
    }
    case 'msqrt': return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${filled(sequence(node.children))}</m:e></m:rad>`
    case 'mroot': return `<m:rad><m:deg>${convert(kids[1])}</m:deg>${base(kids[0])}</m:rad>`
    case 'msub': return `<m:sSub>${base(kids[0])}${arg('sub', kids[1])}</m:sSub>`
    case 'msup': return `<m:sSup>${base(kids[0])}${arg('sup', kids[1])}</m:sSup>`
    case 'msubsup': return `<m:sSubSup>${base(kids[0])}${arg('sub', kids[1])}${arg('sup', kids[2])}</m:sSubSup>`
    case 'mmultiscripts': throw new Error('mmultiscripts')
    case 'mover': case 'munder': {
      const above = node.name === 'mover'
      const mark = operator(kids[1])
      if (mark !== null && BAR.has(mark)) return `<m:bar><m:barPr><m:pos m:val="${above ? 'top' : 'bot'}"/></m:barPr>${base(kids[0])}</m:bar>`
      if (mark !== null && BRACE.has(mark)) return `<m:groupChr><m:groupChrPr><m:chr m:val="${attr(mark)}"/><m:pos m:val="${above ? 'top' : 'bot'}"/>${above ? '<m:vertJc m:val="bot"/>' : ''}</m:groupChrPr>${base(kids[0])}</m:groupChr>`
      if (above && mark !== null && ACCENT[mark] && (node.attrs.accent === 'true' || kids[1].attrs?.stretchy === 'true')) return `<m:acc><m:accPr><m:chr m:val="${ACCENT[mark]}"/></m:accPr>${base(kids[0])}</m:acc>`
      return above ? `<m:limUpp>${base(kids[0])}${arg('lim', kids[1])}</m:limUpp>` : `<m:limLow>${base(kids[0])}${arg('lim', kids[1])}</m:limLow>`
    }
    case 'munderover': return `<m:limUpp><m:e><m:limLow>${base(kids[0])}${arg('lim', kids[1])}</m:limLow></m:e>${arg('lim', kids[2])}</m:limUpp>`
    case 'mtable': return table(node)
    case 'mphantom': return `<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr><m:e>${sequence(node.children)}</m:e></m:phant>`
    case 'menclose': {
      const notation = String(node.attrs.notation ?? 'box')
      if (/box|roundedbox/.test(notation)) return `<m:borderBox><m:e>${sequence(node.children)}</m:e></m:borderBox>`
      const strike = /updiagonalstrike/.test(notation) ? '<m:strikeBLTR m:val="1"/>' : /downdiagonalstrike/.test(notation) ? '<m:strikeTLBR m:val="1"/>' : /horizontalstrike/.test(notation) ? '<m:strikeH m:val="1"/>' : null
      if (!strike) throw new Error(`menclose ${notation}`)
      return `<m:borderBox><m:borderBoxPr><m:hideTop m:val="1"/><m:hideBot m:val="1"/><m:hideLeft m:val="1"/><m:hideRight m:val="1"/>${strike}</m:borderBoxPr><m:e>${sequence(node.children)}</m:e></m:borderBox>`
    }
    case 'mtr': case 'mtd': return sequence(node.children)
    case 'annotation': case 'annotation-xml': return ''
    default: throw new Error(`MathML <${node.name}>`)
  }
}

/** OMML for a parsed MathML tree (the children of an <m:oMath>). */
export function mathmlToOmml(tree) {
  return convert(tree)
}

/**
 * A displayed equation with its numbers. `numbers` has one label per line
 * ("(3)" or null); a multi-line environment becomes an equation array with a
 * number on each numbered line, a single equation gets `numbers[0]`.
 */
export function displayOmml(tree, numbers = []) {
  let top = tree
  for (;;) {
    const kids = grouping(top) || top.name === 'math' ? flatten(top.children) : null
    if (!kids || kids.length !== 1) break
    top = kids[0]
  }
  if (top.name === 'mtable' && (alignedTable(top) || tableRows(top).every(row => row.length <= 1))) {
    const rows = tableRows(top).map(row => row.map(cell => sequence(cell.children)).join(run('&')))
    // One number for a block of several lines (equation + split/aligned): it goes on the middle line.
    const labels = numbers.filter(Boolean).length === 1 && rows.length > 1 && numbers.length <= 1 ? rows.map((unused, index) => index === Math.floor((rows.length - 1) / 2) ? numbers[0] : null) : numbers
    return equationArray(rows, labels)
  }
  const body = convert(tree)
  return numbers[0] ? equationArray([body], [numbers[0]]) : body
}
