import { randomInt, timingSafeEqual } from 'node:crypto'
import { HttpError, lru, sha } from './model.mjs'
import { hashPassword, invalidateSessions, verifyPassword } from './auth.mjs'

/**
 * Mail the server sends, and the code a sign-up needs. Both are off unless
 * MIRALEAF_SMTP_URL names an SMTP server (`smtps://user:password@host:465`,
 * or `smtp://…:587` with STARTTLS); then an account can only be made with the
 * code mailed to its address, and one mailbox makes one account.
 */

/**
 * One mailbox, however it is written: lower case, `+tag` dropped, and for
 * Gmail the dots too (they all reach the same inbox).
 */
export function canonicalEmail(email) {
  const [local = '', domain = ''] = String(email).trim().toLowerCase().split(/@(?=[^@]*$)/)
  let name = local.split('+')[0]
  const host = domain === 'googlemail.com' ? 'gmail.com' : domain
  if (host === 'gmail.com') name = name.replaceAll('.', '')
  return `${name}@${host}`
}

/** The SMTP transport, made on first use. `transport` stands in for it in tests that need no server. */
export function createMailer(config, { transport = null } = {}) {
  const url = config.mail?.url ?? ''
  let made = transport
  const from = () => config.mail?.from || `${config.siteName ?? 'Miraleaf'} <no-reply@${new URL(config.publicUrl || 'http://localhost').hostname}>`
  return {
    ready: Boolean(url || transport),
    async send({ to, subject, text, html, replyTo }) {
      if (!made) {
        if (!url) throw new HttpError(503, '本站未配置发信 / this server sends no mail')
        const { default: nodemailer } = await import('nodemailer')
        made = nodemailer.createTransport(url)
      }
      await made.sendMail({ from: from(), to, subject, text, ...(html ? { html } : {}), ...(replyTo ? { replyTo } : {}) })
    },
  }
}

const MINUTES = 10
const RESEND_MS = 60_000
const PER_DAY = 5
const TRIES = 5

// Reserve before waiting on SMTP. Keep sign-up and recovery limits independent.
function codeLimit() {
  const sent = lru(20_000)
  return (key, now) => {
    const recent = (sent.get(key) ?? []).filter(time => now - time < 86_400_000)
    if (recent.length && now - recent.at(-1) < RESEND_MS) return '刚发过，请一分钟后再试 / sent a moment ago: try again in a minute'
    if (recent.length >= PER_DAY) return '今天发得太多了，请明天再试 / too many today: try again tomorrow'
    sent.set(key, [...recent, now])
    return null
  }
}

/**
 * The code a sign-up gives to show the address is the person's own: six
 * digits mailed to it, good for ten minutes and five tries, one live code per
 * address (asking again replaces it), asked for at most once a minute and five
 * times a day per address.
 */
export function createSignupCodes({ config, sql, mailer }) {
  const limit = codeLimit()
  const digest = (email, code) => Buffer.from(sha(`${email}:${code}`), 'hex')

  /** Whether a sign-up needs a code: when the server can mail one, for every account but the first (whoever set the server up). */
  const required = () => mailer.ready && sql.hasAccounts()

  /** Refuse an address that already has an account, written this way or another. */
  function available(email) {
    if (sql.get('SELECT id FROM users WHERE email=?', email)) throw new HttpError(409, '该邮箱已注册 / email already registered')
    if (sql.get('SELECT id FROM users WHERE email_key=?', canonicalEmail(email))) throw new HttpError(409, '这个邮箱已经注册过账户 / this mailbox already has an account')
  }

  async function send(email, { language = 'zh' } = {}) {
    if (!mailer.ready) throw new HttpError(503, '本站未配置发信 / this server sends no mail')
    available(email)
    const now = Date.now()
    // Counted by mailbox, however the address is spelled (a.b+tag@gmail.com is ab@gmail.com).
    const limited = limit(canonicalEmail(email), now)
    if (limited) throw new HttpError(429, limited)
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    const hash = digest(email, code).toString('hex')
    sql.run('DELETE FROM signup_codes WHERE expires<?', now - 86_400_000)
    sql.run(`INSERT INTO signup_codes (email,hash,expires,tries) VALUES (?,?,?,0)
      ON CONFLICT(email) DO UPDATE SET hash=excluded.hash, expires=excluded.expires, tries=0`, email, hash, now + MINUTES * 60_000)
    const site = config.siteName ?? 'Miraleaf'
    const zh = language !== 'en'
    try {
      await mailer.send({
        to: email,
        subject: zh ? `${site} 注册验证码 ${code}` : `${site} sign-up code ${code}`,
        text: zh
          ? `你的注册验证码是：${code}\n\n${MINUTES} 分钟内有效。如果不是你在 ${site} 注册，忽略这封邮件即可。\n`
          : `Your sign-up code is: ${code}\n\nIt is valid for ${MINUTES} minutes. If you did not sign up at ${site}, ignore this message.\n`,
      })
    } catch {
      sql.run('DELETE FROM signup_codes WHERE email=? AND hash=?', email, hash)
      console.warn('[mail] sign-up code not sent')
      throw new HttpError(502, '验证码邮件没有发出，请稍后再试 / the code could not be mailed: try again later')
    }
    return { sent: true, email, minutes: MINUTES }
  }

  /** Check the code given with a sign-up and use it up; throws when it is missing, wrong, expired or tried too often. */
  function redeem(email, code) {
    if (!code) throw new HttpError(400, '请填写邮箱验证码 / enter the code mailed to you', 'code')
    const row = sql.get('SELECT hash, expires, tries FROM signup_codes WHERE email=?', email)
    if (!row || row.expires < Date.now() || row.tries >= TRIES) throw new HttpError(400, '验证码已失效，请重新获取 / the code has expired: get a new one', 'code')
    if (!timingSafeEqual(Buffer.from(row.hash, 'hex'), digest(email, code))) {
      sql.run('UPDATE signup_codes SET tries=tries+1 WHERE email=?', email)
      throw new HttpError(400, '验证码不对 / wrong code', 'code')
    }
    sql.run('DELETE FROM signup_codes WHERE email=?', email)
  }

  return { required, available, send, redeem }
}

/** Recovery only uses the exact address on an enabled, verified password account.
 * An invitation or a sign-up code never authorizes a password change. */
export function createPasswordResets({ config, sql, mailer }) {
  const limit = codeLimit()
  const site = config.siteName ?? 'Miraleaf'
  const eligible = 'email=? AND email_verified IS NOT NULL AND password IS NOT NULL AND disabled=0'
  const invalid = () => new HttpError(400, '重置验证码有误或已失效，请重新获取 / invalid or expired reset code, request a new one', 'code')

  async function send(email, language) {
    const user = sql.get(`SELECT id, password FROM users WHERE ${eligible}`, email)
    if (!user || limit(user.id, Date.now())) return
    const code = String(randomInt(100_000_000)).padStart(8, '0')
    const hash = await hashPassword(code)
    // A password change or account suspension while hashing cancels this request.
    const now = Date.now()
    sql.run('DELETE FROM password_resets WHERE expires<=?', now)
    const issued = sql.run(`INSERT INTO password_resets (user_id,hash,expires)
      SELECT id,?,? FROM users WHERE ${eligible} AND id=? AND password=?
      ON CONFLICT(user_id) DO UPDATE SET hash=excluded.hash, expires=excluded.expires, tries=0`,
    hash, now + MINUTES * 60_000, email, user.id, user.password)
    if (!issued.changes) return
    const en = language === 'en'
    try {
      // Only the configured site goes into the link. The code stays in the message.
      const page = new URL('/reset-password', config.publicUrl).href
      await mailer.send({
        to: email,
        subject: en ? `${site} password reset` : `${site} 重置密码`,
        text: en
          ? `Your password reset code is ${code}. It expires in ${MINUTES} minutes.\n\nEnter it at ${page}\n\nDo not share this code. If you did not request a reset, ignore this email.`
          : `你的密码重置验证码是 ${code}，${MINUTES} 分钟内有效。\n\n请在重置密码页面输入验证码并设置新密码。\n${page}\n\n请勿将验证码告诉他人。如果你没有申请重置密码，请忽略此邮件。`,
      })
    } catch (error) {
      sql.run('DELETE FROM password_resets WHERE user_id=? AND hash=?', user.id, hash)
      throw error
    }
  }

  async function reset({ email, code, password, language }) {
    // Reserve the attempt before the asynchronous verification. Missing codes take the dummy scrypt path too.
    const row = sql.get(`UPDATE password_resets SET tries=tries+1
      WHERE user_id=(SELECT id FROM users WHERE ${eligible}) AND expires>? AND tries<?
      RETURNING user_id, hash`, email, Date.now(), TRIES)
    if (!await verifyPassword(code, row?.hash)) throw invalid()
    const hash = await hashPassword(password)
    sql.transaction(() => {
      // Only one submission wins. Check again after hashing in case the code expired or was replaced.
      const changed = sql.run(`UPDATE users SET password=? WHERE ${eligible} AND id=?
        AND EXISTS (SELECT 1 FROM password_resets WHERE user_id=users.id AND hash=? AND expires>?)`,
      hash, email, row.user_id, row.hash, Date.now())
      if (!changed.changes) throw invalid()
      invalidateSessions(sql, row.user_id, { revokeTokens: true })
    })
    const en = language === 'en'
    mailer.send({
      to: email,
      subject: en ? `${site} password changed` : `${site} 密码已更改`,
      text: en
        ? 'Your password was reset. All sessions and access tokens have been revoked. If this was not you, contact your administrator immediately.'
        : '你的密码已重置，所有设备已退出登录，访问令牌已撤销。如果不是你本人操作，请立即联系管理员。',
    }).catch(() => console.warn('[mail] password reset notification not sent'))
  }

  return { send, reset }
}
