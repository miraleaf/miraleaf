// 只在本设备按账号保存位置和文件版本，不保留稿件、选区文本或标题。
const key = (user, project, field) => `miraleaf.writing.${user}.${project}.${field}`
function read(name) {
  try { return JSON.parse(localStorage.getItem(name)) } catch { return null }
}
function save(name, data) {
  try { localStorage.setItem(name, JSON.stringify(data)) } catch {}
}

export function lastPlace(user, project) {
  const saved = read(key(user, project, 'place'))
  if (!saved || !['visual', 'source', 'pdf'].includes(saved.mode) || !Number.isSafeInteger(saved.at)) return null
  return saved
}

export function rememberPlace(user, project, place) {
  const previous = lastPlace(user, project)
  const at = Date.now()
  save(key(user, project, 'place'), { ...(place ?? previous ?? { mode: 'visual' }), at })
}

export function recentProject(user, projects) {
  let recent = projects?.[0], time = 0
  for (const p of projects ?? []) {
    const at = lastPlace(user, p.id)?.at
    if (at && at > time) { recent = p; time = at }
  }
  return recent
}

export function lastProgress(user, id) {
  const value = read(key(user, id, 'changes'))
  return value?.versions && Number.isSafeInteger(value.head) && value.head >= 0 ? value : null
}

export function rememberProgress(user, id, snapshot) {
  const { head, versions, updated } = snapshot
  const last = lastProgress(user, id)
  if (last && (last.head > head || (last.head === head && last.updated > updated))) return
  save(key(user, id, 'changes'), { head, versions, updated })
}

export function difference(before, snapshot) {
  if (!before || before.head > snapshot.head) return null
  const ids = Object.keys(snapshot.versions).filter(id => snapshot.versions[id] !== before.versions[id])
  const deleted = Object.keys(before.versions).filter(id => !Object.hasOwn(snapshot.versions, id)).length
  const { comments, proposals, decisions } = snapshot
  return ids.length || deleted || comments || proposals || decisions ? { ids, deleted, comments, proposals, decisions } : null
}

export function changeSummary(changes, zh) {
  if (!changes) return ''
  const { ids, deleted, comments, proposals, decisions } = changes
  return [
    ids.length && (zh ? `${ids.length} 个文件有变化` : `${ids.length} file${ids.length > 1 ? 's' : ''} changed`),
    deleted && (zh ? `移除 ${deleted} 个文件` : `${deleted} removed`),
    comments && (zh ? `${comments} 条新评论` : `${comments} new comment${comments > 1 ? 's' : ''}`),
    proposals && (zh ? `${proposals} 条新建议` : `${proposals} new suggestion${proposals > 1 ? 's' : ''}`),
    decisions && (zh ? `${decisions} 次审阅` : `${decisions} review decision${decisions > 1 ? 's' : ''}`),
  ].filter(Boolean).join(' · ')
}

export function reminder(user, project, zh, summary) {
  const { pendingEdits, mySuggestions } = project
  const last = lastProgress(user, project.id)
  const changed = last && (last.head < project.activityHead || last.updated < project.updated)
  return [
    summary ? (zh ? '上次离开后 ' : 'Since last visit · ') + summary
      : summary == null && changed && (zh ? '有新动态' : 'New activity'),
    pendingEdits && (zh ? `${pendingEdits} 条待审` : `${pendingEdits} pending`)
      + (mySuggestions ? (zh ? `（含自己提出的 ${mySuggestions} 条）` : ` (${mySuggestions} mine)`) : ''),
  ].filter(Boolean).join(' · ')
}
