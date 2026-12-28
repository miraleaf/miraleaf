import { HttpError } from './model.mjs'
import { weigh } from './agent/usage.mjs'
import { publicSubscriptionCharge } from '../shared/subscription-cost.js'
import { secureSystem } from './agent/security.mjs'

/**
 * One-shot model calls for the library (reading help, concept extraction).
 * No tools and no project: a single Messages request to the configured
 * DeepSeek endpoint, metered against the caller's AI allowance like agent turns.
 *
 * One call at a time per person: the allowance is checked when a call starts
 * and what it cost is recorded when it returns, so calls side by side would
 * all pass the check before any is counted. A few may wait their turn; more
 * are refused.
 */
const WAITING = 4

export function createLibraryAi(config, quota, { fetch: fetchImpl = globalThis.fetch } = {}) {
  const ready = () => config.ai.backend !== 'off' && Boolean(config.ai.apiKey)

  const lines = new Map()   // user id → { tail, waiting }

  /**
   * Runs `task(complete)` when the person's earlier calls are done; `complete(options)` is the model call, and
   * what the task checks before it (a trial, an estimate) sees what those calls recorded.
   */
  function turn(user, task) {
    if (!ready()) throw new HttpError(503, 'AI 不可用 / AI unavailable')
    if (!/^[\x21-\x7e]+$/.test(config.ai.apiKey)) throw new HttpError(503, 'DEEPSEEK_API_KEY 含有非 ASCII 字符或空格，不是有效的密钥 / DEEPSEEK_API_KEY contains non-ASCII characters or spaces')
    const line = lines.get(user.id) ?? { tail: Promise.resolve(), waiting: 0 }
    if (line.waiting > WAITING) throw new HttpError(429, '上一个 AI 请求还没有完成，请稍候 / earlier AI requests of yours are still running: wait for them', 'busy')
    line.waiting++
    lines.set(user.id, line)
    const result = line.tail.then(() => task(options => call(user, options)))
    line.tail = result.then(() => {}, () => {}).then(() => { if (--line.waiting === 0 && lines.get(user.id) === line) lines.delete(user.id) })
    return result
  }

  /** The model's text; with `detail`, also why it stopped (`max_tokens` means the answer was cut off). */
  const complete = async (user, options) => turn(user, run => run(options))

  async function call(user, { system, prompt, maxTokens = 2048, detail = false, thinking = true, publicSubscription }) {
    quota.checkAi(user)
    const response = await fetchImpl(`${config.ai.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': config.ai.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: config.ai.model, max_tokens: Math.min(maxTokens, config.ai.maxTokens), system: secureSystem(system), messages: [{ role: 'user', content: prompt }], ...(thinking ? {} : { thinking: { type: 'disabled' } }) }),
      signal: AbortSignal.timeout(180_000),
    }).catch(error => { throw new HttpError(502, `模型服务无法访问 / model unreachable (${error.message})`) })
    const body = await response.text()
    if (!response.ok) throw new HttpError(502, `模型服务出错 / model error ${response.status}: ${body.slice(0, 300)}`)
    const data = JSON.parse(body)
    const cost = weigh(data.usage, config.ai.weights)
    // 仅订阅任务传入发布状态检查，按模型回执入账时的可见性计算优惠。
    const charged = config.publicTokenRate < 1 && publicSubscription?.() ? publicSubscriptionCharge(cost, config.publicTokenRate) : undefined
    quota.recordAi(user, charged ?? cost)
    const text = (data.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('').trim()
    return detail ? { text, stopReason: data.stop_reason ?? null, usage: data.usage ?? null, cost,
      ...(charged !== undefined && { charged }) } : text
  }

  return { ready, complete, turn, outputWeight:config.ai.weights?.output }
}

/** The first JSON object in a model's answer (models wrap JSON in prose or code fences). */
export function jsonIn(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try { return JSON.parse(text.slice(start, end + 1)) } catch { return null }
}
