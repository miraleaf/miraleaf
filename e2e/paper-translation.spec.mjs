import { test as base, expect } from '@playwright/test'
import { boot, textPdf } from '../test/helpers.mjs'
import { startMockLlm } from '../test/mock-llm.mjs'

const test = base.extend({
  model: async ({}, use) => {
    const llm = await startMockLlm()
    llm.queue(reply)
    try { await use(llm) } finally { await llm.close() }
  },
  baseURL: async ({ model }, use) => {
    const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'local-model-test', DEEPSEEK_BASE_URL: model.url })
    try { await use(app.base) } finally { await app.stop() }
  },
})

const pairs = {
  'Shadows in a shallow basin': '浅盆中的阴影',
  'We moved the screen.': '我们移动了屏幕。',
  'The shadow grew.': '阴影变大了。',
  'We measured the projected area.': '我们测量了投影面积。',
  'The final exposure lasted twelve minutes.': '最后一次曝光持续了十二分钟。',
  'A second sample was blue.': '第二个样本呈蓝色。',
}
const pdf = textPdf([['We moved the screen. The shadow grew.', 'We measured the projected area.'],
  ['The final exposure lasted twelve minutes.']], ['BT /F1 18 Tf 72 760 Td (Shadows in a shallow basin) Tj ET\n0.32 0.46 0.66 rg 72 550 180 115 re f'])
function reply(request) {
  const { segments } = JSON.parse(request.messages[0].content)
  const translations = Object.fromEntries(Object.entries(segments).map(([id, text]) => [id, pairs[text] ?? '译文' + id]))
  return { final: JSON.stringify({ translations }) }
}

async function reader(page, uiLanguage = 'zh') {
  const register = await page.request.post('/api/auth/register', { data: {
    email: 'optical@example.test', name: 'Spectra', password: 'local-photon-reader', uiLanguage,
  } })
  const { csrf } = await register.json()
  const { personal } = await (await page.request.get('/api/library')).json()
  const entry = await page.request.post('/api/library/collections/' + personal + '/items', {
    headers: { 'x-csrf-token': csrf },
    data: { kind: 'paper', title: 'Shadows in a shallow basin', authors: ['Optical bench'], date: '2026' },
  })
  const { item } = await entry.json()
  await page.goto('/library')
  await page.locator('.open-reader').click()
  return '/api/library/items/' + item.id
}
async function attach(page, buffer = pdf) {
  await page.locator('.reader-main input[type=file]').setInputFiles({ name: 'optics.pdf', mimeType: 'application/pdf', buffer })
  await expect(page.locator('.reader-raster canvas').first()).toBeVisible()
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const original = page => page.locator('.selection-original')

test('中文阅读器原位显示译文，拖选跨句对照，重开复用译文且不更改 PDF', async ({ page, model }) => {
  const path = await reader(page)
  await attach(page)
  const sheet = page.locator('.reader-pdf-page').first()
  const first = sheet.locator('.textLayer span').filter({ hasText: 'moved' })
  const before = await first.boundingBox()
  await button(page, '全文翻译').click()
  await expect(page.locator('.translation-status')).toContainText('保存在本机')
  expect(model.requests).toHaveLength(2)
  const run = text => sheet.locator('.translated-block span').filter({ hasText: text })
  await expect(run('移动')).toBeInViewport()
  const start = await run('移动').boundingBox()
  const end = await run('阴影变大').boundingBox()
  expect(Math.abs(start.x - before.x)).toBeLessThan(2)
  expect(Math.abs(start.y - before.y)).toBeLessThan(5)
  await page.mouse.move(start.x + 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width - 2, end.y + end.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(original(page)).toContainText('We moved the screen. The shadow grew.')
  await expect(original(page)).not.toContainText('projected area')
  expect((await original(page).boundingBox()).y).toBeGreaterThan(end.y + end.height)
  expect(await page.evaluate(() => getSelection().toString())).not.toMatch(/screen/)
  await page.keyboard.press('Escape')
  await expect(original(page)).toHaveCount(0)
  await run('测量').dblclick()
  await expect(original(page)).toContainText('projected area.')
  await page.locator('.action-highlight').click()
  await expect.poll(async () => (await page.request.get(path + '/annotations')).json())
    .toMatchObject([{ page: 1, text: 'We measured the projected area.' }])
  await button(page, '查看原文').click()
  await expect(sheet.locator('.translated-block')).toHaveCount(0)
  await expect(first).toBeInViewport()
  await expect(sheet.locator('.reader-mark')).toBeVisible()
  await button(page, '查看译文').click()
  await expect(run('移动')).toBeVisible()
  await page.locator('.page-number').fill('2')
  await page.locator('.page-number').press('Enter')
  await expect(page.locator('.translated-block').filter({ hasText: '十二分钟' })).toBeInViewport()
  await button(page, '查看原文').click()
  await expect(page.locator('.page-number')).toHaveValue('2')
  await page.reload()
  await attach(page)
  await button(page, '查看译文').click()
  await expect(run('移动')).toBeVisible()
  expect(model.requests).toHaveLength(2)
  await page.reload()
  await attach(page, textPdf([['A second sample was blue.']]))
  await button(page, '全文翻译').click()
  await expect(run('蓝色')).toBeVisible()
  expect(model.requests).toHaveLength(3)
})

test('翻译失败保留完成的页，重新打开后继续，扫描页保持原样', async ({ page, model }) => {
  await reader(page)
  const mixed = textPdf([['We moved the screen.'], [], ['A second sample was blue.']])
  await attach(page, mixed)
  model.queue(request => JSON.parse(request.messages[0].content).page === 3 ? { final: 'incomplete' } : reply(request))
  await button(page, '全文翻译').click()
  await expect(page.locator('.translation-status')).toContainText('未能完成翻译')
  await expect(page.locator('.translated-block')).toHaveText('我们移动了屏幕。')
  await page.reload()
  await attach(page, mixed)
  model.queue(reply)
  await button(page, '查看译文').click()
  await button(page, '继续翻译').click()
  await expect(page.locator('.translation-status')).toContainText('1 页无可译文字')
  expect(model.requests.map(({ body }) => JSON.parse(body.messages[0].content).page)).toEqual([1, 3, 3])
  await page.reload()
  await attach(page, textPdf([[]], ['0.4 g 40 230 90 100 re f']))
  await button(page, '全文翻译').click()
  await expect(page.locator('.translation-status')).toContainText('带文字层的 PDF')
  expect(model.requests).toHaveLength(3)
})

test('暂停保留当前批次，窄窗和触摸板缩放不挤出工具栏', async ({ page, model }) => {
  await reader(page)
  await attach(page)
  let release
  const wait = new Promise(resolve => { release = resolve })
  await page.route('**/translate', async route => { await wait; await route.continue() })
  const firstRequest = page.waitForRequest('**/translate')
  await button(page, '全文翻译').click()
  await firstRequest
  try { await button(page, '暂停').click() } finally { release() }
  await expect(page.locator('.translation-status')).toContainText('已暂停')
  expect(model.requests).toHaveLength(1)
  await button(page, '继续翻译').click()
  await expect(page.locator('.translation-status')).toContainText('保存在本机')
  const translated = page.locator('.translated-block').first()
  const width = (await translated.boundingBox()).width
  await page.locator('.reader-scroll').evaluate(el => el.dispatchEvent(new WheelEvent('wheel', {
    bubbles: true, cancelable: true, ctrlKey: true, deltaY: -20, clientX: 220, clientY: 150,
  })))
  await expect.poll(async () => (await translated.boundingBox()).width).toBeGreaterThan(width)
  for (const w of [1490, 1270, 1060, 1000, 980, 885, 760, 545, 520, 420, 390, 381, 375, 320]) {
    await page.setViewportSize({ width: w, height: 780 })
    const fits = await page.locator('.reader-head').evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return el.scrollWidth - el.clientWidth
    })
    expect(fits, 'width ' + w).toBeLessThanOrEqual(0)
    await expect(button(page, '查看原文')).toBeInViewport()
  }
  expect(model.requests).toHaveLength(2)
})

test('英文界面保留原有阅读器', async ({ page, model }) => {
  await reader(page, 'en')
  await attach(page)
  await expect(page.locator('.reader-translate')).toHaveCount(0)
  expect(model.requests).toHaveLength(0)
})

test('同页分批失败后只重试缺失的句子，AI 关闭后也可以打开本机译文', async ({ page, model }) => {
  await reader(page)
  const dense = textPdf([Array.from({ length: 51 }, (_, i) => 'Sample ' + (i + 1) + '.')])
  await attach(page, dense)
  model.queue(request => model.requests.length === 2 ? { final: 'unfinished' } : reply(request))
  await button(page, '全文翻译').click()
  await expect(page.locator('.translation-status')).toContainText('未能完成翻译')
  await page.reload()
  await attach(page, dense)
  await button(page, '继续翻译').click()
  await expect(page.locator('.translation-status')).toContainText('保存在本机')
  expect(model.requests.map(({ body }) => Object.keys(JSON.parse(body.messages[0].content).segments).length)).toEqual([48, 3, 3])
  await page.route('**/api/config', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), ai: { ready: false } } })
  })
  await page.reload()
  await attach(page, dense)
  await button(page, '查看译文').click()
  await expect(page.locator('.translated-block')).toHaveCount(51)
  expect(await page.locator('.translated-block [data-original]').evaluateAll(nodes =>
    nodes.every(node => node.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(node).fontSize) > 5))).toBe(true)
  expect(model.requests).toHaveLength(3)
})

test('本机存储不可用时显示提示，当前阅读仍可切换原文', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }) })
  await reader(page)
  await attach(page)
  await button(page, '全文翻译').click()
  await expect(button(page, '查看原文')).toBeVisible()
  await expect(page.locator('.translation-status')).toContainText('仅本次可用')
  await expect(page.locator('.translation-status')).not.toContainText('已保存在本机')
  await button(page, '查看原文').click()
  await expect(page.locator('.translation-layer')).toHaveCount(0)
})

test('同一设备的共享文献集成员各自保存译文，跨段反向划选只显示所选原句', async ({ page, model, request }) => {
  const signup = await page.request.post('/api/auth/register', { data: {
    email: 'holder@example.test', name: 'Holder', password: 'violet-plate-test', uiLanguage: 'zh',
  } })
  const { csrf } = await signup.json()
  const headers = { 'x-csrf-token': csrf }
  const other = { email: 'remote@example.test', password: 'yellow-plate-test' }
  await request.post('/api/auth/register', { data: { ...other, name: 'Guest lab', uiLanguage: 'zh' } })
  const { id } = await (await page.request.post('/api/library/collections', { headers, data: { name: 'Color filters' } })).json()
  const collection = '/api/library/collections/' + id
  const { item } = await (await page.request.post(collection + '/items', {
    headers, data: { kind: 'paper', title: 'Measuring the colored sample' },
  })).json()
  await page.request.post(collection + '/members', { headers, data: { email: other.email, role: 'viewer' } })
  const url = '/library/read/' + item.id
  const sample = textPdf([['We moved the screen.', 'The shadow grew.', 'We measured the projected area.']])
  await page.goto(url)
  await attach(page, sample)
  await button(page, '全文翻译').click()
  await expect(page.locator('.translated-block')).toHaveCount(3)
  await page.locator('.translation-layer').evaluate(root => {
    const [a, b] = root.querySelectorAll('[data-original]')
    getSelection().setBaseAndExtent(b.firstChild, 3, a.firstChild, 2)
  })
  await expect(original(page)).toContainText('We moved the screen. The shadow grew.')
  await expect(original(page)).not.toContainText('projected area')
  await page.goto('about:blank')
  await page.request.post('/api/auth/logout', { headers })
  const login = await page.request.post('/api/auth/login', { data: other })
  const token = (await login.json()).csrf
  const accepted = await page.request.post('/api/library/invitations/' + id + '/accept', { headers: { 'x-csrf-token': token } })
  expect(accepted.ok()).toBeTruthy()
  await page.goto(url)
  await attach(page, sample)
  await expect(button(page, '全文翻译')).toBeEnabled()
  await expect(button(page, '查看译文')).toHaveCount(0)
  await button(page, '全文翻译').click()
  await expect(button(page, '查看原文')).toBeVisible()
  expect(model.requests).toHaveLength(2)
})

test('深色标签保留底色和白字，窄表头利用间隙，原文、数字和缓存保持不变', async ({ page, model }) => {
  await reader(page)
  const sample = textPdf([[]], [`
    0.12 0.24 0.48 rg 66 676 128 24 re f
    1 1 1 rg BT /F1 6 Tf 80 684 Td (Autumn) Tj ET
    0 0 0 rg BT /F1 10 Tf 72 625 Td (Std.) Tj 45 0 Td (Mean) Tj 49 0 Td (43.5) Tj ET
    BT /F1 10 Tf 72 583 Td (Table 1: Lamp output.) Tj ET`])
  model.queue(req => {
    const { segments } = JSON.parse(req.messages[0].content)
    const names = { 'Autumn': '秋季', 'Std.': '标准差', Mean: '均值' }
    return { final: JSON.stringify({ translations: Object.fromEntries(Object.entries(segments).map(([k, v]) => [k, names[v] ?? '表 1 灯光输出'])) }) }
  })
  await attach(page, sample)
  await button(page, '全文翻译').click()
  const text = t => page.locator('.translated-block span').filter({ hasText: t })
  await expect(text('秋季')).toHaveCSS('color', 'rgb(255, 255, 255)')
  await text('秋季').evaluate(el => getSelection().selectAllChildren(el))
  await expect(original(page)).toContainText('Autumn')
  await expect(original(page).locator('.selection-translation')).toHaveText('秋季')
  await expect(original(page).locator('.selection-translation')).toHaveCSS('font-size', '16px')
  await page.keyboard.press('Escape')
  const metrics = await text('标准差').evaluate(el => ({
    size: parseFloat(getComputedStyle(el).fontSize), width: el.parentElement.parentElement.style.width,
  }))
  expect(metrics.size).toBeGreaterThanOrEqual(9)
  expect(parseFloat(metrics.width)).toBeGreaterThan(26)
  const actual = await page.locator('.translation-background canvas').evaluate(canvas => {
    const pixel = (x, y) => [...canvas.getContext('2d').getImageData(x * canvas.width / 612, y * canvas.height / 792, 1, 1).data]
    return [pixel(90, 105), pixel(171, 162)]
  })
  expect(actual[0][2]).toBeGreaterThan(115)
  expect(actual[0][0]).toBeLessThan(40)
  expect(actual[0][3]).toBe(255)
  expect(actual[1][3]).toBe(0)
  await button(page, '查看原文').click()
  await expect(page.locator('.translation-background')).toHaveCount(0)
  await button(page, '查看译文').click()
  await expect(text('秋季')).toHaveCSS('color', 'rgb(255, 255, 255)')
  expect(model.requests).toHaveLength(1)
})

test('正文在原段落内重排，缩放和切换保留断行及跨句选区的英文定位', async ({ page, model }) => {
  await reader(page)
  const sample = textPdf([['The beam passed through a thin pane of glass.',
    'We moved the glass toward the light source.', 'A pale shadow became visible.']])
  await attach(page, sample)
  model.queue(req => {
    const { segments } = JSON.parse(req.messages[0].content)
    const answers = ['光束穿过一块薄玻璃。', '我们将玻璃缓缓移向光源。', '此时可以观察到一道浅色阴影。']
    return { final: JSON.stringify({ translations: Object.fromEntries(Object.keys(segments).map(k => [k, answers[k]])) }) }
  })
  await button(page, '全文翻译').click()
  const block = page.locator('.translated-prose')
  await expect(block).toHaveCount(1)
  await expect(block).toHaveCSS('text-align', 'justify')
  const measure = () => block.evaluate(el => {
    const box = el.firstElementChild
    return {
      frame: [el.style.left, el.style.top, el.style.width, el.style.height],
      lines: Math.round(box.offsetHeight / parseFloat(getComputedStyle(box).lineHeight)),
      fits: box.scrollWidth <= box.clientWidth + 1 && box.offsetHeight <= el.clientHeight + 1,
    }
  })
  const first = await measure()
  expect(first.lines).toBeGreaterThan(1)
  expect(first.fits).toBeTruthy()
  await block.evaluate(el => {
    const [a,b] = el.querySelectorAll('[data-original]')
    getSelection().setBaseAndExtent(b.firstChild, 4, a.firstChild, 2)
  })
  await expect(original(page)).toContainText('The beam passed through a thin pane of glass. We moved the glass toward the light source.')
  await expect(original(page)).not.toContainText('pale shadow')
  await page.keyboard.press('Escape')
  await button(page, '查看原文').click()
  await page.setViewportSize({ width: 820, height: 790 })
  await button(page, '查看译文').click()
  await expect(block).toBeVisible()
  expect(await measure()).toEqual(first)
  expect(model.requests).toHaveLength(1)
})
