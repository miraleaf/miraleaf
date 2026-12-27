import { test, expect } from '@playwright/test'
import { boot, client } from '../test/helpers.mjs'
import { startMockSmtp } from '../test/mock-smtp.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, name) => page.getByLabel(name, { exact: true })
const title = 'Estuary sediment atlas'
const inviter = 'Cedar Field Lab'
const password = 'reed beds at dawn'
const email = 'cartographer@estuary.test'
test.use({ reducedMotion: 'reduce' })

async function issue(app, options = {}) {
  const owner = client(app.base)
  await owner.register('lab@estuary.test', inviter, password)
  const { data: { id } } = await owner.post('/api/projects', { name: title, template: 'blank' })
  const invites = '/api/projects/' + id + '/invites'
  const link = await owner.post(invites, { role: 'editor', ...options })
  expect(link.status).toBe(201)
  return { project: id, url: link.data.url, revoke: () => owner.del(invites + '/' + link.data.id) }
}

async function details(page, role) {
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible()
  await expect(dialog.getByText(inviter, { exact: true })).toBeVisible()
  await expect(dialog.getByText(role, { exact: true })).toBeVisible()
}

async function joined(page, app, project, role) {
  await expect(page).toHaveURL(app.base + '/project/' + project)
  await expect(page.locator('.project-page')).toBeVisible()
  const response = await page.request.get(app.base + '/api/projects/' + project)
  expect(await response.json()).toMatchObject({ name: title, role })
  expect(app.sql.get('SELECT uses FROM invites WHERE project_id=?', project).uses).toBe(1)
}

test('匿名预览显示项目名、邀请人和权限，退出表单再拒绝不创建会话，不消耗共享链接', async ({ page }) => {
  const app = await boot()
  try {
    const { url } = await issue(app)
    const writes = []
    page.on('request', req => { if (req.method() === 'POST') writes.push(req.url()) })
    await page.setViewportSize({ width: 320, height: 640 })
    const bare = url.split('?')[0]
    await page.addInitScript(() => localStorage.setItem('miraleaf.lang', 'zh'))
    await page.goto(bare)
    await details(page, 'Can edit')
    await button(page, 'Chinese').click()
    await expect(page).toHaveURL(bare + '?lang=zh')
    await details(page, '可编辑')
    await expect(page.locator('form')).toHaveCount(0)
    await expect(button(page, '拒绝')).toBeInViewport()
    await button(page, '接受').click()
    await details(page, '可编辑')
    await button(page, '注册').click()
    await details(page, '可编辑')
    expect(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.keyboard.press('Escape')
    await button(page, '拒绝').click()
    await expect(page).toHaveURL(app.base + '/?lang=zh')
    await expect(page.locator('.lp-hero')).toBeVisible()
    expect(writes).toEqual([])
    expect((await (await page.request.get(app.base + '/api/me')).json()).user).toBeNull()
    expect(app.sql.get('SELECT uses FROM invites').uses).toBe(0)
    await page.goto(bare + '?lang=zh')
    await details(page, '可编辑')
  } finally { await app.stop() }
})

test('接受后登录可重试，成功后只加入一次，再次打开链接仍需主动确认', async ({ page }) => {
  const app = await boot()
  try {
    const { url, project } = await issue(app)
    await client(app.base).register(email, 'Bay Cartographer', password)
    let accepts = 0
    page.on('request', req => { if (req.url().endsWith('/accept')) accepts++ })
    await page.goto(url)
    await details(page, 'Can edit')
    await button(page, 'Accept').click()
    await field(page, 'Email').fill(email)
    await field(page, 'Password').fill('incorrect attempt')
    await button(page, 'Sign in').click()
    await expect(page.getByRole('alert')).toContainText('wrong email or password')
    expect(accepts).toBe(0)
    await field(page, 'Password').fill(password)
    await button(page, 'Sign in').click()
    await joined(page, app, project, 'editor')
    expect(accepts).toBe(1)
    await page.goto(url)
    await details(page, 'Can edit')
    expect(accepts).toBe(1)
    await button(page, 'Accept').click()
    await joined(page, app, project, 'editor')
    expect(accepts).toBe(2)
  } finally { await app.stop() }
})

test('仅邀请注册的站点预填邮件地址，切换表单保留项目，注册直接进入只读项目', async ({ page }) => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url, MIRALEAF_REGISTRATION: 'invite' })
  try {
    const { project } = await issue(app, { role: 'viewer', email })
    const url = (await smtp.next()).text.match(/http:\/\/\S+\/invite\/[\w-]+\?lang=en/)[0]
    await page.goto(url)
    await details(page, 'Read only')
    await button(page, 'Accept').click()
    await expect(field(page, 'Email')).toHaveValue(email)
    await button(page, 'Sign up').click()
    await details(page, 'Read only')
    await expect(field(page, 'Email')).toHaveValue(email)
    await expect(button(page, 'Send code')).toHaveCount(0)
    await field(page, 'Email').fill('different@estuary.test')
    await expect(button(page, 'Send code')).toBeVisible()
    await field(page, 'Email').fill(email)
    await field(page, 'Name').fill('Marsh Mapper')
    await field(page, 'Password').fill(password)
    await button(page, 'Sign up').click()
    await joined(page, app, project, 'viewer')
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('登录期间撤销的邀请不再加入，重新打开失效链接也不要求登录', async ({ page, context }) => {
  const app = await boot()
  try {
    const { url, revoke, project } = await issue(app)
    const reader = client(app.base)
    await reader.register(email, 'Dune Survey', password)
    await page.goto(url)
    await button(page, 'Accept').click()
    await revoke()
    await field(page, 'Email').fill(email)
    await field(page, 'Password').fill(password)
    await button(page, 'Sign in').click()
    await expect(page.getByRole('alert')).toContainText('invalid or expired')
    expect((await reader.get('/api/projects/' + project)).status).toBe(404)
    await context.clearCookies()
    await page.goto(url)
    await expect(page.getByRole('alert')).toContainText('invalid or expired')
    await expect(page.locator('form')).toHaveCount(0)
    await expect(button(page, 'Accept')).toHaveCount(0)
    await button(page, 'Back to home').click()
    await expect(page.locator('.lp-hero')).toBeVisible()
  } finally { await app.stop() }
})

test('访客注册后保留自己的项目，加入失败可直接重试', async ({ page }) => {
  const app = await boot()
  try {
    const { url, project } = await issue(app)
    const { csrf } = await (await page.request.post(app.base + '/api/auth/visitor', { data: {} })).json()
    const draft = await page.request.post(app.base + '/api/projects', {
      data: { name: 'Mudflat notes', template: 'blank' }, headers: { 'x-csrf-token': csrf },
    })
    const { id } = await draft.json()
    await page.route('**/api/invites/*/accept', route => route.abort(), { times: 1 })
    await page.goto(url)
    await details(page, 'Can edit')
    await button(page, 'Accept').click()
    await button(page, 'Sign up').click()
    await field(page, 'Name').fill('Delta Analyst')
    await field(page, 'Email').fill(email)
    await field(page, 'Password').fill(password)
    await button(page, 'Sign up').click()
    await expect(page.getByRole('alert')).toContainText('Check your connection')
    await details(page, 'Can edit')
    await button(page, 'Try again').click()
    await joined(page, app, project, 'editor')
    const saved = await page.request.get(app.base + '/api/projects/' + id)
    expect(await saved.json()).toMatchObject({ name: 'Mudflat notes', role: 'owner' })
  } finally { await app.stop() }
})

test('关闭注册时只有登录入口，关闭表单后迟到的登录结果不会自动加入', async ({ page }) => {
  const app = await boot({ MIRALEAF_REGISTRATION: 'closed' })
  try {
    const { url } = await issue(app)
    const response = Promise.withResolvers()
    const intercepted = Promise.withResolvers()
    await page.route('**/api/auth/login', async route => {
      const result = await route.fetch()
      intercepted.resolve()
      await response.promise
      await route.fulfill({ response: result })
    })
    const accepts = []
    page.on('request', req => { if (req.url().endsWith('/accept')) accepts.push(req.url()) })
    await page.goto(url)
    await button(page, 'Accept').click()
    await expect(button(page, 'Sign up')).toHaveCount(0)
    await field(page, 'Email').fill('lab@estuary.test')
    await field(page, 'Password').fill(password)
    await button(page, 'Sign in').click()
    await intercepted.promise
    await page.keyboard.press('Escape')
    await expect(button(page, 'Decline')).toBeVisible()
    response.resolve()
    await expect(page.getByText('lab@estuary.test')).toBeVisible()
    expect(accepts).toEqual([])
    await expect(page).toHaveURL(url)
  } finally { await app.stop() }
})

test.describe('复制项目邀请', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  for (const lang of ['zh', 'en']) test(`链接与完整邀请分别复制，预览、收件人和手动复制一致 · ${lang}`, async ({ page, browser }) => {
    const app = await boot()
    const zh = lang === 'zh'
    const reader = await browser.newPage({ locale: zh ? 'en-US' : 'zh-CN' })
    const copyLink = zh ? '复制邀请链接' : 'Copy invite link'
    const copyMessage = zh ? '复制邀请信息' : 'Copy invitation'
    try {
      const { csrf } = await (await page.request.post(app.base + '/api/auth/register', {
        data: { name: inviter, email, password, uiLanguage: lang },
      })).json()
      const { id } = await (await page.request.post(app.base + '/api/projects', {
        data: { name: title, template: 'blank' }, headers: { 'x-csrf-token': csrf },
      })).json()
      await page.goto(app.base + '/project/' + id)
      // 只记录传给剪贴板的内容，避免改动本机剪贴板。
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => {
          if (window.blockCopy) throw new Error('blocked')
          window.copied = text
        } } })
      })
      await button(page, zh ? '共享' : 'Share').click()
      const dialog = page.getByRole('dialog')
      // 模拟另一设备刚改了账户偏好，当前窗口的文案和链接仍应保持一致。
      await page.request.patch(app.base + '/api/account/preferences', {
        data: { uiLanguage: zh ? 'en' : 'zh' }, headers: { 'x-csrf-token': csrf },
      })
      if (!zh) await field(dialog, 'Invite permission').selectOption('viewer')
      await button(dialog, zh ? '生成邀请链接' : 'Create invite link').click()
      const url = await dialog.locator('.token-box code').textContent()
      expect(new URL(url).search).toBe('?lang=' + lang)
      const preview = await reader.request.get(url, { headers: { 'Accept-Language': zh ? 'en-US' : 'zh-CN' } })
      const html = await preview.text()
      expect(html).toContain('property="og:locale" content="' + (zh ? 'zh_CN' : 'en_US') + '"')
      expect(html).toContain(zh ? '/og.png' : '/og-en.png')
      expect(html).not.toContain(new URL(url).pathname.split('/').pop())
      expect(html).not.toContain(title)
      await button(dialog, copyLink).click()
      expect(await page.evaluate(() => window.copied)).toBe(url)
      await button(dialog, copyMessage).click()
      const message = await page.evaluate(() => window.copied)
      expect(message).toContain(inviter)
      expect(message).toContain(title)
      expect(message).toContain(zh ? '可编辑' : 'Read only')
      expect(message).toContain('Miraleaf')
      expect(message).toContain('MCP')
      expect(message).not.toContain(email)
      expect(message.split('\n').filter(line => line.includes('://'))).toEqual([url])
      expect(message).toContain('GMT+08:00')
      expect(app.sql.get('SELECT COUNT(*) AS n FROM invites').n).toBe(1)
      await button(dialog, zh ? '预览邀请信息' : 'Preview invitation').click()
      expect(await dialog.locator('pre').textContent()).toBe(message)
      await page.setViewportSize({ width: 320, height: 720 })
      expect(await dialog.locator('.share-dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await reader.goto(message.split('\n').find(line => line.startsWith(app.base)))
      await details(reader, zh ? '可编辑' : 'Read only')
      await page.evaluate(() => { window.blockCopy = true })
      for (const [name, expected] of [[copyLink, url], [copyMessage, message]]) {
        await button(dialog, name).click()
        await expect(dialog.getByRole('status')).toBeVisible()
        await expect.poll(() => page.evaluate(() => getSelection().toString())).toBe(expected)
      }
      await dialog.getByTitle(zh ? '撤销' : 'Revoke', { exact: true }).click()
      await expect(dialog.locator('.token-box')).toHaveCount(0)
      await reader.reload()
      await expect(reader.getByRole('alert')).toContainText(zh ? '邀请链接无效或已过期' : 'invalid or expired')
    } finally {
      await reader.close()
      await app.stop()
    }
  })
})
