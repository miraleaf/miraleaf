// npm run build && npm run build:extension && node test/clipper-smoke.mjs
// Requires the full Playwright Chromium browser. Run only against a throwaway local instance.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { unzipSync } from 'fflate'
import { boot } from './helpers.mjs'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'miraleaf-clipper-'))
let app, browser
try {
  await fs.cp(new URL('../extension/dist/', import.meta.url), dir, { recursive: true })
  // The browser's permission prompt is outside Playwright. Limit the test grant to loopback, in this copy only.
  const file = path.join(dir, 'manifest.json')
  const manifest = JSON.parse(await fs.readFile(file, 'utf8'))
  assert.equal(manifest.host_permissions, undefined)
  await fs.writeFile(file, JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*'] }))
  app = await boot()
  browser = await chromium.launchPersistentContext('', {
    headless: true, channel: 'chromium', locale: 'en-US',
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  })
  browser.setDefaultTimeout(15000)
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker')
  const base = `chrome-extension://${new URL(worker.url()).host}`
  const data = { name: 'Flight Test', email: 'glider-clip@example.org', password: crypto.randomUUID(), uiLanguage: 'en' }
  const registration = await browser.request.post(app.base + '/api/auth/register', { data })
  assert.equal(registration.status(), 201)
  const { csrf } = await registration.json()
  const group = await (await browser.request.post(app.base + '/api/library/collections', {
    headers: { 'x-csrf-token': csrf }, data: { name: 'Flight club' },
  })).json()
  const source = await browser.newPage()
  await source.route('**/glider-note', route => route.fulfill({
    contentType: 'text/html', body: `<title>Flight notebook</title><meta property="og:type" content="article"><meta name="author" content="Example Studio">
      <article>Short folded wings remained steady.</article>
      <a href="/wing_(B).pdf">Wing B</a> <a href="/wing_(B).pdf?utm_source=copy">Duplicate</a>
      <a href="https://github.com/example/airfoil">Airfoil code</a>
      <a href="https://youtu.be/QqrStUvwxYz">Flight video</a>
      <a href="javascript:void(0)">Skip this one</a>`,
  }))
  await source.goto(app.base + '/glider-note')
  await source.evaluate(() => getSelection().selectAllChildren(document.querySelector('article')))
  const tab = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id)
  const url = `${base}/popup.html?tab=${tab}`

  async function connect() {
    const start = await browser.newPage()
    await start.goto(url)
    await start.locator('#server').fill(app.base)
    const opened = browser.waitForEvent('page')
    await start.locator('#connect-button').click()
    const consent = await opened
    await consent.locator('.connect-card .primary').click()
    await consent.waitForURL(base + '/connected.html**')
    await consent.waitForFunction(() => document.querySelector('#title')?.textContent === 'Connected')
    await consent.close()
    const popup = await browser.newPage()
    await popup.goto(url)
    await popup.locator('#save').waitFor()
    return popup
  }

  async function disconnect(popup) {
    await popup.locator('#disconnect').click()
    await popup.locator('#connect-button').waitFor()
    assert.equal(await popup.locator('#done').isVisible(), false)
    assert.equal(await popup.locator('#form').isVisible(), false)
    assert.equal(await popup.evaluate(async () => Boolean((await chrome.storage.local.get('token')).token)), false)
  }

  const popup = await connect()
  const screenshot = async (name, page = popup) => {
    if (process.env.CLIPPER_SCREENSHOTS) await page.locator('body').screenshot({ path: process.env.CLIPPER_SCREENSHOTS + '/' + name + '.png' })
  }
  await screenshot('clip-start')
  assert.equal(await popup.locator('#scope').inputValue(), 'selection')
  await popup.locator('#scope').selectOption('page')
  assert.equal(await popup.locator('#quote').isVisible(), false)
  assert.equal(await popup.locator('#preview').isVisible(), true)
  await popup.locator('#scope').selectOption('selection')
  for (const [index, message] of [/Saved/, /updated/].entries()) {
    if (index) await popup.reload()
    await popup.locator('#save').waitFor()
    assert.equal(await popup.locator('#title').inputValue(), 'Flight notebook')
    assert.match(await popup.locator('#quote').textContent(), /folded wings/)
    await popup.locator('#tags').fill('#glider, paper')
    await popup.locator('#note').fill('Folded test')
    await popup.locator('#save').click()
    await popup.locator('#done').waitFor()
    assert.match(await popup.locator('#done-text').innerText(), message)
  }
  const library = await (await browser.request.get(app.base + '/api/library')).json()
  const list = await (await browser.request.get(`${app.base}/api/library/collections/${library.personal}/items`)).json()
  const items = Array.isArray(list) ? list : list.items
  assert.equal(items.length, 1)
  assert.equal(items[0].note, 'Folded test')
  assert.ok(items[0].tags.includes('glider'))
  assert.match(items[0].quote, /folded wings/)
  assert.equal(items[0].excerpt, undefined)
  const view = await browser.newPage()
  await view.goto(await popup.locator('#open').getAttribute('href'))
  await view.locator('.library-detail .library-quote').waitFor()
  await view.locator('.lib-side-line').click()
  await view.locator('.clip-guide').waitFor()
  const zip = await browser.request.get(new URL(await view.locator('.clip-guide a').getAttribute('href'), app.base).href)
  assert.equal(zip.headers()['content-type'], 'application/zip')
  const files = unzipSync(await zip.body())
  assert.equal(JSON.parse(Buffer.from(files['manifest.json'])).version, manifest.version)
  assert.deepEqual(Buffer.from(files['background.js']), await fs.readFile(path.join(dir, 'background.js')))
  await screenshot('clip-guide', view)
  await view.getByRole('button', { name: 'Safari · macOS' }).click()
  await view.getByText(/Safari removes temporary extensions/).waitFor()
  assert.match(await view.locator('.clip-guide a').innerText(), /temporary Safari extension/)
  await view.locator('.clip-guide summary').click()
  await view.getByText(/Open Safari Extension Settings/).waitFor()
  await view.getByRole('button', { name: 'Chrome / Edge' }).click()
  await view.keyboard.press('Escape')
  await view.locator('.library-detail-actions button.primary').click()
  await view.locator('.reader-clip article .library-quote').waitFor()
  await screenshot('clip-read', view)
  await view.close()

  await popup.reload()
  await popup.locator('#note').fill('Keep when switching')
  await popup.locator('[data-mode="links"]').click()
  await popup.locator('#list label').first().waitFor()
  assert.equal(await popup.locator('#list label').count(), 3)
  await popup.locator('#filter').fill('wing')
  await popup.locator('#all').click()
  await popup.locator('#filter').fill('')
  await popup.getByText('Flight video', { exact: true }).click()
  await popup.locator('#tags').fill('test-batch')
  await screenshot('clip-links')
  await popup.locator('[data-mode="page"]').click()
  assert.equal(await popup.locator('#note').inputValue(), 'Keep when switching')
  await popup.locator('[data-mode="links"]').click()
  assert.equal(await popup.locator('#list input:checked').count(), 2)
  await popup.locator('#save').click()
  await popup.locator('#done').waitFor()
  const saved = async () => (await browser.request.get(app.base + '/api/library/collections/' + library.personal + '/items')).json()
  const batch = (await saved()).filter(item => item.tags.includes('test-batch'))
  assert.equal(batch.length, 2)
  assert.ok(batch.some(item => item.pdfUrl?.endsWith('wing_(B).pdf') && item.title === 'Wing B'))
  assert.ok(batch.some(item => item.site === 'youtube' && item.title === 'Flight video'))

  await popup.reload()
  await popup.locator('[data-mode="paste"]').click()
  await popup.locator('#input').fill('Flight journal\nA longer note about paper airplanes')
  assert.equal(await popup.locator('#kind').inputValue(), 'note')
  await screenshot('clip-paste')
  await popup.locator('#input').press('Control+Enter')
  await popup.locator('#done').waitFor()
  assert.ok((await saved()).some(item => item.kind === 'note' && item.excerpt.includes('paper airplanes')))
  await popup.reload()
  await popup.locator('[data-mode="paste"]').click()
  await popup.locator('#input').fill('https://example.org/wings\nhttps://example.org/wings?utm_source=copy\nhttps://example.org/fins')
  assert.equal(await popup.locator('#list input:checked').count(), 2)
  await popup.locator('#save').click()
  await popup.locator('#done').waitFor()
  assert.equal((await saved()).length, 6)
  await popup.reload()
  await popup.locator('[data-mode="paste"]').click()
  const longText = 'Long flight observations\n' + 'Paper wings. '.repeat(550) + 'End of journal.'
  await popup.locator('#input').fill(longText)
  await popup.locator('#save').click()
  await popup.locator('#done').waitFor()
  assert.ok((await saved()).some(item => item.kind === 'note' && item.note === longText))
  await popup.reload()
  await popup.locator('#collection').selectOption(group.id)
  await popup.locator('#shared').waitFor()
  await popup.locator('#scope').selectOption('metadata')
  await popup.locator('#save').click()
  await popup.locator('#done').waitFor()
  const [sourceOnly] = await (await browser.request.get(app.base + '/api/library/collections/' + group.id + '/items')).json()
  assert.equal(sourceOnly.title, 'Flight notebook')
  assert.equal(sourceOnly.quote, undefined)
  assert.equal(sourceOnly.excerpt, undefined)
  await popup.reload()
  await popup.locator('#save').waitFor()
  assert.equal(await popup.locator('#collection').inputValue(), group.id)
  assert.equal(await popup.evaluate(async () => (await chrome.storage.local.get('collectionName')).collectionName), 'Flight club')
  await popup.locator('[data-mode="paste"]').click()
  await popup.locator('#input').fill('https://user:pass@example.org/not-a-share')
  assert.equal(await popup.locator('#save').isDisabled(), true)
  await disconnect(popup)
  await popup.close()

  // Disconnect while a save is in flight. A late response cannot restore the old library link.
  const next = await connect()
  // Captures run in the service worker, even when the user closes the popup.
  const release = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const delayCapture = (req, res) => {
    if (req.url !== '/api/library/capture') return
    const end = res.end.bind(res)
    res.end = (...args) => {
      sent.resolve()
      release.promise.then(() => end(...args))
      return res
    }
  }
  app.server.prependListener('request', delayCapture)
  try {
    await next.locator('#save').click()
    await Promise.race([sent.promise, new Promise((_, reject) => {
      setTimeout(() => reject(new Error('worker did not send a capture')), 10000).unref()
    })])
    await disconnect(next)
  } finally {
    app.server.removeListener('request', delayCapture)
    release.resolve()
  }
  await next.waitForLoadState('networkidle')
  assert.equal(await next.locator('#done').isVisible(), false)
  assert.equal(await next.locator('#open').getAttribute('href'), null)
  console.log('Clipper passed: connect, quote, tags, note, deduplicate, library download, reader, batch, paste, disconnect, late save')
} finally {
  await browser?.close()
  await app?.stop()
  await fs.rm(dir, { recursive: true, force: true })
}
