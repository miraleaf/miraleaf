import { test, expect } from '@playwright/test'
import { boot, textPdf } from '../test/helpers.mjs'

test.use({
  viewport: { width: 1192, height: 737 },
  baseURL: async ({}, use) => {
    const app = await boot()
    try { await use(app.base) } finally { await app.stop() }
  },
})

test.beforeEach(async ({ page }) => {
  const user = await page.request.post('/api/auth/register', { data: {
    name: 'Estuary lab', email: 'tides@example.test', password: 'local-sandbar-test', uiLanguage: 'en',
  } })
  expect(user.ok()).toBeTruthy()
  const { csrf } = await user.json()
  const { personal } = await (await page.request.get('/api/library')).json()
  const entry = await page.request.post(`/api/library/collections/${personal}/items`, {
    headers: { 'x-csrf-token': csrf },
    data: { kind: 'paper', title: 'Mapping narrow channels on a tidal flat', date: '2026',
      abstract: 'Sand ridges were surveyed at low tide.', authors: ['Amber Delta'], url: 'https://example.test/tidal-flat' },
  })
  expect(entry.ok()).toBeTruthy()
  await page.goto('/library')
})

test('opening details in a long list keeps the selected row visible without adding a preview below the fold', async ({ page }) => {
  const entries = Array.from({ length: 25 }, (_, i) =>
    `@article{channel${i},title={Changes in the width of intertidal channels between consecutive spring tide surveys in sampling area ${i}},abstract={Shore profiles for area ${i}.},year={2025}}`)
  const { csrf } = await (await page.request.get('/api/me')).json()
  const imported = await page.request.post('/api/sdk/tools/library_import_references', {
    headers: { 'x-csrf-token': csrf }, data: { filename: 'shore.bib', text: entries.join('\n') },
  })
  expect(imported.ok()).toBeTruthy()
  const rows = page.locator('.lib-row[data-id]')
  await expect(rows).toHaveCount(26)
  const header = page.locator('.lib-head')
  const table = page.locator('.lib-table')
  const top = (await header.boundingBox()).y
  expect(top).toBeLessThanOrEqual(94)
  expect(await table.evaluate(node => node.getBoundingClientRect().bottom)).toBe(page.viewportSize().height)
  await rows.last().locator('.lib-title').click()
  await expect(page.locator('.lib-row.active')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.library-abstract article')).toBeHidden()
  await expect(page.locator('.library-detail-actions')).toBeInViewport({ ratio: 1 })
  expect(await table.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  expect((await header.boundingBox()).y).toBe(top)
  await page.keyboard.press('ArrowUp')
  await expect(rows.nth(24)).toHaveClass(/active/)
  await expect(rows.nth(24)).toBeInViewport({ ratio: 1 })
  await page.locator('.library-back').click()
  const anchor = rows.nth(24)
  await expect(anchor).toBeInViewport({ ratio: 1 })
  const position = (await anchor.boundingBox()).y
  await anchor.locator('.open-reader').click()
  await page.locator('.reader-back').click()
  await expect(rows).toHaveCount(26)
  await expect.poll(async () => (await anchor.boundingBox()).y).toBeCloseTo(position, 0)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

test('a short library uses the free space for the abstract and keeps reading and saving in reach', async ({ page }) => {
  const list = page.locator('.lib-table')
  const sidebar = page.locator('.library-side')
  await page.locator('.lib-title').click()
  const details = page.locator('.library-detail')
  const header = await page.locator('.app-header').boundingBox()
  expect((await details.boundingBox()).y).toBeCloseTo(header.height, 0)
  await expect(details.getByRole('button', { name: 'Read', exact: true })).toBeInViewport({ ratio: 1 })
  await expect(details.locator('.library-save')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.library-abstract article')).toBeInViewport()
  const width = (await list.boundingBox()).width
  await page.locator('.library-heading button').click()
  await expect(sidebar).toBeHidden()
  expect((await list.boundingBox()).width).toBeGreaterThan(width + 150)
  await details.locator('.library-cite-disclosure > summary').click()
  await details.locator('.lib-source summary').click()
  await expect(details.locator('.lib-entry')).toContainText('Mapping narrow channels')
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.locator('.library-back').click()
  await expect(page.locator('.library-side-toggle')).toBeVisible()
  expect((await page.locator('.lib-head').boundingBox()).y).toBeLessThanOrEqual(100)
  expect(await list.evaluate(node => node.getBoundingClientRect().bottom)).toBe(812)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

test('zoom stays over the same PDF text, leaves scrolling alone and restores automatic sizing', async ({ page }) => {
  await page.locator('.open-reader').click()
  const pdf = textPdf([['The first inlet'], ['The second inlet'], ['Salt marsh samples'], ['Tidal channels']])
  await page.locator('.reader-main input[type=file]').setInputFiles({ name: 'inlets.pdf', mimeType: 'application/pdf', buffer: pdf })
  const number = page.locator('.page-number')
  await number.fill('3')
  await number.press('Enter')
  const root = page.locator('.reader-scroll')
  const sheet = root.locator('[data-page="3"]')
  const text = sheet.locator('.textLayer span').filter({ hasText: 'Salt marsh' })
  await expect(text).toBeInViewport()
  const word = await text.boundingBox()
  const at = { clientX: Math.round(word.x + 10), clientY: Math.round(word.y + word.height / 2) }
  const initial = await sheet.boundingBox()
  const bitmap = () => sheet.locator('canvas').evaluate(canvas => canvas.width)
  const pixels = await bitmap()
  const wheel = options => root.evaluate((node, init) => node.dispatchEvent(new WheelEvent('wheel', {
    bubbles: true, cancelable: true, ...init,
  })), { ...at, ...options })
  expect(await wheel({ deltaY: 20 })).toBe(true)
  expect(await wheel({ ctrlKey: true, deltaY: -20 })).toBe(false)
  await expect.poll(bitmap).toBeGreaterThan(pixels)
  const enlarged = await sheet.boundingBox()
  const ratio = enlarged.width / initial.width
  expect(ratio).toBeGreaterThan(1.1)
  expect(Math.abs(enlarged.x + (at.clientX - initial.x) * ratio - at.clientX)).toBeLessThan(2)
  expect(Math.abs(enlarged.y + (at.clientY - initial.y) * ratio - at.clientY)).toBeLessThan(2)
  await expect(number).toHaveValue('3')
  await page.mouse.dblclick(at.clientX, at.clientY)
  await page.getByRole('button', { name: 'Highlight', exact: true }).click()
  await expect(sheet.locator('.reader-mark').first()).toBeInViewport()
  await page.locator('.zoom-value').click()
  await expect.poll(async () => (await sheet.boundingBox()).width).toBeCloseTo(initial.width, 0)
  await root.press('=')
  await expect.poll(async () => (await sheet.boundingBox()).width).toBeGreaterThan(initial.width)
  await root.press('0')
  await expect.poll(async () => (await sheet.boundingBox()).width).toBeCloseTo(initial.width, 0)
  const highlight = await sheet.locator('.reader-mark').first().boundingBox()
  expect(Math.abs(highlight.x - (await text.boundingBox()).x)).toBeLessThan(2)
  await expect(number).toHaveValue('3')

  // WebKit 的累计倍率和触屏的指距分别产生一次 1.5 倍缩放。
  for (const kind of ['gesture', 'touch']) {
    await root.evaluate((node, { kind, at }) => {
      const send = (type, props) => node.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props))
      if (kind === 'gesture') {
        send('gesturestart', { ...at, scale: 1 })
        send('gesturechange', { ...at, scale: 1.2 })
        send('gesturechange', { ...at, scale: 1.5 })
        send('gestureend', { ...at, scale: 1.5 })
      } else {
        const fingers = gap => [-gap, gap].map(dx => ({ ...at, clientX: at.clientX + dx }))
        send('touchstart', { touches: fingers(30) })
        send('touchmove', { touches: fingers(45) })
        send('touchend', { touches: [] })
      }
    }, { kind, at })
    await expect.poll(async () => (await sheet.boundingBox()).width / initial.width).toBeCloseTo(1.5, 2)
    await root.press('0')
    await expect.poll(async () => (await sheet.boundingBox()).width).toBeCloseTo(initial.width, 0)
  }
})

test('one toolbar leaves the height for the PDF and fits the current page after resizing', async ({ page }) => {
  await page.locator('.open-reader').click()
  const pdf = textPdf([['Lagoon'], ['Dunes'], ['Marsh']])
  await page.locator('.reader-main input[type=file]').setInputFiles({ name: 'coast.pdf', mimeType: 'application/pdf', buffer: pdf })
  const button = name => page.getByRole('button', { name, exact: true })
  const root = page.locator('.reader-scroll')
  await expect(page.locator('.app-header')).toBeHidden()
  await button('Next page').click()
  const sheet = root.locator('[data-page="2"]')
  await expect(sheet.locator('canvas')).toBeVisible()
  await button('Fit to page').click()
  for (const [width, height] of [[1260, 719], [930, 655], [375, 812], [320, 660]]) {
    await page.setViewportSize({ width, height })
    await expect(sheet).toBeInViewport({ ratio: 0.995 })
    await expect(button('Highlight')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.reader-toggle')).toBeInViewport({ ratio: 1 })
    expect((await root.boundingBox()).y).toBeLessThanOrEqual(48)
    expect(await page.locator('.reader-head').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    if (width > 900) {
      await expect.poll(async () => (await sheet.boundingBox()).height).toBeGreaterThan(height - 65)
    }
  }
})

test('the same pen handles repeated selections while a save is in flight, then Esc restores plain selection', async ({ page }) => {
  await page.locator('.open-reader').click()
  const pdf = textPdf([['Basin elevations', 'Channel length', 'Floodplain width', 'Survey date']])
  await page.locator('.reader-main input[type=file]').setInputFiles({ name: 'basin.pdf', mimeType: 'application/pdf', buffer: pdf })
  const button = name => page.getByRole('button', { name, exact: true })
  const line = text => page.locator('.textLayer span').filter({ hasText: text }).first()
  await expect(line('Basin')).toBeInViewport()
  const drag = async text => {
    const box = await line(text).boundingBox()
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + 1, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 1, y, { steps: 8 })
    await page.mouse.up()
  }
  await button('Highlight').click()
  await button('Highlight color').click()
  await button('Green').click()
  await expect(button('Highlight')).toHaveAttribute('aria-pressed', 'true')
  const path = '/api/library/items/' + new URL(page.url()).pathname.split('/').at(-1) + '/annotations'
  let release
  const wait = new Promise(resolve => { release = resolve })
  let held = false
  await page.route('**/annotations', async route => {
    if (!held && route.request().method() === 'POST') { held = true; await wait }
    await route.continue()
  })
  const saved = async () => (await page.request.get(path)).json()
  try {
    await drag('Basin')
    await expect.poll(() => held).toBe(true)
    await drag('Channel')
    await expect.poll(saved).toMatchObject([{ text: 'Channel length', color: 'green' }])
    await expect(page.locator('.reader-mark')).toHaveCount(2)
  } finally { release() }
  await expect.poll(saved).toMatchObject([{ text: 'Channel length', color: 'green' }, { text: 'Basin elevations', color: 'green' }])
  await page.keyboard.press('Escape')
  await expect(button('Select')).toHaveAttribute('aria-pressed', 'true')
  await drag('Floodplain')
  await expect(page.locator('.reader-popover')).toHaveCount(0)
  expect(await page.evaluate(() => String(getSelection()).trim())).toBe('Floodplain width')
  await page.mouse.click(10, 75)
  await button('Note').click()
  for (const text of ['Floodplain', 'Survey']) {
    await drag(text)
    const editor = page.getByRole('dialog')
    await expect(editor.locator('blockquote')).toContainText(text)
    await editor.locator('textarea').fill('Check ' + text)
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(editor).toBeHidden()
    await expect(button('Note')).toHaveAttribute('aria-pressed', 'true')
  }
  await expect.poll(saved).toHaveLength(4)
  await expect(page.locator('.reader-mark')).toHaveCount(4)
})

test('a desktop viewer can ask about two passages without seeing file or editing actions', async ({ page }) => {
  const id = await page.locator('.lib-row[data-id]').getAttribute('data-id')
  await page.addInitScript(() => {
    window.miraleafDesktop = { library: { open: async () => ({ url: location.origin + '/coast.pdf' }) } }
  })
  await page.route('**/coast.pdf', route => route.fulfill({ contentType: 'application/pdf', body: textPdf([['Estuary', 'Sandbar']]) }))
  await page.route('**/api/config', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), ai: { ready: true } } })
  })
  await page.route('**/api/library/items/' + id, async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), role: 'viewer' } })
  })
  let release
  const wait = new Promise(resolve => { release = resolve })
  await page.route('**/ask', async route => {
    const { passage } = route.request().postDataJSON()
    if (passage === 'Estuary') await wait
    await route.fulfill({ json: { answer: 'About ' + passage } })
  })
  await page.goto('/library/read/' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  await expect(page.locator('.textLayer span').first()).toBeInViewport()
  for (const name of ['Show in folder', 'Highlight', 'Note']) await expect(button(name)).toHaveCount(0)
  await button('Hide reading tools').click()
  await button('Explain with AI').click()
  try {
    for (const word of ['Estuary', 'Sandbar']) {
      await page.locator('.textLayer span').filter({ hasText: word }).dblclick()
      await expect(page.locator('.reader-turn').last()).toContainText(word)
    }
    await expect(page.locator('.reader-a')).toHaveText('About Sandbar')
  } finally { release() }
  await expect(page.locator('.reader-a')).toHaveText(['About Estuary', 'About Sandbar'])
  await expect(page.locator('.reader-mark')).toHaveCount(0)
})

test('double-click reads directly and returning restores an unsaved detail draft', async ({ page }) => {
  const row = page.locator('.lib-row[data-id]')
  const title = row.locator('.lib-title')
  await title.click()
  const detail = page.locator('.library-detail')
  const note = detail.locator('textarea[rows="4"]')
  await expect(detail.locator('.library-title-input')).toHaveValue('Mapping narrow channels on a tidal flat')
  await note.fill('A draft to keep during reading.')
  await title.dblclick()
  await expect(page).toHaveURL(/\/library\/read\//)
  await expect(page.locator('.reader-empty')).toBeVisible()
  await page.locator('.reader-back').click()
  await expect(note).toHaveValue('A draft to keep during reading.')
  await detail.locator('.library-back').click()
  await expect(detail).toHaveCount(0)
  await row.dblclick()
  await expect(page).toHaveURL(/\/library\/read\//)
})
