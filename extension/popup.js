import { ITEM_KINDS, fromPage, fromText, normalizeArxiv } from './capture.js'
import { ApiError, DEFAULT_SERVER, api, disconnect, remember, settings, startConnect, t } from './popup-lib.js'

const ext = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)
const show = (id, visible = true) => { $(id).hidden = !visible }
for (const element of document.querySelectorAll('[data-t]')) element.textContent = t(element.dataset.t)

function fail(message) {
  $('error').textContent = message
  show('error')
}

/* ------------------------------ connecting ------------------------------ */

async function showConnect() {
  show('loading', false)
  show('form', false)
  show('connect')
  show('disconnect', false)
  $('server').value = (await settings()).server ?? DEFAULT_SERVER
}

$('connect-button').addEventListener('click', async () => {
  show('error', false)
  let origin
  try { origin = new URL($('server').value.trim()).origin } catch { return fail(t('server')) }
  // Host access is asked for this one server only, at the moment of connecting.
  const granted = await ext.permissions.request({ origins: [`${origin}/*`] }).catch(() => false)
  if (!granted) return fail(t('permission'))
  await remember({ server: origin })
  const state = await startConnect(origin)
  await ext.tabs.create({ url: `${origin}/library/connect?${new URLSearchParams({ return: ext.runtime.getURL('connected.html'), state })}` })
  window.close()
})

$('disconnect').addEventListener('click', async () => { await disconnect(); showConnect() })

/* ------------------------------ reading the page ------------------------------ */

async function snapshotOf(tab) {
  try {
    const [result] = await ext.scripting.executeScript({ target: { tabId: tab.id }, files: ['collect.js'] })
    if (result?.result) return { snapshot: result.result, restricted: false }
  } catch {}
  // Browser pages, the built-in PDF viewer, extension stores: only the tab's own URL and title are known.
  return { snapshot: { url: tab.url ?? '', title: tab.title ?? '', metas: {} }, restricted: true }
}

/** A PDF open in the browser: the paper behind it, with the PDF link kept for the desktop app. */
function pdfItem(tab) {
  const url = tab.url ?? ''
  if (!/\.pdf($|[?#])|arxiv\.org\/pdf\//i.test(url)) return null
  const arxiv = normalizeArxiv(url)
  const base = arxiv ? fromText(arxiv) : { kind: 'paper', url, title: (tab.title ?? '').replace(/\.pdf$/i, '') }
  return { ...base, pdfUrl: url }
}

async function enrich(item) {
  // A paper known by an identifier but read from a thin page: fill in from arXiv / Crossref / PubMed through the server.
  const ids = item.ids ?? {}
  const known = ['arxiv', 'doi', 'pmid', 'pmcid'].find(key => ids[key])
  if (item.kind !== 'paper' || !known || (item.authors?.length && item.title && item.title !== item.url)) return item
  try {
    const resolved = await api('POST', '/api/library/resolve', { [known]: ids[known] })
    const own = Object.fromEntries(Object.entries(item).filter(([, value]) => value && !(Array.isArray(value) && !value.length) && value !== item.url))
    return { ...resolved, ...own, title: item.title && item.title !== item.url ? item.title : resolved.title, url: item.url ?? resolved.url, pdfUrl: item.pdfUrl ?? resolved.pdfUrl, ids: { ...resolved.ids, ...ids } }
  } catch {
    return item
  }
}

let item = null

async function start() {
  const state = await settings()
  if (!state.token) return showConnect()
  $('disconnect').textContent = `${state.user ? `${state.user} · ` : ''}${t('disconnect')}`
  show('disconnect')

  // popup.html?tab=<id> reads another tab: used when the popup is opened as a page (automated checks).
  const forced = Number(new URLSearchParams(location.search).get('tab'))
  const tab = forced ? await ext.tabs.get(forced) : (await ext.tabs.query({ active: true, currentWindow: true }))[0]
  const { snapshot, restricted } = await snapshotOf(tab)
  const { resolve, ...draft } = pdfItem(tab) ?? fromPage(snapshot)
  item = draft

  let library
  try {
    ;[library, item] = await Promise.all([api('GET', '/api/library'), enrich(item)])
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) { await disconnect(); return showConnect() }
    show('loading', false)
    return fail(error.message)
  }

  $('kind').innerHTML = ''
  for (const kind of ITEM_KINDS) $('kind').append(new Option(t(`kind_${kind}`), kind, false, kind === item.kind))
  $('title').value = item.title ?? ''
  $('authors').value = (item.authors ?? []).join('; ')
  $('tags').value = (item.tags ?? []).join(', ')
  if (item.site) { $('site').textContent = item.site; show('site') }
  $('ids').textContent = item.ids?.arxiv ? `arXiv:${item.ids.arxiv}` : item.ids?.doi ? `doi:${item.ids.doi}` : ''
  if (item.quote) { $('quote').textContent = item.quote; show('quote') }
  const hint = restricted && !item.pdfUrl ? t('restricted') : item.pdfUrl ? t('pdfLocal') : ''
  if (hint) { $('hint').textContent = hint; show('hint') }

  const writable = library.collections.filter(collection => collection.role !== 'viewer')
  const chosen = writable.some(collection => collection.id === state.collectionId) ? state.collectionId : library.personal
  for (const collection of writable) $('collection').append(new Option(collection.personal ? t('personal') : collection.name, collection.id, false, collection.id === chosen))

  show('loading', false)
  show('form')
  $('title').focus()
}

$('form').addEventListener('submit', async event => {
  event.preventDefault()
  show('error', false)
  $('save').disabled = true
  $('save').textContent = t('saving')
  const collectionId = $('collection').value
  const body = {
    ...item, kind: $('kind').value, title: $('title').value.trim(),
    authors: $('authors').value.split(/[;；]/).map(name => name.trim()).filter(Boolean),
    tags: $('tags').value.split(/[,，]/).map(tag => tag.trim().replace(/^#/, '')).filter(Boolean),
    note: $('note').value.trim() || undefined,
  }
  try {
    const result = await api('POST', '/api/library/capture', { collectionId, item: body })
    await remember({ collectionId })
    const { server } = await settings()
    $('done-text').textContent = result.created ? `✓ ${t('saved')}` : `✓ ${t('updated')}`
    $('open').href = `${server}/library?c=${collectionId}`
    show('form', false)
    show('done')
  } catch (error) {
    $('save').disabled = false
    $('save').textContent = t('save')
    fail(error.message)
  }
})

start().catch(error => { show('loading', false); fail(error.message) })
