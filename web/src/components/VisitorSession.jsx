import { createContext, useContext, useEffect, useState } from 'react'
import { Clock3, LogIn } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { Login } from '../pages/Login.jsx'
import { Modal } from './Modal.jsx'
import './visitor.css'

const VisitorLogin = createContext(null)
export const useVisitorLogin = () => useContext(VisitorLogin)

// 只通知同源标签页重新读取会话，不在浏览器存储或广播凭据。
export function visitorSessionChanged() {
  if (!window.BroadcastChannel) return
  const channel = new BroadcastChannel('miraleaf.visitor')
  channel.postMessage('changed')
  channel.close()
}

export function VisitorSession({ user, config, onSignedIn, refresh, authPage, children }) {
  const { t, lang } = useI18n()
  const [now, setNow] = useState(Date.now)
  const [dialog, setDialog] = useState('')
  const remaining = user.expiresAt - now
  const minutes = Math.ceil(remaining / 60_000)
  const urgent = minutes <= 60
  const deadline = new Date(user.expiresAt)
  const when = deadline.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const long = urgent ? t('visitorLeft').replace('{minutes}', minutes) : t('visitorDeadline').replace('{time}', when)
  const short = urgent ? t('visitorShort').replace('{minutes}', minutes) : t('visitorHours').replace('{hours}', Math.ceil(minutes / 60))

  useEffect(() => {
    let timer
    const tick = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const left = user.expiresAt - time
      if (left > 0) timer = setTimeout(tick, Math.min(30_000, left))
      else {
        try { localStorage.removeItem('miraleaf.starred.' + user.id) } catch {}
      }
    }
    const channel = window.BroadcastChannel && new BroadcastChannel('miraleaf.visitor')
    if (channel) channel.onmessage = () => refresh().catch(() => {})
    document.addEventListener('visibilitychange', tick)
    tick()
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
      channel?.close()
    }
  }, [user.id, user.expiresAt, refresh])

  if (remaining <= 0) return <div className="center-page">
    <section className="card visitor-expired" role="alert">
      <Clock3 size={24} /><h1>{t('visitorExpired')}</h1><p>{t('visitorExpiredHint')}</p>
      <a className="button primary" href="/">{t('visitorHome')}</a>
    </section>
  </div>

  // 登录框覆盖在编辑页上。取消或密码输错时，编辑器及其协作连接保持原状。
  return <VisitorLogin.Provider value={() => setDialog('login')}>
    <div className="visitor-session">
      <aside className={`visitor-bar${urgent ? ' urgent' : ''}`} aria-label={t('visitorMode')}>
        <strong><Clock3 size={15} />{t('visitorMode')}</strong>
        <time dateTime={deadline.toISOString()} title={when} role={urgent ? 'alert' : undefined}>
          <span>{long}</span><span>{short}</span>
        </time>
        {!authPage && <button className="small primary" onClick={() => setDialog('login')}><LogIn size={14} />{t('visitorSave')}</button>}
      </aside>
      {children}
      {dialog === 'login' && <Modal label={t('visitorSave')} onClose={() => setDialog('')}>
        <Login config={config} visitor onSignedIn={onSignedIn} onDismiss={() => setDialog('')} />
      </Modal>}
    </div>
  </VisitorLogin.Provider>
}
