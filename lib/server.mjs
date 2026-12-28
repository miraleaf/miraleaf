import { expireVisitors } from './visitors.mjs'
import { expireCaptures } from './routes/captures.mjs'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { createApp } from './app.mjs'
import { createAuth } from './auth.mjs'
import { createBlobs } from './blobs.mjs'
import { DocManager } from './collab.mjs'
import { createComments } from './comments.mjs'
import { createBuilds } from './builds.mjs'
import { createSnippets } from './snippets.mjs'
import { createBus } from './events.mjs'
import { createOntology } from './ontology.mjs'
import { createLibrary } from './library.mjs'
import { outboundFetch } from './net.mjs'
import { createGithub } from './github.mjs'
import { createLibraryAi } from './library-ai.mjs'
import { createDiscovery } from './discovery.mjs'
import { createSubscriptions } from './subscriptions.mjs'
import { createInsights } from './openreview.mjs'
import { createProjects } from './projects.mjs'
import { createProposals } from './proposals.mjs'
import { openStore } from './store.mjs'
import { createQuota } from './quota.mjs'
import { loadPlugins } from './plugins.mjs'
import { setServerBundles } from './agent/playbooks.mjs'
import { createMcp } from './agent/mcp.mjs'
import { createAgent } from './agent/index.mjs'
import { createRequests } from './agent/requests.mjs'

/** Assemble every service and return a started HTTP server. */
export async function startServer(config, { listen = true, githubFetch } = {}) {
  // What a deployment adds without changing this code: lib/plugins/ (none in a plain install).
  const env = config.env ?? process.env
  const plugins = await loadPlugins(undefined, env)
  plugins.configure(config, env)
  // The agent plugins of this server, read once: a folder that cannot be read stops the start with the reason.
  setServerBundles(config.agentPlugins ?? [])
  const sql = openStore(config.dataDir)
  plugins.migrate(sql.db)
  // MIRALEAF_ADMIN_EMAILS promotes the accounts that exist when the server starts. Signing up with a listed address
  // later does not make anyone admin: addresses are not verified, so whoever signed up first would get it.
  for (const email of config.admins) {
    if (sql.run('UPDATE users SET is_admin=1 WHERE email=? AND is_admin=0', email).changes) console.log(`[auth] ${email} is now an admin (MIRALEAF_ADMIN_EMAILS)`)
  }
  if (!sql.hasAccounts() && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(config.publicUrl)) {
    console.warn(`[auth] no accounts yet: the first person to sign up at ${config.publicUrl} becomes admin. Sign up now, or create the admin with \`node bin/miraleaf.mjs user --email … --password … --admin\`.`)
  }
  const blobs = createBlobs(sql)
  blobs.migrate()
  const bus = createBus()
  const autosave = new Map()
  let projects
  let builds
  const docs = new DocManager(sql, {
    onSaved(projectId, fileId, actor) {
      builds?.noteEdit(projectId)
      // The text of a file changed (typing in an editor, a block saved on the Visual page or a phone, an accepted proposal):
      // whoever shows the paper without being on that file's collaboration socket reads it again. `by` is who changed it.
      bus.emit(projectId, { type: 'text', fileId, by: actor ?? null })
      // An automatic version at most every 30 minutes of active editing.
      const last = autosave.get(projectId) ?? sql.get('SELECT MAX(created) AS created FROM versions WHERE project_id=? AND auto=1', projectId)?.created
      const lastMs = typeof last === 'number' ? last : last ? Date.parse(last) : 0
      if (Date.now() - lastMs > 30 * 60_000) {
        autosave.set(projectId, Date.now())
        setImmediate(() => { try { projects.saveVersion(projectId, null, '自动保存 / autosave', true) } catch (error) { console.warn('[autosave]', error.message) } })
      }
    },
  })
  projects = createProjects(sql, docs, bus, blobs)
  const cleanVisitors = () => expireVisitors(sql, docs, autosave)
  cleanVisitors()
  blobs.collect()
  expireCaptures(sql)
  const collector = setInterval(() => { try { expireCaptures(sql); blobs.collect(); app.locals.expireExperience?.(); app.locals.expireFeedback?.() } catch (error) { console.warn('[blobs]', error.message) } }, 60 * 60_000)
  collector.unref()
  const auth = createAuth(sql, config)
  const quota = plugins.createQuota(config, sql) ?? createQuota(config, sql)
  builds = createBuilds(sql, projects, bus, blobs)
  const snippets = await createSnippets({ config, projects, docs, blobs, builds })
  const comments = createComments(sql, docs, bus)
  const proposals = createProposals(sql, docs, bus, { projects })
  const ontology = createOntology(sql, docs, projects, bus)
  const ai = createLibraryAi(config, quota)
  const lookup = outboundFetch(config.proxy)
  const library = createLibrary(sql, quota, { ai, projects, bus, googleBooksKey: config.googleBooksKey, fetch: lookup })
  const subscriptions = createSubscriptions({ sql, library, ai, bus, publicUrl:config.publicUrl, publicTokenRate: config.publicTokenRate,
    discovery: createDiscovery(lookup,{sites:JSON.parse(config.env?.MIRALEAF_SUBSCRIPTION_SITES || '[]')}) })
  const insights = createInsights({ config, sql, docs, projects, bus })
  // What is asked of "the agent" in the app while the server has no model waits here for an agent outside it.
  const requests = createRequests({ sql, bus })
  const github = createGithub(sql, config, githubFetch ?? lookup)
  const services = { sql, github, docs, projects, builds, comments, proposals, ontology, insights, library, bus, requests, agentPolicy: config.agentPolicy }
  const mcp = createMcp(services)
  const agent = await createAgent({ config, sql, services, bus, mcp, quota })
  // Filled in below, once the socket server exists.
  const sockets = { recheck() {} }
  const app = createApp({ config, ai, github, sql, auth, docs, blobs, projects, builds, snippets, comments, proposals, ontology, library, subscriptions, insights, agent, requests, mcp, quota, plugins, bus, sockets })

  const server = http.createServer(app)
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
  function endAccess(ws) {
    if (ws.readyState !== ws.OPEN) return
    const userId = measuredProjects.get(ws)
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
            measuredProjects.set(ws,user.id)
          }
          bus.join(events[1], ws, identity.user, { desktop: url.searchParams.get('client') === 'desktop',
            windowId: token ? null : url.searchParams.get('window')?.slice(0, 32) })
          ws.on('message', () => {})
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
    for (const ws of wss.clients) {
      if (ws.readyState !== ws.OPEN) continue
      // 容忍一次心跳延迟。权限检查仍在每轮运行，撤权不等待心跳超时。
      if (ws.missedPongs >= 2) {
        // 仅按项目事件流统计。每个文档的协作连接不再重复计数。
        const userId = measuredProjects.get(ws)
        if (userId) sql.experience?.(userId,'system.heartbeat','error','timeout')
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

  if (listen) await new Promise(resolve => server.listen(config.port, config.host, resolve))
  const scanTimer = setInterval(() => {
    try { subscriptions.tick() } catch (error) { console.warn('[subscriptions]', error.message) }
    try { app.locals.tickReviews?.() } catch (error) { console.warn('[review-resume]', error.code ?? 'failed') }
  }, 15000)
  scanTimer.unref()
  const address = server.address()
  if (address && typeof address === 'object' && config.port === 0) config.port = address.port

  async function close() {
    stopping = true
    clearInterval(heartbeat)
    clearInterval(collector)
    clearInterval(scanTimer)
    await subscriptions.close()
    // 正常停服先通知客户端自动重连。只给关闭握手留短暂时间，避免失联客户端拖住退出。
    if (wss.clients.size) {
      let timer
      const closing = Array.from(wss.clients, client => new Promise(resolve => {
        client.once('close', resolve)
        client.close(1012, 'Service restart')
      }))
      await Promise.race([Promise.all(closing), new Promise(resolve => { timer = setTimeout(resolve, 300) })])
      clearTimeout(timer)
      for (const client of wss.clients) client.terminate()
    }
    builds.close()
    await agent.close()
    docs.destroy()
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections?.()
    await closed
    requests.dispose()
    sql.close()
  }

  return { server, app, config, sql, docs, blobs, projects, builds, comments, proposals, ontology, insights, services, agent, requests, mcp, bus, auth, quota, close }
}
