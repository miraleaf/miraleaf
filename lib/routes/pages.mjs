import { isAuthPage, isPublicPage, publicPages } from '../../shared/public-pages.js'
import { cardLanguage, createShareCard, robots, sitemap } from '../sharecard.mjs'

// The workspace needs the application, but is never part of the public site.
const workspace = /^\/(?:login|signup|reset-password|subscriptions|account(?:\/(?:billing|tokens|admin))?|oauth\/authorize|library(?:\/connect|\/(?:read|item)\/[^/]+|\/read\/[0-9a-f-]{36}\/project\/[0-9a-f-]{36})?|(?:invite|project)\/[^/]+)\/?$/

export function mountPages(app, { config, subscriptions, file, staticFiles, publicSettings, signedIn = () => false }) {
  const page = createShareCard({ file, config, publicSettings })
  app.get('/robots.txt', (req, res) => res.type('text/plain').send(robots(config, req)))
  app.get('/sitemap.xml', (req, res) => res.type('application/xml').send(sitemap(config, req)))
  // Verify this host for IndexNow only when the operator has configured a key.
  const key = config.env?.MIRALEAF_INDEXNOW_KEY
  if (key && /^[a-zA-Z0-9-]{8,128}$/.test(key)) {
    app.get(`/${key}.txt`, (req, res) => res.set('X-Robots-Tag', 'noindex').type('text/plain').send(key))
  }
  // Never serve the unadorned Vite index or let a missing asset look like another copy of the home page.
  const redirects = new Map([['/index.html', '/'], ['/help', '/help/agents'], ['/help/', '/help/agents']])
  for (const route of Object.keys(publicPages)) if (route !== '/') redirects.set(route + '/', route)
  app.get([...redirects.keys()], (req, res, next) => {
    const route = redirects.get(req.path)
    if (!route) return next()
    res.redirect(301, route + req.originalUrl.slice(req.path.length))
  })
  app.get('/activities', (req,res)=>{
    res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'})
    const feature = subscriptions.sharing.activity(config.env?.MIRALEAF_ACTIVITY_SHARE)
    const guest = !signedIn(req)
    if (!feature) return res.status(404).type('html').send(page(req, null, { guest }))
    const feed = guest && cardLanguage(req) === 'zh'
      ? subscriptions.sharing.preview(feature.token, Number(config.env.MIRALEAF_ACTIVITY_ISSUE)) : null
    res.type('html').send(page(req, {plan:feature, activity:true}, { guest, feature, feed }))
  })
  app.get(/^\/s\/([A-Za-z0-9_-]{32})(?:\/join)?\/?$/, (req,res,next)=>{
    res.set({'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'})
    try {
      const {plan}=subscriptions.sharing.preview(req.params[0])
      const official = subscriptions.sharing.official(config.env?.MIRALEAF_OFFICIAL_SUBSCRIPTIONS,config.env?.MIRALEAF_ACTIVITY_SHARE)
        .find(topic=>topic.token===req.params[0])
      res.type('html').send(page(req,{plan:official ? {...plan,name:official.title[cardLanguage(req)]} : plan,token:req.params[0]}))
    } catch(error) {
      if(error.status!==404) return next(error)
      res.status(404).type('html').send(page(req))
    }
  })
  app.use(staticFiles)
  app.get(/.*/, (req, res) => {
    if (!isPublicPage(req.path)) {
      res.set('X-Robots-Tag', 'noindex, nofollow')
      if (!workspace.test(req.path)) return res.status(404).type('text/plain').send('Not found')
    }
    const guest = (isPublicPage(req.path) || isAuthPage(req.path)) && !signedIn(req)
    res.set({ 'Cache-Control': 'private, no-cache', Vary: 'Cookie' })
      .type('html').send(page(req, null, { guest }))
  })
}
