import katex from 'katex'
import { exportDocx, MIME } from '@shared/docx/index.js'
import { imageInfo } from '@shared/docx/images.js'
import { parseDocument, parseInline } from '@shared/texdoc.js'
import { api } from '../api.js'
import { snippet as renderSnippet } from '../desktop.js'
import { createNative, nativeCss } from '../visual/native.js'
import { elementToSvg, rasterPdf, rasterSvg } from './raster.js'

/**
 * The project as a Word file, made in the browser: the text files are read
 * from the server, shared/docx converts them, and this module supplies the
 * pictures — bitmaps as they are, PDF figures and TeX's renders of drawings
 * through pdf.js, and, where no TeX is at hand, the Visual view's own drawing.
 */

const MAX_TEXT = 2 * 1024 * 1024
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function bytesOf(url) {
  const response = await api('GET', url, undefined, { raw: true })
  return new Uint8Array(await response.arrayBuffer())
}

async function pool(items, size, work) {
  const queue = [...items]
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => { for (let item; (item = queue.shift());) await work(item) }))
}

/** Labels of a drawing as plain HTML: text, formulas (KaTeX), the common font commands. */
function labelHtml(source, macros, depth = 0) {
  const walk = nodes => nodes.map(node => {
    if (node.t === 'text') return esc(node.v)
    if (node.t === 'math') { try { return katex.renderToString(node.tex, { throwOnError: false, output: 'html', strict: 'ignore' }) } catch { return esc(node.tex) } }
    if (node.t === 'br') return '<br>'
    if (node.t === 'group') return walk(node.children)
    const required = node.args.filter(arg => !arg.optional)
    const inner = required.length && depth < 5 ? labelHtml(required[required.length - 1].value, macros, depth + 1) : ''
    if (node.name === 'textbf') return `<b>${inner}</b>`
    if (node.name === 'textit' || node.name === 'emph') return `<i>${inner}</i>`
    return inner
  }).join('')
  return walk(parseInline(source, macros))
}

/**
 * A drawing the browser can make itself (web/src/visual/native.js), as a PNG.
 * Laid out off-screen with the Visual view's styles; approximate by nature.
 */
async function nativeFragment(request, texts, doc) {
  if (!document.getElementById('docx-native-style')) {
    const style = document.createElement('style')
    style.id = 'docx-native-style'
    style.textContent = nativeCss
    document.head.append(style)
  }
  const native = createNative({
    inline: source => labelHtml(source, doc.preamble.macros),
    table: () => null,
    graphic: () => { throw new Error('a picture inside a drawing') },
    texts: () => texts,
    layout: () => doc.layout,
    fontFamily: () => '"Times New Roman", Times, serif',
  })
  const drawn = native.fragment(request.tex, request.width, { type: 'figure', file: request.file })
  if (!drawn) return null
  const host = document.createElement('div')
  host.className = 'vx'
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${request.width}pt;font:${doc.layout.size}pt "Times New Roman", Times, serif;line-height:1.2;background:#fff;color:#000;--ui:system-ui`
  host.append(drawn)
  document.body.append(host)
  try {
    await document.fonts?.ready
    const { svg, size } = elementToSvg(drawn)
    const picture = await rasterSvg(svg, size)
    return { ...picture, approx: true }
  } finally { host.remove() }
}

/**
 * Convert the project and hand the file to the browser as a download.
 * Returns `{ report, name }`; see shared/docx/index.js for the report.
 */
export async function exportProjectDocx({ projectId, project, files, onProgress }) {
  const texts = {}
  const textFiles = files.filter(file => file.type === 'text' && (file.size ?? 0) <= MAX_TEXT)
  await pool(textFiles, 6, async file => { texts[file.path] = await (await api('GET', `/api/projects/${projectId}/files/${file.id}/raw`, undefined, { raw: true })).text() })
  const byPath = new Map(files.map(file => [file.path, file]))
  const assets = files.filter(file => file.type !== 'text').map(file => file.path)
  const main = project.main
  let doc = null
  const { bytes, report } = await exportDocx({
    texts, main, assets, onProgress,
    today: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
    created: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    async loadImage(request) {
      const file = byPath.get(request.path)
      if (!file) return null
      const data = await bytesOf(`/api/projects/${projectId}/files/${file.id}/raw`)
      const info = imageInfo(data)
      if (info?.type === 'pdf') return { ...await rasterPdf(data, request.target), rasterised: 'pdf' }
      if (info?.type === 'svg') return { ...await rasterSvg(new TextDecoder().decode(data), null, request.target), rasterised: 'svg' }
      return { bytes: data }
    },
    async renderFragment(request) {
      // TeX first: the desktop app, or a server that renders fragments. It is the picture the PDF has.
      try {
        const result = await renderSnippet(projectId, { tex: request.tex, width: request.width, font: request.font, textWidth: request.textWidth, columnWidth: request.columnWidth })
        if (result.ok && result.url) return await rasterPdf(await bytesOf(result.url))
      } catch { /* no TeX here, or it failed on this fragment: draw it ourselves */ }
      try {
        doc ??= parseDocument(texts, main)
        return await nativeFragment(request, texts, doc)
      } catch { return null }
    },
  })
  const name = `${(project.name || 'paper').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'paper'}.docx`
  const url = URL.createObjectURL(new Blob([bytes], { type: MIME }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return { report, name, size: bytes.length }
}
