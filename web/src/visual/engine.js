import katex from 'katex'
import { cellFormats, citeLabel, commandArg, floatCaption, dimension, expandMacro, parseBib, parseDocument, parseInline, parseTabular, readGroup, sectionForms, setCellFormat, stripComments, tabularCells } from '@shared/texdoc.js'
import { expandSpecial, specialMacros } from '@shared/texmath.js'
import { colorValue, definedColors } from '@shared/docx/tex.js'
import { api } from '../api.js'
import { hasDesktop, snippet as renderSnippet } from '../desktop.js'
import { createNative, nativeCss } from './native.js'
import { createMarks, marksCss } from './marks.js'
import { createLong, longCss } from './long.js'
import { addToCurrent, addToNext, addToPage, columnState, floatColumn, floatParams, pageState, placement } from './floats.js'
import { createEdit, editCss } from './edit.js'
import { createProfiles } from './profile.js'
import { algorithmHead, captionHead, katexTrust } from './safe.js'
import { movedRange, pasteCells } from '@shared/texedit.js'
import { pdfSource } from '../components/PdfViewer.jsx'


/**
 * Visual view engine: lays the LaTeX document out as pages that follow the
 * compiled PDF (paper size, text block, one or two columns, fonts, indents,
 * heading styles, figure and table widths) and lets prose be edited in place.
 * Plain DOM on purpose: contenteditable and pagination both need to own their nodes.
 */

const FONTS = {
  times: '"Nimbus Roman", "TeX Gyre Termes", "Times New Roman", Times, serif',
  cm: 'KaTeX_Main, "Latin Modern Roman", "CMU Serif", "Times New Roman", serif',
  palatino: '"TeX Gyre Pagella", Palatino, "Palatino Linotype", "Book Antiqua", serif',
  libertine: '"Linux Libertine", "Libertinus Serif", Georgia, serif',
}
const FORMAT = { textbf: 'b', textit: 'i', emph: 'em', texttt: 'code', textsc: 'span', underline: 'u', uline: 'u', textrm: 'span', textsf: 'span', textmd: 'span', textup: 'span', textsl: 'i', mbox: 'span', text: 'span', textnormal: 'span', paragraph: 'b', subparagraph: 'b', textsuperscript: 'sup', textsubscript: 'sub' }
const SYMBOLS = { LaTeX: 'LaTeX', TeX: 'TeX', ldots: '…', dots: '…', S: '§', P: '¶', copyright: '©', textasciitilde: '~', textbackslash: '\\', textbar: '|', textgreater: '>', textless: '<', checkmark: '✓', quad: ' ', qquad: '  ', textendash: '–', textemdash: '—', textbullet: '•', dag: '†', ddag: '‡', pounds: '£', textdollar: '$', texttimes: '×', times: '×', textrightarrow: '→', rightarrow: '→', textleftarrow: '←', leftarrow: '←', hookrightarrow: '↪', ',': ' ', ' ': ' ', ';': ' ', ':': ' ', '!': '', '@': '', '/': '', '-': '', newline: '', hfill: ' ', par: '' }
const SIZE_CLASS = ['tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge']
const SWITCH_CLASS = { bf: 'gb', bfseries: 'gb', it: 'gi', itshape: 'gi', em: 'gi', tt: 'tt', ttfamily: 'tt', sc: 'sc', scshape: 'sc' }
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// A source tie (~) is a chip of its own, so it survives editing; a no-break space the browser makes while typing is an ordinary space.
const TIE = '<span class="tx tie" contenteditable="false" data-tex="~">\u00a0</span>'
const showText = value => esc(value.replace(/``/g, '“').replace(/''/g, '”').replace(/---/g, '—').replace(/--/g, '–').replace(/`/g, '‘').replace(/'/g, '’')).replace(/\u00a0/g, TIE)
const texText = value => value.replace(/“/g, '``').replace(/”/g, "''").replace(/‘/g, '`').replace(/’/g, "'").replace(/—/g, '---').replace(/–/g, '--').replace(/\u00a0/g, ' ').replace(/\u200b/g, '').replace(/([%&#$_])/g, '\\$1')

/** DOM → LaTeX. Untouched chips return their exact original source. */
export function serialize(node) {
  let out = ''
  for (const child of node.childNodes) {
    if (child.nodeType === 3) out += texText(child.nodeValue)
    else if (child.nodeType === 1) {
      if (child.classList.contains('vx-ui')) continue
      if (child.dataset.tex !== undefined) out += child.dataset.tex
      else if (child.dataset.cmd) out += `\\${child.dataset.cmd}{${serialize(child)}}`
      else if (child.dataset.group !== undefined) out += `{${serialize(child)}}`
      else if (/^(B|STRONG)$/.test(child.tagName)) out += `\\textbf{${serialize(child)}}`
      else if (/^(I|EM)$/.test(child.tagName)) out += `\\emph{${serialize(child)}}`
      else if (child.tagName === 'U') out += `\\underline{${serialize(child)}}`
      else if (child.tagName === 'BR') out += ' '
      else out += serialize(child)
    }
  }
  return out
}

const assetCache = new Map()
const css = `
.vx { --fs: 10pt; --lead: 12pt; color: #111; }
.vx-pages { transform-origin: 0 0; }
.vx-page { background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.18), 0 6px 20px rgba(0,0,0,.08); margin: 0 auto 14pt; position: relative; box-sizing: border-box; overflow: hidden; font-size: var(--fs); line-height: var(--lead); text-align: justify; hyphens: auto; -webkit-hyphens: auto; font-kerning: normal; }
.vx-pageno { position: absolute; bottom: 22pt; left: 0; right: 0; text-align: center; font-size: 9pt; color: #888; }
.vx-cols { column-fill: auto; overflow: visible; }
.vx-stage { position: absolute; visibility: hidden; left: 0; top: 0; font-size: var(--fs); line-height: var(--lead); }
.vx p, .vx h1, .vx h2, .vx h3, .vx h4, .vx ul, .vx ol, .vx figure { margin: 0; padding: 0; }
.vx .vp { text-indent: var(--indent); margin-top: var(--parskip); orphans: 2; widows: 2; outline: none; border-radius: 2pt; }
.vx .vp.noindent { text-indent: 0; }
.vx .vp.runin { margin-top: 6pt; }
.vx [contenteditable="true"] { outline: none; cursor: text; }
.vx.vx-placing [contenteditable="true"] { cursor: copy; }
.vx [contenteditable="true"]:hover { background: rgba(59,63,166,.045); }
.vx [contenteditable="true"]:focus { background: rgba(59,63,166,.09); box-shadow: 0 0 0 1.5pt rgba(59,63,166,.25); }
.vx .saving { opacity: .55; }
.vx .tx { white-space: nowrap; text-indent: 0; }
.vx .tx.math, .vx .tx.wrap { white-space: normal; }
.vx .tx.hidden { display: none; }
.vx .tx.cite, .vx .tx.ref { cursor: default; }
.vx .tx:hover { background: rgba(230,180,40,.22); border-radius: 2pt; }
.vx .tx.unk { font-family: var(--mono); font-size: .85em; color: #8a4b00; }
.vx .katex { font-size: 1em; text-indent: 0; text-align: left; text-align-last: auto; hyphens: none; white-space: nowrap; }
.vx .katex-display { text-align: center; }
.vx .katex-display > .katex { text-align: center; }
.vx .vx-has-tools { position: relative; }
.vx .vblk { break-inside: avoid; }
.vx .vx-tools { position: absolute; top: -2pt; right: 0; display: none; gap: 2pt; z-index: 4; }
.vx .vx-has-tools:hover > .vx-tools { display: flex; }
.vx .vx-tools button, .vx .vx-swap { font: 600 7pt var(--ui); color: #fff; background: #3b3fa6; border: 0; border-radius: 3pt; padding: 1.5pt 5pt; cursor: pointer; line-height: 1.3; text-indent: 0; }
.vx .vx-swap { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: none; z-index: 4; white-space: nowrap; }
.vx .vsnip:hover > .vx-swap { display: block; }
.vx table.vtab td[contenteditable="true"] { min-width: 8pt; }
.vx table.vtab td[contenteditable="true"]:empty::before { content: "\\200b"; }
.vx table.vtab td.src { font: .86em/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre; color: #1d2060; background: #f3f4ff; box-shadow: 0 0 0 1pt #3b3fa6; outline: none; text-align: left !important; }
.vx table.vtab td.sel { background: rgba(59,63,166,.16); }
.vx table.vtab.picking, .vx table.vtab.picking td { user-select: none; -webkit-user-select: none; cursor: cell; }
.vx-fmt.vx-cellbar { align-items: center; } .vx-fmt button.on { background: rgba(255,255,255,.3); }
.vx-fmt .count { font: 11px system-ui, sans-serif; color: #c9cbee; padding: 0 8px 0 6px; white-space: nowrap; }
.vx-suggest { position: fixed; z-index: 60; width: 430px; max-width: 92vw; background: #fff; border: 1px solid #ccd; border-radius: 8px; box-shadow: 0 8px 26px rgba(0,0,0,.2); font: 12px/1.35 system-ui, sans-serif; overflow: hidden; }
.vx-suggest div { display: flex; gap: 8px; padding: 5px 9px; cursor: pointer; white-space: nowrap; overflow: hidden; }
.vx-suggest div.on, .vx-suggest div:hover { background: #eef; }
.vx-suggest b { font: 600 12px ui-monospace, Menlo, monospace; color: #3b3fa6; flex: none; } .vx-suggest span { color: #666; overflow: hidden; text-overflow: ellipsis; }
.vx-fmt { position: fixed; z-index: 60; display: flex; gap: 1px; background: #23254a; border-radius: 7px; padding: 3px; box-shadow: 0 6px 18px rgba(0,0,0,.25); }
.vx-fmt.vx-selection { width: max-content; max-width: calc(100vw - 18px); box-sizing: border-box; flex-wrap: wrap; white-space: nowrap; }
.vx-fmt button { font: 12px system-ui, sans-serif; color: #fff; background: none; border: 0; border-radius: 5px; padding: 3px 8px; cursor: pointer; min-width: 26px; }
.vx-fmt button.vx-copy { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-width: 62px; }
.vx-fmt button:hover { background: rgba(255,255,255,.18); } .vx-fmt code { font: 11px ui-monospace, monospace; color: #fff; background: none; }
.vx-pop { position: fixed; z-index: 60; width: 360px; max-width: 90vw; font: 12px/1.4 ui-monospace, Menlo, monospace; padding: 6px 8px; border: 1.5px solid #3b3fa6; border-radius: 6px; box-shadow: 0 6px 20px rgba(0,0,0,.18); resize: none; outline: none; background: #fff; color: #111; }
.vx .vx-modal { position: fixed; inset: 0; z-index: 50; background: rgba(20,20,40,.28); display: flex; align-items: center; justify-content: center; }
.vx .vx-box { width: min(760px, 94vw); max-height: 90vh; background: #fff; border-radius: 12px; box-shadow: 0 20px 60px rgba(0,0,0,.3); display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; font: 13px/1.4 var(--ui); text-align: left; }
.vx .vx-box-head { display: flex; flex-direction: column; gap: 2px; } .vx .vx-box-head b { font-size: 15px; } .vx .vx-box-head span { color: #666; font-size: 12px; }
.vx .vx-source { width: 100%; min-height: 150px; max-height: 34vh; box-sizing: border-box; font: 12px/1.45 ui-monospace, Menlo, monospace; padding: 8px 10px; border: 1px solid #ccd; border-radius: 8px; resize: vertical; outline: none; white-space: pre; overflow: auto; color: #111; background: #fbfbfe; }
.vx .vx-source:focus { border-color: #3b3fa6; }
.vx .vx-preview { flex: 1; min-height: 110px; max-height: 38vh; overflow: auto; border: 1px dashed #ccd; border-radius: 8px; padding: 10px 12px; background: #fff; display: flex; justify-content: center; }
.vx .vx-preview-body { text-align: justify; flex: none; }
.vx .vx-box-foot { display: flex; gap: 8px; align-items: center; } .vx .vx-box-status { flex: 1; color: #b3261e; font-size: 12px; }
.vx .vx-box-foot button { font: 13px var(--ui); padding: 5px 14px; border-radius: 7px; border: 1px solid #ccd; background: #fff; cursor: pointer; }
.vx .vx-box-foot button.primary { background: #3b3fa6; border-color: #3b3fa6; color: #fff; }
.vx .vx-error { color: #b3261e; font: 11px ui-monospace, monospace; white-space: pre-wrap; }
.vx .vx-cont { clip-path: inset(0.13em 0 0 0); }
.vx .vx-cont.ro { cursor: pointer; }
.vx code, .vx .tt { font-family: var(--mono); font-size: .95em; background: none; padding: 0; }
.vx .sc { font-variant: small-caps; } .vx .sf { font-family: Helvetica, Arial, sans-serif; }
.vx b.runin { margin-right: .9em; }
.vx .vh { text-indent: 0; text-align: left; hyphens: none; break-after: avoid; break-inside: avoid; font-weight: bold; line-height: 1.15; }
.vx .vh .num { margin-right: 1em; }
.vx .vh.center { text-align: center; } .vx .vh.smallcaps { font-variant: small-caps; font-weight: normal; } .vx .vh.italic { font-style: italic; font-weight: normal; }
.vx .vh.plain { font-weight: normal; } .vx .vh.upper { text-transform: uppercase; } .vx .vh.rule { border-bottom: .4pt solid #111; padding-bottom: 2.5pt; }
.vx .vp.center { text-align: center; text-indent: 0; } .vx .vp.right { text-align: right; text-indent: 0; }
/* \\hfill: what follows it on the line is pushed to the right edge (a date on a CV line). */
.vx .vfill { float: right; text-indent: 0; padding-left: 1em; }
.vx .vtitle { text-align: center; hyphens: none; text-indent: 0; display: flex; flex-direction: column; justify-content: center; box-sizing: border-box; }
.vx .vtitle h1 { line-height: 1.15; } .vx .vtitle.left { text-align: left; }
.vx .vtitle .authors { margin-top: 12pt; font-size: 12pt; line-height: 1.3; }
.vx .vtitle.rules h1 { border-top: 3pt solid #111; border-bottom: 1pt solid #111; padding: 10pt 0; }
.vx .abshead { font-weight: bold; text-align: center; text-indent: 0; break-after: avoid; }
.vx .vxlist { padding-left: var(--listindent); text-indent: 0; margin: 3pt 0; }
.vx .vxlist li { margin: 1.5pt 0; outline: none; } .vx .vxlist .vxlist { margin: 1pt 0; }
.vx .veq { display: flex; align-items: center; margin: 6pt 0; text-indent: 0; break-inside: avoid; }
.vx .veq .body { flex: 1; text-align: center; overflow: hidden; } .vx .veq .katex-display { margin: 0; }
.vx .vf { break-inside: avoid; text-indent: 0; margin: 8pt 0 10pt; text-align: center; }
.vx .vf.wide { margin: 0 0 12pt; }
.vx .vf .content { display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-end; gap: 4pt; }
.vx .vf img, .vx .vsnip img { display: block; max-width: 100%; }
.vx .vcap { text-align: justify; text-align-last: left; margin-top: var(--capskip, 5pt); font-size: var(--capfs, inherit); line-height: var(--caplead, inherit); outline: none; hyphens: auto; }
.vx .vcap.short { text-align: center; text-align-last: center; }
.vx .vcap.above { margin: 0 0 5pt; }
.vx .vcap.ieeetab { text-align: center; text-align-last: center; } .vx .vcap.ieeetab > .head { display: block; } .vx .vcap.ieeetab > span:last-child { font-variant: small-caps; }
.vx .vtab td.vshade { background-clip: padding-box; } .vx .vtab .vturn { display: inline-block; writing-mode: vertical-rl; white-space: nowrap; line-height: 1.1; } .vx .vtab .vturn.up { transform: rotate(180deg); }
.vx .vtab td > table.vtab { display: inline-table; vertical-align: middle; margin: 0; }
.vx .vp.thm { font-style: italic; } .vx .vp.thm-first { margin-top: 5pt; }
.vx .vlead { font-weight: bold; font-style: normal; user-select: none; } .vx .vlead.proof { font-weight: normal; font-style: italic; } .vx .vlead .note { font-weight: normal; }
.vx .vqed { float: right; font-style: normal; user-select: none; } .vx .vqed-line { min-height: 1em; margin-top: -1em; }
.vx pre.vcode { font: .82em/1.25 ui-monospace, 'Latin Modern Mono', Menlo, monospace; text-indent: 0; margin: 6pt 0; white-space: pre-wrap; word-break: break-word; text-align: left; }
.vx .vtabwrap { display: flex; justify-content: center; overflow: visible; }
/* Row height as in TeX: one baselineskip per row; booktabs rules add space below (and above) themselves, \\hline adds none. */
.vx table.vtab { border-collapse: collapse; text-indent: 0; hyphens: none; white-space: nowrap; line-height: 1.2; text-align: left; }
.vx table.vtab td { padding: 0 var(--colsep, 6pt); vertical-align: baseline; }
.vx table.vtab tr.bt td { padding-top: 2.8pt; } .vx table.vtab tr.pre td { padding-bottom: 1.7pt; }
.vx table.vtab td.wrap { white-space: normal; }
.vx table.vtab td:first-child { padding-left: 2pt; } .vx table.vtab td:last-child { padding-right: 2pt; }
.vx table.vtab tr.heavy td { border-top: .8pt solid #111; } .vx table.vtab tr.light td { border-top: .45pt solid #111; }
.vx table.vtab tr.endheavy td { border-bottom: .8pt solid #111; } .vx table.vtab tr.endlight td { border-bottom: .45pt solid #111; }
.vx table.vtab td.part { border-top: .4pt solid #111; }
.vx table.vtab td.bl { border-left: .4pt solid #111; } .vx table.vtab td.br { border-right: .4pt solid #111; }
.vx table.vtab table.vtab td { border-top: 0; border-bottom: 0; padding-top: 0; padding-bottom: 0; background: none; }
.vx table.vtab table.vtab tr.bt > td { padding-top: 2.8pt; } .vx table.vtab table.vtab tr.pre > td { padding-bottom: 1.7pt; }
.vx table.vtab table.vtab tr.heavy > td { border-top: .8pt solid #111; } .vx table.vtab table.vtab tr.light > td, .vx table.vtab table.vtab td.part { border-top: .45pt solid #111; }
.vx table.vtab table.vtab tr.endheavy > td { border-bottom: .8pt solid #111; } .vx table.vtab table.vtab tr.endlight > td { border-bottom: .45pt solid #111; }
.vx .vsnip { text-indent: 0; break-inside: avoid; margin: 6pt 0; display: flex; justify-content: center; }
.vx .vsnip.pending { min-height: 48pt; align-items: center; color: #999; font: 8pt var(--ui); background: repeating-linear-gradient(135deg, #fafafa, #fafafa 6pt, #f3f3f3 6pt, #f3f3f3 12pt); border-radius: 3pt; }
.vx .vsnip pre { font: 6.5pt/1.3 var(--mono); text-align: left; white-space: pre-wrap; color: #555; margin: 0; max-height: 120pt; overflow: hidden; }
.vx .vbib { text-indent: -10pt; padding-left: 10pt; margin-top: 2pt; text-align: left; }
.vx .large { font-size: 1.2em; line-height: 1.2; } .vx .Large { font-size: 1.44em; line-height: 1.2; } .vx .LARGE { font-size: 1.728em; line-height: 1.2; } .vx .huge { font-size: 2.074em; line-height: 1.2; } .vx .Huge { font-size: 2.488em; line-height: 1.2; }
.vx .tiny { font-size: .5em; } .vx .scriptsize { font-size: .7em; line-height: 1.15; } .vx .footnotesize { font-size: .8em; line-height: 1.18; } .vx .small { font-size: .9em; line-height: 1.12; }
.vx .abs { font-size: .9em; line-height: 1.11; }
.vx .abs.column { margin-left: 10pt; margin-right: 10pt; } .vx .abs.centered { margin-left: 36pt; margin-right: 36pt; }
.vx .srcbtn { position: absolute; font: 600 7pt var(--ui); color: #3b3fa6; background: #eef; border: 0; border-radius: 3pt; padding: 1pt 4pt; cursor: pointer; z-index: 3; }
`

export function createVisual({ host, projectId, files, main, canEdit, userId = null, lang = 'en', live = null, onJump, onFocusBlock, onSaved, onStatus, onLayout, onAskAgent, onSelection, onActiveComment }) {
  const L = (zh, en) => lang === 'zh' ? zh : en
  if (!document.getElementById('vx-style')) {
    const style = document.createElement('style')
    style.id = 'vx-style'
    style.textContent = css + nativeCss + marksCss + longCss + editCss
    document.head.append(style)
  }
  const root = document.createElement('div')
  root.className = 'vx'
  const pages = document.createElement('div')
  pages.className = 'vx-pages'
  root.append(pages)
  host.replaceChildren(root)
  let state = null
  const profiles = createProfiles({ projectId, onReady: () => { if (state?.texts && !(root.contains(document.activeElement) && document.activeElement.isContentEditable)) render(state.texts) } })
  let zoom = 0
  let destroyed = false
  let repaginateTimer = null
  let fileByPath = new Map(files.map(file => [file.path, file]))
  let internal = false      // DOM is being rearranged by us: ignore focus/blur
  let composing = false     // an IME composition is open: do not move nodes
  let previewing = false    // building a preview: nothing in it is editable
  let reflowTimer = null
  let focusAfter = null
  let held = null            // files read but not drawn: a text on the page holds typing that is not saved yet (see render)
  let saves = 0              // saves on their way: each one reads the files again when it is done
  let known = null           // the files as last drawn, or as typed into their documents here since (refresh skips a read that brings nothing new)

  /* ------------------------------ inline ------------------------------ */

  const chip = (raw, inner, cls = '', title = '') => `<span class="tx ${cls}" contenteditable="false" data-tex="${esc(raw)}"${title ? ` title="${esc(title)}"` : ''}>${inner}</span>`

  function math(tex, display) {
    try {
      return katex.renderToString(expandSpecial(tex.replace(/\\label\{[^}]*\}/g, '').replace(/\\(nonumber|notag)\b/g, ''), state.special), { throwOnError: false, displayMode: display, output: 'html', strict: 'ignore', trust: katexTrust, macros: { ...state.katexMacros } })
    } catch { return `<code>${esc(tex)}</code>` }
  }

  function citeHtml(name, args) {
    const keys = (args.filter(arg => !arg.optional).pop()?.value ?? '').split(',').map(key => key.trim()).filter(Boolean)
    // A note is a page as a rule: its tie and its dash are drawn as TeX sets them ("pp. 33–35").
    const note = args.filter(arg => arg.optional).pop()?.value?.replace(/~/g, '\u00a0').replace(/---/g, '—').replace(/--/g, '–')
    const labels = keys.map(key => {
      state.cited.add(key)
      if (state.layout.cite === 'numeric') {
        if (!state.citeNumber.has(key)) state.citeNumber.set(key, state.citeNumber.size + 1)
        return { names: citeLabel(state.bib[key], key).names, year: String(state.citeNumber.get(key)), numeric: true }
      }
      return citeLabel(state.bib[key], key)
    })
    if (state.layout.cite === 'numeric') {
      if (name === 'citet') return labels.map(label => `${esc(label.names)} [${label.year}]`).join(', ')
      // IEEEtran sets each number in brackets of its own — [1], [2] — and, when the cite package sorts and compresses, a run of three or more as [1]–[3].
      if (state.layout.name === 'IEEE' && !note) {
        const numbers = labels.map(label => Number(label.year))
        if (!state.layout.bib?.compress || numbers.some(number => !Number.isFinite(number))) return labels.map(label => `[${label.year}]`).join(', ')
        const sorted = [...new Set(numbers)].sort((x, y) => x - y)
        const out = []
        for (let i = 0; i < sorted.length;) {
          let j = i
          while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1
          if (j - i >= 2) out.push(`[${sorted[i]}]–[${sorted[j]}]`); else for (let k = i; k <= j; k += 1) out.push(`[${sorted[k]}]`)
          i = j + 1
        }
        return out.join(', ')
      }
      return `[${labels.map(label => label.year).join(', ')}${note ? `, ${esc(note)}` : ''}]`
    }
    if (name === 'citet' || name === 'citeauthoryear') return labels.map(label => `${esc(label.names)} (${esc(label.year)}${note ? `, ${esc(note)}` : ''})`).join('; ')
    if (name === 'citeauthor') return labels.map(label => esc(label.names)).join('; ')
    if (name === 'citeyear') return labels.map(label => esc(label.year)).join(', ')
    if (name === 'citeyearpar') return `(${labels.map(label => esc(label.year)).join(', ')})`
    if (name === 'citealp' || name === 'citealt') return labels.map(label => `${esc(label.names)} ${esc(label.year)}`).join('; ')
    return `(${labels.map(label => `${esc(label.names)} ${esc(label.year)}`).join('; ')}${note ? `, ${esc(note)}` : ''})`
  }

  function inline(source, depth = 0) {
    return nodesHtml(parseInline(source, state.macros), depth)
  }

  function nodesHtml(nodes, depth) {
    let out = ''
    let filled = false
    const endFill = () => { if (filled) { out += '</span>'; filled = false } }
    for (const node of nodes) {
      if (node.t === 'text') out += long.text(node.v, showText)
      else if (node.t === 'math') out += chip(node.raw, math(node.tex, node.display), 'math')
      else if (node.t === 'br') { endFill(); out += chip(node.raw, '<br>') }
      else if (node.t === 'group') {
        // Every switch the group starts with counts: {\LARGE\bfseries Name} is large and bold.
        const leading = []
        for (const child of node.children) {
          if (child.t === 'cmd' && !child.args.length && (SWITCH_CLASS[child.name] || SIZE_CLASS.includes(child.name))) leading.push(SWITCH_CLASS[child.name] ?? child.name)
          else if (!(child.t === 'text' && !child.v.trim())) break
        }
        const first = node.children.find(child => child.t === 'cmd')?.name
        const classes = leading.length ? [...new Set(leading)] : [SWITCH_CLASS[first] ?? (SIZE_CLASS.includes(first) ? first : '')].filter(Boolean)
        const style = `${classes.includes('gb') ? 'font-weight:bold;' : ''}${classes.includes('gi') ? 'font-style:italic;' : ''}`
        out += `<span data-group class="${classes.join(' ')}"${style ? ` style="${style}"` : ''}>${nodesHtml(node.children, depth)}</span>`
      } else if (node.t === 'cmd' && node.name === 'hfill' && !filled) {
        // The wrapper is not a chip: what is typed in it is serialised as ordinary text after the \hfill.
        out += `${chip(node.raw, '', 'hidden')}<span class="vfill">`
        filled = true
      } else out += commandHtml(node, depth)
    }
    endFill()
    return out
  }

  function commandHtml(node, depth) {
    const { name, args, raw } = node
    // Footnotes, and the citations of biblatex and GB/T 7714, are drawn by long.js.
    const special = long.command(node, depth)
    if (special !== null) return special
    const required = args.filter(arg => !arg.optional)
    const first = required[0]?.value ?? ''
    if (FORMAT[name] && required.length === 1 && args.length === 1) {
      const cls = name === 'textsc' ? ' class="sc"' : name === 'textsf' ? ' class="sf"' : name === 'paragraph' || name === 'subparagraph' ? ' class="runin"' : ''
      return `<${FORMAT[name]} data-cmd="${name}"${cls}>${inline(first, depth)}</${FORMAT[name]}>`
    }
    if (/^cite/.test(name)) return chip(raw, citeHtml(name, args), 'cite')
    if (['ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'nameref'].includes(name)) {
      const label = state.labels[first]
      // As the class prints it: IEEEtran refers to a section as "IV-A2" and to a table as "II"; a \tag may be a formula.
      const given = label?.number || '??'
      const number = label?.kind === 'section' || label?.kind === 'heading' ? state.forms.reference(given) : label?.kind === 'table' ? state.forms.table(given) : given
      const kind = { figure: 'Figure', table: 'Table', section: 'Section', equation: 'Equation', algorithm: 'Algorithm' }[label?.kind] ?? ''
      const text = /[$\\]/.test(String(number)) ? inline(String(number), depth + 1) : esc(number)
      const shown = name === 'eqref' ? `(${text})` : name === 'ref' || name === 'pageref' ? text : `${esc(kind)} ${text}`.trim()
      return chip(raw, shown, 'ref', first)
    }
    if (name === 'footnote' || name === 'thanks') { state.footnotes += 1; return chip(raw, `<sup>${state.footnotes}</sup>`, 'fn', first.replace(/\s+/g, ' ')) }
    if (name === 'url') return chip(raw, `<span class="tt">${esc(first)}</span>`, 'wrap')
    if (name === 'href') return chip(raw, inline(required[1]?.value ?? first, depth + 1), 'wrap')
    if (name === 'textcolor' || name === 'colorbox') return chip(raw, `<span style="color:${/^[a-zA-Z]+$/.test(first) ? esc(first) : 'inherit'}">${inline(required[1]?.value ?? '', depth + 1)}</span>`, 'wrap')
    if (name === 'ensuremath') return chip(raw, math(first, false), 'math')
    if (name === 'color' || name === 'label' || name === 'vspace' || name === 'hspace') return chip(raw, '', 'hidden')
    // IEEEtran's author block: the names on a line of their own, the affiliation under them.
    if (name === 'IEEEauthorblockN' || name === 'IEEEauthorblockA') return chip(raw, `${inline(first, depth + 1)}${name === 'IEEEauthorblockN' ? '<br>' : ''}`, 'wrap')
    // colortbl's commands colour a cell, a row or a column of a table (tableElement): they print nothing themselves.
    if (/^(rowcolor|cellcolor|columncolor|rowcolors|arrayrulecolor)$/.test(name)) return chip(raw, '', 'hidden')
    const macro = state.macros[name]
    if (macro && depth < 6) return chip(raw, macro.math ? math(expandMacro(macro, args), false) : inline(expandMacro(macro, args), depth + 1), 'wrap')
    if (name === 'today') return chip(raw, esc(new Date().toLocaleDateString(/^ctex/.test(state.preamble?.cls ?? '') ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' })))
    if (name in SYMBOLS) return chip(raw, esc(SYMBOLS[name]))
    if (args.length === 0) return chip(raw, '', /^[a-zA-Z@]+$/.test(name) && !['item'].includes(name) ? 'hidden' : '')
    return chip(raw, required.length ? inline(required[required.length - 1].value, depth + 1) : `\\${esc(name)}`, required.length ? 'wrap guess' : 'unk')
  }

  /* ------------------------------ editing ----------------------------- */

  /**
   * Write `text` over a source range. In suggesting mode nothing is written:
   * the change becomes a suggestion (a proposal) that is shown in place and
   * that an editor accepts or rejects.
   */
  let suggesting = false
  let openProposals = []
  let caretAfter = null     // where the caret goes once a save has drawn the page again: { file, start, offset }
  async function write(path, start, end, expected, text, from = state.texts[path]) {
    const file = fileByPath.get(path)
    // With the file's document followed (live.js), the change goes into it: the others see it at once, and the server writes it to the file.
    if (!suggesting && live?.has(path)) {
      const now = live.text(path)
      let [at, to] = [start, end]
      if (typeof from === 'string' && now !== from) [at, to] = movedRange(from, now, start, end) ?? [start, end]
      if (now.slice(at, to) !== expected) {
        const first = expected ? now.indexOf(expected) : -1
        if (first < 0 || now.indexOf(expected, first + 1) >= 0) throw new Error(L('这段内容已被他人修改，请刷新后重试', 'This block changed meanwhile, refresh and retry'))
        ;[at, to] = [first, first + expected.length]
      }
      live.replace(path, at, to, text)
      edits.record(path, at, expected, text, now)
      // As a save over the network would: the page is drawn again after whatever this was called from (a blur) is over.
      await new Promise(resolve => setTimeout(resolve, 30))
      return { ok: true, start: at, end: at + text.length }
    }
    if (!projectId) throw new Error(L('示例仅支持本地编辑', 'The sample supports local edits only'))
    if (!suggesting) {
      // The page can be behind the files (a redraw that waits, see render): the block is written where the files last read have it.
      const moved = held && typeof from === 'string' && held[path] !== from ? movedRange(from, held[path], start, end) : null
      const before = moved ? held[path] : from ?? state.texts[path]
      if (moved) [start, end] = moved
      const result = await api('POST', `/api/projects/${projectId}/files/${file.id}/splice`, { start, end, expected, text })
      // Kept for Undo: what went out and what came in, and where.
      edits.record(path, result?.start ?? start, expected, text, before)
      return result
    }
    const base = state.texts[path]
    if (base.slice(start, end) !== expected) throw new Error(L('这段内容已变化，请刷新后重试', 'This text changed meanwhile, refresh and retry'))
    return api('POST', `/api/projects/${projectId}/proposals`, { fileId: file.id, base, proposed: base.slice(0, start) + text + base.slice(end) })
  }

  /**
   * What the files hold for a block and where: as the page was drawn — or, for a block this view saved while the page
   * was not drawn again (render), as it was saved then.
   */
  const standing = range => ({ text: (range.saved?.texts ?? state.texts)[range.file], start: range.saved?.start ?? range.start, end: range.saved?.end ?? range.end })

  async function save(element, range, text) {
    const file = fileByPath.get(range.file)
    if (!file) return
    element.classList.add('saving')
    let { text: from, start, end } = standing(range)
    // A text typed into its document as it was typed is in the file already: what is written now (two paragraphs joined)
    // is written over what the document holds, from where the page has the start to where the text now ends.
    const logical = element.origin ?? element
    if (logical.live && logical.range?.file === range.file && range.end === logical.range.end) {
      liveFlush(logical)
      const where = live.where(logical.live.anchor)
      const now = live.text(range.file)
      const lead = movedRange(from, now, start, Math.min(end, logical.range.start))
      liveFinish(logical)
      if (where && lead) [from, start, end] = [now, lead[0], where.end]
    }
    let written = null
    saves += 1
    try {
      written = await write(range.file, start, end, from.slice(start, end), text, from)
      onStatus?.('')
      await onSaved?.()
    } catch (problem) {
      onStatus?.(problem.message)
      await onSaved?.()
    } finally {
      saves -= 1
    }
    // Still on the page: it was not drawn again, because another text is being typed in. This one is saved.
    if (element.isConnected) {
      element.classList.remove('saving')
      if (held && Number.isInteger(written?.start) && held[range.file]?.slice(written.start, written.end) === text) range.saved = { texts: held, start: written.start, end: written.end }
    }
    restoreCaret()
    settle()
  }

  /** After a join: the caret stands where the two paragraphs met, in the paragraph the page now shows. */
  function restoreCaret() {
    const wanted = caretAfter
    caretAfter = null
    if (!wanted || destroyed) return
    const target = [...root.querySelectorAll('.vx-r[contenteditable="true"]')].find(item => !item.origin && item.range?.file === wanted.file && item.range.start === wanted.start)
    if (!target) return
    target.focus({ preventScroll: true })
    setCaret(target, wanted.offset)
    hop(target)
    getSelection().getRangeAt(0).startContainer.parentElement?.scrollIntoView({ block: 'nearest' })
  }

  /* Caret positions are counted in characters of the element's text, so they survive moving or re-rendering nodes. */
  function caretOffset(element) {
    const selection = getSelection()
    if (!selection.rangeCount || !element.contains(selection.focusNode)) return null
    const range = document.createRange()
    range.selectNodeContents(element)
    range.setEnd(selection.focusNode, selection.focusOffset)
    return range.toString().length
  }

  function setCaret(element, offset) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let left = offset ?? Infinity
    let last = null
    for (let node; (node = walker.nextNode());) {
      last = node
      if (left <= node.nodeValue.length) { range.setStart(node, left); left = -1; break }
      left -= node.nodeValue.length
    }
    if (left >= 0) { if (last) range.setStart(last, last.nodeValue.length); else range.selectNodeContents(element) }
    range.collapse(true)
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  }

  /**
   * A paragraph that continues on the next page exists twice (see paginate):
   * each copy shows its own part. When the caret moves into the part this copy
   * hides, continue in the other copy.
   */
  function hop(element) {
    const twin = element.twin
    const selection = getSelection()
    if (!twin?.isConnected || !selection.rangeCount || !element.contains(selection.focusNode)) return
    const range = selection.getRangeAt(0)
    const rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
    if (!rect || (!rect.height && !rect.top)) return
    const box = (element.closest('.vx-cont') ?? element.closest('.vx-clip'))?.getBoundingClientRect()
    if (!box || !(rect.left >= box.right - 1 || rect.bottom <= box.top + 1 || rect.top >= box.bottom - 1)) return
    const offset = caretOffset(element)
    internal = true
    twin.focus({ preventScroll: true })
    setCaret(twin, offset)
    internal = false
    getSelection().getRangeAt(0).startContainer.parentElement?.scrollIntoView({ block: 'nearest' })
  }

  /* ------- live: what is typed into a text goes into its file's document as it is typed (live.js) ------- */

  let liveCarry = null   // where the editing of a text began, for the same text opened again on a page drawn anew (reopen)
  let remoteTimer = null

  /** The source a text being typed into stands for: its typing, or — nothing changed — what the file held when it was opened. */
  function liveWant(logical) {
    const opened = logical.live.opened
    if (logical.tagName === 'TD') { const value = logical.value(); return value === opened.trim() ? opened : value }
    const now = (logical.clean ?? (value => value))(edits.sourceOf(logical).trim())
    return now === logical.edit.before?.trim() ? opened : edits.withComments(logical.range, now)
  }

  /** A text opened for editing follows its stretch of the document, when the page shows that stretch as the document holds it. */
  function liveAttach(logical) {
    const carried = liveCarry
    liveCarry = null
    const range = logical.range
    if (!live || suggesting || !range || !live.has(range.file)) return
    const page = state.texts[range.file]
    const now = live.text(range.file)
    const at = now === page ? [range.start, range.end] : movedRange(page, now, range.start, range.end)
    if (!at || now.slice(at[0], at[1]) !== page.slice(range.start, range.end)) return
    const opened = now.slice(at[0], at[1])
    logical.live = { anchor: live.anchor(range.file, at[0], at[1]), opened, sent: opened, origin: carried?.file === range.file ? carried.origin : opened }
    liveCursor(logical)
  }

  /**
   * Mine on top of theirs: `base` is what this text last put into the document, `mine` what it holds now, `theirs` what
   * the document holds now (someone typed into the same stretch since). The part this text changed is put into theirs.
   */
  function mergeEdges(base, mine, theirs) {
    let head = 0
    while (head < base.length && head < mine.length && base.charCodeAt(head) === mine.charCodeAt(head)) head += 1
    let tail = 0
    while (tail < base.length - head && tail < mine.length - head && base.charCodeAt(base.length - 1 - tail) === mine.charCodeAt(mine.length - 1 - tail)) tail += 1
    const lead = base.slice(0, head)
    const rest = base.slice(base.length - tail)
    if (head + tail <= theirs.length && theirs.startsWith(lead) && theirs.endsWith(rest)) return theirs.slice(0, head) + mine.slice(head, mine.length - tail) + theirs.slice(theirs.length - tail)
    return mine
  }

  /** What was typed since the last call goes into the document. True when the document changed. */
  function liveFlush(logical) {
    const held_ = logical?.live
    if (!held_ || composing) return false
    const where = live.where(held_.anchor)
    if (!where) return false
    const path = logical.range.file
    const want = liveWant(logical)
    const current = live.text(path).slice(where.start, where.end)
    let next = want
    if (current !== held_.sent) {
      // Someone typed into this text since it was drawn: nothing new here leaves theirs alone (it is drawn in a moment).
      if (want === held_.sent) return false
      next = mergeEdges(held_.sent, want, current)
      scheduleRemote(0)
    }
    held_.sent = want
    if (next === current) return false
    live.replace(path, where.start, where.end, next)
    if (known) known[path] = live.text(path)
    liveCursor(logical)
    return true
  }

  /** The text is left: what it changed since it was first opened is a step for Undo. True when it changed anything. */
  function liveFinish(logical) {
    const held_ = logical?.live
    if (!held_) return false
    logical.live = null
    live.cursor(null)
    const where = live.where(held_.anchor)
    if (!where) return true
    const text = live.text(logical.range.file)
    const final = text.slice(where.start, where.end)
    if (final === held_.origin) return false
    edits.record(logical.range.file, where.start, held_.origin, final, text)
    return true
  }

  /** Escape: the text goes back to what it was when it was first opened. True when there was something to take back. */
  function liveRevert(logical) {
    const held_ = logical?.live
    if (!held_) return false
    logical.live = null
    live.cursor(null)
    const where = live.where(held_.anchor)
    if (!where || live.text(logical.range.file).slice(where.start, where.end) === held_.origin) return false
    live.replace(logical.range.file, where.start, where.end, held_.origin)
    return true
  }

  /** The length of the source of what stands in `element` in front of a point. */
  function sourceBefore(element, node, offset) {
    const lead = document.createRange()
    lead.selectNodeContents(element)
    lead.setEnd(node, offset)
    const holder = element.cloneNode(false)
    holder.append(lead.cloneContents())
    for (const mark of holder.querySelectorAll('.vx-ui')) mark.remove()
    return edits.sourceOf(holder).trimStart().length
  }
  /** Where the caret stands in the text's source. */
  function caretSource(element) {
    const selection = getSelection()
    if (!selection.rangeCount || !element.contains(selection.focusNode)) return null
    return sourceBefore(element, selection.focusNode, selection.focusOffset)
  }
  function pointAt(element, offset) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let left = offset
    let last = null
    for (let node; (node = walker.nextNode());) {
      last = node
      if (left <= node.nodeValue.length) return [node, left]
      left -= node.nodeValue.length
    }
    return last ? [last, last.nodeValue.length] : [element, 0]
  }
  /** The caret at a place of the text's source: the first place on the page whose source in front reaches it, never inside a formula or a citation. */
  function setCaretSource(element, target) {
    let low = 0
    let high = element.textContent.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (sourceBefore(element, ...pointAt(element, middle)) >= target) high = middle
      else low = middle + 1
    }
    setCaret(element, low)
    const node = getSelection().focusNode
    const chip = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.tx')
    if (chip && element.contains(chip)) {
      const range = document.createRange()
      range.setStartAfter(chip)
      range.collapse(true)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    }
  }

  /** Where this text's caret is, for the others' source editors to draw. */
  function liveCursor(logical) {
    const held_ = logical?.live
    if (!held_) return
    const copy = [logical, logical.twin].find(item => item && document.activeElement === item) ?? logical
    const lead = logical.tagName === 'TD' ? caretOffset(copy) : caretSource(copy)
    const where = live.where(held_.anchor)
    if (lead == null || !where) return
    live.cursor(logical.range.file, where.start + Math.min(lead, where.end - where.start))
  }

  /**
   * A text left (or taken back) that went into its document as it was typed: the page is drawn from the documents — a
   * moment later, not inside the blur that left it, so that whatever was clicked next has the focus by then.
   */
  function liveSaved() {
    setTimeout(() => { if (!destroyed) onSaved?.() }, 30)
  }

  /** Someone typed elsewhere: the page is drawn from the documents soon — sooner when nothing is being edited here. */
  function remote() {
    if (destroyed) return
    scheduleRemote(openEditor() ? 150 : 40)
  }
  function scheduleRemote(wait) {
    const due = Date.now() + wait
    if (remoteTimer && remoteTimer.due <= due) return
    clearTimeout(remoteTimer?.id)
    remoteTimer = {
      due,
      id: setTimeout(() => {
        remoteTimer = null
        const texts = live?.texts()
        if (texts && !destroyed) render(texts)
      }, wait),
    }
  }

  /** Re-flow the pages shortly after an edit; the caret is kept where it is in the text, and so is a selection (text just made bold stays selected). */
  function scheduleReflow() {
    clearTimeout(reflowTimer)
    reflowTimer = setTimeout(() => {
      if (destroyed) return
      const selection = getSelection()
      const active = root.contains(document.activeElement) && document.activeElement.isContentEditable ? document.activeElement : null
      if (active && (active.origin ?? active).live) liveFlush(active.origin ?? active)
      let from = null
      if (active && !composing && selection.rangeCount && !selection.isCollapsed && active.contains(selection.anchorNode) && active.contains(selection.focusNode)) {
        const lead = document.createRange()
        lead.selectNodeContents(active)
        lead.setEnd(selection.anchorNode, selection.anchorOffset)
        from = lead.toString().length
      }
      paginate()
      const now = document.activeElement
      if (from === null || !now?.isContentEditable || !root.contains(now) || !getSelection().rangeCount) return
      // paginate() put the caret back at the selection's moving end: stretch it to the other end again.
      const point = (() => {
        const walker = document.createTreeWalker(now, NodeFilter.SHOW_TEXT)
        let left = from
        for (let node; (node = walker.nextNode());) {
          if (left <= node.nodeValue.length) return [node, left]
          left -= node.nodeValue.length
        }
        return null
      })()
      if (!point) return
      const focus = getSelection()
      focus.setBaseAndExtent(point[0], point[1], focus.focusNode, focus.focusOffset)
      if (!now.raw) showFormatBar(now)
    }, 140)
  }

  function commit(element) {
    const edit = element.edit
    if (!edit || edit.before === null) return
    // Typed into the document as it was typed: nothing is left to save; the page is drawn from the documents.
    const logical = element.origin ?? element
    if (logical.live) {
      liveFlush(logical)
      edit.before = null
      edits.end(element)
      element.onDone?.()
      // Nothing changed: the page stays as it is (a page that waited is drawn).
      if (liveFinish(logical)) liveSaved()
      else settleSoon()
      return
    }
    const before = edit.before
    edit.before = null
    const after = (element.clean ?? (value => value))(edits.sourceOf(element).trim())
    edits.end(element)
    element.onDone?.()
    // Started from one's own suggestion: what was typed joins it (nothing typed: the page shows the file and its marks again).
    const suggested = edit.suggested
    edit.suggested = null
    if (suggested) {
      if (after !== before.trim()) {
        saves += 1
        edits.saveSuggested(element, suggested, after).finally(() => { saves -= 1; if (element.isConnected) element.classList.remove('saving'); settle() })
      } else {
        element.innerHTML = edit.html ?? element.innerHTML
        if (element.twin?.isConnected) element.twin.innerHTML = element.innerHTML
        ;(element.origin ?? element).classList.remove('vx-own')
        scheduleReflow()
        settleSoon()
      }
      return
    }
    // Comments of the source are not on the page: they are put back where they stood.
    if (after !== before.trim()) save(element, element.range, edits.withComments(element.range, after))
    else settleSoon()
  }

  /* ----------------- typing LaTeX on the page: formatting, \ref, \cite ----------------- */

  /** The text node and offset of a collapsed caret that sits in plain text of `element` (not inside a chip). */
  function typedAt(element) {
    const selection = getSelection()
    if (!selection.rangeCount || !selection.isCollapsed) return null
    const node = selection.focusNode
    if (node?.nodeType !== 3 || !element.contains(node) || node.parentElement.closest('.tx')) return null
    return { node, offset: selection.focusOffset, before: node.nodeValue.slice(0, selection.focusOffset) }
  }

  /**
   * When a command or inline formula has just been closed — \textit{…}, ~\ref{…},
   * \cite{…}, $…$ — replace the typed source with its rendering, exactly as the
   * same source would look after a reload.
   */
  function renderTyped(element, closer) {
    const at = typedAt(element)
    if (!at || !at.before.endsWith(closer)) return false
    const text = at.before
    let start = -1
    if (closer === '$') {
      start = text.lastIndexOf('$', text.length - 2)
      if (start < 0 || text[start - 1] === '\\' || !text.slice(start + 1, -1).trim() || /^\s|\s$/.test(text.slice(start + 1, -1))) return false
    } else {
      let index = text.length - 1
      // Walk back over {…} and […] groups to the command name.
      for (;;) {
        const close = text[index]
        if (close !== '}' && close !== ']') break
        const open = close === '}' ? '{' : '['
        let depth = 0
        let cursor = index
        for (; cursor >= 0; cursor -= 1) {
          if (text[cursor] === close && text[cursor - 1] !== '\\') depth += 1
          else if (text[cursor] === open && text[cursor - 1] !== '\\' && --depth === 0) break
        }
        if (cursor < 0) return false
        index = cursor - 1
      }
      const name = text.slice(0, index + 1).match(/\\[a-zA-Z]+\*?$/)
      if (!name) return false
      start = name.index
    }
    while (start > 0 && (text[start - 1] === '~' || text[start - 1] === ' ')) start -= 1
    const raw = text.slice(start).replace(/ /g, '~')
    const holder = make('span', '', inline(raw))
    if (!holder.childNodes.length) return false
    const range = document.createRange()
    range.setStart(at.node, start)
    range.setEnd(at.node, at.offset)
    range.deleteContents()
    const nodes = [...holder.childNodes]
    // A zero-width space after the rendering keeps what is typed next outside of it (dropped when saving).
    const tail = document.createTextNode('\u200b')
    range.insertNode(tail)
    for (const node of nodes) tail.before(node)
    const selection = getSelection()
    const caret = document.createRange()
    caret.setStart(tail, 1)
    caret.collapse(true)
    selection.removeAllRanges()
    selection.addRange(caret)
    return true
  }

  let suggest = null
  function closeSuggest() { suggest?.box.remove(); suggest = null }

  /** Offer labels after \ref{ and bibliography keys after \cite{. */
  function updateSuggest(element) {
    const at = typedAt(element)
    const ref = at?.before.match(/\\(?:ref|eqref|autoref|cref|Cref|pageref)\{([^{}]*)$/)
    const cite = ref ? null : at?.before.match(/\\(?:[cC]ite[a-zA-Z]*|[pP]arencites?|[tT]extcites?|[fF]ootcites?|[aA]utocites?|[sS]martcites?|[sS]upercites?|fullcite|footfullcite|nocite)\*?(?:\[[^\]]*\])*\{(?:[^{},]*,\s*)*([^{},]*)$/)
    if (!ref && !cite) { closeSuggest(); return }
    const prefix = (ref ?? cite)[1]
    const needle = prefix.toLowerCase()
    const items = ref
      ? Object.entries(state.labels).filter(([key]) => key.toLowerCase().includes(needle)).map(([key, label]) => ({ key, note: `${label.kind ?? ''} ${label.number ?? ''}`.trim() }))
      : Object.entries(state.bib).filter(([key, entry]) => `${key} ${entry.authorText} ${entry.title}`.toLowerCase().includes(needle)).map(([key, entry]) => ({ key, note: `${entry.authorText} ${entry.year} — ${entry.title}` }))
    items.sort((a, b) => (b.key.toLowerCase().startsWith(needle) - a.key.toLowerCase().startsWith(needle)) || a.key.localeCompare(b.key))
    if (!items.length) { closeSuggest(); return }
    const box = suggest?.box ?? make('div', 'vx-suggest')
    if (!box.isConnected) document.body.append(box)
    const rect = getSelection().getRangeAt(0).getClientRects()[0] ?? element.getBoundingClientRect()
    box.style.cssText = `left:${Math.max(8, Math.min(rect.left, innerWidth - 440))}px;top:${Math.min(rect.bottom + 4, innerHeight - 220)}px`
    suggest = { box, element, prefix, items: items.slice(0, 8), index: 0 }
    const draw = () => {
      box.replaceChildren(...suggest.items.map((item, index) => {
        const row = make('div', index === suggest.index ? 'on' : '', `<b>${esc(item.key)}</b><span>${esc(item.note.slice(0, 90))}</span>`)
        row.addEventListener('mousedown', event => { event.preventDefault(); pickSuggest(index) })
        return row
      }))
    }
    suggest.draw = draw
    draw()
  }

  function pickSuggest(index) {
    const current = suggest
    const at = current && typedAt(current.element)
    closeSuggest()
    if (!at) return
    const { node, offset } = at
    const chosen = current.items[index].key
    node.nodeValue = `${node.nodeValue.slice(0, offset - current.prefix.length)}${chosen}}${node.nodeValue.slice(offset).replace(/^\}/, '')}`
    const caret = document.createRange()
    caret.setStart(node, offset - current.prefix.length + chosen.length + 1)
    caret.collapse(true)
    getSelection().removeAllRanges()
    getSelection().addRange(caret)
    if (!current.element.raw) renderTyped(current.element, '}')
    current.element.dispatchEvent(new Event('input'))
  }

  function suggestKey(event) {
    if (!suggest) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      suggest.index = (suggest.index + (event.key === 'ArrowDown' ? 1 : -1) + suggest.items.length) % suggest.items.length
      suggest.draw()
    } else if (event.key === 'Enter' || event.key === 'Tab') pickSuggest(suggest.index)
    else if (event.key === 'Escape') closeSuggest()
    else return false
    event.preventDefault()
    return true
  }

  /** Wrap the selection in a formatting command (\textbf, \textit, \texttt, …). */
  function wrapSelection(element, command) {
    const selection = getSelection()
    if (!selection.rangeCount || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!element.contains(range.commonAncestorContainer)) return
    const wrapper = document.createElement(FORMAT[command] ?? 'span')
    wrapper.dataset.cmd = command
    if (command === 'textsc') wrapper.className = 'sc'
    wrapper.append(range.extractContents())
    range.insertNode(wrapper)
    selection.removeAllRanges()
    const after = document.createRange()
    after.selectNodeContents(wrapper)
    selection.addRange(after)
    element.dispatchEvent(new Event('input'))
  }

  /** Start a citation or cross-reference at the caret; the key list opens right away. */
  function insertCommand(element, command) {
    const selection = getSelection()
    if (!selection.rangeCount || !element.contains(selection.focusNode)) return
    selection.collapseToEnd()
    const range = selection.getRangeAt(0)
    const previous = range.startContainer.nodeType === 3 ? range.startContainer.nodeValue.slice(0, range.startOffset) : ''
    const node = document.createTextNode(`${/[\s~ ]$/.test(previous) || !previous ? '' : '~'}\\${command}{`)
    range.insertNode(node)
    range.setStart(node, node.nodeValue.length)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    updateSuggest(element)
  }

  /* ----------------- a citation from outside the page (the References panel) ----------------- */

  // A citation waiting for its place: asked for when no block had the caret, put down by the next click into one.
  let pendingCitation = null
  const stopPlacing = () => { pendingCitation = null; root.classList.remove('vx-placing') }

  /** Put a citation's source at the caret of a block, drawn as the same source is after a reload; false when the caret is not in it. */
  function placeCitation(element, source) {
    const selection = getSelection()
    if (!selection.rangeCount || !element.contains(selection.focusNode)) return false
    selection.collapseToEnd()
    const range = selection.getRangeAt(0)
    // A caret inside a formula, a citation or another drawn piece of source: the citation goes after it.
    const holder = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer
    const chip = holder?.closest?.('.tx')
    if (chip && element.contains(chip)) { range.setStartAfter(chip); range.collapse(true) }
    // What stands before the caret decides the tie: after a word or a drawn piece, "~\cite"; after a space or at the start, none.
    // (The caret can sit between nodes, and a zero-width space follows whatever was drawn while typing.)
    let previous = range.startContainer.nodeType === 3 ? range.startContainer.nodeValue.slice(0, range.startOffset).replace(/\u200b+$/, '') : ''
    for (let prior = range.startContainer.nodeType === 3 ? range.startContainer.previousSibling : range.startContainer.childNodes[range.startOffset - 1]; !previous && prior; prior = prior.previousSibling) {
      previous = prior.nodeType === 3 ? prior.nodeValue.replace(/\u200b+$/, '') : prior.classList?.contains('tie') ? '~' : prior.nodeType === 1 ? 'x' : ''
    }
    const node = document.createTextNode(`${/[\s~\u00a0]$/.test(previous) || !previous ? '' : '~'}${source}`)
    range.insertNode(node)
    range.setStart(node, node.nodeValue.length)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    // A table cell is edited as source: there the command stays as typed.
    if (element.tagName !== 'TD') renderTyped(element, '}')
    element.dispatchEvent(new InputEvent('input', { bubbles: true }))
    return true
  }
  root.addEventListener('mouseup', event => {
    const element = pendingCitation ? event.target.closest?.('[contenteditable="true"]') : null
    if (!element) return
    const source = pendingCitation
    // Once the click has put the caret where it points.
    setTimeout(() => { if (pendingCitation === source && placeCitation(element, source)) stopPlacing() }, 0)
  })
  const placingKey = event => { if (event.key === 'Escape' && pendingCitation) stopPlacing() }
  if (!host.inert) document.addEventListener('keydown', placingKey)

  const formatBar = document.createElement('div')
  formatBar.className = 'vx-fmt vx-selection'

  function copyButton() {
    const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘C' : 'Ctrl+C'
    const label = `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/></svg>${L('复制', 'Copy')}`
    const item = make('button', 'vx-copy', label)
    item.type = 'button'
    item.title = `${L('复制选中的文字', 'Copy selected text')} (${shortcut})`
    item.setAttribute('aria-live', 'polite')
    // 保留编辑焦点和原选区，复制可见文字，避免带入 LaTeX 命令。
    item.addEventListener('mousedown', event => event.preventDefault())
    let reset
    item.addEventListener('click', async () => {
      const selection = getSelection()
      const text = selection.toString()
      if (!text || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
        else if (!document.execCommand('copy')) throw new Error()
        item.textContent = L('已复制', 'Copied')
      } catch {
        item.textContent = shortcut
      }
      clearTimeout(reset)
      reset = setTimeout(() => { item.innerHTML = label }, 1600)
    })
    return item
  }

  function showFormatBar(element) {
    const selection = getSelection()
    if (selection.isCollapsed) onSelection?.(null)
    // Nothing is selected any more: a page that waited for the selection is drawn (render).
    if (selection.isCollapsed) settleSoon()
    const formats = Boolean(canEdit && element && selection.rangeCount && !selection.isCollapsed && element.contains(selection.anchorNode) && element.contains(selection.focusNode))
    // Comment / ask-the-agent on any selection that maps to source, also where nothing is editable.
    const extra = projectId && selection.rangeCount && !selection.isCollapsed ? marks.barButtons() : []
    if (!formats && !extra.length) { formatBar.remove(); return }
    const rect = selection.getRangeAt(0).getBoundingClientRect()
    if (!rect.width) { formatBar.remove(); return }
    const button = (html, title, action) => {
      const item = make('button', '', html)
      item.type = 'button'
      item.title = title
      item.addEventListener('mousedown', event => { event.preventDefault(); action(); if (!/cite|ref/.test(title)) showFormatBar(element); else formatBar.remove() })
      return item
    }
    formatBar.replaceChildren(copyButton(), ...(!formats ? extra : [
      make('span', 'sep'),
      button('<b>B</b>', '\\textbf  (⌘B)', () => wrapSelection(element, 'textbf')),
      button('<i>I</i>', '\\textit  (⌘I)', () => wrapSelection(element, 'textit')),
      button('<em>em</em>', '\\emph', () => wrapSelection(element, 'emph')),
      button('<code>tt</code>', '\\texttt', () => wrapSelection(element, 'texttt')),
      button('<span style="font-variant:small-caps">Sc</span>', '\\textsc', () => wrapSelection(element, 'textsc')),
      // Shown when the selection carries formatting: bold, italic, typewriter, small caps, underline, a size or a colour.
      ...(edits.hasFormatting(element) ? [Object.assign(button(`<s>T</s>${L('清除', 'Clear')}`, L('清除所选文字的格式', 'Remove the formatting of the selection'), () => edits.clearFormatting(element)), { className: 'clear' })] : []),
      button('~\\cite', L('在选区后插入引用 \\cite', 'Insert a \\cite after the selection'), () => insertCommand(element, 'cite')),
      button('~\\ref', L('在选区后插入交叉引用 \\ref', 'Insert a \\ref after the selection'), () => insertCommand(element, 'ref')),
      ...extra,
    ]))
    document.body.append(formatBar)
    formatBar.style.cssText = `left:${Math.max(8, Math.min(rect.left, innerWidth - formatBar.offsetWidth - 10))}px;top:${Math.max(8, rect.top - formatBar.offsetHeight - 6)}px`
  }
  // Text that is not an editor (a viewer's page, the read-only half of a split list) can still be commented on.
  const onRootMouseUp = event => {
    if (event.target.closest?.('[contenteditable="true"]')) return
    setTimeout(() => { if (getSelection().isCollapsed) { formatBar.remove(); onSelection?.(null) } else showFormatBar(null) }, 0)
  }
  root.addEventListener('mouseup', onRootMouseUp)

  /** A small in-place editor for the source of one chip (formula, citation, reference, macro). */
  function chipEditor(target, done) {
    const box = make('textarea', 'vx-pop')
    box.value = target.dataset.tex
    box.rows = Math.min(6, Math.max(1, Math.ceil(box.value.length / 48)))
    const rect = target.getBoundingClientRect()
    box.style.cssText = `left:${Math.max(8, Math.min(rect.left, innerWidth - 380))}px;top:${Math.min(rect.bottom + 4, innerHeight - 120)}px`
    document.body.append(box)
    let closed = false
    const close = apply => {
      if (closed) return
      closed = true
      const value = box.value.trim()
      box.remove()
      // Told either way: the text around the chip is saved when the small editor closes, changed or not.
      done(apply && value && value !== target.dataset.tex ? value : null)
    }
    box.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); close(true) }
      else if (event.key === 'Escape') close(false)
    })
    box.addEventListener('blur', () => close(true))
    box.focus()
    box.select()
  }

  /**
   * Make `element` an in-place editor for a source range. Typing re-flows the
   * pages live; nothing is written until the edit is committed (leaving the
   * element, or ⌘/Ctrl+Enter), and Escape restores the text. `options.enter`
   * says what Enter starts there: a new paragraph ('par') or a new list item
   * ('item'); where neither can stand (a heading, a caption) Enter commits.
   */
  function editable(element, range, options = {}) {
    // The second half of a paragraph that continues on the next page is the same editor.
    if (element.origin?.editOptions) options = element.origin.editOptions
    element.editOptions = options
    element.range = range
    element.classList.add('vx-r')
    long.bindNotes(element, range)
    if (!canEdit || previewing) return
    element.contentEditable = 'true'
    element.spellcheck = true
    element.edit ??= { before: null, html: null }
    element.onDone = options.onDone
    element.clean = options.clean
    const clean = value => (element.clean ?? (text => text))(value)
    element.dirty = () => element.edit.before !== null && clean(edits.sourceOf(element).trim()) !== element.edit.before.trim()
    // Open from the click into it to its save or Escape; `leave` closes it as it is, for a page that is about to be drawn again (render).
    element.opened = () => element.edit.before !== null
    element.leave = () => { element.edit.before = null; element.edit.suggested = null; edits.end(element); element.onDone?.() }
    const mirror = () => { if (element.twin?.isConnected) element.twin.innerHTML = element.innerHTML }
    element.addEventListener('focus', () => {
      if (internal || element.edit.before !== null) return
      element.edit.html = element.innerHTML
      // One's own suggestion on this text is what gets edited (suggesting mode); Escape puts the page back as it was.
      // A click on a mark opens its card (accept, reject): the page stays as it is for that.
      if (suggesting && !element.onMark && edits.openSuggested(element)) { mirror(); scheduleReflow() }
      element.edit.before = clean(serialize(element).trim())
      edits.begin(element)
      onFocusBlock?.({ file: range.file, line: range.line, text: state.texts[range.file]?.slice(range.start, range.end) ?? '' })
      if (!element.edit.suggested) liveAttach(element.origin ?? element)
    })
    element.addEventListener('keydown', event => {
      // An Enter that confirms an input method's candidate is not a key of ours (WebKit reports it after the composition has ended, with keyCode 229).
      if (event.isComposing || event.keyCode === 229) return
      if (suggestKey(event)) return
      const mod = (event.metaKey || event.ctrlKey) && !event.altKey
      if (mod && (event.key === 'b' || event.key === 'i')) { event.preventDefault(); wrapSelection(element, event.key === 'b' ? 'textbf' : 'textit'); return }
      if (event.key === 'Enter') {
        event.preventDefault()
        // ⌘/Ctrl+Enter saves and leaves the text (it does not also start a compile); Enter alone starts a paragraph or an item where one can stand.
        if (mod) { event.stopPropagation(); element.blur() }
        else if (options.enter) edits.insertBreak(element, options.enter)
        else element.blur()
      } else if (event.key === 'Backspace' && !mod && edits.backspace(element, options.enter)) event.preventDefault()
      else if (event.key === 'Escape') {
        if (liveRevert(element.origin ?? element)) liveSaved()
        element.innerHTML = element.edit.html ?? element.innerHTML
        mirror()
        element.edit.before = null
        element.edit.suggested = null
        ;(element.origin ?? element).classList.remove('vx-own')
        edits.end(element)
        element.onDone?.()
        element.blur()
        scheduleReflow()
        settleSoon()
      } else if (event.key === 'Tab' && options.next) {
        const next = options.next(event.shiftKey)
        if (!next) return
        event.preventDefault()
        // The save re-renders the view: remember which cell to land in.
        const delta = serialize(element).trim().length - (range.end - range.start)
        focusAfter = { file: next.range.file, start: next.range.start + (next.range.start > range.start ? delta : 0) }
        element.blur()
        if (!root.querySelector('.saving')) { focusAfter = null; next.focus(); setCaret(next, Infinity) }
      } else options.onKey?.(event)
    })
    element.addEventListener('compositionstart', () => { composing = true })
    element.addEventListener('compositionend', () => { composing = false; mirror(); edits.note(element); liveFlush(element.origin ?? element); if (held) scheduleRemote(0); scheduleReflow() })
    element.addEventListener('input', event => {
      if (!composing) {
        if (event.data === '}' || event.data === '$') renderTyped(element, event.data)
        updateSuggest(element)
      }
      mirror()
      // A step for Undo (not while an input method is composing: its candidates are not steps).
      if (!composing) { edits.note(element, event); liveFlush(element.origin ?? element); scheduleReflow() }
    })
    element.addEventListener('keyup', event => { if (/^(Arrow|Home|End|Page)/.test(event.key)) hop(element); showFormatBar(element) })
    element.addEventListener('mouseup', () => setTimeout(() => showFormatBar(element), 0))
    // Suggesting: a click on a painted change or comment is for its card, any other click is for editing (one's own suggestion is then edited further).
    element.addEventListener('mousedown', event => { element.onMark = suggesting && element.edit.before === null && Boolean(event.target.closest?.('.vx-ins, [data-hunk]') || marks.hitAt(event.clientX, event.clientY)) })
    element.addEventListener('click', () => {
      if (!element.onMark) return
      element.onMark = false
      // The text was not opened for editing: leave it, so that nothing is typed into the file's wording by accident.
      if (document.activeElement === element && !element.dirty()) element.blur()
    })
    element.addEventListener('paste', event => {
      event.preventDefault()
      document.execCommand('insertText', false, (event.clipboardData.getData('text/plain') ?? '').replace(/\s*\n\s*/g, ' '))
    })
    element.addEventListener('blur', () => {
      if (internal) return
      closeSuggest()
      formatBar.remove()
      // Moving between the two copies of a split paragraph is not leaving it; nor is editing the source of a formula or citation in it.
      setTimeout(() => { if (!internal && !element.chipping && document.activeElement !== element.twin && document.activeElement !== element) commit(element) }, 0)
    })
    element.addEventListener('dblclick', event => {
      const target = event.target.closest('.tx')
      if (!target || !element.contains(target) || target.classList.contains('vx-brk')) return
      event.preventDefault()
      // The small editor takes the focus, but the text is not left yet: it is saved once, with the chip's new source, when that editor closes.
      element.edit.before ??= clean(serialize(element).trim())
      element.chipping = true
      chipEditor(target, next => {
        element.chipping = false
        if (next !== null) target.dataset.tex = next
        commit(element)
      })
    })
  }

  /* ------------------------------- assets ----------------------------- */

  function schedulePaginate() {
    clearTimeout(repaginateTimer)
    repaginateTimer = setTimeout(() => { if (!destroyed) paginate() }, 120)
  }

  async function pdfImage(url, key) {
    if (!assetCache.has(key)) {
      assetCache.set(key, (async () => {
        const task = pdfSource(url)
        try {
          const page = await (await task.promise).getPage(1)
          const base = page.getViewport({ scale: 1 })
          const scale = Math.min(4, Math.max(2, 1800 / base.width))
          const viewport = page.getViewport({ scale })
          const canvas = document.createElement('canvas')
          canvas.width = viewport.width
          canvas.height = viewport.height
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
          return { src: canvas.toDataURL('image/png'), width: base.width, height: base.height }
        } finally { task.destroy() }
      })())
    }
    return assetCache.get(key)
  }

  function bitmapImage(url) {
    if (!assetCache.has(url)) {
      assetCache.set(url, new Promise((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve({ src: url, width: image.naturalWidth * 0.75, height: image.naturalHeight * 0.75 })
        image.onerror = reject
        image.src = url
      }))
    }
    return assetCache.get(url)
  }

  /** Fill `holder` with an image once loaded; `width(natural)` gives the display width in pt. */
  function place(holder, promise, width) {
    promise.then(image => {
      const shown = width(image)
      const element = document.createElement('img')
      element.src = image.src
      element.style.width = `${shown}pt`
      element.style.height = `${shown * image.height / image.width}pt`
      element.draggable = false
      holder.classList.remove('pending')
      holder.replaceChildren(element, ...(holder.swap ? [holder.swap] : []))
      schedulePaginate()
    }).catch(() => { holder.classList.remove('pending'); holder.textContent = holder.dataset.fallback ?? ''; if (holder.swap) holder.append(holder.swap); schedulePaginate() })
  }

  function findAsset(name, from) {
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : ''
    for (const base of [name, dir + name]) {
      for (const extension of ['', '.pdf', '.png', '.jpg', '.jpeg', '.PNG', '.JPG']) {
        const file = fileByPath.get(base + extension)
        if (file && file.type !== 'text') return file
      }
    }
    return null
  }

  function graphic(options, name, block, available, boxed = false) {
    const holder = graphicHolder(options, name, block, available, boxed)
    if (projectId && canEdit && !previewing && block.range) {
      holder.style.position = 'relative'
      const swap = make('button', 'vx-swap vx-ui', L('换图', 'Replace image'))
      swap.type = 'button'
      swap.contentEditable = 'false'
      swap.addEventListener('click', event => { event.stopPropagation(); replaceImage(block, name.trim()) })
      holder.swap = swap
      holder.append(swap)
    }
    return holder
  }

  function graphicHolder(options, name, block, available, boxed = false) {
    const holder = document.createElement('span')
    holder.className = 'vsnip pending'
    holder.style.display = 'inline-flex'
    holder.dataset.fallback = name
    const file = findAsset(name.trim(), block.file)
    const fraction = options.match(/width\s*=\s*(\d*\.?\d*)\s*\\(linewidth|columnwidth|textwidth|hsize)/)
    const fixed = options.match(/width\s*=\s*(\d*\.?\d+\s*(?:pt|in|cm|mm|em|bp))/)
    const scale = options.match(/scale\s*=\s*(\d*\.?\d+)/)
    // Inside a panel (sub-figure, minipage) every one of these lengths is the panel's width, as in TeX.
    const reference = boxed ? { linewidth: available, hsize: available, columnwidth: available, textwidth: available } : { linewidth: available, hsize: available, columnwidth: Math.min(available, state.layout.columnWidth), textwidth: state.layout.text[0] }
    const width = image => Math.min(available, fraction ? (Number(fraction[1]) || 1) * reference[fraction[2]] : fixed ? dimension(fixed[1], state.layout.size) : image.width * (scale ? Number(scale[1]) : 1))
    if (!projectId || !file) { holder.classList.remove('pending'); holder.textContent = `[${name}]`; return holder }
    const url = `/api/projects/${projectId}/files/${file.id}/raw`
    holder.style.width = `${fraction ? (Number(fraction[1]) || 1) * reference[fraction[2]] : Math.min(available, 160)}pt`
    if (file.type === 'application/pdf') place(holder, pdfImage(url, `${file.id}:${file.size}:${file.updated}`), image => { holder.style.width = ''; return width(image) })
    else if (file.type.startsWith('image/')) place(holder, bitmapImage(url), image => { holder.style.width = ''; return width(image) })
    else { holder.classList.remove('pending'); holder.textContent = `[${name}]` }
    return holder
  }

  /** What the browser can draw by itself (see native.js); the rest needs the desktop app's TeX. */
  const native = createNative({
    inline: source => inline(source),
    table: source => tableElement(source, null),
    graphic: (options, name, block, available, boxed) => graphic(options, name, block, available, boxed),
    texts: () => state.texts,
    layout: () => state.layout,
    fontFamily: () => FONTS[state.layout.font] ?? FONTS.times,
    preamble: () => state.preamble,
  })

  /** An algorithm float drawn in the browser: ruled box, "Algorithm n" and its caption (editable), numbered lines. */
  function algorithmElement(block) {
    const lines = native.algorithmic(stripComments(block.source))
    if (!lines) return null
    // algorithm.sty rules the float and heads it "Algorithm 1 Title"; algorithm2e writes "Algorithm 1: Title" — on top between
    // rules when it is asked for `ruled`, under the lines and without a frame otherwise (its default), or in a box.
    const a2e = lines.dataset.package === 'algorithm2e'
    const frame = a2e ? lines.dataset.frame : 'ruled'
    const box = make('div', `valg${frame === 'ruled' ? '' : ` ${frame}`}`)
    const head = make('div', 'valg-head', algorithmHead(block.number, a2e))
    if (block.caption) {
      const text = make('span', '', inline(block.caption.source))
      head.append(text)
      editable(text, { file: block.file, line: block.line, start: block.caption.start, end: block.caption.end })
    }
    if (frame === 'ruled') box.append(head, lines)
    else box.append(lines, head)
    if (lines.fidelity) { box.fidelity = lines.fidelity; box.why = lines.why }
    return box
  }

  /** The fragment drawn without TeX, or null. */
  function nativeElement(tex, available, block) {
    if (block?.type === 'algorithm') return algorithmElement(block)
    return native.fragment(tex, available, block)
  }

  /** Shown when a fragment can be drawn neither here nor (yet) by the desktop app: a tidy card with the start of its source. */
  function needsDesktop(tex, problem) {
    const card = make('div', 'vneed')
    const name = tex.match(/\\begin\{([a-zA-Z*]+)\}/)?.[1]
    card.append(make('div', 'why', esc(problem && !problem.noTex ? L(`${name ?? 'LaTeX'}：编译失败，显示源码`, `${name ?? 'LaTeX'}: could not be compiled — showing its source`) : L(`${name ?? 'LaTeX'}：这段内容需要 TeX 编译才能显示成图（桌面版，或启用了片段渲染的服务器）`, `${name ?? 'LaTeX'}: this needs TeX to become a picture (the desktop app, or a server with fragment rendering); its source is shown`))))
    const pre = document.createElement('pre')
    pre.textContent = tex.trim().slice(0, 900)
    pre.title = String(problem?.message ?? problem ?? '')
    card.append(pre)
    return card
  }

  /**
   * A fragment that is not text: compiled by the desktop app with the project's
   * preamble (exact), drawn by the browser itself when there is no desktop app
   * or the compile fails, and otherwise shown as a card with its source.
   */
  function snippet(tex, available, block) {
    const holder = document.createElement('div')
    holder.className = 'vsnip'
    const drawn = nativeElement(tex, available, block)
    // 'exact': the browser's drawing matches TeX's closely; 'approx': recognisably the same picture, but TeX's will differ.
    const fidelity = drawn ? drawn.fidelity ?? 'exact' : null
    holder.dataset.fidelity = fidelity ?? 'none'
    // What a render of this fragment is asked with (also read by the comparison scripts in e2e/scratch).
    holder.snippet = { tex, width: available, font: state.layout.font, textWidth: state.layout.text[0], columnWidth: state.layout.columnWidth }
    if (drawn?.why?.length) holder.dataset.why = drawn.why.join('; ')
    if (drawn) {
      holder.classList.add('native')
      holder.classList.toggle('approx', fidelity === 'approx')
      holder.append(drawn)
    } else {
      holder.classList.add('pending')
      holder.textContent = '…'
    }
    if (!projectId) return drawn ? holder : needsDesktop(tex)
    // TeX is asked only for what the browser cannot draw faithfully. In the desktop app it is local and free, so it always runs.
    if (!hasDesktop && fidelity === 'exact') return holder
    const key = `snip:${projectId}:${available.toFixed(0)}:${tex}`
    const start = () => {
      if (!assetCache.has(key)) {
        assetCache.set(key, renderSnippet(projectId, holder.snippet).then(result => {
          if (!result.ok) throw new Error(result.error)
          return pdfImage(result.url, `snippet:${projectId}:${result.id}`)
        }))
      }
      return assetCache.get(key)
    }
    // A live preview changes with every keystroke: a server render waits until typing pauses, and is skipped if the preview has moved on.
    const job = previewing && !hasDesktop && !assetCache.has(key)
      ? new Promise(resolve => setTimeout(resolve, 900)).then(() => holder.isConnected ? start() : Promise.reject(Object.assign(new Error('superseded'), { superseded: true })))
      : start()
    job.then(image => {
      const element = document.createElement('img')
      const shown = Math.min(available, image.width)
      element.src = image.src
      element.style.width = `${shown}pt`
      element.style.height = `${shown * image.height / image.width}pt`
      holder.classList.remove('pending', 'native', 'approx')
      holder.dataset.rendered = 'tex'
      holder.replaceChildren(element)
      schedulePaginate()
    }).catch(problem => {
      if (problem?.superseded) return
      holder.dataset.rendered = problem?.noTex ? 'no-tex' : 'failed'
      if (drawn) { holder.title = problem?.noTex ? '' : String(problem?.message ?? problem).slice(0, 300); return }
      holder.classList.remove('pending')
      holder.classList.add('native')
      holder.replaceChildren(needsDesktop(tex, problem))
      schedulePaginate()
    })
    return holder
  }

  /* ------------------------------- blocks ----------------------------- */

  const make = (tag, className, html) => {
    const element = document.createElement(tag)
    if (className) element.className = className
    if (html !== undefined) element.innerHTML = html
    return element
  }
  const sizeOf = name => `${state.layout.sizes[name] ?? state.layout.size}pt`

  function captionElement(block, label, above) {
    if (!block.caption) return null
    const caption = make('figcaption', `vcap${above ? ' above' : ''}`)
    const text = make('span', '', inline(block.caption.source))
    // IEEEtran: "TABLE II" over the title in small capitals, and "Fig. 3." in front of a figure's; LNCS writes "Fig. 3." too.
    const short = state.layout.name === 'IEEE' || state.layout.name === 'LNCS'
    if (state.forms.ieee && block.type === 'table') {
      caption.classList.add('ieeetab')
      caption.append(make('span', 'head', `TABLE ${esc(state.forms.table(block.number))}`), text)
    } else caption.append(make('span', '', captionHead({ type: block.type, label, number: block.number, short, named: Boolean(state.preamble.names?.figure) })), text)
    editable(text, { file: block.file, line: block.line, start: block.caption.start, end: block.caption.end })
    if (block.caption.source.length < 70) caption.classList.add('short')
    return caption
  }

  /**
   * A displayed formula as page elements. Its lines carry the numbers the document model gave them (shared/texdoc.js):
   * one per line in `align` and `gather`, (2a), (2b) inside `subequations`, the `\tag` where there is one. A display
   * with `\intertext` is cut there: the words stand between its parts, as a line of text.
   */
  function equationElements(block) {
    const inner = text => text.replace(/\\(begin|end)\{[a-zA-Z*]+\}/g, match => /aligned|alignedat|gathered|cases|matrix|array|split|subarray/.test(match) ? match : '')
    const whole = inner(block.source).replace(/^\s*(\\\[|\$\$)/, '').replace(/(\\\]|\$\$)\s*$/, '')
    const rows = block.rows ?? [{ tex: whole, words: [], number: block.number ?? null }]
    const multi = /^(align|flalign|alignat|eqnarray|gather)$/.test(block.env)
    const label = row => row.tag ? (row.bare ? inline(String(row.number)) : `(${inline(String(row.number))})`) : `(${esc(row.number)})`
    const element = (body, number) => {
      const made = make('div', 'veq')
      made.append(make('div', 'body', body))
      if (number) made.append(make('span', 'num', number))
      made.title = block.source
      return made
    }
    if (!multi) {
      // One equation, however many lines it is written on (multline, split): one number.
      const row = rows[0]
      let body = block.rows ? inner(stripTag(row.tex)) : whole
      if (block.env === 'multline') body = `\\begin{gathered}${body}\\end{gathered}`
      return [...row.words.map(words => make('p', 'vp noindent vintertext', inline(words))), element(math(body, true), row.number !== null && row.number !== undefined && row.number !== '' ? label(row) : '')]
    }
    // Lines between two \intertext passages are one display; each line with its own number at the right.
    const out = []
    let part = []
    const close = () => {
      if (!part.length) return
      const numbered = part.some(row => row.number !== null)
      const lines = part.map(row => {
        let tex = stripTag(row.tex).replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(nonumber|notag)(?![a-zA-Z])/g, '')
        if (block.env === 'eqnarray') tex = tex.replace(/&\s*([^&\\]{0,12}?)\s*&/g, '&$1')
        // KaTeX sets the tag of every line of its own align and gather at the right edge; a tag that is itself a formula stays one.
        return numbered ? `${tex} ${row.number === null ? '\\notag' : `\\tag*{${row.tag ? (row.bare ? row.number : `(${row.number})`) : `(${row.number})`}}`}` : tex
      })
      const env = block.env === 'gather' ? (numbered ? 'gather' : 'gathered') : block.env === 'alignat' ? (numbered ? 'alignat' : 'alignedat') : numbered ? 'align' : 'aligned'
      const columns = /alignat/.test(env) ? `{${block.source.match(/\\begin\{alignat\*?\}\s*\{(\d+)\}/)?.[1] ?? 2}}` : ''
      out.push(element(displayMath(`\\begin{${env}}${columns}${lines.join(' \\\\ ')}\\end{${env}}`), ''))
      part = []
    }
    for (const row of rows) {
      if (row.words.length) { close(); for (const words of row.words) out.push(make('p', 'vp noindent vintertext', inline(words))) }
      if (stripTag(row.tex).replace(/\\label\s*\{[^}]*\}/g, '').trim()) part.push(row)
    }
    close()
    return out.length ? out : [element(math(whole, true), '')]
  }
  const stripTag = tex => { const at = tex.search(/\\tag\*?\s*\{/); if (at < 0) return tex; const group = readGroup(tex, tex.indexOf('{', at)); return group ? tex.slice(0, at) + tex.slice(group[1]) : tex }
  /** A display whose lines carry their own tags: KaTeX's align or gather, as written (its \notag and \tag stay). */
  function displayMath(tex) {
    try {
      return katex.renderToString(expandSpecial(tex, state.special), { throwOnError: false, displayMode: true, output: 'html', strict: 'ignore', trust: katexTrust, macros: { ...state.katexMacros } })
    } catch { return `<code>${esc(tex)}</code>` }
  }

  /**
   * `base` = { file, line, offset } places `source` in a file, which makes the
   * cells editable in place; without it the table is display-only (previews).
   */
  function tableElement(source, base) {
    const table = parseTabular(source)
    if (!table) return null
    // Where every cell is in the file: what makes it editable in place, and what lets a reader comment on words in it.
    const scan = base && !previewing ? tabularCells(source) : null
    const where = canEdit ? scan : null
    const element = make('table', 'vtab')
    const size = SIZE_CLASS.find(name => new RegExp(`\\\\${name}\\b`).test(table.prefix))
    const colsep = dimension(table.prefix.match(/\\setlength\s*\{?\\tabcolsep\}?\s*\{([^}]*)\}|\\tabcolsep\s*=?\s*([\d.]+\s*[a-z]+)/)?.slice(1).find(Boolean), state.layout.size)
    if (colsep !== null) element.style.setProperty('--colsep', `${colsep}pt`)
    if (size && size !== 'normalsize') element.classList.add(size)
    const grid = []
    let carry = null
    // \rowcolors{first}{odd}{even}: from row `first` on, odd rows take one colour and even rows the other.
    const stripe = index => { const name = table.stripes && index + 1 >= table.stripes[0] ? table.stripes[(index + 1) % 2 ? 1 : 2] : ''; return name ? [null, name] : null }
    table.rows.forEach((row, rowIndex) => {
      const tr = make('tr')
      const kinds = row.rules.map(rule => rule.kind)
      if (kinds.includes('heavy')) tr.className = 'heavy'
      else if (kinds.includes('light')) tr.className = 'light'
      // A booktabs rule above this row: space below the rule here, and above the rule in the row before it.
      if (row.rules.some(rule => !rule.plain)) { tr.classList.add('bt'); element.lastElementChild?.classList.add('pre') }
      let column = 0
      const line = []
      row.cells.forEach((cell, cellIndex) => {
        const spec = table.columns[column] ?? {}
        const td = cellElement(cell)
        td.style.textAlign = cell.align ?? spec.align ?? 'left'
        // colortbl: the cell's own colour, else its row's, else the alternating one, else its column's.
        const fill = cell.fill ?? row.fill ?? stripe(rowIndex) ?? spec.fill ?? null
        const colour = fill && colorValue(fill[0] ?? undefined, fill[1], state.colors)
        if (colour) { td.style.backgroundColor = `#${colour}`; td.classList.add('vshade') }
        if (cell.colspan > 1) td.colSpan = cell.colspan
        if (spec.wrap) {
          td.classList.add('wrap')
          const width = spec.width && (dimension(spec.width, state.layout.size) ?? (Number(spec.width.match(/(\d*\.?\d+)\s*\\(linewidth|textwidth|columnwidth)/)?.[1]) * state.layout.columnWidth || null))
          if (width) td.style.width = `${width}pt`
        }
        if (spec.borderLeft) td.classList.add('bl')
        if ((table.columns[column + cell.colspan - 1] ?? {}).borderRight) td.classList.add('br')
        if (row.rules.some(rule => rule.kind === 'partial' && column + 1 <= rule.to && column + cell.colspan >= rule.from)) td.classList.add('part')
        const at = where?.rows[rowIndex]?.cells[cellIndex]
        td.pos = { row: rowIndex, from: column, to: column + cell.colspan - 1 }
        if (at) {
          cellEditable(td, { file: base.file, line: base.line, start: base.offset + at.start, end: base.offset + at.end }, back => {
            const flat = grid.flat().filter(item => item.range)
            return flat[flat.indexOf(td) + (back ? -1 : 1)]
          })
        } else {
          const seen = scan?.rows[rowIndex]?.cells[cellIndex]
          if (seen) { td.range = { file: base.file, line: base.line, start: base.offset + seen.start, end: base.offset + seen.end }; td.classList.add('vx-r') }
        }
        line.push(td)
        tr.append(td)
        column += cell.colspan
      })
      grid.push(line)
      // \\[len] after a row: its cells (and, when the row is pulled up further, the next row's) get more or less padding.
      const after = row.after ? dimension(row.after, state.layout.size) : null
      if (carry !== null) for (const td of line) td.style.lineHeight = `calc(1.2em + ${carry}pt)`
      carry = null
      if (after !== null) {
        if (after >= 0) for (const td of line) td.style.paddingBottom = `${after}pt`
        else carry = Math.max(after, -6)   // the next row moves up: its line is that much shorter
      }
      if (rowIndex === table.rows.length - 1 && table.closing.some(rule => !rule.plain)) tr.classList.add('pre')
      if (rowIndex === table.rows.length - 1 && table.closing.length) tr.classList.add(table.closing.some(rule => rule.kind === 'heavy') ? 'endheavy' : 'endlight')
      element.append(tr)
    })
    element.dataset.resize = table.resize ? '1' : ''
    if (where) selectCells(element, base, grid, source)
    return element
  }

  /**
   * A cell as drawn: its text (without the colour commands, which colour the cell instead), read upwards or downwards
   * when the source turns it (\rotatebox{90}, sideways), and a tabular written inside it as a table of its own.
   */
  function cellElement(cell) {
    const source = cell.text ?? cell.source
    const td = make('td')
    const parts = /\\begin\{(tabular\*?|tabularx|tabulary|array)\}/.test(source) ? nestedTabulars(source) : null
    if (!parts) td.innerHTML = inline(source)
    else for (const part of parts) { if (typeof part !== 'string') td.append(part); else if (part.trim()) td.append(make('span', '', inline(part))) }
    if (cell.rotate) { const turn = make('span', `vturn${cell.rotate === 90 ? ' up' : ''}`); turn.append(...td.childNodes); td.append(turn) }
    return td
  }

  /** The text of a cell cut at the tabulars in it: strings, and each tabular as a table element (display only). Null when none can be drawn. */
  function nestedTabulars(source) {
    const out = []
    const pattern = /\\begin\{(tabular\*?|tabularx|tabulary|array)\}/g
    let at = 0
    let drawn = false
    for (let match; (match = pattern.exec(source));) {
      const inner = new RegExp(`\\\\(begin|end)\\{${match[1].replace('*', '\\*')}\\}`, 'g')
      inner.lastIndex = match.index
      let depth = 0
      let end = -1
      for (let step; (step = inner.exec(source));) { depth += step[1] === 'begin' ? 1 : -1; if (depth === 0) { end = step.index + step[0].length; break } }
      if (end < 0) break
      const table = tableElement(source.slice(match.index, end), null)
      if (!table) continue
      out.push(source.slice(at, match.index), table)
      drawn = true
      at = end
      pattern.lastIndex = end
    }
    if (!drawn) return null
    out.push(source.slice(at))
    return out
  }

  /**
   * A table cell is edited as its LaTeX source: focusing the cell swaps the
   * rendering for the source (`\textbf{.824}`, `$\pm$ 0.02`, …), and leaving it
   * renders the cell again and saves the change. Enter saves, Escape restores.
   */
  function cellEditable(td, range, next) {
    td.range = range
    td.classList.add('vx-r')
    td.raw = true
    td.contentEditable = 'true'
    td.spellcheck = false
    let before = null   // the source when the edit started; null while the cell shows its rendering
    let shown = ''
    let point = null
    let initialCaret
    const value = () => td.textContent.replace(/​/g, '').replace(/ /g, ' ').trim()
    td.value = value
    const finish = apply => {
      if (before === null) return
      const original = before
      const after = value()
      before = null
      edits.end(td)
      td.classList.remove('src')
      closeSuggest()
      // Typed into the document as it was typed: Enter keeps it, Escape takes it back; the page is drawn from the documents.
      if (td.live) {
        if (apply) { liveFlush(td); liveFinish(td) }
        const changed = apply ? after !== original : liveRevert(td)
        if (apply && changed) { try { td.innerHTML = inline(after) } catch { td.textContent = after } } else td.innerHTML = shown
        if (changed) liveSaved()
        else { scheduleReflow(); settleSoon() }
        return
      }
      if (apply && after !== original) {
        try { td.innerHTML = inline(after) } catch { td.textContent = after }
        save(td, range, after)
      } else {
        td.innerHTML = shown
        scheduleReflow()
        settleSoon()
      }
    }
    td.addEventListener('mousedown', event => { point = before === null ? [event.clientX, event.clientY] : null })
    td.addEventListener('focus', () => {
      if (internal || before !== null) return
      shown = td.innerHTML
      const now = standing(range)
      before = now.text.slice(now.start, now.end)
      td.textContent = before
      edits.begin(td)
      td.classList.add('src')
      onFocusBlock?.({ file: range.file, line: range.line, text: before })
      liveAttach(td)
      const at = point
      point = null
      // The click landed on the rendering: put the caret at the same spot of the source once it is laid out.
      // A reopened cell already has its caret. Later keyboard input or a selection
      // takes precedence over positioning the caret for the original click.
      if (td.reopened) { td.reopened = false; return }
      initialCaret = setTimeout(() => {
        if (document.activeElement !== td || before === null || !getSelection().isCollapsed) return
        const hit = at && caretAt(at[0], at[1])
        if (hit && td.contains(hit.startContainer)) { getSelection().removeAllRanges(); getSelection().addRange(hit) } else setCaret(td, Infinity)
        scheduleReflow()
      }, 0)
    })
    td.addEventListener('beforeinput', () => clearTimeout(initialCaret))
    td.addEventListener('keydown', event => {
      clearTimeout(initialCaret)
      if (event.isComposing || event.keyCode === 229) return
      if (suggestKey(event)) return
      if ((event.metaKey || event.ctrlKey) && !event.altKey && /^[biu]$/.test(event.key)) {
        event.preventDefault()
        if (event.key !== 'u') wrapSource(td, event.key === 'b' ? 'textbf' : 'textit')
      } else if (event.key === 'Enter') { event.preventDefault(); td.blur() }
      else if (event.key === 'Escape') { finish(false); td.blur() }
      else if (event.key === 'Tab') {
        const target = next(event.shiftKey)
        if (!target) return
        event.preventDefault()
        // A save re-renders the view: remember which cell to land in.
        const delta = value().length - (range.end - range.start)
        focusAfter = { file: target.range.file, start: target.range.start + (target.range.start > range.start ? delta : 0) }
        td.blur()
        if (!td.classList.contains('saving')) { focusAfter = null; target.focus() }
      }
    })
    td.addEventListener('compositionstart', () => { composing = true })
    td.addEventListener('compositionend', () => { composing = false; edits.note(td); liveFlush(td); if (held) scheduleRemote(0); scheduleReflow() })
    td.addEventListener('input', event => { if (!composing) { updateSuggest(td); edits.note(td, event); liveFlush(td); scheduleReflow() } })
    td.dirty = () => before !== null && value() !== before
    td.opened = () => before !== null
    td.leave = () => { before = null; edits.end(td) }
    // Words selected in the cell (it shows its source, which is what the file holds): comment on them, or ask the agent.
    const selectionBar = () => setTimeout(() => { if (before !== null && !td.dirty() && document.activeElement === td) showFormatBar(null) }, 0)
    td.addEventListener('mouseup', selectionBar)
    td.addEventListener('keyup', event => { if (event.shiftKey || /^(Arrow|Home|End)/.test(event.key)) selectionBar() })
    td.addEventListener('paste', event => {
      event.preventDefault()
      const clip = event.clipboardData.getData('text/plain') ?? ''
      // Rows and columns (a spreadsheet, cells copied here, LaTeX rows) fill the table from this cell on; anything else is text for this cell.
      const lines = clip.replace(/\r/g, '').split('\n').filter(line => line.trim())
      if (td.pasteBlock && (clip.includes('\t') || (lines.length > 1 && lines.some(line => /(^|[^\\])&/.test(line))))) {
        finish(false)
        td.blur()
        td.pasteBlock(clip, event.clipboardData.getData(CELL_CLIP) === clip)
        return
      }
      document.execCommand('insertText', false, clip.replace(/\s*\n\s*/g, ' '))
    })
    td.addEventListener('blur', () => {
      clearTimeout(initialCaret)
      if (!internal) { formatBar.remove(); finish(true) }
    })
  }

  /** A collapsed range at a point of the viewport (WebKit and Chromium have caretRangeFromPoint, Firefox caretPositionFromPoint). */
  function caretAt(x, y) {
    if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y)
    const position = document.caretPositionFromPoint?.(x, y)
    if (!position?.offsetNode) return null
    const range = document.createRange()
    range.setStart(position.offsetNode, position.offset)
    range.collapse(true)
    return range
  }

  /** ⌘B / ⌘I in a cell that shows its source: wrap the selected source, or switch the whole cell when nothing is selected. */
  function wrapSource(td, command) {
    const selection = getSelection()
    if (!selection.rangeCount || !td.contains(selection.anchorNode) || !td.contains(selection.focusNode)) return
    const range = selection.getRangeAt(0)
    const text = td.textContent
    if (range.collapsed) {
      td.textContent = setCellFormat(text, command, !cellFormats(text).layers.includes(command))
      setCaret(td, Infinity)
    } else {
      const lead = document.createRange()
      lead.selectNodeContents(td)
      lead.setEnd(range.startContainer, range.startOffset)
      const from = lead.toString().length
      const to = from + range.toString().length
      td.textContent = `${text.slice(0, from)}\\${command}{${text.slice(from, to)}}${text.slice(to)}`
      setCaret(td, to + command.length + 3)
    }
    scheduleReflow()
  }

  /* ---- several cells at once: drag or shift-click a block of cells, then format them together ---- */

  let picking = null   // the current multi-cell selection: { table, cells, apply, clear, place }
  let pickAfter = null // a selection to restore once a save has re-rendered its table
  const cellBar = document.createElement('div')
  cellBar.className = 'vx-fmt vx-cellbar'
  const CELL_BUTTONS = [
    ['textbf', '<b>B</b>', () => L('加粗所选单元格 \\textbf（⌘B）', 'Bold the selected cells: \\textbf (⌘B)')],
    ['textit', '<i>I</i>', () => L('所选单元格斜体 \\textit（⌘I）', 'Italicise the selected cells: \\textit (⌘I)')],
    ['underline', '<u>U</u>', () => L('所选单元格下划线 \\underline', 'Underline the selected cells: \\underline')],
    ['texttt', '<code>tt</code>', () => L('等宽 \\texttt', 'Typewriter: \\texttt')],
    ['textsc', '<span style="font-variant:small-caps">Sc</span>', () => L('小型大写 \\textsc', 'Small caps: \\textsc')],
    [null, '<span style="text-decoration:line-through">T</span>', () => L('清除所选单元格的格式', 'Remove the formatting of the selected cells')],
  ]

  function selectCells(table, base, grid, tabular) {
    let anchor = null
    let head = null
    let dragging = false
    let cells = []
    const editableCells = () => cells.filter(td => td.range)
    const sources = () => editableCells().map(td => state.texts[base.file].slice(td.range.start, td.range.end))
    const place = () => {
      if (!cells.length || !table.isConnected) return
      const first = cells[0].getBoundingClientRect()
      const wrap = table.closest('.vtabwrap')
      const above = wrap?.previousElementSibling?.matches('figcaption') ? wrap.previousElementSibling : table
      const top = above.getBoundingClientRect().top - cellBar.offsetHeight - 6
      cellBar.style.left = `${Math.max(8, Math.min(first.left, innerWidth - cellBar.offsetWidth - 8))}px`
      cellBar.style.top = `${Math.max(8, top)}px`
    }
    const bar = () => {
      const filled = sources().filter(source => source.trim())
      cellBar.replaceChildren(...CELL_BUTTONS.map(([command, html, title]) => {
        const item = make('button', command && filled.length && filled.every(source => cellFormats(source).layers.includes(command)) ? 'on' : '', html)
        item.type = 'button'
        item.title = title()
        item.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); apply(command) })
        return item
      }), make('span', 'count', L(`${cells.length} 个单元格`, `${cells.length} cells`)))
      document.body.append(cellBar)
      place()
    }
    const clear = () => {
      table.querySelectorAll('td.sel').forEach(td => td.classList.remove('sel'))
      cells = []
      if (picking?.table === table) { picking = null; cellBar.remove() }
    }
    function select(a, b, done) {
      if (picking && picking.table !== table) picking.clear()
      anchor = a
      head = b
      const [r0, r1] = [a.pos.row, b.pos.row].sort((x, y) => x - y)
      const c0 = Math.min(a.pos.from, b.pos.from)
      const c1 = Math.max(a.pos.to, b.pos.to)
      table.querySelectorAll('td.sel').forEach(td => td.classList.remove('sel'))
      cells = grid.flat().filter(td => td.pos.row >= r0 && td.pos.row <= r1 && td.pos.to >= c0 && td.pos.from <= c1)
      cells.forEach(td => td.classList.add('sel'))
      picking = { table, clear, place, apply, copy, paste, empty: () => rewrite(() => '') }
      if (done) bar()
    }
    /** The selected cells as text: one line per row, a tab between cells — what a spreadsheet puts on the clipboard. */
    function copy() {
      const rows = new Map()
      for (const [index, td] of editableCells().entries()) rows.set(td.pos.row, [...(rows.get(td.pos.row) ?? []), sources()[index].replace(/\s*\n\s*/g, ' ')])
      return [...rows.values()].map(row => row.join('\t')).join('\n')
    }
    /**
     * Paste rows of cells starting at the top-left selected cell: tab-separated
     * (a spreadsheet, or cells copied here) or LaTeX rows `a & b \\`. One value fills every selected cell.
     * `source` says the text is LaTeX already (cells copied from a table here).
     */
    function paste(clip, source) {
      const lines = clip.replace(/\r/g, '').split('\n').map(line => line.trim()).filter(Boolean)
      if (!lines.length) return
      const latex = !clip.includes('\t') && lines.some(line => /(^|[^\\])&/.test(line))
      // Text from a spreadsheet is not LaTeX: a bare & or % in it would break the row.
      const literal = value => source ? value.trim() : value.trim().replace(/(^|[^\\])([&%])/g, '$1\\$2')
      const values = lines.map(line => latex ? line.replace(/\\\\(\[[^\]]*\])?\s*$/, '').split(/(?<!\\)&/).map(value => value.trim()) : line.split('\t').map(literal))
      const targets = editableCells()
      if (!targets.length) return
      const fill = new Map()
      if (values.length === 1 && values[0].length === 1) for (const td of targets) fill.set(td, values[0][0])
      else {
        const top = Math.min(...targets.map(td => td.pos.row))
        const left = Math.min(...targets.map(td => td.pos.from))
        // More rows or columns than the table has from here on: it grows to hold them, in the same write (one undo).
        const short = values.some((row, r) => row.length > (grid[top + r] ?? []).filter(td => td.range && td.pos.from >= left).length)
        const grown = short && !table.classList.contains('saving') && state.texts[base.file].slice(base.offset, base.offset + tabular.length) === tabular ? pasteCells(tabular, { row: top, column: left }, values) : null
        if (grown) {
          pickAfter = { file: base.file, offset: base.offset, anchor: { row: grown.top, from: grown.left }, head: { row: grown.bottom, from: grown.right } }
          save(table, { file: base.file, line: base.line, start: base.offset, end: base.offset + tabular.length }, grown.source)
          return
        }
        values.forEach((row, r) => {
          const line = (grid[top + r] ?? []).filter(td => td.range && td.pos.from >= left)
          row.forEach((value, c) => { if (line[c]) fill.set(line[c], value) })
        })
        const filled = [...fill.keys()]
        const last = filled[filled.length - 1]
        if (last) { anchor = filled[0]; head = last }
      }
      rewrite((source, td) => fill.has(td) ? fill.get(td) : source, [...fill.keys()])
    }
    /** Rewrite cells (the selected ones unless given) with `change(source, td)` in one splice, then select the same cells again. */
    function rewrite(change, targets = editableCells()) {
      const text = state.texts[base.file]
      const edits = targets.map(td => ({ start: td.range.start, end: td.range.end, text: change(text.slice(td.range.start, td.range.end), td) }))
        .filter(edit => edit.text !== text.slice(edit.start, edit.end)).sort((x, y) => y.start - x.start)
      if (!edits.length || table.classList.contains('saving')) return
      const start = edits[edits.length - 1].start
      const end = edits[0].end
      let out = text.slice(start, end)
      for (const edit of edits) out = out.slice(0, edit.start - start) + edit.text + out.slice(edit.end - start)
      pickAfter = { file: base.file, offset: base.offset, anchor: anchor.pos, head: head.pos }
      save(table, { file: base.file, line: base.line, start, end }, out)
    }
    /** Word's rule: if every selected cell already has the format, remove it; otherwise give it to all of them. */
    function apply(command) {
      const filled = sources().filter(source => source.trim())
      const on = command !== null && !filled.every(source => cellFormats(source).layers.includes(command))
      rewrite(source => setCellFormat(source, command, on))
    }
    table.pick = (from, to) => {
      const find = pos => grid[pos.row]?.find(td => td.pos.from === pos.from)
      const a = find(from)
      const b = find(to)
      if (a && b) select(a, b, true)
    }
    table.base = base
    // A block pasted into a cell that is being edited starts at that cell.
    for (const td of grid.flat()) if (td.range) td.pasteBlock = (clip, source) => { select(td, td, false); paste(clip, source) }
    table.addEventListener('mousedown', event => {
      const td = event.target.closest('td')
      if (!td || event.button !== 0) return
      if (event.shiftKey && anchor?.isConnected && anchor !== td) {
        event.preventDefault()
        if (table.contains(document.activeElement)) document.activeElement.blur()
        select(anchor, td, true)
        return
      }
      clear()
      anchor = td
      head = td
      dragging = true
      addEventListener('mouseup', () => {
        dragging = false
        table.classList.remove('picking')
        if (cells.length) bar()
      }, { once: true })
    })
    table.addEventListener('mouseover', event => {
      const td = event.target.closest('td')
      if (!dragging || event.buttons !== 1 || !td || !anchor?.isConnected || td === head || (td === anchor && !cells.length)) return
      // The drag left the cell it started in: from here on it selects cells, not text.
      if (table.contains(document.activeElement)) document.activeElement.blur()
      getSelection().removeAllRanges()
      table.classList.add('picking')
      select(anchor, td, false)
    })
  }

  function pickKey(event) {
    if (!picking || event.isComposing) return
    const active = document.activeElement
    if (active && active !== document.body && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return
    const mod = (event.metaKey || event.ctrlKey) && !event.altKey
    if (mod && (event.key === 'b' || event.key === 'i' || event.key === 'u')) { event.preventDefault(); picking.apply({ b: 'textbf', i: 'textit', u: 'underline' }[event.key]) }
    else if (event.key === 'Escape') { event.preventDefault(); picking.clear() }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); picking.empty() }
  }
  const CELL_CLIP = 'application/x-miraleaf-cells'
  /** Copy, cut and paste act on the selected cells while no text is being edited. */
  function pickClipboard(event) {
    const active = document.activeElement
    if (!picking || (active && active !== document.body && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)))) return
    event.preventDefault()
    if (event.type === 'paste') picking.paste(event.clipboardData.getData('text/plain') ?? '', event.clipboardData.getData(CELL_CLIP) === event.clipboardData.getData('text/plain'))
    else {
      event.clipboardData.setData('text/plain', picking.copy())
      event.clipboardData.setData(CELL_CLIP, picking.copy())
      if (event.type === 'cut') picking.empty()
    }
  }
  function pickOutside(event) {
    if (picking && !picking.table.contains(event.target) && !cellBar.contains(event.target)) picking.clear()
  }
  const pickPlace = () => picking?.place()
  if (canEdit) {
    document.addEventListener('keydown', pickKey)
    document.addEventListener('mousedown', pickOutside)
    document.addEventListener('scroll', pickPlace, { capture: true, passive: true })
    for (const type of ['copy', 'cut', 'paste']) document.addEventListener(type, pickClipboard)
  }

  function listElement(block, source, items, ordered) {
    const list = make(ordered ? 'ol' : 'ul', 'vxlist')
    for (const item of items) {
      const li = make('li')
      if (item.nested) {
        const at = item.source.search(/\\begin\{(itemize|enumerate|description)\}/)
        li.innerHTML = inline(item.source.slice(0, at))
        const nested = nestedList(item.source.slice(at))
        if (nested) li.append(nested)
      } else {
        li.innerHTML = (item.label ? `<b>${inline(item.label)}</b> ` : '') + inline(item.source)
        // Enter starts the next \item; one left empty is not written.
        if (!item.label && block) editable(li, { file: block.file, line: block.line, start: item.start, end: item.end }, { enter: 'item', clean: value => value.replace(/^(?:\\item\s*)+/, '').replace(/(?:\s*\\item)+\s*$/, '').replace(/\\item\s*(?=\n\s*\\item\b)/g, '').replace(/\n\s*\n(?=\s*\\item\b)/g, '\n') })
      }
      list.append(li)
    }
    return list
  }

  function nestedList(source) {
    const env = source.match(/^\\begin\{(itemize|enumerate|description)\}/)
    if (!env) return null
    const parts = []
    let depth = 0
    let open = -1
    const pattern = /\\(begin|end)\{(itemize|enumerate|description)\}|\\item\b\s*(?:\[([^\]]*)\])?/g
    for (let match; (match = pattern.exec(source));) {
      if (match[1] === 'begin') depth += 1
      else if (match[1] === 'end') { depth -= 1; if (depth === 0) { if (open >= 0) parts[parts.length - 1].source = source.slice(open, match.index).trim(); break } }
      else if (depth === 1) {
        if (open >= 0) parts[parts.length - 1].source = source.slice(open, match.index).trim()
        open = match.index + match[0].length
        parts.push({ label: match[3] ?? null, source: '' })
      }
    }
    return listElement(null, source, parts.map(part => ({ ...part, nested: /\\begin\{(itemize|enumerate|description)\}/.test(part.source) })), env[1] === 'enumerate')
  }

  /** "Theorem 2 (name)." in front of the first paragraph of a theorem, "Proof." for a proof, and the end mark after its last. Not part of the editable text. */
  function leadInto(element, block) {
    if (block.lead) {
      const lead = block.lead
      const head = make('span', `vx-ui vlead${lead.proof ? ' proof' : ''}`, `${esc(lead.title)}${lead.number ? ` ${esc(lead.number)}` : ''}${lead.note ? ` <span class="note">(${inline(lead.note)})</span>` : ''}${lead.dash ? '—' : '. '}`)
      head.contentEditable = 'false'
      element.prepend(head)
      element.classList.add('noindent', 'thm-first')
    }
    if (block.qed) {
      const mark = make('span', 'vx-ui vqed', '\u25a1')
      mark.contentEditable = 'false'
      element.append(mark)
    }
  }

  function build(block, previous) {
    const built = buildBlock(block, previous)
    // A theorem or proof that starts with a list, an equation or a figure: its heading is a line of its own.
    if ((block.lead || block.qed) && block.type !== 'para' && built.length) {
      const extra = []
      if (block.lead) { const head = make('p', 'vp noindent'); leadInto(head, { lead: block.lead }); head.block = block; head.wide = built[0].wide; extra.push(head) }
      const out = [...extra, ...built]
      if (block.qed) { const tail = make('p', 'vp noindent vqed-line'); leadInto(tail, { qed: true }); tail.block = block; tail.wide = built[0].wide; out.push(tail) }
      return out
    }
    return built
  }

  function buildBlock(block, previous) {
    const layout = state.layout
    const wide = Boolean(block.wide) && layout.columns === 2
    const available = wide || layout.columns === 1 ? layout.text[0] : layout.columnWidth
    const tag = element => { element.block = block; element.wide = wide; return element }
    // Chapters, title pages, the table of contents and styled reference lists come from long.js.
    const longer = previewing ? null : long.block(block)
    if (longer) return longer.map(element => { element.block ??= block; element.wide ??= false; return element })
    switch (block.type) {
      case 'title': {
        const [size, align, weight, rules] = layout.title
        const element = make('div', `vtitle ${align} ${rules ?? ''}`)
        if (state.titlebox) element.style.minHeight = `${state.titlebox}pt`
        element.style.paddingBottom = '14pt'
        const title = make('h1', '', inline(state.preamble.title ?? ''))
        title.style.cssText = `font-size:${sizeOf(size)};font-weight:${weight === 'bold' ? 'bold' : 'normal'};${weight === 'smallcaps' ? 'font-variant:small-caps;' : ''}`
        const authors = make('div', 'authors', inline((state.preamble.author ?? '').replace(/\\(and|And|AND)\b/g, ' ').replace(/\\(textsuperscript|footnote)\{[^}]*\}/g, '')))
        authors.style.fontWeight = layout.name === 'AAAI' ? 'bold' : 'normal'
        element.append(title, authors)
        // The standard classes print a date under the authors: the one \date gives, today's without one, none for \date{}.
        const dated = /^(article|report|book|extarticle)$/.test(state.preamble.cls ?? '') ? layout.titleDate : ''
        if (dated.trim()) element.append(make('div', 'date', inline(dated)))
        element.wide = true
        element.block = block
        return [element]
      }
      case 'abstracthead': {
        const element = make('div', `abshead ${layout.abstract}`, esc(layout.names?.abstract ?? 'Abstract'))
        element.style.cssText = layout.abstract === 'centered' ? `font-size:${sizeOf('large')};margin:8pt 0 6pt` : 'margin:0 0 4pt;font-size:.9em'
        return [tag(element)]
      }
      case 'para': {
        const element = make('p', 'vp', inline(block.source))
        if (block.italic) element.classList.add('thm')
        if (block.fixed) { leadInto(element, block); element.classList.add('noindent'); return [tag(element)] }
        const runin = /^\\(paragraph|subparagraph)\b/.test(block.source)
        if (!previous || (['heading', 'abstracthead', 'title'].includes(previous.type) && !layout.indentfirst) || runin || /^\\noindent\b/.test(block.source) || layout.parindent === 0) element.classList.add('noindent')
        if (runin) element.classList.add('runin')
        // The paragraph goes on after a display, a list or a quotation (no blank line in between): TeX does not indent it again.
        if (block.continues) element.classList.add('noindent', 'cont')
        if (block.abstract) element.classList.add('abs', layout.abstract)
        if (block.align) element.classList.add(block.align, 'noindent')
        editable(element, { file: block.file, line: block.line, start: block.start, end: block.end }, { enter: 'par' })
        leadInto(element, block)
        return [tag(element)]
      }
      case 'heading': {
        // IEEEtran sets its third level in italics ("1) Third level:"), like its second.
        const style = block.level === 'section' ? layout.section : block.level === 'subsection' ? layout.subsection : state.forms.ieee ? ['normalsize', 'left', 'italic'] : ['normalsize', 'left', 'bold']
        const element = make(block.level === 'section' ? 'h2' : block.level === 'subsection' ? 'h3' : 'h4', `vh ${style[1]} ${style[2] ?? ''}`)
        const space = layout.headingSpace?.[block.level]
        element.style.cssText = `font-size:${sizeOf(style[0])};margin:${space ? `${space[0]}pt 0 ${space[1]}pt` : block.level === 'section' ? '11pt 0 5pt' : '9pt 0 4pt'}`
        // The number in the class's own form: "IV.", "A.", "1)" in IEEEtran, or what the paper makes of \thesection.
        if (block.number) element.append(make('span', 'num', esc(state.forms.heading(block.number))))
        const text = make('span', '', inline(block.text.source))
        editable(text, { file: block.file, line: block.line, start: block.text.start, end: block.text.end })
        element.append(text)
        return [tag(element)]
      }
      case 'list': return [tag(listElement(block, block.source, block.items, block.ordered))]
      case 'equation': return equationElements(block).map(tag)
      case 'figure': {
        const element = make('figure', `vf${wide ? ' wide' : ''}`)
        const content = make('div', 'content')
        let body = block.source.replace(/\\(begin|end)\{figure\*?\}(\[[^\]]*\])?/g, '')
        const caption = floatCaption(body)
        if (caption) body = body.slice(0, caption.commandStart) + body.slice(caption.after)
        body = stripComments(body).replace(/\\label\{[^}]*\}/g, '').replace(/\\centering\b/g, '').trim()
        if (/\\begin\{(tikzpicture|subfigure|minipage|tabular|axis)|\\input\b|\\subfloat|\\subcaptionbox/.test(body)) content.append(snippet(body, available, block))
        else {
          const pattern = /\\includegraphics\*?\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/g
          for (let match; (match = pattern.exec(body));) content.append(graphic(match[1] ?? '', match[2], block, available))
          if (!content.childElementCount) content.append(snippet(body, available, block))
        }
        element.append(content)
        const captionEl = captionElement(block, layout.names?.figure ?? 'Figure', false)
        if (captionEl) element.append(captionEl)
        return [tag(element)]
      }
      case 'table': {
        const element = make('figure', `vf${wide ? ' wide' : ''}`)
        const wrap = make('div', 'vtabwrap')
        const offset = block.range ? block.full.indexOf(block.source) : -1
        const table = tableElement(block.source, offset >= 0 ? { file: block.file, line: block.line, offset: block.range.start + offset } : null)
        if (table && !/\\begin\{tikzpicture\}/.test(block.source)) { wrap.append(table); wrap.dataset.fit = String(available) }
        else wrap.append(snippet(stripComments(block.source).replace(/\\(begin|end)\{table\*?\}(\[[^\]]*\])?/g, '').replace(/\\caption\{[^]*$/, ''), available, block))
        const captionEl = block.bare ? null : captionElement(block, layout.names?.table ?? 'Table', block.captionFirst)
        if (captionEl && block.captionFirst) element.append(captionEl, wrap)
        else element.append(wrap, ...(captionEl ? [captionEl] : []))
        return [tag(element)]
      }
      case 'algorithm': return [tag(snippet(`${stripComments(block.source).replace(/\\begin\{algorithm\*?\}(\[[^\]]*\])?/, '\\begin{algorithm}[H]').replace(/\\end\{algorithm\*\}/, '\\end{algorithm}')}`, available, block))]
      case 'raw': {
        // Code listings are text set as written: nothing to compile.
        const listing = block.source.match(/^\s*\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|alltt|BVerbatim|lstinputlisting)\}/)
        if (listing) {
          const end = block.source.lastIndexOf(`\\end{${listing[1]}}`)
          let code = block.source.slice(listing[0].length, end < 0 ? undefined : end)
          code = code.replace(/^\s*\[[^\]\n]*\]/, '').replace(/^\s*\{[^{}\n]*\}/, match => listing[1] === 'minted' ? '' : match).replace(/^[ \t]*\n/, '').replace(/\s+$/, '')
          const pre = make('pre', 'vcode')
          pre.textContent = code
          return [tag(pre)]
        }
        const element = snippet(stripComments(block.source), block.abstract ? available - 20 : available, block)
        return [tag(element)]
      }
      case 'bibliography': {
        // The heading is a \\section* named \\refname: it takes the document's name for it ("Publications" on a CV) and the look of its sections.
        const head = make('h2', `vh ${layout.section[1]} ${layout.section[2] ?? ''}`, esc(layout.names?.ref ?? 'References'))
        const space = layout.headingSpace?.section
        head.style.cssText = `font-size:${sizeOf(layout.section[0])};margin:${space ? `${space[0]}pt 0 ${space[1]}pt` : '11pt 0 5pt'}`
        const keys = [...state.cited].filter(key => state.bib[key])
        // \\nocite{*}: every entry of the .bib files is listed. In a numbered list those never cited follow the cited ones, in the order of the files.
        const listed = state.doc?.nocite ? Object.keys(state.bib).filter(key => !state.cited.has(key)) : []
        // Numbered: in the order of the numbers (a style that sorts has numbered every entry beforehand, cite.js); those without one follow.
        if (layout.cite === 'numeric') { keys.push(...listed); const at = key => state.citeNumber.get(key) ?? Infinity; keys.sort((a, b) => at(a) === at(b) ? 0 : at(a) - at(b)) }
        else { keys.push(...listed); keys.sort((a, b) => (state.bib[a].authors[0] ?? '').localeCompare(state.bib[b].authors[0] ?? '') || state.bib[a].year.localeCompare(state.bib[b].year)) }
        const entries = keys.map((key, index) => {
          const entry = state.bib[key]
          // A numbered BibTeX list: the entry as the style family sets it (cite.js).
          const set = layout.cite === 'numeric' ? state.cite?.entry?.(key) : null
          const element = set
            ? make('p', 'vbib num', `<span class="label">[${state.citeNumber.get(key) ?? index + 1}]</span><span>${set}</span>`)
            : make('p', 'vbib', `${layout.cite === 'numeric' ? `[${state.citeNumber.get(key) ?? index + 1}] ` : ''}${esc(entry.authorText)}. ${esc(entry.year)}. ${esc(entry.title)}.${entry.venue ? ` <i>${esc(entry.venue)}</i>.` : ''}`)
          if (layout.name === 'AAAI') element.classList.add('small')
          return tag(element)
        })
        return [tag(head), ...entries]
      }
      case 'missing': return [tag(make('p', 'vp noindent', `<span class="tx unk">\\input{${esc(block.source)}} — file not found</span>`))]
      default: return []
    }
  }

  /* --------------------- block tools: format, source, image --------------------- */

  /** Render LaTeX the way the page would, without making anything editable (previews). */
  function previewOf(source, block, width) {
    const holder = make('div', 'vx-preview-body')
    holder.style.cssText = `width:${width}pt;font-family:${FONTS[state.layout.font] ?? FONTS.times};font-size:var(--fs);line-height:var(--lead)`
    previewing = true
    try {
      const doc = parseDocument({ ...state.texts, [block.file]: `\\begin{document}\n${source}\n\\end{document}\n` }, block.file)
      for (const item of doc.blocks) {
        if (item.file !== block.file) continue
        for (const element of build(item, null)) holder.append(element)
      }
      if (!holder.childElementCount) holder.append(snippet(stripComments(source), width, { ...block, source }))
    } catch (problem) {
      holder.append(make('pre', 'vx-error', esc(problem.message)))
    } finally { previewing = false }
    return holder
  }

  /**
   * In-place source editor with a live preview. `shown` is what the user
   * edits; `toSource` turns it back into the full source of the block.
   */
  function sourceEditor({ title, hint, block, shown, toSource = value => value }) {
    root.querySelector('.vx-modal')?.remove()
    const wide = Boolean(block.wide) && state.layout.columns === 2
    const width = wide || state.layout.columns === 1 ? state.layout.text[0] : state.layout.columnWidth
    const modal = make('div', 'vx-modal')
    const box = make('div', 'vx-box')
    const head = make('div', 'vx-box-head', `<b>${esc(title)}</b><span>${esc(hint)}</span>`)
    const area = make('textarea', 'vx-source')
    area.value = shown
    area.spellcheck = false
    const pane = make('div', 'vx-preview')
    const foot = make('div', 'vx-box-foot')
    const status = make('span', 'vx-box-status')
    const cancel = make('button', '', L('取消', 'Cancel'))
    const apply = make('button', 'primary', L('保存', 'Save'))
    foot.append(status, cancel, apply)
    box.append(head, area, pane, foot)
    modal.append(box)
    root.append(modal)
    let timer = null
    const refresh = () => {
      const body = previewOf(toSource(area.value), block, width)
      pane.replaceChildren(body)
      const fit = () => { body.style.zoom = String(Math.min(1, (pane.clientWidth - 24) / (width * pxPerPt()))) }
      fit()
      setTimeout(fit, 400)
    }
    const close = () => { clearTimeout(timer); modal.remove() }
    area.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(refresh, 300) })
    area.addEventListener('keydown', event => {
      if (event.key === 'Escape') close()
      else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.stopPropagation(); apply.click() }
      else if (event.key === 'Tab') { event.preventDefault(); document.execCommand('insertText', false, '  ') }
    })
    cancel.addEventListener('click', close)
    modal.addEventListener('mousedown', event => { if (event.target === modal) close() })
    apply.addEventListener('click', async () => {
      const next = toSource(area.value)
      if (next === block.full) { close(); return }
      apply.disabled = true
      try {
        await write(block.file, block.range.start, block.range.end, block.full, next)
        close()
        await onSaved?.()
      } catch (problem) { status.textContent = problem.message; apply.disabled = false }
    })
    refresh()
    area.focus()
    area.setSelectionRange(0, 0)
    area.scrollTop = 0
  }

  /** The table's source with every row of cells folded into ⟦n⟧, so only the format is left to edit. */
  function tableFormat(block) {
    const where = tabularCells(block.full)
    if (!where) return sourceEditor({ title: L('表格源码', 'Table source'), hint: L('⌘/Ctrl+Enter 保存', '⌘/Ctrl+Enter saves'), block, shown: block.full })
    const rows = where.rows.map(row => block.full.slice(row.start, row.end))
    let shown = block.full
    for (let index = where.rows.length - 1; index >= 0; index -= 1) shown = `${shown.slice(0, where.rows[index].start)}⟦${index + 1}⟧${shown.slice(where.rows[index].end)}`
    sourceEditor({
      title: L('表格格式', 'Table format'), block, shown,
      hint: L('⟦n⟧ 代表第 n 行的内容（在表格里直接点单元格修改）。这里改列格式、线条、字号、宽度、行的顺序；⌘/Ctrl+Enter 保存', '⟦n⟧ stands for the cells of row n (edit those by clicking them in the table). Change column spec, rules, size, width and row order here; ⌘/Ctrl+Enter saves'),
      toSource: value => value.replace(/⟦(\d+)⟧/g, (match, number) => rows[Number(number) - 1] ?? ''),
    })
  }

  async function replaceImage(block, name) {
    const current = findAsset(name, block.file)
    const picker = make('input')
    picker.type = 'file'
    picker.accept = 'image/png,image/jpeg,application/pdf,image/svg+xml,.eps'
    picker.addEventListener('change', async () => {
      const chosen = picker.files[0]
      if (!chosen) return
      const extension = path => (path.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase()
      try {
        onStatus?.(L('上传中…', 'Uploading…'))
        const upload = path => api('POST', `/api/projects/${projectId}/files?path=${encodeURIComponent(path)}`, chosen, { headers: { 'content-type': 'application/octet-stream' } })
        if (current && extension(current.path) === extension(chosen.name)) {
          // Same format: the file is replaced and every place that includes it follows.
          await upload(current.path)
        } else {
          const blockDir = block.file.split('/').slice(0, -1)
          const written = name.split('/').slice(0, -1)
          const directory = current ? current.path.split('/').slice(0, -1) : [...(written[0] === '.' ? blockDir : []), ...written.filter(part => part !== '.')]
          const clean = chosen.name.replace(/[^\w.\-]+/g, '_')
          await upload([...directory, clean].join('/'))
          const argument = [...written, clean].join('/')
          const next = block.full.replace(new RegExp(`(\\\\includegraphics\\*?\\s*(?:\\[[^\\]]*\\])?\\s*\\{)\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}`), (match, lead) => `${lead}${argument}}`)
          if (next !== block.full) await write(block.file, block.range.start, block.range.end, block.full, next)
        }
        onStatus?.('')
        await onSaved?.()
      } catch (problem) { onStatus?.(problem.message) }
    })
    picker.click()
  }

  /** Hover tools on blocks that are not plain text; snippets get a wrapper so the tools survive re-rendering. */
  function tools(element, block) {
    if (!canEdit || !block.range || !['figure', 'table', 'equation', 'algorithm', 'raw'].includes(block.type)) return element
    let shell = element
    if (!element.matches('figure')) {
      shell = make('div', 'vblk')
      shell.append(element)
      shell.block = block
      shell.wide = element.wide
    }
    const bar = make('div', 'vx-tools vx-ui')
    bar.contentEditable = 'false'
    const button = (label, title, action) => {
      const item = make('button', '', label)
      item.type = 'button'
      item.title = title
      item.addEventListener('click', event => { event.stopPropagation(); action() })
      bar.append(item)
    }
    const plain = { hint: L('修改后下方实时预览；⌘/Ctrl+Enter 保存，Esc 取消', 'The preview below follows your edits; ⌘/Ctrl+Enter saves, Esc cancels'), block, shown: block.full }
    if (block.type === 'table') button(L('格式', 'Format'), L('列格式、线条、字号、宽度', 'Column spec, rules, size, width'), () => tableFormat(block))
    else if (block.type === 'figure') button(L('格式', 'Format'), L('宽度、位置、排布', 'Width, placement, arrangement'), () => sourceEditor({ title: L('图片格式', 'Figure format'), ...plain }))
    else button(L('编辑', 'Edit'), 'LaTeX', () => sourceEditor({ title: block.type === 'equation' ? L('公式', 'Equation') : 'LaTeX', ...plain }))
    shell.classList.add('vx-has-tools')
    shell.append(bar)
    if (block.type !== 'figure' && block.type !== 'table') shell.addEventListener('dblclick', () => bar.firstChild.click())
    return shell
  }

  /* ----------------------------- pagination --------------------------- */

  /**
   * A page: what spans the columns on top (the title, floats across both columns),
   * then the columns side by side. A column is filled on its own, as TeX fills it:
   * its floats on top, its text, its footnotes, its floats at the bottom. In
   * one-column text the page has one column.
   */
  function newSheet() {
    const layout = state.layout
    const page = make('div', 'vx-page')
    page.style.cssText = `width:${layout.page[0]}pt;height:${layout.page[1]}pt;padding:${layout.margin.top}pt ${layout.page[0] - layout.margin.left - layout.text[0]}pt 0 ${layout.margin.left}pt;font-family:${FONTS[layout.font] ?? FONTS.times}`
    const top = make('div', 'vx-top')
    const body = make('div', 'vx-body')
    body.style.cssText = `width:${layout.text[0]}pt;gap:${layout.sep}pt`
    const number = make('div', 'vx-pageno', String(pages.childElementCount + 1))
    const sheet = { page, top, body, number, columns: [], wide: pageState(state.floats) }
    for (let index = 0; index < layout.columns; index += 1) {
      const box = make('div', 'vx-col')
      box.style.width = `${layout.columnWidth}pt`
      const above = make('div', 'vx-ctop')
      const cols = make('div', 'vx-cols')
      cols.style.cssText = `column-count:1;column-gap:${layout.sep}pt;width:${layout.columnWidth}pt`
      const clip = make('div', 'vx-clip')
      clip.style.cssText = `overflow:hidden;width:${layout.columnWidth}pt`
      clip.append(cols)
      const below = make('div', 'vx-cbot')
      const record = { sheet, index, page, box, above, cols, clip, below }
      // Footnotes stand under the text of their column; the text gives up the room they take.
      box.append(above, clip, long.initColumn(record), below)
      body.append(box)
      sheet.columns.push(record)
    }
    page.append(top, body, number)
    pages.append(page)
    long.initPage(sheet)
    return sheet
  }
  const pxPerPt = () => 96 / 72
  // TeX sets the first line of a column \topskip under its top, so a column holds one line more than its height over the leading.
  const columnHeight = () => state.layout.text[1] + Math.max(0, state.layout.leading - (state.layout.measured?.topskip ?? Math.min(12, Math.max(10, Math.round(state.layout.size)))))
  const size = record => { record.cols.style.height = `${Math.max(40, record.colht - (record.above.offsetHeight + record.below.offsetHeight) / pxPerPt() - long.reserved(record))}pt` }
  const overflows = record => record.cols.scrollWidth > record.cols.clientWidth + 2

  /** A figure, table or algorithm that LaTeX floats: not a bare tabular, not one pinned with [H]. */
  function floatOf(block) {
    if (!['figure', 'table', 'algorithm'].includes(block.type) || block.bare) return null
    const open = block.source.match(/^\s*\\begin\{(figure|table|algorithm)(\*?)\}\s*(?:\[([^\]]*)\])?/)
    if (!open) return null
    const wide = Boolean(open[2]) && state.layout.columns === 2
    const fps = placement(open[3], open[1], state.floats, wide)
    return fps ? { type: open[1], fps, wide } : null
  }

  /**
   * Lay the elements out over pages. Text runs down a column and on into the next;
   * a float goes where LaTeX's placement puts it (floats.js): where it is written,
   * to the top or the bottom of the column, or it waits for a later column or for
   * a page of floats; \clearpage and the end of the document put out what waits.
   */
  function layoutPages() {
    const layout = state.layout
    const params = state.floats
    const columns = layout.columns
    const line = layout.leading * pxPerPt()
    const height = columnHeight()
    let waiting = []
    let sheet = null
    let record = null
    const hasText = column => column.cols.childElementCount > 0
    const blankColumn = column => !hasText(column) && !column.above.childElementCount && !column.below.childElementCount
    const blankSheet = target => !target.top.childElementCount && target.columns.every(blankColumn)

    /** A column or a page of nothing but floats: centred, with the space between them that TeX gives. */
    function floatsOnly(zone, floats, gap, tall) {
      zone.classList.add('vx-fpage')
      zone.style.height = `${tall}pt`
      const spring = (weight, least = 0) => { const node = make('div', 'vx-spring'); node.style.flex = `${weight} 0 ${least}pt`; return node }
      zone.append(spring(1))
      floats.forEach((float, index) => { if (index) zone.append(spring(2, gap)); zone.append(float.element) })
      zone.append(spring(1))
    }

    /** A new page. Unless `raw` (a page in the middle of \clearpage), the floats across the columns that wait get their chance first. */
    function openSheet(raw = false) {
      for (;;) {
        sheet = newSheet()
        if (columns < 2 || raw) break
        // \@startdblcolumn: a page of floats across the columns when enough of them wait…
        const made = floatColumn(waiting, height, params, { wide: true })
        if (!made) break
        floatsOnly(sheet.top, made.taken, params.dblfpsep, height)
        sheet.body.style.display = 'none'
        sheet.floats = true
        waiting = made.rest
      }
      if (columns > 1 && !raw && waiting.length) {
        // …else each goes on top of this page if it may.
        const list = waiting
        waiting = []
        for (const float of list) {
          if (addToPage(sheet.wide, float, waiting, params)) sheet.top.append(float.element)
          else waiting.push(float)
        }
      }
      return openColumn(0, raw)
    }

    /** The next column to fill. Unless `raw`, the floats that wait get their chance: a column of floats, or the top or bottom of this one. */
    function openColumn(index, raw = false) {
      for (;;) {
        record = sheet.columns[index]
        record.colht = height - sheet.top.offsetHeight / pxPerPt()
        record.place = columnState(params, record.colht)
        // \@startcolumn: a column of floats when enough of them wait…
        const made = raw ? null : floatColumn(waiting, record.colht, params)
        if (!made) break
        floatsOnly(record.above, made.taken, params.fpsep, record.colht)
        record.box.classList.add('vx-fcol')
        record.floats = true
        waiting = made.rest
        index += 1
        if (index >= columns) return openSheet()
      }
      if (!raw && waiting.length) {
        const list = waiting
        waiting = []
        for (const float of list) {
          const where = addToNext(record.place, float, waiting, params)
          if (where === 'top') record.above.append(float.element)
          else if (where === 'bottom') record.below.append(float.element)
          else waiting.push(float)
        }
      }
      size(record)
      // What is left of a footnote split in the column before, and the notes marked in floats that stand on top.
      long.startColumn(record, size)
      for (const zone of index === 0 ? [sheet.top, record.above] : [record.above]) for (const holder of zone.children) long.carry(record, holder, 0, size)
      return record
    }
    const advance = (raw = false) => record.index + 1 < columns ? openColumn(record.index + 1, raw) : openSheet(raw)

    /** \clearpage: the column ends, and every float that waits is put out, on columns and pages of floats, before the text goes on. */
    function clearPage() {
      for (let round = 0; round < 60; round += 1) {
        if (hasText(record)) advance()
        let placed = false
        // Floats that had just been given a place in this still empty column wait again, ahead of the others.
        const back = [...record.above.children, ...record.below.children].map(element => element.float).filter(Boolean)
        if (back.length) {
          for (const float of back) float.element.remove()
          waiting = [...back, ...waiting]
          record.place = columnState(params, record.colht)
          size(record)
        }
        for (let made; (made = floatColumn(waiting, record.colht, params, { force: true }));) {
          // A column that carries what is left of a split footnote keeps its foot: the floats take the next one.
          if (record.notes.length) { advance(true); continue }
          floatsOnly(record.above, made.taken, params.fpsep, record.colht)
          record.box.classList.add('vx-fcol')
          record.floats = true
          waiting = made.rest
          placed = true
          advance(true)
        }
        if (columns > 1) {
          // The page is finished (its other column stays empty); then the floats across the columns, on pages of their own.
          if (record.index > 0) { openSheet(); continue }
          const wide = [...sheet.top.children].map(element => element.float).filter(Boolean)
          if (wide.length) {
            for (const float of wide) float.element.remove()
            waiting = [...wide, ...waiting]
            sheet.wide = pageState(params)
            record.colht = height - sheet.top.offsetHeight / pxPerPt()
            record.place = columnState(params, record.colht)
            size(record)
          }
          for (let made; blankSheet(sheet) && (made = floatColumn(waiting, height, params, { wide: true, force: true }));) {
            floatsOnly(sheet.top, made.taken, params.dblfpsep, height)
            sheet.body.style.display = 'none'
            sheet.floats = true
            waiting = made.rest
            placed = true
            openSheet(true)
          }
        }
        if (!waiting.length) return
        // Nothing could be put out here (a title takes the room): the next page; if that was a whole page, the float stands in the text.
        if (!placed) { if (blankSheet(sheet)) break; openSheet() }
      }
      for (const float of waiting.splice(0)) record.cols.append(float.element)
    }

    /** placeins' \FloatBarrier: floats that wait, or stand at the bottom of this column, come before what follows. */
    function barrier() {
      if (!waiting.length && !record.below.childElementCount) return
      if (hasText(record)) advance()
      if (waiting.length || record.below.childElementCount) clearPage()
    }

    /** How much of `source` (a paragraph or a list), from `hidden` px down, fits into `room` px without cutting a line. */
    function linesWithin(source, hidden, room) {
      const probe = make('div', 'vx-probe')
      probe.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;width:${layout.columnWidth}pt;height:${hidden + room}px;column-count:1;column-fill:auto;column-gap:${layout.sep}pt`
      const copy = source.cloneNode(true)
      copy.removeAttribute('contenteditable')
      probe.append(copy)
      record.page.append(probe)
      const rect = copy.getClientRects()[0]
      probe.remove()
      return rect ? Math.max(0, rect.height - hidden) : 0
    }

    /** What TeX could stretch a column by, in pt: the glue between its paragraphs, around its headings, lists, displays and floats, above its footnotes. */
    function stretchOf(column) {
      let total = long.reserved(column) > 0 ? 4 : 0
      let index = 0
      for (const child of column.cols.children) {
        const first = index++ === 0
        if (child.matches('.vh, .vch')) total += first ? 0.9 : 5.2
        else if (child.matches('.vxlist')) total += 4 + 4 * Math.max(0, child.children.length - 1)
        else if (child.matches('.veq, .vblk, .vfloat, .vf')) total += 4
        else if (child.tagName === 'P' && !first) total += params.parstretch
      }
      return total
    }

    /**
     * A paragraph has `fit` lines of room at the foot of `column` and `over` more to go. TeX takes the break that costs
     * least: a line alone at the foot or at the head of a column costs \clubpenalty or \widowpenalty, a column that ends
     * lines short costs its badness (what its glue would have to stretch, cubed). Returns the lines that stay: all that
     * fit, fewer, or none (the paragraph starts the next column). `pinned`: it carries footnotes; all or nothing.
     */
    function linesKept(column, fit, over, pinned) {
      const stretch = stretchOf(column)
      const headed = column.cols.children.length > 1 && column.cols.children[column.cols.children.length - 2].matches('.vh')
      const bad = short => short === 0 ? 0 : stretch > 0 ? Math.min(10000, 100 * (short * layout.leading / stretch) ** 3) : 10000
      // Before the paragraph is no place to break when a heading stands there: the heading goes over too.
      const fee = penalty => penalty >= 10000 ? Infinity : penalty
      const cost = keep => (keep === 1 ? fee(params.club) : 0) + (keep > 0 && fit + over - keep === 1 ? fee(params.widow) : 0) + bad(fit - keep + (keep === 0 && headed ? 3 : 0))
      let best = fit
      for (const keep of pinned ? [0] : [fit - 1, fit - 2, 0]) if (keep >= 0 && keep < fit && cost(keep) < cost(best)) best = keep
      return best
    }

    /** `element`, the last in the text of the column, does not fit: the rest of it, or all of it, goes on in the next. */
    function spill(element, marks, kept) {
      const from = record
      // Text blocks continue in the next column like TeX paragraphs do: the part that
      // fits stays here, and a clipped copy shifted up by that height follows.
      const splittable = /^(P|UL|OL)$/.test(element.tagName)
      const parts = () => {
        const limit = from.cols.getBoundingClientRect().right + 1
        const fragments = [...element.getClientRects()]
        return [fragments.filter(rect => rect.left < limit).reduce((sum, rect) => sum + rect.height, 0), fragments.filter(rect => rect.left >= limit).reduce((sum, rect) => sum + rect.height, 0)]
      }
      let [shown, rest] = parts()
      let split = splittable && shown >= line * 0.9 && rest >= line * 0.9
      const alone = from.cols.childElementCount <= 1 && !from.above.childElementCount && !from.below.childElementCount
      if (split && !alone && (shown < line * 1.5 || rest < line * 1.5)) {
        // One line would stand alone at the foot of this column or at the head of the next: TeX weighs that against ending the column short.
        const fit = Math.round(shown / line)
        const keep = linesKept(from, fit, Math.round(rest / line), marks.length > 0)
        if (keep === 0) split = false
        else if (keep < fit) {
          from.shrink += (fit - keep) * layout.leading
          size(from)
          ;[shown, rest] = parts()
          split = shown >= line * 0.9 && rest >= line * 0.9
        }
      }
      if (split) {
        let piece = element
        for (let first = true; ; first = false) {
          advance()
          const tail = make('div', 'vx-cont')
          tail.style.cssText = `height:${rest}px;overflow:hidden`
          const copy = element.cloneNode(true)
          copy.querySelectorAll('[contenteditable="true"]').forEach(node => node.removeAttribute('contenteditable'))
          tail.append(copy)
          if (element.isContentEditable && element.range) {
            // The copies are live editors of the same paragraph; each shows its own part.
            copy.edit = element.edit
            copy.origin = element
            piece.twin = copy
            copy.twin = element
            editable(copy, element.range)
          } else {
            copy.removeAttribute('contenteditable')
            if (element.range) copy.range = element.range
            tail.classList.add('ro')
            tail.addEventListener('click', () => element.scrollIntoView({ block: 'end', behavior: 'smooth' }))
          }
          record.cols.append(tail)
          // Shift by what the unfragmented copy has above the remaining part (robust to uneven line heights).
          const full = copy.offsetHeight
          copy.style.marginTop = `${-(full - rest)}px`
          // The notes of the marks that went over with the rest of the paragraph.
          if (first && marks.length > kept) long.carry(record, copy, kept, size)
          // Taller than this column (floats on its top, a long list): it shows the lines that fit and goes on in the next.
          const room = record.cols.clientHeight
          if (rest <= room + 1) break
          const fits = linesWithin(element, full - rest, room)
          if (fits < line * 0.9 || rest - fits < line * 0.9) break
          tail.style.height = `${fits}px`
          rest -= fits
          piece = copy
        }
      } else if (from.cols.childElementCount > 1 || from.above.childElementCount || from.below.childElementCount) {
        element.remove()
        if (marks.length) long.unfit(from, kept, size)
        // A heading is not left alone at the foot of a column: it goes over with the text it heads.
        const heads = []
        while (from.cols.childElementCount > 1 && from.cols.lastElementChild.matches('.vh') && !long.marksOf(from.cols.lastElementChild).length) { heads.unshift(from.cols.lastElementChild); from.cols.lastElementChild.remove() }
        advance()
        record.cols.append(...heads, element)
        if (marks.length) long.fit(record, element, marks, size)
      }
    }

    openSheet()
    for (const element of state.elements) {
      // \clearpage, \include, a chapter: a new page, after the floats that wait; \newpage: a new column.
      if (element.clearFloats || (element.breakBefore === 'page' && columns > 1)) clearPage()
      else if (element.breakBefore && hasText(record)) advance()
      if (element.barrier) barrier()
      // In a two-sided book a chapter opens on a right-hand page.
      if (element.rightPage && layout.openright && blankSheet(sheet) && state.sheets.length % 2 === 0) { sheet.blank = true; openSheet() }
      if (element.wide) {
        // Across both columns: a float waits for the top of a later page; the title (\twocolumn[…]) heads a page of its own.
        if (element.float) { waiting.push(element.float); continue }
        if (!blankSheet(sheet)) clearPage()
        sheet.top.append(element)
        record.colht = height - sheet.top.offsetHeight / pxPerPt()
        record.place = columnState(params, record.colht)
        if (element.noTop) record.place.topnum = 0
        long.carry(record, element, 0, size)
        size(record)
        continue
      }
      if (element.float) {
        const float = element.float
        const last = record.cols.lastElementChild
        const text = last ? (last.getBoundingClientRect().bottom - record.cols.getBoundingClientRect().top + (parseFloat(getComputedStyle(last).marginBottom) || 0)) / pxPerPt() : 0
        const before = { ...record.place, top: [...record.place.top], mid: [...record.place.mid], bot: [...record.place.bot] }
        let where = addToCurrent(record.place, float, text + long.reserved(record), waiting, params)
        if (where === 'top' || where === 'bottom') {
          (where === 'top' ? record.above : record.below).append(element)
          size(record)
          if (!overflows(record)) { long.carry(record, element, 0, size); continue }
          // The text no longer fits (the page as drawn is a little tighter than TeX's sums): the float waits instead.
          element.remove()
          record.place = before
          size(record)
          where = null
        }
        if (where !== 'here') {
          // \@resethfps: a float that may only stand "here" and cannot may also go on top.
          if (float.fps.h && !float.fps.t && !float.fps.b && !float.fps.p) float.fps.t = true
          waiting.push(float)
          continue
        }
      }
      record.cols.append(element)
      // Footnotes go to the foot of the column their mark is in: `kept` of this element's stay here.
      const marks = long.marksOf(element)
      const kept = marks.length ? long.fit(record, element, marks, size) : 0
      if (overflows(record)) spill(element, marks, kept)
      // A title or a chapter heading: no float goes above it on its page.
      if (element.noTop) record.place.topnum = 0
    }
    // \end{document} is a \clearpage; what is left of a split footnote needs a column; no empty page at the end.
    if (waiting.length) clearPage()
    if (long.holding()) advance()
    while (state.sheets.length > 1 && blankSheet(state.sheets[state.sheets.length - 1]) && !state.sheets[state.sheets.length - 1].floats) state.sheets.pop().page.remove()
  }

  function fitTables(element, stage) {
    for (const wrap of element.matches?.('.vtabwrap') ? [element] : element.querySelectorAll?.('.vtabwrap[data-fit]') ?? []) {
      const table = wrap.firstElementChild
      if (!table || table.tagName !== 'TABLE') continue
      table.style.zoom = ''
      const available = Number(wrap.dataset.fit) * pxPerPt()
      const natural = table.offsetWidth
      if (natural > 0 && (natural > available || table.dataset.resize)) table.style.zoom = String(Math.min(1.6, available / natural))
    }
    void stage
  }

  function paginate() {
    if (!state) return
    // Typing re-flows the pages; the caret is put back at the same character afterwards.
    const active = root.contains(document.activeElement) && document.activeElement.isContentEditable ? document.activeElement : null
    if (active && composing) { scheduleReflow(); return }
    const logical = active?.origin ?? active
    const caret = active ? caretOffset(active) : null
    if (active?.origin) logical.innerHTML = active.innerHTML
    internal = true
    const scroll = host.scrollTop
    pages.style.zoom = '1'
    const stage = make('div', 'vx-stage')
    stage.style.fontFamily = FONTS[state.layout.font] ?? FONTS.times
    root.append(stage)
    for (const element of state.elements) {
      stage.style.width = `${element.wide || state.layout.columns === 1 ? state.layout.text[0] : state.layout.columnWidth}pt`
      stage.append(element)
      fitTables(element, stage)
    }
    stage.remove()
    // What LaTeX takes the height of a float to be: its box as drawn in the column, at most a page.
    const gauge = make('div', 'vx-page vx-gauge')
    gauge.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;padding:0;height:auto;font-family:${FONTS[state.layout.font] ?? FONTS.times}`
    root.append(gauge)
    for (const element of state.elements) {
      element.float = null
      if (!element.floatSpec) continue
      gauge.style.width = `${element.wide || state.layout.columns === 1 ? state.layout.text[0] : state.layout.columnWidth}pt`
      gauge.append(element)
      element.float = { ...element.floatSpec, fps: { ...element.floatSpec.fps }, height: Math.min(columnHeight(), element.offsetHeight / pxPerPt()), element }
    }
    gauge.remove()
    pages.replaceChildren()
    for (const element of state.elements) element.twin = null
    const started = performance.now()
    state.sheets = []
    layoutPages()
    long.finish()
    root.dataset.ms = String(Math.round(performance.now() - started))
    applyZoom()
    host.scrollTop = scroll
    if (logical?.isConnected) {
      logical.focus({ preventScroll: true })
      setCaret(logical, caret)
      internal = false
      hop(logical)
    }
    internal = false
    if (pickAfter && !root.querySelector('.saving')) {
      const target = [...root.querySelectorAll('table.vtab')].find(table => table.pick && table.base.file === pickAfter.file && table.base.offset === pickAfter.offset)
      const { anchor, head } = pickAfter
      pickAfter = null
      target?.pick(anchor, head)
    } else picking?.place()
    if (focusAfter && !root.querySelector('.saving')) {
      const target = [...root.querySelectorAll('td[contenteditable="true"]')].find(td => td.range.file === focusAfter.file && td.range.start === focusAfter.start)
      focusAfter = null
      target?.focus()
    }
    marks?.paint()
  }

  /** Footnotes at the foot of the page, chapters and the table of contents, CJK text, biblatex and GB/T 7714 (see long.js). */
  const long = createLong({
    make, esc, chip, inline: source => inline(source), editable: (element, range) => editable(element, range), getState: () => state, sizeOf, pxPerPt, isPreview: () => previewing,
    // A second live editor of the same text (what is left of a footnote that is split over two columns).
    twin: (element, copy) => { copy.edit = element.edit; copy.origin = element; element.twin = copy; copy.twin = element; editable(copy, element.range) },
  })

  // 屏幕外的只读页面不能改动正在编辑的文稿的高亮、弹窗或快捷键。
  const marks = host.inert ? null : createMarks({
    root, host, projectId, canEdit, userId, L, make, esc, texText, inline: source => inline(source),
    getState: () => state, fileOf: path => fileByPath.get(path), repaginate: () => paginate(),
    onAskAgent, onSelection, onActiveComment,
  })

  /** Enter and Backspace between paragraphs, formatting taken off, comments kept, undo of saved edits, one's own suggestion edited further (see edit.js). */
  const edits = host.inert ? null : createEdit({
    root, projectId, L, make, esc, serialize, inline: source => inline(source), getState: () => state, fileOf: path => fileByPath.get(path),
    save: (element, range, text) => save(element, range, text), setCaretAfter: value => { caretAfter = value },
    caretOffset: element => caretOffset(element), setCaret: (element, offset) => setCaret(element, offset), reflow: () => scheduleReflow(),
    onStatus: message => onStatus?.(message), onSaved: () => onSaved?.(), isSuggesting: () => suggesting, getProposals: () => openProposals,
    // Undo and redo of saved edits go into the file's document when it is followed, like every other edit of the page.
    splice: (path, start, end, expected, text) => {
      if (!live?.has(path)) return null
      const now = live.text(path)
      if (now.slice(start, end) !== expected) throw new Error(L('这处修改之后内容又变了，无法撤销', 'The text changed after that edit: it cannot be undone'))
      return live.replace(path, start, end, text)
    },
  })

  function applyZoom() {
    if (!state) return
    const pageWidth = state.layout.page[0] * pxPerPt()
    const fit = Math.min(1.45, Math.max(0.3, (host.clientWidth - 28) / pageWidth))
    // On phones use the paper's text width. Keep the margins reachable by scrolling.
    const textWidth = state.layout.text[0] * pxPerPt()
    const fitText = !zoom && projectId && host.clientWidth < 540 && textWidth > 0
    const value = zoom || (fitText ? Math.min(1, Math.max(fit, (host.clientWidth - 28) / textWidth)) : fit)
    // Keep the same passage in view when side panels change the available width.
    const previous = Number(pages.style.zoom) || 1
    const top = host.scrollTop
    pages.style.zoom = String(value)
    if (previous !== value && top > 0) host.scrollTop = top * value / previous
    if (fitText) host.scrollLeft = Math.round(state.layout.margin.left * pxPerPt() * value)
    else if (!zoom) host.scrollLeft = 0
    onLayout?.({ ...state.layout, zoom: value, pages: pages.childElementCount })
  }

  /* -------------------------------- api ------------------------------- */

  /* ------------------ a page drawn again under a text that is open ------------------ */

  /** The text that is being edited, if one is: from the click into a paragraph (a heading, a caption, a cell) to its save or Escape. */
  function openEditor() {
    for (const element of root.querySelectorAll('.vx-r[contenteditable="true"]')) if (!element.origin && element.opened?.()) return element
    return null
  }

  /** Words are selected in the open text (to make them bold, to comment on them, to ask the agent about them). */
  function selecting(element) {
    const selection = getSelection()
    return selection.rangeCount > 0 && !selection.isCollapsed && [element, element.twin].some(copy => copy?.contains(selection.anchorNode))
  }

  /**
   * Close an open text nothing was typed in, for a page that is drawn again: what is needed to open it again on the new
   * page — where it stands in which files, and where the caret is in it.
   */
  function leave(element) {
    const active = document.activeElement
    const focused = active === element || (active?.origin === element && root.contains(active)) ? active : null
    const { range } = element
    const { text, start, end } = standing(range)
    const back = { file: range.file, cell: element.tagName === 'TD', focused: Boolean(focused), caret: focused ? caretOffset(focused) : null, text, start, end, source: text.slice(start, end) }
    // Typed into its document: found again on the new page by where its caret stands in the document, and its editing goes on.
    if (element.live) {
      const where = live.where(element.live.anchor)
      const lead = focused ? (back.cell ? caretOffset(focused) : caretSource(focused)) : null
      if (where && lead != null) back.point = live.point(range.file, where.start + Math.min(lead, where.end - where.start), -1)
      if (where) back.now = live.text(range.file).slice(where.start, where.end)
      // Parsing a half-typed command can turn it into a chip and move the
      // caret. Keep its editable text only while this exact block is unchanged.
      if (focused && back.now === element.live.sent) {
        if (suggest?.element === focused) back.choice = suggest.items[suggest.index].key
        if (!back.cell && (back.choice || /\\[A-Za-z]*\*?(?:\[[^\]]*\])*(?:\{[^{}]*)?$/.test(typedAt(focused)?.before ?? ''))) {
          back.typing = [...focused.childNodes]
        }
      }
      back.origin = element.live.origin
      element.live = null
    }
    element.leave()
    closeSuggest()
    formatBar.remove()
    return back
  }

  /** Open the same text on the page just drawn, the caret where it stood. A text the files no longer hold as it was stays closed. */
  function reopen(back) {
    const text = state.texts[back.file]
    if (back.point) { reopenLive(back); return }
    if (!back.focused || typeof text !== 'string') return
    const same = [...root.querySelectorAll('.vx-r[contenteditable="true"]')].filter(item => !item.origin && (item.tagName === 'TD') === back.cell && item.range?.file === back.file && text.slice(item.range.start, item.range.end) === back.source)
    const moved = movedRange(back.text, text, back.start, back.end)
    const target = moved ? same.find(item => item.range.start === moved[0]) : same.length === 1 ? same[0] : null
    if (!target) return
    target.focus({ preventScroll: true })
    const place = () => {
      if (destroyed || document.activeElement !== target) return
      setCaret(target, back.caret)
      hop(target)
    }
    // A cell swaps its rendering for its source when it gets the focus, and puts the caret at its end a moment later.
    if (back.cell) setTimeout(place, 0)
    else place()
  }

  /** A text typed into its document, on the page drawn anew: the one its caret stands in, the caret where it stood in the source. */
  function reopenLive(back) {
    const at = live.where(back.point)
    const target = at == null ? null : [...root.querySelectorAll('.vx-r[contenteditable="true"]')]
      .filter(item => !item.origin && (item.tagName === 'TD') === back.cell && item.range?.file === back.file && item.range.start <= at && at <= item.range.end)
      .sort((a, b) => (a.range.end - a.range.start) - (b.range.end - b.range.start))[0]
    if (!target) { live.cursor(null); return }
    const same = state.texts[back.file].slice(target.range.start, target.range.end) === back.now
    if (same && back.typing) {
      target.replaceChildren(...back.typing)
      if (target.twin) target.twin.innerHTML = target.innerHTML
    }
    liveCarry = { file: back.file, origin: back.origin }
    // A cell shows its source once it has the focus: the caret goes there at once (typing may already be on its way), not where a click would put it.
    if (back.cell) target.reopened = true
    target.focus({ preventScroll: true })
    liveCarry = null
    if (destroyed || document.activeElement !== target) return
    if (back.cell) setCaret(target, at - target.range.start)
    else if (same) setCaret(target, back.caret)
    else setCaretSource(target, at - target.range.start)
    hop(target)
    if (same && back.choice && (document.activeElement === target || document.activeElement === target.twin)) {
      updateSuggest(document.activeElement)
      const index = suggest?.items.findIndex(item => item.key === back.choice) ?? -1
      if (index > 0) { suggest.index = index; suggest.draw() }
    }
  }

  /** What kept the page from being drawn again is saved or given up: draw what the files hold now. A save on its way reads them again itself. */
  function settle() {
    if (held && !saves && !destroyed) render(live?.texts() ?? held)
  }
  /** Once whoever closed the text is done with the page as it is (a block pasted into a cell goes on to write the table). */
  function settleSoon() {
    if (held) setTimeout(settle, 0)
  }

  /**
   * Draw the files. A text that holds typing which is not saved, or a selection, keeps the page under it: the files wait,
   * and are drawn when it is saved or given up, or when the selection is (settle). A text that is open with only the caret
   * in it is opened again on the new page.
   */
  function render(texts) {
    // Asked to lay the same files out again (the layout TeX measured has arrived): the newest files known are drawn.
    if (held && texts === state?.texts) texts = held
    const open = openEditor()
    // A text typed into its document holds nothing unsaved once what was typed last is in the document: the page is drawn from the documents.
    if (open?.live && liveFlush(open)) texts = live.texts() ?? texts
    if (open && (composing || open.chipping || open.twin?.chipping || (!open.live && open.dirty()) || selecting(open))) { held = texts; return null }
    held = null
    known = { ...texts }
    const back = open ? leave(open) : null
    picking?.clear()
    // With the layout TeX measured for this preamble when it is known (profile.js); it is asked for otherwise, and the page is laid out again when it comes.
    const doc = parseDocument(texts, main, { profile: projectId ? profiles.lookup(texts, main) : null })
    const bib = {}
    for (const [path, text] of Object.entries(texts)) if (path.endsWith('.bib')) Object.assign(bib, parseBib(text))
    const katexMacros = { '\\textsc': '\\htmlClass{sc}{\\text{#1}}', '\\bm': '\\boldsymbol{#1}', '\\mbox': '\\text{#1}', '\\ensuremath': '#1' }
    // What KaTeX cannot be told as a plain macro — a default argument, a starred operator, a paired delimiter — is read by
    // shared/texmath.js (the Word export reads formulas through the same code) and written out before KaTeX sees the formula.
    const special = specialMacros(doc.preamble.raw)
    const macros = { ...doc.preamble.macros }
    for (const [name, definition] of Object.entries(special.optional)) macros[name] = { args: definition.args, body: definition.body, default: definition.default }
    for (const [name, operator] of Object.entries(special.operators)) macros[name] = { args: 0, body: `\\operatorname${operator.star ? '*' : ''}{${operator.body}}`, math: true }
    for (const [name, macro] of Object.entries(macros)) if (!special.optional[name] && !special.paired[name]) katexMacros[`\\${name}`] = macro.body
    const styleText = doc.layout.styleFile ? texts[doc.layout.styleFile] : ''
    state = {
      texts, doc, layout: doc.layout, preamble: doc.preamble, labels: doc.labels, macros, bib, katexMacros, special,
      // Section numbers in the class's own form (IEEEtran: "IV-A2" in a reference, "IV." at the head), and the colours the paper defines.
      forms: sectionForms(doc.preamble, doc.layout, doc.blocks.some(block => block.type === 'heading' && (block.level === 'chapter' || block.level === 'part'))),
      colors: definedColors(doc.preamble.raw),
      cited: new Set(), citeNumber: new Map(), footnotes: 0, elements: [],
      titlebox: dimension(stripComments(styleText).match(/\\setlength\\titlebox\{([^}]+)\}/)?.[1]),
    }
    root.style.setProperty('--fs', `${doc.layout.size}pt`)
    root.style.setProperty('--lead', `${doc.layout.leading}pt`)
    root.style.setProperty('--indent', `${doc.layout.parindent}pt`)
    root.style.setProperty('--parskip', `${doc.layout.parskip ?? 0}pt`)
    root.style.setProperty('--listindent', `${doc.layout.listIndent ?? (doc.layout.name === 'AAAI' ? 13 : 20)}pt`)
    // Captions in the size the class sets them in, at the distance it leaves under a figure — when TeX measured them (shared/layout-profile.js).
    const caption = doc.layout.captionStyle
    for (const [name, value] of [['--capfs', caption?.size], ['--caplead', caption?.leading], ['--capskip', caption?.skip]]) value === undefined ? root.style.removeProperty(name) : root.style.setProperty(name, `${value}pt`)
    root.style.setProperty('--mono', '"Nimbus Mono PS", "Courier New", Courier, monospace')
    root.style.setProperty('--ui', 'system-ui, sans-serif')
    long.reset(state, root, host)
    // Where floats may go: the class's counters and fractions, and what the preamble sets (floats.js).
    state.floats = floatParams(doc.preamble, doc.layout)
    state.floats.textheight = columnHeight()
    root.classList.toggle('vx-capover', !doc.preamble.packages.some(pkg => /^(caption|subcaption|ccaption)$/.test(pkg.name)) && !/^(scr|memoir)/.test(doc.preamble.cls))
    for (const name of ['floatsep', 'textfloatsep', 'intextsep', 'dblfloatsep', 'dbltextfloatsep']) root.style.setProperty(`--${name}`, `${state.floats[name]}pt`)
    let previous = null
    const flow = { break: null, matter: null, right: false }
    for (const block of doc.blocks) {
      // Page breaks and the parts of a book draw nothing: they say where the next element goes.
      if (!long.flow(block, flow)) continue
      const fileText = texts[block.file]
      if (typeof fileText === 'string' && Number.isInteger(block.start) && Number.isInteger(block.end) && block.end > block.start && block.end <= fileText.length) {
        block.range = { file: block.file, line: block.line, start: block.start, end: block.end }
        block.full = fileText.slice(block.start, block.end)
      }
      let built = []
      try { built = build(block, previous) } catch (problem) { console.warn('[visual]', block.type, problem); built = [make('p', 'vp noindent', `<span class="tx unk">${esc(block.type)}: ${esc(problem.message)}</span>`)] }
      for (const element of built) {
        element.block ??= block
        const shell = tools(element, block)
        const float = built.length === 1 ? floatOf(block) : null
        if (float) { shell.floatSpec = float; shell.classList.add('vfloat') }
        shell.addEventListener('click', event => { if (event.altKey || event.metaKey) { event.preventDefault(); onJump?.(block.file, block.line) } })
        long.mark(shell, block, flow)
        state.elements.push(shell)
      }
      previous = block
    }
    marks?.prepare()
    paginate()
    if (back) reopen(back)
    return doc
  }

  const resize = new ResizeObserver(() => applyZoom())
  resize.observe(host)

  // The caret moved in a text typed into its document: the others see where; a page held under a selection is drawn once it is gone.
  const onSelectionChange = () => {
    const open = openEditor()
    if (!open?.live) return
    liveCursor(open)
    if (held && !composing && !selecting(open)) scheduleRemote(30)
  }
  if (!host.inert) document.addEventListener('selectionchange', onSelectionChange)

  return {
    render,
    // 只在请求时读取当前分页，不改变焦点、选区、缩放或滚动位置。
    renderedPages: () => state && ({
      pages: [...pages.children], template: state.layout.name, profile: state.layout.profile,
      date: state.preamble.date, pending: Boolean(held),
    }),
    /** Draw files read again (an event said they changed): nothing is done when they are what the page shows already, unless `force`. */
    refresh(texts, force = false) {
      if (!force && known && Object.keys(texts).length === Object.keys(known).length && Object.entries(texts).every(([path, text]) => known[path] === text)) return state?.doc ?? null
      return render(texts)
    },
    /** A change typed elsewhere arrived in a followed document (live.js). */
    remote,
    setFiles(next) { fileByPath = new Map(next.map(file => [file.path, file])); files = next },
    setZoom(value) { zoom = value; applyZoom() },
    setComments: (list, active) => marks.setComments(list, active),
    setProposals: list => { openProposals = list ?? []; marks.setProposals(list) },
    showComment: id => marks.openComment(id, true),
    focusComment: id => marks.focusComment(id),
    editing: () => root.contains(document.activeElement) && document.activeElement.isContentEditable,
    hasPendingEdits: () => Boolean(saves || composing || openEditor()?.dirty() || live?.hasPendingEdits()),
    showProposal: (id, index) => marks.showHunk(id, index),
    // Importing a reference can redraw the page. Compare the location, not the DOM node.
    // 搜索框会取走焦点。仅当原段落及其位置未变时恢复插入点，其他情况仍由用户点选。
    citationBookmark() {
      const active = document.activeElement
      const range = active?.range
      if (suggesting || !range || !root.contains(active) || active.tagName === 'TD' || !getSelection()?.isCollapsed) return null
      const offset = caretSource(active)
      if (offset == null) return null
      const { file, start } = range
      const content = serialize(active)
      return () => {
        if (destroyed || suggesting || document.querySelector('dialog[open]')) return
        const block = [...root.querySelectorAll('.vx-r[contenteditable="true"]')].find(item =>
          item.range?.file === file && item.range.start === start && item.tagName !== 'TD' && serialize(item) === content)
        if (!block) return
        block.focus({ preventScroll: true })
        if (document.activeElement === block && serialize(block) === content) setCaretSource(block, offset)
      }
    },
    citationPosition() {
      const active = document.activeElement
      if (!root.contains(active) || !active.isContentEditable) return null
      const range = (active.origin ?? active).range
      return [range?.file, range?.start, active.tagName === 'TD' ? caretOffset(active) : caretSource(active), getSelection().toString()]
    },
    /**
     * A citation (its LaTeX source) at the caret of the block being edited: 'inserted'. With no caret on the page it waits
     * for the next click into a block and goes there: 'armed' (Escape, or `null`, calls it off). `save` writes the block
     * at once, as leaving it would — for a caller about to change the project's files, which redraws the page.
     */
    insertCitation(source, { save = false } = {}) {
      if (!source) { stopPlacing(); return null }
      const element = document.activeElement
      if (root.contains(element) && element.isContentEditable && placeCitation(element, source)) {
        stopPlacing()
        if (save && element.tagName !== 'TD') { commit(element); element.blur() }
        return 'inserted'
      }
      pendingCitation = source
      root.classList.add('vx-placing')
      return 'armed'
    },
    setSuggesting(on) { suggesting = Boolean(on); root.classList.toggle('vx-suggesting', suggesting); if (suggesting) edits.identify() },
    readingLocation() {
      const frame = host.getBoundingClientRect()
      if (!frame.height) return null
      const active = openEditor()
      if (active?.range?.file && active.getBoundingClientRect().bottom > frame.top &&
          active.getBoundingClientRect().top < frame.bottom) return active.range
      const first = state?.elements.find(item => item.block?.file && item.block.line && item.isConnected &&
        item.getBoundingClientRect().bottom > frame.top + 8)
      return first?.block
    },
    scrollToFile(path, line) {
      // 定位到包含修改的正文块，不改变当前编辑模式或选区。
      const candidates = state?.elements.filter(item => item.block?.file === path && item.isConnected) ?? []
      const element = (line && candidates.findLast(item => item.block.line <= line)) || candidates[0]
      element?.scrollIntoView({ block: line ? 'center' : 'start' })
      return Boolean(element)
    },
    destroy() {
      destroyed = true
      clearTimeout(remoteTimer?.id)
      clearTimeout(repaginateTimer)
      clearTimeout(reflowTimer)
      profiles.dispose()
      marks?.destroy()
      edits?.destroy()
      if (!host.inert) document.querySelectorAll('.vx-pop, .vx-suggest, .vx-fmt, .vx-card').forEach(node => node.remove())
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('keydown', pickKey)
      document.removeEventListener('keydown', placingKey)
      document.removeEventListener('mousedown', pickOutside)
      document.removeEventListener('scroll', pickPlace, { capture: true })
      for (const type of ['copy', 'cut', 'paste']) document.removeEventListener(type, pickClipboard)
      resize.disconnect()
      host.replaceChildren()
    },
  }
}
