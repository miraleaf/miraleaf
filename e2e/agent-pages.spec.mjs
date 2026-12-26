import { test, expect } from '@playwright/test'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { boot, localCompiler, textPdf } from '../test/helpers.mjs'
import { startMockLlm } from '../test/mock-llm.mjs'

const sample = (style, date = '', body = 'Wind directions at the inlet.') => [
  '\\documentclass[letterpaper]{article}', style, '\\title{The summer wind}', '\\author{Cloud Observatory}',
  date, '\\begin{document}', '\\maketitle', body, '\\end{document}',
].join('\n')
const conference = '\\usepackage[submission]{aaai2027}'
const inspect = (view, page) => ({ tool: 'inspect_page', input: { view, page } })

async function session(page, images, run) {
  const model = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-model', DEEPSEEK_BASE_URL: model.url,
    MIRALEAF_SNIPPETS: 'off', MIRALEAF_AI_PAGE_IMAGES: String(images) })
  try {
    const { user } = await (await page.request.post(app.base + '/api/auth/register', { data: {
      name: 'Wind', email: 'wind-study@example.test', password: 'summer-wind-493', uiLanguage: 'zh',
    } })).json()
    function create(text) {
      return app.projects.create(user, { name: 'Summer wind', files: [{ path: 'main.tex', type: 'text', text }] })
    }
    async function open(id) {
      await page.goto(app.base + '/project/' + id)
      await expect(page.locator('.vtitle h1')).toHaveText('The summer wind')
      if (!await page.locator('.agent-panel').isVisible()) await page.locator('[data-tool=agent]').click()
      await expect(page.locator('.agent-panel .compose-box textarea')).toBeVisible()
    }
    let turns = 0
    async function ask(steps) {
      const final = '检查结束 ' + (++turns)
      model.queue({ quiet: true, steps, final })
      const count = model.requests.length
      const box = page.locator('.agent-panel .compose-box textarea')
      await box.fill('请对照 Visual 和 PDF，检查页面上是否有日期。')
      await box.press('Enter')
      await expect(page.locator('.msg.assistant').last()).toContainText(final, { timeout: 30000 })
      const requests = model.requests.slice(count)
      expect(requests.length).toBe(steps.length + 1)
      return requests.slice(1).map(r => r.body.messages.at(-1).content[0])
    }
    await run({ app, user, create, open, ask, model })
  } finally { await app.stop(); await model.close() }
}

test('compare real Visual and shared PDF pages, including image tool results and stale output', async ({ page }, testInfo) => {
  await session(page, true, async ({ app, user, create, open, ask, model }) => {
    const source = sample(conference, '', 'Wind at the inlet.\n\n\\clearpage\n\nAnemometer readings.')
    const id = create(source)
    const pdf = textPdf([['A typeset title', 'An independent observation'], ['Second PDF page']])
    app.builds.sharePdf(id, user, pdf, { fingerprint: app.builds.fingerprint(id), pages: 2 })
    await open(id)
    await expect(page.locator('.vx-pages > .vx-page')).toHaveCount(2)
    await expect(page.locator('.vtitle .date')).toHaveCount(0)
    const results = await ask([inspect('visual'), inspect('pdf', 1), inspect('pdf', 3)])
    expect(model.requests[0].body.messages[0].content).toContain('active view: visual, visible page 1')
    const pages = []
    for (const result of results.slice(0, 2)) {
      expect(result.is_error, String(result.content).slice(0, 180)).toBe(false)
      const [text, image] = result.content
      expect(image?.source?.media_type).toBe('image/jpeg')
      const item = JSON.parse(text.text)
      const path = testInfo.outputPath(item.source + '.jpg')
      await writeFile(path, Buffer.from(image.source.data, 'base64'))
      await testInfo.attach(item.source, { path, contentType: 'image/jpeg' })
      pages.push(item)
    }
    expect(pages[0]).toMatchObject({ view: 'visual', source: 'visual', page: 1, imageAttached: true })
    expect(pages[0].content).toContain('Title date: not displayed')
    expect(pages[0].content).toContain('The summer wind')
    expect(pages[0].content).not.toMatch(/Anemometer|\\today|换图/)
    expect(pages[1]).toMatchObject({ view: 'pdf', source: 'shared', page: 1, freshness: 'current' })
    expect(pages[1].content).toContain('A typeset title')
    expect(pages[1].content).not.toContain('Second PDF page')
    expect(JSON.parse(results[2].content)).toMatchObject({ error: 'out_of_range', pages: 2 })
    await expect(page.locator('.tool-error').last()).toContainText('页码超出范围')
    await page.screenshot({ path: testInfo.outputPath('page-access.png') })
    expect(app.projects.readText(id, 'main.tex').text).toBe(source)
    expect(JSON.stringify(app.agent.history(id, user))).not.toMatch(/A typeset title|base64|windowId/)
    await page.getByRole('button', { name: 'PDF', exact: true }).click()
    await expect(page.locator('.pdf-page')).toHaveCount(2)
    await page.locator('.pdf-scroll').evaluate(el => el.scrollTop = el.scrollHeight)
    app.builds.sharePdf(id, user, pdf, { fingerprint: '0'.repeat(64), pages: 2 })
    const [second, other] = await ask([inspect('pdf'), inspect('visual', 2)])
    expect(JSON.stringify(model.requests.at(-3).body.messages)).not.toMatch(/A typeset title|image\/jpeg/)
    expect(JSON.parse(second.content[0].text)).toMatchObject({ source: 'shared', page: 2, freshness: 'stale' })
    expect(second.content[0].text).toContain('Second PDF page')
    expect(JSON.parse(other.content[0].text)).toMatchObject({ source: 'visual-preview', page: 2 })
    expect(other.content[0].text).toContain('Anemometer readings')
    await expect(page.locator('.pdf-page')).toHaveCount(2)
    await expect(page.locator('.visual-host')).toHaveCount(0)
  })
})

test('a real TeX build exposes the generated title date even when the source contains no date string', async ({ page }) => {
  const { compiler, tex, root } = await localCompiler()
  try {
    test.skip(!tex.found, 'Requires a local TeX installation')
    await session(page, false, async ({ app, user, create, open, ask }) => {
      // 固定 TeX 的日历，让测试不受跨时区和午夜换日影响。
      const source = sample('\\year=2031\\month=8\\day=16\\relax')
      const id = create(source)
      const manifest = app.builds.manifest(id)
      await compiler.apply(id, manifest, { 'main.tex': Buffer.from(source) })
      const result = await compiler.compile(id, { engine: manifest.engine, main: manifest.main })
      expect(result.status, result.log?.slice(-500)).toBe('success')
      app.builds.sharePdf(id, user, await readFile(compiler.pdfPath(id)), { fingerprint: manifest.fingerprint, pages: result.pages })
      await open(id)
      const [visual, pdf] = await ask([inspect('visual'), inspect('pdf')])
      expect(JSON.parse(visual.content).content).toContain('automatic \\today')
      expect(JSON.parse(pdf.content)).toMatchObject({ source: 'shared', page: 1, freshness: 'current' })
      expect(pdf.content).toContain('August 16, 2031')
      expect(source).not.toContain('August')
    })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('text-only model sees generated dates and a local desktop PDF while sharing is off', async ({ page }) => {
  await page.addInitScript(() => {
    window.miraleafDesktop = { info: async () => ({ platform: 'darwin' }), pdfUrl: async () => '/local-output.pdf' }
  })
  await page.route('**/local-output.pdf*', route => route.fulfill({ contentType: 'application/pdf',
    body: textPdf([['The desktop only result'], []]) }))
  await session(page, false, async ({ app, user, create, open, ask }) => {
    const id = create(sample(''))
    app.builds.setSharing(id, false)
    await open(id)
    const date = await page.locator('.vtitle .date').innerText()
    const [visual, pdf, blank] = await ask([inspect('visual', 1), inspect('pdf', 1), inspect('pdf', 2)])
    expect(JSON.parse(visual.content).content).toContain('automatic \\today — ' + date)
    expect(JSON.parse(pdf.content)).toMatchObject({ source: 'desktop', imageAttached: false, freshness: 'unknown' })
    expect(pdf.content).toContain('The desktop only result')
    expect(blank.content).toContain('No readable PDF text layer')
    expect(app.builds.sharedPdf(id)).toBeNull()
    expect(app.builds.latest(id, user.id)).toBeNull()
    await page.locator('.context-row button', { hasText: 'Visual / PDF' }).click()
    const [blocked] = await ask([inspect('visual')])
    expect(blocked.is_error).toBe(true)
    expect(blocked.content).toContain('No connected editor')
  })
})

test('article dates, clipped text, missing PDF and conference titles with CJK content', async ({ page }) => {
  await session(page, false, async ({ create, open, ask }) => {
    const id = create(sample('', '\\date{June 8}', 'START ' + 'Measure the summer wind. '.repeat(235) + ' END'))
    await open(id)
    await expect(page.locator('.vtitle .date')).toHaveText('June 8')
    await expect(page.locator('.vx-page').nth(1)).toBeAttached()
    const [first, second, missing] = await ask([inspect('visual', 1), inspect('visual', 2), inspect('pdf')])
    expect(first.content).toContain('START')
    expect(first.content).not.toContain(' END')
    expect(second.content).not.toContain('START')
    expect(JSON.parse(missing.content).error).toBe('unavailable')
    await open(create(sample('', '\\date{}')))
    await expect(page.locator('.vtitle .date')).toHaveCount(0)
    await open(create(sample(conference, '', '夏季海风的观测结果。')))
    await expect(page.locator('.vtitle .date')).toHaveCount(0)
    const source = page.getByRole('button', { name: '源码', exact: true })
    await source.click()
    const [preview] = await ask([inspect('visual')])
    expect(JSON.parse(preview.content)).toMatchObject({ source: 'visual-preview', page: 1 })
    expect(preview.content).toContain('Title date: not displayed')
    expect(preview.content).toContain('夏季海风')
    await expect(source).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.visual-host')).toHaveCount(0)
  })
})
