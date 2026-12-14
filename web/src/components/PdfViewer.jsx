import { useEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { Download, Minus, Plus, RefreshCw } from 'lucide-react'
import { useI18n } from '../i18n.js'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/**
 * Open a PDF from the server (`/api/…`) or from the desktop app's local
 * build directory (`miraleaf-build://…`, read whole: pdf.js streams only http).
 */
export function pdfSource(url) {
  if (/^(https?:|\/)/.test(url)) return pdfjs.getDocument({ url, withCredentials: true })
  let inner = null
  let destroyed = false
  const promise = fetch(url).then(response => {
    if (!response.ok) throw new Error(`PDF ${response.status}`)
    return response.arrayBuffer()
  }).then(data => {
    if (destroyed) throw new Error('cancelled')
    inner = pdfjs.getDocument({ data })
    return inner.promise
  })
  return { promise, destroy: () => { destroyed = true; return inner?.destroy() } }
}

/**
 * Canvas PDF preview. Double-click maps a point back to the source with
 * SyncTeX (inverse search); `highlights` from forward search are drawn as
 * boxes on the matching page.
 */
export function PdfViewer({ url, version, onInverse, highlights, onDownload, empty, note }) {
  const { t } = useI18n()
  const container = useRef(null)
  const [pages, setPages] = useState([])
  const [scale, setScale] = useState(() => Number(localStorage.getItem('miraleaf.pdfScale')) || 0)
  const [error, setError] = useState('')
  const docRef = useRef(null)
  const scrollRef = useRef(0)

  useEffect(() => {
    if (!url) { setPages([]); return }
    let cancelled = false
    setError('')
    const task = pdfSource(`${url}${url.includes('?') ? '&' : '?'}v=${version}`)
    task.promise.then(async doc => {
      if (cancelled) return
      docRef.current = doc
      const list = []
      for (let index = 1; index <= doc.numPages; index += 1) {
        const page = await doc.getPage(index)
        list.push({ index, page, viewport: page.getViewport({ scale: 1 }) })
      }
      if (cancelled) return
      setPages(list)
      // First open: fit the page width to the pane.
      setScale(current => current || +(((container.current?.clientWidth ?? 600) - 34) / list[0].viewport.width).toFixed(2))
    }).catch(problem => { if (!cancelled) setError(problem.message) })
    return () => { cancelled = true; task.destroy() }
  }, [url, version])

  useEffect(() => { if (scale) localStorage.setItem('miraleaf.pdfScale', String(scale)) }, [scale])

  useEffect(() => {
    const target = highlights?.[0]
    if (!target || !container.current) return
    const pageEl = container.current.querySelector(`[data-page="${target.page}"]`)
    if (pageEl) container.current.scrollTo({ top: pageEl.offsetTop + (target.v - target.H) * scale - 120, behavior: 'smooth' })
  }, [highlights, scale])

  return (
    <div className="pdf-pane">
      {url && pages.length > 0 && <div className="pane-toolbar">
        <button className="ghost small" title={t('uxZoomOut')} onClick={() => setScale(value => Math.max(0.4, +(value - 0.1).toFixed(2)))}><Minus size={14} /></button>
        <span className="small muted">{Math.round(scale * 100)}%</span>
        <button className="ghost small" title={t('uxZoomIn')} onClick={() => setScale(value => Math.min(3, +(value + 0.1).toFixed(2)))}><Plus size={14} /></button>
        <button className="ghost small" title={t('uxFit')} onClick={() => container.current && setScale(+((container.current.clientWidth - 32) / (pages[0]?.viewport.width ?? 612)).toFixed(2))}><RefreshCw size={13} /></button>
        <span className="grow" />
        {note}
        {url && onDownload && <button className="ghost small" onClick={onDownload}><Download size={14} />{t('downloadPdf')}</button>}
      </div>}
      <div className="pdf-scroll" ref={container} onScroll={event => { scrollRef.current = event.currentTarget.scrollTop }}>
        {error && <div className="error-box">{error}</div>}
        {!url && <div className="pdf-empty muted">{empty ?? 'PDF'}</div>}
        {scale > 0 && pages.map(page => (
          <PdfPage key={`${version}-${page.index}`} page={page} scale={scale} onInverse={onInverse}
            boxes={(highlights ?? []).filter(box => box.page === page.index)} />
        ))}
      </div>
    </div>
  )
}

function PdfPage({ page, scale, onInverse, boxes }) {
  const canvas = useRef(null)
  const viewport = page.page.getViewport({ scale })
  useEffect(() => {
    const ratio = window.devicePixelRatio || 1
    const element = canvas.current
    element.width = Math.floor(viewport.width * ratio)
    element.height = Math.floor(viewport.height * ratio)
    const task = page.page.render({ canvasContext: element.getContext('2d'), viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null })
    task.promise.catch(() => {})
    return () => task.cancel()
  }, [page, scale])
  return (
    <div className="pdf-page" data-page={page.index} style={{ width: viewport.width, height: viewport.height }}
      onDoubleClick={event => {
        const rect = event.currentTarget.getBoundingClientRect()
        onInverse?.(page.index, (event.clientX - rect.left) / scale, (event.clientY - rect.top) / scale)
      }}>
      <canvas ref={canvas} style={{ width: viewport.width, height: viewport.height }} />
      {boxes.map((box, index) => (
        <div key={index} className="synctex-box" style={{ left: box.h * scale, top: (box.v - box.H) * scale, width: Math.max(8, box.W * scale), height: Math.max(6, box.H * scale) }} />
      ))}
    </div>
  )
}
