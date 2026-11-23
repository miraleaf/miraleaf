import * as pdfjs from 'pdfjs-dist'
import { paperText, parseReferences } from '../../shared/capture.js'
import { put } from './api.js'
import { pdfSource } from './components/PdfViewer.jsx'

/**
 * A paper read where its PDF is (this browser or the desktop app's local
 * store): the full text for extraction — page-marked, reference list dropped —
 * and the reference list itself, for the paper map. The PDF goes nowhere.
 */
export async function readDocument(doc) {
  const pages = []
  for (let number = 1; number <= doc.numPages; number += 1) {
    const content = await (await doc.getPage(number)).getTextContent()
    pages.push(content.items.map(entry => entry.str + (entry.hasEOL ? '\n' : '')).join(''))
  }
  return { text: paperText(pages), references: parseReferences(pages) }
}

/** The same, from a URL (miraleaf-library://…) or a File picked by the user. */
export async function readPdf(input) {
  const task = input instanceof Blob ? pdfjs.getDocument({ data: new Uint8Array(await input.arrayBuffer()) }) : pdfSource(input)
  try { return await readDocument(await task.promise) } finally { task.destroy?.() }
}

/** Store a reference list on its item (metadata only: titles, arXiv ids, DOIs, years). */
export function saveReferences(itemId, references) {
  return references?.length ? put(`/api/library/items/${itemId}/references`, { references }).catch(() => null) : Promise.resolve(null)
}
