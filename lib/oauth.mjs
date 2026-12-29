import { createHash, randomUUID } from 'node:crypto'
import express from 'express'
import { z } from 'zod'
import { HttpError, parse, requireValue, sha } from './model.mjs'
import { randomToken } from './auth.mjs'

/**
 * OAuth 2.1 for agents that connect to the MCP endpoint by its address alone
 * (`claude mcp add --transport http miraleaf https://…/api/sdk/mcp`): the
 * endpoint answers 401 with where its metadata is (RFC 9728), the client
 * registers itself (RFC 7591), sends the person to a consent page in the app
 * with a PKCE challenge, and exchanges the code it gets back for a token.
 *
 * What a client receives is an ordinary access token of the person's — scope
 * `agent` unless they choose `full`, bound to a project when they choose one
 * or when the address it connects to names one — listed under Account →
 * Access tokens, named after the client, and revoked there. It does not
 * expire, so there is no refresh token. Only clients that wait on this
 * computer (http://localhost, 127.0.0.1, [::1]) or on an https address can be
 * sent a code.
 *
 * Anyone may register a client under any name and send a signed-in person a
 * link to the consent page, so one click there must not give the account
 * away: a `full` token is only ever issued bound to one project, `full` is
 * never chosen beforehand by the request, and a client that waits on another
 * site is shown as that site, not under the name it gave itself.
 */

const CODE_MINUTES = 10
const RECENT_GRANT_MS = 10 * 60_000
const loopback = /^(http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]))(?::\d{1,5})?(?=\/|\?|$)/i

function redirectAllowed(uri) {
  let url
  try { url = new URL(uri) } catch { return false }
  if (url.hash) return false
  return url.protocol === 'https:' || loopback.test(uri)
}

// RFC 8252 allows native clients to choose a port when the browser opens.
function redirectMatches(registered, requested) {
  if (registered === requested) return true
  return loopback.test(registered) && loopback.test(requested) && redirectAllowed(requested)
    && registered.replace(loopback, '$1') === requested.replace(loopback, '$1')
}

/** S256: the challenge is the verifier's SHA-256, base64url without padding. */
const challengeOf = verifier => createHash('sha256').update(verifier).digest('base64url')

export function createOAuth({ sql, auth, config, projects }) {
  const primary = () => String(config.publicUrl ?? '').replace(/\/+$/, '')
  const aliases = new Map((config.publicUrlAliases ?? []).map(origin => [new URL(origin).host, origin]))
  const base = req => aliases.get(req?.get('host')?.toLowerCase()) ?? primary()
  const attempts = new Map()
  const limited = (bucket, limit, windowMs) => {
    const now = Date.now()
    if (attempts.size > 10_000) for (const [key, entry] of attempts) if (entry.reset < now) attempts.delete(key)
    const entry = attempts.get(bucket)
    if (!entry || entry.reset < now) { attempts.set(bucket, { count: 1, reset: now + windowMs }); return false }
    entry.count += 1
    return entry.count > limit
  }

  /** What the MCP endpoint (one of them: a project's, or the person's own) says about its protection. */
  function resourceMetadata(resourcePath = '/api/sdk/mcp', req) {
    const origin = base(req)
    return {
      resource: `${origin}${resourcePath}`, authorization_servers: [origin], scopes_supported: ['agent'], bearer_methods_supported: ['header'],
      resource_name: 'Miraleaf', resource_documentation: `${primary()}/help/agents`,
    }
  }

  function serverMetadata(req) {
    const origin = base(req)
    return {
      issuer: origin, authorization_endpoint: `${origin}/oauth/authorize`, token_endpoint: `${origin}/oauth/token`, registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['agent', 'full'], service_documentation: `${primary()}/help/agents`,
    }
  }

  const registration = z.object({
    client_name: z.string().trim().max(80).optional(),
    redirect_uris: z.array(z.string().max(500)).min(1).max(10),
    grant_types: z.array(z.string()).optional(), response_types: z.array(z.string()).optional(), token_endpoint_auth_method: z.string().optional(), scope: z.string().optional(),
  }).loose()

  function register(input) {
    const body = parse(registration, input)
    const bad = body.redirect_uris.find(uri => !redirectAllowed(uri))
    if (bad) throw Object.assign(new HttpError(400, `redirect_uri not allowed: ${bad} (http://localhost or https only)`), { oauth: 'invalid_redirect_uri' })
    if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== 'none') throw Object.assign(new HttpError(400, 'only public clients (token_endpoint_auth_method none) are registered'), { oauth: 'invalid_client_metadata' })
    const clientId = randomUUID()
    const name = (body.client_name || 'MCP client').replace(/[\u0000-\u001f]/g, '').slice(0, 80)
    sql.run('INSERT INTO oauth_clients (id,name,redirect_uris,created) VALUES (?,?,?,?)', clientId, name, JSON.stringify(body.redirect_uris), new Date().toISOString())
    return { client_id: clientId, client_name: name, redirect_uris: body.redirect_uris, grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none', client_id_issued_at: Math.floor(Date.now() / 1000) }
  }

  function clientOf(clientId) {
    const row = sql.get('SELECT id, name, redirect_uris FROM oauth_clients WHERE id=?', String(clientId ?? ''))
    return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) } : null
  }

  /** A project the resource names (…/api/sdk/projects/<id>/mcp), if any. */
  const projectIn = resource => String(resource ?? '').match(/\/api\/sdk\/projects\/([0-9a-f-]{36})\/mcp$/i)?.[1] ?? null

  const request = z.object({
    client_id: z.string().max(80), redirect_uri: z.string().max(500), response_type: z.literal('code'),
    code_challenge: z.string().min(43).max(128), code_challenge_method: z.literal('S256'), state: z.string().max(500).optional(),
    scope: z.string().max(200).optional(), resource: z.string().max(500).optional(),
  })

  /** What the consent page shows: who asks, where the answer goes, for which project. Refuses a request that cannot be answered. */
  function describe(user, input) {
    const asked = parse(request, input)
    const client = clientOf(asked.client_id)
    requireValue(client, '未知的客户端 / unknown client: register it first', 400)
    requireValue(client.redirectUris.some(uri => redirectMatches(uri, asked.redirect_uri)), 'redirect_uri 未登记 / redirect_uri was not registered by this client', 400)
    const projectId = projectIn(asked.resource)
    const project = projectId ? sql.get('SELECT p.id, p.name, m.role FROM projects p JOIN members m ON m.project_id=p.id AND m.user_id=? WHERE p.id=?', user.id, projectId) : null
    if (projectId) requireValue(project, '你不是这个项目的成员 / you are not a member of the project this agent asks for', 403)
    const local = loopback.test(asked.redirect_uri)
    // 同名只能用来提示，不能用来识别客户端或复用凭证。另一个窗口可能刚获批、还没换取令牌。
    const recentGrant = local && !!project && !!sql.get(`
      SELECT 1 FROM tokens WHERE user_id=? AND project_id=? AND name=? AND scope IN ('agent','full') AND created>=?
      UNION ALL
      SELECT 1 FROM oauth_codes c JOIN oauth_clients a ON a.id=c.client_id
        WHERE c.user_id=? AND c.project_id=? AND a.name=? AND c.expires>?
      LIMIT 1`,
      user.id, project.id, client.name, new Date(Date.now() - RECENT_GRANT_MS).toISOString(),
      user.id, project.id, client.name, Date.now())
    // 之前验证过的同名连接只用于提醒，不向客户端公开凭证，也不自动复用。
    const existingGrant = local && !!project && !!sql.get(`SELECT 1 FROM tokens
      WHERE user_id=? AND project_id=? AND name=? COLLATE NOCASE AND scope IN ('agent','full') LIMIT 1`,
      user.id,project.id,client.name)
    return {
      // `local`: the client waits on this computer; otherwise it is the site in `redirect` that is being let in.
      client: { id: client.id, name: client.name }, redirect: new URL(asked.redirect_uri).origin, local, scope: 'agent', project,
      recentGrant,existingGrant,
      projects: project ? [] : sql.all('SELECT p.id, p.name, m.role FROM projects p JOIN members m ON m.project_id=p.id AND m.user_id=? ORDER BY p.updated DESC LIMIT 100', user.id),
    }
  }

  /** The person's answer: a code for the client (where to send the browser), or the refusal. */
  function decide(user, input, req) {
    const body = parse(request.extend({
      approve: z.boolean(), project_id: z.uuid().nullable().optional(), chosen_scope: z.enum(['agent', 'full']).default('agent'),
      check_recent: z.boolean().optional(),
    }), input)
    const shown = describe(user, body)
    const target = new URL(body.redirect_uri)
    if (body.state !== undefined) target.searchParams.set('state', body.state)
    target.searchParams.set('iss', base(req))
    if (!body.approve) { target.searchParams.set('error', 'access_denied'); return { redirect: target.toString() } }
    // 两个页面可能在第一次授权前就已打开。在签发前再次检查，兼容原有的授权客户端。
    if (body.check_recent && (shown.recentGrant || shown.existingGrant)) return { recentGrant: true }
    const projectId = shown.project?.id ?? body.project_id ?? null
    requireValue(body.chosen_scope === 'agent' || projectId, '完全访问需要选定一个项目 / full access is given for one project: choose it', 400)
    // A token never has more than its person's role: a full token needs edit rights where it is bound.
    if (projectId) projects.access(projectId, user, body.chosen_scope === 'agent' ? 'viewer' : 'editor')
    const code = randomToken(32)
    sql.run('DELETE FROM oauth_codes WHERE expires < ?', Date.now())
    sql.run('INSERT INTO oauth_codes (hash,client_id,user_id,project_id,scope,redirect_uri,challenge,expires) VALUES (?,?,?,?,?,?,?,?)',
      sha(code), shown.client.id, user.id, projectId, body.chosen_scope, body.redirect_uri, body.code_challenge, Date.now() + CODE_MINUTES * 60_000)
    target.searchParams.set('code', code)
    return { redirect: target.toString() }
  }

  /** The code for a token, once, with the verifier of its challenge. */
  function exchange(input, req) {
    const body = parse(z.object({ grant_type: z.string(), code: z.string().max(200).optional(), redirect_uri: z.string().max(500).optional(), client_id: z.string().max(80).optional(), code_verifier: z.string().min(43).max(128).optional(), resource: z.string().max(500).optional() }).loose(), input)
    const fail = (error, description, status = 400) => { throw Object.assign(new HttpError(status, description), { oauth: error }) }
    if (body.grant_type !== 'authorization_code') fail('unsupported_grant_type', 'only authorization_code is supported')
    if (!body.code || !body.code_verifier || !body.client_id || !body.redirect_uri) fail('invalid_request', 'code, code_verifier, client_id and redirect_uri are required')
    const row = sql.get('SELECT * FROM oauth_codes WHERE hash=?', sha(body.code))
    // A code is used once, whatever comes of it.
    if (row) sql.run('DELETE FROM oauth_codes WHERE hash=?', row.hash)
    if (!row || row.expires < Date.now()) fail('invalid_grant', 'the code is unknown, used or expired')
    if (row.client_id !== body.client_id || row.redirect_uri !== body.redirect_uri) fail('invalid_grant', 'the code was issued to another client or redirect_uri')
    if (challengeOf(body.code_verifier) !== row.challenge) fail('invalid_grant', 'code_verifier does not match the code_challenge')
    const client = clientOf(row.client_id)
    sql.run('UPDATE oauth_clients SET last_used=? WHERE id=?', new Date().toISOString(), row.client_id)
    const { token } = auth.issueToken(row.user_id, { name: client?.name ?? 'MCP client', projectId: row.project_id, scope: row.scope }, req)
    return { access_token: token, token_type: 'Bearer', scope: row.scope }
  }

  /** The routes outside /api (metadata, registration, token): no session, no CSRF; answers as OAuth clients expect. */
  function mount(app) {
    const oauthError = (res, error) => {
      if (error instanceof HttpError && error.oauth) return res.status(error.status).json({ error: error.oauth, error_description: error.message })
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.status === 429 ? 'slow_down' : 'invalid_request', error_description: error.message })
      console.error('[oauth]', error)
      res.status(500).json({ error: 'server_error' })
    }
    const cors = (req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type, mcp-protocol-version'); if (req.method === 'OPTIONS') return res.status(204).end(); next() }
    app.get(/^\/\.well-known\/oauth-protected-resource(\/.*)?$/, cors, (req, res) => {
      const suffix = req.params[0] || '/api/sdk/mcp'
      if (!/^\/api\/sdk(\/projects\/[0-9a-f-]{36})?\/mcp$/i.test(suffix)) return res.status(404).json({ error: 'not_found' })
      res.json(resourceMetadata(suffix, req))
    })
    app.get(['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration'], cors, (req, res) => res.json(serverMetadata(req)))
    app.options(['/oauth/register', '/oauth/token'], cors)
    app.post('/oauth/register', cors, express.json({ limit: '32kb' }), (req, res) => {
      try {
        if (limited(`register|${req.ip}`, 30, 3_600_000)) throw new HttpError(429, 'too many registrations: try again later')
        res.status(201).json(register(req.body))
      } catch (error) { oauthError(res, error) }
    })
    app.post('/oauth/token', cors, express.urlencoded({ extended: false, limit: '16kb' }), express.json({ limit: '16kb' }), (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      try {
        if (limited(`token|${req.ip}`, 60, 900_000)) throw new HttpError(429, 'too many attempts: try again later')
        res.json(exchange(req.body ?? {},req))
      } catch (error) { oauthError(res, error) }
    })
  }

  /** Where a client that was refused for want of a token learns how to get one (RFC 9728 §5.1). */
  const challenge = (path, req) => `Bearer resource_metadata="${base(req)}/.well-known/oauth-protected-resource${path}"`

  return { mount, describe, decide, exchange, register, resourceMetadata, serverMetadata, challenge }
}
