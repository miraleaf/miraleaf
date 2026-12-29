import { OPS, Util } from 'pdfjs-dist'

// 图注优先于正文中的 “see Fig. 2”。兼容图号与说明分属两个文字片段的 PDF。
function caption(text, figure) {
  const label = figure.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
  const pattern = new RegExp('^[ \\t]*(?:fig(?:ure)?\\.?|图)\\s*' + label + '(?!\\d|[.-]\\d)', 'im')
  return pattern.exec(text)
}

export async function citationPage(pages, ref, signal) {
  if (ref.page) return pages[ref.page - 1]?.index
  if (!ref.figure) return
  // 没有标页码的旧回答，按需在本地检索图注，不必渲染所有页面。
  for (const entry of pages) {
    if (signal.aborted) return
    if (entry.captionText == null) {
      const { items } = await entry.page.getTextContent()
      entry.captionText = items.map(item => (item.str ?? '') + (item.hasEOL ? '\n' : '')).join('')
    }
    if (caption(entry.captionText, ref.figure)) return entry.index
  }
}

// 归一化时保留到文字节点的索引。跨行断词、连字、空格差异不会改变框的位置。
const fold = text => text.normalize('NFKC').toLowerCase().replace(/[\s\u00ad\u200b‐‑-]/g, '')

export function citationRange(layer, { figure, quote, from = 0 }) {
  const nodes = []
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === 'BR') text += '\n'
    if (node.nodeType !== Node.TEXT_NODE || !node.length) continue
    nodes.push({ node, offset: text.length })
    text += node.data
  }
  let start, end
  const match = figure && caption(text, figure)
  if (match) {
    start = match.index
    end = text.indexOf('\n', start + match[0].length)
    if (end < 0) end = text.length
  } else if (quote) {
    const needle = fold(quote)
    if (!needle) return
    const offsets = []
    let normalized = ''
    for (let i = from; i < text.length;) {
      const char = String.fromCodePoint(text.codePointAt(i))
      const part = fold(char)
      normalized += part
      for (let j = 0; j < part.length; j++) offsets.push(i)
      i += char.length
    }
    const at = normalized.indexOf(needle)
    if (at < 0) return
    start = offsets[at]
    const last = offsets[at + needle.length - 1]
    end = last + (text.codePointAt(last) > 0xffff ? 2 : 1)
  } else return
  const first = nodes.find(({ offset, node }) => offset + node.length > start)
  const last = nodes.findLast(({ offset }) => offset < end)
  if (!first || !last) return
  const range = document.createRange()
  range.setStart(first.node, Math.max(0, start - first.offset))
  range.setEnd(last.node, Math.min(last.node.length, end - last.offset))
  return range
}

// 用 PDF 的绘制变换还原位图、嵌入的矢量图和路径边框。只选紧邻图注、横向重叠的图，
// 无可靠边界时只标出图注，避免在双栏排版中框住另一栏的正文。
async function imageAbove({ page, viewport }, [left, top, width]) {
  const { fnArray, argsArray } = await page.getOperatorList()
  let matrix = viewport.transform
  const stack = [], boxes = []
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i], args = argsArray[i]
    let bounds
    if (op === OPS.save) stack.push(matrix)
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? matrix
    else if (op === OPS.transform) matrix = Util.transform(matrix, args)
    else if (op === OPS.paintFormXObjectBegin) {
      stack.push(matrix)
      if (args[0]) matrix = Util.transform(matrix, args[0])
      bounds = args[1]
    } else if (op === OPS.constructPath) bounds = args[2]
    else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) bounds = [0, 0, 1, 1]
    if (!bounds) continue
    const box = [Infinity, Infinity, -Infinity, -Infinity]
    Util.axialAlignedBoundingBox(bounds, matrix, box)
    const [x, y, right, bottom] = box
    if (!box.every(Number.isFinite)) continue
    if (x < -1 || y < -1 || right > viewport.width + 1 || right - x < 28 || bottom - y < 22) continue
    if (right < left || x > left + width || bottom > top + 3 || top - bottom > 54) continue
    boxes.push([x, y, right - x, bottom - y])
  }
  // 嵌套路径只保留外框。
  boxes.sort((a, b) => b[2] * b[3] - a[2] * a[3])
  const selected = []
  for (const box of boxes) {
    const [x, y, w, h] = box
    if (!selected.some(([a, b, c, d]) => x < a + c && x + w > a && y < b + d && y + h > b)) selected.push(box)
  }
  return selected
}

export async function citationRects(layer, page, ref) {
  const range = citationRange(layer, ref)
  if (!range) return []
  const origin = layer.closest('.reader-pdf-page').getBoundingClientRect()
  const scale = origin.width / page.viewport.width
  const rects = [...range.getClientRects()].filter(r => r.width && r.height).map(r =>
    [(r.left - origin.left) / scale, (r.top - origin.top) / scale, r.width / scale, r.height / scale])
  if (ref.figure && rects.length) {
    const right = Math.max(...rects.map(r => r[0] + r[2]))
    const [left, top] = rects[0]
    const images = await imageAbove(page, [left, top, right - left]).catch(() => [])
    rects.unshift(...images)
  }
  return rects
}
