import { align, wordChanges } from '@shared/align.js'
import { reviewParts } from '@shared/hunks.js'
import { placeProposals } from '@shared/proposal-place.js'
import { byline } from '../commentIdentity.js'
import { decideEdit } from '../reviewActions.js'
import { api } from '../api.js'
import { aiMarkup } from '../aiMarkup.js'

/**
 * Comments and edit proposals on the Visual pages.
 *
 * A page element that edits a source range (a paragraph, a heading, a caption,
 * a list item, a table cell) shows that range through `inline()`, so its own
 * serialisation is the source up to spacing, comments and quote characters.
 * Aligning the two gives a position on the page for a source offset and back:
 * comments and the words a proposal removes are painted with the CSS Custom
 * Highlight API (no node is added, so editing and pagination are untouched);
 * the words a proposal adds are `vx-ui` widgets, which the serialiser skips.
 */

export const marksCss = `
::highlight(vx-comment) { background-color: rgba(238, 190, 50, .34); }
::highlight(vx-comment-on) { background-color: rgba(238, 170, 20, .66); }
::highlight(vx-del) { background-color: rgba(214, 60, 60, .15); color: #a3171f; text-decoration: line-through; }
::highlight(vx-pending) { background-color: rgba(59, 63, 166, .24); }
.vx .vx-ins { background: rgba(46, 160, 90, .2); color: #0a5a2c; border-bottom: 1pt solid rgba(46, 160, 90, .8); border-radius: 1.5pt; cursor: pointer; }
.vx .vx-ins:hover { background: rgba(46, 160, 90, .34); }
.vx .vx-ghost { background: rgba(46, 160, 90, .14); color: #0a5a2c; box-shadow: -3pt 0 0 rgba(46, 160, 90, .8); cursor: pointer; }
.vx .vx-ghost pre { font: 7.5pt/1.35 var(--mono); white-space: pre-wrap; margin: 0; }
.vx .vx-hunk { position: relative; outline: 1.2pt dashed rgba(46, 160, 90, .9); outline-offset: 2pt; cursor: pointer; }
.vx .vx-hunk::after { content: '✎'; position: absolute; left: 0; top: -8pt; font: 600 6.5pt var(--ui); color: #fff; background: #2e9f5a; border-radius: 3pt; padding: .5pt 4pt; text-indent: 0; line-height: 1.3; }
.vx-fmt .sep { width: 1px; background: rgba(255,255,255,.28); margin: 3px 3px; }
.vx-card { position: fixed; z-index: 70; width: 340px; max-width: 92vw; max-height: 70vh; overflow: auto; background: #fff; color: #1c1d2b; border: 1px solid #d3d5e6; border-radius: 10px; box-shadow: 0 10px 30px rgba(20,22,60,.22); font: 13px/1.45 system-ui, sans-serif; padding: 10px 12px; }
.vx-card .head { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #666a85; margin-bottom: 4px; }
.vx-card .head b { color: #1c1d2b; } .vx-card .head .grow { flex: 1; }
.vx-card .x { border: 0; background: none; color: #8a8ea8; cursor: pointer; font-size: 15px; line-height: 1; padding: 0 2px; }
.vx-card > blockquote { margin: 4px 0 8px; padding: 2px 8px; border-left: 3px solid #e2b93a; color: #555872; font-size: 12px; max-height: 5.8em; overflow: hidden; }
.vx-card p { margin: 0 0 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
.vx-card.vx-discussion { width: 365px; padding:15px; border-radius:14px; font:14px/1.48 var(--sans,system-ui); }
.vx-card.vx-discussion .head {margin-bottom:10px;gap:9px}
.vx-card.vx-discussion .head .stamp {font-size:11.5px;color:#686b7e}
.vx-card.vx-discussion .head b {font-size:14px;overflow-wrap:anywhere}
.vx-card .mark-author {display:grid;place-items:center;flex:none;border-radius:50%;color:white;font-weight:600;width:25px;height:25px;}
.vx-card .reply .head {margin-bottom:4px}
.vx-card .reply p {margin-bottom:0}
.vx-card.vx-discussion textarea {border-radius:8px;padding:8px 10px;margin-top:5px;font-size:13px;}
.vx-card.vx-discussion .submit {margin-left:auto}
.vx-card .reply { font-size: 14px; margin: 10px 0 10px 12px; padding-left: 12px; border-left: 2px solid #e4e5f0; white-space: pre-wrap; overflow-wrap: anywhere; }
.vx-card textarea, .vx-card input { width: 100%; box-sizing: border-box; font: inherit; font-size: 12.5px; border: 1px solid #cfd1e3; border-radius: 6px; padding: 5px 7px; outline: none; resize: vertical; background: #fff; color: inherit; }
.vx-card textarea:focus, .vx-card input:focus { border-color: #3b3fa6; }
.vx-card .row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; align-items: center; }
.vx-card button.act { font: 600 12px system-ui, sans-serif; border: 1px solid #cfd1e3; background: #fff; color: #2a2c44; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
.vx-card button.act:hover { background: #f1f2fb; } .vx-card button.act:disabled { opacity: .5; cursor: default; }
.vx-card button.act.primary { background: #3b3fa6; border-color: #3b3fa6; color: #fff; } .vx-card button.act.primary:hover { background: #30348c; }
.vx-card button.act.danger { color: #b3202a; }
.vx-card button.act.answer { display: block; width: 100%; text-align: left; margin: 0 0 7px; border-color: rgba(46, 160, 90, .6); background: rgba(46, 160, 90, .1); color: #0a5a2c; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vx-card .chips { display: flex; flex-wrap: wrap; gap: 5px; margin: 0 0 7px; }
.vx-card .chips button { font: 12px system-ui, sans-serif; border: 1px solid #d6d8ea; background: #f6f6fc; color: #2a2c44; border-radius: 999px; padding: 2px 9px; cursor: pointer; }
.vx-card .chips button:hover { background: #e9eafa; }
.vx-card .diff { font: 11.5px/1.45 ui-monospace, Menlo, monospace; border: 1px solid #e4e5f0; border-radius: 6px; overflow: hidden; margin: 4px 0; }
.vx-card .diff div { padding: 1px 7px; white-space: pre-wrap; overflow-wrap: anywhere; }
.vx-card .diff .del { background: #fdecec; color: #8f1820; } .vx-card .diff .add { background: #e8f6ec; color: #0c5a2b; }
.vx-card .err { color: #b3202a; font-size: 12px; margin-top: 6px; }
.vx-card .muted { color: #7a7e98; font-size: 12px; }
`

const NAMES = ['vx-comment', 'vx-comment-on', 'vx-del', 'vx-pending']
// Source spans that are one chip on the page: a change inside one is shown as a change of the whole span.
const ATOM = /\$[^$]*\$|\\\([\s\S]*?\\\)|\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|url|href|footnote)\*?(?:\[[^\]]*\])*\{[^}]*\}/g

export function createMarks({ root, host, projectId, canEdit, userId = null, L, make, esc, texText, inline, getState, fileOf, onAskAgent, onSelection, onActiveComment, repaginate }) {
  const supported = typeof globalThis.Highlight === 'function' && Boolean(globalThis.CSS?.highlights)
  let comments = []
  let activeComment = null
  let proposals = []
  let deletions = []   // source ranges a proposal removes, per hunk
  let hits = []        // painted ranges that answer a click
  let pending = null   // the selection a comment or request is being written about
  let card = null

  /* ------------------------- source <-> page ------------------------- */

  const wrapOf = element => element.dataset.cmd ? [`\\${element.dataset.cmd}{`, '}']
    : element.dataset.group !== undefined ? ['{', '}']
      : /^(B|STRONG)$/.test(element.tagName) ? ['\\textbf{', '}']
        : /^(I|EM)$/.test(element.tagName) ? ['\\emph{', '}']
          : element.tagName === 'U' ? ['\\underline{', '}'] : ['', '']

  /** The element's serialisation (as `serialize` writes it) with the page node behind every piece. */
  function mapOf(element) {
    const range = element.range
    const source = getState()?.texts[range.file]?.slice(range.start, range.end)
    if (typeof source !== 'string') return null
    if (element.classList.contains('src')) {
      // A table cell that is being edited shows its source as the file holds it: a place in it is the same place in the file.
      // Once something was typed in it the two differ, and nothing can be said until it is saved.
      const pieces = []
      let shown = ''
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      for (let node; (node = walker.nextNode());) { pieces.push({ node, from: shown.length, to: shown.length + node.nodeValue.length }); shown += node.nodeValue }
      if (shown !== source) return null
      const same = offset => offset
      return { element, range, source, tex: shown, records: pieces, raw: true, aligned: { ratio: 1, toA: same, toB: same } }
    }
    const records = []
    let tex = ''
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          const piece = texText(child.nodeValue)
          records.push({ node: child, from: tex.length, to: tex.length + piece.length })
          tex += piece
        } else if (child.nodeType === 1) {
          if (child.classList.contains('vx-ui')) continue
          if (child.dataset.tex !== undefined) {
            records.push({ node: child, chip: true, from: tex.length, to: tex.length + child.dataset.tex.length })
            tex += child.dataset.tex
          } else if (child.tagName === 'BR') tex += ' '
          else { const [open, close] = wrapOf(child); tex += open; walk(child); tex += close }
        }
      }
    }
    walk(element)
    const aligned = align(source, tex)
    if (aligned.ratio < 0.4 && source.trim().length > 8) return null
    return { element, range, source, tex, records, aligned }
  }

  const indexOf = node => [...node.parentNode.childNodes].indexOf(node)

  /** Offset in the serialisation of a DOM boundary point. */
  function texPoint(map, node, offset, bias) {
    const holder = node.nodeType === 1 ? node : node.parentElement
    const chip = holder?.closest('.tx[data-tex]')
    if (chip && map.element.contains(chip)) {
      const record = map.records.find(item => item.node === chip)
      if (record) return bias < 0 ? record.from : record.to
    }
    if (node.nodeType === 3) {
      const record = map.records.find(item => item.node === node)
      if (record) return record.from + (map.raw ? offset : texText(node.nodeValue.slice(0, offset)).length)
    }
    // A point between nodes, or in text the serialiser skips: the next piece starts there.
    const reference = node.nodeType === 1 ? node.childNodes[offset] : node
    for (const record of map.records) {
      const relation = (reference ?? node).compareDocumentPosition(record.node)
      if (reference ? (record.node === reference || relation & Node.DOCUMENT_POSITION_FOLLOWING) : (relation & Node.DOCUMENT_POSITION_FOLLOWING && !(relation & Node.DOCUMENT_POSITION_CONTAINED_BY))) return record.from
    }
    return map.tex.length
  }

  /** The DOM boundary point of an offset in the serialisation. */
  function domPoint(map, offset, bias) {
    for (const record of map.records) {
      if (offset > record.to || (offset === record.to && bias < 0)) continue
      if (record.chip) return [record.node.parentNode, indexOf(record.node) + (offset > record.from && bias > 0 ? 1 : 0)]
      if (offset <= record.from) return [record.node, 0]
      if (map.raw) return [record.node, Math.min(record.node.nodeValue.length, offset - record.from)]
      const value = record.node.nodeValue
      let seen = record.from
      for (let index = 0; index < value.length; index += 1) {
        seen += texText(value[index]).length
        if (seen >= offset) return [record.node, index + 1]
      }
      return [record.node, value.length]
    }
    const last = map.records[map.records.length - 1]
    if (!last) return [map.element, map.element.childNodes.length]
    return last.chip ? [last.node.parentNode, indexOf(last.node) + 1] : [last.node, last.node.nodeValue.length]
  }

  /** The page range showing source offsets `from`–`to` of the element's own range. */
  function domRange(map, from, to) {
    const start = map.aligned.toB(from, -1)
    const end = map.aligned.toB(to, 1)
    if (end <= start) return null
    const range = document.createRange()
    range.setStart(...domPoint(map, start, -1))
    range.setEnd(...domPoint(map, end, 1))
    return range.collapsed ? null : range
  }

  const rangedIn = scope => [...scope.querySelectorAll('.vx-r')].filter(element => element.range)
  const owner = node => {
    for (let current = node; current && current !== root; current = current.parentNode) if (current.range?.file) return current
    return null
  }

  /** The current selection on the page as a source range, or null. */
  function selectionInfo() {
    const selection = getSelection()
    if (!selection.rangeCount || selection.isCollapsed || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return null
    const range = selection.getRangeAt(0)
    const first = owner(range.startContainer)
    const last = owner(range.endContainer)
    if (!first || !last || first.range.file !== last.range.file) return null
    const head = mapOf(first)
    const tail = first === last ? head : mapOf(last)
    if (!head || !tail) return null
    const start = first.range.start + head.aligned.toA(texPoint(head, range.startContainer, range.startOffset, -1), -1)
    const end = last.range.start + tail.aligned.toA(texPoint(tail, range.endContainer, range.endOffset, 1), 1)
    const text = getState().texts[first.range.file]
    if (!(end > start) || !text.slice(start, end).trim()) return null
    const lineAt = offset => text.slice(0, offset).split('\n').length
    return { file: first.range.file, fileId: fileOf(first.range.file)?.id, start, end, text: text.slice(start, end), fromLine: lineAt(start), toLine: lineAt(end), rect: range.getBoundingClientRect() }
  }

  /* ----------------------------- painting ---------------------------- */

  function paint() {
    hits = []
    const state = getState()
    if (!supported || !state) return
    const maps = new Map()
    const mapFor = element => { if (!maps.has(element)) maps.set(element, mapOf(element)); return maps.get(element) }
    const elements = rangedIn(root)
    const cover = (file, start, end, add) => {
      for (const element of elements) {
        const range = element.range
        if (range.file !== file || range.end <= start || range.start >= end) continue
        const map = mapFor(element)
        const shown = map && domRange(map, Math.max(start, range.start) - range.start, Math.min(end, range.end) - range.start)
        if (shown) add(shown)
      }
    }
    const sets = Object.fromEntries(NAMES.map(name => [name, []]))
    for (const comment of comments) {
      if (comment.resolved || comment.start == null || comment.end == null || !comment.path) continue
      cover(comment.path, comment.start, comment.end, range => {
        sets[comment.id === activeComment ? 'vx-comment-on' : 'vx-comment'].push(range)
        hits.push({ kind: 'comment', id: comment.id, range })
      })
    }
    for (const item of deletions) cover(item.file, item.start, item.end, range => { sets['vx-del'].push(range); hits.push({ kind: 'hunk', key: item.key, range }) })
    if (pending) cover(pending.file, pending.start, pending.end, range => sets['vx-pending'].push(range))
    for (const name of NAMES) {
      if (sets[name].length) CSS.highlights.set(name, new Highlight(...sets[name]))
      else CSS.highlights.delete(name)
    }
    card?.place()
  }

  /* ---------------------------- proposals ---------------------------- */

  function strip() {
    const state = getState()
    for (const node of root.querySelectorAll('.vx-ins')) node.remove()
    for (const node of root.querySelectorAll('.vx-hunk')) { node.classList.remove('vx-hunk'); delete node.dataset.hunk }
    if (!state) return
    for (const element of state.elements) {
      for (const node of element.querySelectorAll('.vx-ins')) node.remove()
      if (element.classList.contains('vx-hunk')) { element.classList.remove('vx-hunk'); delete element.dataset.hunk }
    }
    state.elements = state.elements.filter(element => !element.ghost)
  }

  /** Changes of a hunk, widened so that none starts or ends inside a formula, a citation or a reference. */
  function hunkChanges(removed, added) {
    const changes = wordChanges(removed, added)
    const atoms = [...removed.matchAll(ATOM)].map(match => [match.index, match.index + match[0].length])
    if (!atoms.length || !changes.length) return changes
    const both = align(removed, added)
    const out = []
    for (const change of changes) {
      let { start, end } = change
      let widened = false
      for (const [from, to] of atoms) {
        if ((start > from && start < to) || (end > from && end < to)) { start = Math.min(start, from); end = Math.max(end, to); widened = true }
      }
      const last = out[out.length - 1]
      if (last && start < last.end) { last.end = Math.max(last.end, end); last.wide = true; continue }
      out.push(widened ? { start, end, wide: true } : { ...change })
    }
    return out.map(change => change.wide ? { start: change.start, end: change.end, removed: removed.slice(change.start, change.end), added: added.slice(both.toB(change.start, -1), both.toB(change.end, 1)) } : change)
  }

  function render(tex) {
    try { return inline(tex) } catch { return esc(tex) }
  }

  /** New paragraphs a proposal adds between blocks: shown where they would go. */
  function ghosts(added, key, anchor) {
    return added.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean).map(part => {
      const heading = part.match(/^\\(sub)*section\*?\{([\s\S]*)\}\s*$/)
      const element = heading ? make('h3', 'vh left bold vx-ghost', render(heading[2]))
        : /\\begin\{|\\end\{/.test(part) ? make('div', 'vx-ghost', `<pre>${esc(part)}</pre>`)
          : make('p', 'vp noindent vx-ghost', render(part))
      element.ghost = true
      element.wide = anchor.wide
      element.dataset.hunk = key
      return element
    })
  }

  /** Put the open proposals on the pages. Runs before pagination: what a proposal adds takes room. */
  function prepare() {
    const state = getState()
    deletions = []
    if (!state) return
    strip()
    const top = state.elements
    // Footnotes are drawn at the foot of the page, outside the paragraphs: a proposal that changes one is shown in the note itself.
    const everyRanged = [...top, ...(state.notes ?? []).map(note => note.element).filter(Boolean)].flatMap(element => [...(element.matches('.vx-r') ? [element] : []), ...element.querySelectorAll('.vx-r')]).filter(element => element.range)
    // A text that is being edited from its author's own suggestion already shows what the suggestion says: no marks go into it.
    const own = everyRanged.filter(element => element.classList.contains('vx-own'))
    const ranged = everyRanged.filter(element => !element.classList.contains('vx-own'))
    // Where each hunk stands in its file as it is; of several proposals that rewrite one passage the newest is drawn (the
    // others wait in the review panel), or the paragraph would show what all of them add (shared/proposal-place.js).
    for (const path of new Set(proposals.filter(proposal => proposal.status === 'open').map(proposal => proposal.path))) {
      for (const { proposal, key, at, end, removed, added, hidden } of placeProposals(proposals, state.texts[path], path)) {
        if (hidden) continue
        const inserts = []
        let shown = 0
        for (const change of hunkChanges(removed, added)) {
          const start = at + change.start
          const stop = at + change.end
          if (own.some(element => element.range.file === proposal.path && element.range.start <= stop && element.range.end >= start)) { shown += 1; continue }
          const targets = ranged.filter(element => element.range.file === proposal.path && (change.removed ? element.range.start < stop && element.range.end > start : element.range.start <= start && element.range.end >= start))
          if (!targets.length) continue
          shown += 1
          if (change.removed) deletions.push({ file: proposal.path, start, end: stop, key })
          if (change.added.trim()) { const element = targets[targets.length - 1]; inserts.push({ element, offset: Math.min(stop, element.range.end) - element.range.start, tex: change.added }) }
        }
        // Later positions first: an insertion splits its text node and keeps what is before it.
        const maps = new Map()
        for (const insert of inserts.sort((a, b) => b.offset - a.offset)) {
          if (!maps.has(insert.element)) maps.set(insert.element, mapOf(insert.element))
          const map = maps.get(insert.element)
          if (!map) continue
          const widget = make('span', 'vx-ui vx-ins', render(insert.tex))
          widget.contentEditable = 'false'
          widget.dataset.hunk = key
          const point = document.createRange()
          point.setStart(...domPoint(map, map.aligned.toB(insert.offset, 1), 1))
          point.collapse(true)
          point.insertNode(widget)
          if (widget.previousSibling?.nodeType === 3 && /\S$/.test(widget.previousSibling.nodeValue) && /^[\p{L}\p{N}\\$]/u.test(insert.tex)) widget.prepend(' ')
        }
        if (shown) continue
        // Nothing of this hunk is prose on the page (a table, a figure, an equation, or new paragraphs).
        const blocks = top.filter(element => !element.ghost && element.block?.range?.file === proposal.path)
        const touched = removed ? blocks.filter(element => element.block.range.start < end && element.block.range.end > at) : []
        if (touched.length) for (const element of touched) { element.classList.add('vx-hunk'); element.dataset.hunk = key }
        else if (added.trim()) {
          const before = blocks.filter(element => element.block.range.end <= at + 1)
          const anchor = before[before.length - 1] ?? blocks[0]
          if (!anchor) continue
          const index = top.indexOf(anchor) + (before.length ? 1 : 0)
          top.splice(index, 0, ...ghosts(added, key, anchor))
        }
      }
    }
  }

  /* ------------------------------- cards ----------------------------- */

  function closeCard() {
    if (!card) return
    card.box.remove()
    const done = card.onClose
    card = null
    done?.()
  }

  /** A small card anchored to something on the page; `anchor()` returns its rectangle. */
  function openCard(anchor, build, onClose) {
    closeCard()
    const box = make('div', 'vx-card')
    const place = () => {
      const rect = anchor()
      if (!rect) { box.style.top = '90px'; box.style.left = `${Math.max(8, innerWidth - box.offsetWidth - 20)}px`; return }
      const height = box.offsetHeight
      const below = rect.bottom + 8
      const top = below + height > innerHeight - 8 && rect.top - height - 8 > 8 ? rect.top - height - 8 : Math.min(below, Math.max(8, innerHeight - height - 8))
      box.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - box.offsetWidth - 12))}px`
      box.style.top = `${top}px`
    }
    card = { box, place, onClose, build: () => { build(box); place() } }
    document.body.append(box)
    card.build()
    return card
  }

  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node }
  function replyBody(text, agent, className = '') {
    if (!agent) return el('p', className, text)
    const node = el('div', 'ai-markdown ' + className)
    node.innerHTML = aiMarkup(text)
    return node
  }
  const action = (label, className, run) => {
    const button = el('button', `act ${className}`, label)
    button.type = 'button'
    button.addEventListener('click', async () => {
      button.disabled = true
      try { await run() } catch (problem) { card?.box.querySelector('.err')?.remove(); card?.box.append(el('div', 'err', problem.message)) }
      button.disabled = false
    })
    return button
  }
  const header = (title, note) => {
    const head = el('div', 'head')
    const close = el('button', 'x', '×')
    close.type = 'button'
    close.addEventListener('click', closeCard)
    head.append(el('b', '', title), el('span', 'grow', note ?? ''), close)
    return head
  }

  const anchorOf = key => () => {
    const hit = hits.find(item => (item.kind === 'comment' ? item.id : item.key) === key)
    const node = hit ? null : root.querySelector(`[data-hunk="${key}"]`)
    return hit ? hit.range.getClientRects()[0] ?? hit.range.getBoundingClientRect() : node?.getBoundingClientRect() ?? null
  }

  // When the margin is already open, the quote takes us to the text without a second reply box.
  function focusComment(id) {
    closeCard()
    activeComment = id
    onActiveComment?.(id)
    paint()
    const hit = hits.find(item => item.kind === 'comment' && item.id === id)
    hit?.range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return !!hit
  }

  function openComment(id, scroll = false) {
    const present = comments.find(comment => comment.id === id)
    if (!present) return
    closeCard()
    activeComment = id
    onActiveComment?.(id)
    paint()
    if (scroll) hits.find(item => item.kind === 'comment' && item.id === id)?.range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    // Reuse the input across socket updates, including during IME composition.
    const input = el('textarea')
    input.rows = 2
    input.placeholder = canEdit ? L('回复…（@agent 让 AI 处理）', 'Reply… (@agent asks the AI)') : L('回复…', 'Reply…')
    const thread = el('div')
    const status = el('div')
    const footer = el('div')
    let sending = false
    const send = async () => {
      const content = input.value.trim()
      if (!content || sending) return
      sending = true
      status.replaceChildren()
      try {
        const sent = await api('POST', `/api/projects/${projectId}/comments/${id}/replies`, { content })
        if (input.value.trim() === content) input.value = ''
        if (sent?.agent && sent.agent !== 'started' && sent.agent !== 'queued') status.append(el('div', 'err', sent.agent === 'busy' ? L('Agent 正在处理上一条请求', 'The agent is still working on the last request') : sent.agent === 'forbidden' ? L('只有编辑者可以叫 Agent', 'Only editors can call the agent') : sent.agent === 'quota' ? L('AI 额度已用完', 'The AI allowance is used up') : L('AI 不可用', 'AI is unavailable')))
      } catch (problem) { status.append(el('div', 'err', problem.message)) }
      finally { sending = false }
    }
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      send()
    })
    const message = (entry, first) => {
      const { full, name, initial, colour, time } = byline(entry, L('zh','en'))
      const head = header(name, entry.resolved ? L('已解决', 'Resolved') : '')
      head.title = full
      const mark = el('span', 'mark-author', initial)
      mark.style.backgroundColor = colour
      head.prepend(mark)
      const stamp = el('time', 'stamp', time)
      stamp.dateTime = entry.created
      head.querySelector('b').after(...(entry.byAgent ? [el('small', '', 'AI')] : []), stamp)
      if (!first) head.querySelector('.x').remove()
      const node = el('div', first ? '' : 'reply')
      node.append(head, replyBody(entry.content, entry.byAgent))
      return node
    }
    openCard(anchorOf(id), box => {
      const comment = comments.find(item => item.id === id)
      if (!comment) { closeCard(); return }
      box.classList.add('vx-discussion')
      if (!input.isConnected) box.append(thread, input, status, footer)
      thread.replaceChildren(message(comment, true), ...comment.replies.map(r => message(r, false)))
      footer.replaceChildren()
      const row = el('div', 'row')
      // Editors settle threads; a reader only one of their own (the server holds to the same rule).
      if (canEdit || comment.author === userId) row.append(action(comment.resolved ? L('重新打开', 'Reopen') : L('✓ 解决', '✓ Resolve'), '', async () => {
        await api('PATCH', `/api/projects/${projectId}/comments/${id}`, { resolved: !comment.resolved })
        closeCard()
      }))
      if (canEdit && !comment.resolved) row.append(action(L('✨ 让 AI 处理', '✨ Let AI handle it'), 'primary', async () => {
        await api('POST', `/api/projects/${projectId}/comments/${id}/agent`, {})
        closeCard()
      }))
      // What the agent proposed in answer to this thread: one click shows it on the page.
      for (const answer of comment.proposals ?? []) {
        if (answer.status !== 'open') continue
        const key = proposals.find(item => item.id === answer.id && item.status === 'open')?.hunks[0]
        if (key) footer.append(action(L(`✎ 查看修改建议 · ${answer.path}`, `✎ View proposed change · ${answer.path}`), 'answer', async () => { showHunk(answer.id) }))
      }
      row.append(action(L('回复', 'Reply'), 'submit primary', send))
      footer.append(row)
    }, () => { activeComment = null; onActiveComment?.(null); paint() })
  }

  function openHunk(key) {
    const [proposalId, index] = key.split(':')
    openCard(anchorOf(key), box => {
      const proposal = proposals.find(item => item.id === proposalId && item.status === 'open')
      const hunk = proposal?.hunks[Number(index)]
      if (!hunk) { closeCard(); return }
      box.replaceChildren(header(proposal.agentLabel || (proposal.source === 'agent' || !proposal.authorName ? L('修改建议', 'Proposed change') : L(`${proposal.authorName} 的建议`, `Suggested by ${proposal.authorName}`)), `${proposal.path}:${hunk.oldStart + 1}`))
      if (proposal.rationale) box.append(replyBody(proposal.rationale, proposal.source === 'agent', 'muted'))
      const thread = proposal.commentId && comments.find(comment => comment.id === proposal.commentId)
      if (thread) box.append(action(L(`💬 回应评论：${thread.content.slice(0, 60)}`, `💬 Answers: ${thread.content.slice(0, 60)}`), 'answer', async () => { openComment(thread.id) }))
      const diff = el('div', 'diff')
      const lines = (list, className, sign) => {
        for (const line of list.slice(0, 10)) diff.append(el('div', className, `${sign} ${line.length > 400 ? `${line.slice(0, 400)}…` : line}`))
        if (list.length > 10) diff.append(el('div', className, `${sign} … ${list.length - 10} ${L('行', 'more lines')}`))
      }
      for (const part of reviewParts(hunk)) {
        lines(part.removed, 'del', '−')
        lines(part.added, 'add', '+')
      }
      box.append(diff)
      if (!canEdit) return
      const row = el('div', 'row')
      row.append(
        action(L('✓ 接受', '✓ Accept'), 'primary', async () => {
          const result = await decideEdit(projectId, proposal, 'accept', Number(index))
          const failed = (result.outcomes ?? []).find(outcome => !outcome.ok)
          if (failed) throw new Error(failed.reason ?? L('与他人的新修改冲突', 'conflicts with a newer edit'))
          closeCard()
        }),
        action(L('✗ 拒绝', '✗ Reject'), 'danger', async () => {
          await decideEdit(projectId, proposal, 'reject', Number(index))
          closeCard()
        }),
      )
      if (proposal.hunks.length > 1) row.append(action(L(`全部接受（${proposal.hunks.length}）`, `Accept all (${proposal.hunks.length})`), '', async () => {
        const result = await decideEdit(projectId, proposal, 'accept', 'all')
        if (result.outcomes.some(item => !item.ok)) throw new Error(L('有冲突的修改仍待审阅', 'Conflicting edits remain open'))
        closeCard()
      }))
      box.append(row)
    })
  }

  /** Open the card of a proposal's change on the page — hunk `index` of it, else its first; false when that is not on the page. */
  function showHunk(proposalId, index = null) {
    const wanted = index == null ? null : `${proposalId}:${index}`
    const key = wanted ? (deletions.some(item => item.key === wanted) || root.querySelector(`[data-hunk="${wanted}"]`) ? wanted : null)
      : deletions.find(item => item.key.startsWith(`${proposalId}:`))?.key ?? root.querySelector(`[data-hunk^="${proposalId}:"]`)?.dataset.hunk
    if (!key) return false
    const rect = anchorOf(key)()
    const node = hits.find(item => item.key === key)?.range.startContainer.parentElement ?? root.querySelector(`[data-hunk="${key}"]`)
    if (rect || node) node?.scrollIntoView({ block: 'center' })
    openHunk(key)
    return true
  }

  /** Write a comment on, or a request to the agent about, the selected text. */
  function compose(kind, info) {
    pending = info
    getSelection().removeAllRanges()
    paint()
    const shown = () => (supported && [...(CSS.highlights.get('vx-pending') ?? [])][0]?.getBoundingClientRect()) || info.rect
    openCard(shown, box => {
      box.replaceChildren(header(kind === 'comment' ? L('评论', 'Comment') : L('让 AI 修改', 'Ask AI to edit'), `${info.file}:${info.fromLine}`))
      const quote = el('blockquote', '', info.text.length > 220 ? `${info.text.slice(0, 220)}…` : info.text)
      const area = el('textarea')
      area.rows = 3
      area.placeholder = kind === 'comment' ? L('写下评论…（⌘/Ctrl+Enter 发送）', 'Write a comment… (⌘/Ctrl+Enter sends)') : L('要怎么改？例如：更简洁，突出贡献（⌘/Ctrl+Enter 发送）', 'What should change? e.g. tighter, lead with the contribution (⌘/Ctrl+Enter sends)')
      const submit = async instruction => {
        const content = (instruction ?? area.value).trim()
        if (!content) return
        if (kind === 'comment') await api('POST', `/api/projects/${projectId}/comments`, { fileId: info.fileId, start: info.start, end: info.end, quote: info.text.slice(0, 4000), content })
        else {
          await onAskAgent?.({
            text: L(
              `请修改我选中的这段文字（${info.file} 第 ${info.fromLine}–${info.toLine} 行）：${content}。只改选中的部分，用 propose_edit 提出最小修改，保持公式、数值、\\label/\\ref/\\cite 不变。`,
              `Please edit the text I selected (${info.file} lines ${info.fromLine}–${info.toLine}): ${content}. Change only the selection, propose a minimal edit with propose_edit, and keep formulas, numbers and \\label/\\ref/\\cite keys as they are.`),
            selection: { file: info.file, fromLine: info.fromLine, toLine: info.toLine, text: info.text.slice(0, 20000) },
          })
        }
        closeCard()
      }
      const send = action(kind === 'comment' ? L('评论', 'Comment') : L('发送', 'Send'), 'primary', () => submit())
      // ⌘/Ctrl+Enter sends what is written here; it must not reach the workspace, where the same keys start a compile.
      area.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.stopPropagation(); send.click() } })
      box.append(quote)
      if (kind === 'ai') {
        const chips = el('div', 'chips')
        const presets = [
          [L('润色', 'Polish'), L('润色，保持原意和术语', 'polish the wording, keeping the meaning and terminology')],
          [L('精简', 'Shorten'), L('精简，去掉冗余，信息不丢', 'make it shorter without losing information')],
          [L('修正语法', 'Fix grammar'), L('只修正语法和拼写错误', 'fix grammar and spelling only')],
          [L('更学术', 'More formal'), L('改成更正式的学术表达', 'make the register more formal and academic')],
          [L('译成英文', 'To English'), L('翻译成地道的学术英文', 'translate into idiomatic academic English')],
        ]
        for (const [label, instruction] of presets) {
          const chip = el('button', '', label)
          chip.type = 'button'
          chip.addEventListener('click', () => submit(instruction).catch(problem => box.append(el('div', 'err', problem.message))))
          chips.append(chip)
        }
        box.append(chips)
      }
      const row = el('div', 'row')
      row.append(send)
      box.append(area, row)
      setTimeout(() => area.focus(), 0)
    }, () => { pending = null; paint() })
  }

  /** Buttons for the selection bar; empty when the selection is not a source range. */
  function barButtons() {
    const info = selectionInfo()
    onSelection?.(info ? { file: info.file, fileId: info.fileId, start: info.start, end: info.end, text: info.text, fromLine: info.fromLine, toLine: info.toLine } : null)
    if (!info?.fileId) return []
    const button = (label, title, run) => {
      const item = el('button', '', label)
      item.type = 'button'
      item.title = title
      item.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); item.parentElement?.remove(); run() })
      return item
    }
    const out = [el('span', 'sep'), button(L('💬 评论', '💬 Comment'), L('评论选中的文字', 'Comment on the selection'), () => compose('comment', info))]
    if (canEdit) out.push(button(L('✨ AI 修改', '✨ Ask AI'), L('让 AI 修改选中的文字，结果在原位显示', 'Ask the agent to edit the selection; its proposal shows in place'), () => compose('ai', info)))
    return out
  }

  /* ------------------------------ events ----------------------------- */

  const within = (rect, x, y) => x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1
  function onClick(event) {
    const marked = event.target.closest?.('[data-hunk]')
    if (marked && root.contains(marked)) {
      // A marked table or figure keeps its own controls and cells.
      if (marked.classList.contains('vx-hunk') && event.target.closest('button, input, textarea, td, .vx-tools')) return
      openHunk(marked.dataset.hunk)
      return
    }
    if (!getSelection().isCollapsed) return
    const hit = hits.find(item => [...item.range.getClientRects()].some(rect => within(rect, event.clientX, event.clientY)))
    if (hit) { if (hit.kind === 'comment') openComment(hit.id); else openHunk(hit.key) }
  }
  function onOutside(event) {
    if (card && !card.box.contains(event.target)) closeCard()
  }
  function onKey(event) {
    if (event.key === 'Escape' && card) closeCard()
  }
  const onScroll = () => card?.place()
  root.addEventListener('click', onClick)
  document.addEventListener('mousedown', onOutside, true)
  document.addEventListener('keydown', onKey)
  host.addEventListener('scroll', onScroll, { passive: true })

  return {
    paint, prepare, barButtons, openComment, focusComment,
    /** True where a comment or a proposed change is painted: a click there opens its card. */
    hitAt: (x, y) => hits.some(item => [...item.range.getClientRects()].some(rect => within(rect, x, y))),
    setComments(list, active) {
      comments = list ?? []
      if (active !== undefined && !card) activeComment = active
      paint()
      if (card && activeComment) card.build()
    },
    setProposals(list) {
      proposals = list ?? []
      if (!getState()) return
      prepare()
      repaginate()
      if (card && !activeComment && !pending) card.build()
    },
    showHunk,
    destroy() {
      closeCard()
      root.removeEventListener('click', onClick)
      document.removeEventListener('mousedown', onOutside, true)
      document.removeEventListener('keydown', onKey)
      host.removeEventListener('scroll', onScroll)
      if (supported) for (const name of NAMES) CSS.highlights.delete(name)
    },
  }
}
