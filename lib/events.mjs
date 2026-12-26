/**
 * Project event bus: JSON messages over one WebSocket per open project tab
 * (file tree changes, comments, proposals, compile results, presence and
 * the agent's streamed turns). Messages with `userId` reach only that user.
 * The account socket (/events/me) carries invalidations for projects,
 * library records and subscription activity, scoped to affected users.
 */
export function createBus() {
  const rooms = new Map()
  const people = new Map()

  function joinPerson(userId, ws) {
    let sockets = people.get(userId)
    if (!sockets) people.set(userId, sockets = new Set())
    sockets.add(ws)
    ws.on('close', () => {
      sockets.delete(ws)
      if (!sockets.size) people.delete(userId)
    })
  }

  // 只发失效信号。批量导入、写入文献和标记已读可在同一事务内多次触发。
  // 当前同步调用栈结束后再发，客户端始终按自己的权限读已提交的数据。
  const pending = new Map()
  function changed(type, userIds) {
    if (!pending.has(type)) {
      const ids = new Set()
      pending.set(type, ids)
      queueMicrotask(() => {
        pending.delete(type)
        toPeople(ids, { type })
      })
    }
    for (const id of userIds) pending.get(type).add(id)
  }

  /** Tell these people that their list of projects changed. */
  function toPeople(userIds, event = { type: 'projects' }) {
    const message = JSON.stringify(event)
    for (const userId of new Set(userIds)) for (const ws of people.get(userId) ?? []) if (ws.readyState === 1) ws.send(message)
  }

  function join(projectId, ws, user, { desktop = false, windowId = null } = {}) {
    let room = rooms.get(projectId)
    if (!room) rooms.set(projectId, room = new Set())
    const member = { ws, user, desktop, windowId }
    room.add(member)
    // The event carries the list, so nobody has to refetch the project when someone joins or leaves.
    const leave = () => {
      room.delete(member)
      if (!room.size) rooms.delete(projectId)
      emit(projectId, { type: 'presence', online: online(projectId) })
    }
    ws.on('close', leave)
    emit(projectId, { type: 'presence', online: online(projectId) })
    return leave
  }

  function emit(projectId, event, userId = null) {
    const room = rooms.get(projectId)
    if (!room) return
    const message = JSON.stringify(event)
    for (const { ws, user } of room) {
      if (userId && user.id !== userId) continue
      if (ws.readyState === 1) ws.send(message)
    }
  }

  function online(projectId) {
    const seen = new Map()
    for (const { user } of rooms.get(projectId) ?? []) seen.set(user.id, { id: user.id, name: user.name })
    return [...seen.values()]
  }

  // 同一用户可能在多个窗口打开了不同页，只有发起本轮对话的窗口能回答。
  function requestPage(projectId, userId, windowId, event) {
    for (const member of rooms.get(projectId) ?? []) {
      if (windowId && member.windowId === windowId && member.user.id === userId && member.ws.readyState === 1) {
        member.ws.send(JSON.stringify(event))
        return true
      }
    }
    return false
  }

  /** Whether this user has the project open in the desktop app, the only place LaTeX compiles. */
  function desktopOnline(projectId, userId) {
    for (const member of rooms.get(projectId) ?? []) if (member.desktop && member.user.id === userId && member.ws.readyState === 1) return true
    return false
  }

  return { join, emit, emitTo: (projectId, userId, event) => emit(projectId, event, userId), requestPage, online, desktopOnline, joinPerson, toPeople, changed }
}
