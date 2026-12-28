import { test, expect } from '@playwright/test'
import { boot } from '../test/helpers.mjs'

// 每个升级场景独立注册，避免用尽其他用例共用服务器的正常注册额度。
test.use({
  baseURL: async ({}, use) => {
    const app = await boot()
    try { await use(app.base) } finally { await app.stop() }
  },
})

for (const language of ['zh', 'en']) test(`desktop update stays in the toolbar without stealing focus (${language})`, async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const signup = await page.request.post('/api/auth/register', { data: {
    name: 'Rowan', email: `delta-${Date.now()}@example.org`, password: 'observatory-dome-34', uiLanguage: language,
  } })
  expect(signup.status()).toBe(201)
  const { csrf } = await signup.json()
  const project = await page.request.post('/api/projects', {
    headers: { 'x-csrf-token': csrf }, data: { name: 'Mountain observatory survey and an extended comparison of atmospheric measurements', template: 'blank' },
  })
  const { id } = await project.json()
  const button = page.locator('.desktop-update')
  await page.goto('/')
  await expect(page.locator('.dashboard')).toBeVisible()
  await expect(button).toHaveCount(0)
  await page.addInitScript(() => {
    const listeners = new Set()
    let state = { phase: 'idle' }
    window.publishUpdate = phase => {
      state = { phase, version: '1.8.4', releaseNotes: {
        version: '1.8.4',
        zh: { advice: '如果本地插图预览失败，建议升级。', items: ['修复了使用自定义字体时插图无法预览的问题。', '更新后会刷新预览缓存，保留现有 TeX 设置。'] },
        en: { advice: 'Update if local figure previews fail.', items: ['Figures now preview correctly with custom fonts.', 'Refreshing the preview cache keeps your TeX settings.'] },
      } }
      for (const listener of listeners) listener(state)
    }
    window.restarts = 0
    window.miraleafDesktop = {
      multiWindow: true,
      pdfUrl: async () => null, layout: async () => null,
      updates: {
        status: async () => state,
        onChange: listener => { listeners.add(listener); return () => listeners.delete(listener) },
        restart: async () => {
          window.restarts++
          window.publishUpdate('installing')
          return state
        },
      },
    }
  })
  await page.reload()
  await page.setViewportSize({ width: 900, height: 800 })
  const search = page.locator('.project-search input')
  await search.fill('Mountain')
  await expect(button).toHaveCount(0)
  const dashboard = await page.locator('.dashboard').boundingBox()
  const navigation = await page.locator('.topnav').boundingBox()
  const account = await page.locator('.account-trigger').boundingBox()
  await page.evaluate(() => window.publishUpdate('ready'))
  const label = language === 'zh' ? '重启升级' : 'Restart to update'
  await expect(button).toHaveAccessibleName(label)
  await expect(button).toHaveAttribute('title', /1\.8\.4/)
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('Mountain')
  expect(await page.locator('.dashboard').boundingBox()).toEqual(dashboard)
  expect(await page.locator('.topnav').boundingBox()).toEqual(navigation)
  expect(await page.locator('.account-trigger').boundingBox()).toEqual(account)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const more = page.locator('.desktop-update-more')
  const panel = page.locator('.desktop-update-notes')
  await expect(panel).toBeHidden()
  await expect(button).toHaveAttribute('title', language === 'zh' ? /建议升级/ : /Update if/)
  await expect(more).toHaveAccessibleName(language === 'zh' ? '版本 1.8.4 更新说明' : 'What’s new in 1.8.4')
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(panel).toBeInViewport({ ratio: 1 })
  await expect(panel.locator('li')).toHaveCount(2)
  await expect(panel).toContainText(language === 'zh' ? '自定义字体' : 'custom fonts')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(more).toBeFocused()
  await expect(search).toHaveValue('Mountain')
  expect(await page.evaluate(() => window.restarts)).toBe(0)
  const checkBar = async (bar, width) => {
    await page.setViewportSize({ width, height: 800 })
    await expect(button).toBeInViewport({ ratio: 1 })
    await expect(more).toBeInViewport({ ratio: 1 })
    if (width > 860) await expect(page.locator('.desktop-update span')).toBeVisible()
    await expect(page.locator(`${bar} .desktop-window-button`)).toBeInViewport({ ratio: 1 })
    expect(await page.locator(bar).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    if (await page.locator('.sub-explore').count()) {
      const explore = await page.locator('.sub-explore').boundingBox()
      expect(explore.x + explore.width).toBeLessThanOrEqual((await button.boundingBox()).x)
    }
  }
  for (const width of [1440, 1101, 520, 680, 900]) await checkBar('.app-header', width)
  await page.locator('.topnav button').first().click()
  await expect(page.locator('.subscriptions')).toBeVisible()
  for (const width of [520, 621, 680, 761, 861, 900, 981, 1101, 1440]) await checkBar('.app-header', width)
  await page.locator('.topnav button').nth(1).click()
  await expect(page.locator('.library-workspace')).toBeVisible()
  await checkBar('.app-header', 900)
  await page.locator('.topnav button').last().click()
  if (language === 'zh') {
    // 模拟打开项目前的空名单晚于实时在线事件到达。
    const joined = new Promise(resolve => page.on('websocket', socket => {
      if (new URL(socket.url()).pathname !== `/events/${id}`) return
      socket.on('framereceived', ({ payload }) => {
        if (JSON.parse(payload).type === 'presence') resolve()
      })
    }))
    await page.route(`**/api/projects/${id}`, async route => {
      const response = await route.fetch()
      await joined
      await route.fulfill({ response, json: { ...await response.json(), online: [] } })
    }, { times: 1 })
  }
  await page.locator(`a[href="/project/${id}"]`).first().click()
  await expect(page.locator('.project-bar .desktop-update')).toBeEnabled()
  const avatar = page.locator('.project-bar .presence .avatar').first()
  await expect(avatar).toBeVisible()
  for (const width of [320, 390, 520, 680, 761, 861, 896, 900, 1080, 1291, 1440]) {
    await checkBar('.project-bar', width)
    if (width === 320 || width === 1440) {
      await more.click()
      await expect(panel).toBeInViewport({ ratio: 1 })
      await page.mouse.click(2, 2)
      await expect(panel).toBeHidden()
    }
    await expect(page.locator('.share-trigger')).toBeInViewport({ ratio: 1 })
    if (width > 760) {
      // 整个工具栏不溢出时，头像本身仍可能被父容器截去一半。
      await expect(avatar).toBeInViewport({ ratio: 1 })
      expect(await avatar.evaluate(el => el.parentElement.clientWidth >= el.offsetWidth)).toBe(true)
    }
  }
  await page.locator('[data-tool=agent]').click()
  const draft = page.locator('.agent-compose textarea')
  await draft.fill('Check the telescope aperture')
  await more.click()
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(draft).toHaveValue('Check the telescope aperture')
  expect(await page.evaluate(() => window.restarts)).toBe(0)
  await button.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Check the telescope aperture')
  expect(await page.evaluate(() => window.restarts)).toBe(0)
  await draft.clear()
  await button.click()
  await expect(button).toBeDisabled()
  expect(await page.evaluate(() => window.restarts)).toBe(1)
  await page.evaluate(() => window.publishUpdate('failed'))
  await expect(button).toBeEnabled()
  await expect(button).toHaveAccessibleName(language === 'zh' ? '重试升级' : 'Retry update')
  expect(errors).toEqual([])
})

test('an older desktop only offers the download page for a newer release of its platform', async ({ page }) => {
  await page.request.post('/api/auth/register', { data: {
    name: 'Dawn', email: `prism-${Date.now()}@example.org`, password: 'polished-mirrors-19', uiLanguage: 'zh',
  } })
  await page.addInitScript(() => {
    window.miraleafDesktop = { info: async () => ({ version: '1.9.3', platform: 'darwin' }) }
  })
  let version = '1.8.10', platform = 'mac-arm64'
  await page.route('**/download/manifest.json', route => route.fulfill({ json: {
    version, files: [{ platform }], releaseNotes: { version, zh: { items: ['修复了插图预览。'] } },
  } }))
  await page.goto('/')
  await expect(page.locator('.dashboard')).toBeVisible()
  await expect(page.locator('.desktop-update')).toHaveCount(0)
  platform = 'win-x64'
  version = '1.10.0'
  await page.reload()
  await expect(page.locator('.dashboard')).toBeVisible()
  await expect(page.locator('.desktop-update')).toHaveCount(0)
  platform = 'mac-x64'
  await page.reload()
  await expect(page.getByRole('link', { name: '下载新版' })).toHaveAttribute('href', '/download/?lang=zh')
  await page.getByRole('button', { name: '版本 1.10.0 更新说明' }).click()
  await expect(page.locator('.desktop-update-notes li')).toHaveText('修复了插图预览。')
  await expect(page.getByRole('button', { name: '重启升级' })).toHaveCount(0)
})

test('an older auto updater supplements only the ready version and never waits for notes', async ({ page }) => {
  await page.request.post('/api/auth/register', { data: {
    name: 'Sage', email: `orchard-${Date.now()}@example.org`, password: 'striped-pencil-18', uiLanguage: 'zh',
  } })
  await page.addInitScript(() => {
    window.miraleafDesktop = { updates: {
      status: async () => ({ phase: 'ready', version: '2.0.0' }),
      onChange: listener => { window.nextUpdate = listener; return () => {} },
    } }
  })
  const gate = Promise.withResolvers()
  await page.route('**/download/manifest.json', async route => {
    await gate.promise
    await route.fulfill({ json: { version: '2.0.1', releaseNotes: { version: '2.0.1', zh: { items: ['修复了跨页选区。'] } } } })
  })
  await page.goto('/')
  try { await expect(page.locator('.desktop-update')).toBeEnabled() } finally { gate.resolve() }
  await page.evaluate(() => window.nextUpdate({ phase: 'ready', version: '2.0.1' }))
  await page.locator('.desktop-update-more').click()
  await expect(page.locator('.desktop-update-notes li')).toHaveText('修复了跨页选区。')
  await page.evaluate(() => window.nextUpdate({ phase: 'ready', version: '2.0.2' }))
  await expect(page.locator('.desktop-update-more')).toHaveCount(0)
  await expect(page.locator('.desktop-update')).toBeEnabled()
})
