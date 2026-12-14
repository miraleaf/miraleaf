// Shared by the popup and the connect page: settings, API calls, strings.
const ext = globalThis.browser ?? globalThis.chrome

export const DEFAULT_SERVER = 'https://miraleaf.lunemira.com'

export async function settings() {
  return (await ext.storage.local.get(['server', 'token', 'user', 'collectionId', 'collectionName'])) ?? {}
}
export async function connect({ server, token, user }) {
  await disconnect()
  await ext.storage.local.set({ server: server.replace(/\/+$/, ''), token, user })
}
export async function disconnect() {
  await ext.storage.local.remove(['token', 'user', 'collectionId', 'collectionName', PENDING])
  await ext.storage.session?.remove('lastClip')
}

/*
 * connected.html can be opened by any web page (it is web-accessible, so that the server can send the person there),
 * so it takes a token only for a connection this clipper started: the popup keeps a random state and the server it
 * sent the person to; the server's page hands the state back with the token. Good for half an hour, used once.
 */
const PENDING = 'pendingConnect'
export async function startConnect(server) {
  const state = globalThis.crypto.randomUUID()
  await ext.storage.local.set({ [PENDING]: { server, state, at: Date.now() } })
  return state
}
export async function claimConnect({ server, state }) {
  const pending = (await ext.storage.local.get(PENDING))?.[PENDING]
  if (!pending || !state || pending.state !== state || pending.server !== server || !(Date.now() - pending.at < 30 * 60_000)) return false
  await ext.storage.local.remove(PENDING)
  return true
}
export const remember = values => ext.storage.local.set(values)

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export async function api(method, path, body, connection) {
  const { server, token } = connection ?? await settings()
  if (!server || !token) throw new ApiError(401, 'not connected')
  let response
  try {
    response = await fetch(server + path, {
      method, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch (error) {
    throw new ApiError(0, `${t('unreachable')} (${new URL(server).host})`)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, localize(data?.error ?? response.statusText))
  if (!data) throw new ApiError(0, t('unreachable'))
  return data
}

export const libraryUrl = (server, id, item) => server + '/library?' + new URLSearchParams({ c: id, ...(item ? { item } : {}) })

const zh = /^zh/i.test(ext?.i18n?.getUILanguage?.() || navigator.language)
/** Server messages come as "中文 / English". */
export function localize(message) {
  const text = String(message ?? '')
  const index = text.indexOf(' / ')
  if (index < 0) return text
  return zh ? text.slice(0, index) : text.slice(index + 3)
}

const strings = {
  connectTitle: ['连接 Miraleaf', 'Connect to Miraleaf'],
  connectBody: ['收藏网页和选段，或从页面中批量选取链接。只在你操作时读取页面，PDF 和媒体文件留在原处。', 'Save a page, a passage or several links at once. The clipper reads a page only when you use it. PDFs and media stay at the source.'],
  actionTitle: ['收藏到 Miraleaf', 'Save to Miraleaf'],
  menuFailure: ['未收藏，请点 Miraleaf 插件查看', 'Not saved. Open Miraleaf Clipper for details.'],
  menuSaved: ['已收藏到 Miraleaf', 'Saved to Miraleaf'],
  menuUpdated: ['已更新 Miraleaf 条目', 'Updated in Miraleaf'],
  menu_page: ['收藏此页到 Miraleaf', 'Save page to Miraleaf'],
  menu_link: ['收藏链接到 Miraleaf', 'Save link to Miraleaf'],
  menu_selection: ['摘录选中文字到 Miraleaf', 'Save selection to Miraleaf'],
  menu_image: ['收藏图片和来源到 Miraleaf', 'Save image and source to Miraleaf'],
  menu_media: ['收藏播放页到 Miraleaf', 'Save media page to Miraleaf'],
  page: ['当前页', 'Page'], links: ['页面链接', 'Links'], paste: ['粘贴', 'Paste'],
  pasteHint: ['粘贴分享文案、链接、DOI、arXiv、ISBN 或笔记。批量收藏时每行一条链接或编号。', 'Paste share text, a URL, DOI, arXiv ID, ISBN or note. For a list, put one link or ID per line.'],
  emptySelection: ['请重新选中文字', 'Select the passage again'],
  scope: ['收藏内容', 'What to save'],
  includeQuote: ['仅选段和出处', 'Selection only'],
  includePage: ['含页面摘录', 'With excerpt'],
  metadata: ['仅来源信息', 'Metadata only'],
  selectionLimit: ['选段过长，请选取不超过 20,000 个字符。', 'Select up to 20,000 characters.'],
  preview: ['预览正文摘录', 'Preview excerpt'],
  filter: ['按标题或网址筛选', 'Filter by title or URL'],
  noLinks: ['没有可收藏的链接，可以切换到粘贴。', 'No links here. Try Paste.'],
  all: ['选择筛选结果', 'Select visible'], clear: ['取消选择', 'Clear'],
  unsupported: ['此页不允许读取，可以手动粘贴。', 'This page is unavailable. Use Paste instead.'],
  invalid: ['请检查链接，仅支持有效的 HTTP 或 HTTPS 地址。', 'Check the link. Use a valid HTTP or HTTPS address.'],
  shared: ['此文献集的成员可见', 'Visible to collection members'],
  destination: ['同时用于右键收藏', 'Also used for right-click saves'],
  tagsHint: ['用逗号分隔', 'Separate with commas'],
  noteHint: ['记下收藏原因…', 'Why is this useful?'],
  authorsHint: ['作者之间用分号分隔', 'Separate authors with semicolons'],
  retry: ['重试', 'Retry'], again: ['继续收藏', 'Save more'],
  last: ['刚刚收藏', 'Recently saved'], item: ['查看条目', 'View item'],
  partial: ['部分条目未保存', 'Some items were not saved'],
  pending: ['等待重试', 'Waiting to retry'],
  noteLimit: ['笔记过长，请将正文和附注合计控制在 20,000 个字符内。', 'Keep the note and its comments within 20,000 characters.'],
  failed: ['未保存', 'Failed'], kind: ['类型', 'Type'],
  count: ['已选 {n} 项', '{n} selected'], many: ['收藏 {n} 项', 'Save {n} items'],
  complete: ['已收藏 {n} 项', 'Saved {n} items'],
  tagsLimit: ['最多 40 个标签，每个不超过 60 个字符', 'Use up to 40 tags of 60 characters each'],
  server: ['服务器', 'Server'],
  connect: ['登录并连接', 'Sign in and connect'],
  permission: ['需要允许插件访问这个服务器', 'The clipper needs permission to reach this server'],
  connectedTitle: ['已连接', 'Connected'],
  connectedBody: ['插件已以 {user} 的身份连接到 {server}。现在可以关闭这个页面，在任意网页点插件按钮收藏。', 'The clipper is connected to {server} as {user}. Close this tab and click the clipper on any page to save it.'],
  notConnected: ['没有收到连接信息，请从插件里重新连接。', 'No connection details arrived; connect again from the clipper.'],
  reading: ['读取页面…', 'Reading the page…'],
  title: ['标题', 'Title'],
  authors: ['作者', 'Authors'],
  tags: ['标签', 'Tags'],
  note: ['笔记', 'Note'],
  collection: ['保存到', 'Save to'],
  personal: ['我的文献库', 'My library'],
  save: ['收藏', 'Save'],
  saving: ['保存中…', 'Saving…'],
  saved: ['已收藏', 'Saved'],
  updated: ['已合并到原条目', 'Existing item updated'],
  open: ['打开文献库', 'Open library'],
  disconnect: ['断开', 'Disconnect'],
  unreachable: ['无法连接服务器', 'Cannot reach the server'],
  pdfLocal: ['仅保存 PDF 链接，文件不上传', 'Only the PDF link is saved'],
  restricted: ['这个页面不能读取，只保存链接和标题', 'This page cannot be read; only its link and title are saved'],
  kind_paper: ['论文', 'Paper'], kind_blog: ['博客', 'Blog'], kind_post: ['帖子', 'Post'], kind_web: ['网页', 'Page'], kind_note: ['笔记', 'Note'],
}
export const t = key => strings[key]?.[zh ? 0 : 1] ?? key
