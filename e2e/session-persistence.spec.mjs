import { test, expect } from '@playwright/test'
import { withProject } from './recovery-project.mjs'

for (const offline of [false, true]) {
  test((offline ? '本机服务在无外网时' : '网页端') + '启动遇到临时故障自动恢复，有效登录只续期一次，多个标签共用原会话', async ({page}) => {
    if (offline) await page.context().addInitScript(() => Object.defineProperty(navigator, 'onLine', { value: false }))
    await checkRenewal(page)
  })
}

async function checkRenewal(page) {
  await withProject(page, 'zh', async ({app, user, url}) => {
    const day = 86400000
    const context = page.context()
    const cookie = async () => (await context.cookies(app.base)).find(x => x.name === 'miraleaf_session')
    const initial = await cookie()
    expect(initial.httpOnly).toBe(true)
    // 模拟已经使用一个月的会话，不访问机器上的真实浏览器资料。
    await context.addCookies([{ ...initial, expires: initial.expires - 30 * day / 1000 }])
    app.sql.run('UPDATE sessions SET expires=expires-? WHERE user_id=?', 30*day, user.id)
    const current = () => app.sql.get('SELECT expires,csrf FROM sessions WHERE user_id=?', user.id)
    const previous = current()
    let first = true, renewals = 0
    await context.route('**/api/me', route => {
      if (!first) return route.continue()
      first = false
      return route.fulfill({status:503, json:{error:'temporary'}})
    })
    context.on('response', response => {
      if (response.url().endsWith('/api/auth/renew') && response.ok()) renewals++
    })
    await page.goto(url)
    await expect(page.locator('.project-online')).toBeVisible({timeout:12000})
    await expect.poll(() => current().expires).toBeGreaterThan(Date.now()+89*day)
    const renewed = current()
    expect(renewed.csrf === previous.csrf).toBe(true)
    expect((await cookie()).value === initial.value).toBe(true)
    expect((await cookie()).expires).toBeGreaterThan(Date.now()/1000 + 89*86400)
    const second = await context.newPage()
    try {
      await second.goto(url)
      await expect(second.locator('.project-online')).toBeVisible()
      await page.bringToFront()
      await expect(page.locator('.project-online')).toBeVisible()
      expect(current().expires).toBe(renewed.expires)
      expect(app.sql.get('SELECT count(*) n FROM sessions WHERE user_id=?',user.id).n).toBe(1)
      expect(renewals).toBe(1)
    } finally { await second.close() }
  }, 'off')
}

test('同一账号在其他标签页重新登录后，回到原窗口自动恢复同步，保留草稿', async ({page}) => {
  await withProject(page, 'zh', async ({app,url}) => {
    await page.goto(url)
    await expect(page.locator('.project-online')).toBeVisible()
    await page.locator('[data-tool=agent]').click()
    const draft = page.locator('.agent-panel textarea')
    await draft.fill('Keep this draft until I send it.')
    const {csrf} = await (await page.request.get(app.base+'/api/me')).json()
    const logout = await page.request.post(app.base+'/api/auth/logout', {headers:{'x-csrf-token':csrf}})
    expect(logout.status()).toBe(200)
    await expect(page.locator('.connection-note')).toContainText('登录原账号')
    const second = await page.context().newPage()
    try {
      await second.goto(app.base+'/login')
      await second.locator('input[type=email]').fill('lagoon@example.org')
      await second.locator('input[type=password]').fill('lagoon-plot-846')
      await second.locator('form button.primary').click()
      await expect(second.locator('.dashboard')).toBeVisible()
    } finally { await second.close() }
    await page.bringToFront()
    await expect(page.locator('.project-online')).toBeVisible()
    await expect(draft).toHaveValue('Keep this draft until I send it.')
  })
})
