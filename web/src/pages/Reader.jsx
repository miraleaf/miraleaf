import { ReaderProject } from '../components/ReaderProject.jsx'
import { AiReply } from '../components/AiReply.jsx'
import { usage } from '../usage.js'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import { openPdf } from '../pdf.js'
import { ArrowUpRight, BookOpenText, Check, ChevronDown, ChevronLeft, ChevronRight, FileText, ListChecks, Maximize, MousePointer2, MoveHorizontal, PanelRightClose, PanelRightOpen, ScanSearch, Search, ShieldCheck, X, ArrowLeft, Bot, CloudDownload, FileUp, Highlighter, Lightbulb, Minus, NotebookPen, Plus, Send, Sparkles, Trash2 } from 'lucide-react'
import { connectEvents, del, get, patch, post, watchAccount } from '../api.js'
import { bridge } from '../desktop.js'
import { Feedback } from '../components/Feedback.jsx'
import { useVisitorLogin } from '../components/VisitorSession.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { pdfSource } from '../components/PdfViewer.jsx'
import { ClippedContent } from '../components/library/ClippedContent.jsx'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { Modal } from '../components/Modal.jsx'
import './reader.css'
import { Header } from './Dashboard.jsx'
import { DesktopWindowButton } from '../components/DesktopWindowButton.jsx'
import { Facets, Suggestions } from './Library.jsx'
import { readingContext } from '../../../shared/capture.js'
import { readDocument, saveReferences } from '../pdftext.js'
import { pageAt, useReaderZoom } from './useReaderZoom.js'
import { citationPage, citationRange, citationRects } from './pdfCitation.js'
import { usePaperTranslation } from '../components/translation/usePaperTranslation.js'
import { TranslationButton, TranslationStatus, TranslationLayer, OriginalSelection, selectionOriginal } from '../components/translation/Translation.jsx'

const COLORS = { yellow: 'rgba(255, 214, 10, 0.38)', green: 'rgba(52, 199, 89, 0.32)', blue: 'rgba(10, 132, 255, 0.26)', pink: 'rgba(255, 55, 135, 0.26)' }

function linkedLocation() {
  const params = new URLSearchParams(location.hash.slice(1))
  const page = params.get('page')?.match(/^[1-9]\d{0,5}$/)?.[0]
  const figure = params.get('figure')?.match(/^[sS]?\d{1,4}(?:[.-]\d+)?$/)?.[0]
  return page || figure ? { page: Number(page) || undefined, figure } : null
}

/**
 * Reading a library item: its PDF from this computer (the desktop app's local
 * store, or a file the reader opens in the browser — never uploaded), text
 * selection → highlight / note / "explain", shared annotations, and questions
 * to the model grounded in the pages being read.
 */
export function Reader({ me, config, itemId, initialCitation, projectId }) {
  const visitorLogin = useVisitorLogin()
  const { t, lang } = useI18n()
  const [item, setItem] = useState(null)
  const [error, setError] = useState('')
  const fileInput = useRef(null)
  const [source, setSource] = useState(null) // { url } | { data }
  const [pdfState, setPdfState] = useState(bridge?.library ? 'checking' : 'none')
  const [annotations, setAnnotations] = useState([])
  const [panelOpen, setToolsOpen] = useState(null)
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 860px)').matches)
  const [citation, setCitation] = useState(() => initialCitation ?? linkedLocation())
  useEffect(() => {
    const follow = () => setCitation(linkedLocation())
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  function showCitation(ref) {
    setCitation({ ...ref })
    if (compact) setToolsOpen(false)
  }
  const toolsOpen = !projectId && (panelOpen ?? (!source || !compact))
  useEffect(() => {
    const media = matchMedia('(max-width: 860px)')
    const resize = () => setCompact(media.matches)
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const [dragging, setDragging] = useState(false)
  const [tab, setTab] = useState(visitorLogin ? 'notes' : 'ask')
  const [extraction, setExtraction] = useState(null)
  const loadExtraction = useCallback(() => get('/api/library').then(data => setExtraction(data.features?.extractions ? { ...data.features.extractions, aiRemaining: data.aiRemaining } : null)).catch(() => {}), [])
  useEffect(() => { loadExtraction() }, [loadExtraction])

  const ticket = useRef(0)
  const load = useCallback(async () => {
    const request = ++ticket.current
    const [entry, notes] = projectId ? [await get(`/api/projects/${projectId}/library/read/${itemId}`), []]
      : await Promise.all([get(`/api/library/items/${itemId}`), get(`/api/library/items/${itemId}/annotations`)])
    if (request === ticket.current) {
      setItem(entry)
      setAnnotations(notes)
    }
    return entry
  }, [itemId, projectId])

  useEffect(() => {
    const started = performance.now()
    load().then(async entry => {
      usage('reading.load','ok',performance.now()-started)
      if (!bridge?.library) return
      const local = await bridge.library.open(entry.key)
      if (local) { usage('reading.attach'); setSource({ url: local.url }); setPdfState('local') } else setPdfState('none')
    }, problem => {
      usage('reading.load','error',performance.now()-started)
      setError(problem.message)
    }).catch(problem => {
      usage('reading.attach','error')
      setError(problem.message)
    })
  }, [load])

  useEffect(() => projectId ? connectEvents(projectId, event => {
    if (event.type === 'project-library' || event.type === 'project' || event.type === 'connected' || event.access === 'revoked') {
      load().catch(problem => {
        if (problem.status === 403 || problem.status === 404) { setItem(null); setSource(null) }
        setError(problem.message)
      })
    }
  }, undefined, me.user.id) : watchAccount(['library'], () => {
    load().catch(problem => {
      if (problem.status === 404 || problem.status === 403) navigate('/library')
      else setError(problem.message)
    })
  }), [load, projectId, me.user.id])

  async function desktopPdf(download) {
    if (!item || pdfState === 'downloading') return
    setError('')
    setPdfState(download ? 'downloading' : 'checking')
    try {
      const result = await (download ? bridge.library.fetch(item.key, item.pdfUrl) : bridge.library.import(item.key))
      usage('reading.download',result?.ok ? 'ok' : result ? 'error' : 'cancel')
      if (result?.ok) {
        setSource({ url: result.url })
        setPdfState('local')
        return
      }
      if (result) setError(result.error)
    } catch (problem) { usage('reading.download','error'); setError(problem.message) }
    setPdfState('none')
  }
  async function openFile(file) {
    if (!file) return
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      usage('reading.attach','document')
      return setError(t('uxBadPdf'))
    }
    setError('')
    try {
      setSource({ data: new Uint8Array(await file.arrayBuffer()), name: file.name })
      setPdfState('file')
      usage('reading.attach')
    } catch (problem) { usage('reading.attach','error'); setError(problem.message) }
  }

  const translate = lang === 'zh' && item?.kind === 'paper' && !projectId && !visitorLogin
  const canEdit = item && item.role !== 'viewer'
  const clipped = item && (projectId || item.quote || item.abstract || item.url || (item.kind !== 'paper' && (item.excerpt || item.note)))
  function addAnnotation(saved) {
    // 连续划选时各次保存可以乱序返回，也可能先收到同步通知。
    setAnnotations(list => list.some(entry => entry.id === saved.id) ? list
      : [...list, saved].sort((a, b) => a.page - b.page || a.created.localeCompare(b.created)))
  }
  const byline = [item?.authors?.slice(0, 4).join(', '), item?.venue, item?.date?.slice(0, 4)].filter(Boolean).join(' · ')
  const addReference = !projectId && item && item.kind !== 'concept' && !visitorLogin && <ReaderProject user={me.user.id} item={item}/>
  const back = projectId ? (lang === 'zh' ? '返回项目' : 'Back to project') : t('library')
  const navigation = <>
    <button className="ghost small reader-back" aria-label={back} title={back}
      onClick={() => history.state?.fromLibrary || history.state?.fromProject ? history.back() : navigate(projectId ? '/project/' + projectId : item ? `/library?c=${item.collectionId}` : '/library')}>
      <ArrowLeft size={16} /><span>{back}</span>
    </button>
    <div className="grow reader-document" title={[item?.title, byline].filter(Boolean).join('\n')}>
      <div className="reader-title">{item?.title ?? '…'}</div>
      {!source && <div className="muted small ellipsis">{byline}</div>}
    </div>
    {addReference}
  </>
  const toggle = !projectId && <button className="ghost small reader-toggle" aria-controls="reading-tools" aria-expanded={toolsOpen}
    aria-label={t(toolsOpen ? 'uxHidePanel' : 'uxShowPanel')} title={t(toolsOpen ? 'uxHidePanel' : 'uxShowPanel')} onClick={() => setToolsOpen(!toolsOpen)}>
    {toolsOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
  </button>

  return (
    <div className="page reader-page-root">
      <Header me={me} config={config} title={item?.title} />
      <div className={`reader${toolsOpen ? '' : ' tools-hidden'}`}>
        <div className="reader-main">
          {!source && <div className="reader-head">{navigation}{toggle}</div>}
          {error && <div className="error-box" role="alert">{error} <Feedback area="reading" diagnostic="failed"/></div>}
          {source
            ? <PdfReader translateUser={translate ? me.user.id : null} aiReady={config.ai?.ready} source={source} navigation={navigation} toggle={toggle} annotations={annotations} canEdit={canEdit} itemId={itemId} citation={citation}
                onAnnotated={addAnnotation} onFailure={() => { setSource(null); setPdfState('none'); setError(t('uxBadPdf')) }}
                onLoaded={async doc => {
                  // First time this PDF is open here: its reference list feeds the paper map (no model call).
                  if (!canEdit || item?.referenceCount) return
                  const { references } = await readDocument(doc)
                  if (references.length && await saveReferences(itemId, references)) setItem(old => ({ ...old, referenceCount: references.length }))
                }} onExplain={!projectId && !visitorLogin && config.ai?.ready && (passage => { setToolsOpen(true); setTab('ask'); window.dispatchEvent(new CustomEvent('miraleaf:explain', { detail: passage })) })} />
            : !item || pdfState === 'checking' ? (!error && <p className="center muted" role="status">{t('uxLoading')}</p>) : (
              <div className={`reader-empty card${clipped ? ' reader-clip' : ''}${dragging ? ' dragging' : ''}`}
                onDragOver={event => { if (!bridge?.library && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
                onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
                onDrop={event => { event.preventDefault(); setDragging(false); if (!bridge?.library) openFile(event.dataTransfer.files[0]) }}>
                {citation && <p className="reader-pending" role="status">{t('uxPdfPending')}</p>}
                {clipped ? <article>
                  <h2>{item.title}</h2>
                  {item.url && <a onClick={() => usage('reading.original','start')} className="row gap-s small" href={item.url} target="_blank" rel="noreferrer noopener">{t('libOpenSource')}<ArrowUpRight size={14} /></a>}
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
        {!projectId && <aside className="reader-side" id="reading-tools" hidden={!toolsOpen}>
          <div className="reader-tabs">
            {source && addReference}
            <button aria-pressed={tab === 'ask'} className={tab === 'ask' ? 'on' : ''} onClick={visitorLogin || (() => setTab('ask'))}><Bot size={14} />{t('libAskTab')}</button>
            <button aria-pressed={tab === 'notes'} className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}><NotebookPen size={14} />{t('libNotesTab')} <span className="muted">{annotations.length || ''}</span></button>
            <button aria-pressed={tab === 'facets'} className={tab === 'facets' ? 'on' : ''} onClick={() => setTab('facets')}><Sparkles size={14} />{t('libFacetsTab')}</button>
          </div>
          {!visitorLogin && item && <AskPanel hidden={tab !== 'ask'} item={item} config={config} lang={lang} canEdit={canEdit} onSaved={load} onPdf={showCitation} />}
          {tab === 'notes' && item && <NotesPanel hasPdf={!!source} canEdit={canEdit} annotations={annotations} me={me} onChanged={load} onPdf={showCitation} />}
          {tab === 'facets' && item && (
            <div className="reader-notes">
              {canEdit ? <Suggestions item={item} extraction={extraction} onUsed={loadExtraction} getText={async () => current.doc ? readDocument(current.doc) : null} onApplied={async () => { setItem(await get(`/api/library/items/${itemId}`)); loadExtraction() }} onError={setError} />
                : <p className="muted small">{t('libViewerNoExtract')}</p>}
              <Facets item={item} onPage={(page, quote) => showCitation({ page, quote })} />
            </div>
          )}
        </aside>}
      </div>
    </div>
  )
}

/* ------------------------------ PDF with a text layer ------------------------------ */

/** The document being read, shared with the ask panel (page text for context). */
const current = { doc: null, page: 1 }

export function PdfReader({ source, translateUser, aiReady, navigation, toggle, annotations, canEdit, itemId, onAnnotated, onExplain, onLoaded, onFailure, citation }) {
  const { t } = useI18n()
  const container = useRef(null)
  const [pages, setPages] = useState([])
  const [pageNumber, setPageNumber] = useState(1)
  const translation = usePaperTranslation({ userId: translateUser, itemId, pages, source, pageNumber })
  const translated = translateUser && translation.records
  const { scale, rasterScale, zoom, step, change, keyDown, canShrink, canGrow, compact } = useReaderZoom(container, pages, pageNumber, translateUser ? 720 : 500)
  const percentage = scale ? `${Math.round(scale * 100)}%` : '…'
  const [pageInput, setPageInput] = useState(null)
  const [noteDraft, setNoteDraft] = useState(null)
  const [tool, setTool] = useState('select')
  const [color, setColor] = useState('yellow')
  const [pending, setPending] = useState([])
  const [target, setTarget] = useState(null)
  const [notice, setNotice] = useState('')
  const mounted = rasterScale > 0
  useEffect(() => {
    if (!mounted || !pages.length || !citation) return
    const controller = new AbortController()
    setNotice('')
    setTarget(null)
    citationPage(pages, citation, controller.signal).catch(() => null).then(number => {
      if (controller.signal.aborted) return
      if (!number) return setNotice('uxPdfMissing')
      jumpToPage(number)
      setPageInput(null)
      setTarget({ ...citation, page: number })
    })
    return () => controller.abort()
  }, [pages, mounted, citation])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3500)
    return () => clearTimeout(timer)
  }, [notice])
  const nextMark = useRef(0)
  const [error, setError] = useState('')
  const activeTool = !canEdit && (tool === 'highlight' || tool === 'note') ? 'select' : tool

  useEffect(() => {
    let cancelled = false
    const started = performance.now()
    const task = source.url ? pdfSource(source.url) : openPdf({ data: source.data.slice() })
    task.promise.then(async doc => {
      if (cancelled) return
      current.doc = doc
      const list = []
      for (let index = 1; index <= doc.numPages; index += 1) {
        const page = await doc.getPage(index)
        list.push({ index, page, started, viewport: page.getViewport({ scale: 1 }) })
      }
      if (cancelled) return
      usage('reading.pdf','ok',performance.now()-started)
      setPages(list)
      onLoaded?.(doc)?.catch(problem => { if (!cancelled) setError(problem.message) })
    }).catch(problem => {
      if (cancelled) return
      // 仅区分固定错误类型，不上报异常详情、文件名和内容。
      const result = problem?.name === 'InvalidPDFException' ? 'document'
        : problem?.name === 'PasswordException' ? 'password' : 'error'
      usage('reading.pdf',result,performance.now()-started)
      onFailure()
    })
    return () => { cancelled = true; current.doc = null; current.page = 1; current.pages = null; task.destroy?.() }
  }, [source])

  const sheets = useMemo(() => {
    const marks = annotations.concat(pending)
    return rasterScale > 0 && pages.map(page => (
      <ReaderPage key={page.index} page={page} translation={translated?.[page.index]} rasterScale={rasterScale} highlights={marks.filter(annotation => annotation.page === page.index && annotation.rects?.length)}
        target={target?.page === page.index ? target : null} setNotice={setNotice} setTarget={setTarget} />
    ))
  }, [pages, rasterScale, annotations, pending, target, translated])

  function go(number) {
    setPageInput(null)
    if (!Number.isInteger(number) || number < 1 || number > pages.length) return
    usage('reading.page')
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
    current.page = Number(pageAt(root, root.clientHeight / 3)?.dataset.page ?? 1)
    setPageNumber(current.page)
  }

  function applyTool(action, ink = color) {
    if (!itemId || action === 'select' || noteDraft) return
    const chosen = getSelection()
    let text = String(chosen ?? '').trim()
    if (!text || !chosen.rangeCount) return
    // WebKit can anchor the first word on the page element, before the canvas.
    // Restrict the range to the text layer so it never paints the entire sheet.
    let range = chosen.getRangeAt(0).cloneRange()
    const start = range.startContainer
    const pageEl = (start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement)?.closest('.reader-pdf-page')
    const layer = pageEl?.querySelector('.textLayer')
    if (!layer || !container.current?.contains(pageEl) || !pageEl.contains(range.endContainer)) return
    if (pageEl.querySelector('.translation-layer')) {
      // 共享批注始终使用原文和原始坐标，其他成员无需持有当前用户的译文。
      const original = selectionOriginal(pageEl, range)
      if (!original) return
      text = original.quote
      range = citationRange(layer, original)
      if (!range) return setNotice('translation-unmatched')
    } else {
      if (!layer.contains(start)) range.setStart(layer, 0)
      if (!layer.contains(range.endContainer)) range.setEnd(layer, layer.childNodes.length)
    }
    const pageRect = pageEl.getBoundingClientRect()
    const rects = [...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1)
      .map(rect => [(rect.left - pageRect.left) / scale, (rect.top - pageRect.top) / scale, rect.width / scale, rect.height / scale].map(value => +value.toFixed(1)))
    if (!rects.length) return
    const passage = { page: Number(pageEl.dataset.page), rects: merge(rects), text: text.slice(0, 8000), color: ink }
    // 松开时立刻消费这次选区，异步保存完成时不能清掉下一段正在划选的文字。
    chosen.removeAllRanges()
    if (action === 'explain') return onExplain?.({ text: passage.text, page: passage.page })
    if (!canEdit) return
    if (action === 'note') return setNoteDraft(passage)
    const mark = { ...passage, id: `pending-${++nextMark.current}` }
    setPending(list => [...list, mark])
    annotate(passage, '', ink).catch(problem => setError(problem.message))
      .finally(() => setPending(list => list.filter(entry => entry !== mark)))
  }

  async function annotate({ page, rects, text }, note, color) {
    setError('')
    const saved = await post(`/api/library/items/${itemId}/annotations`, { page, rects, text, note, color, kind: note ? 'note' : 'highlight' })
    onAnnotated(saved)
  }

  function choose(action, ink = color) {
    setColor(ink)
    setTool(action)
    // 普通选择模式也支持对已有选区直接点工具，无需浮动菜单。
    applyTool(action, ink)
  }

  useEffect(() => {
    if (tool === 'select' || noteDraft) return
    function escape(event) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target.closest('input, textarea, dialog')) return
      if (!document.querySelector('.reader-popup:popover-open')) setTool('select')
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [tool, noteDraft])

  return (
    <div className="reader-pdf" onKeyDown={keyDown} data-tool={activeTool} style={{ '--reader-ink': COLORS[color] }}>
      <div className={navigation ? 'pane-toolbar reader-head' : 'pane-toolbar'}>
        {navigation}
        <div className="reader-tool-group reader-pagination">
          <button className="ghost small" aria-label={t('uxPrev')} disabled={pageNumber <= 1} onClick={() => go(pageNumber - 1)}><ChevronLeft size={16} /></button>
          <input className="page-number" aria-label={t('uxPage')} inputMode="numeric" disabled={!scale} value={pageInput ?? pageNumber}
            onFocus={event => event.target.select()} onChange={event => setPageInput(event.target.value)}
            onBlur={() => { if (pageInput !== null) go(Number(pageInput)) }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') event.target.blur()
              if (event.key === 'Escape') setPageInput(null)
            }} />
          <span className="small muted reader-count">/ {pages.length || '…'}</span>
          <button className="ghost small" aria-label={t('uxNext')} disabled={!scale || pageNumber >= pages.length} onClick={() => go(pageNumber + 1)}><ChevronRight size={16} /></button>
        </div>
        <div className="reader-tool-group reader-scale">
          <ReaderPopup label={t('uxReaderZoom')} trigger={percentage} className="reader-zoom" inline={!compact}>
            <button className="ghost small" aria-label={t('uxZoomOut')} title={t('uxZoomOut') + ' (−)'} disabled={!canShrink} onClick={() => step(-1)}><Minus size={15} /></button>
            <button className="ghost small zoom-value" title={t('uxResetZoom')} aria-label={t('uxResetZoom')} disabled={!scale} onClick={() => change('auto')}>{percentage}</button>
            <button className="ghost small" aria-label={t('uxZoomIn')} title={t('uxZoomIn') + ' (+)'} disabled={!canGrow} onClick={() => step(1)}><Plus size={15} /></button>
            <button className="ghost small" title={t('uxFit')} disabled={!scale} aria-pressed={zoom === 'width'} onClick={() => change(zoom === 'width' ? 'auto' : 'width')}><MoveHorizontal size={16} /></button>
            <button className="ghost small" title={t('uxFitPage')} disabled={!scale} aria-pressed={zoom === 'page'} onClick={() => change(zoom === 'page' ? 'auto' : 'page')}><Maximize size={16} /></button>
          </ReaderPopup>
        </div>
        {itemId && <>
          {translateUser && <TranslationButton job={translation} ready={aiReady} />}
          <AnnotationTools tool={activeTool} color={color} canEdit={canEdit} canExplain={!!onExplain} choose={choose} />
          <DesktopWindowButton href="/" label="desktopWritingWindow"><span>{t('navWrite')}</span></DesktopWindowButton>
          {toggle}
        </>}
      </div>
      {noteDraft && <NoteEditor passage={noteDraft} onClose={() => setNoteDraft(null)} onSave={(note, color) => annotate(noteDraft, note, color)} />}
      {translateUser && <TranslationStatus job={translation} ready={aiReady} />}
      {translated && activeTool === 'select' && <OriginalSelection container={container} scale={scale} />}
      {notice && <div role="status" className="reader-citation-notice">{notice === 'translation-unmatched' ? '未能定位原句，请切回原文后划选' : t(notice)}</div>}
      {error && <div className="error-box" role="alert">{error} <Feedback area="reading" diagnostic="failed"/></div>}
      <div className="reader-scroll" ref={container} tabIndex={0} onScroll={onScroll}
        onMouseUp={event => { if (event.button === 0) applyTool(activeTool) }}
        onTouchEnd={event => { if (!event.touches.length) requestAnimationFrame(() => applyTool(activeTool)) }}>
        {!pages.length && <p className="center muted" role="status">{t('uxLoading')}</p>}
        {sheets}
      </div>
    </div>
  )
}

function ReaderPopup({ inline, label, trigger, className, children }) {
  const id = useId()
  const popup = useRef(null)
  if (inline) return children
  return <>
    <button className={`ghost small ${className}`} popoverTarget={id} aria-label={label} title={label}
      onMouseDown={event => event.preventDefault()} onClick={event => {
        const box = event.currentTarget.getBoundingClientRect()
        popup.current.style.setProperty('--popup-anchor', `${box.left + box.width / 2}px`)
        popup.current.style.top = `${box.bottom + 6}px`
      }}>{trigger}<ChevronDown size={13} /></button>
    <div className="reader-popup" id={id} ref={popup} popover="auto"
      onClick={event => { if (event.target.closest('button[aria-pressed]')) popup.current.hidePopover() }}>
      {children}
    </div>
  </>
}

function AnnotationTools({ tool, color, canEdit, canExplain, choose }) {
  const { t } = useI18n()
  function button(action, Icon, key, hint, disabled = false) {
    return <button className={`ghost small reader-action action-${action}`} disabled={disabled}
      aria-pressed={tool === action} aria-label={t(key)} title={t(hint)}
      onMouseDown={event => event.preventDefault()} onClick={() => choose(action)}>
      <Icon size={16} /><span>{t(key)}</span>
    </button>
  }
  return <div className="reader-tool-group reader-actions" role="group" aria-label={t('libNotesTab')}>
    {button('select', MousePointer2, 'uxSelect', 'uxSelectText')}
    {canEdit && <>
      {button('highlight', Highlighter, 'libHighlight', 'uxHighlightText')}
      <ReaderPopup className="reader-color" label={t('uxHighlightColor')}>
        <Swatches color={color} onChange={ink => choose('highlight', ink)} />
      </ReaderPopup>
      {button('note', NotebookPen, 'libNote', 'uxNoteText')}
    </>}
    {button('explain', Lightbulb, 'uxExplainAI', canExplain ? 'uxExplainText' : 'aiUnavailable', !canExplain)}
  </div>
}

function Swatches({ color, onChange }) {
  const { t } = useI18n()
  return Object.entries(COLORS).map(([key, background]) =>
    <button key={key} type="button" className="swatch" title={t('ux' + key[0].toUpperCase() + key.slice(1))} style={{ background }}
      onMouseDown={event => event.preventDefault()} aria-pressed={color === key} onClick={() => onChange(key)}>{color === key && <Check size={15} />}</button>)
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

function ReaderPage({ page, rasterScale, translation, highlights, target, setNotice, setTarget }) {
  const raster = useRef(null)
  const rendered = useRef(null)
  const layer = useRef(null)
  const holder = useRef(null)
  const [near, setNear] = useState(page.index <= 2)
  const visible = near || !!target
  const translated = !!translation?.count && translation.count === translation.answers.length
  const ready = useRef(null)
  const [flash, setFlash] = useState(null)

  useEffect(() => {
    // Keep the page boxes for navigation, but only rasterize the reading window and its neighbours.
    const observer = new IntersectionObserver(entries => setNear(entries.at(-1).isIntersecting),
      { root: holder.current.parentElement, rootMargin: '1100px 0px' })
    observer.observe(holder.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    const viewport = page.page.getViewport({ scale: rasterScale })
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(12_000_000 / (viewport.width * viewport.height)))
    // 完成后才替换上一帧，连续缩放或取消绘制时保留当前内容。
    const element = document.createElement('canvas')
    element.width = Math.floor(viewport.width * ratio)
    element.height = Math.floor(viewport.height * ratio)
    const task = page.page.render({ canvasContext: element.getContext('2d'), viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null })
    let cancelled = false
    // 只记录首页首次实际绘制，跳过缩放、预渲染邻页和主动取消。
    const report = result => {
      if (page.index !== 1 || rendered.current === page) return
      if (result === 'ok') rendered.current = page
      usage('reading.render',result,performance.now()-page.started)
    }
    task.promise.then(() => {
      if (cancelled) return
      raster.current?.replaceChildren(element)
      report('ok')
    }).catch(() => { if (!cancelled) report('error') })
    return () => { cancelled = true; task.cancel() }
  }, [visible, page, rasterScale])

  useEffect(() => {
    if (!visible) return
    layer.current.replaceChildren()
    const text = new pdfjs.TextLayer({ textContentSource: page.page.streamTextContent(), container: layer.current, viewport: page.viewport })
    ready.current = text.render().catch(() => {})
    return () => text.cancel()
  }, [visible, page])

  useEffect(() => {
    setFlash(null)
    if (!target) return
    let cancelled = false, timer
    // 远处的页面可能刚挂载。等待文字层后再定位，切换引用会取消上一次定位。
    ready.current.then(() => cancelled ? [] : citationRects(layer.current, page, target)).catch(() => []).then(rects => {
      if (cancelled) return
      if (rects.length) {
        const sheet = holder.current, root = sheet.parentElement
        const scale = sheet.getBoundingClientRect().width / page.viewport.width
        const [x, y, w, h] = rects[0]
        root.scrollTo({
          top: sheet.offsetTop + y * scale - Math.max(12, (root.clientHeight - h * scale) * .42),
          left: sheet.offsetLeft + x * scale - Math.max(12, (root.clientWidth - w * scale) / 2),
          behavior: 'instant',
        })
      } else if (target.quote || target.figure) setNotice('uxPdfPageOnly')
      setFlash(rects)
      timer = setTimeout(() => setTarget(null), 2600)
    })
    return () => { cancelled = true; clearTimeout(timer) }
  }, [target, page, setNotice, setTarget])

  return (
    <div ref={holder} className="reader-pdf-page" data-page={page.index}
      style={{ '--paper-width': page.viewport.width + 'px', '--paper-height': page.viewport.height + 'px' }}>
      {visible && <>
        <div className="reader-raster" ref={raster} />
        <div className="reader-overlay" style={{ '--total-scale-factor': page.viewport.userUnit }}>
          {highlights.flatMap(annotation => annotation.rects.map((rect, index) => (
            <div key={`${annotation.id}-${index}`} className="reader-mark" title={annotation.note || annotation.authorName}
              style={{ left: rect[0], top: rect[1], width: rect[2], height: rect[3], background: COLORS[annotation.color] ?? COLORS.yellow }} />
          )))}
          {/* 与 PDF.js 测量字宽的 canvas 使用相同语言，避免界面语言改变文字层的后备字体。 */}
          <div ref={layer} className="textLayer" lang="" aria-hidden={translated || undefined} />
          {translated && <TranslationLayer record={translation} page={page} />}
          {flash && (flash.length ? flash.map(([left, top, width, height], index) => (
            <div key={index} aria-hidden="true" className={'reader-flash' + (target?.figure && height > 22 ? ' figure' : '')}
              style={{ left, top, width, height }} />
          )) : <div aria-hidden="true" className="reader-flash page-only" />)}
        </div>
      </>}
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

function AskPanel({ hidden, item, config, lang, canEdit, onSaved, onPdf }) {
  const { t } = useI18n()
  const [turns, setTurns] = useState([])
  const [question, setQuestion] = useState('')
  const [historyError, setHistoryError] = useState('')
  const busy = turns.some(turn => turn.answer === null && !turn.error)
  const scroller = useRef(null)
  const ready = config.ai?.ready

  useEffect(() => {
    if (busy) return
    let cancelled = false
    async function refresh() {
      try {
        const history = await get(`/api/library/items/${item.id}/chat`)
        if (cancelled) return
        setHistoryError('')
        setTurns(list => {
          const known = new Set(list.map(turn => turn.id))
          const missing = history.filter(turn => !known.has(turn.id))
          if (!missing.length) return list
          const saved = missing.map(turn => ({ ...turn, passage: turn.passage ? { page: turn.page, text: turn.passage } : null }))
          return [...list, ...saved].sort((a, b) => (a.created ?? '~').localeCompare(b.created ?? '~'))
        })
      } catch (problem) { if (!cancelled) setHistoryError(problem.message) }
    }
    refresh()
    const stop = watchAccount(['library-chat'], refresh)
    return () => { cancelled = true; stop() }
  }, [item.id, busy])

  const ask = useCallback(async (text, passage = null, retry = null) => {
    if (!text.trim() || (busy && !passage)) return
    const turn = { question: text, passage, answer: null, page: passage?.page ?? (current.doc ? current.page : null) }
    setTurns(list => retry ? list.map(entry => entry === retry ? turn : entry) : [...list, turn])
    try {
      const { context, page } = await pageText(passage?.page ?? current.page, passage ? '' : text)
      const { answer, id, created } = await post(`/api/library/items/${item.id}/ask`, { question: text, passage: passage?.text, context: context || undefined, page: page ?? undefined, language: lang })
      setTurns(list => list.map(entry => entry === turn ? { ...turn, answer, id, created } : entry))
    } catch (problem) {
      setTurns(list => list.map(entry => entry === turn ? { ...turn, error: problem.message } : entry))
    }
  }, [busy, item.id, lang])

  useEffect(() => {
    const onExplain = event => ask(t('libExplainPrompt'), event.detail)
    window.addEventListener('miraleaf:explain', onExplain)
    return () => window.removeEventListener('miraleaf:explain', onExplain)
  }, [ask, t])
  useEffect(() => {
    const node = scroller.current
    if (turns.length && node?.clientHeight && node.lastElementChild) {
      node.scrollTop += node.lastElementChild.getBoundingClientRect().top - node.getBoundingClientRect().top - 12
    }
  }, [turns.length, turns.at(-1)?.answer])

  async function keep(turn, index) {
    if (turn.keeping || turn.kept) return
    const update = changes => setTurns(list => list.map((entry, i) => (turn.id ? entry.id === turn.id : i === index) ? { ...entry, ...changes } : entry))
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
      {historyError && <div className="error-box" role="alert">{historyError}</div>}
      <div className="reader-turns" ref={scroller}>
        {turns.length === 0 && (
          <div className="reader-quick">
            <h2><Sparkles size={19} />{t('uxToolsTitle')}</h2>
            <p className="muted small">{t('libAskHint')}</p>
            <p className="muted small">{t('uxPrivateReading')}</p>
            {lang === 'zh' && item.kind === 'paper' && ready && <p className="muted small">全文翻译会把 PDF 文字分批发送给 Miraleaf AI，消耗 AI 用量。译文仅保存在本机。</p>}
            {[['libQuickSummary', BookOpenText], ['libQuickContrib', Sparkles], ['libQuickMethod', ListChecks], ['libQuickLimits', ScanSearch]].map(([key, Icon]) => (
              <button key={key} className="small" disabled={!ready || busy} onClick={() => ask(t(key))}><Icon size={16} /><span>{t(key)}</span><ArrowUpRight size={14} /></button>
            ))}
          </div>
        )}
        {turns.map((turn, index) => (
          <div key={turn.id ?? index} className="reader-turn">
            {turn.passage && <blockquote className="library-quote">
              {turn.passage.page && <button className="link small" onClick={() => onPdf({ page: turn.passage.page, quote: turn.passage.text })}>p. {turn.passage.page} · </button>}
              {turn.passage.text.slice(0, 400)}
            </blockquote>}
            <div className="reader-q">{turn.question}</div>
            {turn.error ? <div className="error-box" role="alert">{turn.error} <button className="small" disabled={busy || !ready} onClick={() => ask(turn.question, turn.passage, turn)}>{t('uxRetry')}</button></div>
              : turn.answer === null ? <div className="muted small">{t('thinking')}</div>
              : <AiReply className="reader-a" onPdf={ref => onPdf(!ref.quote && !ref.figure && ref.page === turn.passage?.page
                ? { ...ref, quote: turn.passage.text } : ref)}>{turn.answer}</AiReply>}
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
  const scale = Number(root.style.getPropertyValue('--pdf-zoom'))
  const top = page.offsetTop + (rect ? rect[1] * scale - root.clientHeight * .25 : -parseFloat(getComputedStyle(root).paddingTop))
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
      {error && <div className="error-box" role="alert">{error} <Feedback area="reading" diagnostic="failed"/></div>}
      <div className="row wrap gap">
        <div className="row gap-s grow">
          <Swatches color={color} onChange={setColor} />
        </div>
        <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
        <button className="primary" disabled={busy}>{t(busy ? 'uxSaving' : 'libSave')}</button>
      </div>
    </form>
  </Modal>
}

function NotesPanel({ annotations, me, hasPdf, canEdit, onChanged, onPdf }) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const visible = annotations.filter(entry => [entry.note, entry.text, entry.authorName].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="reader-notes">
      {annotations.length === 0 ? <div className="reader-no-notes"><NotebookPen size={25} /><p>{t(hasPdf && canEdit ? 'libNoNotes' : 'uxEmptyNotes')}</p></div> :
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
          onClick={event => { if (canJump && !event.target.closest('a') && getSelection().isCollapsed) go() }}>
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
          {annotation.note && (annotation.kind === 'ai'
            ? <AiReply className="reader-note-note" onPdf={onPdf}>{annotation.note}</AiReply>
            : <div className="reader-note-note">{annotation.note}</div>)}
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
