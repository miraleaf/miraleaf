import { footnoteRanges, romanNumeral, thanksRanges } from '@shared/texdoc.js'
import { createCitations } from './cite.js'

/**
 * Long documents and documents that are not in English, for the Visual view:
 * footnotes at the foot of the column they are marked in (and edited there),
 * chapters, parts, title pages and the table of contents of book-like classes,
 * page numbers and running heads, and Chinese / Japanese / Korean typesetting.
 * The engine calls in at a few places (see engine.js); citation styles are in cite.js.
 */

const CJK_RANGE = 'U+2E80-2FDF, U+3000-303F, U+3040-30FF, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF'
const local = names => names.map(name => `local("${name}")`).join(', ')
// ctex sets the body in Song, bold in Hei, emphasis in Kai and typewriter text in Fangsong: one family whose faces are those fonts.
const SONG = ['Songti SC', 'Songti SC Regular', 'STSongti-SC-Regular', 'STSong', 'SimSun', 'NSimSun', 'Noto Serif CJK SC', 'NotoSerifCJKsc-Regular', 'Source Han Serif SC', 'SourceHanSerifSC-Regular', 'Noto Serif SC', 'FandolSong-Regular', 'AR PL UMing CN']
const HEI = ['Heiti SC', 'Heiti SC Medium', 'STHeitiSC-Medium', 'STHeiti', 'PingFang SC', 'SimHei', 'Microsoft YaHei', 'Noto Sans CJK SC', 'NotoSansCJKsc-Regular', 'Source Han Sans SC', 'Noto Sans SC', 'FandolHei-Regular', 'WenQuanYi Zen Hei']
const KAI = ['Kaiti SC', 'Kaiti SC Regular', 'STKaitiSC-Regular', 'STKaiti', 'KaiTi', 'KaiTi_GB2312', 'FandolKai-Regular', 'AR PL UKai CN']
const FANG = ['STFangsong', 'FangSong', 'FangSong_GB2312', 'FandolFang-Regular']
const face = (family, names, extra = '') => `@font-face { font-family: "${family}"; src: ${local(names)}; unicode-range: ${CJK_RANGE}; ${extra} }`
const CJK_FAMILY = {
  zh: '"VX Song", "Songti SC", STSong, SimSun, "Noto Serif CJK SC", "Source Han Serif SC"',
  ja: '"Hiragino Mincho ProN", "Yu Mincho", "MS Mincho", "Noto Serif CJK JP", "Source Han Serif JP"',
  ko: 'AppleMyungjo, Batang, "Noto Serif CJK KR", "Source Han Serif KR"',
}
const LATIN = {
  times: '"Nimbus Roman", "TeX Gyre Termes", "Times New Roman", Times',
  cm: 'KaTeX_Main, "Latin Modern Roman", "CMU Serif", "Times New Roman"',
  palatino: '"TeX Gyre Pagella", Palatino, "Palatino Linotype", "Book Antiqua"',
  libertine: '"Linux Libertine", "Libertinus Serif", Georgia',
}

export const longCss = `
${face('VX Song', SONG)}
${face('VX Song', HEI, 'font-weight: bold;')}
${face('VX Song', KAI, 'font-style: italic;')}
${face('VX Song', HEI, 'font-weight: bold; font-style: italic;')}
${face('VX Fang', FANG)}
.vx.vx-cjk .vx-page, .vx.vx-cjk .vx-stage, .vx.vx-cjk .vx-preview-body { font-family: var(--cjk-family) !important; }
.vx.vx-cjk .vx-page, .vx.vx-cjk .vx-stage { hyphens: manual; -webkit-hyphens: manual; text-autospace: ideograph-alpha ideograph-numeric; }
.vx.vx-cjk code, .vx.vx-cjk .tt { font-family: var(--mono), "VX Fang", STFangsong, FangSong, monospace; }
.vx.vx-cjk .vh, .vx.vx-cjk .vch { line-height: 1.3; }
.vx.vx-cjk .vh .num, .vx.vx-cjk .vch .num { margin-right: 1em; }
.vx.vx-cjk .abshead { font-size: var(--smallsize, .9em) !important; }
.vx.vx-cjk .abs { font-size: var(--smallsize, .9em); line-height: var(--smalllead, 1.5); }
.vx.vx-cjk .vxlist li { margin: 4pt 0; }
.vx-body { display: flex; align-items: flex-start; }
.vx-col { flex: none; min-width: 0; }
.vx-top, .vx-ctop, .vx-cbot { display: flow-root; }
/* Floats where LaTeX puts them: \\floatsep between two, \\textfloatsep between them and the text, \\intextsep around one in the text. */
.vx .vx-ctop > *, .vx .vx-top > .vfloat { margin: 0 0 var(--floatsep, 12pt); }
.vx .vx-ctop > :last-child { margin-bottom: var(--textfloatsep, 20pt); }
.vx .vx-top > .vfloat { margin-bottom: var(--dblfloatsep, 12pt); }
.vx .vx-top > .vfloat:last-child { margin-bottom: var(--dbltextfloatsep, 20pt); }
.vx .vx-cbot > * { margin: var(--floatsep, 12pt) 0 0; }
.vx .vx-cbot > :first-child { margin-top: var(--textfloatsep, 20pt); }
.vx .vx-cols > .vfloat { margin: var(--intextsep, 12pt) 0; }
.vx .vx-cols > .vfloat:first-child { margin-top: 0; }
/* TeX drops the space above what stands first in a column (a heading, a list, a paragraph's \\parskip). */
.vx .vx-cols > :first-child:not(.vch):not(.vx-cont) { margin-top: 0 !important; }
/* Where a paragraph may break over two columns is decided as TeX decides it (engine.js, spill): a single line may stand alone. */
.vx .vx-cols, .vx .vx-cols .vp, .vx .vx-probe, .vx .vx-probe .vp { orphans: 1; widows: 1; }
/* A caption above a table: with the caption package the skip is under it, in the standard classes over it. */
.vx.vx-capover .vfloat .vcap.above { margin: 8pt 0 0; }
/* The box of a float as LaTeX measures it: nothing around what it holds, \\abovecaptionskip (10pt) and the depth of the last line with a caption below, the caption's own depth and \\lineskip with one above a table. */
.vx .vfloat .vsnip, .vx .vfloat .valg { margin-top: 0; margin-bottom: 0; }
.vx .vfloat .vcap { margin-top: var(--capskip, 12pt); }
.vx .vfloat .vcap.above { margin: 0 0 8pt; }
/* A column or a page of floats only: they stand in the middle, the space between them twice that above and below. */
.vx .vx-fpage { display: flex; flex-direction: column; box-sizing: border-box; overflow: hidden; }
.vx .vx-fpage > * { margin: 0 !important; flex: none; }
.vx .vx-fpage > .vx-spring { min-height: 0; }
.vx-fcol > .vx-clip, .vx-fcol > .vx-foot, .vx-fcol > .vx-cbot { display: none; }
.vx .vp.cont { margin-top: 0; }
.vx-foot { display: flex; align-items: flex-start; text-align: justify; }
.vx-footcol { flex: none; box-sizing: border-box; min-width: 0; }
.vx .vx-cont.vfn-part.first { clip-path: none; }
.vx-footcol:not(:empty) { padding-top: var(--footskip, 9pt); }
.vx-footcol:not(:empty)::before { content: ""; display: block; width: 40%; border-top: .4pt solid #111; margin-bottom: 2.6pt; }
.vx .vfn { font-size: var(--fnsize, 8pt); line-height: var(--fnlead, 9.5pt); text-indent: 0; }
.vx .vfn-mark { display: inline-block; min-width: 1.8em; text-align: right; user-select: none; -webkit-user-select: none; }
.vx .vfn-mark sup, .vx .tx.fn sup { font-size: .72em; line-height: 0; }
.vx .vfn-text { outline: none; border-radius: 2pt; }
.vx .tx.fnanchor { display: inline-block; width: 0; }
.vx .vch { text-indent: 0; text-align: left; hyphens: none; break-inside: avoid; font-weight: bold; padding-top: 50pt; margin-bottom: 40pt; line-height: 1.2; }
.vx .vch .pre { margin-bottom: 20pt; }
.vx .vch.center { text-align: center; }
.vx .vch.inline .pre { display: inline; margin: 0 1em 0 0; }
.vx .vch.inline .ttl { display: inline; }
.vx .vpart { text-indent: 0; text-align: center; hyphens: none; font-weight: bold; display: flex; flex-direction: column; justify-content: center; line-height: 1.2; box-sizing: border-box; }
.vx .vpart .pre { margin-bottom: 20pt; }
.vx .vpart.runin { display: block; text-align: left; margin: 18pt 0 12pt; }
.vx .vtitlepage { display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; text-indent: 0; hyphens: none; box-sizing: border-box; padding-bottom: 12%; }
.vx .vtitlepage h1 { font-weight: normal; line-height: 1.2; }
.vx .vtitlepage .authors, .vx .vtitlepage .date { margin-top: 1.6em; line-height: 1.3; }
.vx .vtitle .date { margin-top: 10pt; font-size: 12pt; line-height: 1.3; }
.vx .vtitle .authors .and { display: inline-block; width: 2.4em; }
.vx .vtoc { text-indent: 0; text-align: left; hyphens: none; }
.vx .vtoc .row { display: flex; align-items: baseline; }
.vx .vtoc .row .num { flex: none; }
.vx .vtoc .row .ttl { flex: 0 1 auto; min-width: 0; }
.vx .vtoc .row .dots { flex: 1; min-width: 1.5em; overflow: hidden; white-space: nowrap; margin: 0 .4em 0 .6em; letter-spacing: .42em; direction: rtl; text-align: left; font-weight: normal; }
.vx .vtoc .row .dots::before { content: "............................................................................................................................................................................................"; }
.vx .vtoc .row .gap { flex: 1; }
.vx .vtoc .row .pg { flex: none; min-width: 1.55em; text-align: right; }
.vx .vtoc .row.l0 { font-weight: bold; margin-top: 1em; }
.vx .vtoc .row.l0 .num { min-width: 1.5em; } .vx .vtoc .row.l1 .num { min-width: 2.3em; } .vx .vtoc .row.l2 .num { min-width: 3.2em; } .vx .vtoc .row.l3 .num { min-width: 4.1em; }
.vx .vtoc .row.l1 { padding-left: 1.5em; } .vx .vtoc .row.l2 { padding-left: 3.8em; } .vx .vtoc .row.l3 { padding-left: 7em; }
.vx .vtoc.flat .row.l0 { font-weight: normal; margin-top: 0; }
.vx.vx-cjk .vtoc .row.l0 .num { padding-right: 1em; }
.vx-head { position: absolute; display: flex; justify-content: space-between; align-items: baseline; font-size: var(--fs); line-height: 12pt; white-space: nowrap; overflow: hidden; }
.vx-head .mark { font-style: oblique; overflow: hidden; text-overflow: ellipsis; }
.vx.vx-cjk .vx-head .mark { font-style: normal; }
.vx-pageno.plain { font-size: var(--fs); color: #111; }
.vx .vbib.gb { text-indent: 0; padding-left: 0; display: flex; gap: .5em; text-align: justify; margin-top: 3pt; }
.vx .vbib.gb .label { flex: none; }
.vx .vbib.hang { text-indent: -1.5em; padding-left: 1.5em; text-align: justify; }
.vx .vbib.num { text-indent: 0; padding-left: 0; display: flex; gap: .6em; text-align: justify; }
.vx .vbib.num .label { flex: none; min-width: 1.6em; }
.vx .tx.cite sup { font-size: .72em; line-height: 0; }
`

const THANKS = ['∗', '†', '‡', '§', '¶', '‖', '∗∗', '††', '‡‡']
const HAN = '[\\u2e80-\\u2fdf\\u3000-\\u303f\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef]'
// xeCJK and ctex ignore a space or a line end between two CJK characters.
const CJK_GAP = new RegExp(`(${HAN})(\\s+)(?=${HAN})`, 'g')
const flat = text => String(text ?? '').replace(/\s+/g, ' ').trim()
const TOC_LEVEL = { part: -1, chapter: 0, section: 1, subsection: 2, subsubsection: 3 }

export function createLong({ make, esc, chip, inline, editable, twin, getState, sizeOf, pxPerPt, isPreview }) {
  const cite = createCitations({ esc, chip, inline, getState, note: text => registerNote({ html: text }) })

  /* ------------------------------ set-up ------------------------------ */

  /** Called once per render, right after the document is parsed. */
  function reset(state, root, host) {
    const layout = state.layout
    Object.assign(state, { notes: [], thanks: 0, inNote: false, firstElement: new Map(), tocRows: [], sheets: [], held: null })
    root.classList.toggle('vx-cjk', Boolean(layout.cjk))
    root.classList.toggle('vx-book', Boolean(layout.chapters))
    const tag = { zh: 'zh-CN', ja: 'ja', ko: 'ko' }[layout.cjk] ?? ({ fr: 'fr', de: 'de', es: 'es', it: 'it', pt: 'pt' }[layout.lang] ?? 'en')
    root.lang = tag
    if (layout.cjk) root.style.setProperty('--cjk-family', `${LATIN[layout.font] ?? LATIN.times}, ${CJK_FAMILY[layout.cjk] ?? CJK_FAMILY.zh}, serif`)
    const size = layout.sizes.footnotesize ?? layout.size * 0.8
    // \footnotesize keeps the ratio of the body's leading (8/9.5 at 10pt; a stretched body stretches its notes too).
    const lead = layout.sizeOverrides?.footnotesize?.leading ?? size * ({ 10: 9.5 / 8, 11: 11 / 9, 12: 12 / 10 }[Math.round(layout.size)] ?? 1.2) * (layout.stretch ?? 1)
    root.style.setProperty('--fnsize', `${size}pt`)
    root.style.setProperty('--fnlead', `${lead}pt`)
    state.fnlead = lead
    if (layout.sizeOverrides?.small) { root.style.setProperty('--smallsize', `${layout.sizeOverrides.small.size}pt`); root.style.setProperty('--smalllead', `${layout.sizeOverrides.small.leading}pt`) } else { root.style.removeProperty('--smallsize'); root.style.removeProperty('--smalllead') }
    root.style.setProperty('--footskip', `${{ 10: 9, 11: 10, 12: 10.8 }[Math.round(layout.size)] ?? 9}pt`)
    cite.reset(state)
  }

  /** Text of a CJK document: white space between two CJK characters is kept in the source and not shown. */
  function text(value, showText) {
    if (!getState()?.layout.cjk) return showText(value)
    let out = ''
    let last = 0
    for (const match of value.matchAll(CJK_GAP)) {
      const start = match.index + match[1].length
      out += `${showText(value.slice(last, start))}<span class="tx hidden" contenteditable="false" data-tex="${esc(match[2])}"></span>`
      last = start + match[2].length
    }
    return out + showText(value.slice(last))
  }

  /* ----------------------------- footnotes ---------------------------- */

  function registerNote(note) {
    const state = getState()
    return state.notes.push({ label: '', source: null, range: null, element: null, ...note }) - 1
  }

  /** \footnote, \footnotemark, \footnotetext and \thanks as they appear in the running text. */
  function footnote(node) {
    const state = getState()
    const { name, args, raw } = node
    const first = args.find(arg => !arg.optional)?.value ?? ''
    const optional = args.find(arg => arg.optional)?.value?.trim()
    if (name === 'thanks') {
      // \thanks: a note of the title block, marked with a symbol and printed at the foot of the title's page.
      state.thanks += 1
      const symbol = THANKS[(state.thanks - 1) % THANKS.length]
      if (isPreview() || state.inNote || !state.notes) return chip(raw, `<sup>${symbol}</sup>`, 'fn', flat(first))
      const index = registerNote({ label: symbol, source: first, thanks: true })
      return `<span class="tx fn" contenteditable="false" data-tex="${esc(raw)}" data-fn="${index}" title="${esc(flat(first))}"><sup>${esc(symbol)}</sup></span>`
    }
    // A preview, or a note inside a note: there is no page foot to put it on.
    if (isPreview() || state.inNote || !state.notes) {
      if (name === 'footnotetext') return chip(raw, '', 'hidden')
      return chip(raw, `<sup>${esc(optional ?? String(state.footnotes + 1))}</sup>`, 'fn', flat(first))
    }
    if (name === 'footnotetext') {
      // The text of an earlier \footnotemark: of the one with that number, else of the oldest that still waits.
      const waiting = state.notes.findIndex(note => note.source === null && !note.html && (optional === undefined || note.label === optional))
      if (waiting >= 0) {
        state.notes[waiting].source = first
        return `<span class="tx hidden" contenteditable="false" data-tex="${esc(raw)}" data-fnsrc="${waiting}"></span>`
      }
      const index = registerNote({ label: optional ?? String(state.footnotes), source: first })
      return `<span class="tx fnanchor" contenteditable="false" data-tex="${esc(raw)}" data-fn="${index}" data-fnsrc="${index}"></span>`
    }
    let label = optional
    if (!/^\d+$/.test(label ?? '')) { state.footnotes += 1; label = String(state.footnotes) }
    const index = registerNote({ label, source: name === 'footnote' ? first : null })
    return `<span class="tx fn" contenteditable="false" data-tex="${esc(raw)}" data-fn="${index}"${name === 'footnote' ? ` data-fnsrc="${index}" title="${esc(flat(first))}"` : ''}><sup>${esc(label)}</sup></span>`
  }

  /** Commands this module draws; null leaves the command to the engine. */
  function command(node, depth) {
    if (node.name === 'footnote' || node.name === 'footnotemark' || node.name === 'footnotetext' || node.name === 'thanks') return footnote(node)
    // Settings that print nothing where they stand.
    if (/^(bibliographystyle|citestyle|addbibresource|ctexset|pagestyle|thispagestyle|pagenumbering|zihao)$/.test(node.name)) return chip(node.raw, '', 'hidden')
    return cite.command(node, depth)
  }

  /**
   * Tell the notes marked inside `element` (an editor of the source range
   * `range`) where their text is in the file, so that each can be edited at
   * the foot of the page. Counts must agree; otherwise those notes are read-only.
   */
  function bindNotes(element, range) {
    const state = getState()
    if (!state?.notes?.length || !range?.file) return
    const chips = [...element.querySelectorAll('[data-fnsrc]')].filter(node => !node.closest('.vx-ui'))
    if (!chips.length) return
    const source = state.texts[range.file]
    if (typeof source !== 'string') return
    const found = footnoteRanges(source.slice(range.start, range.end))
    if (found.length !== chips.length) return
    chips.forEach((node, index) => {
      const note = state.notes[Number(node.dataset.fnsrc)]
      if (!note || note.range) return
      const start = range.start + found[index].textStart
      note.range = { file: range.file, start, end: range.start + found[index].textEnd, line: source.slice(0, start).split('\n').length }
    })
  }

  /** The notes of the title block (\thanks) are told where their text is in the main file, so that they are edited at the foot of the page too. */
  function bindThanks(element) {
    const state = getState()
    const file = state.doc?.main
    const source = state.texts?.[file]
    if (typeof source !== 'string') return
    const notes = marksOf(element).map(noteOf).filter(note => note?.thanks && !note.range)
    if (!notes.length) return
    const found = thanksRanges(source)
    if (found.length !== notes.length) return
    notes.forEach((note, index) => { note.range = { file, start: found[index].textStart, end: found[index].textEnd, line: source.slice(0, found[index].textStart).split('\n').length } })
  }

  function noteElement(note) {
    if (note.element) return note.element
    const state = getState()
    const box = make('div', 'vfn')
    const mark = make('span', 'vfn-mark vx-ui', `<sup>${esc(note.label)}</sup>`)
    mark.contentEditable = 'false'
    const body = make('span', 'vfn-text')
    state.inNote = true
    try { body.innerHTML = note.html ?? inline(note.source ?? '') } finally { state.inNote = false }
    box.append(mark, body)
    if (note.range && !note.html) editable(body, note.range)
    note.element = box
    return box
  }

  /* ------------------------- footnotes on a page ---------------------- */

  /** A new page: it is numbered and headed when all pages are laid out (finish). */
  function initPage(sheet) {
    getState().sheets.push(sheet)
  }

  /** The foot of a column: its own notes, under its own text (in one-column text the column is the page). */
  function initColumn(record) {
    const { layout } = getState()
    const foot = make('div', 'vx-foot')
    foot.style.width = `${layout.columnWidth}pt`
    const stack = make('div', 'vx-footcol')
    stack.style.width = `${layout.columnWidth}pt`
    foot.append(stack)
    Object.assign(record, { foot, notes: [], shrink: 0 })
    return foot
  }

  /** Height the notes of a column take from its text, in pt. */
  const reserved = record => record.foot ? record.foot.offsetHeight / pxPerPt() + record.shrink : 0

  const marksOf = element => element.querySelectorAll ? [...element.querySelectorAll('.tx[data-fn]')].filter(node => !node.closest('.vx-ui')) : []
  const noteOf = mark => getState().notes[Number(mark.dataset.fn)]
  const noteLine = () => (getState().fnlead ?? 9.5) * pxPerPt()

  /**
   * What an entry of a column's notes is drawn as: the note; the first `show` px of
   * a note that is split over two columns (a window on the note itself); or what is
   * left of one that began in the column before (a window on a second, live copy).
   */
  function drawn(item) {
    const box = noteElement(item.note)
    const body = box.querySelector('.vfn-text')
    if (item.show === undefined && item.rest === undefined) return box
    const part = make('div', `vx-cont vfn-part${item.rest === undefined ? ' first' : ''}`)
    if (item.rest === undefined) {
      part.style.cssText = `height:${item.show}px;overflow:hidden`
      part.append(box)
      return part
    }
    const copy = box.cloneNode(true)
    const text = copy.querySelector('.vfn-text')
    text.removeAttribute('contenteditable')
    if (body.isContentEditable && body.range) twin(body, text)
    else if (body.range) text.range = body.range
    part.style.cssText = `height:${Math.max(0, item.total - item.rest)}px;overflow:hidden`
    copy.style.marginTop = `${-item.rest}px`
    part.append(copy)
    return part
  }

  /** Draw the notes of a column and size its text. */
  function settle(record, size) {
    const stack = record.foot.firstElementChild
    stack.replaceChildren()
    for (const item of record.notes) if (item.note) stack.append(drawn(item))
    size(record)
  }

  /**
   * `element` was just added to the text of column `record` and carries `marks`.
   * Decide how many of its notes this column takes: a note goes where its mark
   * is, so room is taken from the text for it, which may push the mark's own
   * line to the next column — then the note follows it there. When a line fits
   * only without its note, the note is split as TeX splits it: the lines of it
   * that fit stand here and the rest heads the notes of the next column; when
   * not even one line of it fits, the text ends above that line.
   * Returns the number of marks (from the first) whose notes are in this column.
   */
  function fit(record, element, marks, size) {
    const state = getState()
    const base = record.notes.length
    const line = state.layout.leading
    const edge = () => record.cols.getBoundingClientRect().right + 1
    const visible = mark => { const rect = mark.getBoundingClientRect(); return !(rect.width || rect.height) || rect.left < edge() }
    const onPage = () => marks.filter(visible).length
    const place = (count, part = null) => {
      record.notes.length = base
      for (const mark of marks.slice(0, count)) record.notes.push({ note: noteOf(mark), mark })
      if (part) record.notes.push(part)
      record.shrink = 0
      settle(record, size)
    }
    let take = marks.length
    for (;;) {
      place(take)
      let here = onPage()
      if (here === take) break
      if (here > take) {
        const mark = marks[take]
        const note = noteOf(mark)
        const split = note ? splitNote(record, mark, note, place, take, visible) : null
        if (split) {
          take += 1
          state.held = { note, rest: split.show, total: split.total, from: record }
          // Notes after a split one wait for the next column: the text ends above their lines.
          for (let step = 0; step < 24 && onPage() > take; step += 1) {
            record.shrink += line / 4
            size(record)
            if (!visible(mark)) { record.shrink -= line / 4; size(record); break }
          }
          break
        }
        place(take)
        here = onPage()
        for (let step = 0; step < 24 && here > take; step += 1) { record.shrink += line / 4; size(record); here = onPage() }
        if (here >= take) break
      }
      take = Math.max(0, Math.min(take - 1, here))
    }
    return take
  }

  /** The most lines of `note` that leave the line of its `mark` in the column; null when not one does, or the note is a single line. */
  function splitNote(record, mark, note, place, take, visible) {
    const unit = noteLine()
    place(take + 1)
    const total = noteElement(note).offsetHeight
    const lines = Math.round(total / unit)
    if (lines < 2) return null
    place(take)
    if (!visible(mark)) return null
    // Room under the line of the mark, less the rule and the space above the first note.
    const below = record.cols.getBoundingClientRect().bottom - mark.getBoundingClientRect().bottom
    for (let keep = Math.min(lines - 1, Math.floor(below / unit) + 1); keep >= 1; keep -= 1) {
      place(take, { note, mark, show: keep * unit, total })
      if (visible(mark)) return { show: keep * unit, total }
    }
    return null
  }

  /** Take the notes of `element` off the column again (it moves to the next one). */
  function unfit(record, count, size) {
    const state = getState()
    const removed = record.notes.splice(Math.max(0, record.notes.length - count))
    if (state.held && removed.some(item => item.show !== undefined && item.note === state.held.note)) state.held = null
    record.shrink = 0
    settle(record, size)
  }

  /** Notes whose marks are in `holder` (a float at the top, or the rest of a paragraph that continues here), from mark `from` on. */
  function carry(record, holder, from, size) {
    const marks = marksOf(holder).slice(from)
    if (!marks.length) return
    for (const mark of marks) record.notes.push({ note: noteOf(mark), mark })
    record.shrink = 0
    settle(record, size)
  }

  /** A column of text starts: what is left of a note split in the column before heads its notes. */
  function startColumn(record, size) {
    const state = getState()
    if (!state.held || state.held.from === record) return
    const { note, rest, total } = state.held
    state.held = null
    record.notes.unshift({ note, rest, total })
    settle(record, size)
  }
  const holding = () => Boolean(getState().held)

  /* --------------------- chapters, parts, title page ------------------ */

  const upper = text => String(text ?? '').toUpperCase()

  function plainText(source) {
    const state = getState()
    const holder = make('span')
    state.inNote = true
    try { holder.innerHTML = inline(source) } finally { state.inNote = false }
    for (const node of holder.querySelectorAll('.tx.hidden, .tx.fn')) node.remove()
    return holder.textContent.replace(/\s+/g, ' ').trim()
  }

  function chapterElement(block) {
    const state = getState()
    const layout = state.layout
    const inlinePrefix = Array.isArray(layout.names.chapter) || layout.ctexHeadings
    const box = make('div', `vch${layout.ctexHeadings ? ' center' : ''}${inlinePrefix ? ' inline' : ''}`)
    const title = make('div', 'ttl')
    title.style.fontSize = sizeOf(inlinePrefix ? 'huge' : 'Huge')
    if (block.prefix) {
      const pre = make('div', 'pre', esc(block.prefix))
      pre.style.fontSize = sizeOf('huge')
      box.append(pre)
    }
    const text = make('span', '', inline(block.text.source))
    editable(text, { file: block.file, line: block.line, start: block.text.start, end: block.text.end })
    title.append(text)
    box.append(title)
    box.breakBefore = 'page'
    box.opening = true
    box.rightPage = true
    // \chapter: no float goes above the heading (\@topnum is set to zero for the page).
    box.noTop = true
    // The running head of the pages that follow: "CHAPTER 2. COUNTING ANNOTATIONS"; \chapter* leaves it alone.
    if (!block.starred) box.headText = block.prefix ? (inlinePrefix ? `${block.prefix}  ${plainText(block.text.source)}` : upper(`${block.prefix}. ${plainText(block.text.source)}`)) : upper(plainText(block.text.source))
    if (block.number && layout.within?.footnote === 'chapter') state.footnotes = 0
    return box
  }

  function partElement(block) {
    const layout = getState().layout
    const own = layout.chapters
    const box = make('div', `vpart${own ? '' : ' runin'}`)
    if (block.prefix) {
      const pre = make('div', 'pre', esc(block.prefix))
      pre.style.fontSize = sizeOf(own ? 'huge' : 'Large')
      box.append(pre)
    }
    const title = make('div', 'ttl')
    title.style.fontSize = sizeOf(own ? 'Huge' : 'huge')
    const text = make('span', '', inline(block.text.source))
    editable(text, { file: block.file, line: block.line, start: block.text.start, end: block.text.end })
    title.append(text)
    box.append(title)
    if (own) { box.style.minHeight = `${layout.text[1] - 4}pt`; box.breakBefore = 'page'; box.ownPage = true; box.opening = true; box.rightPage = true }
    return box
  }

  const authorsHtml = source => inline(String(source ?? '').replace(/\\footnote\{(?:[^{}]|\{[^{}]*\})*\}/g, '').replace(/\\(and|And|AND)\b/g, '\u0000')).replace(/\u0000/g, '<span class="and"></span>')

  /** \maketitle of a class with a title page: title, author and date in the middle of a page of their own. */
  function titlePage(block) {
    const state = getState()
    const layout = state.layout
    const box = make('div', 'vtitlepage')
    box.style.minHeight = `${layout.text[1] - 4}pt`
    const title = make('h1', '', inline(state.preamble.title ?? ''))
    title.style.fontSize = sizeOf('LARGE')
    const authors = make('div', 'authors', authorsHtml(state.preamble.author))
    authors.style.fontSize = sizeOf('large')
    box.append(title, authors)
    const dated = state.preamble.date ?? '\\today'
    if (dated.trim()) { const date = make('div', 'date', inline(dated)); date.style.fontSize = sizeOf('large'); box.append(date) }
    Object.assign(box, { wide: false, block, breakBefore: 'page', ownPage: true, bare: true })
    return box
  }

  /** The title block of a CJK article: as the engine draws it, with the date that ctex prints under the authors. */
  function cjkTitle(block) {
    const state = getState()
    const layout = state.layout
    const [size, align, weight] = layout.title
    const box = make('div', `vtitle ${align}`)
    box.style.paddingBottom = '14pt'
    const title = make('h1', '', inline(state.preamble.title ?? ''))
    title.style.cssText = `font-size:${sizeOf(size)};font-weight:${weight === 'bold' ? 'bold' : 'normal'}`
    const authors = make('div', 'authors', authorsHtml(state.preamble.author))
    box.append(title, authors)
    // ctex prints the date under the authors as the standard classes do: today's when \date does not say, none for \date{}.
    const dated = state.preamble.date ?? '\\today'
    if (dated.trim()) box.append(make('div', 'date', inline(dated)))
    Object.assign(box, { wide: true, block, opening: true })
    return box
  }

  /* --------------------------- table of contents ---------------------- */

  function headingBox(text, block, { chapter }) {
    const layout = getState().layout
    if (chapter) {
      const box = make('div', `vch${layout.ctexHeadings ? ' center' : ''}`)
      const title = make('div', 'ttl', esc(text))
      title.style.fontSize = sizeOf(layout.ctexHeadings ? 'huge' : 'Huge')
      box.append(title)
      Object.assign(box, { breakBefore: 'page', opening: true, rightPage: true, noTop: true, headText: upper(text) })
      return box
    }
    const head = make('h2', `vh ${layout.section[1]}`, esc(text))
    head.style.cssText = `font-size:${sizeOf(layout.section[0])};margin:11pt 0 5pt`
    return head
  }

  function tocElements(block) {
    const state = getState()
    const layout = state.layout
    const names = layout.names
    const title = block.kind === 'lof' ? names.listfigure : block.kind === 'lot' ? names.listtable : names.contents
    const head = headingBox(title, block, { chapter: layout.chapters })
    const list = make('div', `vtoc${block.kind === 'toc' ? '' : ' flat'}`)
    const depth = Number(state.preamble.raw.match(/\\setcounter\{tocdepth\}\{(-?\d+)\}/)?.[1] ?? (layout.chapters ? 2 : 3))
    const top = layout.chapters ? 0 : 1
    const row = (level, number, html, target, leaders) => {
      const item = make('div', `row l${level}`)
      if (number) item.append(make('span', 'num', esc(number)))
      item.append(make('span', 'ttl', html), make('span', leaders ? 'dots' : 'gap'))
      const page = make('span', 'pg')
      item.append(page)
      state.tocRows.push({ page, target })
      list.append(item)
    }
    state.inNote = true
    try {
      for (const item of state.doc.blocks) {
        if (block.kind === 'toc') {
          if (item.type !== 'heading' || item.starred) continue
          const level = TOC_LEVEL[item.level]
          if (level > depth || (item.level === 'part' && !item.number)) continue
          // An unnumbered chapter of the front or back matter is listed; a section below the numbering depth is too.
          const shown = Math.max(0, level - top)
          const chinese = Array.isArray(names.chapter) && (item.level === 'chapter' || item.level === 'part')
          // Section numbers as the class prints them in a reference ("II-A" in IEEEtran).
          row(shown, item.level === 'part' || chinese ? item.prefix : item.level === 'chapter' ? item.number : state.forms?.reference(item.number) ?? item.number, inline(item.text.source), item, shown > 0)
        } else if (item.type === (block.kind === 'lof' ? 'figure' : 'table') && item.caption && item.caption.short !== '') {
          // The list prints the short caption where the float gives one — \caption[short]{long}; an empty one keeps the float out of the list — and a table's number as the class does.
          row(0, String(block.kind === 'lot' ? state.forms?.table(item.number) ?? item.number : item.number), inline(item.caption.short ?? item.caption.source), item, true)
        }
      }
    } finally { state.inNote = false }
    for (const node of list.querySelectorAll('.tx.fn, [contenteditable="true"]')) node.remove()
    list.contentEditable = 'false'
    return [head, list]
  }

  /** Blocks this module builds; null leaves the block to the engine. */
  function block(item) {
    const state = getState()
    const layout = state.layout
    if (item.type === 'heading' && item.level === 'chapter') return [chapterElement(item)]
    if (item.type === 'heading' && item.level === 'part') return [partElement(item)]
    if (item.type === 'title' && item.page) return [titlePage(item)]
    if (item.type === 'title' && layout.cjk) return [cjkTitle(item)]
    if (item.type === 'toc') return tocElements(item)
    if (item.type === 'bibliography') {
      const list = cite.bibliography(item, { make, tag: element => element })
      if (!list) return null
      const title = item.title ?? (layout.chapters ? layout.names.bib : layout.names.ref)
      return [...(item.noHeading ? [] : [headingBox(title, item, { chapter: layout.chapters })]), ...list]
    }
    return null
  }

  /**
   * What a block means for the pages, set on its first element: a break before
   * it, the part of the book it is in. Returns false for blocks that draw nothing.
   */
  function flow(item, flowState) {
    if (item.type === 'break') {
      if (item.kind === 'barrier') { flowState.barrier = true; return false }
      flowState.break = flowState.break === 'page' ? 'page' : item.kind
      // \clearpage puts out the floats that wait; \newpage only ends the page.
      if (item.kind === 'page') flowState.clear = true
      return false
    }
    if (item.type === 'matter') { flowState.matter = item.value; flowState.break = 'page'; flowState.clear = true; flowState.right = true; return false }
    if (item.type === 'pagestyle') { flowState.style = item.value; return false }
    return true
  }

  function mark(element, item, flowState) {
    const state = getState()
    if (!state.firstElement.has(item)) state.firstElement.set(item, element)
    if (flowState.matter) element.matter = flowState.matter
    // A chapter, a part, a title page: \clearpage comes with them.
    if (element.breakBefore === 'page') element.clearFloats = true
    if (flowState.break) {
      if (flowState.break === 'column' && state.layout.columns > 1 && !element.breakBefore) element.breakBefore = 'column'
      else element.breakBefore = 'page'
      flowState.break = null
    }
    if (flowState.clear) { element.clearFloats = true; flowState.clear = false }
    // \FloatBarrier; the AAAI style puts one before the references.
    if (flowState.barrier || (item.type === 'bibliography' && state.layout.name === 'AAAI' && state.firstElement.get(item) === element)) { element.barrier = true; flowState.barrier = false }
    if (item.type === 'title') {
      bindThanks(element)
      // \maketitle: no float above the title — the standard classes say so; AAAI's and IEEEtran's two-column titles do not.
      if (!(state.layout.columns > 1 && /^(AAAI|IEEE)$/.test(state.layout.name ?? ''))) element.noTop = true
    }
    if (flowState.right) { element.rightPage = true; flowState.right = false }
    // \thispagestyle: the page this element lands on has no number (empty) or only the number (plain).
    if (flowState.style) { if (flowState.style === 'empty') element.unnumbered = true; else if (flowState.style === 'plain') element.opening = true; flowState.style = null }
    if (element.ownPage) { flowState.break = 'page'; flowState.clear = true }
    // An article with running heads (ctexart) names the section on top of the page.
    if (!state.layout.chapters && state.layout.headings === 'headings' && item.type === 'heading' && item.level === 'section' && element.headText === undefined) element.headText = `${item.number ? `${item.number}  ` : ''}${plainText(item.text.source)}`
    // A two-sided book names the section on its right-hand pages.
    if (state.layout.chapters && state.layout.twoside && state.layout.headings === 'headings' && item.type === 'heading' && item.level === 'section' && item.number) element.sectionText = upper(`${item.number}. ${plainText(item.text.source)}`)
  }

  /* -------------------- page numbers and running heads ---------------- */

  /** After the pages are laid out: number them, write the running heads, fill in the table of contents. */
  function finish() {
    const state = getState()
    const layout = state.layout
    const sheets = state.sheets.filter(sheet => sheet.page.isConnected)
    const bySheet = new Map(sheets.map(sheet => [sheet.page, sheet]))
    for (const sheet of sheets) Object.assign(sheet, { opening: false, bare: false, unnumbered: false, heads: [], sections: [], matter: undefined })
    for (const element of state.elements) {
      const sheet = bySheet.get(element.closest?.('.vx-page'))
      if (!sheet) continue
      if (sheet.matter === undefined) sheet.matter = element.matter ?? null
      if (element.opening) sheet.opening = true
      if (element.bare) sheet.bare = true
      if (element.unnumbered) sheet.unnumbered = true
      if (element.headText !== undefined) { sheet.heads.push(element.headText); sheet.sections.push(null) }
      if (element.sectionText !== undefined) sheet.sections.push(element.sectionText)
    }
    let count = 0
    let matter = null
    let head = ''
    let section = ''
    for (const sheet of sheets) {
      const now = sheet.matter === undefined ? matter : sheet.matter
      // The main matter starts again at 1, in arabic numbers.
      if (now !== matter) { if (now === 'main' || (now === 'front' && matter === null)) count = 0; matter = now }
      count += 1
      sheet.label = matter === 'front' ? romanNumeral(count).toLowerCase() : String(count)
      // A one-sided title page is not counted.
      if (sheet.bare && !layout.twoside) count = 0
      const running = sheet.heads[0] ?? head
      if (sheet.heads.length) head = sheet.heads[sheet.heads.length - 1]
      // The first section that starts on the page, else the one that runs on from the page before; a new chapter clears it.
      const first = sheet.sections.find(value => value !== null)
      const runningSection = sheet.sections[0] === null ? (first ?? '') : (first ?? section)
      for (const value of sheet.sections) section = value ?? ''
      sheet.head?.remove()
      sheet.head = null
      // Two-sided: the inner margin changes sides with the page.
      const left = layout.margin.leftEven !== undefined && count % 2 === 0 ? layout.margin.leftEven : layout.margin.left
      if (layout.margin.leftEven !== undefined) {
        sheet.page.style.paddingLeft = `${left}pt`
        sheet.page.style.paddingRight = `${layout.page[0] - left - layout.text[0]}pt`
        sheet.number.style.cssText = `left:${left}pt;right:auto;width:${layout.text[0]}pt`
      }
      const silent = sheet.bare || sheet.blank || sheet.unnumbered
      const headed = layout.headings === 'headings' && !sheet.opening && !silent
      sheet.number.textContent = silent || headed ? '' : sheet.label
      sheet.number.classList.toggle('plain', Boolean(layout.headings))
      if (headed && layout.margin.top > 40) {
        const even = layout.twoside && count % 2 === 0
        const bar = make('div', 'vx-head', `<span class="mark">${esc(layout.twoside && layout.chapters && !even ? runningSection : running)}</span><span>${esc(sheet.label)}</span>`)
        bar.style.cssText = `left:${left}pt;width:${layout.text[0]}pt;top:${layout.margin.top - 25 - 12}pt`
        if (even) bar.style.flexDirection = 'row-reverse'
        sheet.page.append(bar)
        sheet.head = bar
      }
    }
    for (const row of state.tocRows) {
      const element = state.firstElement.get(row.target)
      row.page.textContent = bySheet.get(element?.closest?.('.vx-page'))?.label ?? ''
    }
  }

  return { reset, text, command, bindNotes, block, flow, mark, initPage, initColumn, startColumn, holding, reserved, marksOf, fit, unfit, carry, finish }
}
