import { productCopy } from './public-pages.js'

// A name or title as one line: nothing in it may break a header or the layout.
// Nor a link: what looks like an address is left out.
export const invitationField = (value, max) => {
  const flat = String(value ?? '').replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, '…').replace(/\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/\S*/gi, '…').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

// 分享到聊天窗口时保留与邮件相同的姓名和项目名规则，只放本次生成的邀请链接。
export function projectInvitationText({ inviter, title, role, url, expires, lang }) {
  const who = invitationField(inviter, 80)
  const project = invitationField(title, 120)
  const zh = lang === 'zh'
  const parts = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en-US', {
    year: 'numeric', month: zh ? '2-digit' : 'short', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(expires)
  const time = parts.filter(part => part.type !== 'timeZoneName').map(part => part.value).join('').replace(/\s+/g, ' ').trim()
  const until = `${time} (${parts.find(part => part.type === 'timeZoneName').value})`
  return (zh ? [
    `${who} 邀请您加入 Miraleaf 项目「${project}」`,
    role === 'editor' ? '可编辑 · 您可以修改正文、发表评论和处理修改建议。' : '只读 · 您可以阅读全文并发表评论。',
    `邀请有效至 ${until}`,
    '',
    '点击链接查看并接受邀请',
    url,
    '',
    productCopy.zh.overview + '您也可以通过 MCP 让自己的 AI 智能体完成这些操作。',
  ] : [
    `${who} invited you to join “${project}” on Miraleaf.`,
    role === 'editor' ? 'Can edit · Edit the text, comment and review suggestions.' : 'Read only · Read the paper and leave comments.',
    `Invitation valid until ${until}`,
    '',
    'Open the link to view and accept the invitation.',
    url,
    '',
    productCopy.en.overview + ' ' + productCopy.en.mcp,
  ]).join('\n')
}
