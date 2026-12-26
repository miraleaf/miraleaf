import { test, expect } from '@playwright/test'
import { boot, textPdf } from '../test/helpers.mjs'
import { startMockLlm } from '../test/mock-llm.mjs'

test.use({ viewport: { width: 1192, height: 737 } })

test('confirm the paper type before extraction and keep concepts separate from sources', async ({ page }) => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const register = await page.request.post(app.base + '/api/auth/register', { data: {
      name: 'Stone lab', email: 'ridges@example.test', password: 'local-ridge-test', uiLanguage: 'en',
    } })
    const { csrf } = await register.json()
    const library = async () => (await page.request.get(app.base + '/api/library')).json()
    const { personal } = await library()
    const quote = 'We review the PebbleNet model for counting grains on the river bed.'
    const saved = await page.request.post(app.base + '/api/library/collections/' + personal + '/items', {
      headers: { 'x-csrf-token': csrf },
      data: { title: 'A survey of river bed models', type: 'conference', kind: 'paper', abstract: quote },
    })
    const { item } = await saved.json()
    const record = async () => (await page.request.get(app.base + '/api/library/items/' + item.id)).json()
    await page.goto(app.base + '/library')
    const rows = page.locator('.lib-row[data-id]')
    const details = page.locator('.library-detail')
    const suggest = page.getByRole('button', { name: 'Find concepts and links with AI' })
    const dialog = page.locator('.research-type')
    const confirm = dialog.getByRole('button', { name: 'Confirm and extract' })
    const selectKind = async kind => {
      await page.locator('.library-type-trigger').click()
      await page.locator('.library-kinds [data-kind="' + kind + '"]').click()
    }
    await expect(page.locator('.library-view-actions .segmented button')).toHaveText(['List', 'Paper map'])
    await rows.first().click()
    await suggest.click()
    await expect(dialog.locator('[value="survey"]')).toBeChecked()
    await expect(dialog).toContainText('Metadata and abstract only')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(llm.requests).toHaveLength(0)
    expect((await record()).researchType).toBeUndefined()

    await suggest.click()
    llm.queue({ final: JSON.stringify({ aspects: {
      survey_methods: { summary: 'The authors review PebbleNet.', concepts: [{ type: 'model', name: 'PebbleNet' }], evidence: [{ quote }] },
    } }) })
    await confirm.click()
    await expect(page.locator('.library-suggest')).toContainText('Representative methods')
    await expect(page.locator('.library-suggest')).not.toContainText('Training data')
    expect(llm.requests).toHaveLength(1)
    expect((await record()).researchType).toBeUndefined()
    await page.getByRole('button', { name: 'Save selected' }).click()
    await expect(page.locator('.library-suggest')).toHaveCount(0)
    await expect(details.locator('.library-facet')).toContainText('The authors review PebbleNet.')
    expect(await record()).toMatchObject({ type: 'conference', researchType: 'survey' })
    expect((await library()).collections[0].items).toBe(1)
    await expect(rows).toHaveCount(1)
    await selectKind('concept')
    await expect(details).toHaveCount(0)
    await expect(rows.locator('.lib-title')).toHaveText(['PebbleNet'])
    await rows.click()
    await expect(details).toBeVisible()
    await expect(details.locator('input[type="url"], .library-type')).toHaveCount(0)
    await rows.locator('.lib-check').check()
    await selectKind('paper')
    await expect(page.locator('.lib-bulk')).toHaveCount(0)
    await expect(details).toHaveCount(0)
    await selectKind('')
    await expect(rows.locator('.lib-title')).toHaveText([item.title])
    await selectKind('concept')
    await page.locator('.lib-filters .lib-filter').first().click()
    await expect(page.locator('.library-kinds [data-kind=""]')).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(1)

    await rows.locator('.open-reader').click()
    const sentence = 'Our new test suite covers four rivers at different depths.'
    await page.locator('.reader-main input[type=file]').setInputFiles({
      name: 'rivers.pdf', mimeType: 'application/pdf', buffer: textPdf([[sentence]]),
    })
    await expect(page.locator('.textLayer')).toContainText('new test suite')
    await page.locator('.reader-tabs button').last().click()
    await expect(page.locator('.reader-notes')).toContainText('The authors review PebbleNet.')
    await suggest.click()
    await expect(dialog).toContainText('Using PDF text')
    await expect(dialog.locator('[value="survey"]')).toBeChecked()
    await dialog.locator('[value="benchmark"]').check()
    expect(llm.requests).toHaveLength(1)
    llm.queue({ final: JSON.stringify({ aspects: {
      benchmark_tasks: { summary: 'Four rivers are covered.', evidence: [{ page: 1, quote: sentence }] },
    } }) })
    await confirm.click()
    await expect(page.locator('.library-suggest')).toContainText('Tasks and coverage')
    expect(llm.requests.at(-1).body.messages[0].content).toContain(sentence)
    await page.getByRole('button', { name: 'Save selected' }).click()
    await expect(page.locator('.library-suggest')).toHaveCount(0)
    await expect(page.locator('.reader-notes .library-facet')).toHaveCount(1)
    await expect(page.locator('.reader-notes .library-evidence button')).toHaveText('p. 1')
    const result = await record()
    expect(result.researchType).toBe('benchmark')
    expect(result.facets.benchmark_tasks.evidence[0].verified).toBe(true)
    expect(result.facets.survey_methods).toBeDefined()

    // 手机窄屏下的详情本身也是对话框。选择本地文件不应越过确认，也不应覆盖手动选择。
    const ambiguous = await page.request.post(app.base + '/api/library/collections/' + personal + '/items', {
      headers: { 'x-csrf-token': csrf }, data: { title: 'Counting stones', kind: 'paper' },
    })
    expect(ambiguous.ok()).toBeTruthy()
    await page.setViewportSize({ width: 390, height: 740 })
    await page.goto(app.base + '/library')
    await page.getByRole('button', { name: 'Counting stones', exact: true }).click()
    await suggest.click()
    await expect(confirm).toBeDisabled()
    await dialog.locator('[value="other"]').check()
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'stones.pdf', mimeType: 'application/pdf', buffer: textPdf([['We present a model for counting stones.']]),
    })
    await expect(dialog).toContainText('Using PDF text')
    await expect(dialog.locator('[value="other"]')).toBeChecked()
    await expect(confirm).toBeEnabled()
    await expect(confirm).toBeInViewport()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(details).toBeVisible()
    expect(llm.requests).toHaveLength(2)
  } finally {
    await app.stop()
    await llm.close()
  }
})
