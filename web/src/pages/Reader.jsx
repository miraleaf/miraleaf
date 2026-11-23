import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import { ArrowLeft, Bot, CloudDownload, FileUp, FolderOpen, Highlighter, Lightbulb, Minus, NotebookPen, Plus, Send, Sparkles, Trash2 } from 'lucide-react'
import { del, get, patch, post } from '../api.js'
import { bridge } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { pdfSource } from '../components/PdfViewer.jsx'
import { Header } from './Dashboard.jsx'
import { Evidence, Suggestions } from './Library.jsx'
import { readingContext } from '../../../shared/capture.js'
import { readDocument, saveReferences } from '../pdftext.js'

const COLORS = { yellow: 'rgba(255, 214, 10, 0.38)', green: 'rgba(52, 199, 89, 0.32)', blue: 'rgba(10, 132, 255, 0.26)', pink: 'rgba(255, 55, 135, 0.26)' }

/**
 * Reading a library item: its PDF from this computer (the desktop app's local
 * store, or a file the reader opens in the browser — never uploaded), text
 * selection → highlight / note / "explain", shared annotations, and questions
 * to the model grounded in the pages being read.
 */
export function Reader({ me, config, itemId }) {
  const { t, lang } = useI18n()
  const [item, setItem] = useState(null)
  const [error, setError] = useState('')
  const [source, setSource] = useState(null) // { url } | { data }
  const [pdfState, setPdfState] = useState(bridge?.library ? 'checking' : 'none')
  const [annotations, setAnnotations] = useState([])
  const [tab, setTab] = useState('ask')
  const [extraction, setExtraction] = useState(null)
  const loadExtraction = useCallback(() => get('/api/library').then(data => setExtraction(data.features?.extractions ? { ...data.features.extractions, aiRemaining: data.aiRemaining } : null)).catch(() => {}), [])
  useEffect(() => { loadExtraction() }, [loadExtraction])

  const load = useCallback(async () => {
    const [entry, notes] = await Promise.all([get(`/api/library/items/${itemId}`), get(`/api/library/items/${itemId}/annotations`)])
    setItem(entry)
    setAnnotations(notes)
    return entry
  }, [itemId])

  useEffect(() => {
    load().then(async entry => {
      if (!bridge?.library) return
      const local = await bridge.library.open(entry.key)
      if (local) { setSource({ url: local.url }); setPdfState('local') } else setPdfState('none')
    }).catch(problem => setError(problem.message))
  }, [load])

  async function fetchPdf() {
    setPdfState('downloading')
    const result = await bridge.library.fetch(item.key, item.pdfUrl)
    if (result.ok) { setSource({ url: result.url }); setPdfState('local') } else { setError(result.error); setPdfState('none') }
  }
  async function importPdf() {
    const result = await bridge.library.import(item.key)
    if (!result) return
    if (result.ok) { setSource({ url: result.url }); setPdfState('local') } else setError(result.error)
  }
  async function openFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setSource({ data: new Uint8Array(await file.arrayBuffer()), name: file.name })
    setPdfState('file')
  }

  const canEdit = item && item.role !== 'viewer'
  const reload = async () => setAnnotations(await get(`/api/library/items/${itemId}/annotations`))

  return (
    <div className="page reader-page-root">
      <Header me={me} config={config} />
      <div className="reader">
        <div className="reader-main">
          <div className="reader-head">
            <button className="ghost small" onClick={() => navigate(item ? `/library?c=${item.collectionId}` : '/library')}><ArrowLeft size={14} />{t('library')}</button>
            <div className="grow">
              <div className="reader-title serif">{item?.title ?? '…'}</div>
              <div className="muted small ellipsis">{[item?.authors?.slice(0, 4).join(', '), item?.venue, item?.date?.slice(0, 4)].filter(Boolean).join(' · ')}</div>
            </div>
            {pdfState === 'local' && <button className="ghost small" title={t('libReveal')} onClick={() => bridge.library.reveal(item.key)}><FolderOpen size={14} /></button>}
          </div>
          {error && <div className="error-box">{error}</div>}
          {source
            ? <PdfReader source={source} annotations={annotations} canEdit={canEdit} itemId={itemId} onAnnotated={reload}
                onLoaded={async doc => {
                  // First time this PDF is open here: its reference list feeds the paper map (no model call).
                  if (!canEdit || item?.referenceCount) return
                  const { references } = await readDocument(doc)
                  if (references.length && await saveReferences(itemId, references)) setItem(old => ({ ...old, referenceCount: references.length }))
                }} onExplain={passage => { setTab('ask'); window.dispatchEvent(new CustomEvent('miraleaf:explain', { detail: passage })) }} />
            : (
              <div className="reader-empty card">
                <p>{t('libNoPdf')}</p>
                <p className="muted small">{t('libPdfPrivate')}</p>
                <div className="row gap wrap">
                  {bridge?.library && item?.pdfUrl && <button className="primary" disabled={pdfState === 'downloading'} onClick={fetchPdf}><CloudDownload size={15} />{pdfState === 'downloading' ? t('libDownloading') : t('libDownloadPdf')}</button>}
                  {bridge?.library && <button onClick={importPdf}><FileUp size={15} />{t('libImportPdf')}</button>}
                  {!bridge?.library && (
                    <label className="button primary file-button"><FileUp size={15} />{t('libOpenLocalPdf')}<input type="file" accept="application/pdf,.pdf" hidden onChange={openFile} /></label>
                  )}
                  {!bridge?.library && item?.pdfUrl && <a className="button" href={item.pdfUrl} target="_blank" rel="noreferrer noopener"><CloudDownload size={15} />{t('libGetPdf')}</a>}
                </div>
                {!bridge?.library && <p className="muted small">{t('libDesktopKeeps')}</p>}
              </div>
            )}
        </div>
        <aside className="reader-side">
          <div className="reader-tabs">
            <button className={tab === 'ask' ? 'on' : ''} onClick={() => setTab('ask')}><Bot size={14} />{t('libAskTab')}</button>
            <button className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}><NotebookPen size={14} />{t('libNotesTab')} <span className="muted">{annotations.length || ''}</span></button>
            <button className={tab === 'facets' ? 'on' : ''} onClick={() => setTab('facets')}><Sparkles size={14} />{t('libFacetsTab')}</button>
          </div>
          {item && <AskPanel hidden={tab !== 'ask'} item={item} config={config} lang={lang} canEdit={canEdit} onSaved={reload} />}
          {tab === 'notes' && <NotesPanel annotations={annotations} me={me} item={item} onChanged={reload} />}
          {tab === 'facets' && item && (
            <div className="reader-notes">
              {canEdit ? <Suggestions item={item} extraction={extraction} onUsed={loadExtraction} getText={async () => current.doc ? readDocument(current.doc) : null} onApplied={async () => { setItem(await get(`/api/library/items/${itemId}`)); loadExtraction() }} onError={setError} />
                : <p className="muted small">{t('libViewerNoExtract')}</p>}
              <StoredFacets item={item} />
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

/* ------------------------------ PDF with a text layer ------------------------------ */

/** The document being read, shared with the ask panel (page text for context). */
const current = { doc: null, page: 1 }

function PdfReader({ source, annotations, canEdit, itemId, onAnnotated, onExplain, onLoaded }) {
  const { t } = useI18n()
  const container = useRef(null)
  const [pages, setPages] = useState([])
  const [scale, setScale] = useState(0)
  const [error, setError] = useState('')
  const [selection, setSelection] = useState(null) // { page, rects, text, x, y }

  useEffect(() => {
    let cancelled = false
    const task = source.url ? pdfSource(source.url) : pdfjs.getDocument({ data: source.data.slice() })
    task.promise.then(async doc => {
      if (cancelled) return
      current.doc = doc
      const list = []
      for (let index = 1; index <= doc.numPages; index += 1) {
        const page = await doc.getPage(index)
        list.push({ index, page, viewport: page.getViewport({ scale: 1 }) })
      }
      if (cancelled) return
      setPages(list)
      setScale(+(((container.current?.clientWidth ?? 800) - 40) / list[0].viewport.width).toFixed(2))
      onLoaded?.(doc)
    }).catch(problem => { if (!cancelled) setError(problem.message) })
    return () => { cancelled = true; current.doc = null; task.destroy?.() }
  }, [source])

  // Dragging across gaps between text runs would select to the end of the page (and beyond); as in pdf.js's own
  // viewer, the layer's end-of-content element follows the selection's moving end and catches the drag.
  useEffect(() => {
    let previous = null
    const reset = () => {
      for (const layer of document.querySelectorAll('.reader-pdf-page .textLayer')) {
        layer.classList.remove('selecting')
        const end = layer.querySelector(':scope .endOfContent')
        if (end && end.parentElement !== layer) { layer.append(end); end.style.width = ''; end.style.height = ''; end.style.userSelect = '' }
      }
      previous = null
    }
    const down = event => event.target.closest?.('.textLayer')?.classList.add('selecting')
    const change = () => {
      const selected = document.getSelection()
      if (!selected.rangeCount) return reset()
      const range = selected.getRangeAt(0)
      const modifyStart = previous && (range.compareBoundaryPoints(Range.END_TO_END, previous) === 0 || range.compareBoundaryPoints(Range.START_TO_END, previous) === 0)
      let anchor = modifyStart ? range.startContainer : range.endContainer
      if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode
      if (!modifyStart && range.endOffset === 0) {
        do {
          while (anchor && !anchor.previousSibling) anchor = anchor.parentNode
          anchor = anchor?.previousSibling
        } while (anchor && !anchor.childNodes.length)
      }
      const layer = anchor?.parentElement?.closest('.reader-pdf-page .textLayer')
      const end = layer?.querySelector('.endOfContent')
      if (layer && end && anchor.parentElement) {
        end.style.width = layer.style.width
        end.style.height = layer.style.height
        end.style.userSelect = 'text'
        anchor.parentElement.insertBefore(end, modifyStart ? anchor : anchor.nextSibling)
      }
      previous = range.cloneRange()
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', reset)
    document.addEventListener('selectionchange', change)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('pointerup', reset); document.removeEventListener('selectionchange', change) }
  }, [])

  // Which page is being read: the one crossing the middle of the view.
  const onScroll = () => {
    const box = container.current.getBoundingClientRect()
    for (const element of container.current.querySelectorAll('.reader-pdf-page')) {
      const rect = element.getBoundingClientRect()
      if (rect.top <= box.top + box.height / 2 && rect.bottom >= box.top + box.height / 2) { current.page = Number(element.dataset.page); break }
    }
    setSelection(null)
  }

  function onMouseUp() {
    const chosen = getSelection()
    const text = String(chosen ?? '').trim()
    if (!text || !chosen.rangeCount) return setSelection(null)
    const range = chosen.getRangeAt(0)
    const pageEl = (range.startContainer.parentElement ?? range.startContainer).closest?.('.reader-pdf-page')
    if (!pageEl) return setSelection(null)
    const pageRect = pageEl.getBoundingClientRect()
    const rects = [...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1)
      .map(rect => [(rect.left - pageRect.left) / scale, (rect.top - pageRect.top) / scale, rect.width / scale, rect.height / scale].map(value => +value.toFixed(1)))
    const last = range.getBoundingClientRect()
    const box = container.current.getBoundingClientRect()
    setSelection({ page: Number(pageEl.dataset.page), rects: merge(rects), text: text.slice(0, 8000), x: last.left - box.left + container.current.scrollLeft, y: last.bottom - box.top + container.current.scrollTop + 6 })
  }

  async function annotate(note = '') {
    if (!selection) return
    await post(`/api/library/items/${itemId}/annotations`, { page: selection.page, rects: selection.rects, text: selection.text, note, color: 'yellow', kind: note ? 'note' : 'highlight' })
    getSelection().removeAllRanges()
    setSelection(null)
    onAnnotated()
  }

  return (
    <div className="reader-pdf">
      <div className="pane-toolbar">
        <button className="ghost small" onClick={() => setScale(value => Math.max(0.4, +(value - 0.1).toFixed(2)))}><Minus size={14} /></button>
        <span className="small muted">{Math.round(scale * 100)}%</span>
        <button className="ghost small" onClick={() => setScale(value => Math.min(3, +(value + 0.1).toFixed(2)))}><Plus size={14} /></button>
        <span className="grow" />
        <span className="muted small">{t('libSelectHint')}</span>
      </div>
      <div className="reader-scroll" ref={container} onScroll={onScroll} onMouseUp={onMouseUp}>
        {error && <div className="error-box">{error}</div>}
        {scale > 0 && pages.map(page => (
          <ReaderPage key={page.index} page={page} scale={scale} highlights={annotations.filter(annotation => annotation.page === page.index && annotation.rects?.length)} />
        ))}
        {selection && (
          <div className="reader-popover" style={{ left: Math.max(8, selection.x - 120), top: selection.y }} onMouseUp={event => event.stopPropagation()}>
            <button className="small" onClick={() => onExplain({ text: selection.text, page: selection.page })}><Lightbulb size={13} />{t('libExplain')}</button>
            {canEdit && <button className="small" onClick={() => annotate()}><Highlighter size={13} />{t('libHighlight')}</button>}
            {canEdit && <button className="small" onClick={() => { const note = prompt(t('libNote')); if (note?.trim()) annotate(note.trim()) }}><NotebookPen size={13} />{t('libNote')}</button>}
          </div>
        )}
      </div>
    </div>
  )
}

/** Merge the many small rectangles of a text selection into one per line. */
function merge(rects) {
  const lines = []
  for (const rect of rects.sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const line = lines.find(other => Math.abs(other[1] - rect[1]) < rect[3] * 0.5)
    if (!line) { lines.push([...rect]); continue }
    const right = Math.max(line[0] + line[2], rect[0] + rect[2])
    line[0] = Math.min(line[0], rect[0])
    line[2] = right - line[0]
    line[3] = Math.max(line[3], rect[3])
  }
  return lines.slice(0, 200)
}

function ReaderPage({ page, scale, highlights }) {
  const canvas = useRef(null)
  const layer = useRef(null)
  const holder = useRef(null)
  const [visible, setVisible] = useState(page.index <= 2)
  const viewport = useMemo(() => page.page.getViewport({ scale }), [page, scale])

  useEffect(() => {
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setVisible(true) }, { rootMargin: '600px' })
    observer.observe(holder.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    const ratio = window.devicePixelRatio || 1
    const element = canvas.current
    element.width = Math.floor(viewport.width * ratio)
    element.height = Math.floor(viewport.height * ratio)
    const task = page.page.render({ canvasContext: element.getContext('2d'), viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null })
    task.promise.catch(() => {})
    layer.current.replaceChildren()
    const text = new pdfjs.TextLayer({ textContentSource: page.page.streamTextContent(), container: layer.current, viewport })
    text.render().catch(() => {})
    return () => { task.cancel(); text.cancel() }
  }, [visible, page, viewport])

  return (
    <div ref={holder} className="reader-pdf-page" data-page={page.index}
      style={{ width: viewport.width, height: viewport.height, '--scale-factor': scale, '--user-unit': 1, '--total-scale-factor': scale }}>
      {visible && <canvas ref={canvas} style={{ width: viewport.width, height: viewport.height }} />}
      {highlights.flatMap(annotation => annotation.rects.map((rect, index) => (
        <div key={`${annotation.id}-${index}`} className="reader-mark" title={annotation.note || annotation.authorName}
          style={{ left: rect[0] * scale, top: rect[1] * scale, width: rect[2] * scale, height: rect[3] * scale, background: COLORS[annotation.color] ?? COLORS.yellow }} />
      )))}
      <div ref={layer} className="textLayer" />
    </div>
  )
}

/** Pages for the model: the one being read, its neighbours, and those that mention the question's terms (shared/capture.js). */
async function pageText(around, question = '') {
  const doc = current.doc
  if (!doc) return { context: '', page: null }
  if (current.pages?.doc !== doc) {
    const pages = []
    for (let number = 1; number <= doc.numPages; number += 1) {
      const content = await (await doc.getPage(number)).getTextContent()
      pages.push(content.items.map(entry => entry.str + (entry.hasEOL ? '\n' : '')).join('').replace(/[ \t]+/g, ' '))
    }
    current.pages = { doc, pages }
  }
  return { context: readingContext(current.pages.pages, around, question), page: around }
}

/* ------------------------------ asking ------------------------------ */

function AskPanel({ hidden, item, config, lang, canEdit, onSaved }) {
  const { t } = useI18n()
  const [turns, setTurns] = useState([])
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const scroller = useRef(null)
  const ready = config.ai?.ready

  const ask = useCallback(async (text, passage = null) => {
    if (!text.trim() || busy) return
    setBusy(true)
    const turn = { question: text, passage, answer: null, page: passage?.page ?? current.page }
    setTurns(list => [...list, turn])
    try {
      const { context, page } = await pageText(passage?.page ?? current.page, passage ? '' : text)
      const { answer } = await post(`/api/library/items/${item.id}/ask`, { question: text, passage: passage?.text, context: context || undefined, page: page ?? undefined, language: lang })
      setTurns(list => list.map(entry => entry === turn ? { ...turn, answer } : entry))
    } catch (problem) {
      setTurns(list => list.map(entry => entry === turn ? { ...turn, error: problem.message } : entry))
    } finally { setBusy(false) }
  }, [busy, item.id, lang])

  useEffect(() => {
    const onExplain = event => ask(t('libExplainPrompt'), event.detail)
    window.addEventListener('miraleaf:explain', onExplain)
    return () => window.removeEventListener('miraleaf:explain', onExplain)
  }, [ask, t])
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }) }, [turns])

  async function keep(turn) {
    await post(`/api/library/items/${item.id}/annotations`, { page: turn.page ?? null, kind: 'ai', text: turn.passage?.text ?? turn.question, note: `${turn.question}\n\n${turn.answer}`, color: 'blue' })
    onSaved()
  }

  return (
    <div className="reader-ask" hidden={hidden}>
      {!ready && <div className="notice-box">{t('aiUnavailable')}</div>}
      <div className="reader-turns" ref={scroller}>
        {turns.length === 0 && (
          <div className="reader-quick">
            <p className="muted small">{t('libAskHint')}</p>
            {['libQuickSummary', 'libQuickContrib', 'libQuickMethod', 'libQuickLimits'].map(key => (
              <button key={key} className="small" disabled={!ready || busy} onClick={() => ask(t(key))}><Sparkles size={13} />{t(key)}</button>
            ))}
          </div>
        )}
        {turns.map((turn, index) => (
          <div key={index} className="reader-turn">
            {turn.passage && <blockquote className="library-quote">p. {turn.passage.page} · {turn.passage.text.slice(0, 400)}</blockquote>}
            <div className="reader-q">{turn.question}</div>
            {turn.error ? <div className="error-box">{turn.error}</div>
              : turn.answer === null ? <div className="muted small">{t('thinking')}</div>
              : <div className="reader-a">{turn.answer}</div>}
            {turn.answer && canEdit && <button className="ghost tiny" onClick={() => keep(turn)}><NotebookPen size={12} />{t('libKeepNote')}</button>}
          </div>
        ))}
      </div>
      <form className="reader-input" onSubmit={event => { event.preventDefault(); ask(question); setQuestion('') }}>
        <textarea rows={2} value={question} disabled={!ready} placeholder={t('libAskPlaceholder')} onChange={event => setQuestion(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); ask(question); setQuestion('') } }} />
        <button className="primary" disabled={!ready || busy || !question.trim()}><Send size={14} /></button>
      </form>
    </div>
  )
}

function NotesPanel({ annotations, me, item, onChanged }) {
  const { t } = useI18n()
  // Scroll the PDF pane only (scrollIntoView would also move the page around it).
  const go = page => {
    const target = document.querySelector(`.reader-pdf-page[data-page="${page}"]`)
    const scroller = document.querySelector('.reader-scroll')
    if (target && scroller) scroller.scrollTo({ top: target.offsetTop - 16, behavior: 'smooth' })
  }
  return (
    <div className="reader-notes">
      {annotations.length === 0 && <p className="muted small">{t('libNoNotes')}</p>}
      {annotations.map(annotation => (
        <div key={annotation.id} className="reader-note" onClick={() => annotation.page && go(annotation.page)}>
          <div className="row gap-s small muted">
            <span className="reader-swatch" style={{ background: COLORS[annotation.color] }} />
            {annotation.page ? `p. ${annotation.page}` : ''} · {annotation.authorName ?? '—'}{annotation.kind === 'ai' ? ' · AI' : ''}
            <span className="grow" />
            {annotation.author === me.user.id && (
              <>
                <button className="ghost tiny" onClick={async event => { event.stopPropagation(); const note = prompt(t('libNote'), annotation.note); if (note !== null) { await patch(`/api/library/annotations/${annotation.id}`, { note }); onChanged() } }}><NotebookPen size={12} /></button>
                <button className="ghost tiny danger" onClick={async event => { event.stopPropagation(); await del(`/api/library/annotations/${annotation.id}`); onChanged() }}><Trash2 size={12} /></button>
              </>
            )}
          </div>
          {annotation.text && <div className="reader-note-text">{annotation.text.slice(0, 600)}</div>}
          {annotation.note && <div className="reader-note-note">{annotation.note}</div>}
        </div>
      ))}
    </div>
  )
}

/** The aspect answers already stored on the item (the collection's comparison table row). */
function StoredFacets({ item }) {
  const { t } = useI18n()
  const labels = new Map((item.aspects ?? []).map(aspect => [aspect.key, aspect.label]))
  const entries = Object.entries(item.facets ?? {}).filter(([key]) => labels.has(key))
  if (!entries.length) return null
  return (
    <div className="library-section">
      {entries.map(([key, facet]) => (
        <div key={key} className={`library-facet ${facet.stated ? '' : 'unstated'}`}>
          <div className="small strong">{labels.get(key)}</div>
          <div className="small">{facet.summary}</div>
          {facet.concepts?.length > 0 && <div className="row gap-s wrap">{facet.concepts.map(name => <span key={name} className="chip">{name}</span>)}</div>}
          <Evidence list={facet.evidence} onPage={page => document.querySelector('.reader-scroll')?.scrollTo({ top: document.querySelector(`.reader-pdf-page[data-page="${page}"]`)?.offsetTop - 16, behavior: 'smooth' })} />
        </div>
      ))}
    </div>
  )
}
