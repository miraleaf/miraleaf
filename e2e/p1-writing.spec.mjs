import { test, expect } from '@playwright/test'
import { withProject } from './recovery-project.mjs'
import { subscriptionDraft } from '../shared/discovery.js'
import { client, textPdf } from '../test/helpers.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const shot = async (page, name) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ animations: 'disabled', path: process.env.SHOTS_DIR + '/' + name + '.png' })
}
const source = page => page.addInitScript(() => localStorage.setItem('miraleaf.mode', JSON.stringify('source')))
const addPaper = (app, user, title = 'Measuring coastal currents with blue buoys') => {
  const lib = app.services.library
  return lib.save(user, lib.personal(user.id), { title, authors: ['Tera Brook'], kind: 'paper', date: '2026', venue: 'Tide notes' }).item
}
const text = page => page.locator('.editor-host').evaluate(el => el.editorView.state.doc.toString())
async function cursor(page, line, column) {
  const editor = page.locator('.editor-host')
  await expect(editor).not.toHaveClass(/offline/)
  await editor.evaluate((el, { line, column }) => {
    const view = el.editorView
    view.dispatch({ selection: { anchor: view.state.doc.line(line).from + column }, scrollIntoView: true })
    view.focus()
  }, { line, column })
}
async function noOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
}

test('续写恢复本人的文件和光标，分别查看协作变化、我的建议与全部建议', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, project, user, url }) => {
    await source(page)
    const content = 'Observing the tide\nRain gauge\nCalm water'
    const fileId = app.projects.addFile(project, user, 'tides.tex', Buffer.from(content))
    const peer = client(app.base)
    const who = await peer.register('lake@interval.test')
    app.sql.run('INSERT INTO members (project_id,user_id,role) VALUES (?,?,?)', project, who.id, 'editor')
    const key = 'miraleaf.writing.' + user.id + '.' + project + '.'
    await page.addInitScript(({ project, fileId }) => {
      if (!localStorage.getItem('start')) {
        localStorage.setItem('miraleaf.open.' + project, JSON.stringify(fileId))
        localStorage.setItem('start', '1')
      }
    }, { project, fileId })
    await page.goto(url)
    await expect(page.locator('.cm-content')).toContainText('Rain gauge')
    await cursor(page, 2, 3)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key))?.column, key + 'place')).toBe(4)
    await expect.poll(() => page.evaluate(key => !!localStorage.getItem(key), key + 'changes')).toBe(true)
    await page.goto('about:blank')
    app.proposals.create(project, user, { fileId, proposed: content + '!', source: 'user' })
    app.proposals.create(project, who, { fileId, proposed: 'Near shore\n' + content })
    app.comments.add(project, who, { fileId, start: 0, end: 9, quote: 'Observing', content: 'Could we sample at noon?' })
    app.projects.addFile(project, who, 'waves.tex', Buffer.from('Waves'))
    app.projects.create(user, { name: 'Updated elsewhere', files: [{ path: 'main.tex', type: 'text', text: 'Other' }] })
    await page.goto(app.base)
    await expect(page.locator('.resume-paper')).toContainText('Seagrass')
    await expect(page.locator('.resume-activity')).toContainText('1 条新评论')
    await expect(page.locator('.resume-activity')).toContainText('2 条待审')
    await shot(page, 'p1-home')
    await page.evaluate(project => {
      localStorage.setItem('miraleaf.mode', JSON.stringify('visual'))
      localStorage.removeItem('miraleaf.open.' + project)
    }, project)
    await page.locator('.resume-paper button').click()
    await expect(page.locator('.editor-host')).toHaveAttribute('data-path', 'tides.tex')
    await expect.poll(() => page.locator('.editor-host').evaluate(el => el.editorView.state.selection.main.head)).toBe(content.indexOf('Rain') + 4)
    await page.getByRole('button', { name: /上次离开后/ }).click()
    await expect(page.locator('.writing-updates')).toContainText('waves.tex')
    await button(page, '我提出的 1 条').click()
    await expect(page.locator('.review-card')).toHaveCount(1)
    await shot(page, 'p1-review')
    await button(page, '查看全部').click()
    await expect(page.locator('.review-card')).toHaveCount(2)
    await page.locator('.write-mode button').last().click()
    await expect(page.locator('.suggest-bar')).toContainText('建议')
    await page.setViewportSize({ width: 390, height: 844 })
    await noOverflow(page)
    await shot(page, 'p1-mobile')
    await page.locator('.write-mode button').first().click()
    await expect(page.locator('.suggest-bar')).toHaveCount(0)
  })
})

test('创建时可选关联文献库，关联失败仍然打开已创建的唯一项目', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user }) => {
    const item = addPaper(app, user)
    await page.goto(app.base)
    for (const fail of [false, true]) {
      await button(page, '空白论文').click()
      const form = page.locator('.inline-form')
      await form.locator('input').fill(fail ? 'Transect data' : 'New tides')
      await expect(form.locator('select')).toHaveValue('')
      await form.locator('select').selectOption(item.collectionId)
      await expect(form).toContainText('项目成员可见')
      if (fail) await page.route('**/api/projects/*/library', route => route.request().method() === 'POST'
        ? route.fulfill({ status: 409, json: { error: 'Offline' } }) : route.continue())
      await form.locator('.primary').click()
      await expect(page.locator('.project-bar')).toBeVisible()
      const id = page.url().split('/').pop()
      if (fail) {
        await expect(page.getByRole('dialog')).toContainText('项目已创建，文献库关联未完成')
        expect(app.sql.get('SELECT count(*) n FROM projects').n).toBe(3)
      } else {
        expect(app.projects.listFiles(id).some(file => file.path.endsWith('.bib'))).toBe(false)
        expect(app.services.library.projectLibrary.sources(user, id, item.collectionId)[0].title).toContain('coastal currents')
        await page.locator('.project-bar button').first().click()
      }
    }
  })
})

test('阅读添加仅一篇、重复添加复用引用键，回到项目引用并预览订阅草稿', async ({ page }) => {
  await withProject(page, 'zh', async ({ app, user, project, url }) => {
    await source(page)
    const item = addPaper(app, user)
    addPaper(app, user, 'Listening for the morning bell')
    const id = app.projects.readText(project, 'main.tex').id
    const paper = '\\documentclass{article}\n\\title{Boundary sensors for tidal flats}\n\\begin{document}\nWetlands\n\\end{document}'
    app.projects.editText(project, user, id, paper, 'file.edit', {})
    await page.goto(url)
    await expect(page.locator('.cm-content')).toContainText('Wetlands')
    await cursor(page, 4, 8)
    await page.keyboard.press('Control+Shift+Space')
    const box = page.locator('.refs-search input')
    await expect(box).toBeFocused()
    expect(await text(page)).toBe(paper)
    await box.fill('coastal')
    await expect(page.locator('.refs-item')).toHaveCount(1)
    await button(page.locator('.refs-item'), '阅读').click()
    await page.setViewportSize({ width: 390, height: 844 })
    for (const repeat of [false, true]) {
      await button(page, '添加到写作项目').click()
      await expect(page.locator('.reader-project select')).toHaveValue(project)
      await noOverflow(page)
      if (!repeat) await shot(page, 'p1-reader')
      await button(page, '添加到参考文献').click()
      await expect(page.locator('.reader-project [role=status]')).toContainText(repeat ? '项目中已有' : '已添加到项目')
      if (!repeat) await button(page, '继续阅读').click()
    }
    expect(app.projects.readText(project, 'main.tex').text).toBe(paper)
    const bib = app.projects.readText(project, 'references.bib').text
    expect(bib.match(/coastal currents/g)).toHaveLength(1)
    expect(bib).not.toContain('morning bell')
    await page.setViewportSize({ width: 1440, height: 900 })
    await button(page, '回到项目引用').click()
    await expect(page.locator('.refs-item')).toHaveCount(1)
    await expect(page.locator('.refs-item.in')).toContainText(item.title)
    await expect(page.locator('.cm-content')).toContainText('Wetlands')
    await cursor(page, 4, 8)
    await button(page.locator('.refs-item'), '引用').click()
    await expect.poll(() => text(page)).toMatch(/Wetlands~\\cite\{/)
    await page.locator('.refs-topics').click()
    await expect(page.locator('.topic-dialog textarea')).toHaveValue('Boundary sensors for tidal flats')
    await page.locator('.topic-option').filter({ hasText: 'coastal currents' }).click()
    await shot(page, 'p1-topics')
    const posts = []
    page.on('request', r => { if (r.url().includes('/api/subscriptions') && r.method() === 'POST') posts.push(r.url()) })
    await button(page, '预览订阅草稿').click()
    await expect(page.locator('.subscriptions textarea').first()).toHaveValue(/coastal currents/)
    expect(page.url()).not.toContain('coastal')
    expect(posts).toEqual([])
  })
})

test('Visual 搜索后在原光标插入，协作者改过段落时等待重新选择', async ({ page }) => {
  await withProject(page, 'en', async ({ app, user, project, url }) => {
    const item = addPaper(app, user)
    const first = 'The tide is turning.'
    const id = app.projects.readText(project, 'main.tex').id
    const base = '\\documentclass{article}\n\\begin{document}\n' + first + '\n\\end{document}'
    app.projects.editText(project, user, id, base, 'file.edit', {})
    await page.goto(url)
    const block = page.locator('.vx-r[contenteditable=true]').filter({ hasText: 'The tide' }).first()
    const search = page.locator('.refs-search input')
    async function find() {
      await block.click()
      await block.evaluate(el => {
        const node = el.firstChild
        document.getSelection().collapse(node, 8)
      })
      await page.locator('.cite-search').click()
      await expect(search).toBeFocused()
      await search.fill('coastal')
      await expect(page.locator('.refs-item')).toContainText(item.title)
    }
    await find()
    const cite = button(page.locator('.refs-item'), 'Cite')
    await cite.click()
    const read = () => app.projects.readText(project, 'main.tex').text
    await expect.poll(read).toMatch(/The tide~\\cite\{[^}]+\} is turning\./)
    await expect(page.locator('.refs-item.in')).toBeVisible()
    await find()
    const updated = read().replace('turning.', 'turning quickly.')
    app.projects.editText(project, user, id, updated, 'file.edit', {})
    await expect(block).toContainText('quickly')
    await cite.click()
    await expect(page.locator('.vx-placing')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.vx-placing')).toHaveCount(0)
    expect(read()).toBe(updated)
    await noOverflow(page)
  })
})

test('跨天续写在可视化正文恢复原段落，移除上次编辑的文件后保留主文档', async ({ page }) => {
  await withProject(page, 'en', async ({ app, user, project, url }) => {
    const paper = ['\\documentclass{article}', '\\begin{document}',
      ...Array.from({length: 92}, (_, i) => 'Survey station ' + i + ' recorded the incoming tide at noon.\n'), '\\end{document}'].join('\n')
    const fileId = app.projects.readText(project, 'main.tex').id
    app.projects.editText(project, user, fileId, paper, 'file.edit', {})
    await page.goto(url)
    const target = page.locator('.vx-r').filter({ hasText: 'Survey station 70 ' }).first()
    await target.click()
    const key = 'miraleaf.writing.' + user.id + '.' + project + '.place'
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key))?.line, key)).toBeGreaterThan(135)
    await page.locator('.project-bar button').first().click()
    await page.locator('.resume-paper button').click()
    await expect(target).toBeInViewport()
    await page.locator('.project-bar button').first().click()
    const removed = app.projects.addFile(project, user, 'old.tex', Buffer.from('Retired'))
    await page.evaluate(({key, removed}) => localStorage.setItem(key, JSON.stringify({ mode:'source', fileId:removed, line:7, at:Date.now() })), {key, removed})
    app.projects.deleteFile(project, user, removed)
    await page.locator('.resume-paper button').click()
    await expect(page.locator('.notice-toast')).toContainText('removed')
    await expect(page.locator('.vx-page').first()).toBeVisible()
  })
})

test('窄屏 PDF 的入口可用，目标只列可写项目，失败可重试', async ({page}) => {
  await withProject(page, 'en', async ({app, user, project}) => {
    const item = addPaper(app, user)
    const guest = client(app.base)
    const owner = await guest.register('shore@interval.test')
    const other = app.projects.create(owner, { name: 'Monitoring', files: [{ path: 'main.tex', type: 'text', text: 'Temperatures' }] })
    app.sql.run('INSERT INTO members (project_id,user_id,role) VALUES (?,?,?)', other, user.id, 'viewer')
    await page.setViewportSize({width: 320, height: 660})
    await page.goto(app.base + '/library/read/' + item.id)
    await page.locator('.reader-main input[type=file]').setInputFiles({
      name: 'map.pdf', mimeType: 'application/pdf', buffer: textPdf([['Blue markers']]),
    })
    await expect(page.locator('.reader-pdf canvas').first()).toBeVisible()
    await page.locator('.reader-toggle').click()
    await button(page, 'Add to writing project').click()
    await expect(page.locator('.reader-project select option')).toHaveCount(1)
    await expect(page.locator('.reader-project select')).toHaveValue(project)
    await page.route('**/bibliography/import', route => route.abort(), {times: 1})
    await button(page, 'Add reference').click()
    await expect(page.locator('.reader-project [role=alert]')).toBeVisible()
    await button(page, 'Add reference').click()
    await expect(page.locator('.reader-project [role=status]')).toContainText('Added to project')
    await noOverflow(page)
  })
})

test('已有订阅时只将选定主题带入新草稿，取消后保留已有计划', async ({page}) => {
  await withProject(page, 'en', async ({app, user, project, url}) => {
    const {csrf} = await (await page.request.get(app.base + '/api/me')).json()
    const created = await page.request.post(app.base + '/api/subscriptions', {
      headers: { 'x-csrf-token': csrf },
      data: {...subscriptionDraft('en', 'UTC'), name:'Sampling', query:'gauges', enabled:false},
    })
    expect(created.ok()).toBeTruthy()
    const main = app.projects.readText(project, 'main.tex')
    app.projects.editText(project, user, main.id, '\\title{Saltwater flow}\n' + main.text, 'file.edit', {})
    await page.goto(url)
    await page.locator('.cite-search').click()
    await expect(page.locator('.refs-target')).toBeVisible()
    await page.locator('.refs-topics').click()
    await expect(page.locator('.topic-dialog textarea')).toHaveValue('Saltwater flow')
    await page.locator('.topic-dialog textarea').fill('Inlet depth')
    await button(page, 'Preview subscription draft').click()
    await expect(page.locator('dialog textarea').first()).toHaveValue(/Inlet depth/)
    await page.keyboard.press('Escape')
    await expect(page.locator('.flow-bar')).toBeVisible()
    const { feeds } = await (await page.request.get(app.base + '/api/subscriptions')).json()
    expect(feeds.map(f => f.config)).toMatchObject([{ name: 'Sampling', query: 'gauges', enabled: false }])
  })
})
