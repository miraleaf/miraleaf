import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { withProject } from './recovery-project.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

test('两位作者共享文件夹和订阅，按需写入、悬浮阅读和独立隐藏', async ({ page, browser }) => {
  test.setTimeout(65000)
  await withProject(page, 'zh', async ({ app, user, project, url }) => {
    const peer = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const errors = []
    for (const tab of [page, peer]) {
      tab.on('pageerror', error => errors.push(error.message))
      await tab.addInitScript(() => localStorage.setItem('miraleaf.mode', JSON.stringify('visual')))
    }
    try {
      const writer = (await (await peer.request.post(app.base + '/api/auth/register', {
        data: { name: 'Second Writer', email: 'plot@peat.invalid', password: 'peat-observations-53', uiLanguage: 'zh' },
      })).json()).user
      app.sql.run("INSERT INTO members VALUES (?,?,'editor')", project, writer.id)
      const lib = app.services.library
      const library = lib.personal(user.id)
      const add = (title, folder, citeKey) => lib.save(user, library, { kind: 'paper', title, citeKey, folder,
        date: '2026', authors: ['Lo Fern'], abstract: 'Abstract from a shared field study.', note: 'Private detail' }).item
      const main = add('Moss beds under low light', 'Moss', 'moss')
      add('Restricted observations', 'Home', 'home')
      const feed = randomUUID()
      const config = { ...subscriptionDraft('zh', 'UTC', Date.now()), name: 'Seasonal studies', query: 'private terms', enabled: false }
      app.sql.run('INSERT INTO subscriptions(id,owner,config,updated) VALUES (?,?,?,?)', feed, user.id, JSON.stringify(config), Date.now())
      const run = randomUUID()
      app.sql.run("INSERT INTO subscription_runs VALUES (?,?,1,2,'{}')", run, feed)
      const deliver = title => {
        app.sql.run(`INSERT INTO subscription_articles(id,run,rank,aliases,data) VALUES (?,?,?,'[]',?)`, randomUUID(), run,
          app.sql.get('SELECT count(*) AS n FROM subscription_articles').n + 1, JSON.stringify({ item: { title, kind: 'paper' } }))
        lib.projectLibrary.feedChanged(feed)
      }
      deliver('Early fern growth')
      app.projects.addFile(project, user, 'main.tex', Buffer.from(String.raw`\documentclass{article}
\begin{document}
Previous observations \cite{moss,missing} and controls.
\end{document}`))
      const bibs = () => app.projects.listFiles(project).filter(f => f.path.endsWith('.bib'))
      await Promise.all([page.goto(url), peer.goto(url)])
      await peer.locator('.refs-trigger').click()
      await page.locator('.refs-trigger').click()
      await page.locator('.refs-project-button').click()
      const dialog = page.locator('dialog.project-library, dialog:has(.project-library)')
      await page.route('**/api/library/collections/*/project-options', route => route.fulfill({ status: 503, json: { error: 'Try again' } }), { times: 1 })
      await dialog.locator('.link-picker select').first().selectOption(library)
      await expect(dialog.locator('.link-picker [role=alert]')).toBeVisible()
      await expect(dialog.getByRole('button', { name: '绑定', exact: true })).toBeDisabled()
      await dialog.locator('.link-picker [role=alert] button').click()
      await dialog.locator('.link-picker select').nth(1).selectOption('name:Moss')
      await dialog.locator('summary').click()
      await dialog.getByLabel('Seasonal studies').check()
      if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + '/project-link.png' })
      await dialog.getByRole('button', { name: '绑定', exact: true }).click()
      await expect(dialog).toContainText('共享范围已更新')
      await page.keyboard.press('Escape')
      const select = peer.locator('.refs-collection')
      await expect(select).toContainText('Moss')
      await select.selectOption('project:' + library)
      await expect(peer.locator('.refs-list')).toContainText(main.title)
      await expect(peer.locator('.refs-list')).not.toContainText('Restricted')
      add('Moss growth in small pots', 'Moss', 'pots')
      await expect(peer.locator('.refs-list')).toContainText('small pots')
      await select.selectOption('project:' + feed)
      await expect(peer.locator('.refs-list')).toContainText('Early fern')
      deliver('New fern growth')
      await expect(peer.locator('.refs-list')).toContainText('New fern')
      await select.selectOption('project:' + library)
      await peer.locator('.tx.cite').first().hover()
      const card = peer.locator('.citation-hover')
      await expect(card.locator('a')).toContainText(main.title)
      await expect(card.locator('button')).toContainText('missing')
      expect(bibs()).toEqual([])
      if (process.env.SHOTS_DIR) await peer.screenshot({ path: process.env.SHOTS_DIR + '/project-hover.png' })
      const opened = peer.waitForEvent('popup')
      await card.locator('a').click()
      const reader = await opened
      await expect(reader.locator('.reader-clip')).toContainText('shared field study')
      await expect(reader.locator('body')).not.toContainText('Private detail')
      await peer.locator('.pane-toolbar .segmented button').nth(1).click()
      await peer.locator('.cm-citation').first().hover()
      await expect(card.locator('a')).toContainText(main.title)
      await card.locator('button').click()
      await expect(peer.locator('.refs-search input')).toHaveValue('missing')
      await peer.locator('.refs-search input').fill('')
      expect(bibs()).toEqual([])
      const paper = peer.locator('.refs-item').filter({ hasText: main.title })
      await paper.getByRole('button', { name: '引用', exact: true }).click()
      await expect(paper).toHaveClass(/\bin\b/)
      expect(bibs().map(f => f.path)).toEqual(['references.bib'])
      const content = app.projects.readText(project, 'references.bib').text
      expect(content).toContain(main.title)
      expect(content).not.toMatch(/small pots|Restricted|fern growth|Private detail/)
      await peer.locator('.refs-project-button').click()
      await peer.locator('.link-visibility input').uncheck()
      await expect(peer.locator('dialog')).toContainText('显示偏好')
      await peer.keyboard.press('Escape')
      await expect(select).toHaveCount(0)
      await expect(page.locator('.refs-collection')).toContainText('Seasonal studies')
      await peer.reload()
      await peer.locator('.refs-trigger').click()
      await expect(peer.locator('.refs-list')).not.toContainText(main.title)
      await peer.locator('.refs-project-button').click()
      await peer.locator('.link-visibility input').check()
      await expect(peer.locator('dialog')).toContainText('显示偏好')
      await peer.keyboard.press('Escape')
      await expect(select).toContainText('Seasonal studies')
      await page.locator('.refs-project-button').click()
      await dialog.getByRole('button', { name: '解除绑定' }).click()
      await expect(select).toHaveCount(0)
      await expect(reader.locator('.reader-clip')).toHaveCount(0)
      await expect(reader.getByRole('alert')).toContainText('未共享')
      await reader.close()
      expect(app.projects.readText(project, 'references.bib').text).toBe(content)
      expect(errors).toEqual([])
    } finally { await peer.close() }
  })
})
