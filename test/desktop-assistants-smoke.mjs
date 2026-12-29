// npm run build && node test/desktop-assistants-smoke.mjs。只使用测试密钥和模拟模型，真实桌面设置窗口、MCP 和提议。
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {_electron as electron} from 'playwright'
import {boot,client} from './helpers.mjs'

const root=await fs.mkdtemp(path.join(os.tmpdir(),'miraleaf-provider-test-'))
const local=await boot()
const author=client(local.base)
const executablePath=createRequire(new URL('../desktop/package.json',import.meta.url))('electron')
let app,page
try {
  const email='canal-author@example.test',password=crypto.randomUUID()
  await author.register(email,'Canal',password)
  await author.patch('/api/account/preferences',{uiLanguage:'zh'})
  const {data:{id}}=await author.post('/api/projects',{name:'Canal',template:'blank'})
  const env={...process.env,MIRALEAF_SERVER:local.base,MIRALEAF_DESKTOP_DATA:root}
  const start=async()=>{
    app=await electron.launch({executablePath,args:[path.resolve('desktop/main.mjs')],env})
    page=await app.firstWindow()
    page.setDefaultTimeout(9000)
    await page.waitForSelector('input[type=email], a[href="/project/'+id+'"], [data-tool="agent"]')
    if(await page.locator('input[type=email]').count()) {
      await page.locator('input[type=email]').fill(email)
      await page.locator('input[type=password]').fill(password)
      await page.locator('form button.primary').click()
    }
    if(!await page.locator('[data-tool=agent]').count()) await page.locator('a[href="/project/'+id+'"]').click()
    if (!await page.locator('.writing-selector').count()) await page.locator('[data-tool=agent]').click()
    await page.locator('.writing-selector').waitFor()
  }
  await start()
  const menu=()=>page.locator('.assistant-menu')
  const manage=()=>page.locator('.assistant-adjust').click()
  const choose=key=>page.locator('.writing-selector button[data-provider="'+key+'"]').click()
  const click=name=>menu().getByRole('button',{name,exact:true}).click()
  const tabs=()=>page.locator('.assistant-tabs button').evaluateAll(nodes=>nodes.map(n=>n.dataset.provider))
  await manage()
  await click('移除 Claude Code')
  await click('添加 DeepSeek')
  await click('上移 DeepSeek')
  await menu().locator('[data-assistant=deepseek] .drag-assistant').dragTo(menu().locator('[data-assistant=codex]'))
  await click('添加 Kimi Code')
  await click('添加 Qwen Code')
  await menu().locator('.assistant-list').evaluate(el=>{el.scrollTop=0})
  if(process.env.MIRALEAF_SHOTS) await page.screenshot({path:path.join(process.env.MIRALEAF_SHOTS,'assistants.png'),scale:'css'})
  await click('完成')
  await menu().waitFor({state:'hidden'})
  const order=['','deepseek','codex','gemini','kimi','qwen']
  assert.deepEqual(await tabs(),order)
  await choose('deepseek')
  async function configure() {
    const [dialog]=await Promise.all([app.waitForEvent('window',{timeout:9000}),page.getByTitle('配置 API Key').click()])
    await dialog.locator('#model').waitFor({timeout:6000})
    return dialog
  }
  const dialog=await configure()
  assert.equal(await dialog.locator('#save').innerText(),'保存')
  assert.equal(await dialog.locator('#model').inputValue(),'deepseek-flash')
  if (process.env.MIRALEAF_SHOTS) await dialog.screenshot({path:path.join(process.env.MIRALEAF_SHOTS,'key.png'),scale:'css'})
  await dialog.locator('#key').fill('example-key-local-only')
  await dialog.locator('#remember').uncheck()
  await dialog.locator('#save').click()
  await page.locator('.writing-examples').waitFor()
  assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('example-key-local-only')),false)
  await app.evaluate(({dialog})=>{
    dialog.showMessageBox=async()=>({response:1,checkboxChecked:true})
    const raw=globalThis.fetch
    globalThis.fetch=async(url,options)=>{
      if (String(url).startsWith('http://127.0.0.1:')) return raw(url,options)
      const body=JSON.parse(options.body)
      if (url!=='https://api.deepseek.com/chat/completions'||options.headers.authorization!=='Bearer example-key-local-only'||body.model!=='deepseek-flash') throw Error('unexpected provider')
      const pending=body.messages.at(-1).role!=='tool'
      const delta=pending?{tool_calls:[{index:0,id:'edit',type:'function',function:{name:'propose_edit',arguments:JSON.stringify({
        path:'main.tex',edits:[{old_text:'Start writing here.',new_text:'A canal carries water between stations.'}],rationale:'Synthetic wording.',
      })}}]}:{content:'已提交修改，请审阅。'}
      return new Response('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:pending?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
    }
  })
  const field=page.locator('.writing-cli textarea')
  await field.fill('改写引言')
  await field.press('Enter')
  await page.locator('.change-ref').waitFor()
  await page.locator('.msg.assistant').first().waitFor()
  await page.locator('.native-permission').waitFor()
  assert.equal((await author.get('/api/projects/'+id+'/proposals?status=open')).data[0].agentLabel,'DeepSeek')
  const edit=await configure()
  assert.equal(await edit.locator('#key').inputValue(),'')
  await edit.locator('#remove').click()
  await edit.locator('#remove').click()
  await page.locator('.native-permission').waitFor({state:'hidden'})
  await page.locator('.writing-box button.ghost:disabled').waitFor()
  await field.fill('未完成的草稿')
  await manage()
  await click('移除 DeepSeek')
  await click('完成')
  await menu().waitFor({state:'hidden'})
  await manage()
  await click('添加 DeepSeek')
  await click('完成')
  await menu().waitFor({state:'hidden'})
  await choose('deepseek')
  assert.equal(await field.inputValue(),'未完成的草稿')
  const changed=await tabs()
  await app.close()
  await start()
  assert.deepEqual(await tabs(),changed)
  await page.locator('[data-provider=deepseek][aria-pressed=true]').waitFor()
  assert.equal(await page.locator('.writing-cli textarea').inputValue(),'')
  await manage()
  await click('恢复默认')
  await click('完成')
  await menu().waitFor({state:'hidden'})
  assert.deepEqual(await tabs(),['','codex','claude','gemini'])
  await manage()
  for(const name of ['Qwen Code','Kimi Code','DeepSeek','通义千问','Kimi','豆包','智谱 GLM','MiniMax','腾讯混元'])await click('添加 '+name)
  await click('完成')
  await menu().waitFor({state:'hidden'})
  assert.equal((await tabs()).length,13)
  await choose('hunyuan')
  await page.locator('.writing-cli button.primary',{hasText:'配置 API Key'}).waitFor()
  assert.ok(await page.locator('.assistant-tabs').evaluate(e=>e.scrollWidth<=e.clientWidth && e.clientHeight<=70))
  await page.locator('.assistant-adjust').click()
  await click('取消')
  await menu().waitFor({state:'hidden'})
  assert.equal((await tabs()).length,13)
  console.log('Assistant order, add, hide, key window, API + MCP proposal, reset, restart and draft checks passed')
} catch(e) {
  if (page&&!page.isClosed()) console.log((await page.locator('body').innerText()).slice(-630))
  throw e
} finally {
  await app?.close()
  await local.stop()
  await fs.rm(root,{recursive:true,force:true})
}
