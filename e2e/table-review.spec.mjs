import { test, expect } from '@playwright/test'
import { withProject } from './recovery-project.mjs'

test('the Visual card opens the selected table and rejects all its changes together', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, project, user, url }) => {
    const source = [
      '\\documentclass{article}', '\\begin{document}', 'Two stations.',
      '\\begin{table}', '\\caption{Rainfall}', '\\begin{tabular}{lr}',
      'North & 8 \\\\', 'South & 6 \\\\', '\\end{tabular}', '\\end{table}', '\\end{document}',
    ].join('\n')
    const fileId = app.projects.addFile(project, user, 'main.tex', Buffer.from(source))
    const prose = source.replace('Two stations', 'Both stations')
    const proposed = prose.replace('Rainfall', 'Snowfall').replace('South', 'East')
    const proposal = app.proposals.create(project, user, { fileId, proposed })
    await page.goto(url)
    await expect(page.locator('.vx-page table').first()).toBeVisible()
    await page.locator('[data-tool=review]').click()
    const card = page.locator('.drawer .review-card')
    await card.getByRole('button', { name: /表格/ }).click()
    const popup = page.locator('.vx-card')
    await expect(popup).toContainText('Snowfall')
    await expect(popup).toContainText('East')
    await expect(popup).not.toContainText('Both stations')
    await popup.locator('button.danger').click()
    await expect(card.locator('.hunk')).toHaveCount(1)
    expect(app.proposals.get(project, proposal.id).proposed).toBe(prose)
    expect(app.projects.readText(project, 'main.tex').text).toBe(source)
  })
})

test('one review button accepts every change in a table and leaves the paragraph pending', async ({ page }) => {
  await withProject(page, 'en', async ({ app, project, user, url }) => {
    const source = [
      '\\documentclass{article}', '\\begin{document}', 'Daily readings.',
      '\\begin{table}', '\\centering', '\\caption{River levels}', '\\label{tab:river}',
      '\\setlength{\\tabcolsep}{6pt}', '\\begin{tabular}{lr}', '\\hline',
      'Site & Level \\\\', '\\hline', 'Brook & 5 \\\\', 'Creek & 9 \\\\',
      '\\hline', '\\end{tabular}', '\\end{table}', '\\end{document}',
    ].join('\n')
    const updated = source.replace('6pt', '4pt').replace('{lr}', '{@{}lr@{}}')
      .replace('Level', 'Depth').replace('Creek & 9', 'Creek & 7')
    const fileId = app.projects.addFile(project, user, 'main.tex', Buffer.from(source))
    const proposal = app.proposals.create(project, user, { fileId, proposed: updated.replace('Daily', 'Hourly') })
    const read = () => app.projects.readText(project, 'main.tex').text
    await page.goto(url)
    await page.locator('[data-tool=review]').click()
    const card = page.locator('.drawer .review-card')
    const table = card.locator('.hunk').filter({ hasText: 'Table · Line' })
    await expect(card.locator('.hunk')).toHaveCount(2)
    await expect(table.locator('.hunk-head .accept')).toHaveCount(1)
    await expect(table.locator('.hunk-body .add')).toHaveCount(3)
    await expect(table.locator('.ctx')).toContainText(['\\hline', '\\hline', 'Brook & 5'])
    await expect(table.locator('.add')).toContainText(['4pt', 'Depth', 'Creek & 7'])
    if (process.env.SHOTS_DIR) await card.screenshot({ path: process.env.SHOTS_DIR + '/table-review.png' })
    const [response] = await Promise.all([
      page.waitForResponse(res => res.url().endsWith('/proposals/' + proposal.id + '/accept')),
      table.locator('button[title="Accept"]').click(),
    ])
    expect((await response.json()).outcomes).toEqual([{ hunk: 1, ok: true, mode: 'direct' }])
    await expect(card.locator('.hunk')).toHaveCount(1)
    await expect(card).toContainText('Hourly readings.')
    expect(read()).toBe(updated)
    await card.locator('.hunk button[title="Reject"]').click()
    await expect(card).toHaveCount(0)
    expect(read()).toBe(updated)
  })
})
