import { builtinSchemas, callBuiltin } from './external.mjs'
import { weigh } from './usage.mjs'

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

  async function run({ key, system, prompt, ctx, onEvent, signal, ephemeral }) {
    if (!config.ai.apiKey) throw new Error('DEEPSEEK_API_KEY 未配置 / DEEPSEEK_API_KEY is not set')
    const messages = trim(transcripts.get(key) ?? [])
    messages.push({ role: 'user', content: prompt })
    const toolDefs = builtinSchemas(ctx).map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema }))
    let usage = 0
    let finalText = ''
    for (let step = 0; step < config.ai.maxSteps; step += 1) {
      const data = await request({ model: config.ai.model, max_tokens: config.ai.maxTokens, system, messages, tools: toolDefs }, signal)
      usage += weigh(data.usage, config.ai.weights)
      const content = (data.content ?? []).filter(block => block.type === 'text' || block.type === 'tool_use' || block.type === 'thinking')
      messages.push({ role: 'assistant', content })
      const text = content.filter(block => block.type === 'text').map(block => block.text).join('')
      if (text.trim()) { finalText = text; onEvent({ type: 'text', text }) }
      const calls = content.filter(block => block.type === 'tool_use')
      if (data.stop_reason !== 'tool_use' || !calls.length) break
      const results = []
      for (const call of calls) {
        onEvent({ type: 'tool', id: call.id, name: call.name, input: call.input })
        const result = await callBuiltin(call.name, call.input, ctx)
        onEvent({ type: 'tool_result', id: call.id, name: call.name, ok: !result.isError, preview: result.text.slice(0, 600) })
        results.push({ type: 'tool_result', tool_use_id: call.id, content: result.text.slice(0, 60_000), is_error: result.isError })
      }
      messages.push({ role: 'user', content: results })
      if (step === config.ai.maxSteps - 1) onEvent({ type: 'text', text: '（已达到单轮最大工具调用步数 / step limit reached）' })
    }
    if (!ephemeral) transcripts.set(key, messages)
    return { text: finalText, usage: Math.ceil(usage) }
  }

  return { name: 'direct', run, reset: key => transcripts.delete(key), close: async () => {} }
}
