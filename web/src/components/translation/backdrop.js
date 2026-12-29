import { OPS } from 'pdfjs-dist'
import { restoreLabelSpace } from './pdfBlocks.js'
import { reflowBlocks } from './reflow.js'

const textOps = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText])

// 只为正在显示译文的页面绘制一次无字底图。按原文范围裁切，保留底色、线条和图片。
// 译文字框即便借用了旁边的空白，也不会扩大擦除英文的范围。
export function drawBackdrop({ page, viewport }, blocks, target, done) {
  const scale = Math.min(2.4, Math.sqrt(3_000_000 / (viewport.width * viewport.height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width * scale)
  canvas.height = Math.ceil(viewport.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const task = page.render({ canvasContext: ctx, viewport, transform: [scale, 0, 0, scale, 0, 0],
    operationsFilter: (i, list) => !textOps.has(list.fnArray[i]) })
  let cancelled = false
  const old = blocks.some(b => b.lines === 1 && b.before == null)
  Promise.all([task.promise, page.getTextContent().catch(() => null)]).then(([, content]) => {
    if (cancelled) return
    if (old && content) restoreLabelSpace(blocks, content, viewport)
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const pixel = (x, y) => {
      const i = 4 * (Math.floor(y * scale) * canvas.width + Math.floor(x * scale))
      return [data[i], data[i + 1], data[i + 2]]
    }
    // 即使字号与坐标都相符，也不能跨过表格线、箭头或有色区域换行。
    function clear(left, top, width, height, checkText = false) {
      if (!content || left < 0 || top < 0 || left + width > viewport.width || top + height > viewport.height) return false
      if (checkText && content.items.some(item => {
        if (!item.str?.trim()) return false
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
        const unit = viewport.scale * viewport.userUnit
        return x < left + width && x + item.width * unit > left + .5 && y > top && y - item.height * unit * .75 < top + height
      })) return false
      for (let y = Math.floor(top * scale); y < (top + height) * scale; y++) {
        for (let x = Math.floor(left * scale); x < (left + width) * scale; x++) {
          const i = 4 * (y * canvas.width + x)
          if (Math.min(data[i], data[i + 1], data[i + 2]) < 245) return false
        }
      }
      return true
    }
    const clip = new Path2D()
    const styled = reflowBlocks(blocks, content ?? { items: [] }, clear).map(block => {
      const { left, top, width, height } = block
      const right = left + width
      if (!block.masks && block.lines === 1 && block.answers.join('') === block.sentences.join('')) {
        // 无须重排的缩写和专名沿用 PDF 原字，同时保留选区。
        return { ...block, original: true }
      }
      // 接续原段落时只擦除各自的原字，不能用合并后的大矩形覆盖整栏。
      for (const part of block.masks ?? [block]) {
        const x = Math.floor((part.left - .55) * scale), y = Math.floor((part.top + part.size * .05) * scale)
        clip.rect(x, y, Math.ceil((part.left + part.width + .55) * scale) - x, Math.ceil((part.top + part.height) * scale) - y)
      }
      // 取多个位置的中位亮度，避免一根穿过色块的细线改变文字颜色。
      const samples = [.15, .32, .5, .68, .85].map(dx => pixel(left + width * dx, top + height / 2))
      const brightness = samples.map(([r, g, b]) => .299 * r + .587 * g + .114 * b).sort((a, b) => a - b)[2]
      function room(edge, direction, space) {
        // 在 PDF 文字层留出的余量内，还需避开表格竖线、箭头和相邻底色。
        const band = [.25, .5, .75].map(dy => top + dy * height)
        const ref = band.map(y => pixel(edge - direction, y))
        for (let d = 0; d < space; d += 1 / scale) {
          if (band.some((y, i) => pixel(edge + d * direction, y).some((v, j) => Math.abs(v - ref[i][j]) > 32))) {
            return Math.max(0, d - .8)
          }
        }
        return space
      }
      return { ...block, dark: brightness < 135,
        before: room(left, -1, block.before || 0), after: room(right, 1, block.after || 0) }
    })
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = '#000'
    ctx.fill(clip)
    target.replaceChildren(canvas)
    done(styled)
  }).catch(() => {
    // 无法重绘底图时仍保留 PDF 原页，避免在图中叠上难以辨认的双层文字。
    if (!cancelled) done(null)
  })
  return () => { cancelled = true; task.cancel() }
}
