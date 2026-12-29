import { WebSocketServer } from 'ws'

// 这个服务独占文稿、在线状态及会话复查。API 版本切换不会触碰它的连接和心跳。
export function attachRealtime({server,config,sql,auth,docs,bus,sockets,cleanVisitors}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 })
  const allowedOrigin = new URL(config.publicUrl).origin

  const connections = new Map()
  const adopt = (ws, user) => {
    ws.missedPongs = 0
    ws.on('pong', () => { ws.missedPongs = 0 })
    if (!user.visitor) return
    connections.set(user.id, (connections.get(user.id) ?? 0) + 1)
    ws.on('close', () => {
      const remaining = connections.get(user.id) - 1
      if (remaining) connections.set(user.id, remaining)
      else connections.delete(user.id)
    })
  }

  // A socket outlives the request that opened it: what its owner may still do is asked again before every change they
  // send (lib/collab.mjs), on every heartbeat, and at once when access is taken away (sockets.recheck, called by the
  // routes that remove a member, change a role, revoke a token, sign out or disable someone).
  const reaches = (token, projectId) => !token || (token.scope === 'full' && (!token.projectId || token.projectId === projectId))
  const accessOf = (req, userId, projectId) => {
    const credentials = { headers: { cookie: req.headers.cookie, authorization: req.headers.authorization } }
    return () => {
      let identity = null
      try { identity = auth.identify(credentials) } catch { return null }
      if (identity?.user?.id !== userId || !reaches(identity.token, projectId)) return null
      return sql.member(projectId, userId) ?? null
    }
  }
  // A person's own socket (`/events/me`): a session, or a `full` token not bound to one project.
  const personal = token => !token || (token.scope === 'full' && !token.projectId)
  const personOf = (req, userId) => {
    const credentials = { headers: { cookie: req.headers.cookie, authorization: req.headers.authorization } }
    return () => {
      let identity = null
      try { identity = auth.identify(credentials) } catch { return null }
      return identity?.user?.id === userId && personal(identity.token) ? userId : null
    }
  }
  const access = new WeakMap()
  const measuredProjects = new WeakMap()
  const probeProjects = new WeakSet()
  function endAccess(ws) {
    if (ws.readyState !== ws.OPEN) return
    const userId = measuredProjects.get(ws)?.userId
    if (userId) sql.experience?.(userId,'system.access','ok','permission')
    ws.close(4403, 'access revoked')
  }
  sockets.recheck = () => {
    for (const ws of wss.clients) if (access.has(ws) && !access.get(ws)()) endAccess(ws)
  }

  let stopping = false
  server.on('upgrade', (req, socket, head) => {
    const reject = (code, text) => {
      socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`)
      socket.destroy()
    }
    if (stopping) return reject(503, 'Service Unavailable')
    try {
      const url = new URL(req.url, 'http://localhost')
      const origin = req.headers.origin
      // Block cross-site WebSocket hijacking: browsers always send Origin (`null` from a sandboxed or opaque page).
      if (origin && origin !== allowedOrigin && URL.parse(origin)?.host !== req.headers.host) return reject(403, 'Forbidden')
      let identity = null
      try { identity = auth.identify(req) } catch {}
      if (!identity?.user) return reject(401, 'Unauthorized')
      // A socket edits documents and carries every project event: a session may open one, and a token only
      // if its scope is `full` (and then only on the project it is bound to). Tokens of the narrow scopes
      // (ontology, library, agent) must not get around their API this way.
      const { token, user } = identity
      if (user.visitor && connections.get(user.id) >= 64) return reject(429, 'Too Many Requests')
      const collab = url.pathname.match(/^\/collab\/([0-9a-f-]{36})$/)
      const events = url.pathname.match(/^\/events\/([0-9a-f-]{36})$/)
      if (url.pathname === '/events/me') {
        if (!personal(token)) return reject(403, 'Forbidden')
        const check = personOf(req, identity.user.id)
        wss.handleUpgrade(req, socket, head, ws => {
          adopt(ws, user)
          access.set(ws, check)
          bus.joinPerson(identity.user.id, ws)
          ws.on('message', () => {})
        })
      } else if (collab) {
        const file = sql.get('SELECT project_id AS projectId, type FROM files WHERE id=?', collab[1])
        if (!file || file.type !== 'text') return reject(404, 'Not Found')
        const role = sql.member(file.projectId, identity.user.id)
        if (!role) return reject(404, 'Not Found')
        if (!reaches(token, file.projectId)) return reject(403, 'Forbidden')
        const check = accessOf(req, identity.user.id, file.projectId)
        wss.handleUpgrade(req, socket, head, ws => {
          adopt(ws, user)
          access.set(ws, check)
          ws.skipExperience = req.headers.dnt === '1' || req.headers['sec-gpc'] === '1'
          // 令牌只接收文稿更新。每帧仍检查撤权，禁止发回协同编辑。
          docs.connect(ws, collab[1], { userId: user.id, role: token ? () => check() && 'viewer' : check,
            allowFrame: user.visitor ? size => auth.visitors.frame(user.id, size) : null })
        })
      } else if (events) {
        const role = sql.member(events[1], identity.user.id)
        if (!role) return reject(404, 'Not Found')
        if (!reaches(token, events[1])) return reject(403, 'Forbidden')
        const check = accessOf(req, identity.user.id, events[1])
        wss.handleUpgrade(req, socket, head, ws => {
          adopt(ws, user)
          access.set(ws, check)
          if (!token && !user.visitor && req.headers.dnt !== '1' && req.headers['sec-gpc'] !== '1') {
            measuredProjects.set(ws,{userId:user.id,projectId:events[1]})
          }
          bus.join(events[1], ws, identity.user, { desktop: url.searchParams.get('client') === 'desktop',
            windowId: token ? null : url.searchParams.get('window')?.slice(0, 32) })
          // 只回应明确支持探测的项目窗口。浏览器脚本无法直接发 WebSocket 控制帧。
          if (url.searchParams.get('probe') === '1') {
            probeProjects.add(ws)
            ws.send('{"type":"probe-ready"}')
            let second = 0, replies = 0
            ws.on('message', (data, binary) => {
              if (binary || data.length !== 5 || data.toString() !== 'probe' || ws.readyState !== ws.OPEN) return
              const now = Math.floor(Date.now() / 1000)
              if (now !== second) { second = now; replies = 0 }
              if (++replies <= 4) ws.send('{"type":"probe-ok"}')
            })
          }
        })
      } else reject(404, 'Not Found')
    } catch (error) {
      console.error('[upgrade]', error)
      reject(500, 'Internal Server Error')
    }
  })

  // One heartbeat for every socket: keeps proxies from idling connections out and
  // drops peers that vanished, so their docs can be compacted and evicted.
  const heartbeat = setInterval(() => {
    try { cleanVisitors() } catch (error) { console.warn('[visitors]', error.message) }
    const reported = new Set()
    for (const ws of wss.clients) {
      if (ws.readyState !== ws.OPEN) continue
      // 容忍一次心跳延迟。权限检查仍在每轮运行，撤权不等待心跳超时。
      if (ws.missedPongs >= 2) {
        // 同轮心跳中，同一用户的多个项目窗口合并为一次。逐连接清理和权限校验仍独立。
        const project = measuredProjects.get(ws)
        if (project) {
          const key = project.userId + '/' + project.projectId
          if (!reported.has(key)) sql.experience?.(project.userId,'system.heartbeat','error','timeout')
          reported.add(key)
        }
        ws.terminate()
        continue
      }
      // A session that expired, or a change made outside the routes (the command line), ends the socket here.
      if (access.has(ws) && !access.get(ws)()) { endAccess(ws); continue }
      ws.missedPongs++
      ws.ping()
    }
  }, 25_000)
  heartbeat.unref()

  function stopAccepting() {
    stopping = true
    clearInterval(heartbeat)
  }

  async function close() {
    // 正常停服先通知客户端自动重连。只给关闭握手留短暂时间，避免失联客户端拖住退出。
    if (wss.clients.size) {
      let timer
      const closing = Array.from(wss.clients, client => new Promise(resolve => {
        client.once('close', resolve)
        // 部分 WebKit 版本会把 1012 交给页面时改成 1005。先通知项目窗口，不混入文档协议。
        if (client.readyState === client.OPEN && probeProjects.has(client)) client.send('{"type":"service-restart"}')
        client.close(1012, 'Service restart')
      }))
      await Promise.race([Promise.all(closing), new Promise(resolve => { timer = setTimeout(resolve, 300) })])
      clearTimeout(timer)
      for (const client of wss.clients) client.terminate()
    }
  }
  return { stopAccepting, close }
}
