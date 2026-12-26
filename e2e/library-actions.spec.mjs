import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { unzipSync } from 'fflate'
import { boot } from '../test/helpers.mjs'

test.use({
  viewport: { width: 1170, height: 738 },
  baseURL: async ({}, use) => {
    const app = await boot()
    try { await use(app.base) } finally { await app.stop() }
  },
})

async function setup(page, lang = 'en') {
  const register = await page.request.post('/api/auth/register', { data: {
    name: 'Prism lab', email: 'prism@example.test', password: 'local-test-crystal', uiLanguage: lang,
  } })
  const { csrf } = await register.json()
  const post = async (path, data) => {
    const response = await page.request.post(path, { headers: { 'x-csrf-token': csrf }, data })
    expect(response.ok()).toBeTruthy()
    return response.json()
  }
  const { id } = await post('/api/library/collections', { name: '棱镜 / Prism' })
  const url = '/api/library/collections/' + id
  const item = async data => (await post(url + '/items', data)).item
  const prism = await item({ kind: 'paper', title: 'Prism dispersion', authors: ['Blue Quartz'], date: '2026', venue: 'Optics notes' })
  const mirror = await item({ kind: 'paper', title: 'Mirror reflection', authors: ['Opal Green'], date: '2024', venue: 'Mirror notes' })
  const concept = await item({ kind: 'concept', title: 'Glass', conceptType: 'topic' })
  await post(url + '/links', { from: prism.id, to: concept.id, kind: 'about' })
  await page.goto('/library?c=' + id)
  await expect(page.locator('.lib-row[data-id]')).toHaveCount(2)
  return { prism, mirror, concept, post }
}

async function download(page, action, filename) {
  const [file] = await Promise.all([page.waitForEvent('download'), action()])
  expect(await file.failure()).toBeNull()
  expect(file.suggestedFilename()).toBe(filename)
  return readFile(await file.path())
}

const graphButton = page => page.getByRole('button', { name: /JSON-LD/ })
const row = (page, title) => page.locator('.lib-row[data-id]').filter({ hasText: title })
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
async function openCollectionActions(page) {
  const trigger = page.locator('.library-head .library-more')
  const panelId = await trigger.getAttribute('popovertarget')
  if (!await page.locator(`[id="${panelId}"]`).isVisible()) await trigger.click()
}


test('下载完整图谱、筛选列表和勾选项，不跳页或丢失未保存的笔记', async ({ page }) => {
  const { prism, mirror, concept } = await setup(page, 'zh')
  const original = page.url()
  const search = page.locator('.library-search input')
  const current = row(page, prism.title)
  const graph = graphButton(page)
  await current.locator('.lib-check').check()
  const selection = page.locator('.lib-bulk select[aria-label*="BibTeX"]')
  const list = page.locator('.library-export')
  const bib = async select => {
    if (select === list) await openCollectionActions(page)
    return (await download(page, () => select.selectOption('plain'), '棱镜 Prism.bib')).toString()
  }
  expect(await bib(list)).toContain(mirror.title)
  expect(await bib(selection)).not.toContain(mirror.title)
  await search.fill('dispersion')
  expect(await bib(list)).not.toContain(mirror.title)
  await current.locator('.lib-title').click()
  const note = page.locator('.library-detail textarea[rows="4"]')
  await note.fill('暂不保存的观察记录')
  await openCollectionActions(page)
  const doc = JSON.parse(await download(page, () => graph.click(), '棱镜 Prism.jsonld'))
  expect(doc['@graph']).toHaveLength(3)
  const glass = doc['@graph'].find(entry => entry.name === concept.title)
  expect(glass['@type']).toBe('DefinedTerm')
  expect(doc['@graph'].find(entry => entry.name === prism.title).about).toEqual([{ '@id': glass['@id'] }])
  await expect(page).toHaveURL(original)
  await expect(page.locator('.library-notice')).toContainText('3 项')
  await expect(current.locator('.lib-check')).toBeChecked()
  await expect(search).toHaveValue('dispersion')
  await expect(note).toHaveValue('暂不保存的观察记录')
  await page.locator('.library-back').click()
  await search.fill('no such record')
  await openCollectionActions(page)
  await expect(list).toBeDisabled()
  await expect(page.locator('.lib-bulk')).toHaveCount(0)
  await expect(graph).toBeEnabled()
  await search.press('Escape')
  await current.locator('.lib-title').click()
  await expect(note).toHaveValue('暂不保存的观察记录')
  // 图谱中的条目地址也应能回到对应文献集和详情。
  await page.goto(new URL(glass['@id']).pathname)
  await expect(page.locator('.library-title-input')).toHaveValue(concept.title)
  await page.locator('.library-back').click()
  await expect(page.locator('.library-head h1')).toHaveText('棱镜 / Prism')
})

test('cancel, reject invalid responses and retry a graph export without leaving the collection', async ({ page }) => {
  await setup(page)
  const original = page.url()
  const graph = graphButton(page)
  const downloads = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  const endpoint = '**/export.jsonld'
  let resume
  const gate = new Promise(resolve => { resume = resolve })
  await page.route(endpoint, async route => { await gate; await route.continue() }, { times: 1 })
  await openCollectionActions(page)
  await Promise.all([page.waitForRequest(endpoint), graph.click()])
  await button(page, 'Cancel export').click()
  await expect(graph).toBeEnabled()
  resume()
  for (const failure of [
    route => route.abort('internetdisconnected'),
    route => route.fulfill({ status: 503, json: { error: 'Temporary failure' } }),
    route => route.fulfill({ contentType: 'text/html', body: '<h1>Sign in</h1>' }),
  ]) {
    await page.route(endpoint, failure, { times: 1 })
    await graph.click()
    await expect(page.getByRole('alert')).toContainText('Graph export failed')
    await expect(graph).toBeEnabled()
    await expect(page).toHaveURL(original)
  }
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await openCollectionActions(page)
  const doc = JSON.parse(await download(page, () => graph.click(), '棱镜 Prism.jsonld'))
  expect(doc['@graph']).toHaveLength(3)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(downloads).toHaveLength(1)
  await expect(page).toHaveURL(original)
})

test('concepts support editing, tagging and copying, with no empty citation actions', async ({ page }) => {
  const { concept } = await setup(page)
  await button(page, 'Filter by type').click()
  await button(page, 'Concepts').click()
  const current = row(page, concept.title)
  await current.locator('.lib-check').check()
  const bulk = page.locator('.lib-bulk')
  await expect(bulk).not.toContainText(/BibTeX|Find published|project's/)
  await expect(page.locator('.library-export')).toHaveCount(0)
  await button(bulk, 'Tag').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('cancelled')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await button(bulk, 'Tag').click()
  await dialog.getByRole('textbox').fill('#lens')
  await page.route('**/api/library/items/*', route => route.fulfill({ status: 503, json: { error: 'Please retry' } }), { times: 1 })
  await button(dialog, 'Add').click()
  await expect(dialog.getByRole('alert')).toContainText('Please retry')
  await button(dialog, 'Add').click()
  await expect(current.locator('.chip')).toHaveText('lens')
  await current.locator('.lib-title').click()
  const detail = page.locator('.library-detail')
  await detail.locator('textarea[rows="4"]').fill('Check the angle.')
  await detail.locator('select').filter({ has: page.locator('option[value=method]') }).selectOption('method')
  await button(detail, 'Save').click()
  await expect(detail.locator('.library-save [role=status]')).toHaveText('Saved')
  const saved = await (await page.request.get('/api/library/items/' + concept.id)).json()
  expect(saved).toMatchObject({ conceptType: 'method', note: 'Check the angle.', tags: ['lens'] })
  await page.locator('.library-back').click()
  await bulk.getByLabel('Copy to').selectOption({ label: 'My library' })
  await expect(page.locator('.library-notice')).toContainText('1')
  await button(bulk, 'Delete').click()
  await button(dialog, 'Cancel').click()
  await expect(current).toHaveCount(1)
  await button(bulk, 'Delete').click()
  await button(dialog, 'Delete').click()
  await expect(current).toHaveCount(0)
  await page.locator('.library-collection').filter({ hasText: 'My library' }).click()
  await button(page, 'Filter by type').click()
  await button(page, 'Concepts').click()
  await expect(current.locator('.chip')).toHaveText('lens')
})

test('retry the paper map, add and remove a live edge, then return from the reader', async ({ page }) => {
  const { prism, mirror } = await setup(page)
  await page.route('**/relations', route => route.fulfill({ status: 503, json: { error: 'Map offline' } }), { times: 1 })
  await button(page, 'Paper map').click()
  await expect(page.locator('.library-body [role=alert]')).toContainText('Map offline')
  await button(page, 'Try again').click()
  const nodes = page.locator('.map-node')
  await expect(nodes).toHaveCount(2)
  await expect(page.getByRole('checkbox', { name: 'links' })).toBeDisabled()
  await nodes.filter({ hasText: prism.title }).locator('circle').click()
  const form = page.locator('.library-detail .library-section form')
  await form.locator('select').nth(1).selectOption(mirror.id)
  await form.locator('button').click()
  const edge = page.locator('.map-edge .map-links')
  await expect(edge).toHaveCount(1)
  await expect(page.getByRole('checkbox', { name: 'links' })).toBeEnabled()
  await edge.scrollIntoViewIfNeeded()
  const point = await edge.evaluate(path => {
    const { x, y } = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM())
    return { x, y }
  })
  await page.mouse.click(point.x, point.y)
  const evidence = page.locator('.paper-map-evidence')
  await expect(evidence).toContainText(mirror.title)
  await button(evidence, 'Close').click()
  await expect(evidence).not.toContainText(mirror.title)
  await page.locator('.library-relation').filter({ hasText: mirror.title }).locator('button').click()
  await expect(page.locator('.map-edge')).toHaveCount(0)
  await page.locator('.library-back').click()
  await button(page, 'List').click()
  const current = row(page, prism.title)
  await page.locator('.library-search input').fill('prism dispersion')
  await current.locator('.lib-check').check()
  await current.locator('.open-reader').click()
  await page.locator('.reader-back').click()
  await expect(current.locator('.lib-check')).toBeChecked()
  await expect(page.locator('.library-search input')).toHaveValue('prism dispersion')
})

test('empty collections, browser clipper, citation copy fallback and project bibliography', async ({ page }) => {
  const { prism, post } = await setup(page)
  const project = await post('/api/projects', { name: 'Optical bench', template: 'blank' })
  await page.locator('.lib-side-line').click()
  const dialog = page.getByRole('dialog')
  const archive = await download(page, () => dialog.locator('a[download]').click(), 'miraleaf-clipper.zip')
  expect(unzipSync(archive)['manifest.json']).toBeDefined()
  await page.keyboard.press('Escape')
  await row(page, prism.title).locator('.lib-title').click()
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await page.locator('.library-cite-disclosure > summary').click()
  const cite = page.locator('.lib-cite')
  await cite.locator('.lib-key').click()
  await expect(cite.locator('textarea')).toHaveValue(/^\\cite\{/)
  await button(cite, 'Close').click()
  let resumeImport
  const importGate = new Promise(resolve => { resumeImport = resolve })
  await page.route('**/bibliography/import', async route => { await importGate; await route.continue() }, { times: 1 })
  await Promise.all([page.waitForRequest('**/bibliography/import'), cite.locator('select.lib-project').selectOption(project.id)])
  await page.setViewportSize({ width: 375, height: 800 })
  await expect(dialog).toBeVisible()
  resumeImport()
  await expect(dialog.locator('.library-notice')).toContainText('references.bib')
  await page.locator('.library-back').click()
  await page.setViewportSize({ width: 1170, height: 738 })
  await button(page, 'New collection').click()
  await page.locator('.library-new input').fill('Empty shelf')
  await page.locator('.library-new input').press('Enter')
  await expect(page.locator('.library-head h1')).toHaveText('Empty shelf')
  await openCollectionActions(page)
  await expect(graphButton(page)).toBeDisabled()
  await expect(page.locator('.library-export')).toBeDisabled()
  await button(page.locator('.lib-none'), 'Add').click()
  await expect(page.locator('.library-add input')).toBeFocused()
  await openCollectionActions(page)
  await button(page.locator('.library-head'), 'Share').click()
  await expect(page.locator('.library-members')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await button(page.locator('.library-members'), 'Close').click()
  await expect(page.locator('.library-members')).toHaveCount(0)
  await page.setViewportSize({ width: 1170, height: 738 })
  await openCollectionActions(page)
  await button(page, 'Rename').click()
  await dialog.getByRole('textbox').fill('Spare shelf')
  await button(dialog, 'Save').click()
  await expect(page.locator('.library-head h1')).toHaveText('Spare shelf')
  await openCollectionActions(page)
  await button(page.locator('.library-head'), 'Delete').click()
  await button(dialog, 'Delete').click()
  await expect(page.locator('.library-head h1')).toHaveText('My library')
})

test('a slow batch preview can be dismissed without saving and a failed graph link has an exit', async ({ page }) => {
  await setup(page)
  const dialog = page.getByRole('dialog')
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('**/api/library/arxiv-batch', async route => { await pending; await route.fulfill({ json: [] }) })
  await openCollectionActions(page)
  await button(page, 'Batch collect').click()
  await dialog.locator('textarea').fill('2607.99981')
  try {
    await Promise.all([page.waitForRequest('**/api/library/arxiv-batch'), button(dialog, 'Preview folders').click()])
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  } finally { release() }
  await expect(page.locator('.lib-row[data-id]')).toHaveCount(2)
  await openCollectionActions(page)
  await button(page, 'Batch collect').click()
  await expect(dialog.locator('textarea')).toHaveValue('')
  await button(dialog, 'Close').click()
  await page.goto('/library/item/' + crypto.randomUUID())
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('link', { name: 'Back to list' }).click()
  await expect(page.locator('.library-head h1')).toHaveText('My library')
})

test('a migrated folder tree expands on desktop and keeps memberships on a phone', async ({ page }) => {
  const { post } = await setup(page, 'zh')
  const { collectionId } = await post('/api/sdk/tools/library_import_folder_tree', {
    source: 'field-notes-structure', name: '观测文献', expected: 2, folders: [
      { key: 'root', parent: null, name: '源文献库' },
      { key: 'field', parent: 'root', name: '岸边观测' },
      { key: 'winter', parent: 'field', name: '冬季采样' },
      { key: 'empty', parent: 'field', name: '留空的子文件夹' },
      { key: 'methods', parent: 'root', name: '校准方法' },
    ],
  })
  await post('/api/sdk/tools/library_import_records', { collection_id: collectionId, records: [
    { source_key: 'observations', source_added: '2023-04-19', title: 'Shore observations', authors: ['Amber Delta'], date: '2025-01-13', folders: ['winter', 'methods'] },
    { source_key: 'fieldguide', title: 'Field guide', folders: ['methods'] },
  ] })
  await page.goto('/library?c=' + collectionId)
  const sidebar = page.locator('.library-side')
  await expect(page.locator('.lib-row[data-id]')).toHaveCount(2)
  await expect(row(page, 'Shore observations').locator('.lib-added')).toHaveText('2023-04-19')
  await expect(row(page, 'Shore observations').locator('.lib-creator')).toHaveText('Amber Delta')
  await expect(button(sidebar, '冬季采样 1')).toHaveCount(0)
  await button(sidebar, '展开 岸边观测').click()
  await expect(button(sidebar, '留空的子文件夹 0')).toBeVisible()
  await button(sidebar, '冬季采样 1').click()
  await expect(page.locator('.lib-row[data-id]')).toHaveCount(1)
  await expect(row(page, 'Shore observations')).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.library-side-toggle').click()
  await expect(button(sidebar, '冬季采样 1')).toHaveAttribute('aria-pressed', 'true')
  await button(sidebar, '校准方法 2').click()
  await expect(page.locator('.lib-row[data-id]')).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
