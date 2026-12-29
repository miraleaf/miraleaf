import './polyfills.js'
import './legacy-storage.js'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccountConnectionNote } from './components/ConnectionStatus.jsx'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { navigate } from './navigation.js'
import '@fontsource-variable/instrument-sans'
import '@fontsource/instrument-serif'
import 'katex/dist/katex.min.css'
import './styles.css'
import { get, notifySignedIn, post, serverOffline, setCsrf, watchAccount } from './api.js'
import { loadPlugins, slot } from './plugins.js'
import { I18n, initialLang, translator } from './i18n.js'
import { explicitLanguage, isActivityPage, isAuthPage, isPublicPage, canonicalPath, publicLanguage, publicPages, shareImage } from '@shared/public-pages.js'
import { bridge, desktopSession, hasDesktop, setVisitorMode } from './desktop.js'
import { VisitorSession, visitorSessionChanged } from './components/VisitorSession.jsx'
import { UpdateDraftContext } from './components/DesktopUpdate.jsx'
import { Login } from './pages/Login.jsx'
import { Landing } from './pages/Landing.jsx'
import { Demo } from './pages/Demo.jsx'
import { createVisual } from './visual/engine.js'
import { createLive } from './visual/live.js'
import { Dashboard } from './pages/Dashboard.jsx'
import { Invite } from './pages/Invite.jsx'
import { Account } from './pages/Account.jsx'
import { Project } from './pages/Project.jsx'
import { ConnectClipper, Library } from './pages/Library.jsx'
import { Reader } from './pages/Reader.jsx'
import { SharedSubscription } from './pages/SubscriptionShare.jsx'
import { Subscriptions } from './pages/Subscriptions.jsx'
import { Help } from './pages/Help.jsx'
import { OAuthConsent } from './pages/OAuthConsent.jsx'
import './interface.css'

export { navigate }

const urlLanguage = () => explicitLanguage(new URLSearchParams(location.search).get('lang'))
const authPage = path => /^\/(login|signup)\/?$/.test(path)

function App({ initial = null, failed = false }) {
  const [path, setPath] = useState(location.pathname)
  // Never persist the sample or send its contents during sign-up. Only "Save as a project" uploads it.
  const demoDraft = useRef(null)
  const [startupFailures, setStartupFailures] = useState(failed ? 1 : 0)
  const connecting = useRef(false)
  const activity = isActivityPage(path)
  const sharedFeed=path.match(/^\/s\/([\w-]{32})(\/join)?\/?$/)
  const invitation = path.match(/^\/invite\/([^/]+)\/?$/)
  const [me, setMe] = useState(initial ? null : undefined)
  const visitor = me?.user?.visitor
  // 只在打开工作台、回到前台或实际操作时续期。后台轮询、心跳不算使用。
  useEffect(() => {
    if (!me?.user || me.user.visitor || !Number.isFinite(me.renewInMs)) return
    let next = Date.now() + me.renewInMs
    let active = true
    async function renew() {
      if (!active || document.hidden || Date.now() < next || serverOffline()) return
      next = Infinity
      try {
        const result = await post('/api/auth/renew', {})
        if (Number.isFinite(result.renewInMs)) next = Date.now() + Math.max(60_000, result.renewInMs)
      } catch (error) {
        // 网络短暂不可用时保留会话，等下次操作再试。
        if (error.status !== 401 && error.status !== 403) next = Date.now() + 60_000
      }
    }
    const timer = setTimeout(renew, 0)
    const events = ['visibilitychange', 'keydown', 'pointerdown', 'wheel']
    for (const name of events) document.addEventListener(name, renew, { passive: true })
    window.addEventListener('focus', renew)
    return () => {
      active = false
      clearTimeout(timer)
      for (const name of events) document.removeEventListener(name, renew)
      window.removeEventListener('focus', renew)
    }
  }, [me])
  const [showVisitorHint, setShowVisitorHint] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), 4500)
    return () => clearTimeout(timer)
  }, [saved])
  useEffect(() => {
    if (!me?.user?.id || me.user.visitor || !bridge?.checkCaptures) return
    const check = () => bridge.checkCaptures().catch(() => {})
    check()
    return watchAccount(['captures'], check)
  }, [me?.user?.id])
  // In-memory edits follow the reader back to the list and end with this account's session.
  const [libraryDrafts, setLibraryDrafts] = useState({})
  const libraryView = useRef(null)
  useEffect(() => {
    if (!path.startsWith('/library/read/') || libraryView.current?.user !== me?.user?.id) libraryView.current = null
  }, [path, me?.user?.id])
  // 登录保存的访客文献保留原 ID，仍在编辑的字段也应跟着过去。
  const savedTo = useRef(null)
  useEffect(() => {
    if (!savedTo.current || savedTo.current !== me?.user?.id) setLibraryDrafts({})
    savedTo.current = null
  }, [me?.user?.id])
  const [config, setConfig] = useState(initial?.config ?? null)
  // The site follows its URL, independently of the workspace and browser language.
  const [siteLang, setSiteLang] = useState(urlLanguage)
  const [appLang, setAppLang] = useState(initialLang)
  // 分享页和预览卡片采用同一语言，离开分享页后恢复自己的工作区语言。
  const onSite = !hasDesktop && (activity || !!sharedFeed || !!invitation || isAuthPage(path) || (isPublicPage(path) && !(path === '/' && me)))
  const lang = onSite ? publicLanguage(siteLang) : appLang
  const t = useMemo(() => translator(lang), [lang])
  const setLang = useCallback(next => {
    if (onSite) {
      const url = new URL(location.href)
      url.searchParams.set('lang', next)
      history.replaceState(history.state, '', url)
      setSiteLang(next)
      if (me) return
    }
    localStorage.setItem('miraleaf.lang', next)
    setAppLang(next)
  }, [me, onSite])

  useEffect(() => {
    if (!config || !isPublicPage(path) || (path === '/' && (me || hasDesktop))) return
    const text = publicPages[path][lang]
    if (path !== '/demo') document.title = `${config.siteName} · ${text.title}`
    const description = document.querySelector('meta[name="description"]')
    if (description) description.content = text.description
    const canonical = document.querySelector('link[rel="canonical"]')
    if (canonical) {
      const origin = new URL(canonical.href).origin
      canonical.href = origin + canonicalPath(origin, path, siteLang)
      const image = shareImage(lang)
      const tags = {
        title: `${config.siteName} · ${text.title}`, description: text.description, url: canonical.href,
        locale: image.locale, image: origin + image.path, 'image:alt': image.alt,
      }
      for (const [name, content] of Object.entries(tags)) {
        const meta = document.querySelector(`meta[property="og:${name}"]`)
        if (meta) meta.content = content
      }
      for (const link of document.querySelectorAll('link[hreflang]')) {
        link.href = origin + canonicalPath(origin, path, link.hreflang === 'zh-Hans' ? 'zh' : link.hreflang)
      }
    }
  }, [config, me, path, lang, siteLang])

  const refresh = useCallback(async (fromVisitor = null) => {
    const data = await get('/api/me')
    if (!data || typeof data !== 'object' || !Object.hasOwn(data, 'user')) throw new Error('Invalid session response')
    setCsrf(data.csrf)
    setVisitorMode(Boolean(data.user?.visitor))
    if (fromVisitor && data.user && !data.user.visitor) {
      // 星标保存在本浏览器，迁移时和已有账号的星标取并集。
      try {
        const key = id => 'miraleaf.starred.' + id
        const stars = id => JSON.parse(localStorage.getItem(key(id)) || '[]')
        localStorage.setItem(key(data.user.id), JSON.stringify([...new Set([...stars(data.user.id), ...stars(fromVisitor)])]))
        localStorage.removeItem(key(fromVisitor))
      } catch { /* 浏览器可能禁用本地存储。 */ }
      savedTo.current = data.user.id
      setSaved(true)
    }
    setMe(data.user ? data : null)
    // The interface language the account chose follows it to every browser and the desktop app.
    if (data.user?.uiLanguage) { localStorage.setItem('miraleaf.lang', data.user.uiLanguage); setAppLang(data.user.uiLanguage) }
    return data.user
  }, [])

  const connect = useCallback(async () => {
    if (connecting.current) return
    connecting.current = true
    try {
      await Promise.all([get('/api/config').then(loadPlugins).then(setConfig), refresh()])
      setStartupFailures(0)
    } catch { setStartupFailures(count => count + 1) }
    finally { connecting.current = false }
  }, [refresh])
  useEffect(() => {
    if (!startupFailures) return
    const retry = () => { if (!document.hidden && !serverOffline()) void connect() }
    const timer = setTimeout(retry, Math.min(30_000, 1000 * 2 ** (startupFailures - 1)))
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [startupFailures, connect])
  useEffect(() => {
    const onPop = () => {
      setShowVisitorHint(false)
      setPath(location.pathname)
      setSiteLang(urlLanguage())
    }
    addEventListener('popstate', onPop)
    if (initial) {
      const root = document.getElementById('root')
      root.removeAttribute('data-pending')
      root.removeAttribute('inert')
    } else if (!failed) connect()
    return () => removeEventListener('popstate', onPop)
  }, [connect, initial, failed])

  const enterVisitor = async language => {
    await post('/api/auth/visitor', { uiLanguage: language })
    const user = await refresh()
    if (!user) throw new Error(t('visitorCookies'))
    // 只在本次成功进入访客工作台时提示，恢复会话或从其他页面返回时不重复。
    setShowVisitorHint(!!user.visitor)
    if (location.pathname !== '/') { history.replaceState(null, '', '/'); setPath('/') }
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    if (!desktopSession) return
    const changed = ({ data }) => {
      if (data === 'signOut') location.replace('/')
      else if (data === 'signIn') location.reload()
      else if (data === 'password') refresh().catch(() => setStartupFailures(1))
    }
    desktopSession.addEventListener('message', changed)
    return () => desktopSession.removeEventListener('message', changed)
  }, [refresh])

  const signedIn = useCallback(async () => {
    // On a fresh server only the first sign-up was exempt from the email code.
    setConfig(current => current?.mail && !current.signupCode ? { ...current, signupCode: true } : current)
    const user = await refresh(visitor ? me.user.id : null)
    desktopSession?.postMessage('signIn')
    if (!desktopSession) notifySignedIn()
    if (visitor) visitorSessionChanged()
    if (authPage(location.pathname)) { history.replaceState(null, '', '/'); setPath('/') }
    return user
  }, [refresh, visitor, me])

  // Once the server has ended the session the page knows the person is signed out: asking /api/me again could fail or be
  // cut short by leaving the page, and the page would stay signed in. A failed logout throws for the button to show.
  const signOut = useCallback(async () => {
    await post('/api/auth/logout')
    desktopSession?.postMessage('signOut')
    if (visitor) {
      try { localStorage.removeItem('miraleaf.starred.' + me.user.id) } catch {}
      visitorSessionChanged()
    }
    setSaved(false)
    setVisitorMode(false)
    demoDraft.current = null
    setCsrf('')
    setMe(null)
    navigate('/')
  }, [visitor, me])

  useEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en' }, [lang])

  const resetPage = /^\/reset-password\/?$/.test(path)
  const signupPage = /^\/signup\/?$/.test(path)
  const onVisit = config?.visitors && !hasDesktop && !me ? enterVisitor : undefined
  const needsAccount = visitor && (authPage(path) || /^\/(account|subscriptions|oauth\/authorize|library\/connect)(\/|$)/.test(path))
  let page
  if (startupFailures) page = <div className="center-page"><div className="error-box" role="alert">{t('uxStartup')} <button onClick={connect}>{t('uxRetry')}</button></div></div>
  else if (me === undefined || !config) page = <div className="splash"><span className="brand-mark" /></div>
  // Help is readable signed out: someone setting an agent up may be at a terminal, not in the app.
  else if (activity) page = <SharedSubscription key={lang} activity initialData={initial?.feed} token={config.activity?.token} me={visitor ? null : me} visitor={visitor} config={config} onSignedIn={signedIn}/>
  else if (sharedFeed) page = <SharedSubscription key={sharedFeed[1]} token={sharedFeed[1]} join={!!sharedFeed[2]} me={visitor ? null : me} visitor={visitor} config={config} onSignedIn={signedIn}/>
  else if (invitation) page = <Invite key={invitation[1]} token={invitation[1]} user={me?.user} config={config} onSignedIn={signedIn} />
  else if (path.startsWith('/help')) page = <Help config={config} signedIn={Boolean(me)} origin={initial?.origin} />
  else if (path === '/demo') page = <Demo createVisual={createVisual} createLive={createLive} draft={demoDraft} config={config} signedIn={Boolean(me)} />
  // Signed-out visitors get the home page; the desktop app goes straight to the sign-in form.
  else if (!me && path === '/' && !hasDesktop) page = <Landing config={config} />
  else if (!me || needsAccount || (resetPage && config.passwordReset)) page = <Login visitor={visitor} onVisit={authPage(path) ? onVisit : undefined} hasDraft={demoDraft.current !== null} key={signupPage ? 'signup' : 'login'} config={config} onSignedIn={signedIn}
    resetPage={resetPage} signedInEmail={me?.user.email} onReset={() => { desktopSession?.postMessage('signOut'); setCsrf(''); setMe(null) }}
    register={signupPage} />
  else if (path.startsWith('/project/')) page = <Project key={path.split('/')[2]} projectId={path.split('/')[2]} me={me} config={config} />
  // An agent that connected by address alone asks for a token (lib/oauth.mjs).
  else if (path === '/oauth/authorize') page = <OAuthConsent />
  else if (path === '/library/connect') page = <ConnectClipper me={me} config={config} />
  else if (path.startsWith('/library/read/')) page = <Reader key={me.user.id + path} itemId={path.split('/')[3]} me={me} config={config}
    projectId={path.match(/^\/library\/read\/[0-9a-f-]{36}\/project\/([0-9a-f-]{36})$/)?.[1]}
    initialCitation={libraryView.current?.user === me.user.id && libraryView.current.id === path.split('/')[3] ? libraryView.current.citation : null} />
  else if (path.startsWith('/library')) page = <Library me={me} config={config} drafts={libraryDrafts} setDrafts={setLibraryDrafts} libraryView={libraryView} />
  else if (path === '/subscriptions' || path === '/subscriptions/') page = <Subscriptions me={me} config={config} />
  else if (path.startsWith('/account')) page = <Account me={me} config={config} onSignOut={signOut} onChange={refresh} />
  else page = <Dashboard draft={demoDraft} me={me} config={config} onSignOut={signOut}
    onDismissVisitorHint={visitor && showVisitorHint ? () => setShowVisitorHint(false) : undefined} />

  const ExperienceObserver = slot('ExperienceObserver')
  const FeedbackHost = slot('FeedbackHost')
  // 登录或保存访客记录时保留同一个邀请弹窗，避免切换工作区外层组件中断加入请求。
  if (!invitation && FeedbackHost && me?.user?.id && !visitor) page = <FeedbackHost key={me.user.id}>{page}</FeedbackHost>
  return <I18n.Provider value={{ lang, t, setLang }}>
    {ExperienceObserver && !visitor && !me?.user?.isAdmin && <ExperienceObserver userId={me?.user?.id} path={path} />}
    <UpdateDraftContext.Provider value={Object.keys(libraryDrafts).length > 0 || demoDraft.current !== null}>
      {!invitation && visitor && config ? <VisitorSession user={me.user} config={config} refresh={refresh} onSignedIn={signedIn} authPage={needsAccount || resetPage}>
        {page}
      </VisitorSession> : page}
    </UpdateDraftContext.Provider>
    {me?.user && <AccountConnectionNote />}
    {saved && <div className="visitor-saved" role="status">{t('visitorSaved')}</div>}
  </I18n.Provider>
}

async function start() {
  const root = document.getElementById('root')
  const snapshot = document.getElementById('first-paint')
  if (snapshot && !hasDesktop) {
    // 请求期间保留服务端页面，不让加载图标替换首屏。
    try {
      const [config, session] = await Promise.all([get('/api/config').then(loadPlugins), get('/api/me')])
      if (session?.user === null) {
        setVisitorMode(false)
        const initial = { ...JSON.parse(snapshot.textContent), config }
        hydrateRoot(root, <StrictMode><App initial={initial} /></StrictMode>)
        return
      }
    } catch {
      root.removeAttribute('data-pending')
      root.removeAttribute('inert')
      createRoot(root).render(<StrictMode><App failed /></StrictMode>)
      return
    }
  }
  root.removeAttribute('data-pending')
  root.removeAttribute('inert')
  createRoot(root).render(<StrictMode><App /></StrictMode>)
}
// 模块异步下载，浏览器可先解析锚点。缓存命中时也须等正文解析完成。
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
else start()
