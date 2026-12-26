import { useEffect, useRef, useState } from 'react'
import { Eye, PencilLine } from 'lucide-react'
import { localizedPath } from '@shared/public-pages.js'
import { get, post } from '../api.js'
import { Modal } from '../components/Modal.jsx'
import { useI18n } from '../i18n.js'
import { replacePath } from '../navigation.js'
import { Login } from './Login.jsx'
import './invite.css'

export function Invite({ token, user, config, onSignedIn }) {
  const { t, lang, setLang } = useI18n()
  const [invite, setInvite] = useState(null)
  const [loginAttempt, setLoginAttempt] = useState(null)
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState(null)
  const [attempt, retry] = useState(0)
  const request = useRef(0)
  const api = '/api/invites/' + encodeURIComponent(token)
  const gone = error?.status === 404 || error?.status === 410
  const signedIn = user && !user.visitor

  useEffect(() => {
    document.title = t('projectInvite') + ' · ' + config.siteName
  }, [t, config.siteName])

  useEffect(() => {
    let live = true
    get(api).then(data => { if (live) setInvite(data) }, problem => { if (live) setError(problem) })
    return () => { live = false; request.current++ }
  }, [api, attempt])

  function close() {
    if (joining) return
    request.current++
    if (loginAttempt) return setLoginAttempt(null)
    // 拒绝只结束本次邀请，不撤销其他人也可以使用的共享链接。
    replacePath(user ? '/' : localizedPath('/', lang))
  }

  function signIn() {
    setError(null)
    setLoginAttempt(++request.current)
  }

  async function join() {
    const current = request.current
    setLoginAttempt(null)
    setJoining(true)
    setError(null)
    try {
      const { projectId } = await post(api + '/accept')
      if (current === request.current) replacePath('/project/' + projectId)
    } catch (problem) {
      if (current !== request.current) return
      setJoining(false)
      if (problem.status === 401) signIn()
      else setError(problem)
    }
  }

  // 只续办本次明确接受的邀请。关闭表单或离开链接后，迟到的登录结果不能触发加入。
  async function afterSignIn() {
    const account = await onSignedIn()
    if (loginAttempt !== request.current) return
    if (!account || account.visitor) throw new Error(t('inviteSession'))
    await join()
  }

  const RoleIcon = invite?.role === 'editor' ? PencilLine : Eye
  const details = invite && <div className="invite-details">
    <h2 dir="auto">{invite.name}</h2>
    <p>{t('invitedBy')} · <bdi>{invite.inviter}</bdi></p>
    <span className="invite-role"><RoleIcon size={14} aria-hidden="true" />{t(invite.role)}</span>
  </div>

  return <div className="invite-page">
    <Modal label={t('projectInvite')} onClose={close}>
      {loginAttempt ? <Login config={config} visitor={user?.visitor} invite={token} invitedEmail={invite.email || ''}
        onSignedIn={afterSignIn} onDismiss={close}>
        {details}
        <div className="invite-note">{t(config.registration === 'closed' ? 'inviteLogin' : 'inviteContinue')}</div>
      </Login> : <section className="modal invite-card">
        <header className="row between">
          <div className="brand-row"><span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span></div>
          <button className="link" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t('language')}</button>
        </header>
        <h1>{t('projectInvite')}</h1>
        {details}
        {error && <div className="error-box" role="alert">{error.status ? error.message : t('uxStartup')}</div>}
        {!invite && !error ? <div role="status">{t('uxLoading')}</div> : gone || !invite ?
          <div className="invite-actions">
            <button onClick={close}>{t('visitorHome')}</button>
            {!gone && <button className="primary" onClick={() => { setError(null); retry(n => n + 1) }}>{t('uxRetry')}</button>}
          </div> : <>
            {signedIn && <div className="invite-note">{user.email}</div>}
            <div className="invite-actions">
              <button disabled={joining} onClick={close}>{t('inviteDecline')}</button>
              <button className="primary" disabled={joining} onClick={signedIn ? join : signIn}>
                {t(joining ? 'inviteJoining' : error ? 'uxRetry' : 'accept')}
              </button>
            </div>
          </>}
      </section>}
    </Modal>
  </div>
}
