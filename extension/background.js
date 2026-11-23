// Right-click a link → "Save link to Miraleaf". A classic (non-module) worker so Safari runs it too:
// the server parses the link (arXiv ids and DOIs get their metadata there).
const ext = globalThis.browser ?? globalThis.chrome
const zh = /^zh/i.test(navigator.language)

ext.runtime.onInstalled.addListener(() => {
  ext.contextMenus.create({ id: 'miraleaf-save-link', title: zh ? '收藏链接到 Miraleaf' : 'Save link to Miraleaf', contexts: ['link'] })
})

ext.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'miraleaf-save-link' || !info.linkUrl) return
  const badge = (text, color) => { ext.action.setBadgeBackgroundColor?.({ color }); ext.action.setBadgeText({ text, tabId: tab?.id }) }
  try {
    const { server, token } = await ext.storage.local.get(['server', 'token'])
    if (!server || !token) throw new Error('not connected')
    const response = await fetch(`${server}/api/library/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: `${info.linkUrl} ${info.selectionText ?? ''}`.trim() }),
    })
    if (!response.ok) throw new Error(String(response.status))
    badge('✓', '#1f7a3d')
  } catch {
    badge('!', '#b23a2e')
  }
  setTimeout(() => ext.action.setBadgeText({ text: '', tabId: tab?.id }), 2500)
})
