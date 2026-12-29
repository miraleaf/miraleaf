import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpError, sha } from './model.mjs'
import { visitorLimits } from './visitors.mjs'

const scryptAsync = promisify(scrypt)
const DAY = 86_400_000
const WEB_IDLE = 90 * DAY
const WEB_LIMIT = 365 * DAY
const DESKTOP_IDLE = 365 * DAY
// 续期策略在签发时确定。0 表示桌面端按不活跃时间过期，NULL 为旧会话或访客。
// 客户端标识只决定期限，不作为登录凭据。
function renewalLimit(req, now) {
  // 原生 iOS 客户端沿用原有的 30 天固定期限。
  if (/^ios\//i.test(req.headers['x-miraleaf-client'] ?? '')) return now + 30 * DAY
  return /\bElectron\//i.test(req.headers['user-agent'] ?? '') ? 0 : now + WEB_LIMIT
}
function idleWindow(limit) { return limit === 0 ? DESKTOP_IDLE : WEB_IDLE }
function nextExpiry(now, limit) { return Math.min(now + idleWindow(limit), limit || Infinity) }
function renewInMs(expires, limit, now) {
  if (limit == null) return 0
  if (limit && expires >= limit) return undefined
  return Math.max(0, expires - idleWindow(limit) + DAY - now)
}
export const COOKIE = 'miraleaf_session'
// The session cookie was called this before the project was renamed Miraleaf: it is still accepted, so nobody is signed out by the rename.
export const LEGACY_COOKIE = 'superleaf_session'

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await scryptAsync(password.normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1 })
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) {
    // Burn comparable time so absent users are not distinguishable by latency.
    await scryptAsync('x', 'miraleaf-dummy-salt', 64, { N: 16384, r: 8, p: 1 })
    return false
  }
  const [, salt, expected] = stored.split('$')
  const key = await scryptAsync(password.normalize('NFKC'), Buffer.from(salt, 'base64'), 64, { N: 16384, r: 8, p: 1 })
  const want = Buffer.from(expected, 'base64')
  return want.length === key.length && timingSafeEqual(want, key)
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url')

export function parseCookies(header = '') {
  const cookies = {}
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    try { cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim()) }
    catch { /* Ignore malformed cookies without losing a valid session. */ }
  }
  return cookies
}

// Called inside the same transaction as a password or account status change.
export function invalidateSessions(sql, userId, { revokeTokens = false } = {}) {
  sql.run('DELETE FROM sessions WHERE user_id=?', userId)
  sql.run('DELETE FROM password_resets WHERE user_id=?', userId)
  sql.run('DELETE FROM oauth_codes WHERE user_id=?', userId)
  if (revokeTokens) {
    sql.run('DELETE FROM tokens WHERE user_id=?', userId)
    sql.run('DELETE FROM github_bindings WHERE user_id=?', userId)
    sql.run('DELETE FROM github_accounts WHERE user_id=?', userId)
  }
}

export function createAuth(sql, config) {
  const visitors = visitorLimits(identify)
  const sessionToken = req => { const cookies = parseCookies(req.headers.cookie); return cookies[COOKIE] ?? cookies[LEGACY_COOKIE] }
  function cookie(value, maxAge, name = COOKIE) {
    return [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`,
      config.secureCookies ? 'Secure' : ''].filter(Boolean).join('; ')
  }

  function startSession(res, userId, expires) {
    const token = randomToken()
    const csrf = randomToken(18)
    const now = Date.now()
    const limit = expires == null ? renewalLimit(res.req, now) : null
    expires ??= nextExpiry(now, limit)
    sql.run('DELETE FROM sessions WHERE expires <= ?', now)
    sql.run('INSERT INTO sessions (hash,user_id,csrf,expires,renew_until) VALUES (?,?,?,?,?)', sha(token), userId, csrf, expires, limit)
    res.setHeader('Set-Cookie', cookie(token, Math.ceil((expires - now) / 1000)))
    return csrf
  }

  // 只有通过 CSRF 校验的前台续期请求才延长时限。轮询、心跳、后台任务都不会延期。
  function renewSession(req, res) {
    if (req.token || req.user.visitor) throw new HttpError(403, '需要正式登录会话 / Account session required')
    const value = sessionToken(req)
    const hash = sha(value)
    const now = Date.now()
    const row = sql.get('SELECT expires, renew_until FROM sessions WHERE hash=? AND user_id=? AND expires>?', hash, req.user.id, now)
    if (!row) throw new HttpError(401, '请重新登录 / Sign in again')
    const wait = renewInMs(row.expires, row.renew_until, now)
    if (wait !== 0) return { renewInMs: wait }
    const limit = row.renew_until ?? renewalLimit(req, now)
    const expires = nextExpiry(now, limit)
    // 保持 Cookie 和 CSRF 的值不变，已打开的窗口与协作连接无需重新授权。
    const changed = sql.run('UPDATE sessions SET expires=?, renew_until=? WHERE hash=? AND expires=? AND user_id=?',
      expires, limit, hash, row.expires, req.user.id)
    if (!changed.changes) throw new HttpError(409, '会话已变更 / Session changed')
    res.setHeader('Set-Cookie', cookie(value, Math.ceil((expires - now) / 1000)))
    return { renewInMs: renewInMs(expires, limit, now) }
  }

  function endSession(req, res) {
    const cookies = parseCookies(req.headers.cookie)
    for (const token of [cookies[COOKIE], cookies[LEGACY_COOKIE]]) if (token) sql.run('DELETE FROM sessions WHERE hash=?', sha(token))
    res.setHeader('Set-Cookie', [cookie('', 0), cookie('', 0, LEGACY_COOKIE)])
  }

  // The person as routes see them, with the languages chosen on the Account page (agents write in English unless chosen).
  const userOf = row => ({ id: row.id, email: row.email, name: row.name, isAdmin: Boolean(row.isAdmin), uiLanguage: row.uiLanguage ?? null, agentLanguage: row.agentLanguage === 'zh' ? 'zh' : 'en' })

  /** Resolve the caller from a session cookie or a `Bearer ml_…` personal access token (`sl_…` from before the rename works the same). */
  const tokenSeen = new Map()
  function identify(req) {
    const header = req.headers.authorization
    if (header?.startsWith('Bearer ')) {
      const token = header.slice(7).trim()
      const row = sql.get(`SELECT t.id AS tokenId, t.project_id AS projectId, t.scope, u.id, u.email, u.name, u.is_admin AS isAdmin, u.disabled, u.ui_language AS uiLanguage, u.agent_language AS agentLanguage
        FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=?`, sha(token))
      if (!row || row.disabled) throw new HttpError(401, '访问令牌无效 / invalid access token')
      // last_used is informational: one write a minute per token, not one per request.
      if (Date.now() - (tokenSeen.get(row.tokenId) ?? 0) > 60_000) {
        tokenSeen.set(row.tokenId, Date.now())
        sql.run('UPDATE tokens SET last_used=? WHERE id=?', new Date().toISOString(), row.tokenId)
      }
      return { user: userOf(row),
        token: { id: row.tokenId, projectId: row.projectId, scope: row.scope } }
    }
    const value = sessionToken(req)
    if (!value) return null
    const row = sql.get(`SELECT s.csrf, s.expires, s.renew_until, v.expires AS visitorExpiry, u.id, u.email, u.name, u.is_admin AS isAdmin, u.disabled, u.ui_language AS uiLanguage, u.agent_language AS agentLanguage
      FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN visitors v ON v.user_id=u.id WHERE s.hash=?`, sha(value))
    if (!row || row.expires <= Date.now() || row.disabled) return null
    const user = userOf(row)
    if (row.visitorExpiry != null) {
      if (row.visitorExpiry <= Date.now()) return null
      Object.assign(user, { visitor: true, expiresAt: row.visitorExpiry, isAdmin: false })
    }
    return { user, csrf: row.csrf, renewInMs: user.visitor ? undefined : renewInMs(row.expires, row.renew_until, Date.now()) }
  }

  // Signing in and signing up prove who one is with a password or a code, not with the cookie, so the cookie's CSRF
  // token is not asked for: a tab whose form was drawn signed out (another tab signed in since, or /api/me failed)
  // holds a live cookie and no token, and was refused. Cross-site posts carry no cookie anyway (SameSite=Lax).
  const credentialRoutes = new Set(['/auth/login', '/auth/register', '/auth/signup-code', '/auth/forgot-password', '/auth/reset-password'])

  /** Express middleware: attaches req.user; enforces CSRF on cookie-authenticated writes. */
  function middleware(req, res, next) {
    try {
      const identity = identify(req)
      req.user = identity?.user ?? null
      req.token = identity?.token ?? null
      req.csrf = identity?.csrf ?? null
      req.renewInMs = identity?.renewInMs
      // 访客登录还会移交现有记录，需要验证原会话的 CSRF 令牌。
      if (req.user && !req.token && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && (req.user.visitor || !credentialRoutes.has(req.path))) {
        if (req.get('x-csrf-token') !== req.csrf) throw new HttpError(403, 'CSRF 校验失败，请刷新页面 / CSRF check failed')
      }
      if (req.user?.visitor) visitors.request(req)
      next()
    } catch (error) {
      next(error)
    }
  }

  function issueToken(userId, { name, projectId = null, scope = 'ontology' }, request) {
    const token = `ml_${randomToken(30)}`
    const tokenId = crypto.randomUUID()
    sql.run('INSERT INTO tokens (hash,id,user_id,project_id,name,scope,created) VALUES (?,?,?,?,?,?,?)',
      sha(token), tokenId, userId, projectId, name, scope, new Date().toISOString())
    if (request && ['agent','full'].includes(scope)) sql.experienceGrant?.(userId,tokenId,request)
    return { id: tokenId, token }
  }

  return { startSession, renewSession, endSession, identify, middleware, issueToken, visitors }
}

// 个人令牌和 OAuth 授权只能提交 Agent 提案。编辑及审阅决定需要有 CSRF 校验的登录会话。
export function humanEdit(req, res, next) {
  if (req.token) return next(new HttpError(403, '请在 Miraleaf 中由人审阅，令牌只能提议修改 / Human review required in Miraleaf, even with scope "full". Use propose_edit or put_file.'))
  next()
}
