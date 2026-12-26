import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { canonicalPath, downloadLink, explicitLanguage, isActivityPage, isAuthPage, isMiraleafHostedOrigin, isPublicPage, localizedPath, publicLanguage, publicPages, shareImage, showActivity, subscriptionDirectoryPath } from '../shared/public-pages.js'
import { copy, extraShowcases, primaryShowcases, projectSections } from '../web/src/landing/copy.js'
import { agentsHelp } from '../web/src/help/agents.js'

const ENGLISH_FETCHERS = /Twitterbot|facebookexternalhit|LinkedInBot|Slackbot|Discordbot|redditbot|TelegramBot/i
const escape = value => String(value).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch])

/** Keep public HTML in sync with the site. Private share links still use the reader's language. */
export function cardLanguage(req) {
  if (isPublicPage(req.path) || isActivityPage(req.path) || isAuthPage(req.path)) return publicLanguage(req.query?.lang)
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
  const urls = [...new Set(Object.keys(publicPages).flatMap(route =>
    ['', 'en', 'zh'].map(lang => origin + canonicalPath(origin, route, lang))))]
  if (hasDownloads(config, origin)) {
    urls.push(config.desktopDownloadUrl)
    if (isMiraleafHostedOrigin(origin)) urls.push(config.desktopDownloadUrl + '?lang=zh')
  }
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
    `<a href="${localizedPath(route, other)}" hreflang="${other}">${other === 'en' ? 'English' : 'Chinese'}</a>`]
  if (downloads) links.push(`<a href="${downloadLink('/download/', lang)}">${escape(home.desktop)}</a>`)
  if (home.demo) links.push(`<a href="${localizedPath('/demo', lang)}">${escape(home.demo)}</a>`)
  const heading = value => `<h1 class="serif">${escape(value)}</h1>`
  const paragraph = value => `<p>${escape(value)}</p>`
  let body
  if (route === '/') {
    function showcase(id) {
      const section = home.windows[id]
      const steps = section.more ? [...section.scenes, section.more] : section.scenes
      const details = steps.map(([title, detail]) => `<h3>${escape(title)}</h3>${paragraph(detail)}`).join('')
      const official = section.official ? `<h3>${escape(section.official[0])}</h3><p><a href="${escape(section.official[2])}">${escape(section.official[1])}</a></p>` : ''
      return `<section id="${id}"><h2>${escape(section.title)}</h2>${details}${official}</section>`
    }
    const sections = primaryShowcases.map(showcase)
    sections.push(`<details><summary>${escape(home.moreFeatures)}</summary>${extraShowcases.map(showcase).join('')}</details>`)
    for (const { id, title, body, links } of projectSections(home)) {
      sections.push(`<section id="${id}"><h2>${escape(title)}</h2>${paragraph(body)}${links.map(([label, href]) =>
        `<a href="${escape(href)}">${escape(label)}</a>`).join(' · ')}</section>`)
    }
    return `<div class="lp"><header class="lp-nav"><span class="brand-row"><span class="brand-mark"></span>
        <span class="brand-name serif">${escape(siteName)}</span></span>
        <nav class="lp-links"><a href="${localizedPath(subscriptionDirectoryPath, lang)}">${escape(home.subscriptions)}</a><a href="#about">${escape(home.about)}</a><a href="#join-us">${escape(home.join)}</a></nav></header>
      <section class="lp-hero">
        <p class="lp-eyebrow">${escape(home.eyebrow)}</p>
        <h1 class="serif"><span>${escape(home.h1a)}</span> <span>${escape(home.h1b)}</span></h1>
        <p class="lp-sub">${escape(home.sub)}</p>
        <div class="lp-hero-cta"><a class="button lp-cta" href="${localizedPath('/login', lang)}">${escape(home.loginCta)}</a></div>
      </section><main class="help-page"><nav>${links.join(' · ')}</nav>${sections.join('')}</main></div>`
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
    links.push(`<link rel="alternate" hreflang="${code}" href="${escape(origin + canonicalPath(origin, route, lang))}" />`)
  }
  if (route === '/') {
    // Keep independent installations separate from the hosted application.
    const hosted = isMiraleafHostedOrigin(origin)
    const publisher = { '@id': 'https://lunemira.com/#organization' }
    const identity = hosted ? { '@id': 'https://lunemira.com/miraleaf/#app', publisher,
      sameAs: ['https://github.com/miraleaf/miraleaf'] } : {}
    const data = { '@context': 'https://schema.org', '@graph': [
      ...(hosted ? [{ '@type': 'Organization', ...publisher, name: 'Lunemira', url: 'https://lunemira.com/' }] : []),
      { '@type': 'WebSite', ...(hosted ? { publisher } : {}), name: siteName, url: origin + '/', inLanguage: ['en', 'zh-Hans'] },
      { '@type': 'WebApplication', ...identity, name: siteName, url: origin + '/', applicationCategory: 'ProductivityApplication', operatingSystem: 'Web', description },
    ] }
    links.push(`<script type="application/ld+json">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>`)
  }
  return links
}

/** Serve the built HTML with the site's own title, share card and anonymous public content. */
export function createShareCard({ file, config, publicSettings }) {
  const renderer = path.resolve(path.dirname(file), '.server/first-paint.mjs')
  const render = publicSettings && fs.existsSync(renderer) ? createRequire(import.meta.url)(renderer).renderPublic : null
  // 每条公开路由每种语言只保留一份。活动及任何账户数据都不进入缓存。
  const cache = new Map()
  function firstPaint(route, lang, origin, feature, feed) {
    const settings = { ...publicSettings(), activity: feature }
    const key = route + ':' + lang
    const version = JSON.stringify([settings, origin])
    if (!feed && cache.get(key)?.version === version) return cache.get(key).html
    const html = render({ path: route, lang, origin, config: settings, feed })
    if (!feed) cache.set(key, { version, html })
    return html
  }
  let base = null
  const read = () => {
    const changed = fs.statSync(file).mtimeMs
    if (!base || base.changed !== changed) base = { changed, html: fs.readFileSync(file, 'utf8') }
    return base.html
  }
  return function page(req, share, { guest = true, feature, feed = null } = {}) {
    const lang = cardLanguage(req)
    const zh = lang === 'zh'
    const image = shareImage(lang)
    const siteName = config.siteName || 'Miraleaf'
    const origin = addressOf(config, req)
    const visible = isPublicPage(req.path)
    // Do not repeat a project ID, OAuth request or invitation token in the share card.
    const url = origin + (share?.activity ? localizedPath('/activities', req.query?.lang) : share ? '/s/'+share.token : visible ? canonicalPath(origin, req.path, req.query?.lang) : '/')
    const text = share?.activity && !showActivity(lang) ? { title:'Activities', description:'This activity is available in Chinese.' }
      : share ? {title:share.plan.name, description:zh ?
      '查看近期推荐，关注后在 Miraleaf 同步接收新论文。' : 'Preview recent papers and follow this research feed on Miraleaf.'}
      : publicPages[visible ? req.path : '/'][lang]
    const title = `${siteName} · ${text.title}`
    const tags = [
      ...(visible ? publicTags(req.path, origin, url, siteName, text.description) : ['<meta name="robots" content="noindex, nofollow" />']),
      `<meta name="description" content="${escape(text.description)}" />`,
      '<meta property="og:type" content="website" />',
      `<meta property="og:site_name" content="${escape(siteName)}" />`,
      `<meta property="og:title" content="${escape(title)}" />`,
      `<meta property="og:description" content="${escape(text.description)}" />`,
      `<meta property="og:url" content="${escape(url)}" />`,
      `<meta property="og:image" content="${escape(origin)}${image.path}" />`,
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
      `<meta property="og:image:alt" content="${escape(share ? text.title : image.alt)}" />`,
      `<meta property="og:locale" content="${image.locale}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
    ].join('\n    ')
    const markup = guest && render && (visible || isAuthPage(req.path) || isActivityPage(req.path)) ? firstPaint(req.path, lang, origin, feature, feed) : ''
    const fallback = !render && guest && visible ? preview(req.path, lang, siteName, hasDownloads(config, origin)) : ''
    const initial = markup ? JSON.stringify({ feed, origin }).replaceAll('<', '\\u003c') : ''
    // 登录前表单不可提交。脚本及公开接口就绪后，浏览器直接接管已有节点。
    const root = markup
      ? `<div id="root" data-pending${isAuthPage(req.path) ? ' inert' : ''}>${markup}</div><script type="application/json" id="first-paint">${initial}</script>`
      : `<div id="root">${fallback}</div>`
    return read()
      .replace(/<html lang="[^"]*">/, `<html lang="${zh ? 'zh-CN' : 'en'}">`)
      .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>\n    ${tags}`)
      .replace('<div id="root"></div>', () => root)
  }
}
