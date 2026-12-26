import { initialLang, localize } from './i18n.js'

let csrf = ''

export function setCsrf(token) { csrf = token || '' }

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
  const isBlob = body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array
  const response = await fetch(url, {
    method, signal, keepalive,
    credentials: 'same-origin',
    headers: {
      ...(csrf && method !== 'GET' ? { 'x-csrf-token': csrf } : {}),
      ...(body !== undefined && !isBlob ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isBlob ? body : JSON.stringify(body),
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
export function connectEvents(projectId, onEvent, windowId) {
  // The desktop app says so, so the server knows a compile request can be answered.
  const params = new URLSearchParams()
  if (typeof window !== 'undefined' && (window.miraleafDesktop ?? window.superleafDesktop)) params.set('client', 'desktop')
  if (windowId) params.set('window', windowId)
  return connectSocket(`/events/${projectId}${params.size ? '?' + params : ''}`, onEvent)
}

/** One's own events, for the project list: `projects` when a project was joined, left, renamed or deleted anywhere. */
export const connectPersonEvents = onEvent => connectSocket('/events/me', onEvent)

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

function connectSocket(path, onEvent) {
  let socket
  let closed = false
  let delay = 500
  const open = () => {
    if (closed) return
    socket = new WebSocket(wsUrl(path))
    socket.onopen = () => { delay = 500; onEvent({ type: 'connected' }) }
    socket.onmessage = message => { try { onEvent(JSON.parse(message.data)) } catch {} }
    socket.onclose = () => {
      onEvent({ type: 'disconnected' })
      if (!closed) setTimeout(open, delay = Math.min(delay * 2, 10_000))
    }
  }
  open()
  return () => { closed = true; socket?.close() }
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
