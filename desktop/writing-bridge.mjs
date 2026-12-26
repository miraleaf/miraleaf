import { writingClients } from '../shared/writing-cli.js'
import { discoverClients, runWritingCli, writingPrompt } from './writing-cli.mjs'
import { grantFolder } from './writing-mcp.mjs'

function snapshot({ text, history, context }, folders) {
  if (typeof text !== 'string' || !text.trim() || text.length > 20000 || !Array.isArray(history)) throw new Error('Invalid request')
  const selection = context?.selection
  return {
    text, folders,
    history: history.slice(-12).map(({ role, text }) => ({ role: role === 'assistant' ? role : 'user', text: String(text).slice(0, 4000) })),
    context: {
      file: String(context?.file ?? '').slice(0, 240), line: Number(context?.line) || null,
      selection: selection ? { fromLine: Number(selection.fromLine), toLine: Number(selection.toLine), text: String(selection.text ?? '').slice(0, 20000) } : null,
    },
  }
}

// 每个工作窗口独立保留一个项目会话。切换账号、刷新、退出或离开项目立即终止本机访问。
export function createWritingBridge({ fetch, pick, confirm, discover = discoverClients, run = runWritingCli }) {
  let current
  function clear() {
    current?.job?.abort()
    current = null
  }

  async function request({ origin, projectId, userId, action, data, report }) {
    if (action === 'status') return Object.keys(discover())
    const key = JSON.stringify([origin, projectId, userId])
    if (action === 'close') { if (current?.key === key) clear(); return }
    if (action === 'stop') { if (current?.key === key) current.job?.abort(); return }
    if (current?.key !== key) {
      clear()
      current = { key, projectId, folders: [] }
    }
    const state = current
    if (state.job) return { status: 'busy' }
    if (action === 'remove') {
      state.folders = state.folders.filter(f => f.id !== data)
      return { status: 'done' }
    }
    if (action !== 'pick' && action !== 'send') throw new Error('Invalid request')
    const job = new AbortController()
    state.job = job
    const timeout = AbortSignal.timeout(15 * 60 * 1000)
    const signal = AbortSignal.any([job.signal, timeout])
    const check = () => signal.throwIfAborted()
    const api = async (url, options = {}) => {
      check()
      const res = await fetch(origin + url, {
        credentials: 'include', redirect: 'error', cache: 'no-store', ...options,
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
      })
      if (!res.ok) throw new Error('Unavailable')
      return res.json()
    }
    try {
      const { user, csrf } = await api('/api/me')
      check()
      if (!csrf || !user?.id || user.id !== userId || user.visitor) { clear(); return { status: 'account' } }
      const base = '/api/projects/' + projectId
      const project = await api(base)
      check()
      if (project.id !== projectId || !['owner', 'editor'].includes(project.role)) { clear(); return { status: 'account' } }
      if (action === 'pick') {
        const directories = await pick()
        const grants = await Promise.all(directories.map(grantFolder))
        check()
        for (const grant of grants) if (!state.folders.some(f => f.root === grant.root)) state.folders.push(grant)
        return { status: 'done', folders: state.folders.map(({ id, name }) => ({ id, name })) }
      }
      const name = data.name
      if (typeof name !== 'string' || !Object.hasOwn(writingClients, name)) return { status: 'missing' }
      const client = discover()[name]
      if (!client) return { status: 'missing' }
      const input = snapshot(data, state.folders)
      const accepted = await confirm({ origin, project, client, provider: writingClients[name], input })
      check()
      if (!accepted) return { status: 'cancelled' }
      const forward = body => api(base + '/agent/cli/' + name + '/mcp', {
        method: 'POST', body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-csrf-token': csrf },
      })
      const status = await run({ client, name, forward, folders: state.folders, signal, prompt: writingPrompt(input),
        report: event => { if (!signal.aborted) report(event) } })
      check()
      return { status }
    } catch {
      return { status: job.signal.aborted ? 'stopped' : timeout.aborted ? 'timeout' : action === 'pick' ? 'folder' : 'connection' }
    } finally {
      state.job = null
    }
  }
  return { clear, request, navigate(projectId) { if (current?.projectId !== projectId) clear() } }
}
