import './polyfills.js'
import './legacy-storage.js'
import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import '@fontsource/instrument-serif'
import 'katex/dist/katex.min.css'
import './styles.css'
import { get, post, setCsrf } from './api.js'
import { I18n, initialLang, translator } from './i18n.js'
import { hasDesktop } from './desktop.js'
import { Login } from './pages/Login.jsx'
import { Landing } from './pages/Landing.jsx'
import { Dashboard } from './pages/Dashboard.jsx'
import { Invite } from './pages/Invite.jsx'
import { Account } from './pages/Account.jsx'
import { Project } from './pages/Project.jsx'
import { ConnectClipper, Library } from './pages/Library.jsx'
import { Reader } from './pages/Reader.jsx'
import { Help } from './pages/Help.jsx'
import { OAuthConsent } from './pages/OAuthConsent.jsx'

export function navigate(path) {
  history.pushState(null, '', path)
  dispatchEvent(new PopStateEvent('popstate'))
}

function App() {
  const [path, setPath] = useState(location.pathname)
  const [me, setMe] = useState(undefined)
  const [config, setConfig] = useState(null)
  const [lang, setLangState] = useState(initialLang)
  const t = useMemo(() => translator(lang), [lang])
  const setLang = useCallback(next => { localStorage.setItem('miraleaf.lang', next); setLangState(next) }, [])

  const refresh = useCallback(async () => {
    const data = await get('/api/me')
    setCsrf(data.csrf)
    setMe(data.user ? data : null)
  }, [])

  useEffect(() => {
    const onPop = () => setPath(location.pathname)
    addEventListener('popstate', onPop)
    get('/api/config').then(setConfig)
    refresh().catch(() => setMe(null))
    return () => removeEventListener('popstate', onPop)
  }, [refresh])

  const signedIn = useCallback(async () => {
    if (/^\/(login|signup)$/.test(location.pathname)) { history.replaceState(null, '', '/'); setPath('/') }
    await refresh()
  }, [refresh])

  // Once the server has ended the session the page knows the person is signed out: asking /api/me again could fail or be
  // cut short by leaving the page, and the page would stay signed in. A failed logout throws for the button to show.
  const signOut = useCallback(async () => {
    await post('/api/auth/logout')
    setCsrf('')
    setMe(null)
    navigate('/')
  }, [])

  useEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en' }, [lang])

  let page
  if (me === undefined || !config) page = <div className="splash"><span className="brand-mark" /></div>
  // Help is readable signed out: someone setting an agent up may be at a terminal, not in the app.
  else if (path.startsWith('/help')) page = <Help config={config} />
  // Signed-out visitors get the home page; the desktop app goes straight to the sign-in form.
  else if (!me && path === '/' && !hasDesktop) page = <Landing config={config} />
  else if (!me) page = <Login key={path === '/signup' ? 'signup' : 'login'} config={config} onSignedIn={signedIn} register={path === '/signup'} invite={path.startsWith('/invite/') ? path.split('/')[2] : null} />
  else if (path.startsWith('/project/')) page = <Project key={path.split('/')[2]} projectId={path.split('/')[2]} me={me} config={config} />
  else if (path.startsWith('/invite/')) page = <Invite token={path.split('/')[2]} />
  // An agent that connected by address alone asks for a token (lib/oauth.mjs).
  else if (path === '/oauth/authorize') page = <OAuthConsent />
  else if (path === '/library/connect') page = <ConnectClipper me={me} config={config} />
  else if (path.startsWith('/library/read/')) page = <Reader key={path.split('/')[3]} itemId={path.split('/')[3]} me={me} config={config} />
  else if (path.startsWith('/library')) page = <Library me={me} config={config} />
  else if (path.startsWith('/account')) page = <Account me={me} config={config} onSignOut={signOut} />
  else page = <Dashboard me={me} config={config} onSignOut={signOut} />

  return <I18n.Provider value={{ lang, t, setLang }}>{page}</I18n.Provider>
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)
