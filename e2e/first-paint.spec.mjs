import { test, expect } from '@playwright/test'
import { boot } from '../test/helpers.mjs'

test.use({ locale: 'zh-CN', reducedMotion: 'reduce' })

// 分别暂停脚本和启动请求，避免只检查已经加载完毕的页面。
async function firstPaint(page, path, selector, inspect) {
  const script = Promise.withResolvers()
  const settings = Promise.withResolvers()
  const documents = []
  const errors = []
  page.on('request', req => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) documents.push(req.url())
  })
  page.on('pageerror', error => errors.push(error.message))
  await page.route(/\/assets\/index-[^/]+\.js$/, async route => { await script.promise; await route.continue() })
  await page.route('**/api/config', async route => { await settings.promise; await route.continue() })
  try {
    const response = await page.goto(path, { waitUntil: 'commit' })
    expect(response.request().redirectedFrom()).toBeNull()
    await expect(page.locator('#root[data-pending] ' + selector).first()).toBeVisible()
    await page.evaluate(async selector => {
      // WebKit 的 fonts.ready 还会等待当前被有意拦截的脚本。
      await Promise.all(['Instrument Sans Variable', 'Instrument Serif'].map(font => document.fonts.load('16px "' + font + '"')))
      window.firstSection = document.querySelector(selector)
      window.splashSeen = false
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node.matches?.('.splash') || node.querySelector?.('.splash')) window.splashSeen = true
        }
      }).observe(document.getElementById('root'), { subtree: true, childList: true })
    }, selector)
    const same = () => page.evaluate(s => window.firstSection === document.querySelector(s) && !window.splashSeen, selector)
    const before = await inspect?.()
    const request = page.waitForRequest('**/api/config')
    script.resolve()
    await request
    expect(await same()).toBe(true)
    settings.resolve()
    await expect(page.locator('#root')).not.toHaveAttribute('data-pending')
    await expect(page.locator('#root')).not.toHaveAttribute('inert')
    expect(await same()).toBe(true)
    expect(await inspect?.()).toEqual(before)
    expect(documents).toHaveLength(1)
    expect(errors).toEqual([])
  } finally {
    script.resolve()
    settings.resolve()
  }
}

for (const width of [390, 768, 893, 900, 901, 1280]) {
  test('home keeps the same header and editor layout at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 })
    await firstPaint(page, '/', '.lp-navigation', async () => {
      await expect(page.locator('.lp-toggle')).toBeVisible({ visible: width <= 900 })
      for (const hash of ['about', 'join-us']) {
        await expect(page.locator('#lp-links a[href="#' + hash + '"]')).toBeVisible({ visible: width > 900 })
      }
      await expect(page.locator('.lp-hero .lp-cta')).toHaveAttribute('href', '/login?lang=en')
      await expect(page.locator('.lp-hero')).not.toContainText(/visitor|24 hours/i)
      return page.evaluate(() => ['.lp-nav', '.lp-hero h1', '.lp-hero-cta', '#research-flow .lp-stage', '#write .lp-stage', '#about'].map(s => {
        const { x, y, width, height } = document.querySelector(s).getBoundingClientRect()
        return [x, y, width, height].map(Math.round)
      }))
    })
    if (width <= 900) {
      await page.locator('.lp-toggle').click()
      await expect(page.locator('#lp-links a[href="#join-us"]')).toBeVisible()
    }
  })
}

for (const [url, selector] of [
  ['/?lang=zh', '.lp-hero'], ['/help/agents', '.guide-endpoint'], ['/demo', '.try-panes'],
  ['/help/agents#project-token', '#project-token'],
  ['/login', '.auth-card'], ['/signup?lang=zh', '.auth-card'], ['/reset-password', '.auth-card'],
  ['/activities', '.ss-activity'],
]) {
  test('hydrate in place on ' + url, async ({ page }) => {
    await firstPaint(page, url, selector)
  })
}

test('keep workspace data and server bundle out of public HTML', async ({ page }) => {
  const app = await boot()
  try {
    const registration = await page.request.post(app.base + '/api/auth/register', { data: {
      name: 'Page Tester', email: 'page@example.test', password: 'first-page-example',
    } })
    expect(registration.ok()).toBeTruthy()
    const response = await page.request.get(app.base)
    expect(response.headers()['cache-control']).toContain('private')
    expect(await response.text()).not.toMatch(/first-paint|lp-hero|page@example.test|Page Tester/)
    expect((await page.request.get(app.base + '/.server/first-paint.mjs')).status()).toBe(404)
  } finally { await app.stop() }
})
