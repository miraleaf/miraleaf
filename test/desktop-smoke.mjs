// npm run build, then node test/desktop-smoke.mjs [packaged-executable].
// Without an argument, install desktop dependencies first. Requires a display, latexmk and local TeX.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright'
import { boot, client, waitFor } from './helpers.mjs'

const executablePath = process.argv[2] ?? createRequire(new URL('../desktop/package.json', import.meta.url))('electron')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-desktop-'))
const local = await boot()
let app, page
const errors = []
try {
  const author = client(local.base)
  const peer = client(local.base)
  const email = 'flight@example.org'
  const password = crypto.randomUUID()
  await author.register(email, 'Flight', password)
  await peer.register('review@example.org', 'Review')
  const create = async (owner, reader, name, role) => {
    const { data: { id } } = await owner.post('/api/projects', { name, template: 'paper' })
    const route = '/api/projects/' + id
    await owner.call('PATCH', route, { sharePdf: true })
    const { data: { token } } = await owner.post(route + '/invites', { role })
    assert.equal((await reader.post('/api/invites/' + token + '/accept')).status, 200)
    return id
  }
  const project = await create(author, peer, 'Flight notebook', 'editor')
  const readonly = await create(peer, author, 'Review copy', 'viewer')
  async function launch() {
    app = await electron.launch({
      executablePath, args: process.argv[2] ? [] : [path.resolve('desktop/main.mjs')],
      env: { ...process.env, MIRALEAF_SERVER: local.base, MIRALEAF_DESKTOP_DATA: dir },
      timeout: 45000,
    })
    page = await app.firstWindow({ timeout: 30000 })
    page.setDefaultTimeout(25000)
    page.on('pageerror', error => errors.push(error.message))
    await page.waitForLoadState('domcontentloaded')
    assert.equal(new URL(page.url()).origin, local.base)
    const info = await page.evaluate(() => window.miraleafDesktop.info())
    console.log(info.platform, info.version, 'TeX', info.tex.found, 'latexmk', info.tex.latexmk, 'SyncTeX', info.tex.synctex)
    assert.ok(info.tex.found && info.tex.latexmk)
  }
  await launch()
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.locator('form button.primary').click()
  await page.locator('.dashboard').waitFor()
  console.log('fresh profile login passed')

  async function compile(id) {
    await page.locator('a[href="/project/' + id + '"]').click()
    await page.locator('button.compile-button').waitFor()
    assert.equal(await page.locator('.project-title').isDisabled(), id === readonly)
    await page.locator('button.compile-button').click()
    const report = await waitFor(async () => {
      const { data } = await author.get('/api/projects/' + id + '/build')
      return data?.status && data.status !== 'running' && data
    }, 120000, 350)
    assert.equal(report.status, 'success', JSON.stringify(report.issues?.slice(0, 3)))
    assert.equal(report.pages, 2)
    await page.locator('.pane-toolbar').getByRole('button', { name: 'PDF', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('.pdf-page canvas').length === 2)
    await page.waitForFunction(() => {
      const canvas = document.querySelector('.pdf-page canvas')
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let ink = 0
      for (let i = 0; i < data.length; i += 16) if (data[i] < 128 && data[i+3] > 200 && ++ink > 100) return true
      return false
    })
    console.log('two-page PDF rendered', id === readonly ? 'read-only' : 'owner')
    if (process.env.MIRALEAF_SHOTS) await page.screenshot({ path: path.join(process.env.MIRALEAF_SHOTS, id === readonly ? 'viewer.png' : 'author.png') })
  }
  await compile(project)
  const shared = await waitFor(async () => {
    const res = await peer.get('/api/projects/' + project + '/pdf')
    return res.status === 200 && res.data
  }, 30000, 250)
  assert.equal(shared.subarray(0, 5).toString(), '%PDF-')
  console.log('peer received shared PDF')
  await app.close()
  app = null
  await launch()
  await page.locator('.dashboard').waitFor()
  console.log('session survived restart')
  await compile(readonly)
  assert.equal((await peer.get('/api/projects/' + readonly + '/pdf')).status, 404)
  assert.deepEqual(errors, [])
  console.log('viewer shared no PDF, no renderer errors')
} catch (error) {
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText({ timeout: 2000 }).catch(() => '')).slice(0, 420))
    console.log(errors.slice(0, 2))
  }
  throw error
} finally {
  await app?.close()
  await local.stop()
  fs.rmSync(dir, { recursive: true, force: true })
}
