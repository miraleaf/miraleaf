import fs from 'node:fs'
import { explicitLanguage, isPublicPage, localizedPath, publicPages } from '../shared/public-pages.js'
import { copy } from '../web/src/landing/copy.js'
import { agentsHelp } from '../web/src/help/agents.js'

const ENGLISH_FETCHERS = /Twitterbot|facebookexternalhit|LinkedInBot|Slackbot|Discordbot|redditbot|TelegramBot/i
const escape = value => String(value).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch])

/** The language of the card: `?lang=`, then the first language the reader asks for, then the fetchers above. */
export function cardLanguage(req) {
  const asked = explicitLanguage(req.query?.lang)
  if (asked) return asked
  const first = String(req.headers['accept-language'] ?? '').split(',')[0].trim().toLowerCase()
  if (first.startsWith('en')) return 'en'
  if (first.startsWith('zh')) return 'zh'
  return ENGLISH_FETCHERS.test(String(req.headers['user-agent'] ?? '')) ? 'en' : 'zh'
}

/** Prefer the configured public address. A local install can use its actual host and port. */
function addressOf(config, req) {
  const configured = String(config.publicUrl ?? '').replace(/\/+$/, '')
  if (configured && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(configured)) return configured
  const host = typeof req.get === 'function' ? req.get('host') : req.headers?.host
  return host && /^[\w.:[\]-]+$/.test(host) ? `${req.protocol ?? 'http'}://${host}` : configured
}

// The download page is served separately by the reverse proxy on some installations.
const hasDownloads = (config, origin) => config.desktopDownloadUrl === `${origin}/download/`

export function sitemap(config, req) {
  const origin = addressOf(config, req)
  const urls = Object.keys(publicPages).flatMap(route => ['', 'en', 'zh'].map(lang => origin + localizedPath(route, lang)))
  if (hasDownloads(config, origin)) urls.push(config.desktopDownloadUrl)
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(url => `  <url><loc>${escape(url)}</loc></url>`), '</urlset>', ''].join('\n')
}

export function robots(config, req) {
  // The browser needs both API calls to render the public pages. Do not block their scripts or styles either.
  return ['User-agent: *', 'Allow: /', 'Allow: /api/config$', 'Allow: /api/me$', 'Disallow: /api/',
    'Disallow: /collab/', 'Disallow: /events/', 'Disallow: /mcp', '',
    `Sitemap: ${addressOf(config, req)}/sitemap.xml`, ''].join('\n')
}

/** The same public copy as React, readable before the bundle arrives or if JavaScript is off. */
function preview(route, lang, siteName, downloads) {
  const home = copy[lang]
  const help = agentsHelp[lang]
  const other = lang === 'zh' ? 'en' : 'zh'
  const links = [`<a href="${localizedPath('/', lang)}">${escape(siteName)}</a>`,
    `<a href="${localizedPath('/help/agents', lang)}">${escape(help.title)}</a>`,
    `<a href="${localizedPath(route, other)}" lang="${other}">${other === 'en' ? 'English' : '简体中文'}</a>`]
  if (downloads) links.push(`<a href="/download/">${escape(home.desktop)}</a>`)
  if (home.demo) links.push(`<a href="${localizedPath('/demo', lang)}">${escape(home.demo)}</a>`)
  const heading = value => `<h1 class="serif">${escape(value)}</h1>`
  const paragraph = value => `<p>${escape(value)}</p>`
  let body
  if (route === '/') {
    const sections = Object.entries(home.windows).map(([id, section]) =>
      `<section id="${id}"><h2>${escape(section.title)}</h2>${section.scenes.map(([, detail]) => paragraph(detail)).join('')}</section>`)
    return `<div class="lp"><header class="lp-nav"><span class="brand-row"><span class="brand-mark"></span>
        <span class="brand-name serif">${escape(siteName)}</span></span></header>
      <section class="lp-hero">
        <p class="lp-eyebrow">${escape(home.eyebrow)}</p>
        <h1 class="serif"><span>${escape(home.h1a)}</span> <span>${escape(home.h1b)}</span></h1>
        <p class="lp-sub">${escape(home.sub)}</p>
        <nav class="lp-hero-cta">${links.join(' · ')}</nav>
      </section><main class="help-page">${sections.join('')}</main></div>`
  } else if (route === '/help/agents') {
    body = heading(help.title) + help.lead.map(paragraph).join('') + `<h2>${escape(help.connect.title)}</h2>` +
      `<ol>${help.connect.steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol>` + paragraph(help.connect.pdfs)
  } else {
    body = heading(home.demoTitle) + paragraph(publicPages[route][lang].description) + paragraph(home.demoNote)
  }
  return `<main class="help-page"><nav>${links.join(' · ')}</nav>${body}</main>`
}

function publicTags(route, origin, url, siteName, description) {
  const links = [`<link rel="canonical" href="${escape(url)}" />`]
  for (const [code, lang] of [['en', 'en'], ['zh-Hans', 'zh'], ['x-default', '']]) {
    links.push(`<link rel="alternate" hreflang="${code}" href="${escape(origin + localizedPath(route, lang))}" />`)
  }
  if (route === '/') {
    const data = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebSite', name: siteName, url: origin + '/', inLanguage: ['en', 'zh-Hans'] },
      { '@type': 'WebApplication', name: siteName, url: origin + '/', applicationCategory: 'ProductivityApplication', operatingSystem: 'Web', description },
    ] }
    links.push(`<script type="application/ld+json">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>`)
  }
  return links
}

/** Serve the built HTML with the site's own title, share card and anonymous public content. */
export function createShareCard({ file, config }) {
  let base = null
  const read = () => {
    const changed = fs.statSync(file).mtimeMs
    if (!base || base.changed !== changed) base = { changed, html: fs.readFileSync(file, 'utf8') }
    return base.html
  }
  return function page(req) {
    const lang = cardLanguage(req)
    const zh = lang === 'zh'
    const siteName = config.siteName || 'Miraleaf'
    const origin = addressOf(config, req)
    const visible = isPublicPage(req.path)
    // Do not repeat a project ID, OAuth request or invitation token in the share card.
    const url = origin + (visible ? localizedPath(req.path, req.query?.lang) : '/')
    const text = publicPages[visible ? req.path : '/'][lang]
    const title = `${siteName} · ${text.title}`
    const tags = [
      ...(visible ? publicTags(req.path, origin, url, siteName, text.description) : ['<meta name="robots" content="noindex, nofollow" />']),
      `<meta name="description" content="${escape(text.description)}" />`,
      '<meta property="og:type" content="website" />',
      `<meta property="og:site_name" content="${escape(siteName)}" />`,
      `<meta property="og:title" content="${escape(title)}" />`,
      `<meta property="og:description" content="${escape(text.description)}" />`,
      `<meta property="og:url" content="${escape(url)}" />`,
      `<meta property="og:image" content="${escape(origin)}/og.png" />`,
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
      `<meta property="og:image:alt" content="${zh ? '论文页面上的协作编辑' : 'Editing a paper together on the laid-out page'}" />`,
      `<meta property="og:locale" content="${zh ? 'zh_CN' : 'en_US'}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
    ].join('\n    ')
    return read()
      .replace(/<html lang="[^"]*">/, `<html lang="${zh ? 'zh-CN' : 'en'}">`)
      .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>\n    ${tags}`)
      .replace('<div id="root"></div>', () => `<div id="root">${visible ? preview(req.path, lang, siteName, hasDownloads(config, origin)) : ''}</div>`)
  }
}
