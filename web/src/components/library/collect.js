import { openPdf } from '../../pdf.js'
import { strToU8, zipSync } from 'fflate'
import { citeKey, fromText, itemKey, paperIdsInText, titleOverlap, toBibtex } from '@shared/capture.js'
import { articleAliases, collectSources } from '@shared/discovery.js'
import { api } from '../../api.js'

const lineText = items => items.map(i => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('')

async function fromPdf(file, papers, signal) {
  const task = openPdf({ data: new Uint8Array(await file.arrayBuffer()) })
  try {
    const doc = await task.promise
    const pages = []
    for (let number = 1; number <= doc.numPages; number++) {
      signal?.throwIfAborted()
      const page = await doc.getPage(number)
      const items = (await page.getTextContent()).items.filter(i => i.str?.trim())
      const text = lineText(items)
      if (papers) {
        const { info } = await doc.getMetadata()
        const ids = paperIdsInText(text.slice(0, 2400))
        const draft = fromText(ids.arxiv || ids.doi)
        const title = (info.Title || file.name.replace(/\.pdf$/i, '')).slice(0, 500)
        const item = { ...draft, kind: 'paper', title }
        return [{ item, key: itemKey(item), file, label: title, pages: [], firstPage: text.slice(0,3500) }]
      }
      // Text and annotation rectangles share PDF coordinates, including when a label spans several glyph runs.
      const annotations = await page.getAnnotations()
      const links = annotations.filter(a => /^https?:\/\//i.test(a.url)).map(a => {
        const [left, bottom, right, top] = a.rect
        const label = items.filter(i => {
          const [, , , , x, y] = i.transform
          return x + i.width / 2 >= left - 1 && x + i.width / 2 <= right + 1 && y >= bottom - 1 && y <= top
        }).map(i => i.str).join('').trim()
        return { url: a.url, label }
      })
      const section = text.split('\n').find(s => s.trim().length > 2)?.replace(/^\s*\d+[.、\s]+/, '').trim().slice(0, 60)
      pages.push({ text, section, links, number })
      page.cleanup()
    }
    return collectSources(pages)
  } finally { await task.destroy() }
}

export function uniqueRows(rows) {
  const keys = new Map()
  const results = []
  for (const row of rows) {
    const aliases = [row.key, ...articleAliases(row.item).filter(alias => !alias.startsWith('t:'))]
    const existing = aliases.map(key => keys.get(key)).find(Boolean)
    if (existing) {
      existing.pages = [...new Set([...existing.pages, ...row.pages])]
      existing.file ??= row.file
      existing.firstPage ??= row.firstPage
      existing.label ||= row.label
      existing.section ||= row.section
    } else results.push(row)
    for (const key of aliases) keys.set(key, existing ?? row)
  }
  return results
}

export async function prepareBatch({ text, files, papers, t, progress, signal }) {
  const sources = collectSources([{ text }])
  for (const [i,file] of files.entries()) {
    progress((i+1) + ' / ' + files.length)
    sources.push(...await fromPdf(file, papers, signal))
    signal?.throwIfAborted()
  }
  const rows = uniqueRows(sources)
  if (!rows.length) throw new Error(t('batchNoMatches'))
  if (rows.length > 500) throw new Error(t('batchLimit'))
  const arxiv = rows.filter(r => r.item.ids?.arxiv)
  const others = rows.filter(r => r.item.resolve && !r.item.ids?.arxiv)
  const count = arxiv.length + others.length
  let done = 0
  const update = (row, item) => {
    if (item && row.file && titleOverlap(row.firstPage,item.title) < .55 && titleOverlap(row.label,item.title) < .55) {
      // A DOI on the first page can belong to a cited work.
      row.item = { kind: 'paper', title: row.label }
      row.key = itemKey(row.item)
      row.missing = true
    } else if (item) row.item = { ...row.item, ...item }
    else row.missing = true
    progress(++done + ' / ' + count)
  }
  async function lookup(path, data) {
    const request = () => api('POST', path, data, { signal })
    try { return await request() } catch (error) {
      signal?.throwIfAborted()
      if (error.status && error.status < 500) return null
      await new Promise(resolve => setTimeout(resolve, 1200))
      signal?.throwIfAborted()
      return request().catch(() => { signal?.throwIfAborted(); return null })
    }
  }
  async function lookupArxiv() {
    for (let i = 0; i < arxiv.length; i += 50) {
      const chunk = arxiv.slice(i,i + 50)
      const data = await lookup('/api/library/arxiv-batch', chunk.map(r => r.item.ids.arxiv)) ?? []
      for (const row of chunk) update(row, data.find(item => item.ids.arxiv === row.item.ids.arxiv))
    }
  }
  async function lookupOthers() {
    for (const row of others) update(row, await lookup('/api/library/resolve', row.item.ids))
  }
  await Promise.all([lookupArxiv(), lookupOthers()])
  return uniqueRows(rows).map(row => {
    const item = row.item
    const title = item.title && item.title !== item.url ? item.title : row.label || item.url
    return { ...row, checked: item.kind === 'paper' || !row.pages.length, item: { ...item, title: title?.slice(0,500) } }
  })
}

// The archive is made entirely in this browser. Never use a document-supplied string as a path.
const safeName = name => name.replace(/[^\p{L}\p{N} ._()-]/gu, ' ').replace(/\s+/g,' ').replace(/^[ .]+|[ .]+$/g,'').slice(0,64) || 'Papers'
export async function downloadFolders(rows) {
  const files = {}
  const taken = new Set(rows.map(r => r.existing?.citeKey).filter(Boolean))
  const articles = []
  for (const [i, row] of rows.entries()) {
    const { file, pages } = row
    const item = { ...row.item, citeKey: row.existing?.citeKey || citeKey(row.item, taken) }
    articles.push(item)
    const path = safeName(item.folder) + '/' + String(i + 1).padStart(3,'0') + ' - ' + safeName(item.title)
    files[path + '.txt'] = strToU8([item.title, item.authors?.join(', '), item.date, item.venue, item.url, item.pdfUrl,
      pages.length && 'p. ' + pages.join(', '), ...(item.links ?? []), item.abstract].filter(Boolean).join('\n\n'))
    files[path + '.bib'] = strToU8(toBibtex([item]))
    if (file) files[path + '.pdf'] = new Uint8Array(await file.arrayBuffer())
  }
  files['library.bib'] = strToU8(toBibtex(articles))
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }))
  a.download = 'Miraleaf.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
