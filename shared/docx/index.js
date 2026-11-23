import { createConverter } from './convert.js'
import { MIME, packDocx } from './package.js'

export { MIME }

/**
 * A LaTeX project as a Word document.
 *
 *   texts          { path: source } of the project's text files (.tex, .bib, .bbl, .sty, .cls)
 *   main           path of the main file
 *   assets         paths of the project's other files (pictures)
 *   loadImage      async ({ path, target(naturalWidth, naturalHeight), maxWidth }) → { bytes } for PNG / JPEG / GIF as
 *                  they are, or { bytes, naturalWidth, naturalHeight, rasterised: 'pdf' } with a PNG made of anything
 *                  else (sizes in TeX points); null when the file cannot be had
 *   renderFragment async ({ tex, width, font, textWidth, columnWidth, type }) → { bytes, naturalWidth, naturalHeight,
 *                  approx } with a PNG of a drawing only TeX can make (TikZ, a plot), or null
 *   onProgress     ({ done, total }) while pictures are fetched
 *
 * Returns `{ bytes, report }`. The report says what did not survive as editable content:
 * `rasterised` and `approximate` drawings, `mathFallbacks`, `skipped` blocks, `unknownCommands`,
 * `missingCitations`, `missingImages`; entries carry `file` and `line`. `notes` lists what is left to do in Word:
 * 'toc' and 'pageref' (fields to update there).
 */
export async function exportDocx({ texts, main, assets = [], loadImage, renderFragment, onProgress, today, created } = {}) {
  const converter = createConverter({ texts, main, assets, today: today ?? '' })
  // First pass: what the text refers to, and which pictures it needs.
  let pass = converter.render()
  const resolved = new Map()
  const requests = [...pass.requests.values()]
  let done = 0
  onProgress?.({ done, total: requests.length })
  const queue = [...requests]
  const worker = async () => {
    for (let request; (request = queue.shift());) {
      try {
        const loader = request.kind === 'image' ? loadImage : renderFragment
        resolved.set(request.key, loader ? await loader(request) ?? null : null)
      } catch (problem) { resolved.set(request.key, { error: String(problem?.message ?? problem).slice(0, 200) }) }
      done += 1
      onProgress?.({ done, total: requests.length })
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, requests.length) }, worker))
  pass = converter.render({ known: pass.known, resolved })
  const bytes = packDocx({ ...pass, meta: { ...pass.meta, created } })
  return { bytes, report: summarise(pass.report) }
}

/** The same report with a one-line count per kind of loss, for a terse UI. */
function summarise(report) {
  const unknown = Object.entries(report.unknownCommands).sort((a, b) => b[1] - a[1])
  return { ...report, unknownCommands: unknown.map(([name, count]) => ({ name, count })), lossy: report.rasterised.length + report.approximate.length + report.mathFallbacks.length + report.skipped.length + report.missingImages.length + report.missingCitations.length }
}
