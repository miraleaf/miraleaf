import { HttpError } from './model.mjs'
import { weigh } from './agent/usage.mjs'

/**
 * One-shot model calls for the library (reading help, concept extraction).
 * No tools and no project: a single Messages request to the configured
 * DeepSeek endpoint, metered against the caller's AI allowance like agent turns.
 */
export function createLibraryAi(config, quota, { fetch: fetchImpl = globalThis.fetch } = {}) {
  const ready = () => config.ai.backend !== 'off' && Boolean(config.ai.apiKey)

  /** The model's text; with `detail`, also why it stopped (`max_tokens` means the answer was cut off). */
  async function complete(user, { system, prompt, maxTokens = 2048, detail = false, thinking = true }) {
    if (!ready()) throw new HttpError(503, 'AI 不可用 / AI unavailable')
    if (!/^[\x21-\x7e]+$/.test(config.ai.apiKey)) throw new HttpError(503, 'DEEPSEEK_API_KEY 含有非 ASCII 字符或空格，不是有效的密钥 / DEEPSEEK_API_KEY contains non-ASCII characters or spaces')
    quota.checkAi(user)
    const response = await fetchImpl(`${config.ai.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': config.ai.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: config.ai.model, max_tokens: Math.min(maxTokens, config.ai.maxTokens), system, messages: [{ role: 'user', content: prompt }], ...(thinking ? {} : { thinking: { type: 'disabled' } }) }),
      signal: AbortSignal.timeout(180_000),
    }).catch(error => { throw new HttpError(502, `模型服务无法访问 / model unreachable (${error.message})`) })
    const body = await response.text()
    if (!response.ok) throw new HttpError(502, `模型服务出错 / model error ${response.status}: ${body.slice(0, 300)}`)
    const data = JSON.parse(body)
    const cost = weigh(data.usage, config.ai.weights)
    quota.recordAi(user, cost)
    const text = (data.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('').trim()
    return detail ? { text, stopReason: data.stop_reason ?? null, usage: data.usage ?? null, cost } : text
  }

  return { ready, complete }
}

/** The first JSON object in a model's answer (models wrap JSON in prose or code fences). */
export function jsonIn(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try { return JSON.parse(text.slice(start, end + 1)) } catch { return null }
}
