import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomToken } from './auth.mjs'
import { HttpError, requireValue, sha } from './model.mjs'

// SQLite 的备份不直接包含密钥。自托管可通过独立密钥管理系统注入同一把 32 字节密钥。
function vault(config) {
  let key
  function getKey() {
    if (key) return key
    const hex = config.env?.MIRALEAF_GITHUB_ENCRYPTION_KEY
    if (hex) {
      requireValue(/^[\da-f]{64}$/i.test(hex), '请检查 GitHub 加密密钥 / Check the GitHub encryption key.', 503)
      key = Buffer.from(hex, 'hex')
    } else {
      const file = join(config.dataDir, 'github.key')
      try { writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
      const bytes = readFileSync(file)
      requireValue(bytes.length === 32, '请检查 GitHub 加密密钥 / Check the GitHub encryption key.', 503)
      key = bytes
    }
    return key
  }
  function seal(owner, value) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', getKey(), nonce)
    cipher.setAAD(Buffer.from(owner))
    return Buffer.concat([nonce, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]).toString('base64')
  }
  function open(owner, sealed) {
    try {
      const blob = Buffer.from(sealed, 'base64')
      const decipher = createDecipheriv('aes-256-gcm', getKey(), blob.subarray(0, 12))
      decipher.setAAD(Buffer.from(owner))
      decipher.setAuthTag(blob.subarray(-16))
      return JSON.parse(Buffer.concat([decipher.update(blob.subarray(12, -16)), decipher.final()]).toString())
    } catch {
      throw new HttpError(409, '无法解密凭据，请检查服务器密钥或重新授权 / Check the server key or reconnect to GitHub.')
    }
  }
  return { seal, open }
}

export function githubAuth(sql, config, api) {
  const env = config.env ?? {}
  const slug = env.MIRALEAF_GITHUB_APP_SLUG
  const client_id = env.MIRALEAF_GITHUB_CLIENT_ID
  const client_secret = env.MIRALEAF_GITHUB_CLIENT_SECRET
  const install = client_id && client_secret && slug && /^[a-z0-9-]+$/i.test(slug)
    ? 'https://github.com/apps/' + slug + '/installations/new' : null
  const callback = () => config.publicUrl + '/api/github/callback'
  const { seal, open } = vault(config)
  const pending = new Map()
  const refreshing = new Map()
  const account = user => sql.get('SELECT login,github_id AS id FROM github_accounts WHERE user_id=?', user)
  function checkSession(user, csrf) {
    requireValue(sql.get('SELECT 1 FROM sessions WHERE user_id=? AND csrf=? AND expires>?', user, csrf, Date.now()),
      '请重新登录 / Please sign in again.', 401)
  }
  function start(user, project, csrf) {
    requireValue(install, '尚未配置 GitHub App / GitHub App is not configured.', 503)
    const state = randomToken()
    const verifier = randomToken()
    for (const [key, value] of pending) if (value.expires <= Date.now()) pending.delete(key)
    // 一次性 state 绑定发起授权的用户、登录会话和项目。新的授权使旧回调失效。
    pending.set(user, { state: sha(state), csrf: sha(csrf), project, verifier, expires: Date.now() + 600000 })
    const params = new URLSearchParams({ client_id, state, redirect_uri: callback(), code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') })
    return 'https://github.com/login/oauth/authorize?' + params
  }
  async function finish(user, csrf, state, code) {
    const entry = pending.get(user)
    requireValue(entry && entry.expires > Date.now() && entry.csrf === sha(csrf) && entry.state === sha(state) && !entry.used,
      '授权请求已过期，请返回项目重新连接 / Authorization expired. Return to the project and reconnect.', 403)
    entry.used = true
    try {
      requireValue(code, '已取消 GitHub 授权 / GitHub authorization cancelled.')
      const credentials = await api.exchange({ client_id, client_secret, code, redirect_uri: callback(), code_verifier: entry.verifier })
      const profile = await api.user(credentials.token)
      requireValue(Number.isSafeInteger(profile.id) && profile.login, 'GitHub 账号不可用 / GitHub account unavailable.', 403)
      requireValue(entry === pending.get(user) && ['owner','editor'].includes(sql.member(entry.project, user)),
        '请返回项目重新连接 / Return to the project and reconnect.', 403)
      checkSession(user, csrf)
      const current = account(user)
      requireValue(!current || current.id === profile.id,
        '请先断开之前的 GitHub 账号，再切换账号 / Disconnect your previous GitHub account before switching accounts.', 409)
      sql.run(`INSERT INTO github_accounts (user_id,github_id,login,secret) VALUES (?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET login=excluded.login, secret=excluded.secret`,
      user, profile.id, profile.login, seal('account:' + user, credentials))
    } finally {
      if (entry === pending.get(user)) pending.delete(user)
    }
  }
  async function token(user) {
    const row = sql.get('SELECT secret FROM github_accounts WHERE user_id=?', user)
    requireValue(install && row, '请先连接 GitHub / Connect to GitHub first.', 403)
    const owner = 'account:' + user
    const current = open(owner, row.secret)
    if (!current.expires || current.expires > Date.now() + 60000) return current.token
    requireValue(current.refresh, '请重新连接 GitHub / Reconnect to GitHub.', 403)
    // GitHub 每次轮换都会废弃旧的 refresh token。并发工具只发起一次刷新。
    if (!refreshing.has(user)) {
      const job = api.exchange({ client_id, client_secret, grant_type: 'refresh_token', refresh_token: current.refresh })
        .then(next => {
          const result = sql.run('UPDATE github_accounts SET secret=? WHERE user_id=? AND secret=?', seal(owner, next), user, row.secret)
          requireValue(result.changes, '连接已更改，请重试 / Connection changed. Try again.', 409)
          return next.token
        }).finally(() => refreshing.delete(user))
      refreshing.set(user, job)
    }
    return refreshing.get(user)
  }
  function disconnect(user) {
    pending.delete(user)
    sql.transaction(() => {
      sql.run('DELETE FROM github_bindings WHERE user_id=? AND installation IS NOT NULL', user)
      sql.run('DELETE FROM github_accounts WHERE user_id=?', user)
    })
  }
  return { install, start, finish, checkSession, account, disconnect, token, seal, open }
}
