import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpError, sha } from './model.mjs'

const scryptAsync = promisify(scrypt)
const SESSION_DAYS = 30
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
    if (index > 0) cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim())
  }
  return cookies
}

export function createAuth(sql, config) {
  const sessionToken = req => { const cookies = parseCookies(req.headers.cookie); return cookies[COOKIE] ?? cookies[LEGACY_COOKIE] }
  function cookie(value, maxAge, name = COOKIE) {
    return [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`,
      config.secureCookies ? 'Secure' : ''].filter(Boolean).join('; ')
  }

  function startSession(res, userId) {
    const token = randomToken()
    const csrf = randomToken(18)
    sql.run('DELETE FROM sessions WHERE expires < ?', Date.now())
    sql.run('INSERT INTO sessions (hash,user_id,csrf,expires) VALUES (?,?,?,?)', sha(token), userId, csrf,
      Date.now() + SESSION_DAYS * 86400_000)
    res.setHeader('Set-Cookie', cookie(token, SESSION_DAYS * 86400))
    return csrf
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
    const row = sql.get(`SELECT s.csrf, s.expires, u.id, u.email, u.name, u.is_admin AS isAdmin, u.disabled, u.ui_language AS uiLanguage, u.agent_language AS agentLanguage
      FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=?`, sha(value))
    if (!row || row.expires < Date.now() || row.disabled) return null
    return { user: userOf(row), csrf: row.csrf }
  }

  // Signing in and signing up prove who one is with a password or a code, not with the cookie, so the cookie's CSRF
  // token is not asked for: a tab whose form was drawn signed out (another tab signed in since, or /api/me failed)
  // holds a live cookie and no token, and was refused. Cross-site posts carry no cookie anyway (SameSite=Lax).
  const credentialRoutes = new Set(['/auth/login', '/auth/register', '/auth/signup-code'])

  /** Express middleware: attaches req.user; enforces CSRF on cookie-authenticated writes. */
  function middleware(req, res, next) {
    try {
      const identity = identify(req)
      req.user = identity?.user ?? null
      req.token = identity?.token ?? null
      req.csrf = identity?.csrf ?? null
      if (req.user && !req.token && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !credentialRoutes.has(req.path)) {
        if (req.get('x-csrf-token') !== req.csrf) throw new HttpError(403, 'CSRF 校验失败，请刷新页面 / CSRF check failed')
      }
      next()
    } catch (error) {
      next(error)
    }
  }

  function issueToken(userId, { name, projectId = null, scope = 'ontology' }) {
    const token = `ml_${randomToken(30)}`
    const tokenId = crypto.randomUUID()
    sql.run('INSERT INTO tokens (hash,id,user_id,project_id,name,scope,created) VALUES (?,?,?,?,?,?,?)',
      sha(token), tokenId, userId, projectId, name, scope, new Date().toISOString())
    return { id: tokenId, token }
  }

  return { startSession, endSession, identify, middleware, issueToken }
}
