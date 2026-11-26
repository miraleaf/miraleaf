import fs from 'node:fs'

/**
 * The app's page with its title and share card filled in: what a link shows when pasted into a chat, a post or a
 * search result (Open Graph and X's card), with the server's own address and name. Every route of the app answers
 * with this page, so the card is the site's, not the route's. In Chinese, or in English for readers and link
 * fetchers that ask for English (`?lang=en`, Accept-Language, the fetchers of X, Facebook, LinkedIn, Slack, Discord,
 * Reddit, Telegram).
 */
const TEXT = {
  zh: {
    title: '在排版好的页面上，一起把论文写完',
    description: 'AI 协作 LaTeX 编辑器：和合作者、AI 一起在页面上直接改，从自己的文献库里引用，存下来的仍是标准 LaTeX 源码。',
    alt: '论文页面上的协作编辑',
    locale: 'zh_CN',
    lang: 'zh-CN',
  },
  en: {
    title: 'Write on the laid-out page. Together.',
    description: 'AI collaborative LaTeX editor. Edit in place with collaborators and an AI agent, cite from your own paper library, and keep plain LaTeX source.',
    alt: 'Editing a paper together on the laid-out page',
    locale: 'en_US',
    lang: 'en',
  },
}
const ENGLISH_FETCHERS = /Twitterbot|facebookexternalhit|LinkedInBot|Slackbot|Discordbot|redditbot|TelegramBot/i

const escape = value => String(value).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch])

/** The language of the card: `?lang=`, then the first language the reader asks for, then the fetchers above. */
export function cardLanguage(req) {
  const asked = String(req.query?.lang ?? '')
  if (asked === 'en' || asked === 'zh') return asked
  const first = String(req.headers['accept-language'] ?? '').split(',')[0].trim().toLowerCase()
  if (first.startsWith('en')) return 'en'
  if (first.startsWith('zh')) return 'zh'
  return ENGLISH_FETCHERS.test(String(req.headers['user-agent'] ?? '')) ? 'en' : 'zh'
}

/**
 * The address links are made with: the server's public address (MIRALEAF_PUBLIC_URL), or, where that is left at its
 * local default, the address the request came to.
 */
function addressOf(config, req) {
  const configured = String(config.publicUrl ?? '').replace(/\/+$/, '')
  if (configured && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(configured)) return configured
  const host = typeof req.get === 'function' ? req.get('host') : req.headers?.host
  return host && /^[\w.:[\]-]+$/.test(host) ? `${req.protocol ?? 'http'}://${host}` : configured
}

/**
 * `page(req)`: the HTML of `file` (the built index.html, read again when it changes) with the card for this request.
 * `config`: the server's, read on each request (`siteName`, `publicUrl`).
 */
export function createShareCard({ file, config }) {
  let base = null
  const read = () => {
    const changed = fs.statSync(file).mtimeMs
    if (!base || base.changed !== changed) base = { changed, html: fs.readFileSync(file, 'utf8') }
    return base.html
  }
  return function page(req) {
    const text = TEXT[cardLanguage(req)]
    const siteName = config.siteName || 'Miraleaf'
    const publicUrl = addressOf(config, req)
    const title = `${siteName} · ${text.title}`
    const url = `${publicUrl}${req.path}`
    const tags = [
      `<meta name="description" content="${escape(text.description)}" />`,
      '<meta property="og:type" content="website" />',
      `<meta property="og:site_name" content="${escape(siteName)}" />`,
      `<meta property="og:title" content="${escape(title)}" />`,
      `<meta property="og:description" content="${escape(text.description)}" />`,
      `<meta property="og:url" content="${escape(url)}" />`,
      `<meta property="og:image" content="${escape(`${publicUrl}/og.png`)}" />`,
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
      `<meta property="og:image:alt" content="${escape(text.alt)}" />`,
      `<meta property="og:locale" content="${text.locale}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
    ].join('\n    ')
    return read()
      .replace(/<html lang="[^"]*">/, `<html lang="${text.lang}">`)
      .replace(/<title>[^<]*<\/title>/, `<title>${escape(title)}</title>\n    ${tags}`)
  }
}
