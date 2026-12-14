// Both the toolbar and the menu use the same item shapes. No host access beyond activeTab.
import { fromPage, fromText, itemKey, normalizeUrl, webUrl } from '../shared/capture.js'
import { api, settings, t } from './popup-lib.js'

const ext = globalThis.browser ?? globalThis.chrome
const trim = (value, size) => String(value ?? '').trim().slice(0, size).replace(/[\uD800-\uDBFF]$/, '').trim()

// Keep overlong author lists, tags and site metadata from invalidating the entire capture.
function bounded(item) {
  const result = { ...item, capturedAt: new Date().toISOString() }
  for (const [key, size] of Object.entries({ title: 500, venue: 300, publisher: 300, handle: 100, issue: 40, volume: 40, pages: 60, edition: 60, place: 200 })) {
    if (result[key]) result[key] = trim(result[key], size)
  }
  if (item.ids) result.ids = Object.fromEntries(Object.entries(item.ids).filter(([name, value]) => value.length <= ({ doi: 200, openreview: 80, arxiv: 40 }[name] ?? 20)))
  for (const [name, count, size] of [['authors', 200, 200], ['editors', 100, 200], ['tags', 40, 60]]) {
    if (item[name]) result[name] = item[name].slice(0, count).map(value => trim(value, size)).filter(Boolean)
  }
  return result
}

export function linkItem(url, label) {
  const item = fromText(webUrl(url), { literalUrl: true })
  if (!item?.url) return null
  if (label && !item.resolve) item.title = trim(label, 140)
  return bounded(item)
}

export async function readPage(tab, frameId = 0, pageUrl = tab?.url) {
  if (!webUrl(pageUrl)) return {}
  let snapshot
  try {
    const [entry] = await ext.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, files: ['collect.js'] })
    snapshot = entry?.result
  } catch { /* Built-in PDF viewers and some frames cannot be scripted. */ }
  const fallback = { url: pageUrl, title: frameId ? '' : tab.title }
  if (/\.pdf($|[?#])|^https?:\/\/(?:www\.)?arxiv\.org\/pdf\//i.test(pageUrl)) {
    const item = linkItem(pageUrl, fallback.title?.replace(/\.pdf$/i, ''))
    if (!item) return {}
    item.pdfUrl = pageUrl
    return { item, selection: snapshot?.selection }
  }
  const source = snapshot ?? fallback
  const { quote, ...item } = fromPage(source)
  return { item: item.url ? bounded(item) : null, selection: snapshot?.selection || quote, restricted: !snapshot }
}

// A selection is an explicit boundary. Keep attribution, never the surrounding article or other media.
export function metadataOnly(item) {
  const { abstract, excerpt, images, links, quotedUrl, quote, ...source } = item
  // Some social posts use the first line of the body as a synthetic title. A
  // selection or metadata-only save must not send the rest of that text.
  if (['x', 'xiaohongshu'].includes(item.site) && excerpt && source.title &&
    (source.title === excerpt || (source.title.endsWith('…') && excerpt.startsWith(source.title.slice(0, -1))))) {
    source.title = source.url
  }
  return source
}

export function selectionItem(item, text) {
  if (!text?.trim()) throw new Error(t('emptySelection'))
  if (text.length > 20000) throw new Error(t('selectionLimit'))
  const quote = text.trim().replace(/\s+/g, ' ')
  return { ...metadataOnly(item), quote }
}

// Run only when "Links" is requested. The popup sees labels and URLs, the server only checked entries.
export async function pageLinks(tab) {
  const [entry] = await ext.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
    const links = []
    const seen = new Set()
    for (const a of document.links) {
      if (!/^https?:$/.test(a.protocol) || seen.has(a.href) || a.href.length > 2000 || a.closest('nav, footer, [role="navigation"]')) continue
      if (!a.getClientRects().length || a.getAttribute('href')?.startsWith('#')) continue
      const label = (a.innerText || a.getAttribute('aria-label') || a.title || a.querySelector('img')?.alt || '').trim()
      links.push([a.href, label.slice(0, 300)])
      seen.add(a.href)
      if (links.length === 500) break
    }
    return links
  } })
  const unique = new Map()
  const current = normalizeUrl(tab.url)
  for (const [url, label] of entry?.result ?? []) {
    const item = linkItem(url, label)
    if (!item || normalizeUrl(item.url) === current) continue
    const key = itemKey(item)
    if (unique.has(key)) continue
    unique.set(key, { item, label: label || item.title || item.url })
  }
  return [...unique.values()].sort((a, b) => Number(b.item.kind === 'paper') - Number(a.item.kind === 'paper'))
}

// A list pasted from a chat or a document. Prose spanning lines stays one note or share.
export function pastedItems(value) {
  if (!value.trim()) return []
  const lines = value.trim().split(/\n/).map(line => line.trim()).filter(Boolean)
  const parsed = lines.map(line => fromText(line))
  if (parsed.length > 1 && parsed.every(item => item?.url || item?.resolve)) {
    const unique = new Map()
    parsed.forEach((item, i) => {
      const key = itemKey(item)
      if (!unique.has(key)) unique.set(key, { item: bounded(item), label: item.title || lines[i] })
    })
    return [...unique.values()]
  }
  const item = fromText(value)
  return item ? [{ item: bounded(item), label: item.title || item.url || value }] : []
}

export async function saveItem(connection, collectionId, draft, metadata = false) {
  const { resolve, ...item } = draft
  const known = resolve || ['arxiv', 'doi', 'pmid', 'pmcid'].find(key => item.ids?.[key])
  let body = item
  if (item.kind === 'paper' && known && (!item.authors?.length || !item.title || item.title === item.url)) {
    try {
      const record = await api('POST', '/api/library/resolve', { [known]: item.ids[known] }, connection)
      const own = Object.fromEntries(Object.entries(item).filter(([, value]) => value && (!Array.isArray(value) || value.length)))
      body = bounded({ ...record, ...own, ids: { ...record.ids, ...item.ids }, title: item.title && item.title !== item.url ? item.title : record.title || item.title })
      if (metadata || item.quote) delete body.abstract
    } catch (error) {
      if (error.status === 401) throw error
      // A catalogue outage should not prevent saving a valid identifier.
    }
  }
  if ((await settings()).token !== connection.token) throw new Error(t('notConnected'))
  return api('POST', '/api/library/capture', { collectionId, item: body }, connection)
}
