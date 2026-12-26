import { test, expect } from '@playwright/test'
import { withProject } from './recovery-project.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

test('desktop setup catches missing TeX before sync, then rechecks and compiles', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user, project, model, url }) => {
    await page.addInitScript(() => {
      localStorage.setItem('miraleaf.mode', 'source')
      const calls = window.calls = { ready: false, settings: 0, builds: 0 }
      window.miraleafDesktop = {
        info: async () => ({ tex: { found: calls.ready } }),
        openSettings: async () => { calls.settings++ },
        pdfUrl: async () => null, stale: async () => [], apply: async () => true,
        compile: async () => {
          calls.builds++
          return { status: 'success', durationMs: 110, pages: 1, issues: [], log: '' }
        },
      }
    })
    await page.goto(url)
    await page.locator('[data-tool=agent]').click()
    const input = page.locator('.agent-panel textarea')
    await input.fill('暂存的段落问题')
    await page.getByRole('button', { name: '解释并修复编译错误' }).click()
    await expect(page.locator('.issues')).toContainText('安装 TinyTeX')
    await expect(input).toHaveValue('暂存的段落问题')
    expect(model.requests).toHaveLength(0)
    expect(app.sql.get('SELECT count(*) AS n FROM agent_messages').n).toBe(0)
    // 没安装 TeX 也可以正常提问。默认直接交给内置助手。
    model.queue({ final: '已查阅段落。' })
    await page.locator('.agent-panel button.send').click()
    await expect(page.locator('.agent-panel')).toContainText('已查阅段落。')
    expect(model.requests).toHaveLength(1)
    expect(app.sql.get('SELECT count(*) AS n FROM agent_requests').n).toBe(0)
    await page.reload()
    await page.locator('.compile-button').click()
    const pane = page.locator('.issues')
    await expect(pane).toContainText('安装 TinyTeX')
    expect(await page.evaluate(() => window.calls.builds)).toBe(0)
    expect(app.builds.latest(project, user.id)).toBeNull()
    // 已存的旧版错误同样能显示修复入口。
    app.builds.record(project, user, { status: 'failure', durationMs: 0, issues: [
      { level: 'error', message: 'No TeX distribution found. Please set up TeX.' },
    ] })
    await page.reload()
    await pane.getByRole('button', { name: 'TeX 设置' }).click()
    expect(await page.evaluate(() => window.calls.settings)).toBe(1)
    await expect(pane).toContainText('检测到 TeX 后会自动编译')
    await pane.getByRole('button', { name: '取消自动编译' }).click()
    await expect(pane).toContainText('安装 TinyTeX')
    await pane.getByRole('button', { name: 'TeX 设置' }).click()
    // 设置窗口还开着，也能检测就绪，无需再点一次编译。
    await page.evaluate(() => { window.calls.ready = true })
    await expect(pane.locator('.build-status')).toHaveText('success')
    expect(await page.evaluate(() => window.calls.builds)).toBe(1)
    expect(app.builds.latest(project, user.id).status).toBe('success')
  })
})

async function nativeSetup(page) {
  await page.addInitScript(() => {
    localStorage.setItem('miraleaf.mode', 'source')
    const calls = window.calls = { ready: false, prepare: 0, builds: 0, sync: 0, mode: 'cancelled' }
    const listeners = new Set()
    window.miraleafDesktop = {
      info: async () => ({ tex: { found: calls.ready } }),
      pdfUrl: async () => null,
      stale: async () => { calls.sync++; return [] },
      apply: async () => true,
      onTexProgress: fn => { listeners.add(fn); return () => listeners.delete(fn) },
      prepareTex: async projectId => {
        if (calls.ready) return 'ready'
        calls.prepare++
        if (calls.mode !== 'install') return calls.mode
        calls.step = message => listeners.forEach(fn => fn({ projectId, what: 'setup', fraction: 0.3, message }))
        calls.step('start')
        return new Promise(resolve => { calls.finish = () => { calls.ready = true; resolve('ready') } })
      },
      compile: async () => {
        calls.builds++
        return { status: 'success', durationMs: 90, pages: 1, issues: [], log: '' }
      },
    }
  })
}

test('TeX setup only prompts on demand, retries and resumes one build after installation', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user, project, model, url }) => {
    await nativeSetup(page)
    app.builds.record(project, user, { status: 'failure', durationMs: 0, issues: [
      { level: 'error', message: 'No TeX distribution found.' },
    ] })
    await page.goto(url)
    const pane = page.locator('.issues')
    await expect(pane).toContainText('首次生成 PDF')
    await expect(page.locator('.compile-button')).toHaveText('生成 PDF')
    await page.locator('[data-tool=agent]').click()
    const input = page.locator('.agent-panel textarea')
    await input.fill('请保留这句话')
    await page.getByRole('button', { name: '解释并修复编译错误' }).click()
    await page.keyboard.press('Control+s')
    await expect(input).toHaveValue('请保留这句话')
    expect(await page.evaluate(() => window.calls.prepare)).toBe(0)
    expect(model.requests).toHaveLength(0)
    await page.locator('.compile-button').click()
    await expect(pane).toContainText('安装并编译')
    expect(await page.evaluate(() => window.calls.prepare)).toBe(1)
    await page.evaluate(() => { window.calls.mode = 'failed' })
    const install = pane.getByRole('button', { name: '安装并编译' })
    await install.click()
    await expect(pane).toContainText('编译工具安装未完成')
    expect(await page.evaluate(() => window.calls.sync)).toBe(0)
    await page.evaluate(() => { window.calls.mode = 'install' })
    await install.click()
    await expect(pane).toContainText('正在连接下载源')
    await page.evaluate(() => window.calls.step('30 MB'))
    await expect(pane).toContainText('已下载 30 MB')
    await pane.getByRole('button', { name: '取消自动编译' }).click()
    await pane.getByRole('button', { name: '恢复自动编译' }).click()
    await input.fill('安装期间也能继续写')
    await page.keyboard.press('Control+s')
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.calls.step('packages') })
    await expect(pane).toContainText('正在安装基础宏包')
    await page.evaluate(() => window.calls.finish())
    await expect(pane.locator('.build-status')).toHaveText('success')
    await expect(input).toHaveValue('安装期间也能继续写')
    expect(await page.evaluate(() => [window.calls.prepare, window.calls.sync, window.calls.builds])).toEqual([3, 1, 1])
    expect(app.builds.latest(project, user.id).status).toBe('success')
    await page.locator('.compile-button').click()
    await expect.poll(() => page.evaluate(() => window.calls.builds)).toBe(2)
    expect(await page.evaluate(() => window.calls.prepare)).toBe(3)
  })
})

test('TeX setup does not compile a project after leaving it', async ({ page }) => {
  await withProject(page, 'en', async ({ app, user, project, url }) => {
    await nativeSetup(page)
    await page.goto(url)
    await page.evaluate(() => { window.calls.mode = 'install' })
    await page.locator('.compile-button').click()
    await expect(page.locator('.issues progress')).toBeVisible()
    await page.locator('.project-bar > button').first().click()
    await expect(page.locator('.dashboard')).toBeVisible()
    await page.evaluate(() => window.calls.finish())
    await page.locator('a[href="/project/' + project + '"]').click()
    await expect(page.locator('.compile-button')).toBeEnabled()
    expect(await page.evaluate(() => window.calls.sync)).toBe(0)
    expect(app.builds.latest(project, user.id)).toBeNull()
  })
})

test('TeX setup lets users cancel the queued build and keep writing', async ({ page }) => {
  await withProject(page, 'en', async ({ app, user, project, url }) => {
    await nativeSetup(page)
    await page.goto(url)
    await page.evaluate(() => { window.calls.mode = 'install' })
    await page.locator('.compile-button').click()
    const pane = page.locator('.issues')
    await pane.getByRole('button', { name: 'Cancel automatic build' }).click()
    await expect(pane).toContainText('Automatic build cancelled')
    await page.evaluate(() => { window.calls.finish(); window.dispatchEvent(new Event('focus')) })
    await expect(pane).toContainText('TeX is ready')
    expect(await page.evaluate(() => window.calls.sync)).toBe(0)
    expect(app.builds.latest(project, user.id)).toBeNull()
  })
})

test('without a configured model or listener, the user can explicitly queue just one message', async ({ page }) => {
  await withProject(page, 'en', async ({ app, project, user, model, url }) => {
    await page.goto(url)
    await page.locator('[data-tool=agent]').click()
    const panel = page.locator('.agent-panel')
    const send = panel.locator('button.send')
    const once = panel.getByRole('checkbox', { name: /Queue one message/ })
    await panel.locator('textarea').fill('Inspect the figure.')
    await expect(send).toBeDisabled()
    await once.check()
    await send.click()
    await expect(panel.locator('.co-card')).toContainText('Waiting')
    await expect(once).not.toBeChecked()
    await panel.locator('textarea').fill('Second figure.')
    await expect(send).toBeDisabled()
    expect(app.requests.open(project, user.id).length).toBe(1)
    expect(model.requests).toHaveLength(0)
  }, 'off')
})

test('after 30 seconds the project offers a switch, but a claim closes the offer and confirmation', async ({ page }) => {
  test.setTimeout(55_000)
  await withProject(page, 'zh', async ({ app, project, model, url }) => {
    const { csrf } = await (await page.request.get(app.base + '/api/me')).json()
    const response = await page.request.post(app.base + '/api/tokens', {
      headers: { 'x-csrf-token': csrf }, data: { name: 'Shore', projectId: project, scope: 'agent' },
    })
    const { token, id } = await response.json()
    const paper = new Miraleaf({ url: app.base, token }).project()
    await paper.requests()
    await page.goto(url)
    await page.locator('[data-tool=agent]').click()
    const panel = page.locator('.agent-panel')
    const picker = panel.getByRole('combobox', { name: '指派给' })
    await expect(picker).toHaveValue('')
    await picker.selectOption(id)
    await panel.locator('textarea').fill('核对潮位单位')
    const sent = Date.now()
    await panel.locator('.send').click()
    await expect(panel.locator('.co-card')).toContainText('待领取')
    await expect(picker).toHaveValue('')
    await page.locator('[data-tool=comments]').click()
    const prompt = page.getByRole('button', { name: '查看消息' })
    await expect(prompt).toHaveCount(0)
    await expect(prompt).toBeVisible({ timeout: 35_000 })
    expect(Date.now() - sent).toBeGreaterThanOrEqual(29_900)
    await prompt.click()
    await expect(panel.locator('.agent-compose')).toContainText('已等候 30 秒')
    await panel.getByRole('button', { name: '改发给 Miraleaf AI' }).click()
    const confirm = page.getByRole('button', { name: '确认改发' })
    await expect(confirm).toBeVisible()
    await paper.takeRequest()
    await expect(confirm).toHaveCount(0)
    await expect(panel.locator('.co-card')).toContainText('处理中')
    await expect(panel.getByText(/已等候 30 秒/)).toHaveCount(0)
    expect(model.requests.length).toBe(0)
  })
})

test('old waiting requests can stay in the queue without sending, and handoffs never switch automatically', async ({ page }) => {
  await withProject(page, 'en', async ({ app, user, project, model, url }) => {
    const original = app.requests.add(project, user, { kind: 'message', text: 'Check the axis.' })
    app.requests.add(project, user, { kind: 'message', text: 'Second opinion', options: { handoff: original.id } })
    app.sql.run('UPDATE agent_requests SET created=?', new Date(Date.now() - 60_000).toISOString())
    await page.goto(url)
    await page.locator('[data-tool=agent]').click()
    const panel = page.locator('.agent-panel')
    await expect(panel.locator('.agent-compose')).toContainText('Check the axis.')
    await panel.getByRole('button', { name: 'Keep waiting' }).click()
    await page.locator('[data-tool=comments]').click()
    await page.locator('[data-tool=agent]').click()
    await expect(panel.getByRole('button', { name: 'Keep waiting' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Switch to Miraleaf AI' })).toHaveCount(1)
    expect(app.requests.get(original.id).status).toBe('waiting')
    expect(model.requests.length).toBe(0)
  })
})

test('an offline assignment stays in place until the owner confirms transfer', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user, project, model, url }) => {
    const item = app.requests.add(project, user, {
      kind: 'message', text: '请检查英文图注。', options: { assignee: 'disconnected', recipient: 'Lagoon' },
    })
    model.queue({ final: '图注检查完成。' })
    await page.goto(url)
    await page.locator('[data-tool=agent]').click()
    const card = page.locator('.co-card')
    await expect(card).toContainText('目前没有助手')
    const transfer = card.getByRole('button', { name: '改发给 Miraleaf AI' })
    await transfer.click()
    await page.keyboard.press('Escape')
    expect(app.requests.get(item.id).status).toBe('waiting')
    expect(model.requests.length).toBe(0)
    await transfer.click()
    await page.getByRole('button', { name: '确认改发' }).click()
    await expect(page.locator('.agent-panel')).toContainText('图注检查完成。')
    await expect(card).toHaveCount(0)
    expect(model.requests.length).toBe(1)
  })
})

async function brokenDesktop(page) {
  await page.addInitScript(() => {
    localStorage.setItem('miraleaf.mode', 'source')
    window.calls = { builds: 0, issue: 'Undefined control sequence.' }
    window.miraleafDesktop = {
      info: async () => ({ tex: { found: true } }),
      pdfUrl: async () => null, stale: async () => [], apply: async () => true,
      compile: async () => {
        window.calls.builds++
        const message = window.calls.issue
        return { status: message ? 'partial' : 'success', durationMs: 80, pages: 1, log: '',
          issues: [{ level: message ? 'error' : 'warning', file: 'main.tex', line: 2, message: message || 'Minor warning' }] }
      },
    }
  })
}

test('compile fix only runs on click and leaves drafts intact, without rebuilding', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user, project, model, url }) => {
    await brokenDesktop(page)
    app.projects.addFile(project, user, 'main.tex', Buffer.from('\\documentclass{article}\n\\begin{document}\\textbff{Shore}\\end{document}'))
    const answer = '第 2 行的粗体命令多写了一个 f。请审阅提议后重新编译。'
    model.queue({ quiet: true, steps: [{ tool: 'propose_edit', input: {
      path: 'main.tex', rationale: 'Correct a command name.', edits: [{ old_text: '\\textbff', new_text: '\\textbf' }],
    } }], final: answer })
    await page.goto(url)
    const pane = page.locator('.issues')
    const fix = pane.getByRole('button', { name: '请 AI 提出修复' })
    const build = page.locator('.compile-button')
    await page.locator('[data-tool=agent]').click()
    const panel = page.locator('.agent-panel')
    await panel.locator('textarea').fill('还没写完的草稿')
    await expect(fix).toHaveCount(0)
    await build.click()
    await expect(fix).toBeEnabled()
    await expect(pane.locator('.issue.error')).toContainText('Undefined control sequence')
    await expect(pane.getByRole('checkbox')).toHaveCount(0)
    await page.locator('[data-tool=agent]').click()
    await pane.locator('.issues-head').click()
    expect(model.requests).toHaveLength(0)
    expect(app.agent.history(project, user)).toHaveLength(0)
    await fix.click()
    await expect(panel).toContainText(answer)
    await expect(panel.locator('textarea')).toHaveValue('还没写完的草稿')
    expect(app.projects.readText(project, 'main.tex').text).toContain('\\textbff')
    expect(app.proposals.list(project, { status: 'open' })).toHaveLength(1)
    expect(await page.evaluate(() => window.calls.builds)).toBe(1)
    await page.reload()
    await expect(fix).toBeEnabled()
    await build.click()
    await expect(pane.locator('.issue.error')).toBeVisible()
    await page.evaluate(() => { window.calls.issue = 'Missing $ inserted.' })
    const remote = await app.builds.request(project, user, 5000)
    expect(remote?.issues[0].message).toBe('Missing $ inserted.')
    await expect(pane).toContainText('Missing $ inserted.')
    await page.evaluate(() => { window.calls.issue = '' })
    await build.click()
    await expect(pane.locator('.build-status')).toHaveText('success')
    await expect(fix).toHaveCount(0)
    expect(model.requests).toHaveLength(2)
  })
})

test('compile fix without a model or listener explicitly queues one withdrawable request', async ({ page }) => {
  await withProject(page, 'en', async ({ app, project, user, model, url }) => {
    await brokenDesktop(page)
    await page.goto(url)
    await page.locator('.compile-button').click()
    const fix = page.getByRole('button', { name: 'Queue a fix for an external agent' })
    await expect(fix).toBeEnabled()
    expect(app.requests.open(project, user.id)).toHaveLength(0)
    await fix.click()
    const withdraw = page.locator('.agent-panel').getByRole('button', { name: 'Withdraw' })
    await expect(withdraw).toBeVisible()
    expect(app.requests.open(project, user.id)).toHaveLength(1)
    await withdraw.click()
    await expect(withdraw).toHaveCount(0)
    expect(app.requests.open(project, user.id)).toHaveLength(0)
    expect(model.requests).toHaveLength(0)
  }, 'off')
})

test('compile fix sends only on click to the selected MCP client, including on a narrow screen', async ({ page }) => {
  await withProject(page, 'en', async ({ app, project, user, model, url }) => {
    await brokenDesktop(page)
    const { csrf } = await (await page.request.get(app.base + '/api/me')).json()
    const { token, id } = await (await page.request.post(app.base + '/api/tokens', {
      headers: { 'x-csrf-token': csrf }, data: { name: 'Dune', projectId: project, scope: 'agent' },
    })).json()
    const paper = new Miraleaf({ url: app.base, token }).project()
    await paper.requests()
    await page.goto(url)
    await page.locator('[data-tool=agent]').click()
    await page.getByRole('combobox', { name: 'Assign to' }).selectOption(id)
    await page.locator('.compile-button').click()
    const pane = page.locator('.issues')
    const fix = pane.getByRole('button', { name: 'Ask AI for a fix' })
    await expect(fix).toBeEnabled()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(fix).toBeVisible()
    expect(await pane.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
    expect(app.requests.open(project, user.id)).toHaveLength(0)
    await fix.click()
    const panel = page.locator('.agent-panel')
    await expect(panel.locator('.co-card')).toContainText('Dune')
    const work = await paper.takeRequest()
    expect(work.diagnosis.errors[0].source.lines[1]).toContain('Tidal flats')
    await paper.finishRequest(work.requestId, { text: 'Check the spelling of the command first.' })
    await expect(panel).toContainText('Check the spelling')
    expect(model.requests).toHaveLength(0)
    expect(await page.evaluate(() => window.calls.builds)).toBe(1)
  })
})
