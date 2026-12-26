import http from 'node:http'

/**
 * A scripted stand-in for DeepSeek's Anthropic-compatible Messages API, so
 * the agent plumbing (direct loop and DeepSeek Harness + MCP) can be tested
 * without a real model. The user prompt carries the script:
 *
 *   MOCK:{"steps":[{"tool":"read_file","input":{...}}, ...],"final":"done"}
 *
 * Each response performs the next step whose tool name ends with the given
 * name (dsh prefixes MCP tools with mcp__miraleaf__), then the final text.
 * A script can also be queued with `POST /__script` for prompts without a
 * marker (used to record clean demo screenshots); `quiet` omits the
 * "Calling …" narration before each tool call. A step may instead fail
 * (`{"fail":400}` answers with that status) or wait first (`"delay": ms`).
 */
export async function startMockLlm() {
  const requests = []
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.method === 'POST' && req.url === '/__script') {
      queued = JSON.parse(body)
      res.writeHead(204).end()
      return
    }
    if (req.method === 'GET' && req.url.includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'deepseek-flash', type: 'model' }], has_more: false }))
      return
    }
    if (req.method !== 'POST' || !req.url.endsWith('/v1/messages')) {
      res.writeHead(404).end()
      return
    }
    const request = JSON.parse(body)
    requests.push({ url: req.url, headers: req.headers, body: request })
    const reply = plan(request)
    if (reply.delay) await new Promise(resolve => setTimeout(resolve, reply.delay))
    if (reply.fail) {
      res.writeHead(reply.fail, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'mock failure' } }))
      return
    }
    const usage = { input_tokens: 100, output_tokens: 20 }
    if (!request.stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: request.model, content: reply.content, stop_reason: reply.stop, stop_sequence: null, usage }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`)
    send('message_start', { message: { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } })
    reply.content.forEach((block, index) => {
      if (block.type === 'text') {
        send('content_block_start', { index, content_block: { type: 'text', text: '' } })
        send('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } })
      } else {
        send('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } })
        send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })
      }
      send('content_block_stop', { index })
    })
    send('message_delta', { delta: { stop_reason: reply.stop, stop_sequence: null }, usage: { output_tokens: 20 } })
    send('message_stop', {})
    res.end()
  })

  let queued = null

  function plan(request) {
    const blocksOf = message => typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content
    // The latest prompt is the last user message with text; tool results after it advance the script.
    let promptIndex = -1
    request.messages.forEach((message, index) => {
      if (message.role === 'user' && blocksOf(message).some(block => block.type === 'text' && block.text.trim())) promptIndex = index
    })
    const prompt = promptIndex >= 0 ? blocksOf(request.messages[promptIndex]).filter(block => block.type === 'text').map(block => block.text).join('\n') : ''
    const marker = prompt.indexOf('MOCK:')
    const script = marker >= 0 ? JSON.parse(prompt.slice(marker + 5).trim().split('\n')[0]) : (typeof queued === 'function' ? queued(request) : queued ?? { final: 'ok' })
    const done = request.messages.slice(promptIndex + 1).flatMap(blocksOf).filter(block => block.type === 'tool_result').length
    const step = script.steps?.[done]
    const available = (request.tools ?? []).map(tool => tool.name)
    if (step?.fail) return { content: [], stop: 'end_turn', fail: step.fail, delay: step.delay }
    if (step) {
      // Deliberately exercise server-side enforcement when a model invents a tool.
      const name = step.unadvertised ? step.tool : available.find(candidate => candidate === step.tool || candidate.endsWith(`__${step.tool}`))
      if (!name) return { content: [{ type: 'text', text: `MOCK ERROR: tool ${step.tool} not offered (have: ${available.join(', ')})` }], stop: 'end_turn' }
      const call = { type: 'tool_use', id: `toolu_${requests.length}_${done}`, name, input: step.input ?? {} }
      return { content: script.quiet ? [call] : [{ type: 'text', text: `Calling ${step.tool}.` }, call], stop: 'tool_use', delay: step.delay }
    }
    return { content: [{ type: 'text', text: script.final ?? 'ok' }], stop: script.stop ?? 'end_turn' }
  }

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  return { url, requests, queue: script => { queued = script }, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }) }
}
