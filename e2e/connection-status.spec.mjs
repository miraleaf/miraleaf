import { test, expect } from '@playwright/test'
import { withProject } from './recovery-project.mjs'

// 只阻塞文稿的同步帧，让 WebSocket 握手照常完成。确认不能把握手误报为已经同步。
for (const mode of ['source','visual']) test(mode + ' 文稿通道单独中断，所有文稿同步后才显示恢复', async ({page},testInfo)=>{
  await withProject(page,'zh',async ({url,app,project})=>{
    const links=[], queue=[]
    let held=false
    await page.routeWebSocket(/\/collab\//, ws=>{
      links.push(ws)
      const server=ws.connectToServer()
      server.onMessage(message=>{
        if (held) queue.push(()=>ws.send(message))
        else ws.send(message)
      })
    })
    await page.addInitScript(value=>localStorage.setItem('miraleaf.mode',JSON.stringify(value)),mode)
    await page.goto(url)
    await expect.poll(()=>links.length).toBeGreaterThan(0)
    await expect(page.locator('.project-online')).toBeVisible()
    if (mode==='visual') await page.setViewportSize({width:390,height:844})
    held=true
    await links[0].close({code:1012,reason:'test'})
    const note=page.locator('.connection-note')
    await expect(note).toContainText('文稿同步已中断')
    await expect(note).toHaveAttribute('role','alert')
    await expect.poll(()=>queue.length).toBeGreaterThan(0)
    await expect(page.locator('.project-online')).toHaveCount(0)
    await expect(note).toBeVisible()
    expect(await note.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    await page.screenshot({path:testInfo.outputPath(mode+'-lost.png')})
    if (mode==='source') await page.evaluate(()=>{
      const view=document.querySelector('.editor-host').editorView
      view.dispatch({changes:{from:view.state.doc.length,insert:' island'}})
    })
    held=false
    for (const deliver of queue) deliver()
    await expect(page.locator('.connection-note')).toHaveCount(0)
    await expect(page.locator('.link-restored')).toContainText('恢复实时同步')
    if (mode==='source') {
      await expect(page.locator('.project-online')).toBeVisible()
      const api=app.base+'/api/projects/'+project
      const file=(await (await page.request.get(api)).json()).files[0].id
      await expect.poll(async()=>(await page.request.get(api+'/files/'+file+'/raw')).text()).toContain('island')
    }
  },'off')
})

test('只丢失通知时文稿保持在线，正常的通知重连不会重建编辑器',async ({page})=>{
  await withProject(page,'en',async ({url})=>{
    let notifications, opened=0, closed=0
    page.on('websocket',ws=>{
      if (!ws.url().includes('/collab/')) return
      opened++
      ws.on('close',()=>closed++)
    })
    await page.routeWebSocket(/\/events\/[a-f0-9-]{36}/,ws=>{ notifications=ws; ws.connectToServer() })
    await page.addInitScript(()=>localStorage.setItem('miraleaf.mode','"source"'))
    await page.goto(url)
    await expect(page.locator('.editor-host .cm-content')).toContainText('Tidal flats')
    await expect(page.locator('.project-online')).toBeVisible()
    await notifications.close({code:1000})
    await expect(page.locator('.connection-note')).toContainText('Project updates')
    await expect(page.locator('.link-restored')).toBeVisible()
    await expect(page.locator('.project-online')).toBeVisible()
    expect([opened,closed]).toEqual([1,0])
  },'off')
})

test('账户更新连接中断和恢复都有提示，打开页面无误报',async ({page})=>{
  await withProject(page,'zh',async ({app})=>{
    let account
    await page.routeWebSocket(/\/events\/me$/,ws=>{ account=ws; ws.connectToServer() })
    await page.goto(app.base+'/')
    await expect.poll(()=>Boolean(account)).toBe(true)
    const banner=page.locator('.account-link-state')
    await expect(banner).toHaveCount(0)
    await account.close({code:1000})
    await expect(banner).toContainText('实时更新已中断')
    await expect(banner).toContainText('实时更新已恢复')
    await expect(banner).toHaveCount(0)
  },'off')
})
