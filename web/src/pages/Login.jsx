import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, X } from 'lucide-react'
import { localizedPath, privacyLink, isAuthPage } from '@shared/public-pages.js'
import { get, post } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../navigation.js'
import { slot } from '../plugins.js'
import { ShowReel } from '../landing/ShowReel.jsx'

function VisitorButton({ onVisit, disabled }) {
  const { t, lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function enter() {
    setBusy(true)
    setError('')
    try { await onVisit(lang) }
    catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }
  return <>
    <button type="button" className="wide" disabled={busy || disabled} onClick={enter}>
      {t(busy ? 'uxLoading' : 'visitorStart')}
    </button>
    {error && <div className="error-box" role="alert">{error}</div>}
  </>
}

export function Login({ children, config, onSignedIn, invite, register, hasDraft, resetPage, signedInEmail, onReset, onVisit, visitor, onDismiss, SignupFields = slot('SignupFields') }) {
  const afterSignUp = slot('afterSignUp')
  const { t, lang, setLang } = useI18n()
  const [mode, setMode] = useState(resetPage && config.passwordReset ? 'reset' : invite || (register && config.registration === 'open') ? 'register' : 'login')
  const [form, setForm] = useState({ email: signedInEmail ?? '', password: '', confirm: '', name: '', code: '' })
  const [notice, setNotice] = useState(resetPage && !config.passwordReset ? 'resetUnavailable' : '')
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(false)
  const [sending, setSending] = useState(false)
  const [busy, setBusy] = useState(false)
  // An invitation mailed to an address fills it in, and signing up with that address needs no code: the link went only there.
  const [invitedEmail, setInvitedEmail] = useState('')
  useEffect(() => {
    if (!invite) return
    get(`/api/invites/${invite}`).then(found => {
      if (!found.email) return
      setInvitedEmail(found.email)
      setForm(current => current.email ? current : { ...current, email: found.email })
    }).catch(() => {})
  }, [invite])
  // Where the server sends mail, a sign-up needs the code mailed to the address; it can be asked for again after a minute.
  const resetting = mode === 'reset'
  const coded = resetting || (mode === 'register' && config.signupCode && !(invitedEmail && form.email.trim().toLowerCase() === invitedEmail))
  const [wait, setWait] = useState(0)
  const [delivery, setDelivery] = useState(null)
  const codeInput = useRef(null)
  useEffect(() => {
    if (!wait) return
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])
  const update = key => event => {
    const value = event.target.value
    setError('')
    setNotice('')
    if (key === 'email') { setDelivery(null); setWait(0) }
    setForm(current => ({ ...current, ...(key === 'email' ? { code: '' } : {}), [key]: value }))
  }

  function switchMode(next, message = '') {
    setMode(next)
    setNotice(message)
    setError('')
    setVisible(false)
    setWait(0)
    setDelivery(null)
    setForm(current => ({ ...current, code: '', password: '', confirm: '' }))
    if (resetPage && next === 'login') {
      history.replaceState(null, '', lang === 'zh' ? '/login?lang=zh' : '/login')
      dispatchEvent(new PopStateEvent('popstate'))
    }
  }

  async function sendCode() {
    if (sending || busy || wait) return
    setSending(true)
    setError('')
    try {
      const address = { email: form.email.trim(), language: lang }
      const sent = resetting ? await post('/api/auth/forgot-password', address)
        : await post('/api/auth/signup-code', { ...address, invite: invite ?? undefined })
      setDelivery(sent)
      setForm(current => ({ ...current, code: '' }))
      setWait(60)
      codeInput.current?.focus()
    } catch (problem) {
      setError(problem.message)
    } finally { setSending(false) }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || sending) return
    if (mode !== 'login') {
      if (mode === 'register' && !form.name.trim()) return setError(t('uxName'))
      if (form.password.length < 8) {
        event.currentTarget.elements.namedItem('password').focus()
        return setError(t('uxPassword'))
      }
      if (resetting && form.password !== form.confirm) return setError(t('passwordMismatch'))
    }
    setBusy(true)
    setError('')
    try {
      if (resetting) {
        await post('/api/auth/reset-password', { email: form.email.trim(), code: form.code, password: form.password, language: lang })
        if (signedInEmail) onReset()
        switchMode('login', 'resetDone')
        return
      }
      const saving = visitor ? { saveVisitor: true } : {}
      if (mode === 'login') await post('/api/auth/login', { ...saving, email: form.email.trim(), password: form.password })
      else {
        await post('/api/auth/register', { ...saving, email: form.email.trim(), name: form.name, password: form.password, invite: invite ?? undefined, uiLanguage: lang, ...(coded ? { code: form.code } : {}) })
        afterSignUp?.({ config, invite })
      }
      await onSignedIn()
    } catch (problem) {
      setError(problem.message)
    } finally {
      setBusy(false)
    }
  }

  const shortPassword = error === t('uxPassword')
  const title = resetting ? 'resetPassword' : mode === 'login' ? 'signIn' : 'signUp'
  useEffect(() => {
    if (isAuthPage(location.pathname)) document.title = config.siteName + ' · ' + t(title)
  }, [config.siteName, t, title])
  const pending = resetting ? 'uxSaving' : mode === 'login' ? 'uxSigningIn' : 'uxRegistering'
  return (
    <div className={onDismiss ? 'modal visitor-login' : 'auth-page'}>
      {!onDismiss && <div className="auth-art"><ShowReel /></div>}
      <form className="auth-card" method="post" onSubmit={submit}>
        {onDismiss ? <button type="button" className="ghost visitor-close" aria-label={t('uxClose')} onClick={onDismiss} disabled={busy}><X size={18} /></button>
          : <a className="brand-row" href={localizedPath('/', lang)} onClick={event => { event.preventDefault(); navigate(localizedPath('/', lang)) }}><span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span></a>}
        <h1 className="serif">{t(title)}</h1>
        {visitor && !resetting && <p className="small visitor-intent">{t('visitorKeep')}</p>}
        {children}
        {notice && <div className="small" role="status">{t(notice)}</div>}
        {hasDraft && <button className="link" type="button" onClick={() => navigate(localizedPath('/demo', lang))}>← {t('uxDraft')}</button>}
        {mode === 'register' && (
          <label>{t('name')}<input name="name" maxLength={80} autoComplete="name" value={form.name} onChange={update('name')} required /></label>
        )}
        <label>{t('email')}<input name="email" type="email" maxLength={254} readOnly={resetting && !!signedInEmail} disabled={sending || busy} autoComplete="email" value={form.email} onChange={update('email')} required /></label>
        {coded && (
          <div className="auth-code">
            <label htmlFor="auth-code">{t(resetting ? 'resetCode' : 'signupCode')}</label>
            <span className="code-row">
              <input id="auth-code" ref={codeInput} inputMode="numeric" autoComplete="one-time-code" pattern={resetting ? '[0-9]{8}' : '[0-9]{6}'} maxLength={resetting ? 8 : 6} value={form.code} onChange={update('code')} required />
              <button type="button" disabled={busy || sending || wait > 0 || !/^\S+@\S+\.\S+$/.test(form.email.trim())} onClick={sendCode}>{sending ? t('uxCodeSending') : wait ? t('resendIn').replace('{s}', wait) : t('sendCode')}</button>
            </span>
            {delivery && <div className="small muted code-sent" role="status">{resetting ? t('resetSent') : t('codeSentTo').replace('{email}', delivery.email).replace('{minutes}', delivery.minutes)}</div>}
          </div>
        )}
        <div className="password-field">
          <div className="row between">
            <label htmlFor="auth-password">{t(resetting ? 'newPassword' : 'password')}</label>
            {mode === 'login' && <button type="button" className="link" disabled={busy} onClick={() => config.passwordReset ? switchMode('reset') : setNotice('resetUnavailable')}>{t('forgotPassword')}</button>}
          </div>
          <div className="password-input">
            <input id="auth-password" name="password" type={visible ? 'text' : 'password'} maxLength={200}
              aria-invalid={shortPassword} aria-describedby={shortPassword ? 'auth-error' : mode !== 'login' ? 'password-hint' : undefined} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={form.password} onChange={update('password')} required />
            <button type="button" className="ghost" aria-label={t(visible ? 'uxHide' : 'uxShow')} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {mode !== 'login' && !shortPassword && <span className="small muted" id="password-hint">{t('uxPassword')}</span>}
        </div>
        {resetting && <>
          <label>{t('confirmPassword')}<input type="password" autoComplete="new-password" maxLength={200} value={form.confirm} onChange={update('confirm')} required /></label>
          <div className="small muted">{t('resetWarning')}</div>
        </>}
        {mode === 'register' && SignupFields && <SignupFields config={config} />}
        {error && <div id="auth-error" className="error-box" role="alert">{error}</div>}
        <button className="primary wide" disabled={busy || sending}>{t(busy ? pending : title)}</button>
        {resetting ? <p className="small center"><button type="button" className="link" disabled={busy || sending} onClick={() => switchMode('login')}>{t('backToLogin')}</button></p> : (config.registration === 'open' || invite) && (
          <p className="muted small center">
            {mode === 'login' ? t('noAccount') : t('haveAccount')}{' '}
            <button type="button" className="link" disabled={busy || sending} onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? t('signUp') : t('signIn')}</button>
          </p>
        )}
        {onVisit && mode === 'login' && <div className="visitor-entry">
          <VisitorButton onVisit={onVisit} disabled={busy || sending} />
        </div>}
        {config.links?.privacy && <p className="small center"><a href={privacyLink(config.links.privacy, lang)}>{lang === 'zh' ? '隐私政策' : 'Privacy policy'}</a></p>}
        <p className="small center"><button type="button" className="link muted" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t('language')}</button></p>
      </form>
    </div>
  )
}
