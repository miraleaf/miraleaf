// 仅在明确要求真实 Codex 调用时手动运行，会使用当前账户额度。原生确认和目录选择用测试替身，模型与 MCP 都走实际链路。
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import {boot,client,waitFor,localCompiler,desktopCompile} from './helpers.mjs'
import {discoverClients} from '../desktop/writing-cli.mjs'

if (process.env.MIRALEAF_LIVE_CODEX!=='1') throw Error('Set MIRALEAF_LIVE_CODEX=1 to use a signed-in Codex account')
assert.ok(discoverClients().codex)
const root=await fs.mkdtemp(path.join(os.tmpdir(),'miraleaf-live-writing-'))
const local=await boot()
const author=client(local.base)
const experiment=path.join(root,'observations')
const profile=path.join(root,'profile')
const executablePath=createRequire(new URL('../desktop/package.json',import.meta.url))('electron')
const placeholder='The results paragraph is pending.'
const article=String.raw`\documentclass{article}
\begin{document}
\section{Introduction}
We study how filtering affects latency in a synthetic monitoring task.
\input{methods}
\section{Results}
${placeholder}
\end{document}
`
let app,page,compilerRoot
try {
  const email='canopy-editor@example.test', password=crypto.randomUUID()
  const user=await author.register(email,'Canopy editor',password)
  await author.patch('/api/account/preferences',{uiLanguage:'zh'})
  const id=local.projects.create(user,{name:'Canopy benchmark',main:'main.tex',files:[
    {path:'main.tex',type:'text',text:article},
    {path:'methods.tex',type:'text',text:'\\section{Methods}\nWe compared the Clover filter with a fixed baseline using 24 matched synthetic sensor runs at a single site. We measured the median latency per run in milliseconds. The runs are descriptive, with no significance test.\n'},
  ]})
  const base='/api/projects/'+id
  const file=(await author.get(base)).data.files.find(f=>f.path==='main.tex')
  const read=async()=>String((await author.get(base+'/files/'+file.id+'/raw')).data)
  const open=async()=>(await author.get(base+'/proposals?status=open')).data
  await fs.mkdir(profile)
  await fs.mkdir(experiment)
  await fs.writeFile(path.join(experiment,'summary.csv'),'method,median_ms\nbaseline,84\nClover,63\n')
  const env={...process.env,MIRALEAF_SERVER:local.base,MIRALEAF_DESKTOP_DATA:profile}
  app=await electron.launch({executablePath,args:[path.resolve('desktop/main.mjs')],env})
  page=await app.firstWindow()
  page.setDefaultTimeout(13000)
  await app.evaluate(({dialog},folder)=>{
    dialog.showOpenDialog=async()=>({filePaths:[folder],canceled:false})
    dialog.grants=0
    dialog.showMessageBox=async(_window,options)=>{
      if(!options.message.includes('Codex')||!options.detail.includes(folder))return {response:0}
      dialog.grants++
      return {response:1,checkboxChecked:true}
    }
  },experiment)
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.locator('form button.primary').click()
  await page.locator('a[href="/project/'+id+'"]').click()
  const paragraph=page.locator('.vx-page').getByText(placeholder,{exact:true}).first()
  await paragraph.waitFor()
  await page.locator('[data-tool="agent"]').click()
  await page.locator('.writing-selector button[data-provider=codex]').click()
  const panel=page.locator('.writing-cli')
  await panel.locator('.writing-box .ghost').click()
  await panel.locator('.chip',{hasText:'observations'}).waitFor()
  const tools=()=>panel.locator('.msg.tool.ok span').evaluateAll(spans=>spans.map(e=>e.title))
  const complete=async n=>{
    await waitFor(async()=>await panel.locator('.msg.user').count()===n && !await panel.locator('.msg.thinking').count(),200000,180)
    console.log('turn',n,'successful MCP calls',await tools())
    if(await panel.locator('[role=alert]').count())throw Error(await panel.locator('[role=alert]').first().innerText())
    console.log('assistant', (await panel.locator('.msg.assistant').last().innerText()).slice(0,450))
  }
  async function review(n,original) {
    const proposals=await open()
    assert.equal(proposals.length,1)
    const proposal=(await author.get(base+'/proposals/'+proposals[0].id)).data
    assert.equal(proposal.agentLabel,'Codex')
    assert.equal(await read(),original)
    const updated=proposal.proposed
    assert.equal(proposal.path,'main.tex')
    const [prefix,suffix]=article.split(placeholder)
    assert.ok(updated.startsWith(prefix)&&updated.endsWith(suffix))
    const result=updated.slice(prefix.length,-suffix.length)
    console.log('proposed results',n,result)
    assert.doesNotMatch(result,/[\\{}$%#&~^_]/)
    for(const fact of [/Clover/i,/\b24\b/,/\b84\b/,/\b63\b/,/\b21\b/])assert.match(result,fact)
    if(n===2)assert.match(result,/^Because the benchmark/i)
    assert.doesNotMatch(result,/\bstatistically significant\b/i)
    if(process.env.MIRALEAF_SHOTS)await page.screenshot({path:path.join(process.env.MIRALEAF_SHOTS,'codex-real-'+n+'.png')})
    const accept=panel.locator('.change-ref .accept')
    await accept.first().waitFor()
    assert.equal(await accept.count(),1)
    await accept.click()
    await waitFor(async()=>await read()===updated,8000)
    return updated
  }
  await paragraph.click()
  await paragraph.evaluate(el=>{
    const node=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode()
    window.getSelection().setBaseAndExtent(node,0,node,node.length)
    el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}))
  })
  await page.locator('.vx-fmt button').filter({hasText:/Ask AI|AI 修改/}).click()
  await page.locator('.vx-card textarea').fill('对照论文的方法部分和我分享的实验数据，把选中的占位句改成两句英文结果，写清方法名、样本量、两组数值、单位和绝对差。不要推断显著性。只改选区，用普通英文文本，数字用阿拉伯数字。请直接提交改稿，并用中文说明依据。下轮如果我要求补充局限性，请以 Because the benchmark 开头。')
  await page.locator('.vx-card button.primary').click()
  await complete(1)
  const first=await review(1,article)
  const trace=await tools()
  for(const name of ['read_file','read_experiment_file','propose_edit'])assert.ok(trace.includes(name),name)
  assert.ok(trace.filter(t=>t==='read_file').length>=2)
  const field=panel.locator('textarea')
  await field.fill('上轮我已接受。请重新读取最新正文，在同一结果段落开头补充一句关于实验地点的局限性，用我们之前约好的英文开头，保留其余内容和数值。仍只用纯英文和普通标点，提交一处改稿。')
  await field.press('Enter')
  await complete(2)
  await review(2,first)
  const follow=(await tools()).slice(trace.length)
  assert.ok(follow.includes('read_file') && follow.includes('propose_edit'))
  assert.equal(await panel.locator('.msg.tool.fail').count(),0)
  assert.equal(await app.evaluate(({dialog})=>dialog.grants),1)
  assert.deepEqual((await author.get('/api/tokens')).data,[])
  assert.deepEqual((await author.get(base+'/agent')).data.requests,[])
  const {compiler,root:tmp}=await localCompiler()
  compilerRoot=tmp
  const {result}=await desktopCompile(author,compiler,id)
  console.log('Local TeX',result.status,result.pages,'pages')
  assert.equal(result.status,'success')
  if(process.env.MIRALEAF_SHOTS)await fs.copyFile(compiler.pdfPath(id),path.join(process.env.MIRALEAF_SHOTS,'codex-manuscript.pdf'))
  console.log('Live Codex multi-file writing and review passed')
} catch(error) {
  if (page && !page.isClosed()) console.log((await page.locator('.writing-cli').innerText({timeout:1000}).catch(()=>'' )).slice(-780))
  throw error
} finally {
  await app?.close()
  await local.stop()
  await fs.rm(root,{recursive:true,force:true})
  if (compilerRoot) await fs.rm(compilerRoot,{recursive:true,force:true})
}
