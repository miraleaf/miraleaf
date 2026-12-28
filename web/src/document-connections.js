// 一个项目的事件连接和各文档的协作连接共用登录状态。暂停时保留内存里的 Y.Doc。
const documents = new Map()
const paused = new Set()

export function attachDocument(projectId, provider, doc) {
  documents.set(provider, projectId)
  doc.once('destroy', () => documents.delete(provider))
  if (!paused.has(projectId)) provider.connect()
}

export function pauseDocuments(projectId) {
  paused.add(projectId)
  for (const [provider, id] of documents) if (id === projectId) provider.disconnect()
}

export function releaseDocuments(projectId, reconnect) {
  if (!paused.delete(projectId) || !reconnect) return
  for (const [provider, id] of documents) if (id === projectId) provider.connect()
}
