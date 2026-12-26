import { test, expect } from '@playwright/test'

test.use({ locale: 'zh-CN', reducedMotion: 'reduce' })

test('the English site and contributor links work on a phone and desktop', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('miraleaf.lang', 'zh'))
  await page.goto('/?ref=sample')
  const nav = page.locator('.lp-navigation')
  const menu = nav.getByRole('button', { name: 'Menu' })
  const features = nav.getByRole('button', { name: 'Features' })
  for (const width of [1280, 320, 390]) {
    await page.setViewportSize({ width, height: 810 })
    await expect(page.locator('.lp-language')).toBeInViewport()
    await expect(page.locator('.lp a[href^="/signup"]')).toHaveCount(0)
    for (const cta of await page.locator('.lp-cta').all()) await expect(cta).toHaveAttribute('href', '/login?lang=en')
    await expect(page.locator('.lp-nav-end .lp-cta')).toBeInViewport({ ratio: 1 })
    if (width < 900) await menu.click()
    await features.click()
    await expect(nav.locator('#lp-features a')).toHaveText(['Subscriptions', 'Library', 'Writing', 'AI and MCP'])
    await expect(nav.locator('#lp-features').getByRole('link', { name: 'Subscriptions' })).toHaveAttribute('href', '#research-flow')
    await expect(nav.locator('.lp-links > a').filter({ hasText: /^Subscriptions$/ })).toHaveAttribute('href', '/subscriptions/explore?lang=en')
    expect(await page.locator('body').textContent()).not.toMatch(/\p{Script=Han}/u)
    await page.keyboard.press('Escape')
    await expect(features).toHaveAttribute('aria-expanded', 'false')
    await nav.getByRole('link', { name: 'About' }).click()
    await expect(page.locator('#about h2')).toBeInViewport()
    if (width < 900) await menu.click()
    await nav.getByRole('link', { name: 'Join us' }).click()
    const guide = page.getByRole('link', { name: 'Read the contributor guide' })
    await expect(guide).toBeInViewport()
    await expect(guide).toHaveAttribute('href', 'https://github.com/miraleaf/miraleaf/blob/main/.github/CONTRIBUTING.md')
    await expect(page.getByRole('link', { name: 'Browse open issues' })).toHaveAttribute('href', 'https://github.com/miraleaf/miraleaf/issues')
  }
  await page.locator('.lp-language').click()
  await expect(page).toHaveURL(/\?ref=sample&lang=zh#join-us$/)
  await expect(page.locator('#join-us h2')).toHaveText('成为开源贡献者')
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\.png$/)
  await expect(page.locator('.lp-final a[href*="/download/"]')).toHaveAttribute('href', /\?lang=zh$/)
  await page.getByRole('button', { name: '菜单' }).click()
  await nav.getByRole('button', { name: '功能' }).click()
  await nav.getByRole('link', { name: '文献' }).click()
  await expect(page.locator('#library h2')).toBeInViewport()
  await page.locator('.lp-language').click()
  expect(await page.locator('body').textContent()).not.toMatch(/\p{Script=Han}/u)
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og-en\.png$/)
  await page.reload()
  await expect(page.locator('#library h2')).toBeInViewport()
})

test('advanced showcases are folded and existing direct links expand the relevant section', async ({ page }) => {
  await page.goto('/?lang=en')
  const showcases = page.locator('.lp-showcase > .lp-demo')
  expect(await showcases.evaluateAll(nodes => nodes.map(node => node.id))).toEqual(['research-flow', 'library', 'write', 'ai'])
  const more = page.locator('.lp-more-showcases')
  await expect(more).not.toHaveAttribute('open')
  await expect(more.locator('#verify')).toBeHidden()
  await more.locator('summary').click()
  await expect(more.locator('#verify')).toBeVisible()
  await page.goto('/?lang=zh#local')
  await expect(more.locator('#local h2')).toBeInViewport()
  await expect(more).toHaveAttribute('open', '')
})

test('subscriptions use the shared showcase and every step is readable with reduced motion', async ({ page }) => {
  const media = []
  page.on('request', req => { if (req.resourceType() === 'media' || req.url().includes('/research/')) media.push(req.url()) })
  for (const lang of ['en', 'zh']) {
    await page.goto('/?lang=' + lang + '#research-flow')
    const flow = page.locator('#research-flow.lp-demo')
    await expect(flow.locator('h2')).toBeInViewport()
    await expect(page.locator('video, a[href*=".mp4"]')).toHaveCount(0)
    await expect(flow.locator('.lp-progress i, .lp-pointer')).toHaveCount(0)
    const tabs = flow.getByRole('tab')
    await expect(tabs).toHaveText(lang === 'en'
      ? [/^Create a subscription/, /^Browse briefs/, /^Read and save/, /^Write together/]
      : [/^创建订阅/, /^浏览简报/, /^阅读并收藏/, /^协同写作/])
    await expect(flow.getByRole('tablist')).not.toContainText(/robot|触觉/i)
    await expect(flow.locator('.lp-feed .lp-bar')).toContainText(lang === 'en' ? 'Example' : '示例')
    for (const width of [1280, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 810 })
      await tabs.nth(0).click()
      await expect(flow.locator('[data-t=subscribe]')).toHaveText(lang === 'en' ? 'Subscribed' : '已订阅')
      await tabs.nth(1).click()
      await expect(flow.locator('[data-t=unread]')).toHaveClass(/\bon\b/)
      await expect(flow.locator('[data-t=brief-paper]')).toHaveText('Tracking Slip with Fingertip Pressure Maps')
      await tabs.nth(2).click()
      await expect(flow.locator('[data-t=pdf]')).toHaveAttribute('data-open', 'true')
      await expect(flow.locator('[data-t=save]')).toHaveText(lang === 'en' ? 'In library' : '已入库')
      const title = await flow.locator('.lp-feed-sheet h3').innerText()
      await tabs.nth(3).click()
      await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true')
      await expect(flow.locator('.lp-feed-citation')).toContainText(title)
      await expect(flow.locator('.lp-caret.maya')).toBeVisible()
      await expect(flow.locator('.lp-stage')).toBeInViewport({ ratio: 0.99 })
      expect(await flow.evaluate(root => root.querySelector('[role=tablist]').getBoundingClientRect().top >=
        root.querySelector('.lp-frame').getBoundingClientRect().bottom)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    const question = lang === 'en' ? 'How do I open the full paper?' : '怎么打开论文原文？'
    const answer = flow.locator('details').filter({ has: page.locator('summary', { hasText: question }) })
    await answer.locator('summary').click()
    await expect(answer.locator('p')).toContainText('PDF')
  }
  expect(media).toEqual([])
})

test('the research example plays a full cycle in view without a click', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/?lang=zh#research-flow')
  const flow = page.locator('#research-flow')
  await expect(flow.locator('[data-t=subscribe][data-done=true]')).toBeVisible({ timeout: 12000 })
  await expect(flow.locator('.at-brief [data-t=brief-paper]')).toBeVisible({ timeout: 12000 })
  await expect(flow.locator('.at-brief .lp-research-abstract')).toBeVisible({ timeout: 9000 })
  await expect(flow.locator('[data-t=save][data-done=true]')).toBeVisible({ timeout: 12000 })
  await expect(flow.locator('[data-t=insert][data-done=true]')).toBeVisible({ timeout: 12000 })
  await expect(flow.locator('.at-subscribe .lp-research-compose')).toBeVisible({ timeout: 11000 })
  await page.locator('#write').evaluate(node => node.scrollIntoView({ behavior: 'instant' }))
  await expect(flow.locator('.lp-progress i')).toHaveCount(0)
})

test('the library showcase follows saved papers through evidence, comparison and citation', async ({ page }) => {
  const paper = 'Tracking Slip with Fingertip Pressure Maps'
  for (const lang of ['en', 'zh']) {
    await page.goto('/?lang=' + lang + '#library')
    const library = page.locator('#library')
    const tabs = library.getByRole('tab')
    await expect(tabs).toHaveText(lang === 'en'
      ? [/^Organize saved papers/, /^Read and trace evidence/, /^Compare papers with an agent/, /^Add to project references/]
      : [/^整理订阅论文/, /^读论文，回到原文/, /^用 Agent 比较论文/, /^加入项目参考文献/])
    await expect(library).not.toContainText(/Paste to save|一贴就收藏/)
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 840 })
      await tabs.nth(0).click()
      await expect(library.locator('.lp-collection-table tbody tr')).toHaveCount(2)
      await expect(library.locator('.lp-collection-detail h3')).toHaveText(paper)
      await tabs.nth(1).click()
      await expect(library.locator('.lp-library-reader-bar strong')).toHaveText(paper)
      await expect(library.locator('[data-t=reader-citation]')).toHaveAttribute('data-open', 'true')
      await expect(library.locator('.lp-library-sheet')).toHaveAttribute('data-page', '2')
      await expect(library.locator('[data-t=library-evidence]')).toContainText('Fig. 1.')
      await tabs.nth(2).click()
      await expect(library.locator('[data-checked=true]')).toHaveCount(2)
      await expect(library.locator('.lp-library-sources li')).toHaveText(['1' + paper, '2Learning to Grasp by Touch'])
      await expect(library.locator('.lp-library-answer .lp-library-ref')).toHaveCount(2)
      await expect(library.locator('.lp-library-compose-meta')).toContainText('MCP')
      await tabs.nth(3).click()
      await expect(library.locator('[data-t=library-added]')).toContainText('references.bib')
      await expect(library.locator('[data-t=library-added]')).toContainText(lang === 'en' ? 'Tactile Feedback in Grasping' : '抓取中的触觉反馈')
      await library.locator('.lp-frame').evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await expect(library.locator('[data-t=library-added]')).toBeInViewport({ ratio: 0.99 })
      expect(await library.evaluate(root => root.querySelector('[role=tablist]').getBoundingClientRect().top >=
        root.querySelector('.lp-frame').getBoundingClientRect().bottom)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
  }
})
