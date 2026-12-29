import { writingClients, apiClients } from '../shared/writing-cli.js'
import { discoverClients, writingPrompt } from './writing-cli.mjs'
import { createNativeChats } from './native-chat.mjs'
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
export function createWritingBridge({ fetch, pick, confirm, discover = discoverClients, run, keys, configure }) {
  let current
  function clear() {
    current?.job?.abort()
    current?.chats.reset()
    current = null
  }

  async function request({ origin, projectId, userId, action, data, report }) {
    if (action === 'status') {
      const clients=Object.keys(discover())
      if (!keys) return clients
      // 账号以当前登录态为准，不能用网页传入的其他用户 ID 探知其密钥配置。
      try {
        const res=await fetch(origin+'/api/me',{credentials:'include',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)})
        const {user}=res.ok ? await res.json() : {}
        if (user?.id && !user.visitor && user.id===userId) return clients.concat(await keys.list(origin,userId))
      } catch { /* 离线仍可检测本机安装。 */ }
      return clients
    }
    const key = JSON.stringify([origin, projectId, userId])
    if (action === 'close') { if (current?.key === key) clear(); return }
    if (action === 'stop') { if (current?.key === key) current.job?.abort(); return }
    if (current?.key !== key) {
      clear()
      current = { key, projectId, userId, origin, folders: [], chats:createNativeChats() }
    }
    const state = current
    if (state.job) return { status: 'busy' }
    if (action === 'reset') {
      if (typeof data!=='string' || !Object.hasOwn(writingClients,data)) throw new Error('Invalid request')
      state.chats.reset(data)
      return { status:'done' }
    }
    if (action === 'remove') {
      state.chats.reset()
      state.folders = state.folders.filter(f => f.id !== data)
      return { status: 'done' }
    }
    if (action !== 'pick' && action !== 'send' && action !== 'configure') throw new Error('Invalid request')
    const job = new AbortController()
    state.job = job
    const timeout = AbortSignal.timeout(15 * 60 * 1000)
    const signal = AbortSignal.any([job.signal, timeout])
    let denied=false
    const check = () => signal.throwIfAborted()
    const api = async (url, options = {}) => {
      check()
      const res = await fetch(origin + url, {
        credentials: 'include', redirect: 'error', cache: 'no-store', ...options,
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
      })
      if (res.status===401 || res.status===403) {
        denied=true
        if (current===state) clear()
      }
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
        for (const grant of grants) if (!state.folders.some(f => f.root === grant.root)) {
          state.chats.reset()
          state.folders.push(grant)
        }
        return { status: 'done', folders: state.folders.map(({ id, name }) => ({ id, name })) }
      }
      if (action === 'configure') {
        if (!configure || typeof data!=='string' || !Object.hasOwn(apiClients,data)) return {status:'missing'}
        return await configure({origin,user:userId,name:data,signal,language:user.uiLanguage})
      }
      const name = data.name
      if (typeof name !== 'string' || !Object.hasOwn(writingClients, name)) return { status: 'missing' }
      state.active=name
      const client = Object.hasOwn(apiClients,name) ? await keys?.client(origin,userId,name) : discover()[name]
      check()
      if (!client) return { status: 'missing' }
      const input = snapshot(data, state.folders)
      // 仅原生确认框能扩大至本次会话。渲染进程不能通过请求参数跳过确认。
      const accepted = state.chats.authorized(name,client,state.folders) ? 'session' :
        await confirm({ origin, project, client, provider: writingClients[name], input, language:user.uiLanguage })
      check()
      if (!accepted) return { status: 'cancelled' }
      const forward = body => api(base + '/agent/cli/' + name + '/mcp', {
        method: 'POST', body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-csrf-token': csrf },
      })
      const status = await (run ?? state.chats.run)({ client, name, forward, folders: state.folders, signal, input,
        remember:accepted==='session', ...(run && {prompt:writingPrompt(input)}),
        report: event => { if (!signal.aborted) report(event) } })
      check()
      return { status, authorized:state.chats.authorized(name,client,state.folders) }
    } catch {
      return { status: denied ? 'account' : job.signal.aborted ? 'stopped' : timeout.aborted ? 'timeout' : action === 'pick' ? 'folder' : 'connection' }
    } finally {
      job.abort()
      state.job = null
      state.active = null
    }
  }
  function invalidate(origin,user,name) {
    if (!current || current.origin!==origin || current.userId!==user) return
    if (current.active===name) current.job?.abort()
    current.chats.reset(name)
  }
  return { clear, request, invalidate, navigate(projectId) { if (current?.projectId !== projectId) clear() } }
}
