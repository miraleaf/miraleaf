import { publishFromDirectory } from './directory-flow.mjs'
import { test, expect } from '@playwright/test'
import { boot, client } from '../test/helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

test('a new feed keeps the open planner draft, then the timeline follows both sessions', async ({ page }) => {
  const app = await boot()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    const phone = client(app.base)
    const email = 'forest-floor@example.test'
    const password = crypto.randomUUID()
    await phone.register(email, 'Moss', password)
    const auth = await page.request.post(app.base + '/api/auth/login', { data: { email, password } })
    expect(auth.ok()).toBe(true)
    await page.goto(app.base + '/subscriptions')
    const prompt = page.locator('.sub-start textarea')
    await prompt.fill('Tree canopy and rainfall')
    const update = page.waitForResponse(async response => response.url() === app.base + '/api/subscriptions'
      && response.request().method() === 'GET' && response.ok() && (await response.json()).feeds.length > 0)
    const { data: { id } } = await phone.post('/api/subscriptions', {
      ...subscriptionDraft('en', 'UTC'), name: 'Woodland', query: 'bark', enabled: false,
    })
    await update
    await expect(prompt).toHaveValue('Tree canopy and rainfall')
    await prompt.fill('')
    await expect(page.locator('.flow-bar')).toBeVisible()

    // 旧简报允许只有总分。通过真实文章操作触发通知，无需联网检索。
    const run = crypto.randomUUID(), key = crypto.randomUUID()
    const item = { kind: 'paper', title: 'Tracing raindrops on bark', authors: ['Fern'] }
    app.sql.run('INSERT INTO subscription_runs(id,feed,started,finished,summary) VALUES(?,?,?,?,?)', run, id, Date.now(), Date.now(), '{"count":1}')
    app.sql.run("INSERT INTO subscription_articles(id,run,rank,aliases,data) VALUES(?,?,1,'[]',?)",
      key, run, JSON.stringify({ item, score: 83 }))
    const article = '/api/subscriptions/' + id + '/articles/' + key
    await phone.post(article, { starred: true })
    const card = page.locator('.flow-paper')
    await expect(card.locator('h2')).toHaveText(item.title)
    await expect(card.locator('.sub-star')).toHaveAttribute('aria-pressed', 'true')
    await card.locator('.sub-star').click()
    const inbox = '/api/subscriptions/inbox'
    await expect.poll(async () => (await phone.get(inbox)).data.articles[0].starred).toBe(false)
    const { data: { personal } } = await phone.get('/api/library')
    await phone.post(article, { collectionId: personal })
    await expect(card.locator('.flow-saved')).toBeVisible()
    await page.locator('.flow-sort select').selectOption('score')
    await expect(card.locator('h2')).toHaveText(item.title)
    await card.locator('.sub-read').click()
    await expect.poll(async () => (await phone.get(inbox)).data.articles[0].seen).toBe(false)
    await page.locator('.flow-bar button[aria-pressed]').first().click()
    await page.locator('.sub-read-page').click()
    await expect(card).toHaveCount(0)
    await expect.poll(async () => (await phone.get(inbox)).data.articles[0].seen).toBe(true)
    await page.locator('.sub-undo').click()
    await expect(card.locator('h2')).toHaveText(item.title)
    await expect.poll(async () => (await phone.get(inbox)).data.articles[0].seen).toBe(false)
    expect(errors).toEqual([])
  } finally {
    await page.close()
    await app.stop()
  }
})

test('subscription refresh shows a quiet offline status and reconnects', async ({ page, context }) => {
  const app = await boot()
  try {
    const auth = await page.request.post(app.base + '/api/auth/register', { data: {
      email: 'mist@example.test', name: 'Mist', password: crypto.randomUUID(), uiLanguage: 'zh',
    } })
    expect(auth.ok()).toBe(true)
    await page.goto(app.base + '/subscriptions')
    const draft = page.locator('.sub-start textarea')
    await draft.fill('山间雾气')
    await context.setOffline(true)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(page.locator('.sub-offline')).toContainText('离线')
    await expect(page.getByText('Failed to fetch')).toHaveCount(0)
    const refreshed = page.waitForResponse(r => r.url() === app.base + '/api/subscriptions' && r.ok())
    await context.setOffline(false)
    await refreshed
    await expect(page.locator('.sub-offline')).toHaveCount(0)
    await expect(draft).toHaveValue('山间雾气')

    // 系统仍显示联网时，请求也可能无法到达服务器。
    const endpoint = app.base + '/api/subscriptions'
    // 断网和恢复都在浏览器内同步生效，避免撤销路由时仍有轮询请求正在被处理。
    await page.evaluate(endpoint => {
      const original = window.fetch
      window.fetch = (input, options) => {
        const url = input instanceof Request ? input.url : new URL(input, location.href).href
        return url === endpoint ? Promise.reject(new TypeError('Failed to fetch')) : original(input, options)
      }
      document.addEventListener('click', function restore(event) {
        if (!event.target.closest('.sub-offline button')) return
        window.fetch = original
        document.removeEventListener('click', restore, true)
      }, true)
      document.dispatchEvent(new Event('visibilitychange'))
    }, endpoint)
    const retry = page.locator('.sub-offline button')
    await expect(retry).toBeVisible()
    await expect(page.getByText('Failed to fetch')).toHaveCount(0)
    const retried = page.waitForResponse(r => r.url() === endpoint && r.ok())
    await retry.click()
    await retried
    await expect(page.locator('.sub-offline')).toHaveCount(0)
    await expect(draft).toHaveValue('山间雾气')
    await page.route(endpoint, route => route.fulfill({ status: 503, body: '维护中' }))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(page.getByRole('alert')).toContainText('维护中')
    await expect(page.locator('.sub-offline')).toHaveCount(0)
  } finally {
    await page.close()
    await app.stop()
  }
})

test('visitors discover official subscriptions and can publish their own from the directory', async ({page})=>{
  await publishFromDirectory(page, {}, notice => expect(notice).toHaveCount(0))
})
