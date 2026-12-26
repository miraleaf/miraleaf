import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { mountPages } from '../lib/routes/pages.mjs'
import { publicPages } from '../shared/public-pages.js'

const origin = 'https://papers.example.org'
async function serve(t, options = {}) {
  // The same entry point as a production build, without needing Vite before npm test.
  const app = express()
  const config = { publicUrl: origin + '/', ...options }
  const file = fileURLToPath(new URL('../web/index.html', import.meta.url))
  mountPages(app, { file, config, staticFiles: express.static(fileURLToPath(new URL('../web/public', import.meta.url))) })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return (route, headers) => fetch(`http://127.0.0.1:${server.address().port}${route}`, { headers, redirect: 'manual' })
}

test('robots and sitemap list the site’s real public pages, with reciprocal language links and readable HTML', async t => {
  const get = await serve(t, { desktopDownloadUrl: 'https://files.example.org/download/' })
  const robots = await get('/robots.txt')
  assert.match(robots.headers.get('content-type'), /^text\/plain/)
  const rules = await robots.text()
  assert.match(rules, /User-agent: \*\nAllow: \/\n/)
  assert.ok(rules.includes(`Sitemap: ${origin}/sitemap.xml`))
  for (const url of ['/api/config', '/api/me']) assert.ok(rules.includes('Allow: ' + url + '$'))
  const map = await get('/sitemap.xml')
  assert.match(map.headers.get('content-type'), /^application\/xml/)
  const xml = await map.text()
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1])
  const routes = Object.keys(publicPages)
  assert.ok(routes.includes('/') && routes.includes('/help/agents'))
  assert.deepEqual(urls, routes.flatMap(route => ['', '?lang=en', '?lang=zh'].map(q => origin + route + q)))
  assert.doesNotMatch(xml, /account|login|project|invite|library|oauth|signup|files\.example/)
  const titles = new Set()
  for (const url of urls) {
    const { pathname, search } = new URL(url)
    const en = search !== '?lang=zh'
    const response = await get(pathname + (search || '?ref=discard'), { 'accept-language': en ? 'zh' : 'en' })
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.ok(html.includes(`rel="canonical" href="${url}"`))
    assert.ok(html.includes(`hreflang="zh-Hans" href="${origin}${pathname}?lang=zh"`))
    assert.ok(html.includes(`hreflang="en" href="${origin}${pathname}?lang=en"`))
    assert.ok(html.includes(`hreflang="x-default" href="${origin}${pathname}"`))
    assert.ok(html.includes(search === '?lang=zh' ? 'lang="zh-CN"' : 'lang="en"'))
    if (en) assert.doesNotMatch(html, /\p{Script=Han}/u)
    if (pathname === '/') {
      assert.ok(html.includes(`class="button lp-cta" href="/login?lang=${en ? 'en' : 'zh'}"`))
      assert.doesNotMatch(html, /访客记录|Continue as a visitor|href="\/activities/)
      assert.match(html, /<section id="research-flow">[\s\S]*?PDF[\s\S]*?<section id="write">/)
      assert.doesNotMatch(html, /<video|\.mp4|80-second demo|80 秒演示/)
      assert.ok(html.includes('href="#about"') && html.includes('href="#join-us"'))
      assert.ok(html.includes('https://github.com/miraleaf/miraleaf/blob/main/.github/CONTRIBUTING.md'))
    }
    assert.doesNotMatch(html, /noindex|discard|127\.0\.0\.1/)
    assert.match(html, /<div id="root">[\s\S]*<h1[^>]*>.+?<\/h1>[\s\S]*<p[^>]*>.+?<\/p>/)
    assert.match(html, /<a href="\/help\/agents\?lang=/)
    assert.equal((html.match(/<title>/g) ?? []).length, 1)
    if (search) titles.add(html.match(/<title>(.+)<\/title>/)[1])
  }
  assert.equal(titles.size, routes.length * 2)
})

test('site identity is escaped in HTML and JSON-LD, downloads and IndexNow require explicit configuration', async t => {
  const siteName = 'A & B </script><b>$&'
  const key = crypto.randomUUID()
  const get = await serve(t, { siteName, desktopDownloadUrl: origin + '/download/', env: { MIRALEAF_INDEXNOW_KEY: key } })
  const html = await (await get('/?lang=en')).text()
  assert.ok(html.includes('A &amp; B &lt;/script&gt;&lt;b&gt;$&amp;'))
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1])
  assert.equal(data['@graph'][0].name, siteName)
  assert.equal(data['@graph'][0].url, origin + '/')
  assert.ok(html.includes('href="/download/"'))
  const xml = await (await get('/sitemap.xml')).text()
  assert.ok(xml.includes(`<loc>${origin}/download/</loc>`))
  assert.ok(!xml.includes(key) && !html.includes(key))
  const verification = await get('/' + key + '.txt')
  assert.equal(await verification.text(), key)
  assert.match(verification.headers.get('content-type'), /^text\/plain/)
  assert.equal((await get('/' + crypto.randomUUID() + '.txt')).status, 404)
})

test('workspace links still boot without reflecting secrets. Unknown routes and missing assets return 404', async t => {
  const get = await serve(t)
  for (const route of ['/login', '/signup', '/project/hidden-id', '/invite/hidden-id', '/library', '/library/connect', '/subscriptions?feed=hidden-id',
    '/library/read/hidden-id', '/library/item/hidden-id', '/account', '/account/billing?return=hidden-id', '/account/tokens', '/account/admin', '/reset-password', '/oauth/authorize?state=hidden-id']) {
    const response = await get(route)
    assert.equal(response.status, 200, route)
    assert.match(response.headers.get('x-robots-tag'), /noindex/)
    const html = await response.text()
    assert.match(html, /name="robots" content="noindex, nofollow"/)
    assert.match(html, /<script type="module"/)
    assert.doesNotMatch(html, /hidden-id|rel="canonical"|<h1|application\/ld\+json/)
  }
  for (const route of ['/missing-page', '/account/unknown', '/help/unknown', '/assets/absent.js', '/unconfigured.txt']) {
    assert.equal((await get(route)).status, 404)
  }
  for (const [route, dest] of [['/index.html', '/'], ['/help', '/help/agents'], ['/help/agents/', '/help/agents']]) {
    const response = await get(route + '?lang=en')
    assert.equal(response.status, 301)
    assert.equal(response.headers.get('location'), dest + '?lang=en')
  }
})

test('self-hosted servers do not publish a cloud privacy policy', async t => {
  const self = await serve(t, { mode: 'selfhost' })
  assert.equal((await self('/privacy')).status, 404)
})
