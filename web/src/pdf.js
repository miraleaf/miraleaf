import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

// 编译预览、桌面本地文件、文献阅读、文本提取和导出共用这一套 CMap。
export function openPdf(source) {
  const cMapUrl = new URL('/pdf-cmaps/', window.location.origin).href
  return pdfjs.getDocument({ ...source, cMapUrl, cMapPacked: true })
}
