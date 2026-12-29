import { test, expect } from '@playwright/test'

test.use({ locale: 'zh-CN', reducedMotion: 'reduce' })

async function checkWidths(page) {
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
}

async function english(page) {
  expect(await page.title()).not.toMatch(/\p{Script=Han}/u)
  expect(await page.locator('body').innerText()).not.toMatch(/\p{Script=Han}/u)
}

test('guide bookmarks, setup methods, clipboard, search and mobile chapter list', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value } } }))
  await page.goto('/help/agents')
  const endpoint = page.locator('.guide-endpoint')
  await expect(endpoint).toBeVisible()
  await english(page)
  await endpoint.getByRole('button').click()
  await expect(endpoint).toContainText('Copied')
  expect(await page.evaluate(() => window.copied)).toBe(new URL('/api/sdk/mcp', page.url()).href)
  await page.getByRole('button', { name: 'Project token' }).click()
  await expect(page).toHaveURL(/#project-token$/)
  await page.reload()
  const projectSetup = page.locator('#project-token')
  await expect(projectSetup).toBeVisible()
  await expect(projectSetup).toContainText('Choose an assistant at the top of the Agent sidebar')
  await expect(projectSetup).toContainText('Add the service and approve in your browser.')
  await expect(projectSetup).toContainText('Choose “Create token” only for manual setup or to read local PDFs.')
  await expect(projectSetup).toContainText('The project token is shown once.')
  await expect(endpoint).toHaveCount(0)
  await page.getByRole('button', { name: 'Claude connector' }).click()
  await expect(endpoint).toBeVisible()
  await page.goBack()
  await expect(page.locator('#project-token')).toBeVisible()
  await page.locator('aside a[href="#prompts"]').click()
  const asks = page.locator('.help-ask')
  await expect(asks).toHaveCount(11)
  const search = page.getByRole('searchbox')
  await search.fill('ICLR')
  await expect(asks).toHaveCount(1)
  await asks.getByRole('button').click()
  expect(await page.evaluate(() => window.copied)).toBe(await asks.locator('.say').innerText())
  await search.fill('zzznomatch')
  await expect(page.getByText(/No matching prompts/)).toBeVisible()
  await search.clear()
  await checkWidths(page)
  await page.locator('.guide-mobile summary').click()
  await page.locator('.guide-mobile a[href="#plugins"]').click()
  await expect(page.locator('#plugins h2')).toBeInViewport()
  await expect(page.locator('.guide-mobile')).not.toHaveAttribute('open')
  await page.locator('header button').click()
  await expect(page).toHaveURL(/\?lang=zh#plugins$/)
  await expect(page.locator('#plugins h2')).toHaveText('自定义插件')
  await checkWidths(page)
  await page.goto('/help/agents#claude-connector')
  await expect(endpoint).toBeInViewport()
  await page.locator('#trouble summary').first().click()
  await expect(page.locator('#trouble details p').first()).toBeVisible()
})
