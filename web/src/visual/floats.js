/**
 * Where LaTeX puts a float. This is the kernel's placement (ltoutput: \@addtocurcol,
 * \@addtonextcol, \@addtotoporbot, \@addtobot, \@addtodblcol, \@tryfcolumn) on numbers:
 * heights in pt, a column (in one-column text: the page) with the room and the counters
 * it has left, and the list of floats that wait. Nothing here touches the page; the
 * engine measures, asks, and puts the float where the answer says.
 */

/** Counters and fractions of the standard classes (article, report, book; ctex and KOMA keep them). */
const STANDARD = {
  topnumber: 2, bottomnumber: 1, totalnumber: 3, dbltopnumber: 2,
  topfraction: 0.7, bottomfraction: 0.3, textfraction: 0.2, floatpagefraction: 0.5, dbltopfraction: 0.7, dblfloatpagefraction: 0.5,
  floatsep: 12, textfloatsep: 20, intextsep: 12, dblfloatsep: 12, dbltextfloatsep: 20, fpsep: 8, dblfpsep: 8,
  // Not floats, but the same page builder: what a line alone at the foot or head of a column costs (\clubpenalty,
  // \widowpenalty), and the stretch of the glue between two paragraphs (\parskip 0pt plus 1pt).
  club: 150, widow: 150, parstretch: 1,
}
/** Classes that set their own (read from the class files of TeX Live 2022). Lengths in units of \baselineskip are functions of it. */
const CLASSES = [
  [/^IEEEtran$/, {
    topnumber: 2, bottomnumber: 2, totalnumber: 4, dbltopnumber: 4,
    topfraction: 0.9, bottomfraction: 0.4, textfraction: 0.1, floatpagefraction: 0.8, dbltopfraction: 0.8, dblfloatpagefraction: 0.8,
    floatsep: lead => 0.85 * lead, textfloatsep: lead => 1.55 * lead, intextsep: lead => 0.85 * lead, dblfloatsep: lead => 0.85 * lead, dbltextfloatsep: lead => 1.55 * lead, fpsep: lead => 0.75 * lead, dblfpsep: lead => 0.75 * lead,
    club: 1000, widow: 1000, parstretch: 0.86,
  }],
  // acmart is built on amsart.
  [/^(amsart|amsproc|amsbook|acmart)$/, {
    topnumber: 4, bottomnumber: 4, totalnumber: 4, dbltopnumber: 4,
    topfraction: 0.97, bottomfraction: 0.97, textfraction: 0.03, floatpagefraction: 0.9, dbltopfraction: 0.97, dblfloatpagefraction: 0.9,
    floatsep: 12, textfloatsep: 15, intextsep: 12, dblfloatsep: 12, dbltextfloatsep: 15,
  }],
  [/^memoir$/, { topnumber: 3, bottomnumber: 2, totalnumber: 4, dbltopnumber: 3, topfraction: 0.85, bottomfraction: 0.5, textfraction: 0.1, floatpagefraction: 0.7, dbltopfraction: 0.85, dblfloatpagefraction: 0.7 }],
  [/^revtex/, { topfraction: 0.9, bottomfraction: 0.9, textfraction: 0.1, floatpagefraction: 0.9, dbltopfraction: 0.9, dblfloatpagefraction: 0.9 }],
  [/^llncs$/, { textfloatsep: 22.76, intextsep: 22.76 }],
]
const COUNTERS = ['topnumber', 'bottomnumber', 'totalnumber', 'dbltopnumber']
const FRACTIONS = ['topfraction', 'bottomfraction', 'textfraction', 'floatpagefraction', 'dbltopfraction', 'dblfloatpagefraction']
const LENGTHS = ['floatsep', 'textfloatsep', 'intextsep', 'dblfloatsep', 'dbltextfloatsep']
const UNIT = { pt: 1, bp: 72.27 / 72, in: 72.27, cm: 72.27 / 2.54, mm: 72.27 / 25.4, pc: 12 }

/**
 * The float parameters of a document: its class's, then what its preamble sets
 * (\setcounter{topnumber}{3}, \renewcommand{\topfraction}{.9}, \setlength{\textfloatsep}{10pt}).
 */
export function floatParams(preamble, layout) {
  const lead = layout.leading ?? 12
  const size = Math.round(layout.size ?? 10)
  const params = { ...STANDARD }
  // size12.clo: more room around a float in the text and between floats on a float page.
  if ((preamble?.options ?? []).includes('12pt')) Object.assign(params, { intextsep: 14, dblfloatsep: 14, fpsep: 10, dblfpsep: 10 })
  const own = CLASSES.find(([test]) => test.test(preamble?.cls ?? ''))?.[1] ?? {}
  for (const [name, value] of Object.entries(own)) params[name] = typeof value === 'function' ? value(lead) : value
  // What TeX itself reported for this class or preamble (shared/layout-profile.js) is better than the table above.
  for (const [name, value] of Object.entries(layout.measured?.floats ?? {})) if (typeof value === 'number' && value >= 0 && name in STANDARD) params[name] = value
  const pre = String(preamble?.raw ?? '').split('\n').map(line => line.replace(/(^|[^\\])%.*$/, '$1')).join('\n')
  for (const name of COUNTERS) {
    const match = [...pre.matchAll(new RegExp(`\\\\setcounter\\s*\\{${name}\\}\\s*\\{(\\d+)\\}`, 'g'))].pop()
    if (match) params[name] = Number(match[1])
  }
  for (const name of FRACTIONS) {
    const match = [...pre.matchAll(new RegExp(`\\\\(?:renewcommand\\*?\\s*\\{?\\s*\\\\${name}\\s*\\}?|def\\s*\\\\${name})\\s*\\{\\s*(\\d*\\.?\\d+)\\s*\\}`, 'g'))].pop()
    if (match) params[name] = Number(match[1])
  }
  for (const name of LENGTHS) {
    const match = [...pre.matchAll(new RegExp(`\\\\(?:setlength\\s*\\{?\\s*\\\\${name}\\s*\\}?\\s*\\{|${name}\\s*=?)\\s*(-?\\d*\\.?\\d+)\\s*(pt|bp|in|cm|mm|pc|em|ex|\\\\baselineskip)`, 'g'))].pop()
    if (match) params[name] = Number(match[1]) * (match[2] === 'em' ? size : match[2] === 'ex' ? size * 0.43 : match[2] === '\\baselineskip' ? lead : UNIT[match[2]])
  }
  for (const name of ['club', 'widow']) {
    const match = [...pre.matchAll(new RegExp(`\\\\${name}penalty\\s*=?\\s*(\\d+)`, 'g'))].pop()
    if (match) params[name] = Number(match[1])
  }
  // \renewcommand{\fps@figure}{htbp}: where a float without an option may go.
  params.fps = { figure: 'tbp', table: 'tbp', algorithm: 'htbp' }
  for (const match of pre.matchAll(/\\(?:renewcommand\*?\s*\{?\s*\\fps@(figure|table)\s*\}?|def\s*\\fps@(figure|table))\s*\{([htbp!]+)\}/g)) params.fps[match[1] ?? match[2]] = match[3]
  for (const match of pre.matchAll(/\\floatplacement\s*\{(figure|table|algorithm)\}\s*\{([htbpH!]+)\}/g)) params.fps[match[1]] = match[2]
  params.textheight = layout.text[1]
  return params
}

/**
 * What the optional argument of a float allows: `{ h, t, b, p, bang }`, or null for
 * [H] (float.sty: not a float at all, it stands where it is written). An empty
 * argument, or one with only `!`, takes the default of the float's kind; a starred
 * float of two-column text takes `tp`.
 */
export function placement(option, type, params, wide = false) {
  let text = String(option ?? '').replace(/\s+/g, '')
  if (text.includes('H')) return null
  const fallback = wide ? 'tp' : params.fps?.[type] ?? 'tbp'
  if (fallback.includes('H') && !text) return null
  if (!text.replace(/!/g, '')) text += fallback
  const fps = { h: false, t: false, b: false, p: false, bang: false }
  for (const letter of text) {
    if (letter === '!') fps.bang = true
    else if (letter in fps) fps[letter] = true
    else fps.p = true // "Unknown float option: ignored and p used"
  }
  return fps
}

/** A column that starts: \@floatplacement. `colht` is its height (the text height less the floats across both columns). */
export function columnState(params, colht) {
  return {
    colht, colroom: colht, topnum: params.topnumber, botnum: params.bottomnumber, colnum: params.totalnumber,
    toproom: params.topfraction * colht, botroom: params.bottomfraction * colht, textfloats: 0, top: [], mid: [], bot: [],
  }
}

/** A page of two-column text that starts: \@dblfloatplacement. */
export function pageState(params) {
  const toproom = params.dbltopfraction * params.textheight
  return { colht: params.textheight, toproom, topnum: params.dbltopnumber, textmin: params.textheight - toproom, top: [] }
}

const sameType = (list, float) => list.some(item => item.type === float.type)
// \@flsetnum: with `!` a counter that ran out counts as one more.
const count = (value, float) => float.fps.bang && value === 0 ? 1 : value

function toBottom(col, float, need, colnum, params) {
  if (!float.fps.b) return null
  const botnum = count(col.botnum, float)
  if (!(botnum > 0)) return null
  const gap = col.bot.length ? params.floatsep : params.textfloatsep
  if (!(col.colroom > need + gap && (col.botroom > float.height || float.fps.bang))) return null
  col.botnum = botnum - 1
  col.colnum = colnum - 1
  col.botroom -= float.height + gap
  col.colroom -= float.height + gap
  col.bot.push(float)
  return 'bottom'
}

function toTopOrBottom(col, float, need, colnum, params) {
  let required = need
  if (float.fps.t) {
    const topnum = count(col.topnum, float)
    if (topnum > 0) {
      const gap = col.top.length ? params.floatsep : params.textfloatsep
      required += gap
      // A float does not go above one of its kind that already stands lower in the column.
      if (col.colroom > required && (col.toproom > float.height || float.fps.bang) && !sameType(col.mid, float) && !sameType(col.bot, float)) {
        col.topnum = topnum - 1
        col.colnum = colnum - 1
        col.toproom -= float.height + gap
        col.colroom -= float.height + gap
        col.top.push(float)
        return 'top'
      }
    }
  }
  return toBottom(col, float, required, colnum, params)
}

/**
 * \@addtocurcol: a float met in the text of column `col`, which holds `pageht` of
 * text (and footnotes) so far; `waiting` are the floats deferred earlier.
 * Returns 'here', 'top', 'bottom', or null: the float waits for a later column.
 */
export function addToCurrent(col, float, pageht, waiting, params) {
  const { fps } = float
  if (!(fps.h || fps.t || fps.b)) return null
  const textmin = (fps.bang ? 0 : params.textfraction * col.colht) + col.textfloats
  let need = Math.max(pageht, textmin) + float.height
  if (!(col.colroom > need)) return null
  const colnum = count(col.colnum, float)
  if (!(colnum > 0)) return null
  // Floats keep their order within a kind; a float across both columns never goes into one.
  if (float.wide || sameType(waiting, float)) return null
  if (sameType(col.bot, float)) return toBottom(col, float, need, colnum, params)
  if (fps.h) {
    need += params.intextsep
    if (col.colroom > need) {
      col.colnum = colnum - 1
      col.textfloats += float.height + 2 * params.intextsep
      col.mid.push(float)
      return 'here'
    }
  }
  return toTopOrBottom(col, float, need, colnum, params)
}

/** \@addtonextcol: a waiting float at the start of column `col`; `waiting` are those before it that still wait. */
export function addToNext(col, float, waiting, params) {
  const { fps } = float
  if (!(fps.h || fps.t || fps.b)) return null
  const need = float.height + (fps.bang ? 0 : params.textfraction * col.colht)
  if (!(col.colroom > need)) return null
  const colnum = count(col.colnum, float)
  if (!(colnum > 0)) return null
  if (float.wide || sameType(waiting, float)) return null
  return toTopOrBottom(col, float, need, colnum, params)
}

/** \@addtodblcol: a waiting float across both columns at the start of a page. True when it goes on top of this page. */
export function addToPage(page, float, waiting, params) {
  if (!float.fps.t) return false
  const topnum = count(page.topnum, float)
  if (!(topnum > 0)) return false
  if (!(page.toproom > float.height || (float.fps.bang && page.toproom + page.textmin > float.height))) return false
  if (!float.wide || sameType(waiting, float)) return false
  const gap = page.top.length ? params.dblfloatsep : params.dbltextfloatsep
  page.toproom -= float.height + gap
  page.colht -= float.height + gap
  page.topnum = topnum - 1
  page.top.push(float)
  return true
}

/**
 * \@tryfcolumn: a column (or, with `wide`, a page) of nothing but floats, made from
 * the first waiting floats that may stand on one and together fill enough of it.
 * `force` is \clearpage: every float may, and any amount will do.
 * Returns `{ taken, rest }` or null.
 */
export function floatColumn(waiting, colht, params, { wide = false, force = false } = {}) {
  if (!waiting.length) return null
  const fpmin = force ? -Infinity : wide ? params.dblfloatpagefraction * params.textheight : params.floatpagefraction * colht
  const fpsep = wide ? params.dblfpsep : params.fpsep
  const barred = float => (!force && !float.fps.p) || Boolean(float.wide) !== wide
  const failed = []
  for (let index = 0; index < waiting.length; index += 1) {
    const first = waiting[index]
    if (sameType(failed, first) || barred(first) || first.height > colht) { failed.push(first); continue }
    const taken = [first]
    const left = []
    let total = first.height
    for (const next of waiting.slice(index + 1)) {
      if (sameType(failed, next) || sameType(left, next) || barred(next) || total + next.height + fpsep > colht) left.push(next)
      else { taken.push(next); total += next.height + fpsep }
    }
    if (total > fpmin) return { taken, rest: [...failed, ...left] }
    failed.push(first)
  }
  return null
}
