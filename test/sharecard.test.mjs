import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cardLanguage, createShareCard } from '../lib/sharecard.mjs'

// The page's title and share card (lib/sharecard.mjs): what a pasted link shows.

const request = ({ path: route = '/', query = {}, headers = {} } = {}) => ({ path: route, query, headers })

test('share card: language from the query, the reader, then the fetcher', () => {
  assert.equal(cardLanguage(request()), 'zh')
  assert.equal(cardLanguage(request({ headers: { 'accept-language': 'en-GB,en;q=0.9' } })), 'en')
  assert.equal(cardLanguage(request({ headers: { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' } })), 'zh')
  assert.equal(cardLanguage(request({ headers: { 'user-agent': 'Twitterbot/1.0' } })), 'en')
  assert.equal(cardLanguage(request({ query: { lang: 'zh' }, headers: { 'accept-language': 'en' } })), 'zh')
  assert.equal(cardLanguage(request({ query: { lang: 'fr' }, headers: { 'accept-language': 'fr' } })), 'zh')
})

test('share card: title, Open Graph and X tags with the server\'s address, the page read again when rebuilt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-card-'))
  try {
    const file = path.join(dir, 'index.html')
    fs.writeFileSync(file, '<!doctype html>\n<html lang="zh-CN">\n  <head>\n    <title>Miraleaf</title>\n    <script src="/assets/a.js"></script>\n  </head>\n</html>\n')
    const page = createShareCard({ file, config: { siteName: 'Lab "Leaf"', publicUrl: 'https://papers.example.org' } })
    const en = page(request({ path: '/help/agents', headers: { 'accept-language': 'en' } }))
    assert.match(en, /<html lang="en">/)
    assert.match(en, /<title>Lab &quot;Leaf&quot; · Connect Claude Code or Codex to LaTeX with MCP<\/title>/)
    assert.match(en, /<meta property="og:image" content="https:\/\/papers\.example\.org\/og\.png" \/>/)
    assert.match(en, /<meta property="og:url" content="https:\/\/papers\.example\.org\/help\/agents" \/>/)
    assert.match(en, /<meta name="twitter:card" content="summary_large_image" \/>/)
    assert.match(en, /<meta property="og:locale" content="en_US" \/>/)
    assert.equal((en.match(/<title>/g) ?? []).length, 1)
    assert.match(en, /<script src="\/assets\/a\.js"><\/script>/)
    const zh = page(request())
    assert.match(zh, /<html lang="zh-CN">/)
    assert.match(zh, /<meta property="og:description" content="AI 协作 LaTeX 编辑器。/)
    const demo = page(request({ path: '/demo', query: { lang: 'en', ref: 'sample-channel' } }))
    assert.match(demo, /<title>Lab &quot;Leaf&quot; · Try the LaTeX editor without signing up<\/title>/)
    assert.match(demo, /property="og:url" content="https:\/\/papers\.example\.org\/demo\?lang=en"/)
    assert.doesNotMatch(demo, /sample-channel/)
    assert.match(page(request({ path: '/demo', query: { lang: 'zh' } })), /在线试写 LaTeX，无需登录/)
    // A new build (new asset names) is served without a restart.
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('/assets/a.js', '/assets/b.js'))
    const later = new Date(Date.now() + 5000)
    fs.utimesSync(file, later, later)
    assert.match(page(request()), /\/assets\/b\.js/)
    // Where no public address is set, links name the address the request came to.
    const local = createShareCard({ file, config: { siteName: 'Miraleaf', publicUrl: 'http://localhost:3000' } })
    assert.match(local(request({ headers: { host: 'lab.example.edu:8080' } })), /og:image" content="http:\/\/lab\.example\.edu:8080\/og\.png"/)
    assert.match(local(request()), /og:image" content="http:\/\/localhost:3000\/og\.png"/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
