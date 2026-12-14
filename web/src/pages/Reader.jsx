import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import { ArrowUpRight, BookOpenText, Check, ChevronLeft, ChevronRight, FileText, ListChecks, MoveHorizontal, PanelRightClose, PanelRightOpen, ScanSearch, Search, ShieldCheck, X, ArrowLeft, Bot, CloudDownload, FileUp, FolderOpen, Highlighter, Lightbulb, Minus, NotebookPen, Plus, Send, Sparkles, Trash2 } from 'lucide-react'
import { del, get, patch, post } from '../api.js'
import { bridge } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { pdfSource } from '../components/PdfViewer.jsx'
import { ClippedContent } from '../components/library/ClippedContent.jsx'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { Modal } from '../components/Modal.jsx'
import './reader.css'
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
  const fileInput = useRef(null)
  const [source, setSource] = useState(null) // { url } | { data }
  const [pdfState, setPdfState] = useState(bridge?.library ? 'checking' : 'none')
  const [annotations, setAnnotations] = useState([])
  const [toolsOpen, setToolsOpen] = useState(true)
  const [dragging, setDragging] = useState(false)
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

  async function desktopPdf(download) {
    if (!item || pdfState === 'downloading') return
    setError('')
    setPdfState(download ? 'downloading' : 'checking')
    try {
      const result = await (download ? bridge.library.fetch(item.key, item.pdfUrl) : bridge.library.import(item.key))
      if (result?.ok) {
        setSource({ url: result.url })
        setPdfState('local')
        return
      }
      if (result) setError(result.error)
    } catch (problem) { setError(problem.message) }
    setPdfState('none')
  }
  async function openFile(file) {
    if (!file) return
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return setError(t('uxBadPdf'))
    setError('')
    try {
      setSource({ data: new Uint8Array(await file.arrayBuffer()), name: file.name })
      setPdfState('file')
    } catch (problem) { setError(problem.message) }
  }

  const canEdit = item && item.role !== 'viewer'
  const clipped = item && (item.quote || (item.kind !== 'paper' && (item.url || item.excerpt || item.note || item.abstract)))
  const reload = async () => setAnnotations(await get(`/api/library/items/${itemId}/annotations`))

  return (
    <div className="page reader-page-root">
      <Header me={me} config={config} title={item?.title} />
      <div className={`reader${toolsOpen ? '' : ' tools-hidden'}`}>
        <div className="reader-main">
          <div className="reader-head">
            <button className="ghost small" onClick={() => history.state?.fromLibrary ? history.back() : navigate(item ? `/library?c=${item.collectionId}` : '/library')}><ArrowLeft size={14} />{t('library')}</button>
            <div className="grow">
              <div className="reader-title" title={item?.title}>{item?.title ?? '…'}</div>
              <div className="muted small ellipsis">{[item?.authors?.slice(0, 4).join(', '), item?.venue, item?.date?.slice(0, 4)].filter(Boolean).join(' · ')}</div>
            </div>
            {pdfState === 'local' && <button className="ghost small" title={t('libReveal')} onClick={() => bridge.library.reveal(item.key)}><FolderOpen size={14} /></button>}
            <button className="ghost small reader-toggle" aria-controls="reading-tools" aria-expanded={toolsOpen}
              title={t(toolsOpen ? 'uxHidePanel' : 'uxShowPanel')} onClick={() => setToolsOpen(!toolsOpen)}>
              {toolsOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
            </button>
          </div>
          {error && <div className="error-box" role="alert">{error}</div>}
          {source
            ? <PdfReader source={source} annotations={annotations} canEdit={canEdit} itemId={itemId} onAnnotated={reload} onFailure={() => { setSource(null); setPdfState('none'); setError(t('uxBadPdf')) }}
                onLoaded={async doc => {
                  // First time this PDF is open here: its reference list feeds the paper map (no model call).
                  if (!canEdit || item?.referenceCount) return
                  const { references } = await readDocument(doc)
                  if (references.length && await saveReferences(itemId, references)) setItem(old => ({ ...old, referenceCount: references.length }))
                }} onExplain={passage => { setToolsOpen(true); setTab('ask'); window.dispatchEvent(new CustomEvent('miraleaf:explain', { detail: passage })) }} />
            : !item || pdfState === 'checking' ? (!error && <p className="center muted" role="status">{t('uxLoading')}</p>) : (
              <div className={`reader-empty card${clipped ? ' reader-clip' : ''}${dragging ? ' dragging' : ''}`}
                onDragOver={event => { if (!bridge?.library && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
                onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
                onDrop={event => { event.preventDefault(); setDragging(false); if (!bridge?.library) openFile(event.dataTransfer.files[0]) }}>
                {clipped ? <article>
                  <h2>{item.title}</h2>
                  {item.url && <a className="row gap-s small" href={item.url} target="_blank" rel="noreferrer noopener">{t('libOpenSource')}<ArrowUpRight size={14} /></a>}
                  <ClippedContent item={item} reading />
                  {item.note && <div><strong className="small">{t('libNote')}</strong><p className="library-text">{item.note}</p></div>}
                </article> : <>
                <span className="pdf-illustration"><FileText size={32} strokeWidth={1.5} /></span>
                <h2>{t(bridge?.library ? 'libNoPdf' : 'uxDropPdf')}</h2>
                <p className="muted small"><ShieldCheck size={15} /> {t('libPdfPrivate')}</p>
                </>}
                <div className="row gap wrap">
                  {bridge?.library && item?.pdfUrl && <button className="primary" disabled={pdfState === 'downloading'} onClick={() => desktopPdf(true)}><CloudDownload size={15} />{pdfState === 'downloading' ? t('libDownloading') : t('libDownloadPdf')}</button>}
                  {bridge?.library && <button disabled={pdfState === 'downloading'} onClick={() => desktopPdf(false)}><FileUp size={15} />{t('libImportPdf')}</button>}
                  {!bridge?.library && (
                    <>
                      <button className="primary" onClick={() => fileInput.current?.click()}><FileUp size={15} />{t('libOpenLocalPdf')}</button>
                      <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden onChange={event => { openFile(event.target.files[0]); event.target.value = '' }} />
                    </>
                  )}
                  {!bridge?.library && item?.pdfUrl && <a className="button" href={item.pdfUrl} target="_blank" rel="noreferrer noopener"><CloudDownload size={15} />{t('libGetPdf')}</a>}
                </div>
                {!clipped && !bridge?.library && <p className="muted small">{t('libDesktopKeeps')}</p>}
              </div>
            )}
        </div>
        <aside className="reader-side" id="reading-tools" hidden={!toolsOpen}>
          <div className="reader-tabs">
            <button aria-pressed={tab === 'ask'} className={tab === 'ask' ? 'on' : ''} onClick={() => setTab('ask')}><Bot size={14} />{t('libAskTab')}</button>
            <button aria-pressed={tab === 'notes'} className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}><NotebookPen size={14} />{t('libNotesTab')} <span className="muted">{annotations.length || ''}</span></button>
            <button aria-pressed={tab === 'facets'} className={tab === 'facets' ? 'on' : ''} onClick={() => setTab('facets')}><Sparkles size={14} />{t('libFacetsTab')}</button>
          </div>
          {item && <AskPanel hidden={tab !== 'ask'} item={item} config={config} lang={lang} canEdit={canEdit} onSaved={reload} />}
          {tab === 'notes' && item && <NotesPanel hasPdf={!!source} annotations={annotations} me={me} item={item} onChanged={reload} />}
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

function PdfReader({ source, annotations, canEdit, itemId, onAnnotated, onExplain, onLoaded, onFailure }) {
  const { t } = useI18n()
  const container = useRef(null)
  const [pages, setPages] = useState([])
  const [width, setWidth] = useState(0)
  const [zoom, setZoom] = useState('auto')
  const [pageNumber, setPageNumber] = useState(1)
  const [pageInput, setPageInput] = useState(null)
  const [noteDraft, setNoteDraft] = useState(null)
  const previousScale = useRef(0)
  const fit = pages.length && width ? Math.max(.1, (width - 42) / pages[0].viewport.width) : 0
  const scale = zoom === 'auto' ? Math.min(fit, 1.45) : zoom === 'width' ? fit : zoom
  const [annotating, setAnnotating] = useState(false)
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
      onLoaded?.(doc)?.catch(problem => { if (!cancelled) setError(problem.message) })
    }).catch(() => { if (!cancelled) onFailure() })
    return () => { cancelled = true; current.doc = null; current.page = 1; current.pages = null; task.destroy?.() }
  }, [source])

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.target.clientWidth))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])

  // Page gaps and scroll padding stay in CSS pixels at every zoom level.
  useLayoutEffect(() => {
    const root = container.current
    const previous = previousScale.current
    previousScale.current = scale
    if (!previous || !scale || previous === scale) return
    const page = root.querySelector(`[data-page="${current.page}"]`)
    if (page) {
      const gap = 16 + (current.page - 1) * 14
      const oldTop = gap + (page.offsetTop - gap) * previous / scale
      root.scrollTop = page.offsetTop - 16 + (root.scrollTop + 16 - oldTop) * scale / previous
    }
    root.scrollLeft = Math.max(0, (root.scrollWidth - root.clientWidth) / 2)
    setSelection(null)
  }, [scale])

  function go(number) {
    setPageInput(null)
    if (!Number.isInteger(number) || number < 1 || number > pages.length) return
    jumpToPage(number)
    current.page = number
    setPageNumber(number)
  }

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

  // The page at the top third of the viewport supplies the question context.
  const onScroll = () => {
    const root = container.current
    const position = root.scrollTop + root.clientHeight / 3
    const sheets = root.getElementsByClassName('reader-pdf-page')
    let low = 0, high = sheets.length - 1
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (sheets[mid].offsetTop <= position) low = mid
      else high = mid - 1
    }
    current.page = low + 1
    setPageNumber(current.page)
    setSelection(null)
  }

  function onMouseUp() {
    const chosen = getSelection()
    const text = String(chosen ?? '').trim()
    if (!text || !chosen.rangeCount) return setSelection(null)
    // WebKit can anchor the first word on the page element, before the canvas.
    // Restrict the range to the text layer so it never paints the entire sheet.
    const range = chosen.getRangeAt(0).cloneRange()
    const start = range.startContainer
    const pageEl = (start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement)?.closest('.reader-pdf-page')
    const layer = pageEl?.querySelector('.textLayer')
    if (!layer || !pageEl.contains(range.endContainer)) return setSelection(null)
    if (!layer.contains(start)) range.setStart(layer, 0)
    if (!layer.contains(range.endContainer)) range.setEnd(layer, layer.childNodes.length)
    const pageRect = pageEl.getBoundingClientRect()
    const rects = [...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1)
      .map(rect => [(rect.left - pageRect.left) / scale, (rect.top - pageRect.top) / scale, rect.width / scale, rect.height / scale].map(value => +value.toFixed(1)))
    if (!rects.length) return setSelection(null)
    const last = range.getBoundingClientRect()
    const box = container.current.getBoundingClientRect()
    const root = container.current
    const x = root.scrollLeft + Math.max(6, Math.min(last.left - box.left - 80, root.clientWidth - 294))
    const y = root.scrollTop + Math.max(6, last.bottom + 54 < box.bottom ? last.bottom - box.top + 6 : last.top - box.top - 48)
    setSelection({ page: Number(pageEl.dataset.page), rects: merge(rects), text: text.slice(0, 8000), x, y })
  }

  async function annotate(passage, note = '', color = 'yellow') {
    if (!passage || annotating) return
    setAnnotating(true)
    setError('')
    try {
      const { page, rects, text } = passage
      await post(`/api/library/items/${itemId}/annotations`, { page, rects, text, note, color, kind: note ? 'note' : 'highlight' })
      getSelection().removeAllRanges()
      setSelection(null)
      setNoteDraft(null)
      await onAnnotated()
    } catch (problem) {
      if (noteDraft) throw problem
      setError(problem.message)
    } finally { setAnnotating(false) }
  }

  return (
    <div className="reader-pdf">
      <div className="pane-toolbar">
        <button className="ghost small" aria-label={t('uxPrev')} disabled={pageNumber <= 1} onClick={() => go(pageNumber - 1)}><ChevronLeft size={16} /></button>
        <input className="page-number" aria-label={t('uxPage')} inputMode="numeric" disabled={!scale} value={pageInput ?? pageNumber}
          onFocus={event => event.target.select()} onChange={event => setPageInput(event.target.value)}
          onBlur={() => { if (pageInput !== null) go(Number(pageInput)) }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') event.target.blur()
            if (event.key === 'Escape') setPageInput(null)
          }} />
        <span className="small muted">/ {pages.length || '…'}</span>
        <button className="ghost small" aria-label={t('uxNext')} disabled={!scale || pageNumber >= pages.length} onClick={() => go(pageNumber + 1)}><ChevronRight size={16} /></button>
        <span className="reader-separator" />
        <button className="ghost small" aria-label={t('uxZoomOut')} disabled={scale <= 0.2} onClick={() => setZoom(Math.max(0.2, +(scale - 0.1).toFixed(2)))}><Minus size={15} /></button>
        <span className="small zoom-value">{scale ? `${Math.round(scale * 100)}%` : '…'}</span>
        <button className="ghost small" aria-label={t('uxZoomIn')} disabled={!scale || scale >= 3} onClick={() => setZoom(Math.min(3, +(scale + 0.1).toFixed(2)))}><Plus size={15} /></button>
        <button className="ghost small" title={t('uxFit')} aria-pressed={zoom === 'width'} onClick={() => setZoom(zoom === 'width' ? 'auto' : 'width')}><MoveHorizontal size={16} /></button>
        <span className="grow" />
        <span className="muted small selection-hint">{t('libSelectHint')}</span>
      </div>
      {noteDraft && <NoteEditor passage={noteDraft} onClose={() => setNoteDraft(null)} onSave={(note, color) => annotate(noteDraft, note, color)} />}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="reader-scroll" ref={container} tabIndex={0} onScroll={onScroll} onMouseUp={onMouseUp} onTouchEnd={() => requestAnimationFrame(onMouseUp)}>
        {!pages.length && <p className="center muted" role="status">{t('uxLoading')}</p>}
        {scale > 0 && pages.map(page => (
          <ReaderPage key={page.index} page={page} scale={scale} highlights={annotations.filter(annotation => annotation.page === page.index && annotation.rects?.length)} />
        ))}
        {selection && (
          <div className="reader-popover" style={{ left: selection.x, top: selection.y }} onMouseUp={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}>
            <button className="small" onClick={() => { onExplain({ text: selection.text, page: selection.page }); setSelection(null) }}><Lightbulb size={13} />{t('libExplain')}</button>
            {canEdit && <button className="small" disabled={annotating} onClick={() => annotate(selection)}><Highlighter size={13} />{t('libHighlight')}</button>}
            {canEdit && <button className="small" disabled={annotating} onClick={() => { setNoteDraft(selection); setSelection(null) }}><NotebookPen size={13} />{t('libNote')}</button>}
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
    // Keep the page boxes for navigation, but only rasterize the reading window and its neighbours.
    const observer = new IntersectionObserver(entries => setVisible(entries.at(-1).isIntersecting),
      { root: holder.current.parentElement, rootMargin: '1100px 0px' })
    observer.observe(holder.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(12_000_000 / (viewport.width * viewport.height)))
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
      {visible && <div ref={layer} className="textLayer" />}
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

  const ask = useCallback(async (text, passage = null, retry = null) => {
    if (!text.trim() || busy) return
    setBusy(true)
    const turn = { question: text, passage, answer: null, page: passage?.page ?? current.page }
    setTurns(list => retry ? list.map(entry => entry === retry ? turn : entry) : [...list, turn])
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
  useEffect(() => {
    if (turns.length) scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [turns])

  async function keep(turn, index) {
    if (turn.keeping || turn.kept) return
    const update = changes => setTurns(list => list.map((entry, i) => i === index ? { ...entry, ...changes } : entry))
    update({ keeping: true, saveError: '' })
    try {
      await post(`/api/library/items/${item.id}/annotations`, { page: turn.page ?? null, kind: 'ai', text: turn.passage?.text ?? turn.question, note: `${turn.question}\n\n${turn.answer}`, color: 'blue' })
      update({ keeping: false, kept: true })
      await onSaved()
    } catch (problem) { update({ keeping: false, saveError: problem.message }) }
  }

  function send(event) {
    event.preventDefault()
    if (!ready || busy || !question.trim()) return
    ask(question)
    setQuestion('')
  }

  return (
    <div className="reader-ask" hidden={hidden}>
      {!ready && <div className="notice-box">{t('aiUnavailable')}</div>}
      <div className="reader-turns" ref={scroller}>
        {turns.length === 0 && (
          <div className="reader-quick">
            <h2><Sparkles size={19} />{t('uxToolsTitle')}</h2>
            <p className="muted small">{t('libAskHint')}</p>
            {[['libQuickSummary', BookOpenText], ['libQuickContrib', Sparkles], ['libQuickMethod', ListChecks], ['libQuickLimits', ScanSearch]].map(([key, Icon]) => (
              <button key={key} className="small" disabled={!ready || busy} onClick={() => ask(t(key))}><Icon size={16} /><span>{t(key)}</span><ArrowUpRight size={14} /></button>
            ))}
          </div>
        )}
        {turns.map((turn, index) => (
          <div key={index} className="reader-turn">
            {turn.passage && <blockquote className="library-quote">p. {turn.passage.page} · {turn.passage.text.slice(0, 400)}</blockquote>}
            <div className="reader-q">{turn.question}</div>
            {turn.error ? <div className="error-box" role="alert">{turn.error} <button className="small" disabled={busy || !ready} onClick={() => ask(turn.question, turn.passage, turn)}>{t('uxRetry')}</button></div>
              : turn.answer === null ? <div className="muted small">{t('thinking')}</div>
              : <div className="reader-a">{turn.answer}</div>}
            {turn.answer && canEdit && <button className="ghost tiny" disabled={turn.keeping || turn.kept} onClick={() => keep(turn, index)}><NotebookPen size={12} />{turn.kept ? t('uxSaved') : turn.keeping ? t('uxSaving') : t('libKeepNote')}</button>}
            {turn.saveError && <span className="error-box small" role="alert">{turn.saveError}</span>}
          </div>
        ))}
      </div>
      <form className="reader-input" onSubmit={send}>
        <textarea rows={2} aria-label={t('libAskPlaceholder')} value={question} disabled={!ready} placeholder={t('libAskPlaceholder')} onChange={event => setQuestion(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) send(event) }} />
        <button className="primary" aria-label={t('send')} disabled={!ready || busy || !question.trim()}><Send size={14} /></button>
      </form>
    </div>
  )
}

// Scroll the document only, leaving the annotation list and the rest of the app in place.
function jumpToPage(number, rect) {
  const root = document.querySelector('.reader-scroll')
  const page = root?.querySelector(`[data-page="${number}"]`)
  if (!page) return
  const scale = Number(page.style.getPropertyValue('--scale-factor'))
  const top = page.offsetTop + (rect ? rect[1] * scale - root.clientHeight * .25 : -16)
  const left = rect ? page.offsetLeft + rect[0] * scale - 32 : root.scrollLeft
  root.scrollTo({ top, left })
}

function NoteEditor({ passage, onClose, onSave }) {
  const { t } = useI18n()
  const [note, setNote] = useState(passage.note ?? '')
  const [color, setColor] = useState(passage.color ?? 'yellow')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const title = t(passage.id ? 'uxAnnotation' : 'uxAddNote')
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      await onSave(note.trim(), color)
      onClose()
    } catch (problem) { setBusy(false); setError(problem.message) }
  }
  return <Modal label={title} onClose={() => !busy && onClose()}>
    <form className="modal note-editor" onSubmit={submit}>
      <h3 className="serif">{title}</h3>
      <blockquote className="library-quote" style={{ borderColor: COLORS[color] }}>{passage.text?.slice(0, 600)}</blockquote>
      <textarea rows={5} maxLength={20000} aria-label={t('libNote')} placeholder={t('libNote')} value={note} disabled={busy}
        onChange={event => setNote(event.target.value)} onKeyDown={event => {
          if (!event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') event.target.form.requestSubmit()
        }} />
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="row wrap gap">
        <div className="row gap-s grow">
          {Object.entries(COLORS).map(([key, background]) =>
            <button key={key} type="button" className="swatch" title={t('ux' + key[0].toUpperCase() + key.slice(1))} style={{ background }}
              aria-pressed={color === key} onClick={() => setColor(key)}>{color === key && <Check size={15} />}</button>)}
        </div>
        <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
        <button className="primary" disabled={busy}>{t(busy ? 'uxSaving' : 'libSave')}</button>
      </div>
    </form>
  </Modal>
}

function NotesPanel({ annotations, me, hasPdf, onChanged }) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const visible = annotations.filter(entry => [entry.note, entry.text, entry.authorName].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="reader-notes">
      {annotations.length === 0 ? <div className="reader-no-notes"><NotebookPen size={25} /><p>{t('libNoNotes')}</p></div> :
        <div className="notes-search">
          <Search size={15} />
          <input type="search" aria-label={t('uxNotesSearch')} placeholder={t('uxNotesSearch')} value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button className="ghost tiny" aria-label={t('uxClear')} onClick={() => setQuery('')}><X size={14} /></button>}
        </div>}
      {!!annotations.length && !visible.length && <p className="muted" role="status">{t('uxNoMatches')}</p>}
      {visible.map(annotation => {
        const canJump = !!(hasPdf && annotation.page)
        const go = () => jumpToPage(annotation.page, annotation.rects?.[0])
        return <div key={annotation.id} className="reader-note" data-linked={canJump}
          onClick={() => { if (canJump && getSelection().isCollapsed) go() }}>
          <div className="row gap-s small muted">
            <span className="reader-swatch" style={{ background: COLORS[annotation.color] }} />
            {annotation.page && (canJump
              ? <button className="link small" onClick={event => { event.stopPropagation(); go() }}>p. {annotation.page}</button>
              : <span>p. {annotation.page}</span>)}
            <span className="grow ellipsis">{annotation.authorName ?? '—'}{annotation.kind === 'ai' ? ' · AI' : ''}</span>
            {annotation.author === me.user.id && <>
              <button className="ghost tiny" title={t('uxAnnotation')} onClick={event => { event.stopPropagation(); setEditing(annotation) }}><NotebookPen size={14} /></button>
              <button className="ghost tiny danger" title={t('delete')} onClick={event => { event.stopPropagation(); setRemoving(annotation) }}><Trash2 size={14} /></button>
            </>}
          </div>
          {annotation.text && <div className="reader-note-text" style={{ borderColor: COLORS[annotation.color] }}>{annotation.text.slice(0, 600)}</div>}
          {annotation.note && <div className="reader-note-note">{annotation.note}</div>}
        </div>
      })}
      {editing && <NoteEditor passage={editing} onClose={() => setEditing(null)} onSave={async (note, color) => {
        await patch(`/api/library/annotations/${editing.id}`, { note, color })
        await onChanged()
      }} />}
      {removing && <ConfirmAction title={t('uxDeleteNote')} detail={removing.text?.slice(0, 180)} action={t('delete')} onClose={() => setRemoving(null)}
        onConfirm={async () => { await del(`/api/library/annotations/${removing.id}`); await onChanged() }} />}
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
          <Evidence list={facet.evidence} onPage={page => jumpToPage(page)} />
        </div>
      ))}
    </div>
  )
}
