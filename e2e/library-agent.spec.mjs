import { test, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { boot, textPdf } from '../test/helpers.mjs'

const question = '这里面的触觉采集和表征方式的区别是什么，成本和精细化程度如何？'
const samples = [
  ['柔性压力阵列的指尖接触测量', '压力阵列输出 16 × 16 的压力图，单个模组 80 元。'],
  ['用弹性薄膜和相机重建接触形变', '相机采集薄膜图像，提取位移场，图像为 320 × 240 像素。'],
  ['机械臂的运动规划与轨迹平滑', '不属于本次比较范围。'],
]
const answer = [
  '**采集与表征**', '', '| 论文 | 采集 | 表征 | 成本 |', '| --- | --- | --- | --- |',
  '| [1] | 压力阵列 | 压力图 | 80 元 / 模组 |', '| [2] | 薄膜与相机 | 位移场 | 未报告 |',
  '', '**精细度**', '- [1] 有 $16 \\times 16$ 个测点。', '- [2] 的图像为 $320 \\times 240$ 像素。',
  '', '像素数和测点数不能直接比较。两篇摘要都没有给出实际空间分辨率。见 [1, p. 2](#page=2&paper=1 "Pressure map")。',
].join('\n')

test('selected papers stay in sync and a real external MCP client answers the frozen selection', async ({ page }, testInfo) => {
  const app = await boot()
  const agent = new Client({ name: 'test-reader', version: '1' })
  try {
    const { csrf } = await (await page.request.post(app.base + '/api/auth/register', { data: {
      name: 'Tactile Lab', email: 'finger-lab@example.test', password: 'sample-research-pass', uiLanguage: 'zh', agentLanguage: 'zh',
    } })).json()
    const create = async (url, data) => {
      const res = await page.request.post(app.base + url, { headers: { 'x-csrf-token': csrf }, data })
      expect(res.ok()).toBeTruthy()
      return res.json()
    }
    const { personal } = await (await page.request.get(app.base + '/api/library')).json()
    const items = []
    for (const [title, abstract] of [...samples].reverse()) {
      const { item } = await create('/api/library/collections/' + personal + '/items', { kind: 'paper', title, abstract, date: '2025' })
      items.unshift(item)
    }
    const { token, id } = await create('/api/tokens', { scope: 'agent', name: 'Research Agent' })
    await page.setViewportSize({ width: 1320, height: 805 })
    await page.goto(app.base + '/library')
    const check = i => page.locator('.lib-row[data-id="' + items[i].id + '"] .lib-check')
    const open = page.getByRole('button', { name: '问 Agent', exact: true })
    await check(0).check()
    await open.click()
    const panel = page.locator('.lib-agent')
    const titles = panel.locator('.lib-agent-sources li')
    await expect(titles).toHaveCount(1)
    await check(1).check()
    await expect(titles).toContainText([items[0].title, items[1].title])
    await titles.last().getByRole('button').click()
    await expect(check(1)).not.toBeChecked()
    await check(1).check()
    await panel.getByRole('button', { name: '连接 Agent' }).click()
    await expect(page.locator('.connect-agent').getByRole('link', { name: '说明' })).toHaveAttribute('href', '/help/agents?lang=zh')
    await expect(page.locator('.connect-agent')).toContainText(app.base + '/api/sdk/mcp')
    await expect(page.locator('.connect-agent')).toContainText('library_list_requests')
    await page.locator('.connect-agent').getByRole('button', { name: 'Codex' }).click()
    await expect(page.locator('.connect-agent .connect-snippet pre').first()).toHaveText(`codex mcp add miraleaf --url ${app.base}/api/sdk/mcp`)
    await expect(page.locator('.connect-agent .codex-login summary')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel.getByRole('button', { name: '加入队列' })).toBeVisible()
    await agent.connect(new StreamableHTTPClientTransport(new URL(app.base + '/api/sdk/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }))
    const call = async (name, args = {}) => {
      const result = await agent.callTool({ name, arguments: args })
      expect(result.isError, result.content[0].text).toBeFalsy()
      return JSON.parse(result.content[0].text)
    }
    const waiting = call('library_list_requests', { wait: 12 })
    await panel.locator('select').selectOption(id)
    await panel.locator('textarea').fill(question)
    await panel.getByRole('button', { name: '发送', exact: true }).click()
    await expect(panel.getByText('等待 Agent 领取')).toBeVisible()
    await check(2).check()
    await check(0).uncheck()
    const [task] = (await waiting).requests
    expect(task.question).toBe(question)
    const request_id = task.requestId
    const work = await call('library_take_request', { request_id })
    expect(work.papers.map(paper => paper.id)).toEqual(items.slice(0, 2).map(item => item.id))
    expect(work.papers[1].abstract).toBe(samples[1][1])
    await call('library_reply_request', { request_id, text: '正在核对**采集方式**' })
    await expect(panel.locator('.lib-agent-turn strong').last()).toHaveText('采集方式')
    await call('library_finish_request', { request_id, text: answer })
    await expect(panel.locator('table tbody tr')).toHaveCount(2)
    await expect(panel.locator('.katex')).toHaveCount(2)
    expect(work.how).toContain('#page=3&paper=1')
    await panel.locator('textarea').fill('对比区域大小')
    await panel.getByRole('link', { name: '1, p. 2' }).click()
    await expect(page).toHaveURL(app.base + '/library/read/' + items[0].id + '#page=2')
    await page.locator('.reader-main input[type=file]').setInputFiles({
      name: 'pressure.pdf', mimeType: 'application/pdf', buffer: textPdf([['Introduction'], ['Pressure map']]),
    })
    await expect(page.locator('[data-page="2"] .reader-flash:not(.page-only)')).toBeInViewport()
    await page.locator('.reader-back').click()
    await expect(panel.locator('table')).toBeVisible()
    await expect(panel.locator('textarea')).toHaveValue('对比区域大小')
    await expect(check(0)).not.toBeChecked()
    await expect(check(2)).toBeChecked()
    await panel.locator('textarea').clear()
    await panel.getByRole('button', { name: '追问' }).click()
    await expect(check(0)).toBeChecked()
    await expect(check(2)).not.toBeChecked()
    await panel.locator('.lib-agent-prior button').click()
    await page.screenshot({ path: testInfo.outputPath('comparison.png') })
    await panel.getByRole('button', { name: '追问' }).click()
    await panel.locator('textarea').fill('哪些指标可以直接比较？')
    await panel.locator('textarea').press('Enter')
    const next = (await call('library_list_requests', { wait: 5 })).requests[0]
    expect((await call('library_take_request', { request_id: next.requestId })).previous.answer).toBe(answer)
    await panel.getByRole('button', { name: '撤回' }).click()
    await expect(panel.getByText('已撤回')).toBeVisible()
    await page.reload()
    await page.setViewportSize({ width: 375, height: 760 })
    await open.click()
    await expect(panel.locator('table')).toBeVisible()
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await panel.getByRole('button', { name: '追问' }).click()
    await expect(titles).toHaveCount(2)
    await panel.locator('textarea').fill('补充比较')
    await panel.getByRole('button', { name: '调整选择' }).click()
    await open.click()
    await expect(panel.locator('textarea')).toHaveValue('补充比较')
  } finally { await agent.close(); await app.stop() }
})
