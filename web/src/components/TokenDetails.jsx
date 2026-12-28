import { useI18n } from '../i18n.js'

// 客户端可以同名，保留本地时间到秒，帮助用户辨认刚创建的几条授权。
export function TokenCreated({ token }) {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  const time = new Date(token.created).toLocaleString(zh ? 'zh-CN' : 'en-GB', { dateStyle: 'short', timeStyle: 'medium' })
  return <time className="muted small" dateTime={token.created}>{zh ? '创建于' : 'Created'} {time}</time>
}

export function RevokeDetails({ token }) {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  return <>
    <strong>{token.name}</strong> · {token.projectName || (zh ? '账号级' : 'Account-wide')} · {token.scope}
    <br /><TokenCreated token={token} /><br />
    {zh ? '撤销后，使用此令牌的连接将立即失去访问权限，需重新授权或配置新令牌。其他令牌不受影响。'
      : 'Clients using this token will immediately lose access and need to sign in again or use a new token. Other tokens will keep working.'}
  </>
}
