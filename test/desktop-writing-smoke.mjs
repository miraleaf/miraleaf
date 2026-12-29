// npm run build && node test/desktop-writing-smoke.mjs （macOS / Linux，需 desktop 依赖和显示器）。
// 使用临时账号、模拟系统对话框和命令行程序，实际经过 Electron、MCP、提议审阅和协同文档。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { _electron as electron } from 'playwright'
import { boot, client, waitFor } from './helpers.mjs'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'miraleaf-writing-test-'))
const stats = process.env.MIRALEAF_WRITING_STATS ? await import('./hosted-writing-stats.mjs') : null
const local = stats ? await stats.setup() : await boot()
const author = client(local.base)
const experiment = path.join(root, 'measurements')
const profile = path.join(root, 'profile')
const executablePath = createRequire(new URL('../desktop/package.json', import.meta.url))('electron')
let app, page
try {
  const email = 'writing-test@example.org'
  const password = crypto.randomUUID()
  const account=await author.register(email, 'Writing test', password)
  if (process.env.MIRALEAF_WIDE || process.env.MIRALEAF_ZH) await author.patch('/api/account/preferences', { uiLanguage: 'zh' })
  const { data: { id } } = await author.post('/api/projects', { name: 'Lab notes', template: 'blank' })
  const base = '/api/projects/' + id
  const file = (await author.get(base)).data.files.find(f => f.path === 'main.tex')
  const read = async () => String((await author.get(base + '/files/' + file.id + '/raw')).data)
  await fs.mkdir(profile)
  await fs.mkdir(experiment)
  await fs.writeFile(path.join(experiment, 'trial.csv'), 'speed\n12.7')
  const program = `#!${process.execPath}
    let previous = ''
    async function run({id,method,params}) {
      if (id == null) return
      const reply=result=>console.log(JSON.stringify({id,result}))
      if (method!=='turn/start') return reply(method==='thread/start'?{thread:{id:'lab'}}:method==='config/read'?{config:{}}:{})
      const input=params.input[0].text
      reply({turn:{id:String(id)}})
      const notify=(method,data)=>console.log(JSON.stringify({method,params:{threadId:'lab',turnId:String(id),...data}}))
      const output=text=>{
        previous=text
        notify('item/agentMessage/delta',{itemId:'answer',delta:text})
        if (!input.endsWith('pause')) {
          notify('item/completed',{item:{type:'agentMessage',id:'answer',text}})
          notify('turn/completed',{turn:{id:String(id),status:'completed'}})
        }
      }
      if (input.endsWith('continue after consent')) { output(!previous?'New process':'Previous process'); return }
      if (input.endsWith('pause')) { output('Waiting for cancellation'); return }
      if (input.endsWith('follow up')) { output(previous.includes('trial.csv') && !input.includes('trial.csv') ? 'History included' : 'No history'); return }
      if (input.includes('selection smoke')) { output(input.includes('"text":"measured speed"') ? 'Exact passage included' : 'Missing text'); return }
      const url = JSON.parse(process.argv.find(v=>v.startsWith('mcp_servers.miraleaf_paper.url=')).split('=')[1])
      async function call(method, params) {
        const response = await fetch(url, {method:'POST',headers:{authorization:'Bearer '+process.env.MIRALEAF_CLI_KEY,
          'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',method,id:1,params})})
        const {result} = await response.json()
        if (!result || result.isError) throw Error(method)
        return result
      }
      const {tools} = await call('tools/list',{})
      const folder = tools.find(t=>t.name==='read_experiment_file').inputSchema.properties.folder.enum[0]
      const file = await call('tools/call',{name:'read_experiment_file',arguments:{folder,path:'trial.csv'}})
      const speed = JSON.parse(file.content[0].text).text.split('\\n')[1]
      await call('tools/call',{name:'propose_edit',arguments:{path:'main.tex',rationale:'Measured in trial.csv.',
        edits:[{old_text:'Start writing here.',new_text:'The measured speed was '+speed+'.'}]}})
      output(${!!(process.env.MIRALEAF_WIDE || process.env.MIRALEAF_ZH)} ? '已核对 **trial.csv** 中的速度数据。请审阅引言里的修改。' : 'Checked the speed in **trial.csv**. Please review the edit.')
    }
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>run(JSON.parse(line)).catch(()=>process.exit(1)))
  `
  await fs.writeFile(path.join(root, 'codex'), program, { mode: 0o700 })
  const env = { ...process.env, PATH: root + path.delimiter + process.env.PATH, MIRALEAF_SERVER: local.base, MIRALEAF_DESKTOP_DATA: profile }
  app = await electron.launch({ executablePath, args: [path.resolve('desktop/main.mjs')], env })
  page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ filePaths: [folder], canceled: false })
    dialog.confirmations=0
    dialog.showMessageBox = async (_window, options) => {
      dialog.confirmations++
      return { response: options.detail.includes('cancel this') ? 0 : 1, checkboxChecked:true }
    }
  }, experiment)
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.locator('form button.primary').click()
  await page.locator('a[href="/project/' + id + '"]').click()
  if (process.env.MIRALEAF_WIDE) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(0.7))
  await page.locator('.vx-page').first().waitFor()
  await page.locator('[data-tool="agent"]').click()
  const choose = key => page.locator('.writing-selector button[data-provider="'+key+'"]').click()
  await page.locator('.compose-box textarea').fill('keep project draft')
  if (process.env.MIRALEAF_WIDE) {
    await page.locator('.agent-panel button[title="连接 Agent"]').click()
    await page.locator('.agent-local .primary').click()
  } else await choose('codex')
  if (await page.evaluate(()=>innerWidth>=761)) {
    await page.locator('.workspace > .drawer .writing-cli').waitFor()
    assert.ok(await page.evaluate(()=>document.querySelector('.center-col').getBoundingClientRect().right <= document.querySelector('.drawer').getBoundingClientRect().left+1))
  }
  const rootPanel = page.locator('.writing-cli')
  const field = rootPanel.locator('textarea')
  const send = async text => { await field.fill(text); await field.press('Enter') }
  await rootPanel.locator('.writing-box .ghost').click()
  await rootPanel.locator('.chip', { hasText: 'measurements' }).waitFor()
  await send('cancel this')
  await waitFor(async () => (await field.inputValue()) === 'cancel this')
  await send(process.env.MIRALEAF_WIDE || process.env.MIRALEAF_ZH ? '请核对实验文件夹里的速度数据，并更新引言。' : 'Check the speed in the experiment folder')
  await rootPanel.locator('.change-ref').first().waitFor()
  await rootPanel.getByText(/Checked the speed|已核对/).waitFor()
  assert.match(await read(), /Start writing here/)
  assert.equal(await rootPanel.locator('.tool.ok').count(), 2)
  if (process.env.MIRALEAF_SHOTS) await page.screenshot({ path: path.join(process.env.MIRALEAF_SHOTS, process.env.MIRALEAF_WIDE ? 'writing-wide.png' : process.env.MIRALEAF_ZH ? 'writing-zh.png' : 'writing-cli.png'), scale: 'css' })
  await rootPanel.locator('.change-ref .accept').click()
  await waitFor(async () => (await read()).includes('The measured speed was 12.7.'))
  await send('follow up')
  await rootPanel.getByText('History included').waitFor()
  assert.equal(await app.evaluate(({dialog})=>dialog.confirmations),2)
  await rootPanel.locator('.native-permission').waitFor()
  // 从可视化选区直接发起任务。焦点移到弹窗之后仍应传入原文。
  if (await page.locator('.sheet-back').isVisible()) await page.locator('.sheet-back').click()
  const paragraph = page.locator('.vx-page').getByText('The measured speed was 12.7.', { exact: true }).first()
  await paragraph.click()
  await paragraph.evaluate(el => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    const start = text.nodeValue.indexOf('measured speed')
    window.getSelection().setBaseAndExtent(text, start, text, start + 'measured speed'.length)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.locator('.vx-fmt button').filter({ hasText: /Ask AI|AI 修改/ }).click()
  await page.locator('.vx-card textarea').fill('selection smoke')
  await page.locator('.vx-card button.primary').click()
  await rootPanel.getByText('Exact passage included').waitFor()
  await rootPanel.locator('.native-permission .link').click()
  await rootPanel.locator('.native-permission').waitFor({ state:'hidden' })
  assert.equal(await rootPanel.locator('.msg.user').count(),3)
  await send('continue after consent')
  await rootPanel.getByText('New process').waitFor()
  assert.equal(await app.evaluate(({dialog})=>dialog.confirmations),3)
  await rootPanel.locator('.chip', { hasText: 'measurements' }).locator('.chip-x').click()
  await rootPanel.getByText('measurements').waitFor({ state: 'hidden' })
  await send('pause')
  await rootPanel.getByText('Waiting for cancellation').waitFor()
  assert.equal(await app.evaluate(({dialog})=>dialog.confirmations),4)
  if (await page.locator('.sheet-back').isVisible()) await page.locator('.sheet-back').click()
  await page.locator('[data-tool="history"]').click()
  if (await page.locator('.sheet-back').isVisible()) await page.locator('.sheet-back').click()
  await page.locator('[data-tool="agent"]').click()
  await rootPanel.locator('.writing-box .primary').click()
  await waitFor(async () => await field.inputValue() === 'pause')
  await choose('claude')
  assert.equal(await field.inputValue(), '')
  await choose('gemini')
  assert.equal(await rootPanel.locator('.msg.user').count(), 0)
  await choose('codex')
  assert.equal(await field.inputValue(), 'pause')
  await choose('')
  assert.equal(await page.locator('.compose-box textarea').inputValue(), 'keep project draft')
  assert.deepEqual((await author.get(base + '/agent')).data.requests, [])
  assert.deepEqual((await author.get('/api/tokens')).data, [])
  await stats?.verify(local, account)
  assert.deepEqual(errors, [])
  console.log('Electron writing, cancellation, folder removal, multi-turn, independent drafts, proposal acceptance passed')
} catch (e) {
  if (page && !page.isClosed()) console.log((await page.locator('body').innerText()).slice(-900))
  throw e
} finally {
  await app?.close()
  await local.stop()
  await fs.rm(root, { recursive: true, force: true })
}
