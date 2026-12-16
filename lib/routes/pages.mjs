import { isPublicPage, publicPages } from '../../shared/public-pages.js'
import { createShareCard, robots, sitemap } from '../sharecard.mjs'

// The workspace needs the application, but is never part of the public site.
const workspace = /^\/(?:login|signup|subscriptions|account|oauth\/authorize|library(?:\/connect|\/read\/[^/]+)?|(?:invite|project)\/[^/]+)\/?$/

export function mountPages(app, { config, file, staticFiles }) {
  const page = createShareCard({ file, config })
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
  app.use(staticFiles)
  app.get(/.*/, (req, res) => {
    if (!isPublicPage(req.path)) {
      res.set('X-Robots-Tag', 'noindex, nofollow')
      if (!workspace.test(req.path)) return res.status(404).type('text/plain').send('Not found')
    }
    res.set({ 'Cache-Control': 'no-cache', Vary: 'Accept-Language, User-Agent' }).type('html').send(page(req))
  })
}
