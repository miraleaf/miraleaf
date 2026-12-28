import express from 'express'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { humanEdit, hashPassword, invalidateSessions, randomToken, verifyPassword } from './auth.mjs'
import { saveVisitor, visitorLifetime, visitorsEnabled } from './visitors.mjs'
import { importArchive, maxUpload } from './archive.mjs'
import { HttpError, email as emailSchema, engine as engineSchema, lru, maxPdf, parse, password as passwordSchema, requireValue, sha, title, uuid } from './model.mjs'
import { diffStats, splitLines } from '../shared/paper-collab.js'
import { activityDiff, activityList } from './history.mjs'
import { fromText } from '../shared/capture.js'
import { localizedPath, publicLanguage } from '../shared/public-pages.js'
import { RESEARCH_TYPES } from '../shared/extraction.js'
import { createExternal } from './agent/external.mjs'
import { currentFailure } from './compile-diagnostics.mjs'
import { writingClients, writingTools } from '../shared/writing-cli.js'
import { exportProjectChunk } from './agent/external-export.mjs'
import { createLibraryRequests } from './agent/library-requests.mjs'
import { limitsProfile, listTemplates, loadTemplate, previewFile } from './templates.mjs'
import { writeProfile } from './agent/external-submission.mjs'
import { mountFeatureRoutes } from './routes/index.mjs'
import { engineHint } from '../shared/texdoc.js'
import { queueRound, withdrawRound } from './agent/external-review.mjs'
import { venuesFor } from './agent/reviewer.mjs'
import { setFor } from './agent/agent-plugins.mjs'
import { noPlugins } from './plugins.mjs'
import { canonicalEmail, createMailer, createPasswordResets, createSignupCodes } from './email.mjs'
import { createInviteMail } from './invite-mail.mjs'
import { createOAuth } from './oauth.mjs'
import { mountPages } from './routes/pages.mjs'
import { mountSubscriptionDirectory } from './routes/subscription-directory.mjs'
import { bibSpans } from './bibfile.mjs'
import { pageReply, pageView } from './agent/pages.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

const brotli = promisify(zlib.brotliCompress)

/**
 * Labels, citation keys and macros of one file; cached by content hash, so each version of a file is scanned once.
 * Read without looking ahead to the end from every `\label{` or `@type{`: a file of those must not hold the server.
 */
function fileSymbols(filePath, text) {
  const labels = []
  const citations = []
  const commands = []
  if (filePath.endsWith('.bib')) {
    for (const entry of bibSpans(text)) citations.push({ key: entry.key, title: entry.body.match(/title\s*=\s*[{"]+([^}"]+)/i)?.[1] ?? '' })
  } else if (/\.(tex|sty|cls)$/.test(filePath)) {
    text.split('\n').forEach((line, index) => {
      if (!line.includes('\\')) return
      for (let at = line.indexOf('\\label{'); at >= 0;) {
        const close = line.indexOf('}', at + 7)
        if (close < 0) break
        if (close > at + 7) labels.push({ key: line.slice(at + 7, close), line: index + 1 })
        at = line.indexOf('\\label{', close > at + 7 ? close + 1 : at + 7)
      }
      for (const match of line.matchAll(/\\(?:newcommand|renewcommand|DeclareMathOperator)\*?\{?\\([a-zA-Z]+)/g)) commands.push(match[1])
    })
  }
  return { labels, citations, commands }
}

export function createApp({ config, ai, github, sql, auth, docs, blobs, projects, builds, snippets, comments, proposals, ontology, library, subscriptions, insights, agent, requests, mcp, quota, plugins = noPlugins, bus, sockets = { recheck() {} }, mailer = createMailer(config) }) {
  const app = express()
  app.disable('x-powered-by')
  if (config.trustProxy) app.set('trust proxy', 1)
  const wrap = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next)
  const attempts = new Map()
  // What the agent tools work with (lib/agent/external.mjs).
  const libraryRequests = createLibraryRequests({ sql, bus, library, requests, getPublicUrl: () => config.publicUrl })
  const sdkServices = { sql, github, docs, projects, builds, comments, proposals, ontology, insights, library, libraryRequests, subscriptions, quota, bus, requests, createProject, inviteLink, joinProject, agentPolicy: config.agentPolicy }

  // What a page of the app may load: its own scripts and nothing inline or evaluated, so markup that text a collaborator
  // wrote turns into cannot run as script. Inline styles (KaTeX, the Visual page's measured layout), images over https
  // (pictures of library items), sockets, and the desktop app's schemes: its local builds (the compiled PDF, the Visual
  // page's fragments; `superleaf-build:` in desktop 0.1.1–0.1.2) and library PDFs. A route that serves a project's own
  // file sets a stricter policy of its own (sandbox), which replaces this one.
  const contentPolicy = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self' data:",
    "connect-src 'self' ws: wss: miraleaf-build: superleaf-build: miraleaf-library:", "worker-src 'self' blob:", "frame-src 'self' blob:", "object-src 'none'", "base-uri 'none'",
    "form-action 'self'", "frame-ancestors 'self'",
  ].join('; ')
  app.use((req, res, next) => {
    if (/^\/(?:api|oauth|sdk|healthz|\.well-known)(?:\/|$)/i.test(req.path)) res.setHeader('X-Robots-Tag', 'noindex')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    res.setHeader('Content-Security-Policy', contentPolicy)
    next()
  })

  app.get('/healthz', (req, res) => res.json({ ok: true, version: pkg.version }))

  // MCP endpoint for the DeepSeek Harness subprocess: loopback only, grant-authenticated.
  app.post('/mcp', express.json({ limit: '4mb' }), wrap(async (req, res) => {
    const address = req.socket.remoteAddress ?? ''
    // A reverse proxy on the same host also connects from loopback, but says whom it forwards for: such a request came from outside.
    const forwarded = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded
    if (!/^(127\.|::1$|::ffff:127\.)/.test(address) || forwarded) throw new HttpError(403, 'MCP is only served on loopback')
    await mcp.handle(req, res)
  }))
  app.all('/mcp', (req, res) => res.status(405).end())

  // OAuth for agents that connect to the MCP endpoint by its address alone (lib/oauth.mjs): metadata, registration, token.
  const oauth = createOAuth({ sql, auth, config, projects })
  oauth.mount(app)

  // Routes of plugins (lib/plugins.mjs), ahead of the API's own middleware: one that needs the raw body (a signed webhook) gets it.
  plugins.routes(app, { config, sql, quota, auth, express, wrap, parse, requireValue, HttpError, z })

  app.use('/api', auth.middleware)
  app.use('/api', express.json({ limit: '8mb', verify: auth.visitors.body }))
  // A `full` token bound to one project (given to a script or CI) reaches that project's routes and nothing of the
  // account: not other tokens (it could mint an unbound one), the password, the project list, the library, administration.
  // The SDK's routes keep a bound token to its project themselves; there it reaches the person's library as an `agent`
  // token does (read, add, cite: lib/agent/external.mjs) and agent plugins of its project only (lib/routes/agent-plugins.mjs).
  app.use('/api', (req, res, next) => {
    const bound = req.token?.scope === 'full' ? req.token.projectId : null
    if (!bound) return next()
    const own = req.path === `/projects/${bound}` || req.path.startsWith(`/projects/${bound}/`) || req.path === '/sdk' || req.path.startsWith('/sdk/')
      || req.path === '/me' || req.path === '/config'
    next(own ? undefined : new HttpError(403, '该令牌只能用于它所属的项目 / this token is limited to its project'))
  })

  const signedIn = (req, res, next) => req.user ? next() : next(new HttpError(401, '请先登录 / sign in required'))
  // Personal access tokens: `ontology` (experiment logging), `library` (the browser clipper), `agent` (an external agent: /api/sdk) or `full`.
  const scopeMessages = { ontology: '该令牌只能写入本体图谱 / token is limited to the ontology API', library: '该令牌只能写入文献库 / token is limited to the library API', agent: '该令牌只能用于外部 Agent 接口 / token is limited to the agent SDK API (/api/sdk)' }
  const allowScopes = (...scopes) => (req, res, next) => !req.token || req.token.scope === 'full' || scopes.includes(req.token.scope)
    ? next() : next(new HttpError(403, scopeMessages[req.token.scope] ?? 'token scope not allowed here'))
  const fullScope = allowScopes()
  const ontologyScope = allowScopes('ontology')
  const libraryScope = allowScopes('library')
  const agentScope = allowScopes('agent')
  // Everyone whose project list shows this project (their own socket, `/events/me`, reads the list again).
  const membersOf = projectId => sql.all('SELECT user_id AS id FROM members WHERE project_id=?', projectId).map(row => row.id)
  const listsChanged = (...userIds) => bus.toPeople(userIds.flat())
  const project = (need = 'viewer') => (req, res, next) => {
    try { req.project = projects.access(req.params.projectId, req.user, need, req.token); next() } catch (error) { next(error) }
  }

  /* ------------------------------ meta ------------------------------ */

  // 仅传递公开页面实际使用的配置，账户信息只经 /api/me 返回。
  const publicSettings = () => ({
    visitors: visitorsEnabled(config), collaborationNote: config.collaborationNote,
    siteName: config.siteName, mode: config.mode, plugins: plugins.names.filter(name=>!config.hiddenPlugins?.has(name)), registration: config.registration,
    source: config.sourceUrl, desktopDownload: config.desktopDownloadUrl, links: config.links,
    // Whether a sign-up needs a code mailed to its address, and whether invitations can be mailed.
    signupCode: codes.required(), mail: mailer.ready, passwordReset: mailer.ready,
  })
  app.get('/api/config', (req, res) => res.set('Cache-Control','no-store').json({
    ...publicSettings(), version: pkg.version, ai: agent.status(),
    activity: subscriptions.sharing.activity(config.env?.MIRALEAF_ACTIVITY_SHARE),
    // Whether this server renders single fragments (TikZ, plots) for people without the desktop app.
    snippets: Boolean(snippets?.enabled),
  }))

  app.get('/api/me', (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    if (!req.user) return res.json({ user: null })
    res.json({ user: req.user, csrf: req.csrf, account: quota.summary(req.user), renewInMs: req.renewInMs })
  })

  /* ------------------------------ auth ------------------------------ */

  // Attempts per window: failed sign-ins per address and account, and per address over all accounts (password spraying);
  // sign-ups per address. Behind a proxy the address is the client's only with MIRALEAF_TRUST_PROXY set.
  const WINDOW_MS = 15 * 60_000
  const tooMany = (bucket, limit) => { const entry = attempts.get(bucket); return Boolean(entry && entry.reset > Date.now() && entry.count >= limit) }
  function count(bucket) {
    const now = Date.now()
    if (attempts.size > 20_000) for (const [key, entry] of attempts) if (entry.reset < now) attempts.delete(key)
    const entry = attempts.get(bucket)
    if (!entry || entry.reset < now) attempts.set(bucket, { count: 1, reset: now + WINDOW_MS })
    else entry.count += 1
  }
  const slowDown = () => new HttpError(429, '尝试次数过多，请稍后再试 / too many attempts')
  let proxyWarned = config.trustProxy
  const warnProxy = req => {
    if (proxyWarned || !req.headers['x-forwarded-for']) return
    proxyWarned = true
    console.warn('[auth] requests come through a proxy but MIRALEAF_TRUST_PROXY is off: sign-in limits see one address for everyone')
  }

  const codes = createSignupCodes({ config, sql, mailer })
  const resets = createPasswordResets({ config, sql, mailer })
  const inviteMail = createInviteMail({ config, mailer })
  // The interface language the mail is written in: English for `en…`, Chinese otherwise.
  const language = z.string().max(16).optional().transform(value => value?.startsWith('en') ? 'en' : 'zh')
  /** Open registration, or a live invite where only invited people may sign up (the first account is always let in). */
  const mayRegister = (invite, hasAccounts = sql.hasAccounts()) => {
    if (hasAccounts && config.registration !== 'open') {
      const live = invite ? sql.get('SELECT project_id FROM invites WHERE hash=? AND expires>?', sha(invite), Date.now()) : null
      requireValue(config.registration === 'invite' && live, '本站未开放注册 / registration is closed', 403)
    }
  }

  app.post('/api/auth/visitor', (req, res) => {
    requireValue(visitorsEnabled(config), '本站未开放访客模式 / visitor mode is unavailable', 403)
    requireValue(req.is('application/json'), '需要 JSON 请求 / JSON required', 415)
    requireValue(!req.user || req.user.visitor, '请先退出当前账号 / already signed in', 409)
    if (req.user) return res.json({ user: req.user, csrf: req.csrf })
    const { uiLanguage } = parse(z.object({ uiLanguage: z.enum(['en', 'zh']).default('en') }), req.body)
    warnProxy(req)
    const key = `visitor|${req.ip}`
    if (tooMany(key, 10)) throw slowDown()
    count(key)
    const expiresAt = Date.now() + visitorLifetime
    const result = sql.transaction(() => {
      const user = sql.addUser({ name: uiLanguage === 'zh' ? '访客' : 'Visitor', uiLanguage })
      sql.run('INSERT INTO visitors (user_id,expires) VALUES (?,?)', user.id, expiresAt)
      return { user: { ...user, isAdmin: false, visitor: true, expiresAt }, csrf: auth.startSession(res, user.id, expiresAt) }
    })
    res.status(201).json(result)
  })

  // 密码验证期间，另一个标签页可能已经保存或结束了这次访问。
  function finishSignIn(req, res, account) {
    if (req.user?.visitor || req.body?.saveVisitor) {
      const visitor = auth.identify(req)?.user
      requireValue(visitor?.visitor && visitor.id === req.user?.id, '访客会话已结束，请刷新页面 / visitor session ended, refresh the page', 409)
      saveVisitor(sql, quota, visitor, account)
    }
    res.locals.signedInId = account.id
    return auth.startSession(res, account.id)
  }
  function notifySaved(req, userId) {
    if (!req.user?.visitor) return
    sockets.recheck()
    listsChanged(userId)
    bus.toPeople([userId], { type: 'library' })
  }

  // Mail the code a sign-up needs (only where the server sends mail).
  app.post('/api/auth/signup-code', wrap(async (req, res) => {
    const body = parse(z.object({ email: emailSchema, invite: z.string().optional(), language }), req.body)
    warnProxy(req)
    if (tooMany(`code|${req.ip}`, 10)) throw slowDown()
    count(`code|${req.ip}`)
    mayRegister(body.invite)
    res.json(await codes.send(body.email, { language: body.language }))
  }))

  // Recovery stays available even when sign-ups are closed. Never wait for SMTP or
  // disclose whether the address was eligible, throttled or deliverable.
  function recoveryLimit(req, action, limit) {
    requireValue(mailer.ready, '本站未配置发信，请联系管理员 / contact the administrator to reset your password', 503)
    warnProxy(req)
    const bucket = `${action}|${req.ip}`
    if (tooMany(bucket, limit)) throw slowDown()
    count(bucket)
  }
  app.post('/api/auth/forgot-password', (req, res) => {
    const body = parse(z.object({ email: emailSchema, language }), req.body)
    recoveryLimit(req, 'forgot', 10)
    res.json({ ok: true })
    resets.send(body.email, body.language).catch(() => console.warn('[mail] password reset code not sent'))
  })

  app.post('/api/auth/reset-password', wrap(async (req, res) => {
    const body = parse(z.object({ email: emailSchema, code: z.string().trim().regex(/^\d{8}$/), password: passwordSchema, language }), req.body)
    recoveryLimit(req, 'reset', 30)
    await resets.reset(body)
    attempts.delete(`login|${req.ip}|${body.email}`)
    sockets.recheck()
    res.json({ ok: true })
  }))

  app.post('/api/auth/register', wrap(async (req, res) => {
    const body = parse(z.object({ email: emailSchema, name: z.string().trim().min(1).max(80), password: passwordSchema,
      invite: z.string().optional(),
      code: z.string().trim().max(12).optional(), uiLanguage: z.enum(['en', 'zh']).optional() }), req.body)
    warnProxy(req)
    const fields = sql.registrationSchema ? parse(sql.registrationSchema, req.body) : undefined
    if (tooMany(`register|${req.ip}`, 20)) throw slowDown()
    count(`register|${req.ip}`)
    // Hashed first: from here to the insert nothing waits, so two sign-ups on a fresh server cannot both be the first.
    const password = await hashPassword(body.password)
    const hasAccounts = sql.hasAccounts()
    mayRegister(body.invite, hasAccounts)
    requireValue(!sql.get('SELECT id FROM users WHERE email=?', body.email), '该邮箱已注册 / email already registered', 409)
    // Where the server sends mail, an account needs the code mailed to its address, and one mailbox makes one account.
    // A project invitation mailed to this address shows the same: its link went only there.
    const invitedHere = Boolean(body.invite) && sql.get('SELECT email FROM invites WHERE hash=? AND expires>?', sha(body.invite), Date.now())?.email === body.email
    const coded = mailer.ready && hasAccounts
    if (coded) {
      codes.available(body.email)
      if (!invitedHere) codes.redeem(body.email, body.code)
    }
    // MIRALEAF_ADMIN_EMAILS never makes an account admin as it signs up (without a code anyone could sign up with the
    // address first): it promotes accounts that exist when the server starts (lib/server.mjs).
    const isAdmin = !hasAccounts
    const { user, csrf } = sql.transaction(() => {
      const user = sql.addUser({ email: body.email, name: body.name, password, isAdmin, verified: coded || isAdmin, uiLanguage: body.uiLanguage ?? null })
      sql.onRegistration?.(user, fields)
      return { user, csrf: finishSignIn(req, res, user) }
    })
    notifySaved(req, user.id)
    res.status(201).json({ user: { ...user, isAdmin }, csrf })
  }))

  app.post('/api/auth/login', wrap(async (req, res) => {
    const body = parse(z.object({ email: emailSchema, password: z.string().max(200) }), req.body)
    warnProxy(req)
    const buckets = [[`login|${req.ip}|${body.email}`, 10], [`login|${req.ip}`, 100]]
    if (buckets.some(([bucket, limit]) => tooMany(bucket, limit))) throw slowDown()
    const row = sql.get('SELECT id, password, disabled FROM users WHERE email=?', body.email)
    const ok = await verifyPassword(body.password, row?.password)
    if (!(ok && row && !row.disabled && sql.get('SELECT 1 FROM users WHERE id=? AND password=? AND disabled=0', row.id, row.password))) {
      for (const [bucket] of buckets) count(bucket)
      throw new HttpError(401, '邮箱或密码错误 / wrong email or password')
    }
    attempts.delete(buckets[0][0])
    const csrf = sql.transaction(() => finishSignIn(req, res, { id: row.id }))
    notifySaved(req, row.id)
    res.json({ ok: true, csrf })
  }))

  app.post('/api/auth/renew', signedIn, (req, res) => {
    res.set('Cache-Control', 'private, no-store').json(auth.renewSession(req, res))
  })

  app.post('/api/auth/logout', (req, res) => {
    auth.endSession(req, res)
    if (req.user?.visitor) sql.run('UPDATE visitors SET expires=0 WHERE user_id=?', req.user.id)
    sockets.recheck()
    res.json({ ok: true })
  })

  app.post('/api/auth/password', signedIn, fullScope, wrap(async (req, res) => {
    const body = parse(z.object({ current: z.string().max(200), next: passwordSchema }), req.body)
    const bucket = `password|${req.user.id}`
    if (tooMany(bucket, 10)) throw slowDown()
    count(bucket)
    const row = sql.get('SELECT password FROM users WHERE id=?', req.user.id)
    requireValue(await verifyPassword(body.current, row.password), '当前密码错误 / current password is wrong', 403)
    const hash = await hashPassword(body.next)
    const csrf = sql.transaction(() => {
      requireValue(auth.identify(req)?.user.id === req.user.id, '请重新登录 / sign in again', 401)
      const changed = sql.run('UPDATE users SET password=? WHERE id=? AND password=? AND disabled=0', hash, req.user.id, row.password)
      requireValue(changed.changes, '密码已更改，请重新登录 / password changed, sign in again', 409)
      invalidateSessions(sql, req.user.id)
      return auth.startSession(res, req.user.id)
    })
    attempts.delete(bucket)
    sockets.recheck()
    res.json({ ok: true, csrf })
  }))

  app.get('/api/tokens', signedIn, fullScope, (req, res) => {
    res.json(sql.all(`SELECT t.id, t.name, t.scope, t.project_id AS projectId, p.name AS projectName, t.created, t.last_used AS lastUsed
      FROM tokens t LEFT JOIN projects p ON p.id=t.project_id WHERE t.user_id=? ORDER BY t.created DESC`, req.user.id))
  })
  app.post('/api/tokens', signedIn, fullScope, (req, res) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(80), projectId: uuid.optional(), scope: z.enum(['ontology', 'library', 'agent', 'full']).default('ontology') }), req.body)
    if (body.scope === 'library') delete body.projectId
    // An agent token never has more than its owner's role, so a viewer may bind one too (to read and comment).
    if (body.projectId) projects.access(body.projectId, req.user, body.scope === 'agent' ? 'viewer' : 'editor')
    res.status(201).json(auth.issueToken(req.user.id, body))
  })
  app.delete('/api/tokens/:tokenId', signedIn, fullScope, (req, res) => {
    sql.run('DELETE FROM tokens WHERE id=? AND user_id=?', req.params.tokenId, req.user.id)
    requests.revoke(req.user.id, req.params.tokenId)
    libraryRequests.revoke(req.user, req.params.tokenId)
    sockets.recheck()
    res.json({ ok: true })
  })

  /* ---------------------------- projects ---------------------------- */

  app.get('/api/projects', signedIn, fullScope, (req, res) => {
    res.json(sql.all(`SELECT p.id, p.name, p.updated, p.created, m.role, u.name AS ownerName,
        (SELECT COUNT(*) FROM members WHERE project_id=p.id) AS members
      FROM projects p JOIN members m ON m.project_id=p.id AND m.user_id=? JOIN users u ON u.id=p.owner
      ORDER BY p.updated DESC`, req.user.id))
  })

  // The template gallery of the project list (templates/*/template.json).
  app.get('/api/templates', signedIn, fullScope, (req, res) => res.json(listTemplates()))
  // The images of a template's pages the gallery shows when the template is picked (bin/template-previews.mjs).
  app.get('/api/templates/:key/preview/:page.webp', signedIn, fullScope, (req, res) => {
    const file = previewFile(req.params.key, req.params.page)
    if (!file) return res.status(404).json({ error: 'not found' })
    res.set('Cache-Control', 'private, max-age=3600').type('image/webp').sendFile(file)
  })

  function createProject(user, body) {
    quota.checkProjects(user)
    const template = loadTemplate(body.template)
    const projectId = projects.create(user, { name: body.name, files: template.files, engine: template.engine })
    // What the template is written to (a page limit, a word count) is what the Submit panel checks the project against.
    const profile = limitsProfile(template.limits)
    if (profile) writeProfile(sql, projectId, profile)
    listsChanged(user.id)
    return { id: projectId }
  }
  app.post('/api/projects', signedIn, fullScope, (req, res) => {
    const body = parse(z.object({ name: title, template: z.string().default('blank') }), req.body)
    res.status(201).json(createProject(req.user, body))
  })

  app.post('/api/projects/import', signedIn, fullScope, express.raw({ type: '*/*', limit: maxUpload, verify: auth.visitors.body }), wrap(async (req, res) => {
    const archive = req.body
    requireValue(Buffer.isBuffer(archive) && archive.byteLength > 0, '请上传 zip 文件 / upload a zip file')
    const given = parse(title, req.query.name || 'Imported project')
    quota.checkProjects(req.user)
    const found = await importArchive(archive)
    // An archive may hold several projects, a folder each (every project of an account exported at once): each becomes
    // a project named after its folder. Where no more projects may be made, the ones made stay and the rest are named.
    const made = []
    const refused = []
    for (const { name: folder, files, main } of found.projects) {
      const name = folder ? parse(title, folder.slice(0, 160)) : given
      try { quota.checkProjects(req.user) } catch (error) {
        if (!made.length) throw error
        refused.push(name)
        continue
      }
      // A paper that only compiles under XeLaTeX or LuaLaTeX (ctex, fontspec, a "% !TEX program" line) starts on that engine.
      const engine = engineHint(files.find(file => file.path === main && file.type === 'text')?.text ?? '') ?? undefined
      made.push({ id: projects.create(req.user, { name, files, main, engine }), name })
    }
    listsChanged(req.user.id)
    // `skipped`: files of the archive that are in no project (a type or a name a project does not hold, files beside the projects' folders).
    res.status(201).json({ id: made[0].id, projects: made, skipped: found.skipped.slice(0, 50), skippedCount: found.skipped.length, refused })
  }))

  app.get('/api/projects/:projectId', signedIn, fullScope, project(), (req, res) => {
    const p = req.project
    res.json({
      id: p.id, name: p.name, main: p.main, engine: p.engine, role: p.role, updated: p.updated,
      files: projects.listFiles(p.id),
      members: sql.all('SELECT u.id, u.name, u.email, m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? ORDER BY m.role, u.name', p.id),
      build: builds.latest(p.id, req.user.id),
      ...(reviewService?.resume && !req.token && !req.user.visitor && p.role !== 'viewer' && agent.status().ready
        ? { pausedReview: Boolean(agent.resumableReview(p.id, req.user.id)) } : {}),
      sharePdf: builds.sharing(p.id),
      pdf: builds.sharedPdf(p.id),
      online: bus.online(p.id),
    })
  })

  app.patch('/api/projects/:projectId', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ name: title.optional(), main: z.string().optional(), engine: engineSchema.optional(), sharePdf: z.boolean().optional() }), req.body)
    if (body.name) {
      requireValue(req.project.role === 'owner', '只有所有者可以重命名 / only the owner can rename', 403)
      sql.run('UPDATE projects SET name=? WHERE id=?', body.name, req.project.id)
    }
    if (body.main) {
      requireValue(projects.fileByPath(req.project.id, body.main)?.type === 'text' && body.main.endsWith('.tex'), '主文件必须是 .tex 文件 / main file must be a .tex file')
      sql.run('UPDATE projects SET main=? WHERE id=?', body.main, req.project.id)
    }
    if (body.engine) sql.run('UPDATE projects SET engine=? WHERE id=?', body.engine, req.project.id)
    if (body.sharePdf !== undefined) {
      requireValue(req.project.role === 'owner', '只有所有者可以更改 PDF 共享 / only the owner can change PDF sharing', 403)
      builds.setSharing(req.project.id, body.sharePdf)
    }
    bus.emit(req.project.id, { type: 'project' })
    if (body.name) listsChanged(membersOf(req.project.id))
    res.json({ ok: true })
  })

  app.delete('/api/projects/:projectId', signedIn, fullScope, humanEdit, project('owner'), (req, res) => {
    const members = membersOf(req.project.id)
    for (const file of projects.listFiles(req.project.id)) docs.close(file.id)
    sql.run('DELETE FROM projects WHERE id=?', req.project.id)
    sockets.recheck()
    listsChanged(members)
    res.json({ ok: true })
  })

  app.post('/api/projects/:projectId/clone', signedIn, fullScope, project(), (req, res) => {
    quota.checkProjects(req.user)
    // Binary files are shared with the copy by reference; only text is duplicated.
    const files = projects.currentFiles(req.project.id).map(file => file.type === 'text'
      ? { path: file.path, type: 'text', text: docs.text(file.id) }
      : { path: file.path, type: file.type, hash: file.hash, size: file.size })
    const name = parse(title, `${req.project.name} (copy)`.slice(0, 160))
    const id = projects.create(req.user, { name, files, main: req.project.main, engine: req.project.engine })
    listsChanged(req.user.id)
    res.status(201).json({ id })
  })

  app.get('/api/projects/:projectId/zip', signedIn, fullScope, project(), wrap(async (req, res) => {
    const zip = await projects.exportZip(req.project.id)
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(req.project.name)}.zip`)
    res.send(zip)
  }))

  /** Labels, citation keys and custom macros for editor autocompletion. */
  const symbolCache = lru(4000)
  app.get('/api/projects/:projectId/symbols', signedIn, fullScope, project(), (req, res) => {
    const labels = new Map()
    const citations = new Map()
    const commands = new Set()
    for (const file of projects.currentFiles(req.project.id)) {
      if (file.type !== 'text' || !/\.(tex|sty|cls|bib)$/.test(file.path)) continue
      const key = `${file.path.slice(file.path.lastIndexOf('.'))}:${file.hash}`
      let found = symbolCache.get(key)
      if (!found) symbolCache.set(key, found = fileSymbols(file.path, docs.text(file.id)))
      for (const item of found.labels) labels.set(item.key, { ...item, file: file.path })
      for (const item of found.citations) citations.set(item.key, { ...item, file: file.path })
      for (const name of found.commands) commands.add(name)
    }
    res.json({ labels: [...labels.values()], citations: [...citations.values()], commands: [...commands] })
  })

  /* ------------------------------ files ----------------------------- */

  // Contents are addressed by hash, so every read can be revalidated with a 304.
  app.get('/api/projects/:projectId/files/:fileId/raw', signedIn, fullScope, project(), (req, res) => {
    docs.settleFile(req.params.fileId)
    const file = sql.get('SELECT id, path, type, hash FROM files WHERE id=? AND project_id=?', req.params.fileId, req.project.id)
    requireValue(file, '文件不存在 / file not found', 404)
    const tag = `"${file.hash}"`
    res.setHeader('ETag', tag)
    res.setHeader('Cache-Control', 'private, no-cache')
    if (req.headers['if-none-match'] === tag) { res.status(304).end(); return }
    if (file.type === 'text') {
      res.type('text/plain; charset=utf-8').send(docs.text(file.id))
      return
    }
    res.setHeader('Content-Type', file.type)
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    res.send(blobs.get(file.hash))
  })

  app.post('/api/projects/:projectId/files', signedIn, fullScope, humanEdit, project('editor'), express.raw({ type: () => true, limit: '20mb', verify: auth.visitors.body }), (req, res) => {
    let filePath = req.query.path
    let data = req.body
    if (req.is('application/json')) {
      const body = parse(z.object({ path: z.string(), content: z.string().default('') }), req.body)
      filePath = body.path
      data = Buffer.from(body.content)
    }
    requireValue(typeof filePath === 'string' && Buffer.isBuffer(data), '缺少文件路径或内容 / missing path or content')
    // Uploads from a picker must not replace a collaborator's file created since the list was read.
    if (req.get('If-None-Match') === '*') {
      requireValue(!projects.fileByPath(req.project.id, filePath), '文件已存在，请换一个名称 / File already exists. Choose another name.', 412)
    }
    res.status(201).json({ id: projects.addFile(req.project.id, req.user, filePath, data) })
  })

  app.patch('/api/projects/:projectId/files/:fileId', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    const body = parse(z.object({ path: z.string() }), req.body)
    projects.renameFile(req.project.id, req.user, req.params.fileId, body.path)
    res.json({ ok: true })
  })

  app.delete('/api/projects/:projectId/files/:fileId', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    projects.deleteFile(req.project.id, req.user, req.params.fileId)
    res.json({ ok: true })
  })

  /* ---------------------------- sharing ----------------------------- */

  // 当前界面优先。旧客户端可沿用账户语言，两者都没有时使用英文。
  const invitationLanguage = user => z.string().max(16).optional().transform(value =>
    publicLanguage((value ?? user.uiLanguage)?.toLowerCase().split(/[-_]/)[0]))
  const inviteUrl = (token, lang) => localizedPath(`${config.publicUrl}/invite/${token}`, publicLanguage(lang))

  function inviteLink(user, projectId, { role, days, language = user.uiLanguage }) {
    const token = randomToken(24)
    const id = crypto.randomUUID()
    const expires = Date.now() + days * 86400_000
    sql.run('INSERT INTO invites (hash,id,project_id,role,created_by,expires) VALUES (?,?,?,?,?,?)', sha(token), id, projectId, role, user.id, expires)
    return { id, expires, url: inviteUrl(token, language), token, role }
  }

  app.post('/api/projects/:projectId/invites', signedIn, fullScope, project('owner'), wrap(async (req, res) => {
    const body = parse(z.object({ role: z.enum(['editor', 'viewer']), days: z.number().int().min(1).max(30).default(7), email: emailSchema.optional(), language: invitationLanguage(req.user) }), req.body)
    if (!body.email) return res.status(201).json(inviteLink(req.user, req.project.id, body))
    const token = randomToken(24)
    const id = crypto.randomUUID()
    const url = inviteUrl(token, body.language)
    const expires = Date.now() + body.days * 86400_000
    // Mailed, the link goes to that address only (not back to the owner): it then also shows, at sign-up, that the mailbox is theirs.
    requireValue(inviteMail.ready, '本站未配置发信 / this server sends no mail', 503)
    const member = sql.get('SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? AND (u.email=? OR u.email_key=?)', req.project.id, body.email, canonicalEmail(body.email))
    requireValue(!member, '对方已是项目成员 / already a member of this project', 409)
    quota.checkCollaborators(req.project.id)
    inviteMail.check(req.user.id, body.email, req.project.id)
    sql.run('INSERT INTO invites (hash,id,project_id,role,created_by,expires,email) VALUES (?,?,?,?,?,?,?)', sha(token), id, req.project.id, body.role, req.user.id, expires, body.email)
    try {
      await inviteMail.project({ sender: req.user, to: body.email, about: req.project.id, title: req.project.name, role: body.role, url, expires, language: body.language })
    } catch (error) {
      sql.run('DELETE FROM invites WHERE id=?', id)
      throw error
    }
    // One open invitation per address: mailed again, the earlier link ends.
    sql.run('DELETE FROM invites WHERE project_id=? AND email=? AND id!=?', req.project.id, body.email, id)
    res.status(201).json({ id, role: body.role, email: body.email, expires, mailed: true })
  }))
  // The links still open (the link itself is only shown once, when it is made): the owner sees and revokes them.
  app.get('/api/projects/:projectId/invites', signedIn, fullScope, project('owner'), (req, res) => {
    res.json(sql.all(`SELECT i.id, i.role, i.expires, i.uses, i.email, u.name AS createdBy FROM invites i JOIN users u ON u.id=i.created_by
      WHERE i.project_id=? AND i.expires>? ORDER BY i.expires DESC`, req.project.id, Date.now()))
  })
  app.delete('/api/projects/:projectId/invites/:inviteId', signedIn, fullScope, project('owner'), (req, res) => {
    sql.run('DELETE FROM invites WHERE id=? AND project_id=?', req.params.inviteId, req.project.id)
    res.json({ ok: true })
  })

  app.get('/api/invites/:token', (req, res) => {
    // The address an invitation was mailed to, for the sign-up form: whoever holds the link read it there.
    const row = sql.get(`SELECT i.role, i.email, p.name, u.name AS inviter FROM invites i JOIN projects p ON p.id=i.project_id JOIN users u ON u.id=i.created_by
      WHERE i.hash=? AND i.expires>?`, sha(req.params.token), Date.now())
    requireValue(row, '邀请链接无效或已过期 / invite is invalid or expired', 404)
    res.json(row)
  })

  function joinProject(user, token) {
    const row = sql.get('SELECT project_id AS projectId, role, email, uses FROM invites WHERE hash=? AND expires>?', sha(token), Date.now())
    requireValue(row, '邀请链接无效或已过期 / invite is invalid or expired', 404)
    const existing = sql.member(row.projectId, user.id)
    if (!existing) {
      // A link mailed to one address lets one person in (they may hold their account under another address, and it
      // still opens the project for them afterwards); a link the owner copied serves until it expires.
      requireValue(!(row.email && row.uses > 0), '这个邀请已被使用，请让项目所有者再邀请一次 / this invitation has been used: ask the owner to invite you again', 410)
      quota.checkCollaborators(row.projectId)
      sql.run('INSERT INTO members (project_id,user_id,role) VALUES (?,?,?)', row.projectId, user.id, row.role)
      sql.run('UPDATE invites SET uses=uses+1 WHERE hash=?', sha(token))
      sql.event(row.projectId, user.id, 'member.join', { role: row.role })
      bus.emit(row.projectId, { type: 'project' })
      // The joiner's other windows (the desktop app's list while the link was opened in a browser) and the members' counts.
      listsChanged(membersOf(row.projectId))
    }
    return { projectId: row.projectId }
  }
  app.post('/api/invites/:token/accept', signedIn, fullScope, (req, res) => {
    res.json(joinProject(req.user, req.params.token))
  })

  app.patch('/api/projects/:projectId/members/:userId', signedIn, fullScope, project('owner'), (req, res) => {
    const body = parse(z.object({ role: z.enum(['editor', 'viewer']) }), req.body)
    requireValue(req.params.userId !== req.user.id, '不能修改自己的角色 / cannot change your own role')
    sql.run('UPDATE members SET role=? WHERE project_id=? AND user_id=?', body.role, req.project.id, req.params.userId)
    bus.emit(req.project.id, { type: 'project' })
    listsChanged(req.params.userId)
    sockets.recheck()
    res.json({ ok: true })
  })

  app.delete('/api/projects/:projectId/members/:userId', signedIn, fullScope, project(), (req, res) => {
    const leaving = req.params.userId === req.user.id
    requireValue(leaving ? req.project.role !== 'owner' : req.project.role === 'owner', leaving ? '所有者不能退出项目 / the owner cannot leave' : '权限不足 / insufficient role', 403)
    const removed = sql.run("DELETE FROM members WHERE project_id=? AND user_id=? AND role!='owner'", req.project.id, req.params.userId).changes
    // Someone removed may still hold an invite link, which would let them back in: the links made before end with them.
    if (removed && !leaving) sql.run('DELETE FROM invites WHERE project_id=?', req.project.id)
    bus.emit(req.project.id, { type: 'project' })
    if (removed) listsChanged(req.params.userId, membersOf(req.project.id))
    sockets.recheck()
    res.json({ ok: true })
  })

  /* --------------------------- versions ----------------------------- */

  app.get('/api/projects/:projectId/versions', signedIn, fullScope, project(), (req, res) => {
    res.json(sql.all(`SELECT v.id, v.label, v.auto, v.created, u.name AS author FROM versions v LEFT JOIN users u ON u.id=v.author
      WHERE v.project_id=? ORDER BY v.created DESC LIMIT 200`, req.project.id))
  })
  app.post('/api/projects/:projectId/versions', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ label: z.string().trim().min(1).max(120) }), req.body)
    res.status(201).json({ id: projects.saveVersion(req.project.id, req.user, body.label) })
  })
  app.get('/api/projects/:projectId/versions/:versionId/diff', signedIn, fullScope, project(), (req, res) => {
    const old = new Map(projects.versionFiles(req.project.id, req.params.versionId).map(file => [file.path, file]))
    const current = new Map(projects.currentFiles(req.project.id).map(file => [file.path, file]))
    // Hashes decide what changed; text is only loaded for the files that did.
    const textOf = { before: file => file?.type === 'text' ? projects.versionText(file) : '', after: file => file?.type === 'text' ? docs.text(file.id) : '' }
    if (req.query.path) {
      const before = old.get(req.query.path)
      const after = current.get(req.query.path)
      const from = textOf.before(before)
      const to = textOf.after(after)
      if (!from || !to) {
        // 整个文件增删时，不把缺失的一侧当成一行空白。
        const lines = (from || to) ? splitLines(from || to).map(text => ({ kind: from ? 'del' : 'add', text })) : []
        res.json({ path: req.query.path, added: to ? lines.length : 0, removed: from ? lines.length : 0, lines })
      } else res.json({ path: req.query.path, ...diffStats(from, to) })
      return
    }
    const changes = []
    for (const filePath of new Set([...old.keys(), ...current.keys()])) {
      const before = old.get(filePath)
      const after = current.get(filePath)
      if (!before) changes.push({ path: filePath, status: 'added', text: after.type === 'text' })
      else if (!after) changes.push({ path: filePath, status: 'deleted', text: before.type === 'text' })
      else if (before.hash === after.hash) continue
      else if (before.type === 'text' && after.type === 'text') {
        const stats = diffStats(textOf.before(before), textOf.after(after))
        changes.push({ path: filePath, status: 'modified', text: true, added: stats.added, removed: stats.removed })
      } else changes.push({ path: filePath, status: 'modified', text: false })
    }
    res.json(changes.sort((a, b) => a.path.localeCompare(b.path)))
  })
  app.post('/api/projects/:projectId/versions/:versionId/restore', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    projects.restoreVersion(req.project.id, req.user, req.params.versionId)
    res.json({ ok: true })
  })
  app.get('/api/projects/:projectId/history', signedIn, fullScope, project(), (req, res) => {
    res.json(activityList(sql, req.project.id, { versions: req.query.versions === '1' }))
  })
  app.get('/api/projects/:projectId/history/:seq/diff', signedIn, fullScope, project(), (req, res) => {
    res.json(activityDiff(sql, req.project.id, parse(z.coerce.number().int().positive(), req.params.seq), projects))
  })

  /* ------------------------------ builds ---------------------------- */
  // LaTeX runs in the desktop app. The server hands out a content manifest
  // so the app can fetch only changed files, and keeps the reported results.

  app.get('/api/projects/:projectId/manifest', signedIn, fullScope, project(), (req, res) => res.json(builds.manifest(req.project.id)))
  // One fragment of the paper as a cropped PDF, for the Visual view in a plain browser (see lib/snippets.mjs).
  app.post('/api/projects/:projectId/snippets', signedIn, fullScope, project(), wrap(async (req, res) => {
    requireValue(snippets, '此服务器未启用片段渲染 / fragment rendering is not available on this server', 501)
    const pt = z.number().min(20).max(2000)
    const body = parse(z.object({ tex: z.string().min(1).max(60_000), width: pt, font: z.string().max(20).optional(), textWidth: pt.optional(), columnWidth: pt.optional() }), req.body)
    const result = await snippets.render(req.project.id, req.user, body)
    res.json({ ok: result.ok, id: result.id, error: result.ok ? undefined : result.error })
  }))
  // How TeX lays the project out: its preamble compiled around an empty skeleton (lib/snippets.mjs, shared/layout-profile.js).
  app.post('/api/projects/:projectId/layout', signedIn, fullScope, project(), wrap(async (req, res) => {
    requireValue(snippets, '此服务器未启用片段渲染 / fragment rendering is not available on this server', 501)
    res.json(await snippets.layout(req.project.id, req.user))
  }))
  app.get('/api/projects/:projectId/snippets/:hash.pdf', signedIn, fullScope, project(), (req, res) => {
    requireValue(snippets && /^[a-f0-9]{8,64}$/.test(req.params.hash), '片段不存在 / no such fragment', 404)
    const file = snippets.pdfPath(req.project.id, req.params.hash)
    requireValue(fs.existsSync(file), '片段不存在 / no such fragment', 404)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    fs.createReadStream(file).pipe(res)
  })

  app.post('/api/projects/:projectId/builds', signedIn, fullScope, project(), (req, res) => {
    const issue = z.object({ level: z.string().max(20), file: z.string().max(500).nullable().optional(), line: z.number().int().nullable().optional(), message: z.string().max(4000) })
    const body = parse(z.object({
      status: z.enum(['success', 'partial', 'failure']), durationMs: z.number().min(0).max(3_600_000), pages: z.number().int().min(0).nullable().optional(),
      issues: z.array(issue).max(500).default([]), log: z.string().max(600_000).default(''), requestId: z.string().max(64).optional(),
      fingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    }), req.body)
    res.status(201).json(builds.record(req.project.id, req.user, body))
  })
  app.get('/api/projects/:projectId/build', signedIn, fullScope, project(), (req, res) => res.json(builds.latest(req.project.id, req.user.id)))
  app.post('/api/projects/:projectId/build', signedIn, fullScope, project('editor'), wrap(async (req, res) => {
    const { id } = req.project
    requireValue(builds.desktopOnline(id, req.user.id), '请在桌面版用同一账号打开此项目 / Open this project in Miraleaf Desktop with the same account', 409)
    const build = await builds.request(id, req.user)
    requireValue(build, '桌面版未在限时内返回编译结果 / The desktop app did not return a build in time', 504)
    res.json(build)
  }))
  app.post('/api/projects/:projectId/docx', signedIn, fullScope, project('editor'), wrap(async (req, res) => {
    const { offset, sha256 } = parse(z.object({
      offset: z.int().nonnegative().default(0),
      sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    }), req.body)
    res.set('Cache-Control', 'private, no-store')
    res.json(await exportProjectChunk({ projectId: req.project.id, services: sdkServices }, {
      format: 'docx', offset, sha256, chunk_size: 512 * 1024,
    }))
  }))
  app.get('/api/projects/:projectId/builds/:buildId/log', signedIn, fullScope, project(), (req, res) => {
    const log = builds.log(req.project.id, req.user.id, req.params.buildId)
    requireValue(log !== null, '日志不存在 / log not found', 404)
    res.type('text/plain; charset=utf-8').send(log)
  })

  /* ---------------------------- shared PDF -------------------------- */
  // The desktop app of whoever compiled last uploads the PDF; everyone else reads it from here.

  app.put('/api/projects/:projectId/pdf', signedIn, fullScope, project('editor'), express.raw({ type: () => true, limit: maxPdf }), (req, res) => {
    const query = parse(z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), pages: z.coerce.number().int().min(0).max(100_000).optional(), original: z.coerce.number().int().min(0).max(2 ** 40).optional() }), req.query)
    res.status(201).json(builds.sharePdf(req.project.id, req.user, req.body, query))
  })
  app.get('/api/projects/:projectId/pdf', signedIn, fullScope, project(), (req, res) => {
    const pdf = builds.pdfBytes(req.project.id)
    requireValue(pdf?.data, '还没有共享的 PDF / no shared PDF yet', 404)
    const tag = `"${pdf.hash}"`
    res.setHeader('ETag', tag)
    res.setHeader('Cache-Control', 'private, no-cache')
    if (req.headers['if-none-match'] === tag) { res.status(304).end(); return }
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(req.project.name)}.pdf`)
    res.send(pdf.data)
  })

  /* --------------------------- visual view -------------------------- */

  /**
   * Replace one source range of a text file (a paragraph edited in the
   * Visual view). The client sends the text it saw; if the file moved on,
   * the range is re-located by that text, and a changed block is refused.
   */
  app.post('/api/projects/:projectId/files/:fileId/splice', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    const body = parse(z.object({ start: z.number().int().min(0), end: z.number().int().min(0), expected: z.string(), text: z.string().max(200_000) }), req.body)
    const file = sql.get('SELECT id, type, path FROM files WHERE id=? AND project_id=?', req.params.fileId, req.project.id)
    requireValue(file?.type === 'text', '文件不存在 / file not found', 404)
    const current = docs.text(file.id)
    let start = body.start
    if (current.slice(start, body.end) !== body.expected) {
      const first = current.indexOf(body.expected)
      requireValue(body.expected && first >= 0 && current.indexOf(body.expected, first + 1) < 0, '这段内容已被他人修改，请刷新后重试 / this block changed meanwhile, refresh and retry', 409)
      start = first
    }
    const next = current.slice(0, start) + body.text + current.slice(start + body.expected.length)
    projects.editText(req.project.id, req.user, file.id, next, 'file.visual-edit', { path: file.path })
    res.json({ ok: true, start, end: start + body.text.length })
  })

  /* ---------------------------- comments ---------------------------- */

  const AGENT_MENTION = /(^|\s)@(agent|ai|助手)(?![\p{L}\p{N}_])/giu
  /**
   * Without a model on the server, what is asked of the agent waits for one outside it (lib/agent/requests.mjs).
   * A thread is queued once per asker: whoever takes it reads the thread as it is then.
   */
  function queueThread(req, commentId, instruction = '') {
    const comment = comments.get(req.project.id, commentId)
    requireValue(comment, '评论不存在 / comment not found', 404)
    const [waiting] = requests.open(req.project.id, req.user.id, { kind: 'comment', commentId })
    return waiting ?? requests.add(req.project.id, req.user, { kind: 'comment', text: instruction, shown: agent.threadLine(comment, instruction), commentId })
  }
  /** Start the agent on a thread; a busy agent is reported, not thrown: the reply itself was saved. */
  function askAgentAbout(req, commentId) {
    if (!agent.status().ready) {
      try { queueThread(req, commentId); return 'queued' } catch { return 'unavailable' }
    }
    if (agent.isBusy(req.project.id, req.user.id)) return 'busy'
    try {
      agent.addressComment(req.project.id, req.user, commentId).catch(() => {})
    } catch (error) {
      // Refused before it started; the reply itself is saved either way.
      return error.status === 402 ? 'quota' : error.status === 409 ? 'busy' : 'unavailable'
    }
    return 'started'
  }

  app.get('/api/projects/:projectId/comments', signedIn, fullScope, project(), (req, res) => res.json(comments.list(req.project.id)))
  app.post('/api/projects/:projectId/comments', signedIn, fullScope, project('viewer'), (req, res) => {
    const body = parse(z.object({ fileId: uuid, start: z.number().int().min(0), end: z.number().int().min(0), quote: z.string().max(4000), content: z.string().trim().min(1).max(8000) }), req.body)
    res.status(201).json(comments.add(req.project.id, req.user, body))
  })
  app.post('/api/projects/:projectId/comments/:commentId/replies', signedIn, fullScope, project('viewer'), (req, res) => {
    const body = parse(z.object({ content: z.string().trim().min(1).max(8000) }), req.body)
    const reply = comments.reply(req.project.id, req.user, req.params.commentId, body.content)
    // A reply that mentions the agent hands it the thread; the reply, last in the thread, is the instruction.
    let asked
    if (body.content.search(AGENT_MENTION) >= 0) asked = req.user.visitor || req.project.role === 'viewer' ? 'forbidden' : askAgentAbout(req, req.params.commentId)
    res.status(201).json({ ...reply, ...(asked ? { agent: asked } : {}) })
  })
  app.post('/api/projects/:projectId/comments/:commentId/agent', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ instruction: z.string().trim().max(4000).default('') }), req.body ?? {})
    requireValue(comments.get(req.project.id, req.params.commentId), '评论不存在 / comment not found', 404)
    if (!agent.status().ready) {
      res.status(202).json({ accepted: true, queued: queueThread(req, req.params.commentId, body.instruction).id })
      return
    }
    requireValue(!agent.isBusy(req.project.id, req.user.id), 'Agent 正在处理上一条消息 / the agent is still working', 409)
    const job = agent.addressComment(req.project.id, req.user, req.params.commentId, body.instruction)
    job.catch(() => {})
    res.status(202).json({ accepted: true })
  })
  app.patch('/api/projects/:projectId/comments/:commentId', signedIn, fullScope, project('viewer'), (req, res) => {
    const body = parse(z.object({ resolved: z.boolean() }), req.body)
    comments.setResolved(req.project.id, req.user, req.params.commentId, body.resolved)
    res.json({ ok: true })
  })
  app.delete('/api/projects/:projectId/comments/:commentId', signedIn, fullScope, project('viewer'), (req, res) => {
    comments.remove(req.project.id, req.user, req.params.commentId, req.project.role === 'owner')
    res.json({ ok: true })
  })

  /* ---------------------------- proposals --------------------------- */

  // The listing carries each proposal's hunks and checks, and its two texts only while they are short: a long one says
  // `texts: false` (with `base` and `proposed` empty, which clients from before take for a file that moved on), and is
  // asked for by its id when its texts are wanted.
  app.get('/api/projects/:projectId/proposals', signedIn, fullScope, project(), wrap(async (req, res) => {
    res.json(await proposals.listing(req.project.id, { status: req.query.status }))
  }))
  app.get('/api/projects/:projectId/proposals/:proposalId', signedIn, fullScope, project(), (req, res) => {
    const found = proposals.get(req.project.id, req.params.proposalId)
    requireValue(found, '提案不存在 / proposal not found', 404)
    res.json(found)
  })
  app.post('/api/projects/:projectId/proposals', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    // `base` is the text the suggestion was written against (suggesting mode); without it the live file is.
    const body = parse(z.object({ fileId: uuid, proposed: z.string().max(2_000_000), base: z.string().max(2_000_000).optional(), rationale: z.string().max(2000).default('') }), req.body)
    requireValue(sql.get("SELECT id FROM files WHERE id=? AND project_id=? AND type='text'", body.fileId, req.project.id), '文件不存在 / file not found', 404)
    res.status(201).json(proposals.suggest(req.project.id, req.user, body))
  })
  // The author rewrites their own open suggestion (the Visual page, when a paragraph that carries it is edited again).
  app.put('/api/projects/:projectId/proposals/:proposalId', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    res.json(proposals.amend(req.project.id, req.user, req.params.proposalId, parse(z.object({ proposed: z.string().max(2_000_000) }), req.body).proposed))
  })
  const hunkBody = z.object({ hunk: z.union([z.literal('all'), z.number().int().min(0)]).default('all') })
  app.post('/api/projects/:projectId/proposals/:proposalId/accept', signedIn, fullScope, humanEdit, project('editor'), wrap(async (req, res) => {
    res.json(await proposals.acceptPaced(req.project.id, req.user, req.params.proposalId, parse(hunkBody, req.body ?? {}).hunk))
  }))
  app.post('/api/projects/:projectId/proposals/:proposalId/reject', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    res.json(proposals.reject(req.project.id, req.user, req.params.proposalId, parse(hunkBody, req.body ?? {}).hunk))
  })

  /* ------------------------------ agent ----------------------------- */

  app.get('/api/projects/:projectId/agent', signedIn, fullScope, project(), (req, res) => {
    const status = agent.status()
    const { participants, seen } = requests.presence(req.project.id, req.user.id)
    const githubGrants = !req.token && !req.user.visitor && req.project.role !== 'viewer' && github
      ? github.counts(req.user.id, req.project.id) : {}
    res.json({
      githubGrants, participants, status, busy: agent.isBusy(req.project.id, req.user.id), messages: agent.history(req.project.id, req.user),
      // Requests that wait for, or are with, an agent outside the server; `outside` says that this is where requests go, and when one last asked for work.
      requests: requests.open(req.project.id, req.user.id).map(requests.brief),
      outside: status.ready ? null : { seen },
    })
  })
  // A lightweight reading copy. Once a proposal is settled its working diff is empty.
  // Only read the public change records, never another person's prompts or the whole manuscript.
  app.get('/api/projects/:projectId/agent/changes/:proposalId', signedIn, fullScope, project(), (req, res) => {
    const row = sql.get('SELECT p.id,p.status,p.applied,p.rationale,f.path FROM proposals p JOIN files f ON f.id=p.file_id WHERE p.project_id=? AND p.id=?', req.project.id, req.params.proposalId)
      ?? sql.get("SELECT id,status,(status='accepted') AS applied,rationale,path FROM file_proposals WHERE project_id=? AND id=?", req.project.id, req.params.proposalId)
    requireValue(row, '提案不存在 / proposal not found', 404)
    const original = sql.get("SELECT detail FROM ai_use WHERE project_id=? AND target=? AND action='proposed' LIMIT 1", req.project.id, row.id)
    const detail = original?.detail && JSON.parse(original.detail)
    res.json({ ...row, changes: detail?.changes ?? [], more: detail?.more ?? 0 })
  })
  app.post('/api/projects/:projectId/agent/context', signedIn, fullScope, project(), (req, res) => {
    const body = parse(z.object({
      file: z.string().max(240).nullable().optional(), line: z.number().int().min(1).nullable().optional(),
      selection: z.object({ file: z.string(), fromLine: z.number().int(), toLine: z.number().int(), text: z.string().max(20000) }).nullable().optional(),
    }), req.body)
    agent.setContext(req.project.id, req.user, body)
    res.json({ ok: true })
  })
  // 修复请求只附带出错位置，不能继承无关的选区、草稿或交接对象。外部连接离线时不改用付费模型。
  app.post('/api/projects/:projectId/agent/compile-fix', signedIn, fullScope, project('editor'), (req, res) => {
    const { buildId, target } = parse(z.strictObject({
      buildId: uuid, target: z.union([z.literal('builtin'), z.literal('queue'), uuid]),
    }), req.body)
    const { id: projectId } = req.project
    const user = req.user
    const build = currentFailure({ projectId, user, services: sdkServices }, buildId)
    const first = build.issues.find(issue => issue.level === 'error')
    const context = { buildId, file: first?.file, line: first?.line }
    const text = user.agentLanguage === 'zh'
      ? '请根据这次编译报告解释首个错误，确认原因后提出最小修复，留给我审阅。'
      : 'Explain the first error in this build and propose a minimal fix for review once you verify the cause.'
    if (target === 'builtin') {
      agent.send(projectId, user, { text, originalContext: context }).catch(() => {})
      return res.status(202).json({ accepted: true })
    }
    const recipient = requests.presence(projectId, user.id).participants.find(entry => entry.id === target)
    if (target !== 'queue' && !recipient) throw new HttpError(409, '外部助手已离线 / The external agent is offline', 'agent_unavailable')
    const options = { assignee: recipient?.id, recipient: recipient?.name }
    const prior = requests.open(projectId, user.id, { kind: 'message' })
      .find(task => task.context?.buildId === buildId && task.options?.assignee === options.assignee)
    const queued = prior ?? requests.add(projectId, user, { kind: 'message', text, context, options })
    res.status(202).json({ accepted: true, queued: queued.id })
  })
  app.post('/api/projects/:projectId/agent/page', signedIn, fullScope, project('editor'), (req, res) => {
    requireValue(!req.token, 'Browser session required', 403)
    agent.answerPage(req.project.id, req.user.id, parse(pageReply, req.body))
    res.json({ ok: true })
  })
  app.post('/api/projects/:projectId/agent/messages', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({
      text: z.string().trim().min(1).max(20000), subject: z.string().trim().max(120).optional(),
      assignee: uuid.optional(), handoff: uuid.optional(), pageView: pageView.optional(),
    }), req.body)
    if (body.pageView) requireValue(!req.token, 'Browser session required', 403)
    if (body.assignee || body.handoff || !agent.status().ready) {
      const target = body.assignee && requests.presence(req.project.id, req.user.id).participants.find(entry => entry.id === body.assignee)
      if (body.assignee && !target) throw new HttpError(400, '该 Agent 当前不可用，请重新选择 / This agent is unavailable. Choose another agent.', 'agent_unavailable')
      const prior = body.handoff && requests.find(req.project.id, req.user.id, body.handoff)
      if (prior && prior.status !== 'done') throw new HttpError(409, '答复还未完成 / answer is not ready')
      const options = { subject: body.subject, assignee: target?.id, recipient: target?.name, handoff: body.handoff }
      const queued = requests.add(req.project.id, req.user, { kind: 'message', text: body.text, context: agent.context(req.project.id, req.user.id), options })
      res.status(202).json({ accepted: true, queued: queued.id })
      return
    }
    const job = agent.send(req.project.id, req.user, { ...body, fromBrowser: !req.token })
    job.catch(() => {})
    res.status(202).json({ accepted: true })
  })
  // 只有发起人能主动改发。仍在等待才接管，内置助手拒绝时保留原请求。
  app.post('/api/projects/:projectId/agent/requests/:requestId/use-builtin', signedIn, fullScope, project('editor'), (req, res) => {
    requireValue(!req.token, '请在网页中操作 / browser session required', 403)
    const projectId = req.project.id
    sql.transaction(() => {
      const request = requests.find(projectId, req.user.id, req.params.requestId)
      requireValue(request.status === 'waiting' && request.kind === 'message' && !request.options?.handoff,
        '只能改发尚未领取的普通消息 / Only unclaimed, standalone messages can be transferred.', 409)
      // send 在返回 Promise 之前同步检查可用性、繁忙状态和额度。
      const job = agent.send(projectId, req.user, {
        text: request.text, originalContext: request.context, subject: request.options?.subject,
      })
      job.catch(() => {})
      requests.withdraw(projectId, req.user, request.id)
    })
    res.status(202).json({ accepted: true })
  })
  // Take back a request that waits for (or is with) an outside agent.
  app.delete('/api/projects/:projectId/agent/requests/:requestId', signedIn, fullScope, project(), (req, res) => {
    const request = requests.withdraw(req.project.id, req.user, req.params.requestId)
    if (request.kind === 'review') withdrawRound(sdkServices, req.project.id, request.options?.roundId)
    res.json({ ok: true })
  })
  app.delete('/api/projects/:projectId/agent', signedIn, fullScope, project(), wrap(async (req, res) => {
    await agent.reset(req.project.id, req.user)
    res.json({ ok: true })
  }))

  /* -------------------------- external agents ----------------------- */
  // The built-in agent's project tools for agents that run elsewhere (Claude Code, Codex, scripts): docs/SDK.md.
  // A token of scope `agent` reaches these routes and nothing else; edits are proposals, answered as git diffs.

  const external = createExternal({ services: sdkServices, agent, version: pkg.version })
  // The name the user gave the token ("Claude Code") is how the app names the agent that took a request.
  const agentName = req => (req.token && sql.get('SELECT name FROM tokens WHERE id=?', req.token.id)?.name) || req.user.name
  // What the token's client said it is (MCP clientInfo, a model named with identify_agent); the one-file SDK names itself
  // in a header, with the agent that runs it when it can tell (x-miraleaf-client: "claude-code/2.1" …).
  const clientOf = req => {
    if (!req.token) return null
    const header = String(req.get('x-miraleaf-client') ?? '').match(/^([\w.@-]{1,60})(?:\/([\w.+-]{1,40}))?$/)
    if (header) external.noteClient(req.token.id, { name: header[1], version: header[2] })
    try { return JSON.parse(sql.get('SELECT client FROM tokens WHERE id=?', req.token.id)?.client ?? 'null') } catch { return null }
  }
  const caller = req => external.session({ projectId: req.project.id, user: req.user, role: req.project.role, scope: req.token?.scope ?? 'full', by: agentName(req), tokenId: req.token?.id ?? null, client: clientOf(req), bound: Boolean(req.token?.projectId) })
  // The library is the caller's own, not a project's: its tools also answer without one.
  // Without a project in the address the library's tools answer; the agent plugins composed for the call still count the
  // project the token is bound to, while the person is a member there (the project's own playbooks and rules).
  const libraryCaller = req => external.session({ user: req.user, scope: req.token?.scope ?? 'full', by: agentName(req), tokenId: req.token?.id ?? null, client: clientOf(req), bound: Boolean(req.token?.projectId), composition: req.token?.projectId && sql.member(req.token.projectId, req.user.id) ? req.token.projectId : null })
  // Without a project in the address: the one the token is bound to, or none — then the personal tools answer.
  const boundProject = (req, res, next) => {
    try {
      req.project = req.token?.projectId ? projects.access(req.token.projectId, req.user, 'viewer', req.token) : null
      next()
    } catch (error) { next(error) }
  }
  app.get('/api/sdk', signedIn, agentScope, (req, res) => res.json({
    name: 'miraleaf', version: pkg.version, api: 1, user: { id: req.user.id, name: req.user.name },
    scope: req.token?.scope ?? 'full', projectId: req.token?.projectId ?? null, ...external.contextFor(req.user, req.token?.projectId ?? null),
  }))
  app.get('/api/sdk/tools', signedIn, agentScope, (req, res) => res.json(external.schemas(libraryCaller(req))))
  app.post('/api/sdk/tools/:tool', signedIn, agentScope, wrap(async (req, res) => {
    res.json(await external.call(libraryCaller(req), req.params.tool, req.body))
  }))
  app.get('/api/sdk/projects', signedIn, agentScope, (req, res) => {
    res.json(sql.all(`SELECT p.id, p.name, p.main, p.updated, m.role FROM projects p JOIN members m ON m.project_id=p.id AND m.user_id=?
      ORDER BY p.updated DESC`, req.user.id).filter(row => !req.token?.projectId || row.id === req.token.projectId))
  })
  app.get('/api/sdk/projects/:projectId/tools', signedIn, agentScope, project(), (req, res) => res.json(external.schemas(caller(req))))
  app.post('/api/sdk/projects/:projectId/tools/:tool', signedIn, agentScope, project(), wrap(async (req, res) => {
    res.json(await external.call(caller(req), req.params.tool, req.body))
  }))
  app.all('/api/sdk/projects/:projectId/mcp', signedIn, agentScope, project(), wrap((req, res) => external.mcp(req, res, caller(req))))
  // 桌面主进程以当前登录会话转发。沿用 CSRF 和项目权限检查，绝不把账号凭据交给 CLI。
  app.post('/api/projects/:projectId/agent/cli/:client/mcp', signedIn, fullScope, project('editor'), wrap((req, res) => {
    const name = req.params.client
    requireValue(!req.token && !req.user.visitor && Object.hasOwn(writingClients, name), 'Unavailable CLI session', 403)
    const who = external.session({ projectId: req.project.id, user: req.user, role: req.project.role,
      scope: 'agent', bound: true, by: writingClients[name] })
    return external.mcp(req, res, { ...who, allowedTools: writingTools })
  }))
  // A directory may request static tool descriptions after the OAuth challenge.
  // Do not construct a session or dispatch any tool on the public path.
  if (config.publicMcpCatalog) {
    const tools = external.schemas({ projectId: 'catalog', role: 'editor', bound: true, scope: 'agent' }, { mcp: true })
    app.post('/api/sdk/mcp', (req, res, next) => {
      if (req.user || req.get('authorization') != null || req.get('cookie') != null || req.get('mcp-session-id') != null) return next()
      const { jsonrpc, id, method, params } = req.body ?? {}
      if (jsonrpc !== '2.0' || method !== 'tools/list') return next()
      if (!Number.isSafeInteger(id) && !(typeof id === 'string' && id.length <= 128)) return next()
      if (params !== undefined && (!params || typeof params !== 'object' || Array.isArray(params) || params.cursor != null)) return next()
      res.set('Cache-Control', 'no-store').json({ jsonrpc, id, result: { tools } })
    })
  }
  app.all('/api/sdk/mcp', signedIn, agentScope, boundProject, wrap((req, res) => external.mcp(req, res, req.project ? caller(req) : libraryCaller(req))))

  // The consent page of OAuth (web/src/pages/OAuthConsent.jsx): what a client asks for, and the person's answer.
  app.get('/api/oauth/authorize', signedIn, fullScope, (req, res) => res.json(oauth.describe(req.user, req.query)))
  app.post('/api/oauth/authorize', signedIn, fullScope, (req, res) => {
    const decided = oauth.decide(req.user, req.body, req)
    sockets.recheck()
    res.json(decided)
  })

  /* ---------------------------- ontology ---------------------------- */

  app.get('/api/projects/:projectId/ontology', signedIn, ontologyScope, project(), (req, res) => {
    res.json({ ...ontology.graph(req.project.id), lint: ontology.lint(req.project.id), trace: ontology.trace(req.project.id) })
  })
  app.get('/api/projects/:projectId/ontology.jsonld', signedIn, ontologyScope, project(), (req, res) => {
    res.type('application/ld+json').send(JSON.stringify(ontology.jsonld(req.project.id, config.publicUrl), null, 2))
  })
  app.post('/api/projects/:projectId/ontology/nodes', signedIn, ontologyScope, project('editor'), (req, res) => res.status(201).json(ontology.addNode(req.project.id, req.user, req.body)))
  app.patch('/api/projects/:projectId/ontology/nodes/:nodeId', signedIn, ontologyScope, project('editor'), (req, res) => { ontology.updateNode(req.project.id, req.user, req.params.nodeId, req.body); res.json({ ok: true }) })
  app.delete('/api/projects/:projectId/ontology/nodes/:nodeId', signedIn, ontologyScope, project('editor'), (req, res) => { ontology.removeNode(req.project.id, req.user, req.params.nodeId); res.json({ ok: true }) })
  app.post('/api/projects/:projectId/ontology/edges', signedIn, ontologyScope, project('editor'), (req, res) => res.status(201).json(ontology.link(req.project.id, req.user, req.body)))
  app.delete('/api/projects/:projectId/ontology/edges', signedIn, ontologyScope, project('editor'), (req, res) => { ontology.unlink(req.project.id, req.user, req.body); res.json({ ok: true }) })
  app.post('/api/projects/:projectId/ontology/scan', signedIn, ontologyScope, project('editor'), (req, res) => res.status(201).json(ontology.ingestScan(req.project.id, req.user, req.body)))
  // One run, or `{ runs: [...] }`: a loop's log file at once (shared/runlog.js reads it on the caller's side).
  app.post('/api/projects/:projectId/ontology/runs', signedIn, ontologyScope, project('editor'), (req, res) => res.status(201).json(Array.isArray(req.body?.runs) ? { runs: ontology.ingestRuns(req.project.id, req.user, req.body.runs) } : ontology.ingestRun(req.project.id, req.user, req.body)))
  // A person confirms a claim — its numbers and wording held to the evidence — for the text as it stands; agents only check (claim_check).
  app.post('/api/projects/:projectId/ontology/nodes/:nodeId/confirm', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ confirmed: z.boolean().default(true), note: z.string().max(1000).default('') }), req.body ?? {})
    res.json(ontology.verifyClaim(req.project.id, req.user, req.params.nodeId, { state: body.confirmed ? 'confirmed' : 'unverified', note: body.note }))
  })

  /* ----------------------------- library ---------------------------- */

  const questions = '/api/library/collections/:collectionId/requests'
  app.get(questions, signedIn, fullScope, (req, res) => res.json(libraryRequests.history(req.user, req.params.collectionId)))
  app.post(questions, signedIn, fullScope, (req, res) => res.status(201).json(libraryRequests.ask(req.user, req.params.collectionId, req.body)))
  app.delete(questions + '/:requestId', signedIn, fullScope, (req, res) => res.json(libraryRequests.cancel(req.user, req.params.collectionId, req.params.requestId)))

  const name = z.string().trim().min(1).max(120)
  app.get('/api/library', signedIn, libraryScope, (req, res) => res.json({ collections: library.collections(req.user), personal: library.personal(req.user.id), invitations: library.invitations(req.user), features: { extractions: quota.feature(req.user, 'extractions') }, aiRemaining: Number.isFinite(quota.aiRemaining(req.user)) ? quota.aiRemaining(req.user) : null }))
  app.post('/api/library/collections', signedIn, fullScope, (req, res) => res.status(201).json(library.createCollection(req.user, parse(z.object({ name }), req.body).name)))
  app.patch('/api/library/collections/:collectionId', signedIn, fullScope, (req, res) => { library.renameCollection(req.user, req.params.collectionId, parse(z.object({ name }), req.body).name); res.json({ ok: true }) })
  app.delete('/api/library/collections/:collectionId', signedIn, fullScope, (req, res) => { library.removeCollection(req.user, req.params.collectionId); res.json({ ok: true }) })
  app.get('/api/library/collections/:collectionId/members', signedIn, fullScope, (req, res) => res.json(library.members(req.user, req.params.collectionId)))
  app.post('/api/library/collections/:collectionId/members', signedIn, fullScope, wrap(async (req, res) => {
    const body = parse(z.object({ email: emailSchema, role: z.enum(['editor', 'viewer']).default('editor'), language: invitationLanguage(req.user) }), req.body)
    // The answer says whether an address has an account: not something to ask about address after address.
    if (tooMany(`share|${req.user.id}`, 30)) throw slowDown()
    count(`share|${req.user.id}`)
    const added = library.addMember(req.user, req.params.collectionId, body)
    // Asked to join where the server sends mail: told by mail as well. The invitation stands whether or not the mail goes out.
    if (added.pending && inviteMail.ready) {
      const { name: title } = sql.get('SELECT name FROM collections WHERE id=?', req.params.collectionId)
      added.mailed = await inviteMail.collection({ sender: req.user, to: body.email, about: req.params.collectionId, title, role: body.role, language: body.language }).then(() => true, () => false)
    }
    res.status(201).json(added)
  }))
  app.delete('/api/library/collections/:collectionId/members/:userId', signedIn, fullScope, (req, res) => { library.removeMember(req.user, req.params.collectionId, req.params.userId); res.json({ ok: true }) })
  // Joining a shared collection is the invitee's own choice (a person, not a token).
  app.post('/api/library/invitations/:collectionId/accept', signedIn, fullScope, (req, res) => res.json(library.acceptInvitation(req.user, req.params.collectionId)))
  app.delete('/api/library/invitations/:collectionId', signedIn, fullScope, (req, res) => { library.declineInvitation(req.user, req.params.collectionId); res.json({ ok: true }) })
  app.get('/api/library/collections/:collectionId/items', signedIn, libraryScope, (req, res) => {
    res.json(library.items(req.user, req.params.collectionId, { q: String(req.query.q ?? '').slice(0, 200), kind: String(req.query.kind ?? '') }))
  })
  app.post('/api/library/collections/:collectionId/items', signedIn, libraryScope, (req, res) => {
    const result = library.save(req.user, req.params.collectionId, req.body)
    res.status(result.created ? 201 : 200).json(result)
  })
  // The clipper's endpoint: the personal library unless a collection is named.
  // Older clippers can send a link or share text in `text` and have the server parse its metadata.
  app.post('/api/library/capture', signedIn, libraryScope, wrap(async (req, res) => {
    const body = parse(z.object({ collectionId: uuid.optional(), item: z.record(z.string(), z.unknown()).optional(), text: z.string().max(4000).optional() }), req.body)
    let item = body.item
    if (!item) {
      const draft = fromText(body.text ?? '')
      requireValue(draft, 'item or text is required')
      const { resolve, ...rest } = draft
      item = rest
      // `resolve` names the identifier to look up: arxiv, doi, pmid, pmcid or isbn.
      if (resolve) item = { ...item, ...(await library.resolve({ [resolve]: rest.ids[resolve] }).catch(() => ({}))) }
      if (/\.pdf($|[?#])/i.test(rest.url ?? '')) item.pdfUrl ??= rest.url
    }
    const result = library.save(req.user, body.collectionId ?? library.personal(req.user.id), item)
    res.status(result.created ? 201 : 200).json(result)
  }))
  app.post('/api/library/resolve', signedIn, libraryScope, wrap(async (req, res) => {
    res.json(await library.resolve(parse(z.object({
      arxiv: z.string().max(80).optional(), doi: z.string().max(300).optional(),
      pmid: z.string().max(120).optional(), pmcid: z.string().max(120).optional(), isbn: z.string().max(40).optional(),
    }), req.body)))
  }))
  app.get('/api/library/items/:itemId', signedIn, libraryScope, (req, res) => res.json(library.get(req.user, req.params.itemId)))
  app.get('/api/library/items/:itemId/zotero', signedIn, libraryScope, (req, res) => res.json(library.zotero.detail(req.user, req.params.itemId)))
  app.patch('/api/library/items/:itemId', signedIn, libraryScope, (req, res) => res.json(library.update(req.user, req.params.itemId, req.body)))
  app.delete('/api/library/items/:itemId', signedIn, libraryScope, (req, res) => { library.remove(req.user, req.params.itemId); res.json({ ok: true }) })
  app.post('/api/library/items/:itemId/copy', signedIn, fullScope, (req, res) => {
    const result = library.copy(req.user, req.params.itemId, parse(z.object({ collectionId: uuid }), req.body).collectionId)
    res.status(result.created ? 201 : 200).json(result)
  })
  app.get('/api/library/collections/:collectionId/links', signedIn, libraryScope, (req, res) => res.json(library.links(req.user, req.params.collectionId)))
  app.post('/api/library/collections/:collectionId/links', signedIn, fullScope, (req, res) => res.status(201).json(library.link(req.user, req.params.collectionId, req.body)))
  app.delete('/api/library/collections/:collectionId/links', signedIn, fullScope, (req, res) => { library.unlink(req.user, req.params.collectionId, req.body); res.json({ ok: true }) })
  app.get('/api/library/items/:itemId/annotations', signedIn, fullScope, (req, res) => res.json(library.annotations(req.user, req.params.itemId)))
  app.post('/api/library/items/:itemId/annotations', signedIn, fullScope, (req, res) => res.status(201).json(library.annotate(req.user, req.params.itemId, req.body)))
  app.patch('/api/library/annotations/:annotationId', signedIn, fullScope, (req, res) => res.json(library.updateAnnotation(req.user, req.params.annotationId, req.body)))
  app.delete('/api/library/annotations/:annotationId', signedIn, fullScope, (req, res) => { library.removeAnnotation(req.user, req.params.annotationId); res.json({ ok: true }) })
  // The library's reading help writes in the person's agent language (Account page), whatever a client sends.
  app.get('/api/library/items/:itemId/chat', signedIn, fullScope, (req, res) => res.json(library.chatHistory(req.user, req.params.itemId)))
  app.post('/api/library/items/:itemId/ask', signedIn, fullScope, wrap(async (req, res) => res.json(await library.ask(req.user, req.params.itemId, { ...req.body, language: req.user.agentLanguage }))))
  const researchType = z.enum(RESEARCH_TYPES).optional()
  app.post('/api/library/items/:itemId/extract', signedIn, fullScope, wrap(async (req, res) => res.json(await library.extract(req.user, req.params.itemId, { ...parse(z.object({ context: z.string().max(200000).optional(), researchType }), req.body), language: req.user.agentLanguage }))))
  app.post('/api/library/items/:itemId/extract/apply', signedIn, fullScope, (req, res) => {
    const concept = z.object({ name: z.string().trim().min(1).max(120), type: z.string().max(20).optional(), relation: z.string().max(20).optional(), family: z.string().max(120).optional() })
    const edge = z.object({ kind: z.string().max(20), to: uuid })
    const quote = z.object({ page: z.number().int().nullable().optional(), quote: z.string().max(600), verified: z.boolean().optional(), match: z.enum(['exact', 'close']).nullable().optional() })
    const facet = z.object({ key: z.string().max(40), summary: z.string().max(2000).default(''), stated: z.boolean().optional(), evidence: z.array(quote).max(4).default([]), concepts: z.array(concept).max(6).default([]) })

    res.json(library.applyExtraction(req.user, req.params.itemId, parse(z.object({ researchType, facets: z.array(facet).max(12).default([]), concepts: z.array(concept).max(30).default([]), links: z.array(edge).max(50).default([]) }), req.body)))
  })
  app.get('/api/library/items/:itemId/references', signedIn, libraryScope, (req, res) => res.json(library.references(req.user, req.params.itemId)))
  app.put('/api/library/items/:itemId/references', signedIn, fullScope, (req, res) => res.json(library.setReferences(req.user, req.params.itemId, req.body?.references)))
  app.get('/api/library/collections/:collectionId/relations', signedIn, libraryScope, (req, res) => res.json(library.relations(req.user, req.params.collectionId)))
  app.put('/api/library/collections/:collectionId/aspects', signedIn, fullScope, (req, res) => res.json(library.setAspects(req.user, req.params.collectionId, parse(z.object({ aspects: z.array(z.record(z.string(), z.unknown())).max(12) }), req.body).aspects)))
  app.get('/api/library/collections/:collectionId/export.jsonld', signedIn, libraryScope, (req, res) => {
    const graph = library.jsonld(req.user, req.params.collectionId, config.publicUrl)
    // 旧版客户端直接打开这个地址。成功时下载文件，错误仍交给 API 的常规处理。
    res.attachment('library.jsonld').type('application/ld+json').send(JSON.stringify(graph, null, 2))
  })
  app.get('/api/library/collections/:collectionId/export.bib', signedIn, libraryScope, (req, res) => {
    const ids = req.query.ids ? String(req.query.ids).split(',').slice(0, 2000) : null
    const collection = library.access(req.params.collectionId, req.user)
    res.type('application/x-bibtex; charset=utf-8')
      .setHeader('Content-Disposition', `attachment; filename="library.bib"; filename*=UTF-8''${encodeURIComponent(collection.name.slice(0, 80))}.bib`)
    res.send(library.bibtex(req.user, req.params.collectionId, ids))
  })

  // Collections a project cites from (library.bib).
  app.get('/api/projects/:projectId/library', signedIn, fullScope, project(), (req, res) => res.json(library.mounted(req.user, req.project.id)))
  app.post('/api/projects/:projectId/library', signedIn, fullScope, humanEdit, project('editor'), (req, res) => res.status(201).json(library.mount(req.user, req.project.id, parse(z.object({ collectionId: uuid }), req.body).collectionId)))
  app.delete('/api/projects/:projectId/library/:collectionId', signedIn, fullScope, humanEdit, project('editor'), (req, res) => res.json(library.unmount(req.user, req.project.id, req.params.collectionId)))
  app.post('/api/projects/:projectId/library/sync', signedIn, fullScope, humanEdit, project('editor'), (req, res) => res.json(library.syncBib(req.user, req.project.id)))

  /* ----------------------------- account ---------------------------- */

  /* ------------------------- simulated review ----------------------- */

  const reviewService = plugins.createReviewService?.({ config, sql, projects, quota, agent, builds, bus })
  if (reviewService?.resume) {
    app.locals.tickReviews = reviewService.tick
    const sessionOnly = (req, res, next) => {
      requireValue(!req.token && !req.user.visitor, '仅限本人在应用中操作 / Personal session required', 403)
      next()
    }
    app.get('/api/account/review-resume', signedIn, sessionOnly, (req, res) => {
      res.set('Cache-Control', 'no-store').json({ review: reviewService.reservation(req.user) })
    })
    const path = '/api/projects/:projectId/reviews/:roundId/resume'
    app.post(path, signedIn, sessionOnly, project('editor'), (req, res) => {
      const { afterUpgrade, fingerprint } = parse(z.object({
        afterUpgrade: z.boolean(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
      }).strict(), req.body)
      reviewService.resume(req.user, req.project.id, req.params.roundId, afterUpgrade, fingerprint)
      res.status(202).json({ afterUpgrade })
    })
    app.delete(path, signedIn, sessionOnly, project('editor'), (req, res) => {
      reviewService.cancel(req.user, req.project.id, req.params.roundId)
      res.json({ cancelled: true })
    })
  }
  app.get('/api/projects/:projectId/reviews', signedIn, fullScope, project(), (req, res) => res.json({
    status: agent.status(),
    ...(reviewService && agent.status().ready && req.project.role !== 'viewer' && !req.token
      ? { options: reviewService.options(req.user, req.project.id) } : {}),
    // What a round can be held as: a conference's or a journal's form, or the reading of a document that is not a paper —
    // the conference forms as the person's agent plugins have them (their own added, some switched off).
    venues: venuesFor(setFor(sql, req.user.id, req.project.id)),
    // A round asked for while the server has no model carries its request: only the asker can take it back.
    rounds: agent.rounds(req.project.id).map(({ request, ...round }) => request ? { ...round, request: { id: request.id, status: request.status, takenBy: request.takenBy, mine: request.userId === req.user.id } } : round),
  }))
  app.post('/api/projects/:projectId/reviews', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({
      venue: z.string().trim().min(1).max(60).default('generic'),
      service: z.string().min(1).max(60).optional(), reference: z.string().max(100).optional(),
      reviewers: z.array(z.enum(['rigor', 'novelty', 'clarity'])).min(1).max(3).default(['rigor', 'novelty', 'clarity']), note: z.string().max(2000).default(''),
    }), req.body)
    // A round is written in the agent language the person who starts it chose (Account page).
    body.language = req.user.agentLanguage
    if (body.service) {
      requireValue(reviewService && agent.status().ready, '此审稿服务不可用 / review service unavailable', 409)
      requireValue(!req.token, '请在网页中操作 / browser session required', 403)
    }
    if (!agent.status().ready) {
      // No model here: the round is opened and waits for an outside agent to carry it out.
      const queued = queueRound(sdkServices, req.project.id, req.user, body)
      res.status(202).json({ id: queued.id, queued: queued.requestId })
      return
    }
    const { id: roundId, done } = agent.review(req.project.id, req.user, body,
      body.service ? round => reviewService.prepare(req.user, round, body) : null)
    done.catch(() => {})
    res.status(202).json({ id: roundId })
  })

  /* ------------------------- review insights ------------------------ */

  app.get('/api/projects/:projectId/insights', signedIn, fullScope, project(), (req, res) => res.json(insights.summary(req.project.id)))
  app.post('/api/projects/:projectId/insights', signedIn, fullScope, project('editor'), (req, res) => {
    insights.start(req.project.id, req.user, req.body)
    res.status(202).json(insights.summary(req.project.id))
  })

  app.get('/api/account', signedIn, fullScope, (req, res) => res.json(quota.summary(req.user)))
  // The interface's language and the one agents write in (the built-in agent, review rounds, the library's reading help).
  app.patch('/api/account/preferences', signedIn, fullScope, (req, res) => {
    const body = parse(z.object({ uiLanguage: z.enum(['en', 'zh']).optional(), agentLanguage: z.enum(['en', 'zh']).optional() }), req.body)
    if (body.uiLanguage) sql.run('UPDATE users SET ui_language=? WHERE id=?', body.uiLanguage, req.user.id)
    if (body.agentLanguage) sql.run('UPDATE users SET agent_language=? WHERE id=?', body.agentLanguage, req.user.id)
    res.json({ uiLanguage: body.uiLanguage ?? req.user.uiLanguage, agentLanguage: body.agentLanguage ?? req.user.agentLanguage })
  })

  /* ------------------------------ admin ----------------------------- */

  const admin = (req, res, next) => req.user?.isAdmin ? next() : next(new HttpError(403, '需要管理员权限 / admin only'))
  app.get('/api/admin/users', signedIn, fullScope, admin, (req, res) => {
    res.json(plugins.adminUsers(sql.all(`SELECT u.id, u.email, u.name, u.is_admin AS isAdmin, u.disabled, u.created,
      (SELECT COUNT(*) FROM members m WHERE m.user_id=u.id AND m.role='owner') AS projects FROM users u WHERE u.id NOT IN (SELECT user_id FROM visitors) ORDER BY u.created`), sql))
  })
  app.patch('/api/admin/users/:userId', signedIn, fullScope, admin, (req, res) => {
    const body = parse(z.object({ disabled: z.boolean().optional(), isAdmin: z.boolean().optional() }), req.body)
    requireValue(req.params.userId !== req.user.id || body.isAdmin !== false, '不能取消自己的管理员权限 / cannot demote yourself')
    requireValue(req.params.userId !== req.user.id || !body.disabled, '不能禁用自己的账户 / cannot disable yourself')
    sql.transaction(() => {
      const changed = sql.run('UPDATE users SET disabled=COALESCE(?,disabled), is_admin=COALESCE(?,is_admin) WHERE id=? AND id NOT IN (SELECT user_id FROM visitors)',
        body.disabled === undefined ? null : Number(body.disabled), body.isAdmin === undefined ? null : Number(body.isAdmin), req.params.userId)
      requireValue(changed.changes, '账户不存在 / account not found', 404)
      if (body.disabled) invalidateSessions(sql, req.params.userId)
    })
    if (body.disabled) sockets.recheck()
    res.json({ ok: true })
  })

  /* --------------- features with their own route files --------------- */

  mountFeatureRoutes(app, {
    config, ai, sql, auth, docs, blobs, projects, builds, snippets, comments, proposals, ontology, library, subscriptions, insights, agent, requests, quota, bus, sdkServices,
    signedIn, fullScope, libraryScope, agentScope, project, wrap,
  })

  app.use('/api', (req, res, next) => next(new HttpError(404, 'API 不存在 / no such endpoint')))

  /* ------------------------------ web UI ---------------------------- */

  mountSubscriptionDirectory(app, {config, subscriptions})

  // The one-file client (library, CLI and stdio MCP bridge) for people who have no checkout: docs/SDK.md.
  // Its name before the project was renamed Miraleaf, for agents set up with the old address.
  app.get('/sdk/superleaf.mjs', (req, res) => res.redirect(301, '/sdk/miraleaf.mjs'))
  app.use('/sdk', express.static(path.join(root, 'sdk'), { index: false, dotfiles: 'ignore', maxAge: '1h' }), (req, res) => res.status(404).type('text/plain').send('not found'))

  const dist = path.join(root, 'dist')
  if (fs.existsSync(dist)) {
    // Scripts and styles are content-hashed by the build: compress each once, keep it, serve it forever.
    const compressed = new Map()
    app.get(/^\/assets\/[\w.-]+\.(?:js|mjs|css|svg|ttf)$/, (req, res, next) => {
      if (!/\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''))) return next()
      const file = path.join(dist, req.path)
      let job = compressed.get(file)
      if (!job) compressed.set(file, job = fs.promises.readFile(file).then(bytes => brotli(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength } })))
      job.then(body => {
        res.type(path.extname(file))
        res.setHeader('Content-Encoding', 'br')
        res.setHeader('Vary', 'Accept-Encoding')
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        res.end(body)
      }, () => { compressed.delete(file); next() })
    })
    const staticFiles = express.static(dist, { index: false, maxAge: '1h', setHeaders: (res, file) => {
      if (/assets\//.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    } })
    mountPages(app, { config, subscriptions, file: path.join(dist, 'index.html'), staticFiles, publicSettings,
      signedIn: req => Boolean(req.headers.cookie && auth.identify({ headers: { cookie: req.headers.cookie } })),
    })
  }

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    const status = error.status ?? error.statusCode ?? 500
    if (error instanceof HttpError) res.locals.errorCode = error.code
    if (status >= 500 && !(error instanceof HttpError)) console.error('[miraleaf]', error)
    // An agent refused at the MCP endpoint for want of a valid token learns where to get one (OAuth, RFC 9728).
    if (status === 401 && /^\/api\/sdk(\/|$)/.test(req.path)) res.setHeader('WWW-Authenticate', oauth.challenge(/\/mcp$/.test(req.path) ? req.path : '/api/sdk/mcp', req))
    res.status(status).json({ error: status >= 500 && !(error instanceof HttpError) ? '服务器内部错误 / internal error' : error.message, code: error.code })
  })

  return app
}
