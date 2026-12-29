import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { openPdf } from '../pdf.js'
import { Download, Minus, Plus, Maximize, RefreshCw } from 'lucide-react'
import { useI18n } from '../i18n.js'


/**
 * Open a PDF from the server (`/api/…`) or from the desktop app's local
 * build directory (`miraleaf-build://…`, read whole: pdf.js streams only http).
 */
export function pdfSource(url) {
  if (/^(https?:|\/)/.test(url)) return openPdf({ url, withCredentials: true })
  let inner = null
  let destroyed = false
  const promise = fetch(url).then(response => {
    if (!response.ok) throw new Error(`PDF ${response.status}`)
    return response.arrayBuffer()
  }).then(data => {
    if (destroyed) throw new Error('cancelled')
    inner = openPdf({ data })
    return inner.promise
  })
  return { promise, destroy: () => { destroyed = true; return inner?.destroy() } }
}

const clamp = (value, max) => Math.min(max, Math.max(0, Number(value) || 0))
function readPosition(key) {
  let saved
  try { saved = JSON.parse(localStorage.getItem(key)) } catch {}
  return {
    page: Math.max(1, Math.floor(clamp(saved?.page, 1e6))),
    y: clamp(saved?.y, 1), x: clamp(saved?.x, 1),
    zoom: saved?.zoom >= 0.25 ? clamp(saved.zoom, 3) : 0,
  }
}

// 用页内比例定位。窗口、分栏宽度或新 PDF 的纸张尺寸变化后，像素滚动值会失效。
function locate(scroll) {
  const pages = scroll.querySelectorAll('.pdf-page')
  if (!pages.length) return
  const top = scroll.getBoundingClientRect().top + 16
  let low = 0, high = pages.length - 1
  while (low < high) {
    const mid = (low + high) >> 1
    if (pages[mid].getBoundingClientRect().bottom <= top) low = mid + 1
    else high = mid
  }
  const rect = pages[low].getBoundingClientRect()
  return { page: low + 1, y: clamp((top - rect.top) / rect.height, 1),
    x: scroll.scrollLeft / Math.max(1, scroll.scrollWidth - scroll.clientWidth) }
}

export function PdfViewer({ positionKey, url, version, onInverse, highlights, onDownload, empty, note }) {
  const { t, lang } = useI18n()
  const zh = lang === 'zh'
  const container = useRef(null)
  const [pages, setPages] = useState([])
  const [position] = useState(() => readPosition(positionKey))
  const [number, setNumber] = useState(position.page)
  const [entry, setEntry] = useState(null)
  const [width, setWidth] = useState(0)
  const [zoom, setZoom] = useState(position.zoom)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const seen = useRef(null)
  const scale = zoom || Math.max(.1, Math.min(3, (width - 34) / (pages[0]?.viewport.width ?? 612)))

  useLayoutEffect(() => {
    const scroll = container.current
    const measure = () => setWidth(scroll.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(scroll)
    measure()
    let timer
    const persist = () => {
      clearTimeout(timer)
      try { localStorage.setItem(positionKey, JSON.stringify(position)) } catch {}
    }
    const remember = () => {
      const anchor = locate(scroll)
      if (!anchor) return
      Object.assign(position, anchor)
      setNumber(anchor.page)
      clearTimeout(timer)
      timer = setTimeout(persist, 180)
    }
    scroll.addEventListener('scroll', remember)
    window.addEventListener('pagehide', persist)
    return () => {
      observer.disconnect()
      scroll.removeEventListener('scroll', remember)
      window.removeEventListener('pagehide', persist)
      persist()
    }
  }, [positionKey, position])

  useEffect(() => {
    setError('')
    setPages([])
    if (!url) return
    let cancelled = false
    const task = pdfSource(`${url}${url.includes('?') ? '&' : '?'}v=${version}`)
    task.promise.then(async doc => {
      const list = []
      for (let index = 1; !cancelled && index <= doc.numPages; index += 1) {
        const page = await doc.getPage(index)
        list.push({ index, page, viewport: page.getViewport({ scale: 1 }) })
      }
      if (!cancelled) setPages(list)
    }).catch(problem => { if (!cancelled) setError(problem.message) })
    return () => { cancelled = true; task.destroy() }
  }, [url, version, retry])

  function go(page, y = 0, x = 0) {
    const scroll = container.current
    const index = Math.min(pages.length, Math.max(1, Math.floor(page)))
    const el = scroll.querySelector(`[data-page="${index}"]`)
    if (!el) return
    const rect = el.getBoundingClientRect()
    scroll.scrollTo({ top: scroll.scrollTop + rect.top - scroll.getBoundingClientRect().top - 16 + y * rect.height,
      left: x * (scroll.scrollWidth - scroll.clientWidth) })
    Object.assign(position, { page: index, y, x, zoom })
    setNumber(index)
  }

  useLayoutEffect(() => {
    if (!pages.length || !width) return
    const target = highlights?.[0]
    if (target && target !== seen.current && pages[target.page - 1]) {
      seen.current = target
      const vp = pages[target.page - 1].viewport
      go(target.page, clamp((target.v - target.H - 100 / scale) / vp.height, 1),
        clamp((target.h * scale - width / 2) / Math.max(1, vp.width * scale + 32 - width), 1))
    } else go(position.page, position.y, position.x)
  }, [pages, scale, zoom, width, highlights?.[0]])

  return (
    <div className="pdf-pane">
      {url && pages.length > 0 && <div className="pane-toolbar">
        <form className="pdf-number small" onSubmit={event => {
          event.preventDefault()
          if (Number(entry) > 0) go(Number(entry))
          setEntry(null)
          event.currentTarget.querySelector('input').blur()
        }}>
          <input aria-label={zh ? 'PDF 页码' : 'PDF page'} inputMode="numeric" value={entry ?? number}
            onChange={e => setEntry(e.target.value.replace(/\D/g, '').slice(0, 6))}
            onFocus={e => e.target.select()} onBlur={() => setEntry(null)}
            onKeyDown={e => { if (e.key === 'Escape') e.target.blur() }} /> / {pages.length}
        </form>
        <button className="ghost small" title={t('uxZoomOut')} disabled={scale <= .25} onClick={() => setZoom(Math.max(.25, +(scale - .1).toFixed(2)))}><Minus size={14} /></button>
        <span className="small muted">{Math.round(scale * 100)}%</span>
        <button className="ghost small" title={t('uxZoomIn')} disabled={scale >= 3} onClick={() => setZoom(Math.min(3, +(scale + .1).toFixed(2)))}><Plus size={14} /></button>
        <button className="ghost small" title={t('uxFit')} aria-pressed={!zoom} onClick={() => setZoom(0)}><Maximize size={13} /></button>
        <span className="grow" />
        {note}
        {onDownload && <button className="ghost small" title={t('downloadPdf')} aria-label={t('downloadPdf')} onClick={onDownload}><Download size={14} />{width > 530 && t('downloadPdf')}</button>}
      </div>}
      <div className="pdf-scroll" ref={container}>
        {error && <div className="error-box">{error} <button onClick={() => setRetry(n => n + 1)}><RefreshCw size={14}/>{zh ? '重新加载' : 'Reload'}</button></div>}
        {url && !pages.length && !error && <div className="pdf-empty muted" role="status">{zh ? '正在打开 PDF…' : 'Opening PDF…'}</div>}
        {!url && <div className="pdf-empty muted">{empty ?? 'PDF'}</div>}
        {pages.map(page => (
          <PdfPage key={page.index} page={page} scale={scale} onInverse={onInverse}
            boxes={(highlights ?? []).filter(box => box.page === page.index)} />
        ))}
      </div>
    </div>
  )
}

function PdfPage({ page, scale, onInverse, boxes }) {
  const frame = useRef(null)
  const canvas = useRef(null)
  const [visible, setVisible] = useState(false)
  const viewport = page.page.getViewport({ scale })
  useEffect(() => {
    const observer = new IntersectionObserver(([item]) => setVisible(item.isIntersecting),
      { root: frame.current.closest('.pdf-scroll'), rootMargin: '700px 0px' })
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) return
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(12000000 / (viewport.width * viewport.height)))
    const element = canvas.current
    element.width = Math.floor(viewport.width * ratio)
    element.height = Math.floor(viewport.height * ratio)
    const task = page.page.render({ canvasContext: element.getContext('2d'), viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null })
    task.promise.catch(() => {})
    return () => task.cancel()
  }, [page, scale, visible])
  return (
    <div ref={frame} className="pdf-page" data-page={page.index} style={{ width: viewport.width, height: viewport.height }}
      onDoubleClick={event => {
        const rect = event.currentTarget.getBoundingClientRect()
        onInverse?.(page.index, (event.clientX - rect.left) / scale, (event.clientY - rect.top) / scale)
      }}>
      {visible && <canvas ref={canvas} style={{ width: viewport.width, height: viewport.height }} />}
      {boxes.map((box, index) => (
        <div key={index} className="synctex-box" style={{ left: box.h * scale, top: (box.v - box.H) * scale, width: Math.max(8, box.W * scale), height: Math.max(6, box.H * scale) }} />
      ))}
    </div>
  )
}
