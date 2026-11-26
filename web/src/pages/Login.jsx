import { useEffect, useState } from 'react'
import { get, post } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { slot } from '../plugins.js'
import { ShowReel } from '../landing/ShowReel.jsx'

// What a deployment adds to the sign-up form, and does once an account is made (none in a plain install).
const SignupFields = slot('SignupFields')
const afterSignUp = slot('afterSignUp')

export function Login({ config, onSignedIn, invite, register }) {
  const { t, lang, setLang } = useI18n()
  const [mode, setMode] = useState(invite || (register && config.registration === 'open') ? 'register' : 'login')
  const [form, setForm] = useState({ email: '', password: '', name: '', code: '' })
  const [error, setError] = useState('')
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
  const update = key => event => setForm(current => ({ ...current, [key]: event.target.value }))

  async function sendCode() {
    setError('')
    try {
      const sent = await post('/api/auth/signup-code', { email: form.email, invite: invite ?? undefined, language: lang })
      setSentTo(t('codeSentTo').replace('{email}', sent.email).replace('{minutes}', sent.minutes))
      setWait(60)
    } catch (problem) {
      setError(problem.message)
    }
  }

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') await post('/api/auth/login', { email: form.email, password: form.password })
      else {
        await post('/api/auth/register', { email: form.email, name: form.name, password: form.password, invite: invite ?? undefined, ...(coded ? { code: form.code } : {}) })
        afterSignUp?.({ config, invite })
      }
      await onSignedIn()
    } catch (problem) {
      setError(problem.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-art"><ShowReel /></div>
      <form className="auth-card" onSubmit={submit}>
        <a className="brand-row" href="/" onClick={event => { event.preventDefault(); navigate('/') }}><span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span></a>
        <p className="muted">{t('tagline')}</p>
        {mode === 'register' && (
          <label>{t('name')}<input autoComplete="name" value={form.name} onChange={update('name')} required /></label>
        )}
        <label>{t('email')}<input type="email" autoComplete="email" value={form.email} onChange={update('email')} required /></label>
        {coded && (
          <>
            <label>{t('signupCode')}
              <span className="code-row">
                <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={form.code} onChange={update('code')} required />
                <button type="button" disabled={wait > 0 || !/^\S+@\S+\.\S+$/.test(form.email)} onClick={sendCode}>{wait ? t('resendIn').replace('{s}', wait) : t('sendCode')}</button>
              </span>
            </label>
            {sentTo && <p className="small muted code-sent">{sentTo}</p>}
          </>
        )}
        <label>{t('password')}<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'login' ? 1 : 8} value={form.password} onChange={update('password')} required /></label>
        {mode === 'register' && SignupFields && <SignupFields config={config} />}
        {error && <div className="error-box">{error}</div>}
        <button className="primary wide" disabled={busy}>{mode === 'login' ? t('signIn') : t('signUp')}</button>
        {(config.registration === 'open' || invite) && (
          <p className="muted small center">
            {mode === 'login' ? t('noAccount') : t('haveAccount')}{' '}
            <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? t('signUp') : t('signIn')}</button>
          </p>
        )}
        <p className="small center"><button type="button" className="link muted" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t('language')}</button></p>
      </form>
    </div>
  )
}
