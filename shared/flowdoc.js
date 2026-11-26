import { citeLabel, isCiteCommand, expandMacro, parseBib, parseDocument, parseInline, parseTabular, tabularCells } from './texdoc.js'
import { compressNumbers, referenceParts, sortReferences } from './bibstyle.js'
import { formatEntry, parseBibtex, sortKey } from './docx/bib.js'
import { ACCENTS, SYMBOLS, accent, ligatures } from './docx/tex.js'

/**
 * The paper as a flow of display blocks, for a client that draws it with its
 * own text system instead of a browser (the iOS app): headings, paragraphs,
 * lists, equations, figures, tables and the reference list, in reading order
 * and without pages. Inline LaTeX becomes styled runs; citations and
 * references come out as the labels the page shows. Every block keeps the
 * `file`, `start` and `end` of its source, so a client can edit a block and
 * write it back (`POST …/files/:id/splice`).
 *
 * A run is one of
 *   { t: 'text', v, b?, i?, code?, sc?, u?, sup?, sub?, strike? }
 *   { t: 'math', tex }
 *   { t: 'cite', v, keys }          v as printed: "[1, 2]", "(Lee et al., 2020)"
 *   { t: 'ref', v, label }          the number of what \ref points to
 *   { t: 'link', v, url }
 *   { t: 'note', n }                a footnote mark; the text is in block.notes
 *   { t: 'br' }
 */

const STYLE = {
  textbf: 'b', bf: 'b', bfseries: 'b', mathbf: 'b', textit: 'i', emph: 'i', it: 'i', em: 'i', itshape: 'i', textsl: 'i',
  texttt: 'code', tt: 'code', ttfamily: 'code', verb: 'code', lstinline: 'code', textsc: 'sc', sc: 'sc', scshape: 'sc',
  paragraph: 'b', subparagraph: 'b', underline: 'u', uline: 'u', textsuperscript: 'sup', textsubscript: 'sub', sout: 'strike', st: 'strike',
}
/** Commands that set a style for the rest of their group: {\bf …}. */
const SWITCH = new Set(['bf', 'bfseries', 'it', 'em', 'itshape', 'tt', 'ttfamily', 'sc', 'scshape'])
/** Commands whose arguments are not text of the page. */
const HIDDEN = new Set(['label', 'vspace', 'hspace', 'vskip', 'hskip', 'index', 'noindent', 'centering', 'raggedright', 'raggedleft', 'small', 'footnotesize', 'scriptsize', 'tiny',
  'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge', 'par', 'indent', 'linebreak', 'nolinebreak', 'pagebreak', 'newpage', 'clearpage', 'maketitle', 'appendix', 'toprule', 'midrule',
  'bottomrule', 'hline', 'frenchspacing', 'nocite', 'pnocite', 'thanks', 'footnotemark', 'phantom', 'hphantom', 'vphantom', 'setlength', 'rule', 'color', 'selectfont', 'fontsize',
  'bibliographystyle', 'protect', 'relax', 'looseness', 'sloppy', 'allowbreak', 'nobreak', 'medskip', 'smallskip', 'bigskip', 'vfill', 'cmidrule', 'addlinespace', 'cline', 'rowcolor', 'cellcolor'])
const REF = /^(ref|eqref|autoref|cref|Cref|pageref|nameref|subref|vref)$/
const WORD = { figure: 'Figure', table: 'Table', equation: 'Equation', section: 'Section', algorithm: 'Algorithm', chapter: 'Chapter' }

const WIDE = '[\u2e80-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]'
const WIDE_BREAK = new RegExp(`(${WIDE})[ \\t]*\\n[ \\t]*(?=${WIDE})`, 'g')
/** A line break of the source is a space, except between Chinese, Japanese or Korean characters, where it is nothing. */
const unwrap = text => text.replace(WIDE_BREAK, '$1').replace(/\s*\n\s*/g, ' ')

/** Runs next to each other with the same style are one run. */
function merge(runs) {
  const out = []
  for (const run of runs) {
    const last = out[out.length - 1]
    if (run.t === 'text' && !run.v) continue
    if (run.t === 'text' && last?.t === 'text' && ['b', 'i', 'code', 'sc', 'u', 'sup', 'sub', 'strike'].every(key => Boolean(last[key]) === Boolean(run[key]))) last.v += run.v
    else out.push(run)
  }
  return out
}

/** Without the spaces at either end. */
function trim(runs) {
  const out = runs.map(run => ({ ...run }))
  while (out.length && (out[0].t === 'br' || (out[0].t === 'text' && !out[0].v.trim()))) out.shift()
  while (out.length && (out[out.length - 1].t === 'br' || (out[out.length - 1].t === 'text' && !out[out.length - 1].v.trim()))) out.pop()
  if (out[0]?.t === 'text') out[0].v = out[0].v.trimStart()
  if (out[out.length - 1]?.t === 'text') out[out.length - 1].v = out[out.length - 1].v.trimEnd()
  return out
}

/** The plain words of some runs (a heading in an outline, a caption read aloud). */
export const plainText = runs => runs.map(run => run.t === 'math' ? run.tex : run.v ?? (run.t === 'br' ? ' ' : '')).join('').replace(/\s+/g, ' ').trim()

function createInline(doc, cite) {
  const macros = doc.preamble.macros ?? {}
  const notes = []

  function citation(node) {
    const groups = []
    let waiting = []
    for (const arg of node.args) {
      if (arg.optional) { waiting.push(arg.value); continue }
      groups.push({ post: waiting.length > 1 ? waiting[1] : waiting[0] ?? '', pre: waiting.length > 1 ? waiting[0] : '', keys: arg.value.split(',').map(key => key.trim()).filter(Boolean) })
      waiting = []
    }
    const keys = groups.flatMap(group => group.keys)
    if (/^(nocite|pnocite)$/i.test(node.name) || !keys.length) return []
    // A note is LaTeX too: p.~3, \S 2.
    const note = source => plainText(walk(parseInline(source, macros), {}, 1))
    const post = groups.map(group => group.post).filter(Boolean).map(note).join(', ')
    const pre = groups.map(group => group.pre).filter(Boolean).map(note).join(' ')
    const [open, close] = cite.bib.brackets ?? ['[', ']']
    let v
    if (cite.numeric) {
      const numbers = keys.map(key => cite.numbers.get(key))
      const known = numbers.filter(Boolean)
      const missing = keys.filter(key => !cite.numbers.get(key))
      const list = [cite.bib.compress ? compressNumbers(known) : known.join(', '), ...missing.map(key => `${key}?`)].filter(Boolean).join(', ')
      v = `${open}${pre ? `${pre} ` : ''}${list}${post ? `, ${post}` : ''}${close}`
      return [{ t: 'cite', v, keys, ...(cite.bib.superscript ? { sup: true } : {}) }]
    }
    const name = node.name[0].toLowerCase() + node.name.slice(1)
    const label = key => citeLabel(cite.entries[key], key)
    if (/^citeauthor/.test(name)) v = keys.map(key => label(key).names).join('; ')
    else if (/^citeyear/.test(name)) v = keys.map(key => label(key).year).join(', ')
    else if (/^(citet|textcite|cite)s?$/.test(name) && name !== 'citep') v = keys.map(key => `${label(key).names} (${label(key).year}${post ? `, ${post}` : ''})`).join('; ')
    else v = `(${pre ? `${pre} ` : ''}${keys.map(key => `${label(key).names}, ${label(key).year}`).join('; ')}${post ? `, ${post}` : ''})`
    return [{ t: 'cite', v, keys }]
  }

  function reference(node) {
    const label = (node.args.find(arg => !arg.optional)?.value ?? '').split(',')[0].trim()
    const target = doc.labels[label]
    const number = target?.number ?? target?.text ?? (typeof target === 'string' || typeof target === 'number' ? String(target) : null)
    let v = number == null || number === '' ? '??' : String(number)
    if (node.name === 'eqref') v = `(${v})`
    else if (/^(autoref|cref|Cref)$/.test(node.name) && target?.kind && WORD[target.kind]) v = `${WORD[target.kind]} ${v}`
    return [{ t: 'ref', v, label }]
  }

  /** Nodes of `parseInline` as runs; `style` is what the surrounding commands set. */
  function walk(nodes, style, depth) {
    const out = []
    let current = style
    const text = v => out.push({ t: 'text', v, ...current })
    // \'e and \'{e}: the accent command stands alone, its letter is what follows.
    let accentOf = null
    for (const node of nodes) {
      if (accentOf && (node.t === 'text' || node.t === 'group')) {
        const letters = node.t === 'text' ? node.v : plainText(walk(node.children, current, depth))
        text(accent(accentOf, [...letters][0] ?? '') + unwrap((current.code ? letters : ligatures(letters)).slice([...letters][0]?.length ?? 0)))
        accentOf = null
        continue
      }
      accentOf = null
      if (node.t === 'text') text(current.code ? node.v : unwrap(ligatures(node.v)))
      else if (node.t === 'math') out.push({ t: 'math', tex: node.tex.trim(), ...(node.display ? { display: true } : {}) })
      else if (node.t === 'br') out.push({ t: 'br' })
      else if (node.t === 'group') out.push(...walk(node.children, current, depth))
      else if (node.t === 'cmd') {
        const { name, args } = node
        const first = args.find(arg => !arg.optional)?.value ?? ''
        const inner = (source, add = {}) => walk(parseInline(source, macros), { ...current, ...add }, depth)
        if (macros[name] && depth < 8) out.push(...walk(parseInline(expandMacro(macros[name], args), macros), current, depth + 1))
        else if (isCiteCommand(name)) out.push(...citation(node))
        else if (REF.test(name)) out.push(...reference(node))
        else if (SWITCH.has(name) && !args.length) current = { ...current, [STYLE[name]]: true }
        else if (STYLE[name]) out.push(...inner(first, { [STYLE[name]]: true }))
        else if (name === 'footnote' || name === 'footnotetext') { notes.push(trim(merge(inner(first)))); out.push({ t: 'note', n: notes.length }) }
        else if (name === 'url' || name === 'nolinkurl') out.push({ t: 'link', v: first, url: first })
        else if (name === 'href') { const [url, label] = args.filter(arg => !arg.optional).map(arg => arg.value); out.push({ t: 'link', v: plainText(inner(label ?? url ?? '')), url: url ?? '' }) }
        else if (name === 'textcolor' || name === 'colorbox') out.push(...inner(args.filter(arg => !arg.optional)[1]?.value ?? ''))
        else if (name.length === 1 && ACCENTS[name] && /^[a-zA-Z]$/.test(first || '')) text(accent(name, first))
        else if (name.length === 1 && ACCENTS[name] && !/[a-zA-Z]/.test(name) && !args.length) accentOf = name
        else if (SYMBOLS[name] !== undefined && !args.some(arg => !arg.optional)) text(SYMBOLS[name])
        else if (name === 'today') text(doc.today ?? '')
        else if (name === 'item') out.push({ t: 'br' })
        else if (HIDDEN.has(name)) continue
        // A command this reader does not know: its text is most likely what it prints.
        else out.push(...args.filter(arg => !arg.optional).flatMap(arg => inner(arg.value)))
      }
    }
    return out
  }

  const runs = (source, style = {}) => trim(merge(walk(parseInline(source ?? '', macros), style, 0)))
  return { runs, takeNotes: () => notes.splice(0) }
}

/** Citation numbers and the entries behind them, as the paper's style orders them. */
function citations(doc, texts) {
  const bib = doc.layout.bib ?? { format: 'plain', system: 'bibtex', kind: 'numeric' }
  const entries = {}
  const raw = {}
  for (const [path, text] of Object.entries(texts)) if (/\.bib$/i.test(path)) { Object.assign(entries, parseBib(text)); Object.assign(raw, parseBibtex(text)) }
  const cited = doc.citations ?? []
  const keys = doc.nocite ? [...new Set([...cited, ...Object.keys(entries)])] : cited
  let order = sortReferences(keys, entries, bib)
  const legacy = bib.format === 'plain' && bib.system !== 'biblatex'
  // BibTeX styles that sort number the list by name, as the PDF does.
  if (legacy && bib.sort === 'name') order = keys.filter(key => entries[key] && raw[key]).sort((a, b) => sortKey(raw[a]).localeCompare(sortKey(raw[b])))
  const numeric = bib.kind ? bib.kind === 'numeric' : doc.layout.cite === 'numeric'
  return { bib, entries, raw, order, legacy, numeric, numbers: new Map(order.map((key, index) => [key, index + 1])) }
}

function findAsset(paths, name, from) {
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : ''
  for (const base of [name, dir + name]) for (const extension of ['', '.pdf', '.png', '.jpg', '.jpeg', '.PNG', '.JPG']) if (paths.has(base + extension)) return base + extension
  return null
}

/**
 * `texts`: every text file of the project by path. `main`: the main .tex file.
 * `assets`: paths of the project's other files (figures). `today`: the date \today prints.
 */
export function flowDocument(texts, main, { assets = [], today = '' } = {}) {
  const parsed = parseDocument(texts, main)
  // The paper's own script decides how its date reads, not the language of whoever is reading it.
  const doc = { ...parsed, today: typeof today === 'string' ? today : (parsed.layout?.cjk ? today?.cjk : today?.latin) ?? '' }
  const cite = citations(doc, texts)
  const inline = createInline(doc, cite)
  const assetPaths = new Set(assets)
  const blocks = []
  const outline = []
  const at = block => ({ file: block.file, start: block.start, end: block.end })
  const push = (block, source) => {
    const notes = inline.takeNotes()
    // A block is known by its place in the paper, not by its offset: typing elsewhere moves offsets, and a client that
    // reads the paper again while it is being written keeps its place and its picked block.
    blocks.push({ id: `b${blocks.length}`, ...block, ...at(source), ...(notes.length ? { notes } : {}) })
  }
  const LEVEL = { part: 1, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 5 }

  for (const block of doc.blocks) {
    switch (block.type) {
      case 'title': {
        const authors = String(doc.preamble.author ?? '').split(/\\and\b|\\AND\b/).map(author => author.split(/\\\\(?:\[[^\]]*\])?/).map(line => inline.runs(line)).filter(line => line.length)).filter(lines => lines.length)
        push({ type: 'title', runs: inline.runs(String(doc.preamble.title ?? '').replace(/\\\\(?:\[[^\]]*\])?/g, ' ')), authors, date: inline.runs(doc.preamble.date ?? '') }, block)
        break
      }
      case 'abstracthead':
        push({ type: 'heading', level: 3, number: '', runs: [{ t: 'text', v: doc.layout.names?.abstract ?? (doc.layout.cjk ? '摘要' : 'Abstract') }], fixed: true }, block)
        break
      case 'heading': {
        const runs = inline.runs(block.text?.source ?? '')
        const level = LEVEL[block.level] ?? 2
        const number = block.number == null ? '' : `${block.prefix ?? ''}${block.number}`
        push({ type: 'heading', level, number, runs, edit: block.text ? { start: block.text.start, end: block.text.end } : undefined }, block)
        if (level <= 3) outline.push({ id: blocks[blocks.length - 1].id, level, number, text: plainText(runs) })
        break
      }
      case 'para':
        push({ type: 'para', runs: inline.runs(block.source, block.italic ? { i: true } : {}), source: block.source, ...(block.abstract ? { abstract: true } : {}), ...(block.align ? { align: block.align } : {}), ...(block.lead ? { lead: inline.runs(block.lead.source ?? block.lead.text ?? String(block.lead)) } : {}) }, block)
        break
      case 'list':
        push({ type: 'list', ordered: Boolean(block.ordered), items: block.items.map(item => ({ runs: inline.runs(item.source), label: item.label ? plainText(inline.runs(item.label)) : null, nested: Boolean(item.nested), start: item.start, end: item.end, source: item.source })) }, block)
        break
      case 'equation':
        push({ type: 'equation', env: block.env, rows: block.rows.map(row => ({ tex: row.tex.replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(nonumber|notag)(?![a-zA-Z])/g, '').trim(), number: row.tag ?? (row.number != null ? String(row.number) : null) })), source: block.source }, block)
        break
      case 'figure': {
        const images = [...block.source.matchAll(/\\includegraphics\*?\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)].map(match => findAsset(assetPaths, match[1].trim(), block.file)).filter(Boolean)
        push({ type: 'figure', kind: block.kind, number: block.number ?? null, caption: inline.runs(block.caption?.source ?? ''), images, drawn: images.length === 0, source: block.source }, block)
        break
      }
      case 'table': {
        const cells = tabularCells(block.source)
        const parsed = parseTabular(block.source)
        // A cell keeps where its text stands in the file, so it can be edited on its own.
        const rows = cells && parsed ? cells.rows.map((row, r) => row.cells.map((cell, c) => {
          const shape = parsed.rows[r]?.cells[c] ?? {}
          return { runs: inline.runs(block.source.slice(cell.start, cell.end)), span: shape.colspan ?? 1, ...(shape.align ? { align: shape.align } : {}), start: block.start + cell.start, end: block.start + cell.end }
        })) : []
        // The rows above the first rule inside the table are its head.
        const head = parsed ? parsed.rows.findIndex((row, r) => r > 0 && row.rules?.length) : -1
        push({ type: 'table', number: block.number ?? null, caption: inline.runs(block.caption?.source ?? ''), captionFirst: Boolean(block.captionFirst), rows, head: Math.max(0, head),
          aligns: (parsed?.columns ?? []).map(column => column.align ?? 'left'), source: block.source }, block)
        break
      }
      case 'bibliography': {
        const entries = cite.order.map(key => {
          let runs
          if (cite.legacy && cite.numeric && cite.raw[key]) {
            const bst = String(cite.bib.style ?? '').toLowerCase()
            runs = inline.runs(formatEntry(cite.raw[key], /^ieee/.test(bst) || doc.layout.name === 'IEEE' ? 'ieee' : 'plain', { abbreviate: /^(abbrv|ieeetr|acm|siam)/.test(bst) }))
          } else runs = merge(referenceParts(cite.entries[key], cite.bib).map(part => ({ t: 'text', v: part.v, ...(part.i ? { i: true } : {}) })))
          return { key, label: cite.numeric ? `[${cite.numbers.get(key)}]` : null, runs }
        })
        if (entries.length) {
          push({ type: 'heading', level: 2, number: '', runs: [{ t: 'text', v: doc.layout.names?.references ?? (doc.layout.cjk ? '参考文献' : 'References') }], fixed: true }, block)
          push({ type: 'bibliography', entries }, block)
        }
        break
      }
      case 'raw':
        push({ type: 'raw', env: block.env ?? null, source: block.source }, block)
        break
      case 'missing':
        push({ type: 'missing', path: block.source }, block)
        break
      default:
        // break, pagestyle, toc, matter: page furniture, which a flow without pages does not have.
        break
    }
  }
  return { main, cjk: doc.layout.cjk ?? null, title: plainText(blocks.find(block => block.type === 'title')?.runs ?? []), blocks, outline }
}

export { parseInline }
