import { HttpError } from './model.mjs'

/**
 * Invitations the server mails for someone: to a project (the invite link) or
 * to a shared library collection (a note to accept it in the library). Only
 * where the server sends mail (lib/email.mjs). One person mails at most
 * PER_DAY of them a day, everyone together ALL_PER_DAY, and the same address
 * about the same project or collection once a minute, so the server's mail
 * cannot be turned into a way to write to anyone. A place is taken before the
 * message goes out (and given back if it does not), so requests side by side
 * cannot pass the count together. What the inviter typed (their name, the
 * title) is shown without the links in it: the message comes from the
 * server's own address and must not carry someone's link under it.
 *
 * The message is HTML with a plain-text copy. The HTML holds no image, not
 * even an inline one: the mark is drawn with a coloured cell, so nothing is
 * fetched when the message is opened and nothing is blocked.
 */
const PER_DAY = 30
const ALL_PER_DAY = 1000
const SAME_ADDRESS_MS = 60_000

export function createInviteMail({ config, mailer }) {
  const sent = new Map()
  const last = new Map()
  let everyone = []
  const allPerDay = Number(config.inviteMailsPerDay) > 0 ? Number(config.inviteMailsPerDay) : ALL_PER_DAY

  /** Throws when the person has mailed too many today, or this address about the same thing (`about`) a moment ago. */
  function check(senderId, to, about) {
    const now = Date.now()
    const today = (sent.get(senderId) ?? []).filter(time => now - time < 86_400_000)
    sent.set(senderId, today)
    if (now - (last.get(`${senderId}|${to}|${about}`) ?? 0) < SAME_ADDRESS_MS) throw new HttpError(429, '刚给这个邮箱发过，请一分钟后再试 / mailed to this address a moment ago: try again in a minute')
    if (today.length >= PER_DAY) throw new HttpError(429, '今天发出的邀请太多了，请明天再试 / too many invitations today: try again tomorrow')
    everyone = everyone.filter(time => now - time < 86_400_000)
    if (everyone.length >= allPerDay) throw new HttpError(429, '本站今天发出的邀请邮件已达上限，请明天再试，或复制邀请链接 / this server has mailed its invitations for today: try again tomorrow, or copy the invite link')
  }

  async function send(sender, to, about, message) {
    check(sender.id, to, about)
    // Counted before it is sent: nothing else can take this place while the mail server answers.
    const now = Date.now()
    const key = `${sender.id}|${to}|${about}`
    const before = last.get(key)
    sent.get(sender.id).push(now)
    everyone.push(now)
    last.set(key, now)
    if (last.size > 10_000) for (const [other, time] of last) if (now - time > SAME_ADDRESS_MS) last.delete(other)
    try {
      await mailer.send({ to, replyTo: sender.email, ...message })
    } catch (error) {
      const mine = sent.get(sender.id) ?? []
      if (mine.includes(now)) mine.splice(mine.indexOf(now), 1)
      if (everyone.includes(now)) everyone.splice(everyone.indexOf(now), 1)
      if (before === undefined) last.delete(key); else last.set(key, before)
      console.warn('[mail] invitation not sent:', error.message)
      throw new HttpError(502, '邀请邮件没有发出，请稍后再试 / the invitation could not be mailed: try again later')
    }
  }

  const common = language => ({ site: config.siteName ?? 'Miraleaf', home: config.publicUrl, language })
  return {
    get ready() { return mailer.ready },
    check,
    /** A project's invite link, mailed to `to`. */
    project: ({ sender, to, about, title, role, url, expires, language }) =>
      send(sender, to, about, inviteMessage({ ...common(language), kind: 'project', inviter: sender, title, role, url, expires })),
    /** A note that someone shared a collection with `to`, who accepts it in the library. */
    collection: ({ sender, to, about, title, role, language }) =>
      send(sender, to, about, inviteMessage({ ...common(language), kind: 'collection', inviter: sender, title, role, url: `${config.publicUrl}/library` })),
  }
}

const words = {
  zh: {
    eyebrow: { project: '项目邀请', collection: '文献集邀请' },
    subject: { project: (who, what) => `${who} 邀请你加入项目「${what}」`, collection: (who, what) => `${who} 邀请你加入文献集「${what}」` },
    invites: '邀请你加入',
    role: { editor: '可编辑', viewer: '只读' },
    can: {
      project: { editor: '可以编辑正文、评论、处理修改建议', viewer: '可以阅读全文、发表评论' },
      collection: { editor: '可以添加论文、写笔记', viewer: '可以阅读其中的论文和笔记' },
    },
    button: { project: '加入项目', collection: '查看邀请' },
    until: date => `链接在 ${date} 前有效`,
    accept: '登录后在文献库里接受即可',
    features: {
      project: [['在页面上直接改', '文字、表格、公式，都在排好的页面上编辑'], ['与 AI 一起修改', '审稿意见和修改建议，逐条接受'], ['多人实时协作', '同时编辑、评论、讨论']],
      collection: [['一处收藏', '论文、网页、帖子都在这里'], ['与 AI 一起读', '划一段话就能提问、提炼要点'], ['一键引用', '按投稿目标生成 BibTeX']],
    },
    inside: site => `在 ${site} 里`,
    fallback: '按钮打不开时，把这个链接复制到浏览器：',
    footer: (site, who) => `这封邮件由 ${site} 代 ${who} 发出。如果你不认识对方，忽略即可。`,
    date: { locale: 'zh-CN' },
  },
  en: {
    eyebrow: { project: 'Project invitation', collection: 'Collection invitation' },
    subject: { project: (who, what) => `${who} invited you to the project “${what}”`, collection: (who, what) => `${who} invited you to the collection “${what}”` },
    invites: 'invited you to join',
    role: { editor: 'Can edit', viewer: 'Read only' },
    can: {
      project: { editor: 'Edit the text, comment, act on suggestions', viewer: 'Read the paper and comment on it' },
      collection: { editor: 'Add papers and write notes', viewer: 'Read its papers and notes' },
    },
    button: { project: 'Join the project', collection: 'See the invitation' },
    until: date => `The link is valid until ${date}`,
    accept: 'Sign in and accept it in your library',
    features: {
      project: [['Edit on the page', 'Text, tables and formulas, edited where they stand'], ['Revise with AI', 'Reviews and suggestions, accepted one by one'], ['Write together', 'Edit, comment and discuss at the same time']],
      collection: [['One place', 'Papers, web pages and posts together'], ['Read with AI', 'Ask about a passage, pull out the points'], ['Cite in a click', 'BibTeX in the style of your venue']],
    },
    inside: site => `In ${site}`,
    fallback: 'If the button does not open, copy this link into your browser:',
    footer: (site, who) => `Sent by ${site} on behalf of ${who}. If you do not know them, you can ignore this message.`,
    date: { locale: 'en-US' },
  },
}

const color = { paper: '#f4f2ec', card: '#ffffff', ink: '#1c1d1a', ink2: '#4a4c46', ink3: '#8a8b84', line: '#e2ded3', soft: '#fbfaf6', leaf: '#3b3fa6', leafSoft: '#e8e9f8', amber: '#b97a12', blue: '#2c5d86' }
const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',Helvetica,Arial,sans-serif"
const serif = "Georgia,'Times New Roman',serif"
const mono = "'SF Mono',Menlo,Consolas,monospace"

const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
// A name or title as one line: nothing in it may break a header or the layout.
// Nor a link: what looks like an address is left out.
const oneLine = (value, max) => {
  const flat = String(value ?? '').replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, '…').replace(/\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/\S*/gi, '…').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** The subject, the plain text and the HTML of one invitation. */
export function inviteMessage({ kind, site, home, language, inviter, title, role, url, expires = null }) {
  const lang = language === 'en' ? 'en' : 'zh'
  const say = words[lang]
  const who = oneLine(inviter.name, 80) || inviter.email
  const what = oneLine(title, 120)
  const date = expires ? new Date(expires).toLocaleDateString(say.date.locale, { year: 'numeric', month: 'long', day: 'numeric' }) : ''
  const note = kind === 'project' ? say.until(date) : say.accept
  const roleName = say.role[role]
  const can = say.can[kind][role]
  const features = say.features[kind]
  const subject = say.subject[kind](who, what)
  const host = home ? new URL(home).host : ''

  const text = [
    lang === 'zh' ? `${who}（${inviter.email}）${say.invites}：` : `${who} (${inviter.email}) ${say.invites}:`,
    '',
    `  ${what}`,
    `  ${roleName} · ${can}`,
    '',
    `${say.button[kind]}${lang === 'zh' ? '：' : ': '}${url}`,
    note,
    '',
    '—',
    say.footer(site, who),
    home ?? '',
  ].join('\n') + '\n'

  const initial = escape((Array.from(who)[0] ?? '?').toUpperCase())
  // Small capitals for the labels in English; Chinese has none, and the site's name keeps its own letters there.
  const upper = lang === 'zh' ? '' : 'text-transform:uppercase;'
  const titleFont = lang === 'zh' ? `font-family:${sans};font-weight:600;letter-spacing:0.02em;font-size:26px;` : `font-family:${serif};font-weight:400;font-size:30px;`
  const dots = [color.leaf, color.amber, color.blue]
  const featureRows = features.map(([head, body], index) => `
              <tr>
                <td width="18" valign="top" style="padding:9px 0 0;font-size:0;line-height:0;"><div style="width:8px;height:8px;border-radius:4px;background:${dots[index]};font-size:0;line-height:0;">&nbsp;</div></td>
                <td style="padding:2px 0 8px;font-family:${sans};font-size:14px;line-height:1.5;color:${color.ink2};"><strong style="color:${color.ink};font-weight:600;">${escape(head)}</strong><span style="color:${color.ink3};"> · ${escape(body)}</span></td>
              </tr>`).join('')

  const html = `<!DOCTYPE html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${color.paper};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escape(`${roleName} · ${note}`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${color.paper}" style="background:${color.paper};">
  <tr><td align="center" style="padding:36px 16px 40px;">
    <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
      <tr><td style="padding:0 4px 18px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td width="28" height="28" align="center" valign="middle" bgcolor="${color.leaf}" style="width:28px;height:28px;border-radius:8px;background:${color.leaf};">
            <div style="width:13px;height:13px;margin:0 auto;background:#ffffff;border-radius:13px 0 13px 0;font-size:0;line-height:0;">&nbsp;</div>
          </td>
          <td style="padding-left:10px;font-family:${serif};font-size:22px;line-height:28px;color:${color.ink};">${escape(site)}</td>
        </tr></table>
      </td></tr>
      <tr><td bgcolor="${color.card}" style="background:${color.card};border:1px solid ${color.line};border-radius:14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td style="padding:34px 36px 0;">
            <div style="font-family:${sans};font-size:12px;font-weight:600;letter-spacing:0.12em;${upper}color:${color.leaf};">${escape(say.eyebrow[kind])}</div>
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;"><tr>
              <td width="40" height="40" align="center" valign="middle" bgcolor="${color.leafSoft}" style="width:40px;height:40px;border-radius:20px;background:${color.leafSoft};font-family:${sans};font-size:17px;font-weight:600;color:${color.leaf};">${initial}</td>
              <td style="padding-left:12px;font-family:${sans};line-height:1.35;">
                <div style="font-size:15px;color:${color.ink};"><strong style="font-weight:600;">${escape(who)}</strong> <span style="color:${color.ink2};">${escape(say.invites)}</span></div>
                <div style="font-size:13px;color:${color.ink3};"><a href="mailto:${escape(inviter.email)}" style="color:${color.ink3};text-decoration:none;">${escape(inviter.email)}</a></div>
              </td>
            </tr></table>
            <h1 style="margin:22px 0 14px;${titleFont}line-height:1.25;color:${color.ink};word-break:break-word;">${escape(what)}</h1>
            <div style="font-family:${sans};font-size:13px;line-height:1.6;color:${color.ink2};">
              <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${color.leafSoft};color:${color.leaf};font-weight:600;font-size:12px;">${escape(roleName)}</span>
              <span style="padding-left:6px;">${escape(can)}</span>
            </div>
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 12px;"><tr>
              <td bgcolor="${color.leaf}" style="border-radius:8px;background:${color.leaf};">
                <a href="${escape(url)}" target="_blank" style="display:inline-block;padding:13px 30px;font-family:${sans};font-size:15px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:8px;">${escape(say.button[kind])} &rarr;</a>
              </td>
            </tr></table>
            <div style="font-family:${sans};font-size:13px;color:${color.ink3};">${escape(note)}</div>
          </td></tr>
          <tr><td style="padding:28px 36px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${color.soft}" style="background:${color.soft};border:1px solid ${color.line};border-radius:10px;">
              <tr><td style="padding:16px 18px 8px;">
                <div style="font-family:${sans};font-size:12px;font-weight:600;letter-spacing:0.08em;${upper}color:${color.ink3};padding-bottom:8px;">${escape(say.inside(site))}</div>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${featureRows}
                </table>
              </td></tr>
            </table>
          </td></tr>
          <tr><td style="padding:22px 36px 32px;font-family:${sans};font-size:12px;line-height:1.6;color:${color.ink3};">
            ${escape(say.fallback)}<br>
            <a href="${escape(url)}" target="_blank" style="color:${color.leaf};font-family:${mono};font-size:12px;word-break:break-all;">${escape(url)}</a>
          </td></tr>
        </table>
      </td></tr>
      <tr><td align="center" style="padding:20px 12px 0;font-family:${sans};font-size:12px;line-height:1.7;color:${color.ink3};">
        ${escape(say.footer(site, who))}${host ? `<br><a href="${escape(home)}" target="_blank" style="color:${color.ink3};text-decoration:underline;">${escape(host)}</a>` : ''}
      </td></tr>
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</body>
</html>
`
  return { subject, text, html }
}
