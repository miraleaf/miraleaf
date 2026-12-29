import { test, expect } from '@playwright/test'
import { boot, textPdf } from '../test/helpers.mjs'
import { startMockLlm } from '../test/mock-llm.mjs'

const reply = String.raw`**第 1 步：整理观测数据（图 1）**
先检查每个测点的记录。
- **采样间隔**为 $\Delta t$。
- **水位变化**用 \(h_i-h_{i-1}\) 表示。

**第 2 步：计算平均值**
1. 对各测点求和。
2. 除以有效样本数。
   - 缺测值不参与计算。

$$
\bar h = \frac{1}{n} \sum_{i=1}^{n} h_i
$$

> **注意**：单位保持一致。

| 变量 | 说明 |
| --- | --- |
| $n$ | 样本数 |

\[T = a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10} + a_{11} + a_{12}\]`
  + '\n\n`$x_i$`\n\n```tex\n**保留原文** $x_i$\n```'

async function verify(root) {
  await expect(root.locator('strong').first()).toHaveText('第 1 步：整理观测数据（图 1）')
  await expect(root.locator('ul > li')).toHaveCount(3)
  await expect(root.locator('ol > li')).toHaveCount(2)
  await expect(root.locator('ol ul li')).toHaveText('缺测值不参与计算。')
  await expect(root.locator('.katex-display')).toHaveCount(2)
  await expect(root.locator('.ai-inline-math .katex')).toHaveCount(3)
  await expect(root.locator('table th')).toHaveText(['变量', '说明'])
  await expect(root.locator('blockquote strong')).toHaveText('注意')
  await expect(root.locator('pre code')).toHaveText('**保留原文** $x_i$')
  await expect(root.locator('.katex-error')).toHaveCount(0)
  expect(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await root.locator('.katex-display').last().evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
}

test('format AI replies in writing, PDF questions and reloaded AI notes without changing the stored source', async ({ page }, testInfo) => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-model', DEEPSEEK_BASE_URL: llm.url })
  try {
    const signup = await page.request.post(app.base + '/api/auth/register', { data: {
      name: 'Lily Pond', email: 'watershed@example.test', password: 'fir-bay-example', uiLanguage: 'zh',
    } })
    const { csrf } = await signup.json()
    await page.goto(app.base)
    await page.getByRole('button', { name: '打开示例论文' }).click()
    await page.locator('[data-tool=agent]').click()
    llm.queue({ final: reply })
    await page.locator('.compose-box textarea').fill('如何计算各测点的平均水位？')
    await page.locator('.compose-box textarea').press('Enter')
    await verify(page.locator('.msg.assistant .ai-markdown').last())
    await page.locator('.agent-scroll').evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }))
    await page.locator('.agent-scroll').screenshot({ path: testInfo.outputPath('writing.png') })

    const { personal } = await (await page.request.get(app.base + '/api/library')).json()
    const record = await page.request.post(app.base + '/api/library/collections/' + personal + '/items', {
      headers: { 'x-csrf-token': csrf }, data: { kind: 'paper', title: '水位与采样间隔' },
    })
    const { item } = await record.json()
    await page.setViewportSize({ width: 1260, height: 760 })
    await page.goto(app.base + '/library/read/' + item.id)
    await page.locator('.reader-main input[type=file]').setInputFiles({
      name: 'water-level.pdf', mimeType: 'application/pdf', buffer: textPdf([['Sampling lake levels']]),
    })
    await expect(page.locator('.reader-pdf-page canvas')).toBeVisible()
    llm.queue({ final: reply })
    await page.locator('.reader-input textarea').fill('方法是怎么做的？一步步讲')
    await page.locator('.reader-input textarea').press('Enter')
    await verify(page.locator('.reader-a'))
    await page.locator('.reader-turns').evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }))
    await page.locator('.reader-side').screenshot({ path: testInfo.outputPath('reader.png') })
    await page.getByRole('button', { name: '存为标注' }).click()
    const notes = page.locator('.reader-tabs').getByRole('button', { name: /^标注/ })
    await expect(notes).toContainText('1')
    await page.reload()
    await notes.click()
    await verify(page.locator('.reader-note-note'))
    const [saved] = await (await page.request.get(app.base + '/api/library/items/' + item.id + '/annotations')).json()
    expect(saved.note).toBe('方法是怎么做的？一步步讲\n\n' + reply)
  } finally { await app.stop(); await llm.close() }
})

test('private reader history restores PDF links, finds a wrapped quote and flashes a figure without annotating', async ({ page }, testInfo) => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-model', DEEPSEEK_BASE_URL: llm.url })
  try {
    const { csrf } = await (await page.request.post(app.base + '/api/auth/register', { data: {
      name: 'Sparrow', email: 'sparrow@example.test', password: 'wetlands-sample', uiLanguage: 'zh',
    } })).json()
    const { personal } = await (await page.request.get(app.base + '/api/library')).json()
    const { item } = await (await page.request.post(app.base + '/api/library/collections/' + personal + '/items', {
      headers: { 'x-csrf-token': csrf }, data: { kind: 'paper', title: 'Sensor arrays for contact measurements' },
    })).json()
    const lines = n => Array(n).fill('')
    const pdf = textPdf([
      ['Sensor arrays for contact measurements', 'We compare the signals shown in Figure 2.'],
      ['Figure 20. Other signals'], ['Preliminary observations'], ['Calibration'],
      ['Signal processing', ...lines(34), 'We reduced noise by selecting the median of each', 'window of nine samples before calibration.', 'Afterwards we recorded the pressure.'],
      ['Pressure profile', ...lines(22), 'Figure 2. Pressure along the sensor array.', 'The output varies with position.'],
    ], { 5: 'q 0.93 0.96 1 rg 72 490 360 162 re f 0.23 0.31 0.68 RG 2 w 84 509 m 143 523 l 204 610 l 282 627 l 352 572 l 411 538 l S Q' })
    const open = () => page.locator('.reader-main input[type=file]').setInputFiles({ name: 'sensors.pdf', mimeType: 'application/pdf', buffer: pdf })
    await page.setViewportSize({ width: 1260, height: 760 })
    await page.goto(app.base + '/library/read/' + item.id)
    await open()
    await expect(page.locator('.reader-pdf-page canvas').first()).toBeVisible()
    const ask = async (question, answer) => {
      llm.queue({ final: answer })
      const input = page.locator('.reader-input textarea')
      await input.fill(question)
      await input.press('Enter')
      await expect(page.locator('.reader-a').last()).toContainText(answer.split('。')[0])
    }
    await ask('如何去除噪声？', '取连续九次采样的中位数。见 [p. 5](#page=5 "the median of each window of nine samples")。')
    await ask('压力分布是什么样的？', '曲线先升后降。见图 2。另见第 3 页和 [p. 4](#page=4 "a phrase that is absent")。')
    await page.reload()
    await expect(page.locator('.reader-a')).toHaveCount(2)
    await expect(page.locator('.reader-q')).toHaveText(['如何去除噪声？', '压力分布是什么样的？'])
    const cite = name => page.locator('.reader-a').getByRole('link', { name, exact: true }).click()
    await cite('p. 5')
    await expect(page.locator('.reader-pending')).toBeVisible()
    await open()
    const marks = page.locator('[data-page="5"] .reader-flash')
    await expect(marks).toHaveCount(2)
    await expect(marks.first()).toBeInViewport()
    const box = await marks.first().boundingBox()
    expect(box.x).toBeGreaterThan(240)
    await page.screenshot({ path: testInfo.outputPath('quote.png') })
    await cite('图 2')
    const figure = page.locator('[data-page="6"] .reader-flash.figure')
    await expect(figure).toBeInViewport()
    expect((await figure.boundingBox()).height).toBeGreaterThan(160)
    await expect(marks).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('figure.png') })
    await expect(page.locator('.reader-flash')).toHaveCount(0)
    await cite('第 3 页')
    await expect(page.locator('[data-page="3"] .reader-flash.page-only')).toBeVisible()
    await cite('p. 4')
    await expect(page.locator('.reader-citation-notice')).toContainText('未能精确定位')
    await cite('p. 5')
    await expect(marks).toHaveCount(2)
    expect(await (await page.request.get(app.base + '/api/library/items/' + item.id + '/annotations')).json()).toEqual([])
    await page.goto(app.base + '/library/read/' + item.id + '#page=6&figure=2')
    await expect(figure).toBeInViewport()
  } finally { await app.stop(); await llm.close() }
})
