import { test, expect } from '@playwright/test'
import { boot } from '../test/helpers.mjs'
import { githubEnv, mockGithub, pat, sample } from '../test/github-fixture.mjs'

for (const width of [1280, 375]) for (const useApp of [false, true]) test('GitHub repository access · ' + width + (useApp ? ' App' : ' fine-grained token'), async ({ page, context }, info) => {
  const remote = mockGithub()
  const app = await boot(useApp ? githubEnv : {}, { githubFetch: remote.fetch })
  const L = (zh, en) => useApp ? zh : en
  try {
    const create = await page.request.post(app.base + '/api/auth/register', { data: {
      email: 'sail-cover@example.org', name: 'Mast', password: 'mast-swell-test', uiLanguage: L('zh', 'en'),
    } })
    const headers = { 'x-csrf-token': (await create.json()).csrf }
    const post = async (path, data) => (await page.request.post(app.base + path, { headers, data })).json()
    const paper = await post('/api/projects', { name: 'Currents', template: 'blank' })
    const agent = await post('/api/tokens', { name: 'Starboard', scope: 'agent', projectId: paper.id })
    const list = async () => (await (await page.request.post(app.base + '/api/sdk/projects/' + paper.id + '/tools/github_repositories',
      { headers: { authorization: 'Bearer ' + agent.token }, data: {} })).json()).repositories
    await page.setViewportSize({ width, height: 800 })
    await page.goto(app.base + '/project/' + paper.id)
    await page.locator('[data-tool=agent]').click()
    await page.getByRole('button', { name: L('GitHub 仓库', 'GitHub repositories'), exact: true }).click()
    const modal = page.locator('.gh-dialog')
    const click = name => modal.getByRole('button', { name, exact: true }).click()
    if (useApp) {
      await context.route('https://github.com/login/oauth/authorize**', route => {
        const params = new URL(route.request().url()).searchParams
        const callback = params.get('redirect_uri') + '?code=mock&state=' + params.get('state')
        // WebKit 不允许 route.fulfill 伪造 302，模拟授权完成页的顶层跳转。
        return route.fulfill({ contentType: 'text/html', body: '<script>location.replace(' + JSON.stringify(callback) + ')</script>' })
      })
      const other = context.waitForEvent('page')
      await click('连接 GitHub 账号')
      const tab = await other
      await expect(tab.locator('main')).toContainText('已连接 GitHub')
      await tab.close()
      await page.bringToFront()
      // 切回窗口会自动刷新，浏览器未上报 focus 时才走手动刷新。
      const option = modal.getByRole('radio', { name: /wharf/ })
      await option.waitFor({ state: 'visible', timeout: 2500 }).catch(() => click('已授权，刷新'))
      await option.check()
    } else {
      await modal.getByLabel('Repository name or GitHub URL').fill('https://github.com/' + sample + '.git')
      await modal.getByLabel('GitHub fine-grained token').fill('github_pat_rejected')
      await click('Link without granting access')
      await expect(modal.getByRole('alert')).toContainText('Reconnect')
      await modal.getByLabel('GitHub fine-grained token').fill(pat)
    }
    await modal.getByRole('checkbox', { name: /Starboard/ }).check()
    await expect(modal).toBeVisible()
    expect(await modal.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await modal.screenshot({ path: info.outputPath('select-' + width + '.png') })
    await click(L('绑定并授权只读访问', 'Link and grant read access'))
    await expect(modal.locator('.gh-card')).toContainText('Starboard')
    await expect(modal.locator('.gh-card')).toContainText(L('私有', 'Private'))
    await click(L('验证访问', 'Check access'))
    await expect(modal.getByRole('status')).toContainText('5a5a5a5a')
    expect((await list())[0].name).toBe(sample)
    await modal.screenshot({ path: info.outputPath('linked.png') })
    await click(L('管理授权', 'Manage access'))
    await modal.getByRole('checkbox', { name: /Starboard/ }).uncheck()
    await click(L('保存授权', 'Save access'))
    await expect(modal.locator('.gh-card')).toContainText(L('尚未授权任何 Agent', 'No agents authorized'))
    expect(await list()).toEqual([])
    await click(L('解绑', 'Unlink'))
    await page.locator('.confirm-action .destructive').click()
    await expect(modal.locator('.gh-card')).toHaveCount(0)
    if (useApp) {
      await click('断开 GitHub')
      await page.locator('.confirm-action .destructive').click()
      await expect(modal.getByRole('button', { name: '连接 GitHub 账号' })).toBeVisible()
    }
  } finally { await app.stop() }
})
