/** Text-level LaTeX: symbols, accents, quotes and dashes, colours. Shared by the inline converter and the bibliography. */

export const SYMBOLS = {
  LaTeX: 'LaTeX', TeX: 'TeX', LaTeXe: 'LaTeX2ε', BibTeX: 'BibTeX', XeTeX: 'XeTeX', XeLaTeX: 'XeLaTeX', LuaTeX: 'LuaTeX', LuaLaTeX: 'LuaLaTeX', pdfLaTeX: 'pdfLaTeX',
  ldots: '…', dots: '…', textellipsis: '…', cdots: '⋯', S: '§', P: '¶', copyright: '©', textcopyright: '©', textregistered: '®', texttrademark: '™', textdegree: '°',
  textasciitilde: '~', textasciicircum: '^', textbackslash: '\\', textbar: '|', textgreater: '>', textless: '<', textunderscore: '_', textbraceleft: '{', textbraceright: '}',
  checkmark: '✓', quad: ' ', qquad: '  ', enspace: ' ', thinspace: ' ', textendash: '–', textemdash: '—', textbullet: '•', textperiodcentered: '·',
  dag: '†', ddag: '‡', textdagger: '†', textdaggerdbl: '‡', pounds: '£', textsterling: '£', euro: '€', texteuro: '€', textdollar: '$', textyen: '¥', textcent: '¢',
  texttimes: '×', times: '×', textrightarrow: '→', rightarrow: '→', textleftarrow: '←', leftarrow: '←', hookrightarrow: '↪', Rightarrow: '⇒', leftrightarrow: '↔', to: '→',
  textquoteleft: '‘', textquoteright: '’', textquotedblleft: '“', textquotedblright: '”', lq: '‘', rq: '’', guillemotleft: '«', guillemotright: '»', textquotesingle: "'", textquotedbl: '"',
  ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ', dh: 'ð', DH: 'Ð', th: 'þ', TH: 'Þ',
  slash: '/', textsection: '§', textparagraph: '¶', textasteriskcentered: '∗', textpm: '±', textmu: 'µ', textonehalf: '½', textexclamdown: '¡', textquestiondown: '¿',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', theta: 'θ', omega: 'ω', rho: 'ρ', tau: 'τ', phi: 'φ',
  ',': ' ', ' ': ' ', ';': ' ', ':': ' ', '!': '', '@': '', '/': '', '-': '', newline: ' ', hfill: ' ', hfil: ' ', quadspace: ' ', xspace: '', protect: '', relax: '', null: '',
}

/** \'e, \"o, \c{c}, …: the combining character each accent command adds. */
export const ACCENTS = { "'": '́', '`': '̀', '^': '̂', '"': '̈', '~': '̃', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋', c: '̧', d: '̣', b: '̱', k: '̨', r: '̊', t: '͡' }

export function accent(command, letter) {
  const base = letter === 'ı' ? 'i' : letter === 'ȷ' ? 'j' : letter
  if (!base) return ''
  const first = [...base][0]
  return (first + ACCENTS[command]).normalize('NFC') + base.slice(first.length)
}

/** TeX's input conventions for quotes and dashes. */
export const ligatures = text => text.replace(/``/g, '“').replace(/''/g, '”').replace(/---/g, '—').replace(/--/g, '–').replace(/`/g, '‘').replace(/'/g, '’').replace(/<</g, '«').replace(/>>/g, '»').replace(/!‘/g, '¡').replace(/\?‘/g, '¿')

const COLORS = { red: 'FF0000', green: '00FF00', blue: '0000FF', cyan: '00FFFF', magenta: 'FF00FF', yellow: 'FFFF00', black: '000000', white: 'FFFFFF', gray: '808080', grey: '808080', darkgray: '404040', lightgray: 'BFBFBF', brown: 'BF8040', lime: 'BFFF00', olive: '808000', orange: 'FF8000', pink: 'FFBFBF', purple: 'BF0040', teal: '008080', violet: '800080' }
const hex = value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0').toUpperCase()

/** \definecolor declarations of the preamble, as RRGGBB. */
export function definedColors(preamble) {
  const colors = { ...COLORS }
  for (const match of String(preamble ?? '').matchAll(/\\definecolor\s*\{([^}]+)\}\s*\{(\w+)\}\s*\{([^}]+)\}/g)) {
    const parts = match[3].split(',').map(part => part.trim())
    if (match[2] === 'HTML' && /^[0-9a-fA-F]{6}$/.test(parts[0])) colors[match[1]] = parts[0].toUpperCase()
    else if (match[2] === 'RGB' && parts.length === 3) colors[match[1]] = parts.map(part => hex(Number(part))).join('')
    else if (match[2] === 'rgb' && parts.length === 3) colors[match[1]] = parts.map(part => hex(Number(part) * 255)).join('')
    else if (match[2] === 'gray') colors[match[1]] = hex(Number(parts[0]) * 255).repeat(3)
  }
  return colors
}

/** A colour expression (`red`, `blue!60!black`, a defined name) as RRGGBB, or null. */
export function colorHex(expression, colors = COLORS) {
  const parts = String(expression ?? '').split('!').map(part => part.trim())
  let current = colors[parts[0]]
  if (!current) return null
  const rgb = value => [0, 2, 4].map(at => parseInt(value.slice(at, at + 2), 16))
  for (let index = 1; index < parts.length; index += 2) {
    const share = Number(parts[index]) / 100
    const other = colors[parts[index + 1] ?? 'white'] ?? 'FFFFFF'
    if (!Number.isFinite(share)) break
    const [a, b] = [rgb(current), rgb(other)]
    current = a.map((value, at) => hex(value * share + b[at] * (1 - share))).join('')
  }
  return current
}

/** A colour given with its model as colortbl and xcolor take it — `[gray]{0.9}`, `[HTML]{EFEFEF}`, `[rgb]{1,0.9,0.8}` — or by name: RRGGBB, or null. */
export function colorValue(model, value, colors = COLORS) {
  const parts = String(value ?? '').split(',').map(part => part.trim())
  if (!model) return colorHex(value, colors)
  if (model === 'HTML' && /^[0-9a-fA-F]{6}$/.test(parts[0])) return parts[0].toUpperCase()
  if (model === 'RGB' && parts.length === 3) return parts.map(part => hex(Number(part))).join('')
  if (model === 'rgb' && parts.length === 3) return parts.map(part => hex(Number(part) * 255)).join('')
  if (model === 'gray' && Number.isFinite(Number(parts[0]))) return hex(Number(parts[0]) * 255).repeat(3)
  return null
}

/** `\verb|x|` and `\lstinline|x|` cannot be read by a brace parser: turn them into \texttt with the content escaped. */
export function unverb(source) {
  return source.replace(/\\(?:verb\*?|lstinline(?:\[[^\]]*\])?)([^a-zA-Z\s{[])([^\n]*?)\1/g, (whole, mark, body) => `\\texttt{${body.replace(/([\\{}%&#$_^~])/g, char => ({ '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' }[char] ?? `\\${char}`))}}`)
}
