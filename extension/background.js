// Packaged as a classic worker (Safari and Chromium). All listeners register synchronously.
import { linkItem, readPage, saveItem, selectionItem } from './clip.js'
import { libraryUrl, settings, t } from './popup-lib.js'
import { webUrl } from '../shared/capture.js'

const ext = globalThis.browser ?? globalThis.chrome
const commands = { page: ['page'], selection: ['selection'], link: ['link'], image: ['image'], media: ['video', 'audio'] }
const prefix = 'miraleaf-save-'
const patterns = ['http://*/*', 'https://*/*']

function menuTitle(action, name) {
  return t('menu_' + action) + (name ? ' · ' + name.replaceAll('%s', '％s').slice(0, 40) : '')
}
ext.runtime.onInstalled.addListener(async () => {
  const { collectionName } = await settings()
  await ext.contextMenus.removeAll()
  for (const [action, contexts] of Object.entries(commands)) {
    ext.contextMenus.create({ id: prefix + action, contexts, title: menuTitle(action, collectionName),
      documentUrlPatterns: patterns, ...(['link', 'image'].includes(action) ? { targetUrlPatterns: patterns } : {}) })
  }
})
ext.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.collectionName) return
  for (const action of Object.keys(commands)) {
    ext.contextMenus.update(prefix + action, { title: menuTitle(action, changes.collectionName.newValue) })
  }
})

async function menuItem(action, info, tab) {
  const page = info.frameUrl || info.pageUrl || tab.url
  const target = { tabId: tab.id, frameIds: [info.frameId ?? 0] }
  if (action === 'link' || action === 'image') {
    const url = action === 'link' ? info.linkUrl : info.srcUrl
    if (!webUrl(url)) return null
    let title = action === 'link' ? info.linkText || info.selectionText : ''
    if (!title) {
      try {
        const [entry] = await ext.scripting.executeScript({ target, args: [action, url], func: (kind, href) => {
          const node = [...(kind === 'link' ? document.links : document.images)].find(el => (el.href || el.currentSrc || el.src) === href)
          return (node?.innerText || node?.alt || node?.title || node?.getAttribute('aria-label') || '').trim().slice(0, 300)
        } })
        title = entry?.result
      } catch { /* Link-only saves also work in an inaccessible frame. */ }
    }
    if (action === 'link') return linkItem(url, title)
    return { kind: 'web', url, images: [url], title: (title || tab.title || '').slice(0, 500), quotedUrl: webUrl(page) ?? undefined, capturedAt: new Date().toISOString() }
  }
  const { item } = await readPage(tab, info.frameId, page)
  if (!item) return null
  if (action === 'selection') return selectionItem(item, info.selectionText)
  // Video/audio players often expose a temporary blob or signed stream. Keep their stable watch page.
  return item
}

// The badge is invisible when the extension is not pinned. Show short, generic feedback
// in an isolated shadow tree. Neither library names nor account details enter the page.
function showFeedback(message, action, pageUrl) {
  if (pageUrl !== location.href || !document.body) return
  globalThis.miraleafFeedback?.remove()
  const host = document.createElement('div')
  globalThis.miraleafFeedback = host
  host.style.cssText = 'all:initial!important;position:fixed!important;bottom:20px!important;right:20px!important;z-index:2147483647!important'
  const shadow = host.attachShadow({ mode: 'closed' })
  const line = document.createElement('div')
  line.setAttribute('role', 'status')
  line.style.cssText = 'display:flex;align-items:center;gap:16px;font:500 14px/1.5 system-ui,sans-serif;color:white;background:#202842;border-radius:12px;padding:12px 16px;box-shadow:0 4px 18px #18213730;max-width:80vw'
  line.textContent = message
  const button = document.createElement('button')
  button.style.cssText = 'all:revert;font:600 13px system-ui,sans-serif;background:none;color:#c9d3ff;border:0;cursor:pointer;padding:3px;white-space:nowrap'
  button.textContent = action || '×'
  button.onclick = event => {
    if (!event.isTrusted) return
    if (action) (globalThis.browser ?? globalThis.chrome).runtime.sendMessage({ type: 'viewClip' })
    host.remove()
  }
  line.append(button)
  shadow.append(line)
  document.body.append(host)
  setTimeout(() => host.remove(), 4500)
}

const latest = new Map()
function badge(tabId, text, color, title) {
  // The tab may close or navigate before the server answers.
  Promise.all([
    ext.action.setBadgeBackgroundColor?.({ color, tabId }), ext.action.setBadgeText({ text, tabId }),
    ext.action.setTitle?.({ title, tabId }),
  ]).catch(() => {})
}

async function feedback(tabId, job, pageUrl) {
  const request = {}
  latest.set(tabId, request)
  badge(tabId, '…', '#454da5', t('saving'))
  let result, connection
  try {
    connection = await settings()
    if (!connection.token || !connection.server) throw new Error(t('connectTitle'))
    result = await job(connection)
  } catch (error) {
    result = { error: error.message, status: error.status }
  }
  const active = await settings()
  if (latest.get(tabId) !== request) return result
  if (connection?.token && active.token !== connection.token) {
    latest.delete(tabId)
    badge(tabId, '', '#454da5', t('actionTitle'))
    return { error: t('notConnected') }
  }
  const message = result.error || (result.failed?.length ? t('partial') : t('saved'))
  const ok = !result.error && !result.failed?.length
  badge(tabId, ok ? '✓' : '!', ok ? '#19704c' : '#b23a2e', 'Miraleaf · ' + message)
  if (pageUrl && ext.scripting) {
    if (ok) request.url = libraryUrl(connection.server, result.collectionId, result.id)
    const notice = !ok ? t('menuFailure') : result.created ? t('menuSaved') : t('menuUpdated')
    ext.scripting.executeScript({ target: { tabId }, func: showFeedback, args: [notice, ok ? t('item') : '', pageUrl] }).catch(() => {})
  }
  // A receipt, never the selected text, URL or a token. Session storage is cleared by the browser.
  const { failed, title, ...receipt } = result
  if (failed?.length) receipt.error = t('partial') + ' · ' + failed.length
  await ext.storage.session?.set({ lastClip: { ...receipt, message, tabId, at: Date.now() } }).catch(() => {})
  setTimeout(() => {
    if (latest.get(tabId) !== request) return
    latest.delete(tabId)
    badge(tabId, '', '#454da5', t('actionTitle'))
  }, ok ? 5500 : 9000)
  return result
}

ext.contextMenus.onClicked.addListener((info, tab) => {
  const action = String(info.menuItemId).slice(prefix.length)
  if (!tab || info.menuItemId !== prefix + action || !Object.hasOwn(commands, action)) return
  return feedback(tab.id, async connection => {
    const item = await menuItem(action, info, tab)
    if (!item) throw new Error(t('unsupported'))
    return saveOne(connection, connection.collectionId, item)
  }, info.pageUrl || tab.url)
})

async function saveOne(connection, collectionId, item, metadata) {
  const result = await saveItem(connection, collectionId, item, metadata)
  return { id: result.item.id, collectionId: result.item.collectionId, created: result.created, title: result.item.title }
}

// Closing the toolbar should not cancel subsequent entries in a batch. Only our popup can enqueue one.
ext.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === 'viewClip') {
    const url = latest.get(sender.tab?.id)?.url
    if (url) ext.tabs.create({ url })
    respond()
    return
  }
  if (message.type !== 'saveBatch' || sender.url?.split('?')[0] !== ext.runtime.getURL('popup.html')) return
  feedback(message.tabId, async connection => {
    const { collectionId, items } = message
    if (items.length === 1) return saveOne(connection, collectionId, items[0], message.metadata)
    const failed = []
    let count = 0
    for (const [index, item] of items.entries()) {
      try {
        await saveItem(connection, collectionId, item)
        count++
      } catch (error) {
        if (error.status === 401) throw error
        failed.push({ index, message: error.message })
        // Stop on a connection or collection failure. Keep successes out of the retry list.
        if ([0, 403, 404, 429].includes(error.status)) {
          for (let i = index + 1; i < items.length; i++) failed.push({ index: i, message: t('pending') })
          break
        }
      }
    }
    return { count, failed, collectionId }
  }).then(respond)
  return true
})
