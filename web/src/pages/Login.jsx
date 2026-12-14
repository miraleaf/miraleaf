import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { get, post } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { slot } from '../plugins.js'
import { ShowReel } from '../landing/ShowReel.jsx'

export function Login({ config, onSignedIn, invite, register, hasDraft }) {
  const SignupFields = slot('SignupFields')
  const afterSignUp = slot('afterSignUp')
  const { t, lang, setLang } = useI18n()
  const [mode, setMode] = useState(invite || (register && config.registration === 'open') ? 'register' : 'login')
  const [form, setForm] = useState({ email: '', password: '', name: '', code: '' })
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
  const coded = mode === 'register' && config.signupCode && !(invitedEmail && form.email.trim().toLowerCase() === invitedEmail)
  const [wait, setWait] = useState(0)
  const [sentTo, setSentTo] = useState('')
  useEffect(() => {
    if (!wait) return
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])
  const update = key => event => {
    const value = event.target.value
    setError('')
    if (key === 'email') { setSentTo(''); setWait(0) }
    setForm(current => ({ ...current, ...(key === 'email' ? { code: '' } : {}), [key]: value }))
  }

  async function sendCode() {
    if (sending) return
    setSending(true)
    setError('')
    try {
      const sent = await post('/api/auth/signup-code', { email: form.email.trim(), invite: invite ?? undefined, language: lang })
      setSentTo(t('codeSentTo').replace('{email}', sent.email).replace('{minutes}', sent.minutes))
      setWait(60)
    } catch (problem) {
      setError(problem.message)
    } finally { setSending(false) }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (mode === 'register') {
      if (!form.name.trim()) return setError(t('uxName'))
      if (form.password.length < 8) {
        event.currentTarget.elements.namedItem('password').focus()
        return setError(t('uxPassword'))
      }
    }
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') await post('/api/auth/login', { email: form.email.trim(), password: form.password })
      else {
        await post('/api/auth/register', { email: form.email.trim(), name: form.name, password: form.password, invite: invite ?? undefined, uiLanguage: lang, ...(coded ? { code: form.code } : {}) })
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
  return (
    <div className="auth-page">
      <div className="auth-art"><ShowReel /></div>
      <form className="auth-card" onSubmit={submit}>
        <a className="brand-row" href="/" onClick={event => { event.preventDefault(); navigate('/') }}><span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span></a>
        <h1 className="serif">{t(mode === 'login' ? 'signIn' : 'signUp')}</h1>
        {hasDraft && <button className="link" type="button" onClick={() => navigate('/demo')}>← {t('uxDraft')}</button>}
        {mode === 'register' && (
          <label>{t('name')}<input name="name" maxLength={80} autoComplete="name" value={form.name} onChange={update('name')} required /></label>
        )}
        <label>{t('email')}<input name="email" type="email" maxLength={254} disabled={sending} autoComplete="email" value={form.email} onChange={update('email')} required /></label>
        {coded && (
          <>
            <label>{t('signupCode')}
              <span className="code-row">
                <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={form.code} onChange={update('code')} required />
                <button type="button" disabled={sending || wait > 0 || !/^\S+@\S+\.\S+$/.test(form.email)} onClick={sendCode}>{sending ? t('uxCodeSending') : wait ? t('resendIn').replace('{s}', wait) : t('sendCode')}</button>
              </span>
            </label>
            {sentTo && <p className="small muted code-sent">{sentTo}</p>}
          </>
        )}
        <div className="password-field">
          <label htmlFor="auth-password">{t('password')}</label>
          <div className="password-input">
            <input id="auth-password" name="password" type={visible ? 'text' : 'password'} maxLength={200}
              aria-invalid={shortPassword} aria-describedby={shortPassword ? 'auth-error' : mode === 'register' ? 'password-hint' : undefined} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={form.password} onChange={update('password')} required />
            <button type="button" className="ghost" aria-label={t(visible ? 'uxHide' : 'uxShow')} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {mode === 'register' && !shortPassword && <span className="small muted" id="password-hint">{t('uxPassword')}</span>}
        </div>
        {mode === 'register' && SignupFields && <SignupFields config={config} />}
        {error && <div id="auth-error" className="error-box" role="alert">{error}</div>}
        <button className="primary wide" disabled={busy || sending}>{t(mode === 'login' ? (busy ? 'uxSigningIn' : 'signIn') : (busy ? 'uxRegistering' : 'signUp'))}</button>
        {(config.registration === 'open' || invite) && (
          <p className="muted small center">
            {mode === 'login' ? t('noAccount') : t('haveAccount')}{' '}
            <button type="button" className="link" disabled={busy || sending} onClick={() => { setError(''); setVisible(false); setMode(mode === 'login' ? 'register' : 'login') }}>{mode === 'login' ? t('signUp') : t('signIn')}</button>
          </p>
        )}
        <p className="small center"><button type="button" className="link muted" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t('language')}</button></p>
      </form>
    </div>
  )
}
