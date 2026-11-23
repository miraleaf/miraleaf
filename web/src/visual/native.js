// Rendering LaTeX fragments in the browser, without TeX.
//
// The desktop app compiles TikZ pictures, plots, algorithms and unknown
// environments exactly. A plain browser has no compiler, so this module draws
// the common cases itself: a subset of TikZ (nodes, straight and curved paths,
// arrows, styles, colours), pgfplots line/bar/scatter plots, algorithmic
// pseudo-code, sub-figures, and simple wrapper environments. Anything it does
// not understand makes it return null, and the caller shows the source instead
// of a wrong picture.
import { commandArg, dimension, readGroup } from '@shared/texdoc.js'
import { algorithmLines } from '@shared/algorithm.js'

const CM = 28.4528
const SIZE_EM = { tiny: 0.5, scriptsize: 0.7, footnotesize: 0.8, small: 0.9, normalsize: 1, large: 1.2, Large: 1.44, LARGE: 1.728, huge: 2.074, Huge: 2.488 }
const BASE_COLORS = {
  red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], cyan: [0, 255, 255], magenta: [255, 0, 255], yellow: [255, 255, 0],
  black: [0, 0, 0], white: [255, 255, 255], gray: [128, 128, 128], grey: [128, 128, 128], darkgray: [64, 64, 64], lightgray: [191, 191, 191],
  brown: [191, 128, 64], lime: [191, 255, 0], olive: [128, 128, 0], orange: [255, 128, 0], pink: [255, 191, 191], purple: [191, 0, 64],
  teal: [0, 128, 128], violet: [128, 0, 128],
}
const LINE_WIDTH = { 'ultra thin': 0.1, 'very thin': 0.2, thin: 0.4, semithick: 0.6, thick: 0.8, 'very thick': 1.2, 'ultra thick': 1.6 }
const DASH = { dashed: '3 3', dotted: '0.6 2', 'densely dashed': '3 2', 'loosely dashed': '3 6', 'densely dotted': '0.6 1', 'loosely dotted': '0.6 4', 'dash dot': '3 2 0.6 2', solid: '' }
const ANCHORS = {
  center: [0, 0], north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0],
  'north east': [1, 1], 'north west': [-1, 1], 'south east': [1, -1], 'south west': [-1, -1],
}
const SIDES = { above: [0, 1], below: [0, -1], left: [-1, 0], right: [1, 0], 'above left': [-1, 1], 'above right': [1, 1], 'below left': [-1, -1], 'below right': [1, -1] }
const ARROW_TIP = /^(|[<>|]+|\{.*\}|stealth'?|latex'?|to|implies|Stealth|Latex|Triangle|Circle|Bar|Straight Barb|angle \d+|triangle \d+|o|\*|\)|\()$/
/** TikZ option keys the drawing acts on (or that change nothing visible). Any other key means the picture is only approximate. */
const KNOWN_KEYS = new Set(['draw', 'fill', 'text', 'color', 'line width', 'rounded corners', 'sharp corners', 'opacity', 'fill opacity', 'draw opacity', 'text opacity', 'font',
  'circle', 'rectangle', 'ellipse', 'diamond', 'coordinate', 'text width', 'align', 'anchor', 'xshift', 'yshift', 'x', 'y', 'scale', 'xscale', 'yscale', 'node distance',
  'midway', 'pos', 'near start', 'near end', 'at start', 'at end', 'bend left', 'bend right', 'radius', 'x radius', 'y radius', 'start angle', 'end angle', 'delta angle',
  'line cap', 'line join', '>', 'baseline', 'remember picture', 'smooth', 'semithick', 'solid', 'center', 'text centered', 'shape', 'on grid'])
const PLOT_CYCLE = [['blue', '*'], ['red', 'square*'], ['brown!60!black', 'otimes*'], ['black', 'star'], ['blue', 'diamond*'], ['red', 'triangle*']]

/** Index just past the bracket that opens at `i` (`open`/`close` are one character each); braces inside are skipped whole. */
function balanced(text, i, open, close) {
  let depth = 0
  for (let k = i; k < text.length; k += 1) {
    const char = text[k]
    if (char === '\\') { k += 1; continue }
    if (char === '{' && open !== '{') { const group = readGroup(text, k); if (!group) return -1; k = group[1] - 1; continue }
    if (char === open) depth += 1
    else if (char === close) { depth -= 1; if (depth === 0) return k + 1 }
  }
  return -1
}

/** Split on a separator that is outside every {…}, […] and (…). */
function splitTop(text, separator) {
  const parts = []
  let depth = 0
  let from = 0
  for (let k = 0; k < text.length; k += 1) {
    const char = text[k]
    if (char === '\\') { k += 1; continue }
    if ('{[('.includes(char)) depth += 1
    else if ('}])'.includes(char)) depth -= 1
    else if (depth === 0 && text.startsWith(separator, k)) { parts.push(text.slice(from, k)); from = k + separator.length; k += separator.length - 1 }
  }
  parts.push(text.slice(from))
  return parts
}

const unbrace = value => { const text = value.trim(); return text.startsWith('{') && readGroup(text, 0)?.[1] === text.length ? text.slice(1, -1).trim() : text }

export function createNative({ inline, table, graphic, texts, layout, fontFamily, preamble }) {
  const em = () => layout().size
  const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const el = (tag, className, html) => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (html !== undefined) node.innerHTML = html
    return node
  }

  const boxed = []   // widths of the panels (sub-figure, minipage) being laid out, innermost last

  /** A length in pt: `3cm`, `0.6\linewidth`, `2` (taken as `unit`), `1.5em`. */
  function length(value, available, unit = 1) {
    const text = unbrace(String(value ?? ''))
    const relative = text.match(/^(-?\d*\.?\d*)\s*\\(linewidth|columnwidth|textwidth|hsize|textheight)\b/)
    if (relative) {
      const factor = relative[1] === '' ? 1 : relative[1] === '-' ? -1 : Number(relative[1])
      if (boxed.length) return factor * boxed[boxed.length - 1]
      const base = { linewidth: available, hsize: available, columnwidth: Math.min(available, layout().columnWidth ?? available), textwidth: layout().text[0], textheight: layout().text[1] }[relative[2]]
      return factor * base
    }
    const fixed = dimension(text, em())
    if (fixed !== null) return fixed
    const number = /^[\d.\s+\-*/()]+$/.test(text) ? arithmetic(text) : Number(text)
    return text !== '' && Number.isFinite(number) ? number * unit : null
  }

  const arithmeticOrNaN = text => /^[\d.\s+\-*/()]+$/.test(text) ? arithmetic(text) : NaN

  /** `2*0.5+1`, `(3-1)/4`: the arithmetic coordinates contain once a loop variable has been filled in. */
  function arithmetic(text) {
    const source = text.replace(/\s+/g, '')
    let at = 0
    const factor = () => {
      if (source[at] === '-') { at += 1; return -factor() }
      if (source[at] === '+') { at += 1; return factor() }
      if (source[at] === '(') { at += 1; const value = sum(); if (source[at] !== ')') return NaN; at += 1; return value }
      const match = source.slice(at).match(/^\d*\.?\d+/)
      if (!match) return NaN
      at += match[0].length
      return Number(match[0])
    }
    const product = () => { let value = factor(); while (source[at] === '*' || source[at] === '/') { const operator = source[at]; at += 1; const next = factor(); value = operator === '*' ? value * next : value / next } return value }
    const sum = () => { let value = product(); while (source[at] === '+' || source[at] === '-') { const operator = source[at]; at += 1; const next = product(); value = operator === '+' ? value + next : value - next } return value }
    const value = sum()
    return at === source.length ? value : NaN
  }

  /** Unroll \foreach \x [/\y] in {a,b,...,n} {body} by substitution (nested loops too); null when a loop is not of that form. */
  function unroll(source, depth = 0) {
    const loop = source.match(/\\foreach\s*((?:\\[a-zA-Z]+\s*\/?\s*)+)\s+in\s*\{/)
    if (!loop) return source
    if (depth > 200) return null
    const names = loop[1].split('/').map(name => name.trim())
    const listGroup = readGroup(source, loop.index + loop[0].length - 1)
    if (!listGroup) return null
    let bodyAt = listGroup[1]
    while (/\s/.test(source[bodyAt])) bodyAt += 1
    let body
    let end
    if (source[bodyAt] === '{') { const group = readGroup(source, bodyAt); if (!group) return null; body = group[0]; end = group[1] }
    else { end = source.indexOf(';', bodyAt); if (end < 0) return null; end += 1; body = source.slice(bodyAt, end) }
    let items = splitTop(listGroup[0], ',').map(item => item.trim()).filter(Boolean)
    const dots = items.indexOf('...')
    if (dots >= 0) {
      const first = Number(items[0])
      const step = dots >= 2 ? Number(items[dots - 1]) - Number(items[dots - 2]) : 1
      const from = Number(items[dots - 1])
      const last = Number(items[dots + 1])
      if (![first, step, from, last].every(Number.isFinite) || !step || (last - from) / step > 200) return null
      const filled = items.slice(0, dots)
      for (let value = from + step; step > 0 ? value <= last + 1e-9 : value >= last - 1e-9; value += step) filled.push(String(Number(value.toPrecision(10))))
      items = filled
    }
    if (items.length > 200) return null
    const repeated = items.map(item => {
      const values = names.length > 1 ? item.split('/') : [item]
      let text = body
      names.forEach((name, index) => { text = text.replace(new RegExp(`\\\\${name.slice(1)}(?![a-zA-Z])`, 'g'), () => unbrace(values[index] ?? values[0])) })
      return text
    }).join('\n')
    return unroll(source.slice(0, loop.index) + repeated + source.slice(end), depth + 1)
  }

  /* ------------------------------- colours ------------------------------ */

  function definedColors(source, into) {
    for (const match of source.matchAll(/\\definecolor\s*\{([^}]+)\}\s*\{([^}]+)\}\s*\{([^}]+)\}/g)) {
      const [, name, model, value] = match
      const parts = value.split(',').map(part => Number(part.trim()))
      if (model === 'HTML') into[name] = [0, 2, 4].map(at => parseInt(value.trim().slice(at, at + 2), 16))
      else if (model === 'RGB') into[name] = parts
      else if (model === 'rgb') into[name] = parts.map(part => part * 255)
      else if (model === 'gray') into[name] = [parts[0] * 255, parts[0] * 255, parts[0] * 255]
    }
    for (const match of source.matchAll(/\\colorlet\s*\{([^}]+)\}\s*\{([^}]+)\}/g)) { const rgb = mix(match[2], into); if (rgb) into[match[1]] = rgb }
    return into
  }
  let projectColors = null
  let projectColorsFor = null
  /** Colours the project defines anywhere (preamble, style files). */
  function documentColors() {
    const all = texts()
    if (projectColorsFor !== all) {
      projectColorsFor = all
      projectColors = {}
      for (const [path, text] of Object.entries(all)) if (/\.(tex|sty|cls)$/.test(path) && text.includes('color')) definedColors(text, projectColors)
    }
    return projectColors
  }
  /** xcolor mixing: `blue!30`, `red!60!black`, `c1!20!c2!50!c3`. */
  function mix(spec, colors) {
    const parts = String(spec).trim().split('!').map(part => part.trim())
    const named = name => colors[name] ?? BASE_COLORS[name] ?? null
    let current = named(parts[0])
    if (!current) return null
    for (let k = 1; k < parts.length; k += 2) {
      const share = Number(parts[k]) / 100
      const other = parts[k + 1] === undefined ? [255, 255, 255] : named(parts[k + 1])
      if (!other || !Number.isFinite(share)) return null
      current = current.map((value, index) => value * share + other[index] * (1 - share))
    }
    return current
  }
  const css = rgb => rgb ? `rgb(${rgb.map(value => Math.round(Math.max(0, Math.min(255, value)))).join(',')})` : null

  /* ------------------------------- options ------------------------------ */

  /** `a, b=c, d/.style={…}` → ordered [key, value] pairs with styles expanded; style definitions go into `styles`. */
  function options(text, styles, depth = 0) {
    const out = []
    for (const part of splitTop(text ?? '', ',')) {
      const item = part.trim()
      if (!item) continue
      const equals = splitTop(item, '=')
      const key = equals[0].trim().replace(/\s+/g, ' ')
      const value = equals.length > 1 ? unbrace(item.slice(item.indexOf('=') + 1)) : true
      const style = key.match(/^(.*)\/\.(style|append style|prefix style)$/)
      if (style) { styles[style[1].trim()] = style[2] === 'append style' && styles[style[1].trim()] ? `${styles[style[1].trim()]},${value}` : String(value); continue }
      if (value === true && styles[key] !== undefined && depth < 8) out.push(...options(styles[key], styles, depth + 1))
      else out.push([key, value])
    }
    return out
  }

  function fontStyle(spec, target) {
    for (const match of String(spec).matchAll(/\\([a-zA-Z]+)/g)) {
      const name = match[1]
      if (SIZE_EM[name]) target.size = SIZE_EM[name]
      else if (name === 'bfseries' || name === 'bf') target.bold = true
      else if (name === 'itshape' || name === 'it' || name === 'slshape') target.italic = true
      else if (name === 'sffamily' || name === 'sf') target.family = 'Helvetica, Arial, sans-serif'
      else if (name === 'ttfamily' || name === 'tt') target.family = 'ui-monospace, Menlo, monospace'
      else if (name === 'scshape') target.caps = true
    }
  }

  /** Drawing attributes shared by nodes and paths. */
  function paint(pairs, colors, initial) {
    const style = { stroke: null, fill: null, text: null, width: 0.4, dash: '', corners: 0, opacity: 1, start: false, end: false, font: {}, ...initial }
    for (const [key, value] of pairs) {
      if (key === 'draw') style.stroke = value === true ? (style.color ?? [0, 0, 0]) : value === 'none' ? null : mix(value, colors) ?? [0, 0, 0]
      else if (key === 'fill') style.fill = value === true ? (style.color ?? [0, 0, 0]) : value === 'none' ? null : mix(value, colors)
      else if (key === 'text') style.text = mix(value, colors)
      else if (key === 'color') { style.color = mix(value, colors); if (style.stroke) style.stroke = style.color; style.text ??= style.color }
      else if (key === 'line width') style.width = length(value, 0) ?? style.width
      else if (LINE_WIDTH[key] !== undefined) style.width = LINE_WIDTH[key]
      else if (DASH[key] !== undefined) style.dash = DASH[key]
      else if (key === 'rounded corners') style.corners = value === true ? 4 : length(value, 0) ?? 4
      else if (key === 'sharp corners') style.corners = 0
      else if (key === 'opacity' || key === 'fill opacity' || key === 'draw opacity') style.opacity = Number(value)
      else if (key === 'font') fontStyle(value, style.font)
      else if (value === true && key.includes('-') && splitTop(key, '-').length === 2 && splitTop(key, '-').every(tip => ARROW_TIP.test(tip.trim()))) {
        const tips = splitTop(key, '-')
        style.start = Boolean(tips[0].trim())
        style.end = Boolean(tips[1].trim())
      }
      else if (value === true && mix(key, colors)) { style.color = mix(key, colors); if (initial?.implicitStroke !== false) style.stroke = style.color; style.text ??= style.color; if (style.fill && initial?.fillFollows) style.fill = style.color }
    }
    return style
  }

  /* -------------------------------- TikZ -------------------------------- */

  let ruler = null
  /** Lay out a node's text off-screen and read its size in pt. */
  function measure(html, font, width) {
    if (!ruler) { ruler = el('div', 'vx vx-measure'); ruler.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none' }
    if (!ruler.isConnected) document.body.append(ruler)
    const box = el('div', 'vtk-text', html)
    box.style.cssText = `${font}${width ? `width:${width}pt;white-space:normal;` : ''}position:absolute`
    ruler.replaceChildren(box)
    const rect = box.getBoundingClientRect()
    ruler.replaceChildren()
    return [rect.width * 0.75, rect.height * 0.75]
  }

  function tikz(source, available) {
    const begin = source.match(/\\begin\{tikzpicture\}/)
    const close = source.lastIndexOf('\\end{tikzpicture}')
    if (!begin || close < 0) return null
    let at = begin.index + begin[0].length
    const styles = {}
    const colors = { ...documentColors() }
    let pictureOptions = ''
    const lead = source.slice(at).match(/^\s*\[/)
    if (lead) { const end = balanced(source, at + lead[0].length - 1, '[', ']'); if (end < 0) return null; pictureOptions = source.slice(at + lead[0].length, end - 1); at = end }
    let body = source.slice(at, close)
    if (!/\\begin\{(axis|semilogxaxis|semilogyaxis|loglogaxis)\}/.test(body)) body = unroll(body)
    if (body === null) return null
    const plot = body.match(/\\begin\{(axis|semilogxaxis|semilogyaxis|loglogaxis)\}/)
    if (plot) return axis(body, available, colors)
    if (/\\(foreach|matrix|pic|graph|spy|shade|pgfmathsetmacro|newcommand|def)\b|\bplot\s*(\[|\(|file|table|function)|\\begin\{(?!scope)/.test(body)) return null
    definedColors(body, colors)
    for (const match of body.matchAll(/\\tikzset\s*\{/g)) { const group = readGroup(body, match.index + match[0].length - 1); if (group) options(group[0], styles) }
    for (const match of body.matchAll(/\\tikzstyle\s*\{([^}]+)\}\s*=\s*\[/g)) { const end = balanced(body, match.index + match[0].length - 1, '[', ']'); if (end > 0) styles[match[1]] = body.slice(match.index + match[0].length, end - 1) }
    if (/\\begin\{scope\}\s*\[[^\]]*(shift|scale|rotate)/.test(body)) return null
    body = body.replace(/\\(definecolor\s*\{[^}]+\}\s*\{[^}]+\}\s*\{[^}]+\}|colorlet\s*\{[^}]+\}\s*\{[^}]+\}|usetikzlibrary\s*\{[^}]*\}|begin\{scope\}(\s*\[[^\]]*\])?|end\{scope\})/g, '')
      .replace(/\\tikzset\s*(\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})/g, '').replace(/\\tikzstyle\s*\{[^}]+\}\s*=\s*\[[^\]]*\]/g, '')
    const picture = Object.fromEntries(options(pictureOptions, styles))
    const scale = Number(picture.scale ?? 1) || 1
    const ux = (length(picture.x, 0) ?? CM) * scale * (Number(picture.xscale ?? 1) || 1)
    const uy = (length(picture.y, 0) ?? CM) * scale * (Number(picture.yscale ?? 1) || 1)
    const distance = length(picture['node distance'], 0) ?? CM
    const baseFont = {}
    if (picture.font) fontStyle(picture.font, baseFont)
    const everyNode = styles['every node'] ?? ''
    const nodes = new Map()
    const shapes = []   // svg strings, in drawing order
    const labels = []   // { x, y, w, h, html, css }
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
    const grow = (x, y, pad = 0) => { box.x0 = Math.min(box.x0, x - pad); box.x1 = Math.max(box.x1, x + pad); box.y0 = Math.min(box.y0, y - pad); box.y1 = Math.max(box.y1, y + pad) }
    let failed = false
    let arrowId = 0
    /** An option list of this picture; keys the drawing does not act on are remembered, since TeX's picture will differ by them. */
    function opts(text) {
      const pairs = options(text, styles)
      for (const [key, value] of pairs) {
        if (KNOWN_KEYS.has(key) || LINE_WIDTH[key] !== undefined || DASH[key] !== undefined || SIDES[key] || /^(minimum|inner|outer) /.test(key) || /^(every |execute |name$)/.test(key)) continue
        if (value === true && (mix(key, colors) || (key.includes('-') && splitTop(key, '-').length === 2 && splitTop(key, '-').every(tip => ARROW_TIP.test(tip.trim()))))) continue
        why.add(`option “${key.slice(0, 24)}”`)
      }
      return pairs
    }
    opts(pictureOptions)
    const why = new Set()   // what makes this drawing differ from TeX's
    if (scale !== 1 || picture.xscale !== undefined || picture.yscale !== undefined) why.add('scaled picture')
    // (the picture's own options are checked now that the list of reasons exists)
    const defs = []

    /** Where the line from a node's centre towards (tx, ty) leaves the node. */
    function border(node, tx, ty) {
      const dx = tx - node.x
      const dy = ty - node.y
      if (!node.w || !node.h || (!dx && !dy)) return [node.x, node.y]
      if (node.shape === 'circle' || node.shape === 'ellipse') {
        const k = 1 / Math.hypot(dx / (node.w / 2), dy / (node.h / 2))
        return [node.x + dx * k, node.y + dy * k]
      }
      const k = Math.min(dx ? node.w / 2 / Math.abs(dx) : Infinity, dy ? node.h / 2 / Math.abs(dy) : Infinity)
      return [node.x + dx * k, node.y + dy * k]
    }
    function anchorOf(node, name) {
      const fixed = ANCHORS[name]
      if (fixed) {
        if ((node.shape === 'circle' || node.shape === 'ellipse') && fixed[0] && fixed[1]) return [node.x + fixed[0] * node.w / 2 * Math.SQRT1_2, node.y + fixed[1] * node.h / 2 * Math.SQRT1_2]
        return [node.x + fixed[0] * node.w / 2, node.y + fixed[1] * node.h / 2]
      }
      const angle = Number(name)
      if (!Number.isFinite(angle)) { failed = true; return [node.x, node.y] }
      return border(node, node.x + Math.cos(angle * Math.PI / 180), node.y + Math.sin(angle * Math.PI / 180))
    }
    /** A coordinate's inside: `1,2` · `30:1cm` · `name` · `name.east` · `$(a)!.5!(b)$` · `$(a)+(1,0)$`. */
    function point(text, current) {
      const inner = text.trim()
      if (inner.startsWith('$') && inner.endsWith('$')) {
        const expr = inner.slice(1, -1).trim()
        const partway = expr.match(/^\(([^()]*)\)\s*!\s*(-?\d*\.?\d+)\s*!\s*\(([^()]*)\)$/)
        if (partway) {
          const a = point(partway[1], current)
          const b = point(partway[3], current)
          const t = Number(partway[2])
          return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
        }
        const terms = [...expr.matchAll(/([+-])?\s*(?:(-?\d*\.?\d+)\s*\*\s*)?\(([^()]*)\)/g)]
        if (!terms.length || terms.map(term => term[0]).join('').replace(/\s/g, '') !== expr.replace(/\s/g, '')) { failed = true; return { x: 0, y: 0 } }
        let x = 0
        let y = 0
        for (const term of terms) {
          const value = point(term[3], current)
          const factor = (term[1] === '-' ? -1 : 1) * (term[2] === undefined ? 1 : Number(term[2]))
          x += value.x * factor
          y += value.y * factor
        }
        return { x, y }
      }
      const polar = inner.match(/^(-?\d*\.?\d+)\s*:\s*(.+)$/)
      if (polar) {
        const radius = length(polar[2], 0, ux)
        if (radius === null) { failed = true; return { x: 0, y: 0 } }
        return { x: Math.cos(polar[1] * Math.PI / 180) * radius, y: Math.sin(polar[1] * Math.PI / 180) * radius }
      }
      const pair = splitTop(inner, ',')
      if (pair.length === 2) {
        const x = length(pair[0], 0, ux)
        const y = length(pair[1], 0, uy)
        if (x === null || y === null) { failed = true; return { x: 0, y: 0 } }
        return { x, y }
      }
      const perpendicular = inner.match(/^(.*?)\s*(\|-|-\|)\s*(.*)$/)
      if (perpendicular) {
        const a = point(perpendicular[1], current)
        const b = point(perpendicular[3], current)
        return perpendicular[2] === '|-' ? { x: a.x, y: b.y } : { x: b.x, y: a.y }
      }
      const dot = inner.lastIndexOf('.')
      const whole = nodes.get(inner)
      if (whole) { if (whole.textSized) why.add('path attached to a node sized by its text'); return { x: whole.x, y: whole.y, node: whole } }
      const owner = dot > 0 ? nodes.get(inner.slice(0, dot).trim()) : null
      if (owner?.textSized) why.add('path attached to a node sized by its text')
      if (owner) { const [x, y] = anchorOf(owner, inner.slice(dot + 1).trim()); return { x, y } }
      failed = true
      return { x: 0, y: 0 }
    }

    function textHtml(text) {
      return splitTop(text, '\\\\').map(line => inline(line.replace(/^\s*\[[^\]]*\]/, '').trim())).join('<br>')
    }

    /** Create a node from its options, text and (optional) position; returns it after drawing its shape. */
    function addNode(optionText, name, where, text, pathStyle, defaults = {}) {
      const pairs = opts(`${everyNode},${optionText}`, styles)
      const map = Object.fromEntries(pairs)
      const style = paint(pairs, colors, { font: { ...baseFont }, implicitStroke: false, color: pathStyle?.inherit ?? null, text: pathStyle?.inherit ?? null })
      const size = (style.font.size ?? 1) * em()
      const font = `font-size:${size}pt;${style.font.bold ? 'font-weight:bold;' : ''}${style.font.italic ? 'font-style:italic;' : ''}${style.font.family ? `font-family:${style.font.family};` : `font-family:${fontFamily()};`}${style.font.caps ? 'font-variant:small-caps;' : ''}`
      const textWidth = map['text width'] !== undefined ? length(map['text width'], available) : null
      const align = map.align ?? (textWidth ? 'left' : 'center')
      const html = text === null ? '' : textHtml(text)
      if (/class="tx (unk|[^"]*guess)/.test(html)) why.add('unknown command in a node')
      const [tw, th] = html ? measure(html, `${font}text-align:${align};`, textWidth) : [0, 0]
      const sep = length(map['inner sep'], 0) ?? size / 3
      const xsep = length(map['inner xsep'], 0) ?? sep
      const ysep = length(map['inner ysep'], 0) ?? sep
      const minimum = length(map['minimum size'], 0) ?? 0
      let w = text === null ? 0 : Math.max((textWidth ?? tw) + 2 * xsep, length(map['minimum width'], 0) ?? minimum)
      let h = text === null ? 0 : Math.max(th + 2 * ysep, length(map['minimum height'], 0) ?? minimum)
      const shape = map.circle ? 'circle' : map.ellipse ? 'ellipse' : map.diamond ? 'diamond' : map.coordinate ? 'coordinate' : 'rectangle'
      if (shape === 'circle') { const d = Math.max(Math.hypot(tw + 2 * xsep, th + 2 * ysep) * 0.86, w, h, minimum); w = d; h = d }
      else if (shape === 'ellipse') { w = Math.max(w, (tw + 2 * xsep) * 1.3); h = Math.max(h, (th + 2 * ysep) * 1.3) }
      else if (shape === 'diamond') { w = Math.max(w, (tw + 2 * xsep) * 1.6); h = Math.max(h, (th + 2 * ysep) * 1.6) }
      else if (shape === 'coordinate') { w = 0; h = 0 }
      let x = where?.x ?? 0
      let y = where?.y ?? 0
      let anchor = map.anchor && map.anchor !== true ? String(map.anchor) : defaults.anchor ?? 'center'
      // above/below/left/right: either relative to another node (positioning library) or a shifted anchor at the position.
      for (const [key, value] of pairs) {
        const side = SIDES[key]
        if (!side) continue
        const of = value === true ? null : String(value).match(/^(.*?)\s*\bof\s+(.+)$/)
        if (of) {
          const other = nodes.get(of[2].trim().replace(/^\(|\)$/g, ''))
          if (!other) { failed = true; break }
          why.add('relative placement (positioning)')
          const gap = of[1].trim() ? length(of[1].split(' and ')[0], 0, CM) ?? distance : distance
          x = other.x + side[0] * (other.w / 2 + gap + w / 2)
          y = other.y + side[1] * (other.h / 2 + gap + h / 2)
          anchor = 'center'
        } else {
          const gap = value === true ? 0 : length(value, 0, CM) ?? 0
          x += side[0] * gap
          y += side[1] * gap
          anchor = Object.keys(ANCHORS).find(candidate => ANCHORS[candidate][0] === -side[0] && ANCHORS[candidate][1] === -side[1]) ?? anchor
        }
      }
      x += length(map.xshift, 0, 1) ?? 0
      y += length(map.yshift, 0, 1) ?? 0
      const offset = ANCHORS[anchor] ?? [0, 0]
      x -= offset[0] * w / 2
      y -= offset[1] * h / 2
      const sized = map['minimum size'] !== undefined || (map['minimum width'] !== undefined && map['minimum height'] !== undefined)
      if (textWidth) why.add('wrapped node text (text width)')
      if (text !== null && html && shape !== 'rectangle' && shape !== 'coordinate' && !sized) why.add(`${shape} sized by its text`)
      const node = { x, y, w, h, shape, textSized: Boolean(html) && !sized && Boolean(style.stroke || style.fill) }
      if (name) nodes.set(name, node)
      if (shape === 'coordinate' || text === null) return node
      grow(x - w / 2, y - h / 2, style.width / 2)
      grow(x + w / 2, y + h / 2, style.width / 2)
      const stroke = css(style.stroke)
      const fill = css(style.fill)
      if (stroke || fill) {
        const common = `fill="${fill ?? 'none'}" stroke="${stroke ?? 'none'}" stroke-width="${style.width}"${style.dash ? ` stroke-dasharray="${style.dash}"` : ''}${style.opacity < 1 ? ` opacity="${style.opacity}"` : ''}`
        if (shape === 'circle' || shape === 'ellipse') shapes.push({ kind: 'ellipse', x, y, rx: w / 2, ry: h / 2, common })
        else if (shape === 'diamond') shapes.push({ kind: 'path', points: [[x, y + h / 2], [x + w / 2, y], [x, y - h / 2], [x - w / 2, y]], closed: true, common })
        else shapes.push({ kind: 'rect', x: x - w / 2, y: y + h / 2, w, h, r: Math.min(style.corners, w / 2, h / 2), common })
      }
      if (html) labels.push({ x, y, w, h, html, css: `${font}text-align:${align};${style.text ? `color:${css(style.text)};` : ''}${textWidth ? 'white-space:normal;' : ''}`, pad: xsep, align })
      return node
    }

    function arrowMarker(color, width) {
      arrowId += 1
      const id = `vtk-a${Math.random().toString(36).slice(2, 8)}${arrowId}`
      const size = Math.max(3.2, 2.2 + width * 3)
      defs.push(`<marker id="${id}" markerUnits="userSpaceOnUse" markerWidth="${size * 1.5}" markerHeight="${size}" refX="${size * 1.35}" refY="${size / 2}" orient="auto-start-reverse"><path d="M0,0 L${size * 1.5},${size / 2} L0,${size} L${size * 0.3},${size / 2} Z" fill="${color}"/></marker>`)
      return id
    }

    function drawPath(command, rest) {
      let optionText = ''
      let cursor = 0
      const skip = () => { while (cursor < rest.length && /\s/.test(rest[cursor])) cursor += 1 }
      skip()
      while (rest[cursor] === '[') { const end = balanced(rest, cursor, '[', ']'); if (end < 0) { failed = true; return } optionText += `${rest.slice(cursor + 1, end - 1)},`; cursor = end; skip() }
      const pairs = opts(optionText, styles)
      const filled = command === 'fill' || command === 'filldraw'
      const style = paint(pairs, colors, { stroke: command === 'draw' || command === 'filldraw' ? [0, 0, 0] : null, fill: filled ? [0, 0, 0] : null, fillFollows: command === 'fill' })
      if (style.color && command !== 'fill' && command !== 'path' && !pairs.some(([key]) => key === 'draw')) style.stroke = style.color
      if (style.color && filled && !pairs.some(([key]) => key === 'fill')) style.fill = style.color
      const segments = []   // { d, pts }
      let d = ''
      let current = null     // { x, y, node }
      let start = null
      let pending = null     // operator waiting for its target
      let pendingLabel = null
      let lastSegment = null // [from, to, middle] of the segment drawn last
      const points = []
      const emit = (x, y) => { points.push([x, y]); grow(x, y, style.width) }
      const moveTo = target => { d += `M${target.x},${-target.y}`; emit(target.x, target.y); start = target }
      const lineTo = (from, to, operator, bend) => {
        // Leave and enter nodes at their borders.
        const corner = operator === '|-' ? { x: from.x, y: to.y } : operator === '-|' ? { x: to.x, y: from.y } : null
        const fromAim = corner ?? to
        const toAim = corner ?? from
        const a = from.node ? border(from.node, fromAim.x, fromAim.y) : [from.x, from.y]
        const b = to.node ? border(to.node, toAim.x, toAim.y) : [to.x, to.y]
        if (from.node) { d = d.replace(/M[^MLQCZ]*$/, ''); d += `M${a[0]},${-a[1]}`; emit(a[0], a[1]) }
        if (corner) { d += `L${corner.x},${-corner.y}`; emit(corner.x, corner.y) }
        let middle = corner ? [corner.x, corner.y] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        if (bend) {
          const mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * bend
          const my = (a[1] + b[1]) / 2 + (b[0] - a[0]) * bend
          d += `Q${mx},${-my} ${b[0]},${-b[1]}`
          emit(mx, my)
          middle = [(a[0] + b[0]) / 4 + mx / 2, (a[1] + b[1]) / 4 + my / 2]
        } else d += `L${b[0]},${-b[1]}`
        emit(b[0], b[1])
        return [a, middle, b, Boolean(bend || corner)]
      }
      for (;;) {
        skip()
        if (cursor >= rest.length) break
        const tail = rest.slice(cursor)
        let match
        if ((match = tail.match(/^(--|\|-|-\|)/))) { pending = { operator: match[1] }; cursor += match[0].length; continue }
        if ((match = tail.match(/^(to|edge)\b/))) {
          cursor += match[0].length
          if (match[1] === 'edge') why.add('edge operation')
          skip()
          pending = { operator: '--' }
          if (rest[cursor] === '[') {
            const end = balanced(rest, cursor, '[', ']')
            if (end < 0) { failed = true; return }
            const bendOptions = Object.fromEntries(opts(rest.slice(cursor + 1, end - 1), styles))
            const side = bendOptions['bend left'] !== undefined ? 1 : bendOptions['bend right'] !== undefined ? -1 : 0
            const angle = side ? (bendOptions[side > 0 ? 'bend left' : 'bend right'] === true ? 30 : Number(bendOptions[side > 0 ? 'bend left' : 'bend right'])) : 0
            if (side) { pending.bend = side * Math.tan(angle * Math.PI / 180) / 2; why.add('bent path') }
            if (bendOptions.out !== undefined || bendOptions.in !== undefined) { failed = true; return }
            cursor = end
          }
          continue
        }
        if ((match = tail.match(/^\.\.\s*controls\s*/))) {
          cursor += match[0].length
          const read = () => { skip(); const end = balanced(rest, cursor, '(', ')'); if (end < 0) { failed = true; return null } const value = point(rest.slice(cursor + 1, end - 1), current); cursor = end; return value }
          const c1 = read()
          skip()
          let c2 = c1
          if (rest.startsWith('and', cursor)) { cursor += 3; c2 = read() }
          skip()
          if (!rest.startsWith('..', cursor)) { failed = true; return }
          cursor += 2
          const target = read()
          if (failed || !current || !c1 || !c2 || !target) { failed = true; return }
          d += `C${c1.x},${-c1.y} ${c2.x},${-c2.y} ${target.x},${-target.y}`
          emit(c1.x, c1.y); emit(c2.x, c2.y); emit(target.x, target.y)
          current = target
          continue
        }
        if ((match = tail.match(/^arc\s*/))) {
          // arc (start:end:radius) · arc (start:end:rx and ry) · arc[start angle=…, end angle=… | delta angle=…, radius=… | x radius=…, y radius=…]
          cursor += match[0].length
          let from = null
          let to = null
          let rx = null
          let ry = null
          if (rest[cursor] === '(') {
            const end = balanced(rest, cursor, '(', ')')
            const parts = rest.slice(cursor + 1, end - 1).split(':')
            if (end < 0 || parts.length !== 3) { failed = true; return }
            from = arithmeticOrNaN(parts[0]); to = arithmeticOrNaN(parts[1])
            const radii = parts[2].split(/\band\b/)
            rx = length(radii[0], 0, ux); ry = radii[1] ? length(radii[1], 0, uy) : rx === null ? null : rx / ux * uy
            cursor = end
          } else if (rest[cursor] === '[') {
            const end = balanced(rest, cursor, '[', ']')
            if (end < 0) { failed = true; return }
            const given = Object.fromEntries(opts(rest.slice(cursor + 1, end - 1), styles))
            from = arithmeticOrNaN(String(given['start angle'] ?? 'x'))
            to = given['end angle'] !== undefined ? arithmeticOrNaN(String(given['end angle'])) : from + arithmeticOrNaN(String(given['delta angle'] ?? 'x'))
            rx = length(given['x radius'] ?? given.radius, 0, ux); ry = length(given['y radius'] ?? given.radius, 0, uy)
            cursor = end
          }
          if (!current || rx === null || ry === null || !Number.isFinite(from) || !Number.isFinite(to)) { failed = true; return }
          const rad = Math.PI / 180
          const cx = current.x - rx * Math.cos(from * rad)
          const cy = current.y - ry * Math.sin(from * rad)
          const steps = Math.max(2, Math.ceil(Math.abs(to - from) / 6))
          let target = current
          for (let step = 1; step <= steps; step += 1) {
            const angle = (from + (to - from) * step / steps) * rad
            target = { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) }
            d += `L${target.x},${-target.y}`
            emit(target.x, target.y)
          }
          current = target
          pending = null
          continue
        }
        if ((match = tail.match(/^plot\s*coordinates\s*\{/))) {
          // A polyline through the listed points; after -- it continues the path.
          const group = readGroup(rest, cursor + match[0].length - 1)
          if (!group) { failed = true; return }
          const listed = [...group[0].matchAll(/\(([^()]*)\)/g)].map(found => point(found[1], current))
          if (failed || !listed.length) { failed = true; return }
          listed.forEach((target, index) => { if (index === 0 && !pending) moveTo(target); else { d += `L${target.x},${-target.y}`; emit(target.x, target.y) } })
          if (pairs.some(([key]) => key === 'smooth')) why.add('smoothed plot')
          current = listed[listed.length - 1]
          pending = null
          cursor = group[1]
          continue
        }
        if ((match = tail.match(/^cycle\b/))) { d += 'Z'; cursor += match[0].length; pending = null; continue }
        if ((match = tail.match(/^rectangle\b/))) { pending = { operator: 'rectangle' }; cursor += match[0].length; continue }
        if ((match = tail.match(/^(circle|ellipse)\b\s*/))) {
          cursor += match[0].length
          let rx = null
          let ry = null
          if (rest[cursor] === '(') {
            const end = balanced(rest, cursor, '(', ')')
            const radii = rest.slice(cursor + 1, end - 1).split(/\band\b/)
            rx = length(radii[0], 0, ux)
            ry = radii[1] ? length(radii[1], 0, uy) : rx
            cursor = end
          } else if (rest[cursor] === '[') {
            const end = balanced(rest, cursor, '[', ']')
            const radius = Object.fromEntries(opts(rest.slice(cursor + 1, end - 1), styles))
            rx = length(radius['x radius'] ?? radius.radius, 0, ux)
            ry = length(radius['y radius'] ?? radius.radius, 0, uy)
            cursor = end
          }
          if (!current || rx === null || ry === null) { failed = true; return }
          d += `M${current.x - rx},${-current.y}a${rx},${ry} 0 1,0 ${2 * rx},0a${rx},${ry} 0 1,0 ${-2 * rx},0`
          emit(current.x - rx, current.y - ry); emit(current.x + rx, current.y + ry)
          continue
        }
        if ((match = tail.match(/^(node|coordinate)\b/))) {
          cursor += match[0].length
          let nodeOptions = ''
          let name = null
          let text = null
          for (;;) {
            skip()
            if (rest[cursor] === '[') { const end = balanced(rest, cursor, '[', ']'); if (end < 0) { failed = true; return } nodeOptions += `${rest.slice(cursor + 1, end - 1)},`; cursor = end }
            else if (rest[cursor] === '(' && match[1] === 'coordinate' || (rest[cursor] === '(' && name === null && /^\(\s*[A-Za-z][\w\s-]*\)\s*[\[{]/.test(rest.slice(cursor)))) { const end = balanced(rest, cursor, '(', ')'); name = rest.slice(cursor + 1, end - 1).trim(); cursor = end; if (match[1] === 'coordinate') break }
            else if (rest[cursor] === '{') { const group = readGroup(rest, cursor); if (!group) { failed = true; return } text = group[0]; cursor = group[1]; break }
            else break
          }
          if (match[1] === 'node' && text === null) { failed = true; return }
          const label = { options: nodeOptions, name, text: match[1] === 'coordinate' ? null : text, kind: match[1] }
          const along = /(^|,)\s*(midway|pos\s*=|near start|near end|at start|very near start|very near end)/.test(nodeOptions)
          if (pending) pendingLabel = label
          else if (along && lastSegment) placeLabel(label, lastSegment[1], lastSegment[3] ? null : [lastSegment[0], lastSegment[2]], style)
          else if (current) placeLabel(label, [current.x, current.y], null, style)
          continue
        }
        if ((match = tail.match(/^(\+\+?)?\s*\(/))) {
          const open = cursor + match[0].length - 1
          const end = balanced(rest, open, '(', ')')
          if (end < 0) { failed = true; return }
          let target = point(rest.slice(open + 1, end - 1), current)
          cursor = end
          if (failed) return
          if (match[1] && current) target = { x: current.x + target.x, y: current.y + target.y }
          const keep = match[1] === '+' ? current : null
          if (!pending) { moveTo(target); current = target; continue }
          if (!current) { failed = true; return }
          if (pending.operator === 'rectangle') {
            d = d.replace(/M[^MLQCZ]*$/, '')
            const [x0, x1] = [current.x, target.x].sort((p, q) => p - q)
            const [y0, y1] = [current.y, target.y].sort((p, q) => p - q)
            const r = Math.min(style.corners, (x1 - x0) / 2, (y1 - y0) / 2)
            segments.push({ rect: { x: x0, y: y1, w: x1 - x0, h: y1 - y0, r } })
            emit(x0, y0); emit(x1, y1)
          } else {
            lastSegment = lineTo(current, target, pending.operator, pending.bend)
            if (pendingLabel) placeLabel(pendingLabel, lastSegment[1], lastSegment[3] ? null : [lastSegment[0], lastSegment[2]], style)
          }
          pendingLabel = null
          pending = null
          current = keep ?? target
          continue
        }
        failed = true
        return
      }
      const stroke = css(style.stroke)
      const fill = css(style.fill)
      if (!stroke && !fill) return
      let markers = ''
      if (stroke && (style.start || style.end)) {
        const id = arrowMarker(stroke, style.width)
        markers = `${style.start ? ` marker-start="url(#${id})"` : ''}${style.end ? ` marker-end="url(#${id})"` : ''}`
      }
      const common = `fill="${fill ?? 'none'}" stroke="${stroke ?? 'none'}" stroke-width="${style.width}" stroke-linejoin="round"${style.dash ? ` stroke-dasharray="${style.dash}"` : ''}${style.opacity < 1 ? ` opacity="${style.opacity}"` : ''}`
      for (const segment of segments) if (segment.rect) shapes.push({ kind: 'rect', ...segment.rect, common })
      if (/[LQCZa]/.test(d)) shapes.push({ kind: 'raw', d, common: common + markers })
      void start
    }

    /** A node written inside a path: on the segment (or at the current point), pushed to one side by above/below/left/right. */
    function placeLabel(label, at, segment, pathStyle) {
      const map = Object.fromEntries(opts(label.options, styles))
      let [x, y] = at
      if (segment) {
        const position = map.pos !== undefined ? Number(map.pos) : map['near start'] ? 0.25 : map['near end'] ? 0.75 : map['at start'] ? 0 : map['at end'] ? 1 : 0.5
        x = segment[0][0] + (segment[1][0] - segment[0][0]) * position
        y = segment[0][1] + (segment[1][1] - segment[0][1]) * position
      }
      const side = Object.keys(SIDES).find(key => map[key] !== undefined)
      const gap = side ? (map[side] === true ? 2 : length(map[side], 0, CM) ?? 2) : 0
      const cleaned = splitTop(label.options, ',').filter(part => !SIDES[part.split('=')[0].trim()]).join(',')
      const shift = side ? SIDES[side] : [0, 0]
      const anchor = side ? Object.keys(ANCHORS).find(candidate => ANCHORS[candidate][0] === -shift[0] && ANCHORS[candidate][1] === -shift[1]) : 'center'
      addNode(cleaned, label.name, { x: x + shift[0] * gap, y: y + shift[1] * gap }, label.text, { inherit: pathStyle.color ?? null }, { anchor })
    }

    for (const statement of splitTop(body, ';')) {
      const text = statement.trim()
      if (!text) continue
      const command = text.match(/^\\(node|coordinate|draw|path|fill|filldraw|clip|useasboundingbox)\b/)
      if (!command) { failed = true; break }
      const rest = text.slice(command[0].length)
      if (command[1] === 'clip' || command[1] === 'useasboundingbox') continue
      if (command[1] === 'node' || command[1] === 'coordinate') {
        let cursor = 0
        let optionText = ''
        let name = null
        let where = null
        let content = null
        for (;;) {
          while (cursor < rest.length && /\s/.test(rest[cursor])) cursor += 1
          if (rest[cursor] === '[') { const end = balanced(rest, cursor, '[', ']'); if (end < 0) { failed = true; break } optionText += `${rest.slice(cursor + 1, end - 1)},`; cursor = end }
          else if (rest[cursor] === '(') { const end = balanced(rest, cursor, '(', ')'); if (end < 0) { failed = true; break } name = rest.slice(cursor + 1, end - 1).trim(); cursor = end }
          else if (rest.startsWith('at', cursor)) {
            cursor += 2
            while (/\s/.test(rest[cursor])) cursor += 1
            const end = balanced(rest, cursor, '(', ')')
            if (end < 0) { failed = true; break }
            where = point(rest.slice(cursor + 1, end - 1), null)
            cursor = end
          } else if (rest[cursor] === '{') { const group = readGroup(rest, cursor); if (!group) { failed = true; break } content = group[0]; cursor = group[1]; break }
          else break
        }
        if (failed || rest.slice(cursor).trim()) { failed = true; break }
        if (command[1] === 'node' && content === null) { failed = true; break }
        addNode(command[1] === 'coordinate' ? `coordinate,${optionText}` : optionText, name, where, command[1] === 'coordinate' ? null : content)
      } else drawPath(command[1], rest)
      if (failed) break
    }
    if (failed || !Number.isFinite(box.x0)) return null

    const pad = 1
    const width = box.x1 - box.x0 + 2 * pad
    const height = box.y1 - box.y0 + 2 * pad
    const left = x => x - box.x0 + pad
    const top = y => box.y1 - y + pad
    const svg = shapes.map(shape => {
      if (shape.kind === 'rect') return `<rect x="${left(shape.x)}" y="${top(shape.y)}" width="${shape.w}" height="${shape.h}" rx="${shape.r}" ${shape.common}/>`
      if (shape.kind === 'ellipse') return `<ellipse cx="${left(shape.x)}" cy="${top(shape.y)}" rx="${shape.rx}" ry="${shape.ry}" ${shape.common}/>`
      if (shape.kind === 'path') return `<path d="M${shape.points.map(([x, y]) => `${left(x)},${top(y)}`).join('L')}${shape.closed ? 'Z' : ''}" ${shape.common}/>`
      return `<path transform="translate(${left(0)},${top(0)})" d="${shape.d}" ${shape.common}/>`
    }).join('')
    const holder = el('div', 'vtikz')
    holder.style.cssText = `width:${width}pt;height:${height}pt`
    holder.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="${width}pt" height="${height}pt"><defs>${defs.join('')}</defs>${svg}</svg>`
    for (const label of labels) {
      const node = el('div', 'vtk-node')
      node.style.cssText = `left:${left(label.x - label.w / 2)}pt;top:${top(label.y + label.h / 2)}pt;width:${label.w}pt;height:${label.h}pt;justify-content:${label.align === 'left' ? 'flex-start' : label.align === 'right' ? 'flex-end' : 'center'};padding:0 ${label.align === 'center' ? 0 : label.pad}pt`
      node.append(el('div', 'vtk-text', label.html))
      node.firstChild.style.cssText = label.css
      holder.append(node)
    }
    holder.natural = [width, height]
    holder.fidelity = why.size ? 'approx' : 'exact'
    holder.why = [...why]
    return holder
  }

  /* ------------------------------ pgfplots ------------------------------ */

  function ticks(low, high, target = 5) {
    const span = high - low || 1
    const raw = span / target
    const power = 10 ** Math.floor(Math.log10(raw))
    const step = [1, 2, 5, 10].map(factor => factor * power).find(candidate => span / candidate <= target + 1) ?? power * 10
    const out = []
    for (let value = Math.ceil(low / step - 1e-9) * step; value <= high + step * 1e-9; value += step) out.push(Number(value.toPrecision(12)))
    return out
  }
  const tickText = value => String(Number(value.toPrecision(6)))

  function axis(body, available, colors) {
    const begin = body.match(/\\begin\{(axis|semilogxaxis|semilogyaxis|loglogaxis)\}/)
    const close = body.indexOf(`\\end{${begin[1]}}`)
    if (close < 0 || body.indexOf('\\begin{', begin.index + 1) >= 0 && body.indexOf('\\begin{', begin.index + 1) < close) return null
    let at = begin.index + begin[0].length
    let optionText = ''
    const lead = body.slice(at).match(/^\s*\[/)
    if (lead) { const end = balanced(body, at + lead[0].length - 1, '[', ']'); if (end < 0) return null; optionText = body.slice(at + lead[0].length, end - 1); at = end }
    const inner = body.slice(at, close)
    const styles = {}
    const map = Object.fromEntries(options(optionText, styles))
    const logX = begin[1] === 'semilogxaxis' || begin[1] === 'loglogaxis' || map.xmode === 'log'
    const logY = begin[1] === 'semilogyaxis' || begin[1] === 'loglogaxis' || map.ymode === 'log'
    const bars = map.ybar !== undefined || map['ybar stacked'] !== undefined
    if (map.xbar !== undefined || map['ybar stacked'] !== undefined || /\\addplot3|\\nextgroupplot/.test(inner)) return null
    const symbolic = map['symbolic x coords'] ? String(map['symbolic x coords']).split(',').map(name => name.trim()) : null
    const series = []
    const legend = map['legend entries'] ? splitTop(String(map['legend entries']), ',').map(entry => unbrace(entry)) : []
    let rest = inner
    for (;;) {
      rest = rest.replace(/^[\s;]+/, '')
      if (!rest) break
      // \addlegendentry{…} and \legend{…} need no semicolon; an \addplot runs to its semicolon.
      const entry = rest.match(/^\\(addlegendentry|legend)\s*\{/)
      if (entry) {
        const group = readGroup(rest, entry[0].length - 1)
        if (!group) return null
        if (entry[1] === 'legend') legend.splice(0, legend.length, ...splitTop(group[0], ',').map(item => unbrace(item)))
        else if (series.length) series[series.length - 1].legend = group[0]
        rest = rest.slice(group[1])
        continue
      }
      const text = splitTop(rest, ';')[0]
      rest = rest.slice(text.length)
      const plot = text.match(/^\\addplot\s*(\+)?\s*/)
      if (!plot) return null
      let cursor = plot[0].length
      let plotOptions = ''
      if (text[cursor] === '[') { const end = balanced(text, cursor, '[', ']'); if (end < 0) return null; plotOptions = text.slice(cursor + 1, end - 1); cursor = end }
      const data = text.slice(cursor).trim()
      const points = []
      const coordinates = data.match(/^coordinates\s*\{/)
      const inlineTable = data.match(/^table\s*(\[[^\]]*\])?\s*\{/)
      if (coordinates) {
        const group = readGroup(data, coordinates[0].length - 1)
        if (!group) return null
        for (const match of group[0].matchAll(/\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*\)/g)) points.push([symbolic ? symbolic.indexOf(match[1]) : Number(match[1]), Number(match[2])])
      } else if (inlineTable) {
        const group = readGroup(data, inlineTable[0].length - 1)
        if (!group || !/\n|\\\\/.test(group[0])) return null   // a file name: the data is not here
        for (const row of group[0].split(/\\\\|\n/)) {
          const cells = row.trim().split(/[\s,]+/).map(Number)
          if (cells.length >= 2 && cells.every(Number.isFinite)) points.push([cells[0], cells[1]])
        }
      } else return null
      if (!points.length || points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || x < 0 && symbolic)) return null
      const cycle = PLOT_CYCLE[series.length % PLOT_CYCLE.length]
      const pairs = options(plotOptions, styles)
      const own = Object.fromEntries(pairs)
      const style = paint(pairs, colors, { stroke: mix(plot[1] || !plotOptions.trim() ? cycle[0] : 'black', colors) })
      if (style.color) style.stroke = style.color
      const mark = own.mark === undefined ? (plot[1] || !plotOptions.trim() ? cycle[1] : own['only marks'] ? '*' : null) : own.mark === 'none' ? null : String(own.mark)
      series.push({ points, style, mark, only: own['only marks'] !== undefined, noLine: own['draw'] === 'none', legend: null })
    }
    if (!series.length) return null
    legend.forEach((entry, index) => { if (series[index]) series[index].legend = entry })

    const scaleOnly = map['scale only axis'] !== undefined
    let width = length(map.width, available) ?? 240
    let height = length(map.height, available) ?? (map.width !== undefined ? width * 207 / 240 : 207)
    if (width > available) { height *= available / width; width = available }
    const size = em()
    const hasY = map.ylabel !== undefined
    const hasX = map.xlabel !== undefined
    const hasTitle = map.title !== undefined
    const margin = scaleOnly ? { l: 0, r: 0, t: 0, b: 0 } : { l: 0, r: size * 0.8, t: (hasTitle ? size * 1.7 : size * 0.6), b: size * 1.7 + (hasX ? size * 1.4 : 0) }
    const plotH = Math.max(30, height - margin.t - margin.b)
    const tx = value => logX ? Math.log10(value) : value
    const ty = value => logY ? Math.log10(value) : value
    /** Ticks of a log axis (limits are exponents): powers of ten, or 1-2-5 steps when the axis spans less than two of them. */
    const logTicks = (low, high) => {
      const powers = []
      for (let exponent = Math.ceil(low - 1e-9); exponent <= high + 1e-9; exponent += 1) powers.push(10 ** exponent)
      if (powers.length >= 2) return powers
      const out = []
      for (let exponent = Math.floor(low); exponent <= high; exponent += 1) for (const factor of [1, 2, 5]) { const value = factor * 10 ** exponent; if (Math.log10(value) >= low - 1e-9 && Math.log10(value) <= high + 1e-9) out.push(Number(value.toPrecision(6))) }
      return out
    }
    const logLabel = value => Number.isInteger(Math.log10(value)) && (value >= 1000 || value <= 0.001) ? inline(`$10^{${Math.log10(value)}}$`) : tickText(value)
    const xs = series.flatMap(item => item.points.map(point => tx(point[0])))
    const ys = series.flatMap(item => item.points.map(point => ty(point[1])))
    const limit = (key, values, low, transform) => {
      if (map[key] !== undefined && Number.isFinite(Number(map[key]))) return transform(Number(map[key]))
      const min = Math.min(...values)
      const max = Math.max(...values)
      const padding = (max - min || Math.abs(max) || 1) * (map.enlargelimits === 'false' ? 0 : 0.08)
      return low ? min - padding : max + padding
    }
    let x0 = limit('xmin', xs, true, tx)
    let x1 = limit('xmax', xs, false, tx)
    let y0 = limit('ymin', bars && map.ymin === undefined ? [...ys, 0] : ys, true, ty)
    let y1 = limit('ymax', ys, false, ty)
    if (symbolic || bars) { x0 = Math.min(...xs) - 0.6; x1 = Math.max(...xs) + 0.6 }
    if (x1 === x0) x1 = x0 + 1
    if (y1 === y0) y1 = y0 + 1
    const list = key => map[key] !== undefined && map[key] !== true && map[key] !== 'data' ? String(map[key]).split(',').map(value => Number(value.trim())).filter(Number.isFinite) : null
    const yt = list('ytick') ?? (logY ? logTicks(y0, y1) : ticks(y0, y1, Math.max(3, Math.round(plotH / 28))))
    const xLabels = map.xticklabels !== undefined ? splitTop(String(map.xticklabels), ',').map(item => unbrace(item)) : null
    const yLabels = map.yticklabels !== undefined ? splitTop(String(map.yticklabels), ',').map(item => unbrace(item)) : null
    // The left margin holds the widest tick label and the axis label.
    if (!scaleOnly) margin.l = Math.max(...yt.map((value, index) => (yLabels ? String(yLabels[index] ?? '') : tickText(value)).length), 1) * size * 0.5 + size * 0.9 + (hasY ? size * 1.5 : 0)
    const plotW = Math.max(30, width - margin.l - margin.r)
    const px = value => margin.l + (tx(value) - x0) / (x1 - x0) * plotW
    const py = value => margin.t + plotH - (ty(value) - y0) / (y1 - y0) * plotH
    const xt = symbolic ? symbolic.map((_, index) => index) : map.xtick === 'data' ? [...new Set(series[0].points.map(point => point[0]))] : list('xtick') ?? (logX ? logTicks(x0, x1) : ticks(x0, x1, Math.max(3, Math.round(plotW / 45))))
    const grid = map.grid !== undefined && map.grid !== 'none' || map.xmajorgrids !== undefined || map.ymajorgrids !== undefined
    let svg = ''
    const inX = value => tx(value) >= x0 - 1e-9 && tx(value) <= x1 + 1e-9
    const inY = value => ty(value) >= y0 - 1e-9 && ty(value) <= y1 + 1e-9
    for (const value of xt.filter(inX)) {
      if (grid && map.grid !== 'none' && map.ymajorgrids === undefined) svg += `<line x1="${px(value)}" x2="${px(value)}" y1="${margin.t}" y2="${margin.t + plotH}" stroke="#d6d6d6" stroke-width=".4"/>`
      svg += `<line x1="${px(value)}" x2="${px(value)}" y1="${margin.t + plotH}" y2="${margin.t + plotH - 3}" stroke="#333" stroke-width=".4"/><line x1="${px(value)}" x2="${px(value)}" y1="${margin.t}" y2="${margin.t + 3}" stroke="#333" stroke-width=".4"/>`
    }
    for (const value of yt.filter(inY)) {
      if (grid) svg += `<line x1="${margin.l}" x2="${margin.l + plotW}" y1="${py(value)}" y2="${py(value)}" stroke="#d6d6d6" stroke-width=".4"/>`
      svg += `<line x1="${margin.l}" x2="${margin.l + 3}" y1="${py(value)}" y2="${py(value)}" stroke="#333" stroke-width=".4"/><line x1="${margin.l + plotW}" x2="${margin.l + plotW - 3}" y1="${py(value)}" y2="${py(value)}" stroke="#333" stroke-width=".4"/>`
    }
    const clip = `vpl${Math.random().toString(36).slice(2, 9)}`
    svg += `<clipPath id="${clip}"><rect x="${margin.l}" y="${margin.t}" width="${plotW}" height="${plotH}"/></clipPath><g clip-path="url(#${clip})">`
    const barWidth = bars ? Math.min(length(map['bar width'], 0) ?? Infinity, plotW / (xs.length ? (Math.max(...xs) - Math.min(...xs) + 1.2) : 1) * 0.8 / series.length) : 0
    const shape = (mark, x, y, color) => {
      const r = 2
      if (/square/.test(mark)) return `<rect x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" fill="${/\*/.test(mark) ? color : '#fff'}" stroke="${color}" stroke-width=".5"/>`
      if (/triangle/.test(mark)) return `<path d="M${x},${y - r * 1.25}L${x + r * 1.15},${y + r * 0.85}L${x - r * 1.15},${y + r * 0.85}Z" fill="${/\*/.test(mark) ? color : '#fff'}" stroke="${color}" stroke-width=".5"/>`
      if (/diamond/.test(mark)) return `<path d="M${x},${y - r * 1.3}L${x + r * 1.1},${y}L${x},${y + r * 1.3}L${x - r * 1.1},${y}Z" fill="${/\*/.test(mark) ? color : '#fff'}" stroke="${color}" stroke-width=".5"/>`
      if (mark === 'x' || mark === '+' || mark === 'star') return `<path d="M${x - r},${y - r}L${x + r},${y + r}M${x - r},${y + r}L${x + r},${y - r}" stroke="${color}" stroke-width=".7" fill="none"/>`
      return `<circle cx="${x}" cy="${y}" r="${r}" fill="${mark === 'o' ? '#fff' : color}" stroke="${color}" stroke-width=".5"/>`
    }
    series.forEach((item, index) => {
      const color = css(item.style.stroke) ?? '#000'
      if (bars) {
        const fill = css(item.style.fill) ?? css(item.style.stroke?.map(value => value * 0.3 + 255 * 0.7)) ?? '#bbb'
        for (const [x, y] of item.points) {
          const cx = px(x) + (index - (series.length - 1) / 2) * barWidth
          const base = py(Math.max(logY ? 10 ** y0 : y0, logY ? 10 ** y0 : Math.min(0, y1) < y0 ? y0 : 0))
          svg += `<rect x="${cx - barWidth / 2}" y="${Math.min(py(y), base)}" width="${barWidth}" height="${Math.abs(base - py(y))}" fill="${fill}" stroke="${color}" stroke-width=".4"/>`
        }
        return
      }
      if (!item.only && !item.noLine) svg += `<polyline points="${item.points.map(([x, y]) => `${px(x)},${py(y)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${Math.max(item.style.width, 0.6)}" stroke-linejoin="round"${item.style.dash ? ` stroke-dasharray="${item.style.dash}"` : ''}/>`
      if (item.mark) for (const [x, y] of item.points) svg += shape(item.mark, px(x), py(y), color)
    })
    svg += `</g><rect x="${margin.l}" y="${margin.t}" width="${plotW}" height="${plotH}" fill="none" stroke="#333" stroke-width=".5"/>`
    const holder = el('div', 'vtikz vplot')
    holder.style.cssText = `width:${width}pt;height:${height}pt;font-size:${size}pt;font-family:${fontFamily()}`
    holder.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="${width}pt" height="${height}pt">${svg}</svg>`
    const text = (html, style) => { const node = el('div', 'vpl-text', html); node.style.cssText = style; holder.append(node); return node }
    xt.filter(inX).forEach(value => text(xLabels ? inline(xLabels[xt.indexOf(value)] ?? '') : symbolic ? inline(symbolic[value] ?? '') : logX ? logLabel(value) : tickText(value), `left:${px(value)}pt;top:${margin.t + plotH + 2}pt;transform:translateX(-50%)`))
    yt.filter(inY).forEach(value => text(yLabels ? inline(yLabels[yt.indexOf(value)] ?? '') : logY ? logLabel(value) : tickText(value), `left:${margin.l - 3}pt;top:${py(value)}pt;transform:translate(-100%,-50%)`))
    if (hasX) text(inline(String(map.xlabel)), `left:${margin.l + plotW / 2}pt;top:${height - size * 1.35}pt;transform:translateX(-50%)`)
    if (hasY) text(inline(String(map.ylabel)), `left:${size * 0.75}pt;top:${margin.t + plotH / 2}pt;transform:translate(-50%,-50%) rotate(-90deg)`)
    if (hasTitle) text(inline(String(map.title)), `left:${margin.l + plotW / 2}pt;top:${size * 0.2}pt;transform:translateX(-50%)`)
    const named = series.filter(item => item.legend !== null)
    if (named.length) {
      const where = String(map['legend pos'] ?? 'north east')
      const box = el('div', 'vpl-legend')
      box.style.cssText = `${where.includes('south') ? `bottom:${height - margin.t - plotH + 4}pt` : `top:${margin.t + 4}pt`};${where.includes('west') ? `left:${margin.l + 4}pt` : where.includes('outer') ? `left:${margin.l + plotW + 4}pt` : `right:${width - margin.l - plotW + 4}pt`}`
      for (const item of named) {
        const color = css(item.style.stroke) ?? '#000'
        const swatch = bars ? `<rect x="2" y="2" width="10" height="6" fill="${css(item.style.fill) ?? css(item.style.stroke?.map(value => value * 0.3 + 255 * 0.7))}" stroke="${color}" stroke-width=".4"/>`
          : `${item.only || item.noLine ? '' : `<line x1="0" x2="14" y1="5" y2="5" stroke="${color}" stroke-width=".8"${item.style.dash ? ` stroke-dasharray="${item.style.dash}"` : ''}/>`}${item.mark ? shape(item.mark, 7, 5, color) : ''}`
        box.append(el('div', '', `<svg viewBox="0 0 14 10" width="14pt" height="10pt">${swatch}</svg><span>${inline(item.legend)}</span>`))
      }
      holder.append(box)
    }
    holder.natural = [width, height]
    // pgfplots chooses the axis box, ticks and label sizes by its own rules; this is a sketch of the same data.
    holder.fidelity = 'approx'
    holder.why = ['pgfplots axis']
    return holder
  }

  /* ----------------------------- algorithmic ---------------------------- */

  /**
   * Pseudo-code as lines: `algorithmic` (algorithm.sty), algorithmicx / algpseudocode and algorithm2e. All three are read
   * by shared/algorithm.js — the Word export sets the same lines — and set here: numbers, indent per level, keywords in
   * bold, remarks at the right; for algorithm2e the rules along its blocks (lined: with "end"; vlined: with a hook), its
   * conditions in italics and its remarks in typewriter. The element says which package it was (`dataset.package`).
   */
  function algorithmic(source) {
    const packages = preamble?.()?.packages ?? []
    const options = packages.filter(item => /^(algorithm2e|algpseudocode|algpseudocodex|algorithmic|algorithmicx|algcompatible)$/.test(item.name)).flatMap(item => item.options)
    const made = algorithmLines(source, { defs: preamble?.()?.raw ?? '', options, emphasis: true })
    if (!made || !made.lines.length) return null
    const a2e = made.package === 'algorithm2e'
    const list = el('div', `valg-lines${a2e ? ` a2e ${made.style ?? 'lined'}` : ''}`)
    list.dataset.package = made.package
    if (a2e) list.dataset.frame = made.frame ?? 'plain'
    made.lines.forEach((line, index) => {
      const row = el('div', 'valg-line')
      // Require / Ensure and Input / Output stand at the left edge, in front of the numbers' column (algorithm2e keeps its margin).
      const number = el('span', `no${line.head && !a2e ? ' none' : ''}`, line.number ? `${esc(line.number)}${a2e ? '' : ':'}` : '')
      const text = el('span', 'tx-line')
      if (a2e) {
        // A rule along every block the line is in; under vlined it ends in a hook where the block does.
        const next = made.lines.slice(index + 1).find(later => later.tex || later.comment)
        const after = next?.indent ?? 0
        // "else" and "until" go on with the construct: the rule of the block before them has no hook.
        const goesOn = /^\\textbf\{(else|else if|until|otherwise)\}/.test(next?.tex ?? '')
        let hooked = false
        for (let level = 0; level < line.indent; level += 1) {
          const hook = made.style === 'vlined' && after <= level && !(after === level && goesOn)
          hooked ||= hook
          text.append(el('span', `bar${hook ? ' hook' : ''}${made.style === 'noline' ? ' none' : ''}`))
        }
        // TeX leaves a little room under a block that ends in a hook.
        if (hooked) row.classList.add('ends')
        const body = el('span', 'code', line.tex ? inline(line.tex) : '')
        if (line.comment) {
          // A remark of its own line that closes ("/* … */") has its closing mark at the right edge; one after a statement stands at the right.
          const closed = !line.tex && line.comment.match(/^([^]*\S)\s+(\*\/)$/)
          if (closed) { body.classList.add('fill'); body.append(el('span', 'tt', inline(closed[1])), el('span', 'tt', esc(closed[2]))) } else body.append(line.tex ? ' ' : '', el('span', `tt${line.tex ? ' cmt' : ''}`, inline(line.comment)))
        }
        text.append(body)
      } else {
        text.innerHTML = `${line.tex ? inline(line.tex) : ''}${line.comment ? `<span class="cmt">${inline(line.comment)}</span>` : ''}`
        text.style.paddingLeft = `${line.indent * 1.2}em`
      }
      row.append(number, text)
      list.append(row)
    })
    // algorithm2e's rules, hooks and margins are drawn by eye: TeX's render replaces the drawing where there is one.
    if (a2e) { list.fidelity = 'approx'; list.why = ['algorithm2e layout'] }
    return list
  }


  /* ------------------------- fragments in general ------------------------ */

  /** Replace \input{file} by the file's text (one level is what figures use; nested inputs are followed a few levels). */
  function withInputs(source, depth = 0) {
    if (depth > 4) return source
    return source.replace(/\\(?:input|include)\s*\{([^}]+)\}/g, (whole, name) => {
      const all = texts()
      const found = [name.trim(), `${name.trim()}.tex`].find(path => all[path] !== undefined)
      return found ? withInputs(all[found].replace(/(^|[^\\])%[^\n]*/g, '$1'), depth + 1) : whole
    })
  }

  const SKIP = /^(\\(centering|raggedright|raggedleft|noindent|par|hfill|hfil|vfill|quad|qquad|medskip|smallskip|bigskip|newline|null|,|;|!| )(?![a-zA-Z])|\\(vspace|hspace|vskip|hskip)\*?\s*(\{[^}]*\}|-?[\d.]+\s*[a-z]+)|\\(label|setlength|captionsetup|renewcommand|addtolength|setcounter)\s*(\[[^\]]*\])?\s*\{[^}]*\}(\s*\{[^}]*\})?|\\\\(\s*\[[^\]]*\])?|~|\{?\s*\\color\s*\{[^{}]*\}|\}\s*$)/

  /**
   * The content of a float or wrapper environment as page elements, in order:
   * pictures, plots, tables, images, sub-figures, pseudo-code, and text between them.
   * `block` identifies the float (images in it can be replaced). Null when something in it is not understood.
   */
  function flow(source, available, block) {
    const out = []
    let cursor = 0
    let fontClass = ''
    const text = []
    const flushText = () => {
      const run = text.join('').trim()
      text.length = 0
      if (!run) return
      const span = el('div', `vn-text ${fontClass}`, inline(run))
      if (span.querySelector('.tx.unk, .tx.guess')) { span.fidelity = 'approx'; span.why = ['command the browser does not know'] }
      out.push(span)
    }
    const environment = name => {
      const open = `\\begin{${name}}`
      const shut = `\\end{${name}}`
      let depth = 0
      for (let k = cursor; k < source.length; k += 1) {
        if (source.startsWith(open, k)) depth += 1
        else if (source.startsWith(shut, k)) { depth -= 1; if (depth === 0) return k }
      }
      return -1
    }
    while (cursor < source.length) {
      const tail = source.slice(cursor)
      let match
      if ((match = tail.match(/^\s+/))) { if (/\n\s*\n/.test(match[0])) { flushText(); out.push(el('div', 'vn-break')) } else text.push(' '); cursor += match[0].length; continue }
      if ((match = tail.match(/^\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge)(?![a-zA-Z])/))) { flushText(); fontClass = match[1]; cursor += match[0].length; continue }
      if ((match = tail.match(SKIP))) {
        if (match[0].startsWith('\\\\')) { flushText(); out.push(el('div', 'vn-break')) }
        // A tie between two boxes: TeX never breaks the line there.
        else if (match[0] === '~' && !text.join('').trim() && out.length && !out[out.length - 1].classList.contains('vn-tiemark')) out.push(el('span', 'vn-tiemark'))
        cursor += match[0].length
        continue
      }
      if ((match = tail.match(/^\\(resizebox|scalebox)\s*\{/))) {
        const first = readGroup(source, cursor + match[0].length - 1)
        const second = first && match[1] === 'resizebox' ? readGroup(source, first[1] + source.slice(first[1]).match(/^\s*/)[0].length) : first
        const bodyAt = second && second[1] + source.slice(second[1]).match(/^\s*/)[0].length
        const content = second && readGroup(source, bodyAt)
        if (!content) return null
        flushText()
        const inner = flow(content[0], match[1] === 'resizebox' ? 4000 : available, block)
        if (!inner || inner.length !== 1) return null
        const item = inner[0]
        const target = match[1] === 'resizebox' ? length(first[0], available) : null
        const natural = item.natural?.[0]
        if (match[1] === 'resizebox' && target && natural) { item.style.zoom = String(target / natural); item.natural = [target, item.natural[1] * target / natural] }
        else if (match[1] === 'scalebox' && Number(first[0])) { item.style.zoom = first[0]; if (item.natural) item.natural = item.natural.map(value => value * Number(first[0])) }
        else if (item.matches?.('table')) { const wrap = el('div', 'vtabwrap'); wrap.dataset.fit = String(target ?? available); item.dataset.resize = '1'; wrap.append(item); out.push(wrap); cursor = content[1]; continue }
        out.push(item)
        cursor = content[1]
        continue
      }
      if ((match = tail.match(/^\\includegraphics\*?\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/))) {
        flushText()
        const image = graphic(match[1] ?? '', match[2], block, available, boxed.length > 0)
        // Sized by a plain width or scale, the image is placed as TeX places it; trim, clip, height, angle or no size at all are not reproduced.
        const plain = splitTop(match[1] ?? '', ',').map(part => part.split('=')[0].trim()).filter(Boolean)
        if (!plain.length || plain.some(key => !['width', 'scale', 'keepaspectratio'].includes(key))) { image.fidelity = 'approx'; image.why = [plain.length ? 'image options beyond width' : 'image at its natural size'] }
        out.push(image)
        cursor += match[0].length
        continue
      }
      if ((match = tail.match(/^\\(subfloat|subcaptionbox)\s*/))) {
        let at = cursor + match[0].length
        let caption = ''
        if (source[at] === '[') { const end = balanced(source, at, '[', ']'); caption = source.slice(at + 1, end - 1); at = end }
        if (match[1] === 'subcaptionbox') { const group = readGroup(source, at); if (!group) return null; caption = group[0]; at = group[1]; if (source[at] === '[') at = balanced(source, at, '[', ']') }
        const content = readGroup(source, at + source.slice(at).match(/^\s*/)[0].length)
        if (!content) return null
        flushText()
        const inner = flow(content[0], available, block)
        if (!inner) return null
        out.push(subfigure(inner, caption, null, out))
        cursor = content[1]
        continue
      }
      if ((match = tail.match(/^\\begin\{([a-zA-Z*]+)\}/))) {
        const name = match[1]
        const end = environment(name)
        if (end < 0) return null
        const whole = source.slice(cursor, end + `\\end{${name}}`.length)
        let inside = source.slice(cursor + match[0].length, end)
        flushText()
        let made = null
        if (name === 'tikzpicture') made = tikz(whole, available)
        else if (/^(tabular\*?|tabularx|tabulary|array)$/.test(name)) {
          made = table(whole)
          if (made && fontClass && fontClass !== 'normalsize') made.classList.add(fontClass)
          // A table is set faithfully as text; images or commands the browser does not know inside its cells are not.
          if (made && (/\\includegraphics|\\multirow|\\rotatebox/.test(whole) || made.querySelector('.tx.unk, .tx.guess'))) { made.fidelity = 'approx'; made.why = ['table with images or unknown commands'] }
        }
        else if (name === 'algorithmic') made = algorithmic(whole)
        else if (/^(subfigure|subtable|minipage)$/.test(name)) {
          const position = inside.match(/^\s*\[[^\]]*\]/)
          if (position) inside = inside.slice(position[0].length)
          const widthGroup = readGroup(inside, inside.match(/^\s*/)[0].length)
          if (!widthGroup) return null
          const width = length(widthGroup[0], available)
          inside = inside.slice(widthGroup[1])
          const caption = commandArg(inside, 'caption') ?? commandArg(inside, 'subcaption')
          if (caption) inside = inside.slice(0, caption.commandStart) + inside.slice(caption.after)
          boxed.push(width ?? available)
          let inner
          try { inner = flow(inside, width ?? available, block) } finally { boxed.pop() }
          if (!inner) return null
          made = subfigure(inner, caption?.value ?? '', width, out, name === 'minipage')
        } else if (/^(center|flushleft|flushright|centering|quote|quotation|small|footnotesize|adjustbox|framed|mdframed)$/.test(name)) {
          if (name === 'adjustbox') { const group = readGroup(inside, inside.match(/^\s*/)[0].length); if (group) inside = inside.slice(group[1]) }
          const inner = flow(inside, available, block)
          if (!inner) return null
          made = el('div', `vn-wrap ${name} ${fontClass}`)
          made.append(...inner)
          made.parts = inner
        } else return null
        if (!made) return null
        out.push(made)
        cursor = end + `\\end{${name}}`.length
        continue
      }
      // Ordinary text up to the next thing handled above.
      const next = tail.slice(1).search(/\\(begin\{|includegraphics|resizebox|scalebox|subfloat|subcaptionbox|\\)|\n\s*\n/)
      const stop = next < 0 ? tail.length : next + 1
      text.push(tail.slice(0, stop))
      cursor += stop
    }
    flushText()
    // Boxes joined by ties stay on one line (and shrink together if the line is too narrow).
    const joined = []
    for (let index = 0; index < out.length; index += 1) {
      const item = out[index]
      if (!item.classList.contains('vn-tiemark')) { joined.push(item); continue }
      const before = joined[joined.length - 1]
      const after = out[index + 1]
      if (!before || !after || after.classList.contains('vn-break') || before.classList.contains('vn-break')) continue
      const group = before.classList.contains('vn-tie') ? before : el('div', 'vn-tie')
      if (group !== before) { group.parts = [before]; group.append(before); joined[joined.length - 1] = group }
      group.parts.push(after)
      group.append(after)
      index += 1
    }
    return joined
  }

  /** The parts of a fragment and everything nested in their panels and wrappers (fidelity is recorded on the parts themselves). */
  function collect(parts) {
    return parts.flatMap(part => [part, ...collect(part.parts ?? [])])
  }

  /** One panel of a figure: its content and a lettered caption below. */
  function subfigure(inner, caption, width, siblings, plain) {
    const panel = el('div', 'vn-sub')
    if (width) panel.style.width = `${width}pt`
    panel.append(...inner)
    panel.parts = inner
    if (!plain) {
      const letter = String.fromCharCode(97 + siblings.filter(item => item.classList?.contains('vn-sub') && item.dataset.lettered).length)
      panel.dataset.lettered = '1'
      panel.append(el('div', 'vn-subcap', `(${letter})${caption.trim() ? ` ${inline(caption.replace(/\\label\{[^}]*\}/g, ''))}` : ''}`))
    } else if (caption.trim()) panel.append(el('div', 'vn-subcap', inline(caption.replace(/\\label\{[^}]*\}/g, ''))))
    return panel
  }

  /** AAAI's `links` environment: a centred list of named links. */
  function links(source) {
    const box = el('div', 'vn-wrap center vn-links')
    for (const match of source.matchAll(/\\link\s*\{/g)) {
      const name = readGroup(source, match.index + match[0].length - 1)
      const url = name && readGroup(source, name[1] + source.slice(name[1]).match(/^\s*/)[0].length)
      if (!url) return null
      box.append(el('div', '', `<b>${inline(name[0])}</b> — <span class="tt">${inline(url[0].replace(/([%#_&])/g, '\\$1'))}</span>`))
    }
    return box.childElementCount ? box : null
  }

  /**
   * A fragment (a figure's content, an algorithm, a stand-alone environment) as
   * an element, or null when it needs a real TeX run.
   */
  function fragment(source, available, block) {
    try {
      const tex = withInputs(source).trim()
      if (/\\(input|include)\s*\{/.test(tex)) return null
      const simple = tex.match(/^\\begin\{links\}/)
      if (simple) return links(tex)
      const parts = flow(tex, available, block)
      if (!parts || !parts.length) return null
      const holder = el('div', 'vnative')
      holder.append(...parts)
      const inner = collect(parts)
      holder.why = [...new Set(inner.flatMap(part => part.why ?? []))]
      holder.fidelity = inner.some(part => part.fidelity === 'approx') ? 'approx' : 'exact'
      // A picture wider than the column is scaled down to fit, as \resizebox{\linewidth} would.
      for (const item of parts) if (item.natural && item.natural[0] > available + 0.5) item.style.zoom = String(Number(item.style.zoom || 1) * available / item.natural[0])
      return holder
    } catch (problem) {
      console.warn('native render failed', problem)
      return null
    }
  }

  return { fragment, algorithmic, tikz }
}

export const nativeCss = `
.vx .vsnip.native { width: 100%; }
.vx .vnative { display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-end; gap: 4pt 6pt; width: 100%; text-indent: 0; }
.vx .vnative > .vn-break, .vx .vn-wrap > .vn-break { flex-basis: 100%; height: 0; }
.vx .vn-wrap { display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-end; gap: 3pt 6pt; width: 100%; text-align: center; }
.vx .vn-wrap.flushleft { justify-content: flex-start; text-align: left; } .vx .vn-wrap.flushright { justify-content: flex-end; text-align: right; }
.vx .vn-wrap.quote, .vx .vn-wrap.quotation { justify-content: flex-start; text-align: justify; padding: 0 18pt; box-sizing: border-box; }
.vx .vn-text { max-width: 100%; }
.vx .vn-tie { display: flex; flex-wrap: nowrap; align-items: flex-end; justify-content: center; gap: 6pt; max-width: 100%; } .vx .vn-tie > * { min-width: 0; flex-shrink: 1; }
.vx .vn-sub { display: flex; flex-direction: column; align-items: center; gap: 2pt; max-width: 100%; }
.vx .vn-sub img { max-width: 100%; height: auto !important; }
.vx .vn-subcap { font-size: .9em; text-align: center; }
.vx .vn-links { flex-direction: column; align-items: center; gap: 1pt; margin: 4pt 0; } .vx .vn-links .tt { font-size: .86em; word-break: break-all; }
.vx .vtikz { position: relative; flex: none; } .vx .vtikz > svg { position: absolute; left: 0; top: 0; overflow: visible; }
.vx .vtk-node { position: absolute; display: flex; align-items: center; box-sizing: border-box; }
.vtk-text { white-space: nowrap; line-height: 1.2; text-indent: 0; }
.vx .vpl-text { position: absolute; white-space: nowrap; line-height: 1; }
.vx .vpl-legend { position: absolute; background: #fff; border: .4pt solid #333; padding: 1.5pt 3pt; text-align: left; line-height: 1.15; }
.vx .vpl-legend > div { display: flex; align-items: center; gap: 3pt; white-space: nowrap; }
.vx .valg { width: 100%; box-sizing: border-box; text-indent: 0; margin: 8pt 0 10pt; border-top: .8pt solid #111; border-bottom: .8pt solid #111; break-inside: avoid; text-align: left; }
.vx .valg-head { padding: 2.5pt 0; border-bottom: .45pt solid #111; outline: none; }
.vx .valg-lines { padding: 2.5pt 0; font-size: .92em; line-height: 1.22; }
.vx .valg-line { display: flex; } .vx .valg-line .no.none { display: none; } .vx .valg-line .tx-line { text-align: justify; hyphens: auto; }
.vx .vsnip.approx { position: relative; }
.vx .valg-line .no { flex: none; width: 1.7em; text-align: right; padding-right: .5em; font-size: .88em; }
.vx .valg-line .tx-line { flex: 1; min-width: 0; padding-right: 2pt; } .vx .valg-line .cmt { float: right; padding-left: 1em; }
.vx .valg-lines.a2e { font-size: 1em; line-height: 1.13; padding: 1pt 0; } .vx .valg-lines.a2e em b { font-style: normal; } .vx .valg-lines.a2e .valg-line.ends .code { padding-bottom: .3em; } .vx .valg-lines.a2e .valg-line .no { font-weight: bold; font-size: .78em; width: 1.9em; padding-right: .7em; align-self: baseline; }
.vx .valg-lines.a2e .tx-line { display: flex; text-align: left; hyphens: none; padding-right: 0; } .vx .valg-lines.a2e .code { flex: 1; min-width: 0; } .vx .valg-lines.a2e .code.fill { display: flex; justify-content: space-between; }
.vx .valg-lines.a2e .bar { flex: none; width: 1.5em; position: relative; } .vx .valg-lines.a2e .bar::before { content: ''; position: absolute; left: .5em; top: 0; bottom: 0; border-left: .4pt solid #111; }
.vx .valg-lines.a2e .bar.hook::before { bottom: .25em; } .vx .valg-lines.a2e .bar.hook::after { content: ''; position: absolute; left: .5em; bottom: .25em; width: .45em; border-bottom: .4pt solid #111; }
.vx .valg-lines.a2e .bar.none::before { display: none; } .vx .valg-lines.a2e .tt { font-family: var(--mono, monospace); font-size: .95em; }
.vx .valg.plain, .vx .valg.boxed { border-top: 0; border-bottom: 0; } .vx .valg.boxed { border: .4pt solid #111; padding: 0 3pt; } .vx .valg.plain .valg-head, .vx .valg.boxed .valg-head { border-bottom: 0; text-align: center; }
.vx .vneed { width: 100%; box-sizing: border-box; text-indent: 0; border: .6pt dashed #b9bbd6; border-radius: 3pt; background: #fafaff; padding: 5pt 7pt; text-align: left; }
.vx .vneed .why { font: 600 7pt var(--ui); color: #3b3fa6; margin-bottom: 3pt; }
.vx .vneed pre { margin: 0; font: 6.5pt/1.35 ui-monospace, Menlo, monospace; color: #555; white-space: pre-wrap; word-break: break-word; max-height: 96pt; overflow: hidden; -webkit-mask-image: linear-gradient(#000 70%, transparent); mask-image: linear-gradient(#000 70%, transparent); }
`
