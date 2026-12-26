import { test,expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { boot } from '../test/helpers.mjs'
import { documentDraft } from '../shared/capture-processing.js'

test('Chinese capture text and equations render without an external CMap server', async ({page})=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'capture-cjk-'))
  let app
  try {
    try { execFileSync('kpsewhich',['ctexart.cls'],{stdio:'ignore'}) } catch { test.skip(true,'Chinese TeX unavailable') }
    const tex=documentDraft([{lines:['纸翼的滑翔距离','今天的课堂笔记','a = 1/2','误差记录'].map(text=>({text}))}])
    fs.writeFileSync(path.join(dir,'paper.tex'),tex.source)
    execFileSync('xelatex',['-no-shell-escape','-halt-on-error','-interaction=nonstopmode','paper.tex'],{cwd:dir})
    app=await boot()
    const register=await page.request.post(app.base+'/api/auth/register',{data:{
      name:'Wing',email:'paper-reading@example.test',password:'folded-wing-testing',uiLanguage:'en',
    }})
    const {csrf}=await register.json()
    const {personal}=await (await page.request.get(app.base+'/api/library')).json()
    const saved=await page.request.post(app.base+'/api/library/collections/'+personal+'/items',{
      headers:{'x-csrf-token':csrf},data:{kind:'paper',title:'Field observations'},
    })
    const {item}=await saved.json()
    const warnings=[]
    page.on('console',msg=>{if(msg.text().includes('translateFont failed'))warnings.push(msg.text())})
    await page.goto(app.base+'/library/read/'+item.id)
    await page.locator('input[type=file]').setInputFiles(path.join(dir,'paper.pdf'))
    const layer=page.locator('.reader-pdf-page .textLayer').first()
    await expect(layer).toContainText('纸翼的滑翔距离')
    await expect(layer).toContainText('误差记录')
    await expect(page.locator('.reader-pdf-page canvas').first()).toBeVisible()
    expect(warnings).toEqual([])
  } finally { await app?.stop(); fs.rmSync(dir,{recursive:true,force:true}) }
})
