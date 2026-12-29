// npm run build 后用 node test/desktop-verify-smoke.mjs 验证真实桌面编译。仅使用现有 TeX 和临时项目。
import { _electron as electron, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import path from 'node:path'
import os from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { boot } from './helpers.mjs'

const executablePath = createRequire(new URL('../desktop/package.json', import.meta.url))('electron')
const profile = await mkdtemp(path.join(os.tmpdir(), 'miraleaf-verification-'))
const app = await boot({ MIRALEAF_SNIPPETS: 'off' })
let native
try {
  native = await electron.launch({ executablePath, args: [path.resolve('desktop/main.mjs')],
    env: { ...process.env, MIRALEAF_SERVER: app.base, MIRALEAF_DESKTOP_DATA: profile } })
  const page = await native.firstWindow()
  await page.waitForURL(app.base + '/**')
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const info = await page.evaluate(() => window.miraleafDesktop.info())
  expect(info.tex.found).toBeTruthy()
  console.log('Local TeX detected', info.tex.kind, 'SyncTeX', info.tex.synctex)
  const user = await page.evaluate(async () => {
    const response = await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'lake@verify.example', name: 'Lake', uiLanguage: 'zh', password: 'lagoon-sunset-924' }) })
    return (await response.json()).user
  })
  const text = [
    '\\documentclass{article}', '\\title{Seasonal currents in a shallow lagoon}', '\\author{Field Notes}', '\\date{}',
    '\\begin{document}', '\\maketitle', '\\section{Observations}',
    'A line of sensors follows the northern shore. We compare surface flow across three transects during the spring tide.',
    '\\newpage', '\\section{Flow measurements}',
    'The velocity estimates are averaged over the full interval. At each station we record the time and the water depth.',
    '\\[ \\bar{v} = \\frac{1}{N} \\sum_{i=1}^{N} v_i \\]',
    '\\newpage', '\\section{Results}',
    'The tidal channel reached its peak velocity just before noon. The current slowed near the shoreline.',
    '\\newpage', '\\section{Discussion}', 'Measurements were repeated at dusk.', '\\end{document}',
  ].join('\n')
  const project = app.projects.create(user, { name: 'Lagoon field notes', files: [{ path: 'main.tex', type: 'text', text }] })
  const fileId = app.projects.readText(project, 'main.tex').id
  await page.goto(app.base + '/project/' + project)
  const build = async status => {
    const last = app.builds.latest(project, user.id)?.id
    await page.locator('button.compile-button').click()
    await expect.poll(() => {
      const latest = app.builds.latest(project, user.id)
      return latest?.id !== last && latest?.status
    }, { timeout: 60000 }).toBe(status)
    await expect(page.locator('.compile-button')).toBeEnabled()
  }
  const shot = async name => {
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, name + '.png') })
  }
  await page.locator('.vx-page').first().waitFor()
  await build('success')
  console.log('Initial layout', await page.evaluate(() => [innerWidth, innerHeight, document.querySelector('.editor-area')?.clientWidth,
    document.querySelector('.center-col > .pane-toolbar')?.innerText]))
  await shot('initial-layout')
  await page.locator('.pdf-toggle').click()
  const input = page.locator('.pdf-number input')
  await input.fill('3')
  await input.press('Enter')
  const canvas = page.locator('.pdf-page[data-page="3"] canvas')
  const ink = () => canvas.evaluate(el => {
    const ctx = el.getContext('2d')
    const pixels = ctx.getImageData(0, 0, el.width, el.height).data
    let sum = 0
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] === 255 && pixels[i] < 180) sum++
    return sum
  })
  await expect.poll(ink).toBeGreaterThan(150)
  await shot('local-split')
  const updated = text.replace('just before noon', 'at 11:40, close to the end of the sampling period')
  app.proposals.create(project, user, { fileId, proposed: updated, rationale: '明确观测时间，便于核对采样记录。' })
  await page.locator('[data-tool=review]').click()
  await page.getByRole('button', { name: '接受此建议并验证' }).click()
  await expect(page.locator('.review-result')).toContainText('编译通过', { timeout: 60000 })
  console.log('Accepted and verified against latest source')
  if (await page.locator('.workspace > .drawer.open').isVisible()) await page.locator('[data-tool=review]').click()
  await page.getByRole('button', { name: '查看 PDF' }).click()
  await expect(input).toHaveValue('3')
  await expect.poll(ink).toBeGreaterThan(150)
  const after = await ink()
  await shot('local-verified')
  await page.locator('.pdf-compare').click()
  await expect(input).toHaveValue('3')
  await expect.poll(ink).toBeGreaterThan(150)
  await expect.poll(ink).not.toBe(after)
  const before = await ink()
  expect(before).toBeGreaterThan(150)
  await page.locator('.pdf-compare').click()
  await expect.poll(ink).toBe(after)
  console.log('Two distinct rendered versions on page 3', before, after)
  if (info.tex.synctex) {
    await page.getByRole('button', { name: '定位首处修改' }).click()
    await expect(page.locator('.pdf-page[data-page="3"] .synctex-box').first()).toBeInViewport()
  }
  // 故意缺少文档环境，不引入需要下载的宏包。
  app.projects.editText(project, user, fileId, '\\documentclass{article}\n', 'file.edit', {})
  await build('failure')
  await expect(page.locator('.pdf-pane')).toContainText('上次输出')
  await expect(page.locator('.review-result')).not.toContainText('编译通过')
  await page.locator('.pdf-toggle').click()
  await page.locator('.pdf-toggle').click()
  await expect.poll(ink).toBe(after)
  await shot('local-recovery')
  app.projects.editText(project, user, fileId, updated, 'file.edit', {})
  await build('success')
  await expect(page.locator('.review-result')).toContainText('编译通过')
  await expect(input).toHaveValue('3')
  expect(errors).toEqual([])
  console.log('Failed build retains the previous PDF. Recovery passed.')
} finally {
  await native?.close()
  await app.stop()
  await rm(profile, { recursive: true, force: true })
}
