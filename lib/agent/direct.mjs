import { builtinSchemas, callBuiltin } from './external.mjs'
import { weigh } from './usage.mjs'
import { secureSystem } from './security.mjs'

/**
 * In-process agent loop against a DeepSeek (Anthropic Messages compatible)
 * endpoint. Used when DeepSeek Harness is not installed, e.g. on Node < 24.9,
 * and as a minimal reference implementation of the tool protocol.
 */
export function createDirectBackend(config) {
  const transcripts = new Map()

  async function request(body, signal) {
    const response = await fetch(`${config.ai.baseUrl}/v1/messages`, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-api-key': config.ai.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`DeepSeek API ${response.status}: ${text.slice(0, 500)}`)
    return JSON.parse(text)
  }

  /** Drop old turns but never split a tool_use from its tool_result. */
  function trim(messages, keep = 40) {
    let start = Math.max(0, messages.length - keep)
    while (start < messages.length && !(messages[start].role === 'user' && typeof messages[start].content === 'string')) start += 1
    return messages.slice(start)
  }

  /**
   * One turn. `meter`, when given, is told the weighted cost of each model
   * call as it returns (so a turn that fails later has still counted it) and
   * answers false to stop the turn before the calls the model asked for run.
   */
  async function run({ key, system, prompt, ctx, onEvent, signal, ephemeral, meter }) {
    if (!config.ai.apiKey) throw new Error('DEEPSEEK_API_KEY 未配置 / DEEPSEEK_API_KEY is not set')
    const messages = trim(transcripts.get(key) ?? [])
    const inspected = []
    messages.push({ role: 'user', content: prompt })
    const toolDefs = builtinSchemas(ctx).map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema }))
    let usage = 0
    let finalText = ''
    let stopped = false
    let truncated = false
    for (let step = 0; step < config.ai.maxSteps; step += 1) {
      const data = await request({ model: config.ai.model, max_tokens: config.ai.maxTokens, system: secureSystem(system), messages, tools: toolDefs }, signal)
      truncated = data.stop_reason === 'max_tokens'
      const cost = weigh(data.usage, config.ai.weights)
      usage += cost
      const more = !meter || meter(cost) !== false
      let content = (data.content ?? []).filter(block => block.type === 'text' || block.type === 'tool_use' || block.type === 'thinking')
      const text = content.filter(block => block.type === 'text').map(block => block.text).join('')
      if (text.trim()) { finalText = text; onEvent({ type: 'text', text }) }
      stopped = !more && data.stop_reason === 'tool_use' && content.some(block => block.type === 'tool_use')
      // The calls of a stopped turn are not run: they leave the transcript, which must not hold a call without its result.
      if (stopped) content = [...content.filter(block => block.type !== 'tool_use'), { type: 'text', text: '(stopped: the AI allowance is used up)' }]
      messages.push({ role: 'assistant', content })
      const calls = content.filter(block => block.type === 'tool_use')
      if (data.stop_reason !== 'tool_use' || !calls.length) break
      const results = []
      for (const call of calls) {
        onEvent({ type: 'tool', id: call.id, name: call.name, input: call.input })
        const result = await callBuiltin(call.name, call.input, ctx)
        onEvent({ type: 'tool_result', id: call.id, name: call.name, ok: !result.isError, preview: result.text.slice(0, 600) })
        // 评审以写入成功的结构化报告为准。格式错误仍交给模型修正，无需再请求一句确认。
        if (ephemeral && call.name === 'submit_review' && !result.isError && ctx.review?.submitted) {
          return { text: finalText, usage: Math.ceil(usage), stopped, truncated }
        }
        const text = result.text.slice(0, 60_000)
        const content = result.image ? [{ type: 'text', text },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: result.image } }] : text
        results.push({ type: 'tool_result', tool_use_id: call.id, content, is_error: result.isError })
        if (call.name === 'inspect_page') inspected.push(results.at(-1))
      }
      messages.push({ role: 'user', content: results })
      if (step === config.ai.maxSteps - 1) onEvent({ type: 'text', text: '（已达到单轮最大工具调用步数 / step limit reached）' })
    }
    // 保留工具调用与回复的配对，后续对话不重复发送可能已过期的页面和截图。
    for (const block of inspected) block.content = 'Previous page inspection. Inspect again for the current version.'
    if (!ephemeral) transcripts.set(key, messages)
    return { text: finalText, usage: Math.ceil(usage), stopped, truncated }
  }

  return { name: 'direct', run, reset: key => transcripts.delete(key), close: async () => {} }
}
