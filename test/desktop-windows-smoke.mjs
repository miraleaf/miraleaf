// npm run build && node test/desktop-windows-smoke.mjs [打包后的可执行文件]，需有图形环境。
// 使用临时服务和独立桌面配置。只模拟系统文件选择器，实际导入和渲染本地 PDF。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { _electron as electron } from 'playwright'
import { boot, client, textPdf, waitFor } from './helpers.mjs'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'miraleaf-windows-'))
const server = await boot()
const author = client(server.base)
const executablePath = process.argv[2] ?? createRequire(new URL('../desktop/package.json', import.meta.url))('electron')
const args = process.argv[2] ? [] : [path.resolve('desktop/main.mjs')]
const env = { ...process.env, MIRALEAF_SERVER: server.base, MIRALEAF_DESKTOP_DATA: path.join(root, 'profile') }
const errors = []
let app
async function newWindow(action) {
  const [page] = await Promise.all([app.waitForEvent('window', { timeout: 10000 }), action()])
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  return page
}
const menu = id => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id)
const modifiedClick = locator => locator.click({ modifiers: ['ControlOrMeta'] })
const resize = async (page, width) => {
  const window = await app.browserWindow(page)
  await window.evaluate((win, width) => win.setContentSize(width, 710), width)
  await page.waitForFunction(width => innerWidth === width, width)
  // 阅读器由 ResizeObserver 测量可用宽度，下一帧才会收起缩放工具。
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}
const checkHeader = async page => {
  const overflow = await page.locator('.topbar:visible, .reader-pdf .reader-head:visible').evaluate(bar => bar.scrollWidth - bar.clientWidth)
  assert.ok(overflow <= 1, 'header overflow: ' + overflow + 'px at ' + page.url())
}
try {
  const email = 'orchard@example.test', password = crypto.randomUUID()
  const user = await author.register(email, 'Orchard', password)
  await author.patch('/api/account/preferences', { uiLanguage: process.env.MIRALEAF_LANG || 'en' })
  const { data: { id } } = await author.post('/api/projects', { name: 'Evening fieldwork', template: 'blank' })
  const { data: { personal } } = await author.get('/api/library')
  const title = 'Amber leaves at dusk'
  const { data: { item } } = await author.post('/api/library/collections/' + personal + '/items', { kind: 'paper', title, date: '2025', authors: ['M. Orchard'] })
  const pdf = path.join(root, 'sample.pdf')
  await fs.writeFile(pdf, textPdf([['Autumn observations', 'Plot 17'], ['Plot 18', 'Amber leaves were observed at dusk.']]))
  await fs.mkdir(env.MIRALEAF_DESKTOP_DATA)
  await fs.mkdir(path.join(root, 'plots'))
  app = await electron.launch({ executablePath, args, env })
  const writer = await app.firstWindow()
  writer.setDefaultTimeout(12000)
  writer.on('pageerror', error => errors.push(error.message))
  await writer.locator('input[type=email]').waitFor()
  const dashboard = await newWindow(() => menu('new-window'))
  await dashboard.locator('input[type=email]').waitFor()
  await writer.locator('input[type=email]').fill(email)
  await writer.locator('input[type=password]').fill(password)
  await writer.locator('form button.primary').click()
  await dashboard.locator('.dashboard').waitFor()
  const menuLibrary = await newWindow(() => menu('library-window'))
  await menuLibrary.locator('.lib-title').first().waitFor()
  const tab = await newWindow(() => modifiedClick(menuLibrary.locator('.open-reader').first()))
  await tab.locator('.reader-empty').waitFor()
  assert.ok(await tab.evaluate(() => window.miraleafDesktop.multiWindow))
  await tab.close()
  await menuLibrary.close()
  // 同源的普通弹窗仍然不具备本地文件与编译能力。
  const plain = await newWindow(() => dashboard.evaluate(() => { window.open('/third-party-notices.txt', '_blank', 'noopener') }))
  assert.equal(await plain.evaluate(() => typeof window.miraleafDesktop), 'undefined')
  await plain.close()
  const project = await newWindow(() => modifiedClick(dashboard.locator('.project-link a')))
  await project.locator('button.compile-button').waitFor()
  await project.close()
  await writer.locator('a[href="/project/' + id + '"]').click()
  await writer.locator('.vx-page').first().waitFor()
  await writer.locator('[data-tool=agent]').click()
  await writer.locator('.compose-box textarea').fill('Keep this local draft')
  if (await writer.locator('.sheet-back').isVisible()) await writer.locator('.sheet-back').click()
  await app.evaluate(({ dialog }, { pdf, folder }) => {
    let granted = false
    dialog.showOpenDialog = async (parent, options) => {
      if (options.properties.includes('openFile')) return { filePaths: [pdf], canceled: false }
      if (granted) return { filePaths: [], canceled: true }
      granted = true
      return { filePaths: [folder], canceled: false }
    }
  }, { pdf, folder: path.join(root, 'plots') })
  const folders = page => page.evaluate(async ([id, user]) => {
    const result = await window.miraleafDesktop.writing.request(id, user, 'pick')
    return result.folders.map(folder => folder.name)
  }, [id, user.id])
  assert.deepEqual(await folders(writer), ['plots'])
  const peer = await newWindow(() => dashboard.locator('.actions .desktop-window-button').click())
  await peer.locator('.vx-page').first().waitFor()
  assert.deepEqual(await folders(peer), [])
  // 一个 agent 的编译请求会广播给同一账号下打开该项目的每个窗口。
  const reports = []
  for (const page of [writer, peer]) {
    await page.locator('.project-online').waitFor({ state: 'attached' })
    page.on('request', request => {
      if (request.url().endsWith('/' + id + '/builds')) reports.push(request.postDataJSON().requestId)
    })
  }
  const build = await author.post('/api/projects/' + id + '/build')
  assert.equal(build.status, 200)
  for (const page of [writer, peer]) await page.locator('button.compile-button:enabled').waitFor()
  assert.equal(reports.length, 1, 'one build report per request')
  if (build.data.status === 'success') {
    for (const page of [writer, peer]) {
      await page.locator('.pane-toolbar').getByRole('button', { name: 'PDF', exact: true }).click()
      await page.locator('.pdf-page canvas').first().waitFor()
    }
  }
  await peer.close()
  assert.deepEqual(await folders(writer), ['plots'])
  await dashboard.close()
  console.log('Shared login, independent writing sessions and one compile report passed:', build.data.status)

  const library = await newWindow(() => writer.locator('.project-bar .desktop-window-button').click())
  await library.locator('.lib-title').first().waitFor()
  assert.equal(await library.evaluate(() => window.opener), null)
  assert.equal(await library.evaluate(() => window.miraleafDesktop.multiWindow), true)
  await library.locator('.lib-title').first().click()
  const reader = await newWindow(() => library.locator('.library-detail-actions .desktop-window-button').click())
  assert.equal(new URL(reader.url()).pathname, '/library/read/' + item.id)
  await reader.locator('.reader-empty button').first().click()
  await reader.locator('.reader-raster canvas').first().waitFor()
  await reader.getByText('Autumn observations').first().waitFor()
  assert.equal(await library.locator('.library-title-input').inputValue(), title)
  assert.ok(await writer.evaluate(async key => (await window.miraleafDesktop.library.open(key)).url.startsWith('miraleaf-library://'), item.key))
  await reader.close()
  await library.close()
  assert.equal(new URL(writer.url()).pathname, '/project/' + id)
  if (!await writer.locator('.compose-box textarea').isVisible()) await writer.locator('[data-tool=agent]').click()
  assert.equal(await writer.locator('.compose-box textarea').inputValue(), 'Keep this local draft')
  if (await writer.locator('.sheet-back').isVisible()) await writer.locator('.sheet-back').click()
  await writer.locator('[data-tool=refs]').click()
  const entry = writer.locator('.refs-item').filter({ hasText: title })
  const paper = await newWindow(() => entry.locator('.desktop-window-button').click())
  await paper.getByText('Autumn observations').first().waitFor()
  await writer.bringToFront()
  await paper.evaluate(async collection => {
    const { csrf } = await (await fetch('/api/me')).json()
    const response = await fetch('/api/library/collections/' + collection + '/items', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ kind: 'paper', title: 'Moss on stone walls' }),
    })
    if (!response.ok) throw new Error('library insert failed: ' + response.status)
  }, personal)
  await writer.locator('.refs-title', { hasText: 'Moss on stone walls' }).waitFor()
  const projects = await newWindow(() => paper.locator('.reader-head .desktop-window-button').click())
  await projects.locator('.dashboard').waitFor()
  await projects.close()
  console.log('Project, library and PDF windows, surviving draft and live references passed')

  // 在不同窗口一边翻页一边写作，回读已保存的正文，同时确认阅读位置不变。
  if (await writer.locator('.sheet-back').isVisible()) await writer.locator('.sheet-back').click()
  else if (await writer.locator('[data-tool=refs][aria-pressed=true]').isVisible()) await writer.locator('[data-tool=refs]').click()
  await writer.locator('.pane-toolbar').getByRole('button', { name: /^(可视化|Visual)$/ }).click()
  const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
  const half = Math.min(840, Math.floor(area.width / 2))
  if (half >= 520) {
    for (const [i, page] of [writer, paper].entries()) {
      const win = await app.browserWindow(page)
      await win.evaluate((win, bounds) => win.setBounds(bounds), { x: area.x + i * half, y: area.y, width: half, height: Math.min(area.height, 850) })
    }
  }
  await paper.bringToFront()
  await paper.locator('.reader-pagination button').last().click()
  await paper.waitForFunction(() => document.querySelector('.page-number').value === '2')
  await writer.bringToFront()
  await writer.locator('.vx-page').getByText('Start writing here.', { exact: true }).first().click()
  await writer.keyboard.press('End')
  const sentence = 'Amber leaves were recorded in plot 18.'
  await writer.keyboard.type(' ' + sentence)
  const base = '/api/projects/' + id
  const file = (await author.get(base)).data.files.find(f => f.path === 'main.tex')
  await waitFor(async () => String((await author.get(base + '/files/' + file.id + '/raw')).data).includes(sentence), 10000)
  assert.equal(await paper.locator('.page-number').inputValue(), '2')
  assert.ok(await paper.getByText('Plot 18', { exact: true }).first().evaluate(el => {
    const { top, bottom } = el.getBoundingClientRect()
    return top >= el.closest('.reader-scroll').getBoundingClientRect().top && bottom <= innerHeight
  }))
  if (process.env.MIRALEAF_SHOTS) {
    await writer.screenshot({ path: path.join(process.env.MIRALEAF_SHOTS, 'writing.png'), scale: 'css' })
    await paper.screenshot({ path: path.join(process.env.MIRALEAF_SHOTS, 'reading.png'), scale: 'css' })
  }
  console.log('Visual edit saved with the reader still on page 2')

  for (const width of [1080, 900, 680, 520]) {
    for (const page of [writer, paper]) {
      await resize(page, width)
      await checkHeader(page)
      if (process.env.MIRALEAF_SHOTS) await page.screenshot({ path: path.join(process.env.MIRALEAF_SHOTS, (page === writer ? 'project-' : 'pdf-') + width + '.png'), scale: 'css' })
    }
  }
  await paper.locator('.reader-raster canvas').first().waitFor()
  const settings = await newWindow(() => paper.evaluate(() => window.miraleafDesktop.openSettings()))
  await settings.waitForFunction(() => document.querySelector('#server').value.startsWith('http'))
  await Promise.all([settings.waitForEvent('close'), settings.locator('#save').click()])
  assert.equal(new URL(paper.url()).pathname, '/library/read/' + item.id)
  assert.deepEqual(await folders(writer), ['plots'])
  await writer.close()
  await paper.locator('.reader-back').click()
  await paper.locator('.lib-title').first().waitFor()
  const extra = await newWindow(() => promisify(execFile)(executablePath, args, { env, timeout: 12000 }))
  await extra.locator('.dashboard').waitFor()
  await extra.locator('.account-trigger').click()
  await extra.locator('.sign-out').click()
  await paper.locator('input[type=email]').waitFor()
  assert.deepEqual(errors, [])
  console.log('Narrow windows, settings, closing first window, second launch and shared sign-out passed')
} catch (error) {
  for (const page of app?.windows() ?? []) {
    console.error(page.url(), (await page.locator('body').innerText({ timeout: 1200 }).catch(() => '')).slice(0, 330))
  }
  console.error(errors)
  throw error
} finally {
  await app?.close()
  await server.stop()
  await fs.rm(root, { recursive: true, force: true })
}
