import { MAX_EXCERPT, SITE_NAMES, SOURCE_KINDS } from '../shared/capture.js'
import { metadataOnly, pageLinks, pastedItems, readPage, selectionItem } from './clip.js'
import { api, DEFAULT_SERVER, disconnect, libraryUrl, remember, settings, startConnect, t } from './popup-lib.js'

const ext = globalThis.browser ?? globalThis.chrome
const $ = id => document.getElementById(id)
const show = (id, visible = true) => { $(id).hidden = !visible }
const label = (id, value) => { $(id).textContent = value; show(id, Boolean(value)) }
const counted = (key, count) => t(key).replace('{n}', count)
const modes = [...document.querySelectorAll('[data-mode]')]
document.documentElement.lang = navigator.language
for (const element of document.querySelectorAll('[data-t]')) element.textContent = t(element.dataset.t)
for (const element of document.querySelectorAll('[data-placeholder]')) element.placeholder = t(element.dataset.placeholder)
for (const element of document.querySelectorAll('[data-label]')) element.setAttribute('aria-label', t(element.dataset.label))
for (const kind of SOURCE_KINDS) $('kind').append(new Option(t('kind_' + kind), kind))
$('shortcut').textContent = /Mac/i.test(navigator.platform) ? '⌘ ↵' : 'Ctrl ↵'

let connection, tab, page, mode
let busy = false
let disposed = false
const drafts = { page: {}, links: {}, paste: {} }
const draft = () => drafts[mode]
const collection = () => $('collection').selectedOptions[0]

function fail(message, retry = false) {
  $('error-text').textContent = message
  show('error')
  show('retry', retry)
}
$('retry').onclick = () => location.reload()
$('again').onclick = () => location.reload()

$('connect').onsubmit = async event => {
  event.preventDefault()
  show('error', false)
  try {
    const url = new URL($('server').value.trim())
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return fail(t('invalid'))
    const server = url.origin
    const granted = await ext.permissions.request({ origins: [server + '/*'] }).catch(() => false)
    if (!granted) return fail(t('permission'))
    await remember({ server })
    const state = await startConnect(server)
    await ext.tabs.create({ url: server + '/library/connect?' + new URLSearchParams({ return: ext.runtime.getURL('connected.html'), state }) })
    window.close()
  } catch (error) { fail(error.message) }
}

$('disconnect').onclick = async () => {
  disposed = true
  await disconnect()
  location.reload()
}

function destination() {
  const selected = collection()
  $('library').href = libraryUrl(connection.server, selected.value)
  show('shared', selected.dataset.personal !== 'true')
}
$('collection').onchange = async () => {
  destination()
  try {
    await remember({ collectionId: collection().value, collectionName: collection().text })
  } catch (error) { fail(error.message) }
}

function entries() {
  const state = draft()
  if (state.item) return [state.item]
  return (state.rows ?? []).filter(row => row.checked).map(row => row.item)
}

function refresh() {
  const count = entries().length
  $('save').disabled = busy || !count
  $('save-text').textContent = busy ? t('saving') : count > 1 ? counted('many', count) : t('save')
  $('count').textContent = counted('count', count)
}

function renderRows() {
  const state = draft()
  const filter = $('filter').value.trim().toLowerCase()
  const list = $('list')
  list.replaceChildren()
  for (const row of state.rows) {
    const { item, label: title } = row
    const source = item.url || item.title || title
    row.visible = (title + ' ' + source).toLowerCase().includes(filter)
    if (!row.visible) continue
    const control = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = row.checked
    box.onchange = () => { row.checked = box.checked; refresh() }
    const detail = document.createElement('span')
    detail.className = 'ellipsis'
    const name = document.createElement('b')
    name.className = 'ellipsis'
    name.textContent = title
    const url = document.createElement('span')
    url.className = 'ellipsis muted small'
    url.textContent = row.error || t('kind_' + item.kind) + ' · ' + source
    detail.append(name, url)
    control.title = source
    control.append(box, detail)
    list.append(control)
  }
  if (!list.children.length) {
    const message = document.createElement('p')
    message.textContent = t('noLinks')
    list.append(message)
  }
  refresh()
}

$('filter').oninput = renderRows
$('all').onclick = () => { for (const row of draft().rows) if (row.visible) row.checked = true; renderRows() }
$('clear').onclick = () => { for (const row of draft().rows) row.checked = false; renderRows() }

function fitTitle() {
  $('title').style.height = 'auto'
  $('title').style.height = Math.min(80, $('title').scrollHeight + 2) + 'px'
}
$('title').oninput = fitTitle

function render() {
  const { item, rows, status, tags, note } = draft()
  const quote = mode === 'page' && page.selection
  show('paste', mode === 'paste')
  show('single', Boolean(item))
  show('multi', Boolean(rows?.length))
  show('extras', Boolean(item || rows?.length))
  label('status', status || '')
  $('tags').value = tags ?? item?.tags?.join(', ') ?? ''
  $('note').value = note ?? ''
  if (item) {
    $('kind').value = item.kind
    $('title').value = item.title === item.url ? '' : item.title || ''
    $('title').placeholder = item.url || t('title')
    fitTitle()
    $('authors').value = (item.authors ?? []).join('; ')
    const id = Object.entries(item.ids ?? {})[0]
    label('site', SITE_NAMES[item.site] || (item.url ? new URL(item.url).hostname : ''))
    $('site').title = item.url || ''
    label('ids', id ? id[0] + ' · ' + id[1] : item.date || '')
    $('ids').title = $('ids').textContent
    const full = item.abstract || item.excerpt || item.images?.length || item.links?.length
    show('scope', mode === 'page' && Boolean(quote || full))
    $('scope').options[0].hidden = !quote
    $('scope').options[0].disabled = !quote
    $('scope').options[1].hidden = !full
    $('scope').options[1].disabled = !full
    $('scope').value = draft().scope || (quote ? 'selection' : full ? 'page' : 'metadata')
    $('quote').textContent = quote || ''
    $('excerpt').textContent = item.excerpt || item.abstract || ''
    $('preview').open = false
    $('scope').onchange()
    label('hint', item.pdfUrl ? t('pdfLocal') : mode === 'page' && page.restricted ? t('restricted') : '')
  }
  if (rows?.length) renderRows()
  refresh()
}

$('scope').onchange = () => {
  const scope = $('scope').value
  show('selection', scope === 'selection')
  show('preview', mode === 'page' && scope === 'page' && Boolean($('excerpt').textContent))
}

function captureDraft() {
  const item = edited()
  // The standard excerpt is only a preview. Preserve longer pasted notes in full.
  if (mode === 'paste' && !item.url && item.excerpt && $('input').value.trim().length > MAX_EXCERPT) {
    delete item.excerpt
    item.note = $('input').value.trim()
  }
  if (mode !== 'page') return item
  if ($('scope').value === 'selection') return selectionItem(item, page.selection)
  return $('scope').value === 'metadata' ? metadataOnly(item) : item
}

function edited() {
  return { ...draft().item, kind: $('kind').value, title: $('title').value.trim(),
    authors: $('authors').value.split(/[;；]/).map(value => value.trim()).filter(Boolean) }
}

async function switchMode(next) {
  if (busy || mode === next) return
  if (mode) {
    if (draft().item) draft().item = edited()
    Object.assign(draft(), { scope: $('scope').value, tags: $('tags').value, note: $('note').value, filter: $('filter').value })
  }
  mode = next
  const state = draft()
  $('filter').value = state.filter ?? ''
  show('error', false)
  for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode))
  if (mode === 'links' && !state.rows) {
    state.status = t('reading')
    render()
    try {
      state.rows = await pageLinks(tab)
      state.status = state.rows.length ? '' : t('noLinks')
    } catch { state.status = t('unsupported') }
    if (mode !== 'links') return
  }
  render()
  document.querySelector('.content').scrollTop = 0
  if (mode === 'paste') $('input').focus()
}
for (const button of modes) button.onclick = () => switchMode(button.dataset.mode)

$('input').oninput = () => {
  const value = $('input').value
  const parsed = pastedItems(value)
  drafts.paste = {
    item: parsed.length === 1 ? parsed[0].item : null,
    rows: parsed.length > 1 ? parsed.map(row => ({ ...row, checked: true })) : [],
    status: value.trim() && !parsed.length ? t('invalid') : '',
    note: $('note').value, tags: $('tags').value,
  }
  $('filter').value = ''
  show('error', false)
  render()
}

function lock(value) {
  busy = value
  for (const control of $('form').querySelectorAll('input, textarea, select, button')) {
    if (value) control.dataset.disabled = String(control.disabled)
    control.disabled = value || control.dataset.disabled === 'true'
  }
  refresh()
}

$('form').onkeydown = event => {
  if (event.target === $('filter') && event.key === 'Enter') event.preventDefault()
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing && !$('save').disabled) {
    event.preventDefault()
    $('form').requestSubmit()
  }
}

$('form').onsubmit = async event => {
  event.preventDefault()
  if (busy || !entries().length) return
  show('error', false)
  const tags = [...new Set($('tags').value.split(/[,，]/).map(tag => tag.trim().replace(/^#/, '')).filter(Boolean))]
  if (tags.length > 40 || tags.some(tag => tag.length > 60)) return fail(t('tagsLimit'))
  const note = $('note').value.trim() || undefined
  const collectionId = collection().value
  const state = draft()
  lock(true)
  try {
    const selected = state.rows?.filter(row => row.checked)
    const single = state.item && captureDraft()
    const memo = single?.note ? [single.note, note].filter(Boolean).join('\n\n') : note
    if (memo?.length > 20000) return fail(t('noteLimit'))
    const items = single ? [{ ...single, tags, note: memo }] : selected.map(row => ({
      ...row.item, tags: [...new Set([...(row.item.tags ?? []), ...tags])], note,
    }))
    const metadata = mode === 'page' && $('scope').value === 'metadata'
    const result = await ext.runtime.sendMessage({ type: 'saveBatch', items, metadata, tabId: tab.id, collectionId })
    if (disposed) return
    if (result?.error) {
      if (result.status === 401) { await disconnect(); location.reload(); return }
      return fail(result.error)
    }
    if (result.failed?.length) {
      const failed = new Map(result.failed.map(entry => [entry.index, entry.message]))
      selected.forEach((row, index) => { row.checked = failed.has(index); row.error = failed.get(index) })
      $('filter').value = ''
      state.rows = state.rows.filter(row => !selected.includes(row) || row.checked)
      renderRows()
      return fail(counted('complete', result.count) + ' · ' + t('failed') + ' ' + failed.size + ' · ' + result.failed[0].message)
    }
    const { id } = result
    const message = id ? t(result.created ? 'saved' : 'updated') : counted('complete', result.count)
    $('done-detail').textContent = [result.title, collection().text].filter(Boolean).join(' · ')
    $('done-text').textContent = message
    $('open').href = libraryUrl(connection.server, collectionId, id)
    $('open').textContent = t(id ? 'item' : 'open')
    show('form', false)
    show('done')
    $('open').focus()
  } catch (error) {
    fail(error.message)
  } finally { if (!disposed) lock(false) }
}

async function start() {
  connection = await settings()
  if (!connection.token) {
    show('loading', false)
    $('server').value = connection.server || DEFAULT_SERVER
    show('connect')
    return
  }
  $('disconnect').title = [connection.user, new URL(connection.server).host, t('disconnect')].filter(Boolean).join(' · ')
  show('disconnect')
  const forced = Number(new URLSearchParams(location.search).get('tab'))
  tab = forced ? await ext.tabs.get(forced) : (await ext.tabs.query({ active: true, currentWindow: true }))[0]
  const [library, snapshot] = await Promise.all([api('GET', '/api/library'), readPage(tab)])
  if (disposed) return
  page = snapshot
  const writable = library.collections.filter(entry => entry.role !== 'viewer')
  const chosen = writable.some(entry => entry.id === connection.collectionId) ? connection.collectionId : library.personal
  for (const entry of writable) {
    const option = new Option(entry.personal ? t('personal') : entry.name, entry.id, false, entry.id === chosen)
    option.dataset.personal = String(entry.personal)
    $('collection').append(option)
  }
  destination()
  if (connection.collectionId && (collection().text !== connection.collectionName || chosen !== connection.collectionId)) {
    await remember({ collectionId: chosen, collectionName: collection().text })
  }
  const recent = (await ext.storage.session?.get('lastClip'))?.lastClip
  if (recent && recent.tabId === tab?.id && Date.now() - recent.at < 90000) {
    label('receipt', recent.error || (recent.count !== undefined ? counted('complete', recent.count) : t('last')) + ' · ' + t(recent.id ? 'item' : 'open') + ' ↗')
    if (recent.error) $('receipt').classList.add('problem')
    else $('receipt').href = libraryUrl(connection.server, recent.collectionId, recent.id)
  }
  show('library')
  show('loading', false)
  show('form')
  drafts.page.item = page.item
  show('blocked', !page.item)
  for (const button of modes) button.disabled = !page.item && button.dataset.mode !== 'paste'
  await switchMode(page.item ? 'page' : 'paste')
}

start().catch(async error => {
  if (error.status === 401) { await disconnect(); location.reload(); return }
  show('loading', false)
  fail(error.message, true)
})
