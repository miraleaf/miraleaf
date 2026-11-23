// Shared by the popup and the connect page: settings, API calls, strings.
const ext = globalThis.browser ?? globalThis.chrome

export const DEFAULT_SERVER = 'https://miraleaf.lunemira.com'

export async function settings() {
  return (await ext.storage.local.get(['server', 'token', 'user', 'collectionId'])) ?? {}
}
export const connect = ({ server, token, user }) => ext.storage.local.set({ server: server.replace(/\/+$/, ''), token, user })
export const disconnect = () => ext.storage.local.remove(['token', 'user', 'collectionId'])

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

export async function api(method, path, body) {
  const { server, token } = await settings()
  if (!server || !token) throw new ApiError(401, 'not connected')
  let response
  try {
    response = await fetch(server + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch (error) {
    throw new ApiError(0, `${t('unreachable')} (${new URL(server).host})`)
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(response.status, localize(data.error ?? response.statusText))
  return data
}

const zh = /^zh/i.test(navigator.language)
/** Server messages come as "中文 / English". */
export function localize(message) {
  const text = String(message ?? '')
  const index = text.indexOf(' / ')
  if (index < 0) return text
  return zh ? text.slice(0, index) : text.slice(index + 3)
}

const strings = {
  connectTitle: ['连接 Miraleaf', 'Connect to Miraleaf'],
  connectBody: ['收藏的论文、博客和帖子会保存到你在 Miraleaf 上的文献库。PDF 不上传，只记录来源。', 'Saved papers, posts and pages go to your Miraleaf library. PDFs are not uploaded; only where they come from.'],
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
  updated: ['已在文献库中，已合并更新', 'Already in the library — updated'],
  open: ['打开文献库', 'Open library'],
  disconnect: ['断开', 'Disconnect'],
  unreachable: ['无法连接服务器', 'Cannot reach the server'],
  quote: ['选中的文字', 'Selected text'],
  pdfLocal: ['PDF 链接已记录，桌面端会下载到本机', 'PDF link recorded; the desktop app downloads it locally'],
  restricted: ['这个页面不能读取，只保存链接和标题', 'This page cannot be read; only its link and title are saved'],
  kind_paper: ['论文', 'Paper'], kind_blog: ['博客', 'Blog'], kind_post: ['帖子', 'Post'], kind_web: ['网页', 'Page'], kind_note: ['笔记', 'Note'],
}
export const t = key => strings[key]?.[zh ? 0 : 1] ?? key
