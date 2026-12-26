import { get, post } from './api.js'
import { pdfSource } from './components/PdfViewer.jsx'
import { visualFiles } from './components/VisualView.jsx'
import { createVisual } from './visual/engine.js'

// 消息发出时记下可见面积最大的物理页。输入框有焦点时也不依赖编辑器光标。
export function visiblePage(area, mode) {
  const scroll = area?.querySelector(mode === 'visual' ? '.visual-host' : '.pdf-scroll')
  if (!scroll || mode === 'source') return
  const box = scroll.getBoundingClientRect()
  let best = 0, number
  scroll.querySelectorAll(mode === 'visual' ? '.vx-pages > .vx-page' : '.pdf-page').forEach((node, index) => {
    const rect = node.getBoundingClientRect()
    const height = Math.min(box.bottom, rect.bottom) - Math.max(box.top, rect.top)
    if (height > best) { best = height; number = index + 1 }
  })
  return number
}

const MAX_TEXT = 24000
const MAX_IMAGE = 1400000
const position = (x, y) => '[' + Math.round(1000 * x) + ',' + Math.round(1000 * y) + '] '
const coordinates = 'Positions [x,y] in thousandths of the page from top left.'
function bounded(content) {
  return { content: content.slice(0, MAX_TEXT), truncated: content.length > MAX_TEXT }
}

function jpeg(canvas) {
  for (const quality of [0.85, 0.58]) {
    const data = canvas.toDataURL('image/jpeg', quality).split(',')[1]
    if (data && data.length <= MAX_IMAGE) return data
  }
}

async function readPdf({ pdfUrl, hash, buildId }, { page, image }) {
  if (!pdfUrl) return { error: 'unavailable' }
  const task = pdfSource(pdfUrl + (pdfUrl.includes('?') ? '&' : '?') + 'v=' + (hash ?? Date.now()))
  const cancel = setTimeout(() => task.destroy(), 10000)
  try {
    const doc = await task.promise
    const pages = doc.numPages
    if (page > pages) return { error: 'out_of_range', pages }
    const sheet = await doc.getPage(page)
    const viewport = sheet.getViewport({ scale: 1 })
    const result = { page, pages, source: hash ? 'shared' : 'desktop', hash, buildId }
    if (image) {
      try {
        const target = sheet.getViewport({ scale: 1680 / Math.max(viewport.width, viewport.height) })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(target.width)
        canvas.height = Math.ceil(target.height)
        await sheet.render({ canvasContext: canvas.getContext('2d'), viewport: target }).promise
        result.image = jpeg(canvas)
      } catch { /* 仍可向文字模型提供文本层 */ }
    }
    // PDF.js 给出实际字形的位置。双栏、上下标、转页不能简单把相邻项拼成一句。
    const text = await sheet.getTextContent().catch(() => null)
    let lines = '', lastY, endX
    for (const item of text?.items ?? []) {
      if (!item.str) continue
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
      if (x < 0 || y < 0 || x > viewport.width || y > viewport.height) continue
      if (lastY == null || Math.abs(lastY - y) > 2 || x < endX - 4 || x > endX + 24) {
        lines += '\n' + position(x / viewport.width, y / viewport.height)
      } else if (x > endX + 1 && !lines.endsWith(' ')) lines += ' '
      lines += item.str
      endX = x + item.width
      lastY = item.hasEOL ? null : y
      if (lines.length > MAX_TEXT) break
    }
    return { ...result, ...bounded(lines ? coordinates + ' PDF text layer only.' + lines : 'No readable PDF text layer. This may be an image-only page.') }
  } finally {
    clearTimeout(cancel)
    await task.destroy()
  }
}

// 跨页段落在两个栏中各有一份 DOM，只有裁剪框内的字能算作该页内容。
// 整段可见时只测一次，只有跨过边界的地方需要二分。
function visibleText(node, clip, add) {
  const range = document.createRange()
  const inside = rect => rect.width && rect.height && rect.left < clip.right && rect.right > clip.left &&
    (rect.top + rect.bottom) / 2 >= clip.top && (rect.top + rect.bottom) / 2 < clip.bottom
  function part(start, end) {
    range.setStart(node, start)
    range.setEnd(node, end)
    const rects = [...range.getClientRects()].filter(rect => rect.width)
    const first = rects.find(inside)
    if (!first) return
    if (end - start <= 1 || rects.every(inside)) return add(node.data.slice(start, end), first)
    const mid = (start + end) >> 1
    part(start, mid)
    part(mid, end)
  }
  part(0, node.length)
}

const excluded = 'button, input, textarea, .vx-tools, .vx-swap, .vx-card, .vx-modal, .vx-ins, .vx-ghost, .katex-mathml, .tx.hidden, style, script'
function visualText(sheet, info) {
  const box = sheet.getBoundingClientRect()
  let lines = coordinates + ' Visual template ' + info.template + ', layout ' + (info.profile ?? 'estimated') + '.'
  if (sheet.querySelector('.vtitle, .vtitlepage')) {
    const date = sheet.querySelector('.date')
    const origin = info.date == null ? 'automatic \\today' : 'explicit \\date'
    lines += '\nTitle date: ' + (date ? origin + ' — ' + date.innerText : 'not displayed')
  }
  if (sheet.querySelector('.vx-ins, .vx-ghost')) lines += '\nUnaccepted suggestions omitted.'
  if (sheet.querySelector('.vsnip.pending')) lines += '\nSome figures are still loading.'
  const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT)
  let previous
  for (let node; (node = walker.nextNode()) && lines.length <= MAX_TEXT;) {
    const el = node.parentElement
    if (el.closest(excluded)) continue
    const anchor = el.closest('p, h1, h2, h3, li, tr, .authors, .date, .vh, .vx-pageno, .vblk, .vx-note') ?? el
    const clip = el.closest('.vx-cont, .vx-clip')?.getBoundingClientRect() ?? box
    visibleText(node, clip, (str, rect) => {
      if (anchor !== previous) {
        const range = anchor.range ?? anchor.block ?? anchor.closest('.vtitle, .vtitlepage')?.block
        lines += '\n' + position((rect.left - box.left) / box.width, (rect.top - box.top) / box.height)
        if (range?.file && range.line) lines += range.file + ':' + range.line + ' '
        previous = anchor
      }
      if (el.tagName === 'TD') lines += ' | '
      lines += str
    })
  }
  for (const figure of sheet.querySelectorAll('img, .vsnip > svg')) {
    if (lines.length > MAX_TEXT) break
    const r = figure.getBoundingClientRect()
    lines += '\n' + position((r.left - box.left) / box.width, (r.top - box.top) / box.height) + '[figure] ' + (figure.alt ?? '')
  }
  return bounded(lines)
}

async function readVisual(engine, { page, image }, source) {
  const info = engine?.renderedPages()
  const pages = info?.pages.length
  if (!pages) return { error: 'unavailable' }
  if (page > pages) return { error: 'out_of_range', pages }
  const sheet = info.pages[page - 1]
  const result = { page, pages, source, ...visualText(sheet, info) }
  if (image) {
    try {
      const { toCanvas } = await import('html-to-image')
      result.image = jpeg(await toCanvas(sheet, {
        pixelRatio: 1680 / Math.max(sheet.offsetWidth, sheet.offsetHeight),
        backgroundColor: '#fff', style: { margin: '0', boxShadow: 'none' },
        filter: node => !node.matches?.(excluded),
        preferredFontFormat: 'woff2',
      }))
    } catch { /* 截图不可用时返回定位文本，结果中会标明未附图 */ }
  }
  return sheet.isConnected ? result : { error: 'changed' }
}

// 从 PDF 或源码提问时，在屏幕外用同一套 Visual 分页引擎排版，不切换用户的编辑视图。
async function visualPreview(project, event) {
  const texts = Object.fromEntries(await Promise.all(visualFiles(project.files).map(async file =>
    [file.path, await get('/api/projects/' + project.id + '/files/' + file.id + '/raw')])))
  if (!texts[project.main]) return { error: 'unavailable' }
  const host = document.createElement('div')
  host.className = 'visual-host'
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1000px;height:1200px'
  host.inert = true
  host.lang = 'en'
  document.body.append(host)
  let engine
  try {
    engine = createVisual({ host, main: project.main, files: project.files, projectId: project.id, canEdit: false })
    engine.render(texts)
    await document.fonts.ready
    const until = performance.now() + 1800
    while (host.querySelector('.vsnip.pending') && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 80))
    return await readVisual(engine, event, 'visual-preview')
  } finally {
    engine?.destroy()
    host.remove()
  }
}

export async function answerPage(event, { project, windowId, visual, editor, pdfUrl, hash, buildId }) {
  let result
  try {
    const pendingEdits = Boolean(visual?.hasPendingEdits() || editor?.hasPendingEdits() || visual?.renderedPages()?.pending)
    result = event.view === 'pdf' ? await readPdf({ pdfUrl, hash, buildId }, event)
      : visual ? await readVisual(visual, event, 'visual') : await visualPreview(project, event)
    if (!result.error) result.pendingEdits = pendingEdits
  } catch { result = { error: 'read_failed' } }
  await post('/api/projects/' + project.id + '/agent/page', { windowId, requestId: event.requestId, result })
}
