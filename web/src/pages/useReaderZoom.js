import { usage } from '../usage.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const MIN = .2
const MAX = 5
const clamp = value => Math.min(MAX, Math.max(MIN, value))

function resolve(zoom, fit, whole) {
  if (zoom === 'page') return whole
  if (zoom === 'width') return fit
  return zoom === 'auto' ? Math.min(fit, 1.6) : zoom
}

// 页间距不参与缩放。按实际页面的位置查找，兼容同一份 PDF 里不同尺寸的纸张。
export function pageAt(root, y) {
  const sheets = root.getElementsByClassName('reader-pdf-page')
  let low = 0, high = sheets.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (sheets[mid].offsetTop <= root.scrollTop + y) low = mid
    else high = mid - 1
  }
  return sheets[low]
}

function applyScale(root, scale, point) {
  const previous = Number(root.style.getPropertyValue('--pdf-zoom'))
  const box = root.getBoundingClientRect()
  const x = point?.x ?? box.left + root.clientWidth / 2
  const y = point?.y ?? box.top + root.clientHeight / 3
  const page = pageAt(root, y - box.top)
  const before = page?.getBoundingClientRect()
  root.style.setProperty('--pdf-zoom', scale)
  if (!before || !previous) return
  // 在改动前后测量同一页，浏览器会处理居中留白、页间距和滚动边界。
  const after = page.getBoundingClientRect()
  root.scrollBy({
    left: after.left - x + (x - before.left) * scale / previous,
    top: !point && !root.scrollTop ? 0 : after.top - y + (y - before.top) * scale / previous,
    behavior: 'instant',
  })
}

export function useReaderZoom(container, pages, pageNumber, compactWidth = 500) {
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState('auto')
  const [rasterScale, setRasterScale] = useState(0)
  const point = useRef(null)
  const first = pages[0]?.viewport
  const paper = pages[pageNumber - 1]?.viewport ?? first
  const fit = width && first ? Math.min(MAX, Math.max(.1, width / first.width)) : 0
  const whole = width && height && paper ? Math.min(MAX, width / paper.width, height / paper.height) : 0
  const scale = resolve(zoom, fit, whole)

  useLayoutEffect(() => {
    const root = container.current
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(root)
      setSize({
        width: root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        height: root.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      })
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [container])

  useLayoutEffect(() => {
    if (!scale) return
    const root = container.current
    if (zoom === 'page') {
      // 整页模式对齐正在读的这一页，不能沿用放大时的页内偏移。
      const sheet = pageAt(root, root.clientHeight / 3)
      root.style.setProperty('--pdf-zoom', scale)
      if (sheet) root.scrollTo({ top: sheet.offsetTop - parseFloat(getComputedStyle(root).paddingTop), left: 0 })
    } else applyScale(root, scale, point.current)
    point.current = null
  }, [scale, zoom, container])

  useLayoutEffect(() => {
    if (!scale) return
    // 手势期间沿用当前画布，停下来再让 PDF.js 绘制清晰版本。
    if (!rasterScale) return setRasterScale(scale)
    if (rasterScale === scale) return
    const timer = setTimeout(() => setRasterScale(scale), 140)
    return () => clearTimeout(timer)
  }, [scale, rasterScale])

  useEffect(() => {
    if (!fit) return
    const root = container.current
    let frame, factor = 1, focus
    function queue(ratio, x, y) {
      if (!Number.isFinite(ratio) || ratio <= 0) return
      factor *= ratio
      focus = { x, y }
      if (frame) return
      frame = requestAnimationFrame(() => {
        const change = factor
        factor = 1
        frame = null
        point.current = focus
        setZoom(value => clamp(resolve(value, fit, whole) * change))
      })
    }

    // Chromium 把触摸板捏合发成 Ctrl + wheel，普通双指平移交给原生滚动。
    let gesture = 0, distance = 0
    function wheel(event) {
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return
      event.preventDefault()
      if (gesture || distance) return
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientHeight : 1
      const delta = Math.max(-25, Math.min(25, event.deltaY * unit))
      queue(Math.exp(-delta / 100), event.clientX, event.clientY)
    }
    // Safari 的触摸板使用相对手势起点的累计倍率。
    function webkit(event) {
      event.preventDefault()
      if (event.type === 'gesturechange' && gesture && !distance) queue(event.scale / gesture, event.clientX, event.clientY)
      gesture = event.type === 'gestureend' ? 0 : event.scale
    }
    function touch(event) {
      if (event.touches.length !== 2) { distance = 0; return }
      event.preventDefault()
      const [a, b] = event.touches
      const next = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      if (distance) queue(next / distance, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
      distance = next
    }

    const options = { passive: false }
    const handlers = { wheel, gesturestart: webkit, gesturechange: webkit, gestureend: webkit,
      touchstart: touch, touchmove: touch, touchend: touch, touchcancel: touch }
    for (const [type, handler] of Object.entries(handlers)) root.addEventListener(type, handler, options)
    return () => {
      cancelAnimationFrame(frame)
      for (const [type, handler] of Object.entries(handlers)) root.removeEventListener(type, handler)
    }
  }, [container, fit, whole])

  function change(value) {
    usage('reading.zoom')
    point.current = null
    setZoom(value)
  }
  const step = direction => change(clamp(Math.round((scale + direction * .1) * 100) / 100))
  function keyDown(event) {
    if (!scale || event.altKey || event.isComposing || event.target.closest('input, textarea, select, [contenteditable]')) return
    if (event.key === '+' || event.key === '=') step(1)
    else if (event.key === '-') step(-1)
    else if (event.key === '0') change('auto')
    else return
    event.preventDefault()
  }
  return { scale, rasterScale, zoom, step, change, keyDown, compact: width < compactWidth, canShrink: scale > MIN, canGrow: scale > 0 && scale < MAX }
}
