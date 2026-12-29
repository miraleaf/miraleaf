import { test, expect } from '@playwright/test'
import { textPdf } from '../test/helpers.mjs'
import { withProject } from './recovery-project.mjs'

const pdf = (pages, label) => textPdf(Array.from({ length: pages }, (_, i) => [label + ' ' + (i + 1)]))
const button = (page, name) => page.getByRole('button', { name, exact: true })
const shot = async (page, name) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + '/' + name + '.png' })
}
async function jump(page, n) {
  const input = page.locator('.pdf-number input')
  await input.fill(String(n))
  await input.press('Enter')
  await expect(input).toHaveValue(String(n))
}
const position = page => page.locator('.pdf-scroll').evaluate(s => {
  const top = s.getBoundingClientRect().top + 16
  const p = [...s.querySelectorAll('.pdf-page')].find(el => el.getBoundingClientRect().bottom > top)
  const r = p.getBoundingClientRect()
  return [Number(p.dataset.page), Math.round(100 * (top - r.top) / r.height), s.scrollTop]
})

test('共享 PDF 跨模式、刷新、分栏、换稿恢复页内位置，项目互不干扰', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, project, user, url }) => {
    const share = (id, pages, label) => app.builds.sharePdf(id, user, pdf(pages, label), { fingerprint: app.builds.fingerprint(id), pages })
    share(project, 6, 'Glacier')
    await page.goto(url)
    await button(page, 'PDF').click()
    await jump(page, 4)
    await page.locator('.pdf-scroll').evaluate(s => { s.scrollTop += 207 })
    await expect.poll(async () => (await position(page))[1]).toBeGreaterThan(5)
    const before = await position(page)
    await page.locator('.segmented button').filter({ hasText: /源码|源代码/ }).first().click()
    await expect(page.locator('.pdf-scroll')).toHaveCount(0)
    await button(page, 'PDF').click()
    await expect(page.locator('.pdf-number input')).toHaveValue('4')
    expect(await position(page)).toEqual(before)
    await page.locator('.pdf-pane button').nth(2).click()
    const zoom = await page.locator('.pdf-pane .pane-toolbar > .muted').first().innerText()
    await page.reload()
    await expect(page.locator('.pdf-number input')).toHaveValue('4')
    await expect(page.locator('.pdf-pane .pane-toolbar')).toContainText(zoom)
    await page.locator('.pdf-pane button[aria-pressed]').first().click()
    await page.locator('.center-col .segmented').first().locator('button').first().click()
    await page.locator('.pdf-toggle').click()
    await expect(page.locator('.vx-page').first()).toBeVisible()
    await expect(page.locator('.pdf-number input')).toHaveValue('4')
    expect((await position(page)).slice(0, 2)).toEqual(before.slice(0, 2))
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(page.locator('.pdf-page[data-page="4"] canvas')).toBeVisible()
    await expect.poll(async () => (await position(page))[0]).toBe(4)
    await page.locator('.segmented button').filter({ hasText: /源码|源代码/ }).first().click()
    await expect(page.locator('.cm-editor').first()).toBeVisible()
    await expect(page.locator('.pdf-number input')).toHaveValue('4')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.pdf-scroll')).toHaveCount(0)
    await page.setViewportSize({ width: 1440, height: 820 })
    await expect(page.locator('.pdf-number input')).toHaveValue('4')
    share(project, 7, 'Lake')
    await expect(page.locator('.pdf-number')).toContainText('/ 7')
    await expect(page.locator('.pdf-number input')).toHaveValue('4')
    share(project, 2, 'Plateau')
    await expect(page.locator('.pdf-number')).toContainText('/ 2')
    await expect.poll(async () => (await position(page))[0]).toBeLessThanOrEqual(2)
    await expect(page.locator('.pdf-page[data-page="2"]')).toBeInViewport()
    const second = app.projects.create(user, { name: 'Slope', files: [{ path: 'main.tex', type: 'text', text: 'Slope' }] })
    share(second, 5, 'Slope')
    await page.goto(app.base + '/project/' + second)
    await button(page, 'PDF').click()
    await expect(page.locator('.pdf-number input')).toHaveValue('1')
    expect((await position(page))[2]).toBe(0)
  })
})

async function desktop(page) {
  await page.route('**/test-build*.pdf*', route => route.fulfill({
    contentType: 'application/pdf', body: pdf(5, route.request().url().includes('old') ? 'Before' : 'After'),
  }))
  await page.addInitScript(() => {
    localStorage.setItem('miraleaf.mode', 'source')
    const state = window.testBuild = { builds: 0, ready: true, status: 'success', prompts: 0, settings: 0 }
    window.miraleafDesktop = {
      info: async () => ({ tex: { found: state.ready, managed: true } }),
      openSettings: async () => { state.settings++ },
      prepareTex: async () => { state.prompts++; return state.ready ? 'ready' : 'cancelled' },
      pdfUrl: async () => '/test-build-old.pdf',
      forward: async () => [{ page: 3, v: 270, h: 80, H: 12, W: 30 }],
      stale: async () => [], apply: async () => {},
      compile: async () => {
        state.builds++
        if (state.delay) await new Promise(resolve => { state.complete = resolve })
        if (state.status === 'throw') throw new Error('Test sync interrupted')
        const { status } = state
        return { status, durationMs: 350, pages: 5, issues: status === 'success' ? [] :
          [{ level: 'error', file: 'main.tex', line: 2, message: "LaTeX Error: File 'frost-sample.sty' not found." }],
          log: '', pdfUrl: status === 'failure' ? null : '/test-build.pdf', previousUrl: status === 'failure' ? null : '/test-build-old.pdf' }
      },
    }
  })
}

test('审阅勾选、验证、定位、比较和整组撤销', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user, project, url }) => {
    await desktop(page)
    const main = app.projects.readText(project, 'main.tex')
    const fileId = app.projects.addFile(project, user, 'method.tex', Buffer.from('Two transects.'))
    app.proposals.create(project, user, { fileId: main.id, proposed: main.text.replace('Tidal flats', 'Tidal channels'), rationale: '统一地貌术语。' })
    app.proposals.create(project, user, { fileId, proposed: 'Three transects.', rationale: '补充样带信息。' })
    await page.goto(url)
    await page.locator('[data-tool=review]').click()
    const inputs = page.locator('.review-head input')
    await inputs.first().check()
    await inputs.last().check()
    await expect(page.locator('.review-selection')).toContainText('2 个文件')
    await shot(page, 'proposal-selection')
    await button(page, '接受选中项并验证').click()
    await expect(page.locator('.review-result')).toContainText('编译通过')
    await expect(page.locator('.review-card')).toHaveCount(0)
    expect(await page.evaluate(() => window.testBuild.builds)).toBe(1)
    await button(page, '查看 PDF').click()
    await button(page, '定位首处修改').click()
    await expect(page.locator('.synctex-box')).toBeInViewport()
    await button(page, '对照上一版').click()
    await expect(page.locator('.pdf-pane .pdf-compare')).toContainText('返回新版')
    await expect(page.locator('.pdf-number input')).toHaveValue('3')
    await page.locator('.pdf-compare').click()
    await expect(page.locator('.pdf-number input')).toHaveValue('3')
    await button(page, '撤销本次').click()
    await expect(page.locator('.review-result')).toContainText('已撤销')
    await expect(page.locator('.review-card')).toHaveCount(2)
    expect(app.projects.readText(project, 'main.tex').text).toBe(main.text)
    expect(app.projects.readText(project, 'method.tex').text).toBe('Two transects.')
  })
})

test('单处快捷接受不自动编译，编译时收到协作更新不能显示验证通过，失败后可恢复', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user, project, url }) => {
    await desktop(page)
    const file = app.projects.readText(project, 'main.tex')
    const proposal = app.proposals.create(project, user, { fileId: file.id, proposed: file.text.replace('Tidal flats', 'Wind and waves') })
    await page.goto(url)
    await page.locator('[data-tool=review]').click()
    await page.locator('.review-card .hunk').press('Alt+Enter')
    const result = page.locator('.review-result').first()
    await expect(result).toContainText('待编译验证')
    expect(await page.evaluate(() => window.testBuild.builds)).toBe(0)
    await page.evaluate(() => { window.testBuild.delay = true })
    await button(page, '编译验证').click()
    await page.waitForFunction(() => window.testBuild.complete != null)
    app.projects.editText(project, user, file.id, proposal.proposed + '\n% new measurements', 'file.edit', {})
    await page.evaluate(() => { window.testBuild.complete(); window.testBuild.delay = false })
    await expect(result).toContainText('文稿已变化')
    await page.evaluate(() => { window.testBuild.status = 'partial' })
    await button(page, '编译验证').click()
    await expect(result).toContainText('编译未通过')
    await expect(page.locator('.build-advice')).toContainText('frost-sample.sty')
    await button(page, 'TeX 设置').click()
    expect(await page.evaluate(() => window.testBuild.settings)).toBe(1)
    await page.evaluate(() => { window.testBuild.status = 'throw' })
    await button(page, '编译验证').click()
    await expect(page.locator('.build-interrupted')).toContainText('Test sync interrupted')
    await page.evaluate(() => { window.testBuild.status = 'success' })
    await button(page, '重试编译').click()
    await expect(result).toContainText('编译通过')
    await button(page, '撤销本次').click()
    await expect(result).toContainText('未撤销任何修改')
    expect(app.projects.readText(project, 'main.tex').text).toContain('new measurements')
  })
})

test('首次进入只显示本机 TeX 引导，取消后不下载、不编译，仍可继续编辑', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, project, user, url }) => {
    await page.addInitScript(() => {
      const state = window.preflight = { prompts: 0, ready: false, syncs: 0 }
      window.miraleafDesktop = {
        info: async () => ({ tex: { found: state.ready } }), pdfUrl: async () => null,
        stale: async () => { state.syncs++; return [] },
        prepareTex: async () => { state.prompts++; return 'cancelled' },
      }
    })
    await page.goto(url)
    const head = page.locator('.issues-head')
    await expect(head).toContainText('设置本机 TeX')
    await expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(await page.evaluate(() => window.preflight.prompts)).toBe(0)
    await head.click()
    await button(page, '安装并编译').click()
    await expect(button(page, '安装并编译')).toBeEnabled()
    expect(await page.evaluate(() => [window.preflight.prompts, window.preflight.syncs])).toEqual([1, 0])
    expect(app.builds.latest(project, user.id)).toBeNull()
    await expect(page.locator('.vx-page').first()).toBeVisible()
    await shot(page, 'tex-preflight')
  })
})

test('网页接受建议后提示共享 PDF 已过期，收到新版后恢复，窄窗口支持分栏', async ({ page }) => {
  await withProject(page, 'en', async ({ app, project, user, url }) => {
    const share = label => app.builds.sharePdf(project, user, pdf(3, label), { fingerprint: app.builds.fingerprint(project), pages: 3 })
    share('Early')
    const file = app.projects.readText(project, 'main.tex')
    app.proposals.create(project, user, { fileId: file.id, proposed: file.text.replace('Tidal flats', 'Tidal flats at 3 m') })
    await page.goto(url)
    await page.locator('.pdf-toggle').click()
    await page.locator('[data-tool=review]').click()
    await expect(page.locator('.review-checks')).toContainText('Numbers')
    await page.locator('.review-card button[title="Accept"]').click()
    await expect(page.locator('.review-result')).toContainText('Waiting for a new PDF')
    await expect(page.locator('.review-result')).not.toContainText('Build passed')
    await expect(page.locator('.pdf-note')).toContainText('source changed')
    await page.locator('[data-tool=review]').click()
    await page.setViewportSize({ width: 900, height: 738 })
    await expect(page.locator('.pdf-page').first()).toBeVisible()
    await expect(page.locator('.vx-page').first()).toBeVisible()
    share('Late')
    await expect(page.locator('.review-result')).toContainText('Shared PDF is up to date')
    await expect(page.locator('.pdf-note')).not.toContainText('source changed')
    await expect(page.locator('.review-result .primary')).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.pdf-scroll')).toHaveCount(0)
    await button(page, 'View PDF').click()
    await expect(page.locator('.pdf-scroll')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
})

test('有冲突的建议仍待审阅，部分接受不会启动验证', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, project, user, url }) => {
    await desktop(page)
    const base = 'One\nTwo\nThree\n'
    const fileId = app.projects.addFile(project, user, 'sample.tex', Buffer.from(base))
    app.proposals.create(project, user, { fileId, proposed: 'First\nTwo\nThird\n' })
    app.projects.editText(project, user, fileId, 'One\nTwo\nLast\n', 'file.edit', {})
    await page.goto(url)
    await page.locator('[data-tool=review]').click()
    await button(page, '接受此建议并验证').click()
    await expect(page.locator('.review-result')).toContainText('1 处冲突未应用')
    await expect(page.locator('.review-card .conflict')).toBeVisible()
    await expect(page.locator('.review-card .hunk')).toHaveCount(1)
    expect(await page.evaluate(() => [window.testBuild.prompts, window.testBuild.builds])).toEqual([0, 0])
    expect(app.projects.readText(project, 'sample.tex').text).toBe('First\nTwo\nLast\n')
  })
})

test('按任务仅选中明确关联的建议，其他 Agent 和人工建议保持待审', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, project, user, url }) => {
    const propose = (name, source = 'agent') => {
      const fileId = app.projects.addFile(project, user, name + '.tex', Buffer.from('Samples'))
      return app.proposals.create(project, user, { fileId, proposed: 'Water samples', source })
    }
    const a = propose('lake'), b = propose('inlet'), c = propose('coast'), d = propose('shore', 'user')
    await page.route('**/api/projects/*/agent', async route => {
      const response = await route.fetch()
      const data = await response.json()
      const request = 'sample-task'
      const messages = [
        { id: 'question', role: 'user', content: { text: '核对两处采样', request } },
        { id: 'answer', role: 'assistant', content: { text: '待审阅', request, final: true,
          links: [a, b].map(p => ({ id: p.id, kind: 'proposal' })) } },
      ]
      await route.fulfill({ response, json: { ...data, messages } })
    })
    await page.goto(url)
    await page.locator('[data-tool=review]').click()
    await page.getByLabel('按任务勾选').selectOption('sample-task')
    await expect(page.locator('.review-card input:checked')).toHaveCount(2)
    await button(page, '接受选中项').click()
    await expect(page.locator('.review-card')).toHaveCount(2)
    for (const p of [c, d]) expect(app.proposals.get(project, p.id).status).toBe('open')
    for (const p of [a, b]) expect(app.proposals.get(project, p.id).status).toBe('done')
  })
})
