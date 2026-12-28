import { expect } from '@playwright/test'
import { readConfig } from '../lib/config.mjs'
import { startServer } from '../lib/server.mjs'
import { client } from '../test/helpers.mjs'

// 两个版本用同一条重连路径验证正文同步，托管端另验体验统计。
export async function restartProject(page, testInfo, settings = {}, afterReconnect) {
  const config=readConfig({
    HOST:'127.0.0.1', PORT:'0', MIRALEAF_DATA_DIR:testInfo.outputPath('instance'),
    ...settings, MIRALEAF_SECURE_COOKIES:'false', MIRALEAF_AI_BACKEND:'off',
  })
  let app=await startServer(config)
  const base=config.publicUrl='http://127.0.0.1:'+config.port
  try {
    // 浏览器使用独立的普通账号。
    await client(base).register('reef-admin@example.test')
    const signup=await page.request.post(base+'/api/auth/register',{
      data:{name:'Reef',email:'reef@example.test',password:'kelp-forest-814',uiLanguage:'zh'},
    })
    expect(signup.status()).toBe(201)
    const {user}=await signup.json()
    const project=app.projects.create(user,{name:'Reef',files:[{path:'main.tex',type:'text',text:'Tidal flats'}]})
    const url=base+'/api/projects/'+project
    const {files}=await (await page.request.get(url)).json()
    await page.addInitScript(()=>localStorage.setItem('miraleaf.mode','"source"'))
    await page.goto(base+'/project/'+project)
    await expect(page.locator('.editor-host .cm-content')).toContainText('Tidal flats')
    await expect(page.locator('.project-online')).toBeVisible()
    await app.close()
    app=null
    await expect(page.locator('.connection-note')).toContainText('服务正在重启')
    await page.evaluate(()=>{
      const view=document.querySelector('.editor-host').editorView
      view.dispatch({changes:{from:view.state.doc.length,insert:' and reefs'}})
    })
    await expect(page.locator('.editor-host .cm-content')).toContainText('Tidal flats and reefs')
    app=await startServer(config)
    await expect(page.locator('.project-online')).toBeVisible({timeout:10000})
    await expect(page.locator('.connection-note')).toHaveCount(0)
    await expect.poll(async()=> (await page.request.get(url+'/files/'+files[0].id+'/raw')).text(),
      {timeout:10000}).toBe('Tidal flats and reefs')
    await afterReconnect?.(app)
  } finally {
    await page.close()
    await app?.close()
  }
}
