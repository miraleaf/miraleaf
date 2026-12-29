import { initialLang, localize } from './i18n.js'
import { accountLink, pauseDocuments, releaseDocuments } from './document-connections.js'

let csrf = ''

export function setCsrf(token) { csrf = token || '' }

// 系统离线时，本机部署仍可通过回环地址登录、续期和同步文稿。
export function serverOffline() {
  return globalThis.navigator?.onLine === false && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
}

// 同源标签页只通知“登录已完成”。不广播账号、凭据或业务内容。
const sessionChannel = 'miraleaf.session.available'
export function notifySignedIn() {
  if (!globalThis.window?.BroadcastChannel) return
  const channel = new BroadcastChannel(sessionChannel)
  channel.postMessage('signed-in')
  channel.close()
}

export class ApiError extends Error {
  constructor(status, message, code) {
    // A shared URL may select a different language from the saved workspace preference.
    const language = globalThis.document?.documentElement.lang
    super(localize(message, language ? language.split('-')[0] : initialLang()))
    this.status = status
    this.code = code
  }
}

export async function api(method, url, body, { raw = false, headers = {}, signal, keepalive = false } = {}) {
  const rawBody = body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array || body instanceof FormData
  const response = await fetch(url, {
    method, signal, keepalive,
    credentials: 'same-origin',
    headers: {
      ...(csrf && method !== 'GET' ? { 'x-csrf-token': csrf } : {}),
      ...(body !== undefined && !rawBody ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : rawBody ? body : JSON.stringify(body),
  })
  if (raw) {
    if (!response.ok) throw new ApiError(response.status, (await response.json().catch(() => ({}))).error ?? response.statusText)
    return response
  }
  const type = response.headers.get('content-type') ?? ''
  const data = type.includes('json') ? await response.json() : await response.text()
  if (!response.ok) throw new ApiError(response.status, data?.error ?? String(data).slice(0, 200), data?.code)
  if (data?.csrf) setCsrf(data.csrf)
  return data
}

export const get = url => api('GET', url)
export const post = (url, body) => api('POST', url, body ?? {})
export const patch = (url, body) => api('PATCH', url, body)
export const put = (url, body) => api('PUT', url, body)
export const del = (url, body) => api('DELETE', url, body)

export function wsUrl(path) {
  return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${path}`
}

/** Project event stream with automatic reconnect. */
export function connectEvents(projectId, onEvent, windowId, userId) {
  // The desktop app says so, so the server knows a compile request can be answered.
  const params = new URLSearchParams({probe:'1'})
  if (typeof window !== 'undefined' && (window.miraleafDesktop ?? window.superleafDesktop)) params.set('client', 'desktop')
  if (windowId) params.set('window', windowId)
  return connectSocket(`/events/${projectId}${params.size ? '?' + params : ''}`, onEvent, projectId, userId)
}

/** One's own events, for the project list: `projects` when a project was joined, left, renamed or deleted anywhere. */
export function connectPersonEvents(onEvent) {
  const link = accountLink()
  const stop = connectSocket('/events/me', event => { link.event(event); onEvent(event) })
  return () => { stop(); link.close() }
}

// 用户事件只表示数据已变。恢复前台和重连也要回读，批量导入期间合并请求。
export function watchAccount(topics, refresh) {
  let timer
  let closed = false
  function schedule() {
    if (closed || document.hidden || timer) return
    timer = setTimeout(() => {
      timer = null
      if (!closed && !document.hidden) refresh()
    }, 160)
  }
  const disconnect = connectPersonEvents(({ type }) => {
    if (type === 'connected' || topics.includes(type)) schedule()
  })
  document.addEventListener('visibilitychange', schedule)
  return () => {
    closed = true
    clearTimeout(timer)
    disconnect()
    document.removeEventListener('visibilitychange', schedule)
  }
}

// HTTP 预检可读到 WebSocket 握手不提供的 Retry-After，支持秒数和 HTTP 日期。
function unavailable(response) {
  const value = response.headers.get('retry-after')
  const wait = value && (/^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now())
  const retryMs = Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600_000) : 0
  return Object.assign(new Error('Service unavailable'), { retryMs })
}

// 握手失败时浏览器只提供 1006。用只读请求区分失去权限和暂时断网。
async function socketAccess(projectId, userId) {
  const options = { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(6000) }
  const response = await fetch('/api/me', options)
  if (response.status === 401) return { reason: 'login' }
  if (!response.ok) throw unavailable(response)
  const session = await response.json()
  if (!session.user) return { reason: 'login' }
  if (userId && session.user.id !== userId) return { reason: 'changed' }
  if (projectId) {
    const project = await fetch(`/api/projects/${projectId}`, { ...options, method: 'HEAD' })
    if (project.status === 401) return { reason: 'login' }
    if ([403, 404].includes(project.status)) return { reason: 'revoked' }
    if (!project.ok) throw unavailable(project)
  }
  return { csrf: session.csrf }
}

// 电脑睡眠或切换网络后，浏览器可能仍把已经失效的连接标为 OPEN。
// 只在支持应答的服务上探测一个项目事件流，避免每个文件分别探测。
function projectWatch(socket, expire) {
  let supported = false, pending = false, timer, lastReply = 0
  const clear = () => {
    clearTimeout(timer)
    pending = false
  }
  const probe = () => {
    if (!supported || pending || globalThis.document?.hidden || serverOffline()) return
    clearTimeout(timer)
    pending = true
    const sent = Date.now()
    timer = setTimeout(() => {
      pending = false
      if (globalThis.document?.hidden) return
      // 定时器本身被挂起时给恢复后的网络一次完整的响应机会。
      if (Date.now() - sent > 15000) return probe()
      expire('probe')
    }, 10000)
    try { socket.send('probe') } catch { expire('probe') }
  }
  return {
    clear,
    wake(event) {
      if (!supported) return
      if (globalThis.document?.hidden) return clear()
      if (event.type === 'focus' && Date.now() - lastReply < 3000) return
      probe()
    },
    message(type) {
      if (type === 'probe-ready') supported = true
      if (!supported || (pending && type !== 'probe-ok')) return
      clear()
      lastReply = Date.now()
      if (!globalThis.document?.hidden) timer = setTimeout(probe, 60000)
    },
  }
}

function connectSocket(path, onEvent, projectId, userId) {
  let watch, handshake, offlineTimer, expireOffline
  let socket
  let retry
  let closed = false
  let interrupted = false
  let delay = 500
  let checking = false
  let accessIssue = null
  let notBefore = 0
  let verifyProject = false
  const schedule = (minimum = 0) => {
    if (closed || socket || (accessIssue && accessIssue !== 'unreachable')) return
    clearTimeout(retry)
    if (minimum) notBefore = Math.max(notBefore, Date.now() + minimum)
    if (serverOffline()) return
    const cap = globalThis.document?.hidden ? 60_000 : 20_000
    delay = Math.min(delay * 2, cap)
    const wait = Math.max(notBefore - Date.now(), delay * (0.8 + Math.random() * 0.2))
    retry = setTimeout(reconnect, wait)
  }
  const pause = reason => {
    if (closed) return
    accessIssue = reason
    interrupted = true
    if (projectId) pauseDocuments(projectId)
    onEvent({ type: 'disconnected', access: reason, resume: reconnect })
  }
  // 整个项目只做一次探测。先核对原账号，再恢复事件流和各文档的协作连接。
  const reconnect = async () => {
    if (closed || checking || socket) return
    clearTimeout(retry)
    if (serverOffline()) return
    if (Date.now() < notBefore) {
      retry = setTimeout(reconnect, notBefore - Date.now())
      return
    }
    checking = true
    try {
      if (userId || verifyProject || accessIssue) {
        const check = await socketAccess(verifyProject || accessIssue ? projectId : null, userId)
        if (closed || serverOffline()) return
        if (check.reason) return pause(check.reason)
        if (userId) setCsrf(check.csrf)
      }
      verifyProject = false
      accessIssue = null
      open()
    } catch (error) {
      if (closed) return
      if (accessIssue) {
        const retryAccess = userId && ['verify','unreachable'].includes(accessIssue)
        if (accessIssue !== 'unreachable') pause('unreachable')
        if (retryAccess) schedule(error.retryMs)
        else notBefore = Date.now() + (error.retryMs || 0)
      } else schedule(error.retryMs)
    }
    finally { checking = false }
  }
  const wake = event => {
    if (!serverOffline()) clearTimeout(offlineTimer)
    if (closed || checking) return
    if (socket) return watch?.wake(event)
    if (!interrupted || (globalThis.document?.hidden && event.type !== 'online')) return
    if (accessIssue === 'revoked' || (accessIssue && !userId)) return
    delay = 500
    void reconnect()
  }
  const offline = () => {
    if (closed || !serverOffline()) return
    // 切换 Wi-Fi 时先撤掉旧探测，不让过期计时器误判。持续离线则统一暂停项目和文稿，
    // 即使浏览器一直没有发出 close，也能在联网后先核对账号再恢复 Yjs 同步。
    watch?.clear()
    clearTimeout(retry)
    clearTimeout(offlineTimer)
    offlineTimer = setTimeout(() => {
      if (closed || !serverOffline()) return
      if (socket) expireOffline()
      else if (projectId) pauseDocuments(projectId)
    }, 3000)
  }
  const open = () => {
    if (closed) return
    let opened = false
    let restartAnnounced = false
    let connectedAt
    const current = socket = new WebSocket(wsUrl(path))
    const expire = cause => {
      if (closed || socket !== current) return
      // 不依赖失效 TCP 连接的 close 回调，后续迟到事件由实例检查挡住。
      disconnect({code:1006}, cause)
      current.close()
    }
    expireOffline = () => expire('offline')
    if (projectId) handshake = setTimeout(() => expire('handshake'), 20000)
    current.onopen = () => {
      if (closed || socket !== current) return
      clearTimeout(handshake)
      if (projectId) watch = projectWatch(current, expire)
      opened = true
      connectedAt = Date.now()
      if (projectId) releaseDocuments(projectId, true)
      delay = 500
      notBefore = 0
      interrupted = false
      onEvent({ type: 'connected' })
    }
    current.onmessage = message => {
      if (closed || socket !== current) return
      try {
        const event = JSON.parse(message.data)
        if (projectId && event.type === 'service-restart') {
          restartAnnounced = true
          return
        }
        watch?.message(event.type)
        if (event.type !== 'probe-ready' && event.type !== 'probe-ok') onEvent(event)
      } catch {}
    }
    const disconnect = (event, timeout) => {
      // 主动离开或切换项目不算掉线，连续重试只报告一次中断。
      if (closed || socket !== current) return
      clearTimeout(handshake)
      watch?.clear()
      watch = null
      socket = null
      const code = restartAnnounced && [1005,1006].includes(event?.code) ? 1012 : event?.code
      // 睡眠唤醒后的探测超时意味着 OPEN 标志可能已失真。先保留本地编辑，核对身份后重新同步。
      if (projectId) pauseDocuments(projectId, !timeout && !serverOffline() && code !== 4403 && !!userId && !accessIssue)
      verifyProject = code === 4403 || (!opened && code === 1006)
      if (code === 4403) {
        pause('verify')
        if (userId) return reconnect()
        return
      }
      if (!interrupted) {
        interrupted = true
        const restart = code === 1012
        // 1006 只能证明连接异常结束。不要把它直接归因于断网或服务重启。
        const cause = restart ? 'restart' : code === 1013 ? 'busy' : code === 1011 ? 'server' :
          serverOffline() ? 'offline' : !opened ? 'handshake' : timeout === 'probe' ? 'probe' :
          [1000,1001].includes(code) ? 'closed' : 'transport'
        const lifetime = opened ? Math.min(604800000,Math.max(0,Date.now()-connectedAt)) : 0
        onEvent({ type:'disconnected', restart, link:{cause,lifetime,hidden:!!globalThis.document?.hidden} })
      }
      // 1012 服务重启，1013 服务繁忙。用随机间隔错开批量重连。
      schedule(code === 1012 ? 1200 + Math.random() * 700 : code === 1013 ? 5000 + Math.random() * 1500 : 0)
    }
    current.onclose = event => disconnect(event)
  }
  globalThis.window?.addEventListener('pageshow', wake)
  globalThis.window?.addEventListener('online', wake)
  globalThis.window?.addEventListener('offline', offline)
  globalThis.window?.addEventListener('focus', wake)
  globalThis.document?.addEventListener('visibilitychange', wake)
  const channel = userId && globalThis.window?.BroadcastChannel ? new BroadcastChannel(sessionChannel) : null
  if (channel) channel.onmessage = ({ data }) => {
    if (data === 'signed-in' && accessIssue && accessIssue !== 'revoked') void reconnect()
  }
  open()
  return () => {
    closed = true
    channel?.close()
    globalThis.window?.removeEventListener('pageshow', wake)
    globalThis.window?.removeEventListener('online', wake)
    globalThis.window?.removeEventListener('offline', offline)
    globalThis.window?.removeEventListener('focus', wake)
    globalThis.document?.removeEventListener('visibilitychange', wake)
    clearTimeout(retry)
    clearTimeout(offlineTimer)
    clearTimeout(handshake)
    watch?.clear()
    socket?.close()
    if (projectId) releaseDocuments(projectId, false)
  }
}

/** A count of AI tokens in thousands: 2,500k, 24k, 4.7k (one decimal below ten thousand), 0. */
export function kTokens(value) {
  const count = Number(value) || 0
  if (!count) return '0'
  return `${Intl.NumberFormat(undefined, { maximumFractionDigits: count < 10_000 ? 1 : 0 }).format(count / 1000)}k`
}

export function relativeTime(iso, lang) {
  if (!iso) return ''
  const seconds = (Date.now() - Date.parse(iso)) / 1000
  const format = new Intl.RelativeTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', { numeric: 'auto' })
  if (seconds < 60) return format.format(-Math.round(seconds), 'second')
  if (seconds < 3600) return format.format(-Math.round(seconds / 60), 'minute')
  if (seconds < 86400) return format.format(-Math.round(seconds / 3600), 'hour')
  if (seconds < 86400 * 30) return format.format(-Math.round(seconds / 86400), 'day')
  return new Date(iso).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en')
}
