import { useState } from 'react'
import { post } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'

export function Login({ config, onSignedIn, invite, register }) {
  const { t, lang, setLang } = useI18n()
  const [mode, setMode] = useState(invite || (register && config.registration === 'open') ? 'register' : 'login')
  const [form, setForm] = useState({ email: '', password: '', name: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const update = key => event => setForm(current => ({ ...current, [key]: event.target.value }))

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') await post('/api/auth/login', { email: form.email, password: form.password })
      else await post('/api/auth/register', { ...form, invite: invite ?? undefined })
      await onSignedIn()
    } catch (problem) {
      setError(problem.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-art" aria-hidden="true">
        <div className="auth-quote">
          <p className="serif">“Every number in the paper should point back to the run that produced it.”</p>
          <span>Miraleaf · paper ⇄ code ⇄ experiments</span>
        </div>
      </div>
      <form className="auth-card" onSubmit={submit}>
        <a className="brand-row" href="/" onClick={event => { event.preventDefault(); navigate('/') }}><span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span></a>
        <p className="muted">{t('tagline')}</p>
        {mode === 'register' && (
          <label>{t('name')}<input autoComplete="name" value={form.name} onChange={update('name')} required /></label>
        )}
        <label>{t('email')}<input type="email" autoComplete="email" value={form.email} onChange={update('email')} required /></label>
        <label>{t('password')}<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'login' ? 1 : 8} value={form.password} onChange={update('password')} required /></label>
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
