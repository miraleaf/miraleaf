import { stripComments } from '@shared/texdoc.js'
import { isFormatting, keepComments, rangeThrough, stripFormatting } from '@shared/texedit.js'
import { api } from '../api.js'

/**
 * What typing on the Visual page can do beyond changing words: Enter starts a
 * new paragraph (or list item) and Backspace at the start joins two, the
 * formatting of a selection is taken off, comments of the source survive an
 * edit, a direct edit can be undone after it was saved, and an edit of a
 * paragraph that carries one's own suggestion continues that suggestion.
 *
 * A break typed with Enter is a chip inside the same editor (`data-tex` is the
 * blank line, or the `\item`): the paragraph stays one editor until it is
 * saved, so the caret and an input method keep working as in any other text,
 * and the page shows two paragraphs after the save.
 *
 * Undo is kept here, not left to the browser: the pages are laid out again
 * while one types, which moves the nodes, and a browser forgets its undo
 * history of nodes that were moved. A text that is being edited keeps its own
 * steps; once it is saved, the saved edit itself can be taken back.
 */

export const editCss = `
.vx .vx-brk { white-space: normal; cursor: text; } .vx .vx-brk:hover { background: none; }
.vx .vx-par i { display: inline-block; width: var(--indent); height: calc(var(--parskip) + .6em); }
.vx .vp.center .vx-par i, .vx .vp.right .vx-par i { width: 0; }
.vx .vx-item b { display: inline-block; box-sizing: border-box; width: 2.6em; margin-left: -2.6em; padding-right: .42em; text-align: right; font-weight: normal; }
.vx ul .vx-item b::before { content: ''; display: inline-block; width: .36em; height: .36em; border-radius: 50%; background: currentColor; vertical-align: .17em; }
.vx-fmt button.clear { display: inline-flex; align-items: center; gap: 4px; } .vx-fmt button.clear s { opacity: .85; }
`

const PAR = '<span class="tx vx-brk vx-par" contenteditable="false" data-tex="&#10;&#10;"><br><i></i></span>'
const bare = value => value.replace(/\u200b/g, '')

export function createEdit({ root, projectId, L, make, esc, inline, serialize, getState, fileOf, save, setCaretAfter, caretOffset, setCaret, reflow, onStatus, onSaved, isSuggesting, getProposals, splice = null }) {
  /* ------------------------------ source ------------------------------ */

  // {\bfseries …}, {\large …}, {\color{red} …}: a group whose first things are switches is formatting like \textbf{…} is.
  const switchOf = node => node.nodeType === 1 && node.dataset.tex !== undefined
    && /^\\(?:color\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}|[a-zA-Z]+)\s*$/.test(node.dataset.tex) && isFormatting(node.dataset.tex.match(/^\\([a-zA-Z]+)/)[1])
  function leadSwitches(group) {
    const out = []
    if (group.dataset?.group === undefined) return out
    for (const child of group.childNodes) {
      if (switchOf(child)) out.push(child)
      else if (!(child.nodeType === 3 && !bare(child.nodeValue).trim())) break
    }
    return out
  }
  /** Nothing in it but, at most, switches and marks that print nothing. */
  function emptyOf(part) {
    const copy = part.cloneNode(true)
    for (const chip of copy.querySelectorAll('[data-tex]')) if (switchOf(chip) || chip.classList.contains('hidden')) chip.remove()
    return !bare(copy.textContent).trim() && !copy.querySelector('[data-tex]')
  }

  /**
   * The element as source. A break typed with Enter ends every \textbf{…} it
   * stands in and opens it again behind the break: a paragraph cannot end
   * inside a command's argument.
   */
  function sourceOf(element) {
    if (!element.querySelector('.vx-brk')) return serialize(element)
    const copy = element.cloneNode(true)
    for (const mark of [...copy.querySelectorAll('.vx-brk')]) {
      while (mark.parentNode !== copy) {
        const wrapper = mark.parentNode
        const tail = wrapper.cloneNode(false)
        // {\bfseries one | two}: the second half is bold too.
        for (const child of leadSwitches(wrapper)) tail.append(child.cloneNode(true))
        while (mark.nextSibling) tail.append(mark.nextSibling)
        wrapper.after(mark, tail)
        for (const part of [wrapper, tail]) if (emptyOf(part)) part.remove()
      }
    }
    return serialize(copy).replace(/[ \t]*\n\n[ \t]*/g, '\n\n').replace(/[ \t]+\n/g, '\n')
  }

  /** The source to write for an element whose text is now `after`: the comments of what it replaces are kept. */
  const withComments = (range, after) => keepComments(getState().texts[range.file].slice(range.start, range.end), after)

  /* --------------------------- Enter, Backspace ----------------------- */

  /** Enter: a paragraph break, or a new item of the list, at the caret. */
  function insertBreak(element, kind) {
    const selection = getSelection()
    if (!selection.rangeCount || !element.contains(selection.focusNode)) return
    let html = PAR
    if (kind === 'item') {
      const text = getState().texts[element.range.file] ?? ''
      const lineStart = text.lastIndexOf('\n', element.range.start - 1) + 1
      const indent = text.slice(lineStart).match(/^[ \t]*/)[0]
      const list = element.parentElement
      // A numbered list shows the number the item will have; a bulleted one draws its bullet (see the style sheet).
      const label = list?.tagName === 'OL' ? `${[...list.children].indexOf(element) + 2 + element.querySelectorAll('.vx-item').length}.` : ''
      html = `<span class="tx vx-brk vx-item" contenteditable="false" data-tex="&#10;${esc(indent)}\\item "><br><b>${label}</b></span>`
    }
    const range = selection.getRangeAt(0)
    if (!range.collapsed) range.deleteContents()
    // Not inside a formula or a citation: behind it.
    const chip = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest('.tx[data-tex]')
    if (chip && element.contains(chip)) { range.setStartAfter(chip); range.collapse(true) }
    const mark = make('span', '', html).firstChild
    // A zero-width space gives the caret a place behind the break (it is not written to the file).
    const space = document.createTextNode('\u200b')
    range.insertNode(space)
    space.before(mark)
    // The space the caret stood in front of would open the new paragraph: it goes.
    const next = space.nextSibling
    if (next?.nodeType === 3) next.nodeValue = next.nodeValue.replace(/^[ \t\n\u00a0]+/, '')
    const caret = document.createRange()
    caret.setStart(space, 1)
    caret.collapse(true)
    selection.removeAllRanges()
    selection.addRange(caret)
    element.dispatchEvent(new Event('input'))
  }

  /** What stands in the element in front of the caret, without marks that are not text. */
  function leadOf(element) {
    const selection = getSelection()
    const lead = document.createRange()
    lead.selectNodeContents(element)
    lead.setEnd(selection.focusNode, selection.focusOffset)
    const part = lead.cloneContents()
    for (const node of part.querySelectorAll('.vx-ui')) node.remove()
    return part
  }

  /**
   * Backspace with nothing selected: right behind a break typed with Enter it
   * takes the break away; at the very start of a paragraph or list item it
   * joins it with the one before. False leaves the key to the browser.
   */
  function backspace(element, kind) {
    const selection = getSelection()
    if (!selection.rangeCount || !selection.isCollapsed || !element.contains(selection.focusNode)) return false
    const node = selection.focusNode
    const offset = selection.focusOffset
    let previous = null
    if (node.nodeType === 3) { if (!bare(node.nodeValue.slice(0, offset))) previous = node.previousSibling }
    else previous = node.childNodes[offset - 1] ?? null
    while (previous?.nodeType === 3 && !bare(previous.nodeValue)) previous = previous.previousSibling
    if (previous?.nodeType === 1 && previous.classList.contains('vx-brk')) {
      // The break and the zero-width spaces that stood between it and the caret.
      const range = document.createRange()
      range.setStartBefore(previous)
      range.setEnd(node, offset)
      range.deleteContents()
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
      element.dispatchEvent(new Event('input'))
      return true
    }
    if (!kind) return false
    const lead = leadOf(element)
    if (bare(lead.textContent) || lead.querySelector('[data-tex]:not(.hidden)')) return false
    return joinBefore(element, kind)
  }

  function joinBefore(element, kind) {
    const state = getState()
    const logical = element.origin ?? element
    const range = logical.range
    const text = state?.texts[range.file]
    if (typeof text !== 'string') return false
    let previous = null
    if (kind === 'item') previous = logical.previousElementSibling
    else {
      const top = state.elements.filter(item => !item.ghost)
      previous = top[top.indexOf(logical) - 1] ?? null
      if (previous && !(previous.matches('p.vp') && previous.editOptions?.enter === 'par')) previous = null
    }
    if (!previous?.range || !previous.isContentEditable || previous.range.file !== range.file || previous.range.end > range.start) return false
    const gap = text.slice(previous.range.end, range.start)
    let between
    if (kind === 'item') {
      if (gap.includes('%') || !/^\s*\\item\s*$/.test(gap)) return false
      between = ' '
    } else {
      if (stripComments(gap).trim()) return false
      // The empty lines go; a comment that stood between the two paragraphs stays between their lines.
      between = `\n${gap.split('\n').filter(line => line.trim()).map(line => `${line}\n`).join('')}`
    }
    // A save is on its way: the offsets are about to change.
    if (root.querySelector('.saving')) return true
    const edit = logical.edit
    const now = (logical.clean ?? (value => value))(sourceOf(element).trim())
    const mine = edit?.before !== null && now !== edit.before.trim() ? withComments(range, now) : text.slice(range.start, range.end)
    if (edit) edit.before = null
    logical.onDone?.()
    const measure = document.createRange()
    measure.selectNodeContents(previous)
    const mark = previous.querySelector(':scope > .vqed')
    if (mark) measure.setEndBefore(mark)
    // A suggestion leaves the file, and so the page, as it is: there is no joined paragraph to stand in yet.
    if (!isSuggesting()) setCaretAfter({ file: range.file, start: previous.range.start, offset: measure.toString().length + 1 })
    save(element, { file: range.file, line: previous.range.line, start: previous.range.end, end: range.end }, between + mine)
    return true
  }

  /* ----------------------------- formatting --------------------------- */

  const isFormat = node => node.nodeType === 1 && node.dataset.tex === undefined
    && (node.dataset.cmd ? isFormatting(node.dataset.cmd) : node.dataset.group !== undefined ? leadSwitches(node).length > 0 : /^(B|STRONG|I|EM|U)$/.test(node.tagName))

  /** A selection that starts or ends inside a formula, a citation or another chip takes the whole of it. */
  function wholeChips(element, range) {
    const chipOf = node => (node.nodeType === 1 ? node : node.parentElement)?.closest('.tx[data-tex]')
    const first = chipOf(range.startContainer)
    const last = chipOf(range.endContainer)
    if (first && element.contains(first)) range.setStartBefore(first)
    if (last && element.contains(last)) range.setEndAfter(last)
  }

  /** Move a collapsed range out of every formatting command it stands in, splitting each in two. */
  function liftOut(element, range) {
    let node = range.startContainer
    let offset = range.startOffset
    if (node.nodeType === 3) {
      const tail = node.splitText(offset)
      node = tail.parentNode
      offset = [...node.childNodes].indexOf(tail)
    }
    while (node !== element && isFormat(node)) {
      const tail = node.cloneNode(false)
      // {\bfseries one | two}: what stays behind the selection keeps its switch.
      const switches = leadSwitches(node)
      offset = Math.max(offset, switches.length ? [...node.childNodes].indexOf(switches[switches.length - 1]) + 1 : 0)
      for (const child of switches) tail.append(child.cloneNode(true))
      while (node.childNodes.length > offset) tail.append(node.childNodes[offset])
      node.after(tail)
      const parent = node.parentNode
      offset = [...parent.childNodes].indexOf(tail)
      if (emptyOf(node)) { node.remove(); offset -= 1 }
      if (emptyOf(tail)) tail.remove()
      node = parent
    }
    range.setStart(node, offset)
    range.collapse(true)
  }

  /** Take the formatting off the selected text: bold, italic, typewriter, small caps, underline, sizes and colours. */
  function clearFormatting(element) {
    const selection = getSelection()
    if (!selection.rangeCount || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!element.contains(range.commonAncestorContainer)) return
    wholeChips(element, range)
    const plain = stripFormatting(serialize(range.extractContents()), getState().macros)
    liftOut(element, range)
    const nodes = [...make('span', '', inline(plain)).childNodes]
    const place = document.createTextNode('')
    range.insertNode(place)
    for (const node of nodes) place.before(node)
    place.remove()
    // A command the selection emptied (it held all of its text) is gone with its formatting.
    for (const node of [...element.querySelectorAll('*')]) if (node.isConnected && isFormat(node) && emptyOf(node)) node.remove()
    if (nodes.length) {
      const again = document.createRange()
      again.setStartBefore(nodes[0])
      again.setEndAfter(nodes[nodes.length - 1])
      selection.removeAllRanges()
      selection.addRange(again)
    }
    element.dispatchEvent(new Event('input'))
  }

  /** True when the selection holds formatting that `clearFormatting` would take off. */
  function hasFormatting(element) {
    const selection = getSelection()
    if (!selection.rangeCount || selection.isCollapsed) return false
    const range = selection.getRangeAt(0).cloneRange()
    if (!element.contains(range.commonAncestorContainer)) return false
    for (let node = range.commonAncestorContainer; node && node !== element; node = node.parentNode) if (isFormat(node)) return true
    wholeChips(element, range)
    const source = serialize(range.cloneContents())
    return stripFormatting(source, getState().macros) !== source
  }

  /* -------------------------------- undo ------------------------------ */

  // The steps of a text that is being edited: how it looked and where the caret stood. The two halves of a paragraph
  // that continues on the next page are one text (they share `edit`); a table cell keeps its steps on itself.
  const stepsOf = element => element.edit ?? element

  /** Start counting steps: called when the editing of `element` begins. */
  function begin(element) {
    Object.assign(stepsOf(element), { steps: [{ html: element.innerHTML, caret: caretOffset(element) }], ahead: [], stepKind: '', stepTime: 0 })
  }

  /** Something changed in the text: a new step, unless it continues the typing (or the deleting) of a moment ago. */
  function note(element, event) {
    const holder = stepsOf(element)
    if (!holder.steps) return
    const html = element.innerHTML
    const caret = caretOffset(element)
    const top = holder.steps[holder.steps.length - 1]
    if (html === top.html) { top.caret = caret ?? top.caret; return }
    const type = event?.inputType ?? ''
    const kind = /^insert(Text|CompositionText)$/.test(type) && event.data !== ' ' ? 'type' : /^delete/.test(type) ? 'delete' : ''
    const now = Date.now()
    if (kind && kind === holder.stepKind && now - holder.stepTime < 700 && holder.steps.length > 1) Object.assign(top, { html, caret })
    else holder.steps.push({ html, caret })
    if (holder.steps.length > 400) holder.steps.splice(1, 1)
    Object.assign(holder, { ahead: [], stepKind: kind, stepTime: now })
  }

  /** The editing of `element` is over (saved, or given up). */
  function end(element) {
    Object.assign(stepsOf(element), { steps: null, ahead: [] })
  }

  /** One step back or forward in the text that is being edited; false when there is none. */
  function stepIn(element, forward) {
    const holder = stepsOf(element)
    if (!holder.steps || !(forward ? holder.ahead.length : holder.steps.length > 1)) return false
    if (forward) holder.steps.push(holder.ahead.pop())
    else holder.ahead.push(holder.steps.pop())
    const shown = holder.steps[holder.steps.length - 1]
    element.innerHTML = shown.html
    if (element.twin?.isConnected) element.twin.innerHTML = shown.html
    setCaret(element, shown.caret)
    holder.stepKind = ''
    reflow()
    return true
  }

  // Direct edits this view has saved, newest last: with nothing left to undo in the text at hand (or no text at hand),
  // ⌘/Ctrl+Z takes the last saved edit back, and ⌘/Ctrl+Shift+Z (Ctrl+Y) makes it again.
  const done = []
  const undone = []
  let replaying = false
  let queue = Promise.resolve()

  function record(path, start, removed, inserted, before) {
    if (replaying || removed === inserted) return
    done.push({ path, start, removed, inserted, lead: before.slice(Math.max(0, start - 24), start) })
    if (done.length > 200) done.shift()
    undone.length = 0
  }

  async function replay(from, to) {
    const entry = from.pop()
    if (!entry) return
    const text = getState()?.texts[entry.path]
    const file = fileOf(entry.path)
    const have = from === done ? entry.inserted : entry.removed
    const want = from === done ? entry.removed : entry.inserted
    const refuse = () => onStatus?.(L('这处修改之后内容又变了，无法撤销', 'The text changed after that edit: it cannot be undone'))
    if (typeof text !== 'string' || !file) return
    let start = entry.start
    if (text.slice(start, start + have.length) !== have || (!have && text.slice(Math.max(0, start - 24), start) !== entry.lead)) {
      const found = have ? text.indexOf(have) : -1
      if (found < 0 || text.indexOf(have, found + 1) >= 0) { refuse(); return }
      start = found
    }
    replaying = true
    try {
      const local = splice?.(entry.path, start, start + have.length, have, want)
      if (!local && !projectId) return refuse()
      const result = local ?? await api('POST', `/api/projects/${projectId}/files/${file.id}/splice`, { start, end: start + have.length, expected: have, text: want })
      to.push({ ...entry, start: result?.start ?? start })
      onStatus?.('')
    } catch (problem) { onStatus?.(problem.message) } finally { replaying = false }
    await onSaved?.()
  }

  function onKey(event) {
    const key = event.key?.toLowerCase()
    if (!(event.metaKey || event.ctrlKey) || event.altKey || (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.metaKey))) return
    const active = document.activeElement
    const redo = key === 'y' || event.shiftKey
    if (active && active !== document.body) {
      // Another editor or a field has the key.
      if (!root.contains(active) || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return
      if (active.isContentEditable) {
        // A text that is being edited: its own steps first; what it holds unsaved is never jumped over.
        if (stepIn(active, redo)) { event.preventDefault(); return }
        if (active.dirty?.()) { event.preventDefault(); return }
      }
    }
    if (!(redo ? undone : done).length) return
    event.preventDefault()
    queue = queue.then(() => replay(redo ? undone : done, redo ? done : undone)).catch(() => {})
  }
  document.addEventListener('keydown', onKey)

  /* ---------------------------- suggestions --------------------------- */

  let me = null
  let asked = false
  /** Who is typing: needed to tell one's own suggestion from someone else's. */
  function identify() {
    if (asked) return
    asked = true
    api('GET', '/api/me').then(answer => { me = answer?.user?.id ?? null }).catch(() => { asked = false })
  }

  /** One's own open suggestion on the element's text, with where that text is in it; null when there is none. */
  function suggestionOn(range) {
    const state = getState()
    if (!isSuggesting() || !me || !state) return null
    const live = state.texts[range.file]
    const mine = (getProposals() ?? []).find(item => item.status === 'open' && item.source === 'user' && !item.commentId && item.userId === me && item.path === range.file && item.base === live)
    if (!mine) return null
    const [start, end] = rangeThrough(mine.base, mine.proposed, mine.hunks, range.start, range.end)
    const text = mine.proposed.slice(start, end)
    return text === live.slice(range.start, range.end) ? null : { proposal: mine, start, end, text }
  }

  /**
   * A paragraph that carries one's own suggestion is edited as suggested, not
   * as it stands in the file: the editor shows the suggested text, and what is
   * typed now becomes part of the same suggestion.
   */
  function openSuggested(element) {
    const logical = element.origin ?? element
    const found = suggestionOn(logical.range)
    if (!found) return false
    const fixed = [...element.children].filter(child => child.classList.contains('vx-ui') && !child.classList.contains('vx-ins'))
    const first = fixed.filter(child => !child.classList.contains('vqed'))
    const last = fixed.filter(child => child.classList.contains('vqed'))
    let html = ''
    try { html = inline(found.text) } catch { return false }
    element.innerHTML = html
    element.prepend(...first)
    element.append(...last)
    logical.classList.add('vx-own')
    logical.edit.suggested = found
    return true
  }

  /** Save an edit that started from a suggestion: the suggestion now holds it too. */
  async function saveSuggested(element, found, after) {
    const { proposal } = found
    const next = proposal.proposed.slice(0, found.start) + keepComments(found.text, after) + proposal.proposed.slice(found.end)
    element.classList.add('saving')
    try {
      // The suggestion is rewritten in place (it stays the same proposal); text equal to its base withdraws it.
      if (next !== proposal.proposed) await api('PUT', `/api/projects/${projectId}/proposals/${proposal.id}`, { proposed: next })
      onStatus?.('')
    } catch (problem) { onStatus?.(problem.message) }
    await onSaved?.()
  }

  return {
    sourceOf, withComments, insertBreak, backspace, clearFormatting, hasFormatting, begin, note, end, record, identify, openSuggested, saveSuggested,
    destroy() { document.removeEventListener('keydown', onKey) },
  }
}
