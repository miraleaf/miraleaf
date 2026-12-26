import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

/**
 * The desktop sync and Zotero MCP import use the same pacing rules for
 * each WebDAV provider.
 *
 * 坚果云 (jianguoyun.com) answers `503 BlockedTemporarily — Too many requests
 * are received recently` and refuses the account for a while — users report
 * up to hours — once a client has made too many requests too fast. It does not
 * publish the limit (third parties cite 1500 per 30 minutes); a block here came
 * after about 300 requests in 30 minutes, three at a time. So, for 坚果云:
 * one request at a time, at least 3 s apart, at most 500 per 30 minutes, and
 * after a block nothing for 30 minutes (doubling while it persists). Retrying
 * into a block would only prolong it. A 403 TrafficRateExhausted (the account's
 * download allowance is used up) stops downloads for 6 hours.
 *
 * Other servers: up to 4 at once, no pacing; a 429 or 503 is retried after
 * Retry-After (or 5, 15, 45 s).
 *
 * The state (recent request times, a block) is kept in a file, so restarting
 * the app does not start the budget over.
 */

const MINUTE = 60_000
export const RULES = {
  // 403 TrafficRateExhausted: the account's download allowance is used up (the free plan's is small); nothing will download until it refills.
  jianguoyun: { concurrency: 1, interval: 3000, window: 30 * MINUTE, budget: 500, blockOn: [429, 503], cooldown: 30 * MINUTE, quota: { status: 403, body: /TrafficRateExhausted/, cooldown: 6 * 60 * MINUTE } },
  default: { concurrency: 4, interval: 0, window: 0, budget: Infinity, blockOn: [], cooldown: 0, retryOn: [429, 503], retries: 3, backoff: 5000 },
}
export const ruleFor = host => (/(^|\.)jianguoyun\.com$/i.test(host) ? RULES.jianguoyun : RULES.default)

export class WebdavBusyError extends Error {
  constructor(host, until, reason = 'requests') {
    const time = new Date(until).toTimeString().slice(0, 5)
    super(reason === 'traffic'
      ? `WebDAV: ${host}'s download allowance for this account is used up; Miraleaf tries again after ${time} / 网盘本账号的下载流量已用完，${time} 后再试`
      : `WebDAV: ${host} is limiting requests; Miraleaf waits until ${time} / 服务器限流，${time} 后再继续`)
    this.reason = reason
    this.busy = true
    this.until = until
  }
}

export function createWebdavLimiter({ file = null, now = Date.now, sleep = (ms, signal) => delay(ms, undefined, { signal }), rules = ruleFor } = {}) {
  const hosts = new Map() // host → { recent: [times], blockedUntil, strikes, active, queue: [], last }
  let loaded = null
  let saveTimer = null

  async function load() {
    if (!file) return
    try {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'))
      for (const [host, value] of Object.entries(saved)) hosts.set(host, { recent: value.recent ?? [], blockedUntil: value.blockedUntil ?? 0, strikes: value.strikes ?? 0, reason: value.reason ?? 'requests', active: 0, queue: [], last: 0 })
    } catch { /* first run */ }
  }
  const ready = () => (loaded ??= load())

  function save() {
    if (!file || saveTimer) return
    saveTimer = setTimeout(async () => {
      saveTimer = null
      const out = Object.fromEntries([...hosts].map(([host, value]) => [host, { recent: value.recent, blockedUntil: value.blockedUntil, strikes: value.strikes, reason: value.reason }]))
      await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => {})
      await fs.writeFile(`${file}.tmp`, JSON.stringify(out)).then(() => fs.rename(`${file}.tmp`, file)).catch(() => {})
    }, 1000)
    saveTimer.unref?.()
  }

  const state = host => {
    if (!hosts.has(host)) hosts.set(host, { recent: [], blockedUntil: 0, strikes: 0, reason: 'requests', active: 0, queue: [], last: 0 })
    return hosts.get(host)
  }

  /** Wait for a free slot, then for the pacing and the window budget; throws while the server is blocking us. */
  async function acquire(host, rule, signal) {
    const entry = state(host)
    if (entry.active >= rule.concurrency) await new Promise(resolve => entry.queue.push(resolve))
    entry.active += 1
    try {
      for (;;) {
        signal?.throwIfAborted()
        const time = now()
        if (entry.blockedUntil > time) throw new WebdavBusyError(host, entry.blockedUntil, entry.reason)
        if (rule.window) entry.recent = entry.recent.filter(at => at > time - rule.window)
        const paced = entry.last + rule.interval - time
        const overBudget = rule.window && entry.recent.length >= rule.budget ? entry.recent[0] + rule.window - time : 0
        const delay = Math.max(paced, overBudget, 0)
        if (!delay) break
        await sleep(delay, signal)
      }
      entry.last = now()
      if (rule.window) entry.recent.push(entry.last)
      save()
    } catch (error) { release(host); throw error }
  }

  function release(host) {
    const entry = state(host)
    entry.active -= 1
    entry.queue.shift()?.()
  }

  /** fetch(), limited for the URL's server. */
  async function limitedFetch(fetchImpl, url, init = {}) {
    await ready()
    const host = new URL(url).host
    const rule = rules(new URL(url).hostname)
    for (let attempt = 0; ; attempt += 1) {
      await acquire(host, rule, init.signal)
      let response
      try { response = await fetchImpl(url, init) } finally { release(host) }
      const entry = state(host)
      if (rule.quota && response.status === rule.quota.status) {
        const text = await response.clone().text().catch(() => '')
        if (rule.quota.body.test(text)) {
          entry.reason = 'traffic'
          entry.blockedUntil = now() + rule.quota.cooldown
          save()
          throw new WebdavBusyError(host, entry.blockedUntil, 'traffic')
        }
      }
      if (rule.blockOn.includes(response.status)) {
        await response.arrayBuffer().catch(() => {})
        entry.strikes += 1
        entry.reason = 'requests'
        entry.blockedUntil = now() + rule.cooldown * 2 ** Math.min(entry.strikes - 1, 4)
        save()
        throw new WebdavBusyError(host, entry.blockedUntil)
      }
      if (response.ok && entry.strikes) { entry.strikes = 0; save() }
      if (!rule.retryOn?.includes(response.status) || attempt >= rule.retries) return response
      await response.arrayBuffer().catch(() => {})
      const after = Number(response.headers.get('retry-after'))
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 120) * 1000 : rule.backoff * 3 ** attempt, init.signal)
    }
  }

  /** A fetch function bound to the limiter, to hand to the WebDAV clients. */
  const wrap = fetchImpl => (url, init) => limitedFetch(fetchImpl, String(url), init)

  /** When a server is blocking us (for the UI): { [host]: until } . */
  const blocked = () => Object.fromEntries([...hosts].filter(([, value]) => value.blockedUntil > now()).map(([host, value]) => [host, value.blockedUntil]))

  return { wrap, blocked, ready }
}
