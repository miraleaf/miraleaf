import { renderToString } from 'react-dom/server'
import { I18n, translator } from './i18n.js'
import { Landing } from './pages/Landing.jsx'
import { Help } from './pages/Help.jsx'
import { Demo } from './pages/Demo.jsx'
import { Login } from './pages/Login.jsx'
import { SharedSubscription } from './pages/SubscriptionShare.jsx'
import { isActivityPage, isAuthPage } from '@shared/public-pages.js'

// 只有可选的注册来源字段需要在首次显示表单时加载。
const sources = import.meta.glob('./plugins/sources.jsx', { eager: true })['./plugins/sources.jsx']
const messages = import.meta.glob('./plugins/sources.strings.js', { eager: true, import: 'default' })['./plugins/sources.strings.js']

export function renderPublic({ path, lang, config, origin, feed }) {
  const onVisit = config.visitors ? () => {} : undefined
  const translate = translator(lang)
  let page
  let t = translate
  if (path === '/') page = <Landing config={config} />
  else if (path === '/help/agents') page = <Help config={config} origin={origin} signedIn={false} />
  else if (path === '/demo') page = <Demo config={config} draft={{ current: null }} signedIn={false} />
  else if (isAuthPage(path)) {
    const fields = config.plugins?.includes('sources') && sources?.SignupFields
    if (fields) t = key => messages?.[lang]?.[key] ?? translate(key)
    page = <Login config={config} register={/^\/signup\/?$/.test(path)} resetPage={/^\/reset-password\/?$/.test(path)}
      onVisit={path.startsWith('/reset-password') ? undefined : onVisit} SignupFields={fields || null} />
  } else if (isActivityPage(path)) {
    page = <SharedSubscription activity config={config} token={config.activity?.token} initialData={feed} />
  } else return ''
  return renderToString(<I18n.Provider value={{ lang, t }}>{page}</I18n.Provider>)
}
