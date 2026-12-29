import { useEffect, useRef, useState } from 'react'
import { EditorView, MatchDecorator, ViewPlugin, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars, Decoration, WidgetType, rectangularSelection, dropCursor } from '@codemirror/view'
import { EditorState, StateEffect, StateField, Compartment } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { StreamLanguage, syntaxHighlighting, defaultHighlightStyle, bracketMatching, foldGutter, indentOnInput } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import { post, wsUrl } from '../api.js'
import { attachDocument } from '../document-connections.js'
import { useI18n } from '../i18n.js'
import { tidyPeers } from '../peers.js'
import { wordChanges } from '@shared/align.js'
import { placeProposals } from '@shared/proposal-place.js'

import { isCiteCommand } from '@shared/texdoc.js'

// 仅标记视口内的引用，不往 Yjs 文档插入字符。
const citations = new MatchDecorator({
  regexp: /\\([a-zA-Z]*[cC]ite[a-zA-Z]*)\*?(?:(?:\s*\[[^\]\n]*\])*\s*\{[^{}\n]+\})+/g,
  decoration: (match, view, pos) => {
    if (!isCiteCommand(match[1])) return null
    const before = view.state.sliceDoc(view.state.doc.lineAt(pos).from, pos)
    if (/(^|[^\\])%/.test(before)) return null
    return Decoration.mark({ class: 'cm-citation', attributes: { 'data-tex': match[0] } })
  },
})
const citationMarks = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = citations.createDeco(view) }
  update(change) { this.decorations = citations.updateDeco(change, this.decorations) }
}, { decorations: plugin => plugin.decorations })

const palette = ['#1f6f8b', '#b5523b', '#6a4c93', '#2f7d4f', '#c27c0e', '#a23a72', '#3d5a80', '#7a6c1f']
export const colorFor = id => palette[[...String(id)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % palette.length]

const setHighlights = StateEffect.define()
const highlightField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes)
    for (const effect of transaction.effects) if (effect.is(setHighlights)) value = effect.value
    return value
  },
  provide: field => EditorView.decorations.from(field),
})

// Open proposals on this file, in place: the words one removes struck out, the words it adds after them.
const setProposalMarks = StateEffect.define()
const proposalField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes)
    for (const effect of transaction.effects) if (effect.is(setProposalMarks)) value = effect.value
    return value
  },
  provide: field => EditorView.decorations.from(field),
})
class ProposedText extends WidgetType {
  constructor(text, key, block) { super(); this.text = text; this.key = key; this.block = block }
  eq(other) { return other.text === this.text && other.key === this.key && other.block === this.block }
  toDOM() {
    const node = document.createElement('span')
    node.className = `cm-prop-ins${this.block ? ' block' : ''}`
    node.dataset.proposal = this.key
    node.textContent = this.text
    return node
  }
  ignoreEvent() { return false }
}

const flashLine = StateEffect.define()
const flashField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (effect.is(flashLine)) value = effect.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: 'cm-flash-line' }).range(effect.value)])
    }
    return value
  },
  provide: field => EditorView.decorations.from(field),
})

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13.5px' },
  '.cm-scroller': { fontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace', lineHeight: '1.6' },
  '.cm-content': { padding: '12px 0' },
  '.cm-gutters': { background: 'var(--paper-2)', borderRight: '1px solid var(--line)', color: 'var(--ink-3)' },
  '.cm-activeLine': { background: 'rgba(59, 63, 166, 0.045)' },
  '.cm-activeLineGutter': { background: 'rgba(59, 63, 166, 0.08)' },
  '.cm-comment-mark': { background: 'rgba(230, 180, 40, 0.28)', borderBottom: '2px solid rgba(200, 150, 20, 0.7)', cursor: 'pointer' },
  '.cm-comment-mark.active': { background: 'rgba(230, 180, 40, 0.55)' },
  '.cm-claim-mark': { borderBottom: '2px dotted var(--leaf)' },
  '.cm-prop-del': { background: 'rgba(214, 60, 60, 0.14)', color: '#a3171f', textDecoration: 'line-through', cursor: 'pointer' },
  '.cm-prop-ins': { background: 'rgba(46, 160, 90, 0.2)', color: '#0a5a2c', borderBottom: '1px solid rgba(46, 160, 90, 0.8)', borderRadius: '2px', cursor: 'pointer', whiteSpace: 'pre-wrap', marginLeft: '0.5ch' },
  '.cm-prop-ins.block': { display: 'block', marginLeft: 0 },
  '.cm-flash-line': { background: 'rgba(59, 63, 166, 0.16)', transition: 'background 1s' },
  '.cm-ySelectionInfo': { fontFamily: 'var(--sans)', fontSize: '11px', padding: '1px 4px', borderRadius: '3px', opacity: 1, top: '-1.3em' },
}, { dark: false })

function latexCompletions(symbolsRef) {
  return context => {
    const before = context.matchBefore(/\\(?:[a-zA-Z]*ref|cite[a-zA-Z]*|input|include)\*?(?:\[[^\]]*\])?\{[^}]*$/)
    if (before) {
      const symbols = symbolsRef.current ?? { labels: [], citations: [] }
      const brace = before.text.lastIndexOf('{')
      const comma = before.text.lastIndexOf(',')
      const from = before.from + Math.max(brace, comma) + 1
      const isCite = /\\cite/.test(before.text)
      const isInput = /\\(input|include)/.test(before.text)
      const options = isCite
        ? symbols.citations.map(item => ({ label: item.key, detail: item.title?.slice(0, 60), type: 'text' }))
        : isInput ? (symbols.files ?? []).map(path => ({ label: path.replace(/\.tex$/, ''), type: 'file' }))
          : symbols.labels.map(item => ({ label: item.key, detail: `${item.file}:${item.line}`, type: 'variable' }))
      return { from, options, validFor: /^[^},]*$/ }
    }
    const command = context.matchBefore(/\\[a-zA-Z]*$/)
    if (!command || (command.from === command.to && !context.explicit)) return null
    const custom = (symbolsRef.current?.commands ?? []).map(name => ({ label: `\\${name}`, type: 'function', detail: 'macro' }))
    const common = ['section{}', 'subsection{}', 'paragraph{}', 'label{}', 'ref{}', 'eqref{}', 'cite{}', 'citep{}', 'citet{}', 'emph{}', 'textbf{}', 'textit{}', 'includegraphics[width=\\linewidth]{}', 'begin{figure}', 'begin{table}', 'begin{equation}', 'begin{align}', 'begin{itemize}', 'item ', 'caption{}', 'footnote{}', 'mathbb{}', 'mathcal{}', 'frac{}{}', 'sqrt{}', 'input{}']
      .map(name => ({ label: `\\${name}`, type: 'keyword' }))
    return { from: command.from, options: [...custom, ...common] }
  }
}

/**
 * Collaborative CodeMirror bound to one file's Y.Doc over y-websocket.
 * Exposes jump/flash/select through `apiRef` for the rest of the page.
 */
/**
 * The collaborative source editor. In suggesting mode it is a private draft of
 * the file instead: nothing typed reaches collaborators, and submitting turns
 * the draft into a suggestion (a proposal) merged onto the file as it is then.
 */
export function Editor({ projectId, fileId, path, readOnly, suggesting = false, user, symbols, commentRanges, claimRanges, proposals, onSelection, onCursor, apiRef, onCommentClick, onProposalClick, onStatus }) {
  const { t } = useI18n()
  const draft = useRef(null)
  const [dirty, setDirty] = useState(false)
  const [note, setNote] = useState('')
  const host = useRef(null)
  const viewRef = useRef(null)
  const symbolsRef = useRef(symbols)
  const callbacks = useRef({})
  const [connected, setConnected] = useState(false)
  const [synced, setSynced] = useState(0)
  symbolsRef.current = symbols
  callbacks.current = { onSelection, onCursor, onCommentClick, onProposalClick, commentRanges }

  useEffect(() => {
    const doc = new Y.Doc()
    const provider = new WebsocketProvider(wsUrl('/collab'), fileId, doc, { disableBc: true, connect: false })
    attachDocument(projectId, provider, doc)
    const ytext = doc.getText('content')
    const undoManager = new Y.UndoManager(ytext)
    provider.awareness.setLocalStateField('user', { name: user.name, id: user.id, color: colorFor(user.id), colorLight: `${colorFor(user.id)}33` })
    // Other clients' carets are drawn from what they say about themselves: tidied before the binding below reads it (peers.js).
    provider.awareness.on('change', () => tidyPeers(provider.awareness, colorFor))
    provider.on('status', event => { setConnected(event.status === 'connected'); onStatus?.(event.status) })
    const editable = new Compartment()
    let selectionTimer = null
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), foldGutter(), drawSelection(), dropCursor(),
          EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          bracketMatching(), closeBrackets(), autocompletion({ override: [latexCompletions(symbolsRef)] }), rectangularSelection(),
          highlightActiveLine(), highlightSelectionMatches(), EditorView.lineWrapping,
          StreamLanguage.define(stex), theme, highlightField, proposalField, flashField, path.endsWith('.tex') ? citationMarks : [],
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...completionKeymap, ...(suggesting ? historyKeymap : yUndoManagerKeymap), indentWithTab]),
          suggesting ? history() : yCollab(ytext, provider.awareness, { undoManager }),
          editable.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
          EditorView.updateListener.of(update => {
            if (suggesting && update.docChanged && draft.current) setDirty(update.state.doc.toString() !== draft.current.base)
            if (!update.selectionSet && !update.docChanged) return
            clearTimeout(selectionTimer)
            selectionTimer = setTimeout(() => {
              const state = update.view.state
              const range = state.selection.main
              const line = state.doc.lineAt(range.head).number
              callbacks.current.onCursor?.(line)
              if (range.empty) callbacks.current.onSelection?.(null)
              else callbacks.current.onSelection?.({
                start: range.from, end: range.to, text: state.sliceDoc(range.from, range.to),
                fromLine: state.doc.lineAt(range.from).number, toLine: state.doc.lineAt(range.to).number,
              })
            }, 200)
          }),
          EditorView.domEventHandlers({
            click(event, view) {
              const proposed = event.target.closest?.('[data-proposal]')
              if (proposed) { callbacks.current.onProposalClick?.(proposed.dataset.proposal); return false }
              const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
              if (pos == null) return false
              const hit = (callbacks.current.commentRanges ?? []).find(range => pos >= range.start && pos <= range.end)
              if (hit) callbacks.current.onCommentClick?.(hit.id)
              return false
            },
          }),
        ],
      }),
    })
    viewRef.current = view
    host.current.editorView = view // handle for browser automation and extensions
    const flash = line => {
      const target = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)))
      view.dispatch({ selection: { anchor: target.from }, effects: [EditorView.scrollIntoView(target.from, { y: 'center' }), flashLine.of(target.from)] })
      setTimeout(() => view.dispatch({ effects: flashLine.of(null) }), 1400)
      view.focus()
    }
    if (apiRef) apiRef.current = {
      jump: flash,
      ready: () => provider.synced,
      location: () => {
        const { doc, selection } = view.state
        const line = doc.lineAt(selection.main.head)
        return { line: line.number, column: selection.main.head - line.from }
      },
      resume(line, column) {
        const row = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, line)))
        const anchor = Math.min(row.to, row.from + Math.max(0, column || 0))
        view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) })
        view.focus()
      },
      hasPendingEdits: () => !provider.synced || !!provider.ws?.bufferedAmount ||
        Boolean(draft.current && draft.current.text() !== draft.current.base),
      select(start, end) {
        const max = view.state.doc.length
        view.dispatch({ selection: { anchor: Math.min(start, max), head: Math.min(end, max) }, effects: EditorView.scrollIntoView(Math.min(start, max), { y: 'center' }) })
        view.focus()
      },
      text: () => view.state.doc.toString(),
      cursorLine: () => view.state.doc.lineAt(view.state.selection.main.head).number,
      view,
    }
    // When the doc first syncs, the y-codemirror binding fills the editor; jump requests queued earlier run then.
    provider.once('sync', () => { apiRef?.current?.onSynced?.(); setSynced(count => count + 1) })
    if (suggesting) {
      // The draft starts from the file as it is now; later edits by others are merged in when it is submitted.
      const start = () => {
        const base = ytext.toString()
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: base } })
        draft.current.base = base
        setDirty(false)
      }
      draft.current = {
        base: ytext.toString(),
        text: () => view.state.doc.toString(),
        reset: start,
        submit: async () => {
          const { base } = draft.current
          const proposed = view.state.doc.toString()
          if (proposed === base) return
          await post(`/api/projects/${projectId}/proposals`, { fileId, base, proposed })
          start()
        },
      }
      provider.once('sync', start)
    }
    return () => {
      // Leaving the file with a draft: file it as a suggestion rather than lose it.
      if (suggesting && draft.current && draft.current.text() !== draft.current.base) post(`/api/projects/${projectId}/proposals`, { fileId, base: draft.current.base, proposed: draft.current.text() }).catch(() => {})
      draft.current = null
      clearTimeout(selectionTimer)
      if (apiRef) apiRef.current = null
      view.destroy()
      provider.destroy()
      provider.awareness.destroy()
      doc.destroy()
    }
  }, [fileId, readOnly, suggesting, user.id])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const length = view.state.doc.length
    const marks = []
    for (const range of commentRanges ?? []) {
      if (range.start == null || range.end == null || range.end <= range.start || range.end > length) continue
      marks.push(Decoration.mark({ class: `cm-comment-mark${range.active ? ' active' : ''}`, attributes: { title: range.title ?? '' } }).range(range.start, range.end))
    }
    for (const range of claimRanges ?? []) {
      if (range.start == null || range.end == null || range.end <= range.start || range.end > length) continue
      marks.push(Decoration.mark({ class: 'cm-claim-mark', attributes: { title: `claim: ${range.title}` } }).range(range.start, range.end))
    }
    marks.sort((a, b) => a.from - b.from || a.to - b.to)
    view.dispatch({ effects: setHighlights.of(Decoration.set(marks, true)) })
  }, [commentRanges, claimRanges, connected])

  // Proposals are placed in the text as the editor has it; of several that rewrite one passage the newest is shown.
  // In a draft (suggesting mode) the text is one's own and nothing is marked.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const marks = []
    if (!suggesting) {
      for (const item of placeProposals(proposals ?? [], view.state.doc.toString(), path)) {
        if (item.hidden) continue
        for (const change of wordChanges(item.removed, item.added)) {
          const from = item.at + change.start
          const to = item.at + change.end
          if (to > view.state.doc.length) continue
          if (to > from) marks.push(Decoration.mark({ class: 'cm-prop-del', attributes: { 'data-proposal': item.key } }).range(from, to))
          if (change.added) marks.push(Decoration.widget({ widget: new ProposedText(change.added, item.key, !item.removed), side: 1 }).range(to))
        }
      }
    }
    view.dispatch({ effects: setProposalMarks.of(Decoration.set(marks, true)) })
  }, [proposals, path, connected, synced, suggesting])

  const act = run => async () => { setNote(''); try { await run() } catch (problem) { setNote(problem.message) } }
  return (
    <>
      {suggesting && (
        <div className="suggest-bar small">
          <span className="strong" title={t('suggestTitle')}>{t('suggesting')}</span>
          <span className="muted">{dirty ? t('suggestDraft') : t('suggestHint')}</span>
          {note && <span className="error-text">{note}</span>}
          <span className="grow" />
          <button className="small primary" disabled={!dirty} onClick={act(() => draft.current?.submit())}>{t('suggestSubmit')}</button>
          <button className="small ghost" disabled={!dirty} onClick={act(() => draft.current?.reset())}>{t('suggestDiscard')}</button>
        </div>
      )}
      <div className={`editor-host ${connected ? '' : 'offline'} ${suggesting ? 'suggesting' : ''}`} ref={host} data-path={path} />
    </>
  )
}
