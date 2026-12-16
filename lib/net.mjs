import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'

/**
 * Outbound requests of the server's own lookups (arXiv, Crossref, PubMed,
 * Open Library …) through the proxy the environment names. Node's `fetch`
 * ignores HTTPS_PROXY / HTTP_PROXY unless it was started with
 * NODE_USE_ENV_PROXY=1 (Node 24 and later); a server behind a proxy — a
 * university network, or a country some of those services cannot be reached
 * from — would otherwise fail every lookup without saying why.
 *
 * Only what those lookups need: an http:// proxy, GET and POST, redirects,
 * a timeout signal. NO_PROXY is honoured. A SOCKS proxy (ALL_PROXY) is not.
 */

const pick = (env, ...names) => names.map(name => env[name] ?? env[name.toLowerCase()]).find(Boolean) ?? ''

/** Whether NO_PROXY exempts a host: exact names, `.suffix` / `*.suffix`, `*`. */
export function bypassed(host, noProxy) {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '')
  // This computer itself is never reached through a proxy.
  if (name === 'localhost' || name === '::1' || /^127\./.test(name)) return true
  return String(noProxy ?? '').split(/[\s,]+/).filter(Boolean).some(entry => {
    const rule = entry.toLowerCase().replace(/:\d+$/, '').replace(/^\*/, '')
    return rule === '' || name === rule.replace(/^\./, '') || name.endsWith(rule.startsWith('.') ? rule : `.${rule}`)
  })
}

/** The proxy a URL goes through under `env`, as a URL, or null. */
export function proxyFor(target, env = process.env) {
  const url = new URL(target)
  if (bypassed(url.hostname, pick(env, 'NO_PROXY'))) return null
  const value = url.protocol === 'https:' ? pick(env, 'HTTPS_PROXY') : pick(env, 'HTTP_PROXY')
  if (!value) return null
  try {
    const proxy = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`)
    return proxy.protocol === 'http:' ? proxy : null
  } catch { return null }
}

const authorization = proxy => proxy.username ? { 'proxy-authorization': `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}` } : {}

/** An agent whose connections to an https host are tunnels through an http proxy (CONNECT). */
class TunnelAgent extends https.Agent {
  constructor(proxy) { super({ keepAlive: false }); this.proxy = proxy }
  createConnection(options, callback) {
    const authority = `${options.host}:${options.port || 443}`
    const request = http.request({ host: this.proxy.hostname, port: this.proxy.port || 80, method: 'CONNECT', path: authority, headers: { host: authority, ...authorization(this.proxy) } })
    request.once('connect', (response, socket) => {
      if (response.statusCode !== 200) { socket.destroy(); callback(new Error(`proxy refused the connection (${response.statusCode})`)); return }
      callback(null, tls.connect({ socket, servername: options.servername || options.host }))
    })
    request.once('error', callback)
    request.end()
  }
}

function send(target, proxy, { method = 'GET', headers = {}, body, signal, redirect } = {}, hops, env) {
  return new Promise((resolve, reject) => {
    const url = new URL(target)
    const secure = url.protocol === 'https:'
    const fields = Object.fromEntries(Object.entries(headers instanceof Headers ? Object.fromEntries(headers) : headers).map(([name, value]) => [name.toLowerCase(), value]))
    const options = secure
      ? { agent: new TunnelAgent(proxy), host: url.hostname, port: url.port || 443, path: url.pathname + url.search, method, headers: fields }
      // A plain http request is handed to the proxy whole.
      : { host: proxy.hostname, port: proxy.port || 80, path: url.href, method, headers: { ...fields, host: url.host, ...authorization(proxy) } }
    const request = (secure ? https : http).request(options, response => {
      const status = response.statusCode ?? 0
      const location = response.headers.location
      if ([301, 302, 303, 307, 308].includes(status) && location && hops < 8) {
        response.resume()
        if (redirect === 'error') return reject(new Error('Unexpected redirect'))
        const next = new URL(location, url).href
        const again = status === 303 || (status !== 307 && status !== 308 && method !== 'GET' && method !== 'HEAD') ? { method: 'GET', headers, signal } : { method, headers, body, signal }
        resolve(outbound(next, again, hops + 1, env))
        return
      }
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('error', reject)
      response.on('end', () => {
        const out = new Headers()
        for (const [name, value] of Object.entries(response.headers)) for (const one of [].concat(value ?? [])) out.append(name, one)
        const bytes = Buffer.concat(chunks)
        resolve(new Response([204, 205, 304].includes(status) || method === 'HEAD' ? null : bytes, { status, statusText: response.statusMessage ?? '', headers: out }))
      })
    })
    request.on('error', reject)
    if (signal) {
      const abort = () => request.destroy(signal.reason ?? new DOMException('This operation was aborted', 'AbortError'))
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    }
    request.end(body ?? undefined)
  })
}

function outbound(target, init = {}, hops = 0, env = process.env) {
  const proxy = proxyFor(target, env)
  return proxy ? send(target, proxy, init, hops, env) : globalThis.fetch(target, init)
}

/**
 * `fetch` for the server's lookups. With no proxy in the environment, or
 * when Node itself already honours it, this is the global `fetch`.
 */
export function outboundFetch(env = process.env) {
  if (!pick(env, 'HTTPS_PROXY') && !pick(env, 'HTTP_PROXY')) return globalThis.fetch
  if (env.NODE_USE_ENV_PROXY === '1' && Number(process.versions.node.split('.')[0]) >= 24) return globalThis.fetch
  return (target, init) => outbound(String(target), init, 0, env)
}
