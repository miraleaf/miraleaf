import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/**
 * Pictures Word cannot embed, made into PNGs in the browser: PDF figures and
 * TeX's fragment renders through pdf.js, SVG and the Visual view's own
 * drawings through a canvas. Sizes are in TeX points (72.27 per inch).
 */

const PT = 72.27
const DPI = 300
const MAX_WIDTH = 2600
const MAX_HEIGHT = 3600

const canvasBytes = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? blob.arrayBuffer().then(buffer => resolve(new Uint8Array(buffer)), reject) : reject(new Error('canvas could not be read')), 'image/png'))

/** How many pixels a picture printed `width` × `height` points gets at 300 dpi, within what a canvas can hold. */
function pixels(width, height) {
  const scale = Math.min(DPI / PT, MAX_WIDTH / width, MAX_HEIGHT / height)
  return [Math.max(8, Math.round(width * scale)), Math.max(8, Math.round(height * scale))]
}

/** Page 1 of a PDF as a PNG. `target(naturalWidth, naturalHeight)` gives the printed width; without it the natural size is used. */
export async function rasterPdf(data, target) {
  const task = pdfjs.getDocument({ data: data.slice() })
  try {
    const doc = await task.promise
    const page = await doc.getPage(1)
    const base = page.getViewport({ scale: 1 })
    const natural = [base.width * PT / 72, base.height * PT / 72]
    const printed = Math.max(4, Math.min(target ? target(natural[0], natural[1]) : natural[0], natural[0] * 6))
    const [width, height] = pixels(printed, printed * natural[1] / natural[0])
    const viewport = page.getViewport({ scale: width / base.width })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
    return { bytes: await canvasBytes(canvas), naturalWidth: natural[0], naturalHeight: natural[1] }
  } finally { task.destroy() }
}

/** An SVG document (text) as a PNG; `size` is its natural size in CSS pixels. */
export async function rasterSvg(svg, size, target) {
  const image = new Image()
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('SVG could not be drawn')); image.src = url })
  const css = size ?? [image.naturalWidth || 300, image.naturalHeight || 150]
  const natural = [css[0] * 0.75 * PT / 72, css[1] * 0.75 * PT / 72]
  const printed = target ? target(natural[0], natural[1]) : natural[0]
  const [width, height] = pixels(printed, printed * natural[1] / natural[0])
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  return { bytes: await canvasBytes(canvas), naturalWidth: natural[0], naturalHeight: natural[1] }
}

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * A laid-out element (one of the Visual view's drawings: an SVG with labels
 * set in HTML over it) as a stand-alone SVG: shapes are copied, every word of
 * text is placed where the browser put it. No <foreignObject>, which would
 * taint the canvas in WebKit.
 */
export function elementToSvg(root) {
  const frame = root.getBoundingClientRect()
  const parts = []
  const place = rect => [rect.left - frame.left, rect.top - frame.top]
  const walk = node => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.nodeValue.trim()) return
      const style = getComputedStyle(node.parentElement)
      if (style.visibility === 'hidden' || style.display === 'none') return
      const size = Number.parseFloat(style.fontSize) || 10
      const family = /mono|courier|typewriter/i.test(style.fontFamily) ? 'Courier New, monospace' : 'Times New Roman, Times, serif'
      const italic = style.fontStyle === 'italic' || /KaTeX_Math/.test(style.fontFamily)
      const common = `font-family="${family}" font-size="${size.toFixed(2)}"${italic ? ' font-style="italic"' : ''}${Number(style.fontWeight) >= 600 ? ' font-weight="bold"' : ''} fill="${style.color}"`
      // Text turned on its side (a plot's y label): one string, turned about its centre.
      const turned = node.parentElement.closest('[style*="rotate("]')
      if (turned && root.contains(turned)) {
        if (turned.dataset.svgDone) return
        turned.dataset.svgDone = '1'
        const box = turned.getBoundingClientRect()
        const [x, y] = place(box)
        const angle = Number(turned.style.transform.match(/rotate\((-?[\d.]+)deg\)/)?.[1] ?? 0)
        parts.push(`<text ${common} text-anchor="middle" transform="translate(${(x + box.width / 2).toFixed(2)} ${(y + box.height / 2).toFixed(2)}) rotate(${angle})" dy="${(size * 0.32).toFixed(2)}">${escape(turned.textContent.trim())}</text>`)
        return
      }
      const range = document.createRange()
      for (const word of node.nodeValue.matchAll(/\S+/g)) {
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        const rect = range.getClientRects()[0]
        if (!rect || !rect.width) continue
        const [x, y] = place(rect)
        parts.push(`<text ${common} x="${x.toFixed(2)}" y="${(y + rect.height * 0.8).toFixed(2)}" textLength="${rect.width.toFixed(2)}" lengthAdjust="spacingAndGlyphs">${escape(word[0])}</text>`)
      }
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return
    const rect = node.getBoundingClientRect()
    const [x, y] = place(rect)
    if (node instanceof SVGSVGElement) {
      const copy = node.cloneNode(true)
      copy.setAttribute('x', x.toFixed(2))
      copy.setAttribute('y', y.toFixed(2))
      copy.setAttribute('width', rect.width.toFixed(2))
      copy.setAttribute('height', rect.height.toFixed(2))
      copy.setAttribute('overflow', 'visible')
      copy.removeAttribute('style')
      parts.push(new XMLSerializer().serializeToString(copy))
      return
    }
    if (node instanceof HTMLImageElement) {
      if (node.src.startsWith('data:')) parts.push(`<image x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${rect.width.toFixed(2)}" height="${rect.height.toFixed(2)}" href="${node.src}"/>`)
      return
    }
    // Boxes: a legend's frame, a fraction bar.
    const background = style.backgroundColor
    const border = side => Number.parseFloat(style[`border${side}Width`]) || 0
    if (rect.width && rect.height && background && !/rgba\(0, 0, 0, 0\)|transparent/.test(background) && node !== root) parts.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${rect.width.toFixed(2)}" height="${rect.height.toFixed(2)}" fill="${background}"/>`)
    for (const [side, x1, y1, x2, y2] of [['Top', x, y, x + rect.width, y], ['Bottom', x, y + rect.height, x + rect.width, y + rect.height], ['Left', x, y, x, y + rect.height], ['Right', x + rect.width, y, x + rect.width, y + rect.height]]) {
      if (border(side) > 0 && style[`border${side}Style`] !== 'none' && node !== root) parts.push(`<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${style[`border${side}Color`]}" stroke-width="${Math.max(0.5, border(side)).toFixed(2)}"/>`)
    }
    for (const child of node.childNodes) walk(child)
  }
  walk(root)
  for (const turned of root.querySelectorAll('[data-svg-done]')) delete turned.dataset.svgDone
  const [width, height] = [Math.max(1, frame.width), Math.max(1, frame.height)]
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width.toFixed(2)}" height="${height.toFixed(2)}" viewBox="0 0 ${width.toFixed(2)} ${height.toFixed(2)}">${parts.join('')}</svg>`, size: [width, height] }
}
