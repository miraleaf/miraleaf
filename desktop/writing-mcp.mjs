import { randomBytes, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { writingTools } from '../shared/writing-cli.js'

const denied = () => { throw new Error('Unavailable file or folder') }
const same = (a, b) => a.dev === b.dev && a.ino === b.ino
const validPart = part => typeof part === 'string' && part.length && !/^[.]|[\\/:\x00-\x1f]|[. ]$/.test(part)
const chunkBytes = 64 * 1024

// 根目录只来自系统选择器。网页和模型都只持有随机编号，不接收它们指定的本机绝对路径。
export async function grantFolder(directory) {
  const root = await fs.realpath(directory)
  const stat = await fs.stat(root)
  if (!stat.isDirectory() || path.parse(root).root === root) denied()
  return { root, stat, id: randomUUID(), name: path.basename(root) }
}

function folderTools(folders) {
  if (!folders.length) return []
  return ['list_experiment_files', 'read_experiment_file'].map((name, i) => ({
    name,
    description: (i ? 'Read UTF-8 text such as CSV, JSON or logs, 64 KiB at a time. Offset is in bytes.' :
      'List a folder or a relative subfolder, 200 entries at a time. Offset is in entries.') +
      ' Read-only. Use the folder ID. Available folders: ' + JSON.stringify(folders.map(({ id, name }) => ({ id, name }))),
    inputSchema: { type: 'object', properties: {
      folder: { type: 'string', description: 'ID of the selected experiment folder.', enum: folders.map(f => f.id) },
      path: { type: 'string', description: 'Relative path with / separators. No dotfiles or symlinks.' },
      offset: { type: 'integer', minimum: 0, description: 'Use nextOffset from the previous response to continue.' },
    }, required: i ? ['folder', 'path'] : ['folder'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }))
}

async function experiment(folders, list, { folder, path: relative = '', offset = 0 }) {
  const grant = folders.find(f => f.id === folder)
  if (!grant || typeof relative !== 'string' || relative.length > 1024 || !Number.isSafeInteger(offset) || offset < 0) denied()
  const parts = relative === '' ? [] : relative.split('/')
  if (!parts.every(validPart) || !same(grant.stat, await fs.lstat(grant.root))) denied()
  let target = grant.root
  let stat = grant.stat
  for (const part of parts) {
    target = path.join(target, part)
    stat = await fs.lstat(target)
    if (stat.isSymbolicLink() || stat.dev !== grant.stat.dev) denied()
  }
  if (await fs.realpath(target) !== target) denied()
  if (list) {
    if (!stat.isDirectory()) denied()
    const entries = []
    let skipped = 0
    const dir = await fs.opendir(target)
    for await (const entry of dir) {
      if (!validPart(entry.name) || (!entry.isDirectory() && !entry.isFile()) || skipped++ < offset) continue
      if (entries.length >= 200) return { entries, nextOffset: offset + entries.length }
      entries.push(entry.name + (entry.isDirectory() ? '/' : ''))
    }
    return { entries }
  }
  if (!stat.isFile() || stat.nlink !== 1 || offset > stat.size) denied()
  const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = await handle.stat()
    if (!same(stat, opened) || opened.nlink !== 1 || await fs.realpath(target) !== target) denied()
    const buffer = Buffer.alloc(chunkBytes)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
    const more = offset + bytesRead < opened.size
    // 不切断跨分页的 UTF-8 字符。
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, bytesRead), { stream: more })
    if (text.includes('\0') || (more && !text)) denied()
    return { text, ...(more ? { nextOffset: offset + Buffer.byteLength(text) } : {}) }
  } finally { await handle.close() }
}

// 本机会话可以跨轮复用，但每次请求只能使用收到请求时的本轮授权。目录调用留在桌面，只有项目工具转发给固定的 Miraleaf 项目。
export async function openWritingMcp({ forward, folders, signal, report, current }) {
  const fixed = { forward, report, signal }
  const grant = current || (() => fixed)
  const local = folderTools(folders)
  const catalog = await forward({ jsonrpc: '2.0', id: 0, method: 'tools/list' })
  const tools = catalog.result?.tools?.filter(t => writingTools.has(t.name))
  if (!tools?.some(t => t.name === 'propose_edit')) throw new Error('MCP unavailable')
  const discovery = Promise.withResolvers()
  const secret = randomBytes(32).toString('hex')
  async function dispatch({ method, id, params }, {forward, report, signal}) {
    const reply = result => ({ jsonrpc: '2.0', id, result })
    if (method === 'initialize') {
      const init = await forward({ jsonrpc: '2.0', method, id, params })
      return reply({ ...init.result, capabilities: { tools: {} } })
    }
    if (method === 'ping') return reply({})
    if (method === 'tools/list') {
      discovery.resolve()
      return reply({ tools: [...tools, ...local] })
    }
    const name = params?.name
    const onDisk = local.some(t => t.name === name)
    if (method !== 'tools/call' || !(onDisk || tools.some(t => t.name === name))) {
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Tool or method unavailable' } }
    }
    const args = params.arguments ?? {}
    const event = { type: 'tool', id: randomUUID(), name, path: typeof args.path === 'string' ? args.path.slice(0, 200) : '' }
    report({ ...event, status: 'running' })
    let result
    try {
      signal.throwIfAborted()
      if (onDisk) {
        const data = await experiment(folders, name === 'list_experiment_files', args)
        result = { content: [{ type: 'text', text: JSON.stringify(data) }] }
      } else {
        const response = await forward({ jsonrpc: '2.0', id, method, params: { name, arguments: args } })
        if (!response.result) throw new Error('MCP failure')
        result = response.result
      }
    } catch {
      result = { isError: true, content: [{ type: 'text', text: onDisk ? 'Cannot open this path. Use a regular UTF-8 file inside an authorized directory.' : 'Miraleaf MCP request failed.' }] }
    }
    report({ ...event, status: result.isError ? 'fail' : 'ok' })
    return reply(result)
  }

  const server = http.createServer(async (req, res) => {
    try {
      const turn = grant()
      if (!turn || turn.signal.aborted || signal.aborted || req.headers.host !== '127.0.0.1:' + server.address().port || req.headers.origin ||
          req.url !== '/mcp' || req.headers.authorization !== 'Bearer ' + secret) return res.writeHead(403).end()
      if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end()
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 4 * 1024 * 1024) return res.writeHead(413).end()
        chunks.push(chunk)
      }
      const request = JSON.parse(Buffer.concat(chunks).toString())
      if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') return res.writeHead(400).end()
      if (request.id == null) return res.writeHead(202).end()
      if (turn !== grant() || turn.signal.aborted) return res.writeHead(403).end()
      const data = await dispatch(request, turn)
      if (turn !== grant() || turn.signal.aborted) return res.writeHead(403).end()
      if (!signal.aborted) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    } catch { res.writeHead(400).end() }
  })
  signal.throwIfAborted()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const close = () => { server.close(); server.closeAllConnections() }
  if (signal.aborted) { close(); signal.throwIfAborted() }
  signal.addEventListener('abort', close, { once: true })
  // 只在用户批准的当前轮次放行此连接实际声明的工具。
  function allows(name) {
    const active=grant()
    return !!active && !active.signal.aborted && !signal.aborted &&
      (tools.some(tool=>tool.name===name) || local.some(tool=>tool.name===name))
  }
  return { allows, discovered:discovery.promise, url: 'http://127.0.0.1:' + server.address().port + '/mcp', secret, close() {
    signal.removeEventListener('abort', close)
    close()
  } }
}
