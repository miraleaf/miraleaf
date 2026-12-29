// 通知、文稿同步各自维护连接。每个项目共用一份身份检查和一条状态提示。
const documents = new Map()
const paused = new Set()
const accounts = new Map()
const listeners = new Set()
const update = () => { for (const notify of listeners) notify() }

export function watchLinks(notify) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

export function accountStatus() {
  if (!accounts.size) return 'none'
  return [...accounts.values()].some(lost => lost) ? 'lost' : 'ready'
}

export function accountLink() {
  const id = {}
  accounts.set(id, false)
  const report = lost => {
    if (!accounts.has(id) || accounts.get(id) === lost) return
    accounts.set(id, lost)
    update()
  }
  const timer = setTimeout(() => report(true), 10000)
  return {
    event({ type }) {
      if (type !== 'connected' && type !== 'disconnected') return
      clearTimeout(timer)
      report(type === 'disconnected')
    },
    close() { clearTimeout(timer); accounts.delete(id); update() },
  }
}

export function documentStatus(projectId) {
  let result = 'none'
  for (const link of documents.values()) {
    if (link.projectId !== projectId) continue
    if (link.status === 'lost') return 'lost'
    if (result !== 'opening') result = link.status
  }
  return result
}

export function attachDocument(projectId, provider, doc) {
  const link = { projectId, status: paused.has(projectId) ? 'lost' : 'opening' }
  documents.set(provider, link)
  // 握手成功还不足以证明文稿已恢复，等 Yjs 完成初始同步。慢连接不能一直显示绿色。
  const timer = setTimeout(() => lost(), 10000)
  function set(status) {
    clearTimeout(timer)
    if (!documents.has(provider) || link.status === status) return
    link.status = status
    update()
  }
  const lost = () => set('lost')
  const sync = ready => set(ready ? 'ready' : 'lost')
  provider.on('connection-close', lost)
  provider.on('sync', sync)
  doc.once('destroy', () => {
    clearTimeout(timer)
    documents.delete(provider)
    provider.off('connection-close', lost)
    provider.off('sync', sync)
    update()
  })
  update()
  if (!paused.has(projectId)) provider.connect()
}

export function pauseDocuments(projectId, transient = false) {
  paused.add(projectId)
  for (const [provider, link] of documents) {
    if (link.projectId !== projectId) continue
    // 通知丢失时原文稿通道仍逐帧鉴权。重新握手必须先核对原账号，明确失去权限则立即断开。
    if (transient && provider.wsconnected && provider.ws?.readyState === 1) provider.shouldConnect = false
    else {
      link.status = 'lost'
      provider.disconnect()
    }
  }
  update()
}

export function releaseDocuments(projectId, reconnect) {
  if (!paused.delete(projectId) || !reconnect) return
  for (const [provider, link] of documents) if (link.projectId === projectId) provider.connect()
}
