import './polyfills.js'
import './legacy-storage.js'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import '@fontsource/instrument-serif'
import 'katex/dist/katex.min.css'
import './styles.css'
import { get, post, setCsrf } from './api.js'
import { loadPlugins } from './plugins.js'
import { I18n, initialLang, translator } from './i18n.js'
import { explicitLanguage, isPublicPage, localizedPath, publicPages } from '@shared/public-pages.js'
import { hasDesktop } from './desktop.js'
import { Login } from './pages/Login.jsx'
import { Landing } from './pages/Landing.jsx'
import { Demo } from './pages/Demo.jsx'
import { Dashboard } from './pages/Dashboard.jsx'
import { Invite } from './pages/Invite.jsx'
import { Account } from './pages/Account.jsx'
import { Project } from './pages/Project.jsx'
import { ConnectClipper, Library } from './pages/Library.jsx'
import { Reader } from './pages/Reader.jsx'
import { Subscriptions } from './pages/Subscriptions.jsx'
import { Help } from './pages/Help.jsx'
import { OAuthConsent } from './pages/OAuthConsent.jsx'
import './interface.css'

export function navigate(path, state = null) {
  history.pushState(state, '', path)
  dispatchEvent(new PopStateEvent('popstate'))
}

function App() {
  const [path, setPath] = useState(location.pathname)
  // Never persist the sample or send its contents during sign-up. Only "Save as a project" uploads it.
  const demoDraft = useRef(null)
  const [startupFailed, setStartupFailed] = useState(false)
  const [me, setMe] = useState(undefined)
  // In-memory edits follow the reader back to the list and end with this account's session.
  const [libraryDrafts, setLibraryDrafts] = useState({})
  const libraryView = useRef(null)
  useEffect(() => {
    if (!path.startsWith('/library/read/') || libraryView.current?.user !== me?.user?.id) libraryView.current = null
  }, [path, me?.user?.id])
  useEffect(() => { setLibraryDrafts({}) }, [me?.user?.id])
  const [config, setConfig] = useState(null)
  // A link can select a language for this visit without overwriting a saved preference.
  const [lang, setLangState] = useState(() => {
    if (isPublicPage(path) && !hasDesktop) {
      const asked = explicitLanguage(new URLSearchParams(location.search).get('lang'))
      if (asked) return asked
      if (!localStorage.getItem('miraleaf.lang') && navigator.language.startsWith('zh')) return 'zh'
    }
    return initialLang()
  })
  const t = useMemo(() => translator(lang), [lang])
  const setLang = useCallback(next => {
    if (isPublicPage(location.pathname) && !hasDesktop) {
      const url = new URL(location.href)
      url.searchParams.set('lang', next)
      history.replaceState(history.state, '', url)
    }
    localStorage.setItem('miraleaf.lang', next)
    setLangState(next)
  }, [])

  useEffect(() => {
    if (!config || !isPublicPage(path) || (path === '/' && (me || hasDesktop))) return
    const text = publicPages[path][lang]
    if (path !== '/demo') document.title = `${config.siteName} · ${text.title}`
    const description = document.querySelector('meta[name="description"]')
    if (description) description.content = text.description
    const canonical = document.querySelector('link[rel="canonical"]')
    if (canonical) {
      const origin = new URL(canonical.href).origin
      canonical.href = origin + localizedPath(path, new URLSearchParams(location.search).get('lang'))
      for (const link of document.querySelectorAll('link[hreflang]')) {
        link.href = origin + localizedPath(path, link.hreflang === 'zh-Hans' ? 'zh' : link.hreflang)
      }
    }
  }, [config, me, path, lang])

  const refresh = useCallback(async () => {
    const data = await get('/api/me')
    setCsrf(data.csrf)
    setMe(data.user ? data : null)
    // The interface language the account chose follows it to every browser and the desktop app.
    if (data.user?.uiLanguage) { localStorage.setItem('miraleaf.lang', data.user.uiLanguage); setLangState(data.user.uiLanguage) }
  }, [])

  const connect = useCallback(() => {
    setStartupFailed(false)
    Promise.all([get('/api/config').then(loadPlugins).then(setConfig), refresh()]).catch(() => setStartupFailed(true))
  }, [refresh])
  useEffect(() => {
    const onPop = () => setPath(location.pathname)
    addEventListener('popstate', onPop)
    connect()
    return () => removeEventListener('popstate', onPop)
  }, [connect])

  const signedIn = useCallback(async () => {
    if (/^\/(login|signup)$/.test(location.pathname)) { history.replaceState(null, '', '/'); setPath('/') }
    await refresh()
  }, [refresh])

  // Once the server has ended the session the page knows the person is signed out: asking /api/me again could fail or be
  // cut short by leaving the page, and the page would stay signed in. A failed logout throws for the button to show.
  const signOut = useCallback(async () => {
    await post('/api/auth/logout')
    demoDraft.current = null
    setCsrf('')
    setMe(null)
    navigate('/')
  }, [])

  useEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en' }, [lang])

  let page
  if (startupFailed) page = <div className="center-page"><div className="error-box" role="alert">{t('uxStartup')} <button onClick={connect}>{t('uxRetry')}</button></div></div>
  else if (me === undefined || !config) page = <div className="splash"><span className="brand-mark" /></div>
  // Help is readable signed out: someone setting an agent up may be at a terminal, not in the app.
  else if (path.startsWith('/help')) page = <Help config={config} signedIn={Boolean(me)} />
  else if (path === '/demo') page = <Demo draft={demoDraft} config={config} signedIn={Boolean(me)} />
  // Signed-out visitors get the home page; the desktop app goes straight to the sign-in form.
  else if (!me && path === '/' && !hasDesktop) page = <Landing config={config} />
  else if (!me) page = <Login hasDraft={demoDraft.current !== null} key={path === '/signup' ? 'signup' : 'login'} config={config} onSignedIn={signedIn} register={path === '/signup'} invite={path.startsWith('/invite/') ? path.split('/')[2] : null} />
  else if (path.startsWith('/project/')) page = <Project key={path.split('/')[2]} projectId={path.split('/')[2]} me={me} config={config} />
  else if (path.startsWith('/invite/')) page = <Invite token={path.split('/')[2]} />
  // An agent that connected by address alone asks for a token (lib/oauth.mjs).
  else if (path === '/oauth/authorize') page = <OAuthConsent />
  else if (path === '/library/connect') page = <ConnectClipper me={me} config={config} />
  else if (path.startsWith('/library/read/')) page = <Reader key={path.split('/')[3]} itemId={path.split('/')[3]} me={me} config={config} />
  else if (path.startsWith('/library')) page = <Library me={me} config={config} drafts={libraryDrafts} setDrafts={setLibraryDrafts} libraryView={libraryView} />
  else if (path === '/subscriptions' || path === '/subscriptions/') page = <Subscriptions me={me} config={config} />
  else if (path.startsWith('/account')) page = <Account me={me} config={config} onSignOut={signOut} onChange={refresh} />
  else page = <Dashboard draft={demoDraft} me={me} config={config} onSignOut={signOut} />

  return <I18n.Provider value={{ lang, t, setLang }}>{page}</I18n.Provider>
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)
