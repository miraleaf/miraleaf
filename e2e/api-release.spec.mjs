import { test, expect } from '@playwright/test'
import { boot, client } from '../test/helpers.mjs'
import { apiWorkers } from '../test/api-workers.mjs'

test('两人编辑中发布、回退、再发布普通 API，原连接、选区和草稿均保留',async ({browser})=>{
  const {a,b,select,env,close}=await apiWorkers()
  const app=await boot(env)
  const pages=[],sockets=[],closed=[],errors=[]
  let visits=0
  try {
    const users=[client(app.base),client(app.base)]
    const owner=await users[0].register('cloud@example.test')
    await users[1].register('dew@example.test')
    const id=app.projects.create(owner,{name:'Observations',files:[{path:'main.tex',type:'text',text:'Wide sky'}]})
    const api='/api/projects/'+id
    const invite=await users[0].post(api+'/invites',{role:'editor'})
    expect((await users[1].post('/api/invites/'+invite.data.token+'/accept')).status).toBe(200)
    const raw=api+'/files/'+(await users[0].get(api)).data.files[0].id+'/raw'
    for (const user of users) {
      const page=await browser.newPage({viewport:{width:1600,height:950}})
      pages.push(page)
      const [name,value]=user.cookie.split('=')
      await page.context().addCookies([{name,value,url:app.base}])
      page.on('websocket',socket=>{
        if (!/\/(events|collab)\//.test(socket.url())) return
        sockets.push(socket)
        socket.on('close',()=>closed.push(socket.url()))
      })
      page.on('pageerror',error=>errors.push(error.message))
      page.on('framenavigated',frame=>{if (frame===page.mainFrame()) visits++})
      await page.addInitScript(()=>localStorage.setItem('miraleaf.mode','"source"'))
      await page.goto(app.base+'/project/'+id)
      await expect(page.locator('.editor-host .cm-content')).toContainText('Wide sky')
      await expect(page.locator('.project-online')).toBeVisible()
    }
    const version=()=>pages[0].evaluate(async()=> (await fetch('/api/projects')).headers.get('x-miraleaf-api'))
    expect(await version()).toBe(a)
    await pages[0].locator('[data-tool=agent]').click()
    const draft=pages[0].locator('.agent-panel textarea')
    await draft.fill('Count the clouds tomorrow')
    const before=sockets.length
    expect(before).toBeGreaterThanOrEqual(4)
    await pages[0].evaluate(()=>document.querySelector('.editor-host').editorView.dispatch({selection:{anchor:1,head:3}}))
    let expected='Wide sky'
    for (const [i,release] of [b,a,b].entries()) {
      const word=[' and',' bright',' stars'][i]
      await Promise.all([select(release),pages[1-i%2].evaluate(insert=>{
        const view=document.querySelector('.editor-host').editorView
        view.dispatch({changes:{from:view.state.doc.length,insert}})
      },word)])
      expected+=word
      expect(await version()).toBe(release)
      for (const page of pages) await expect(page.locator('.editor-host .cm-content')).toContainText(expected)
      expect(await pages[0].evaluate(()=>{
        const {from,to}=document.querySelector('.editor-host').editorView.state.selection.main
        return [from,to]
      })).toEqual([1,3])
      await expect(draft).toHaveValue('Count the clouds tomorrow')
    }
    await expect.poll(async()=>String((await users[0].get(raw)).data)).toBe(expected)
    expect(visits).toBe(2)
    expect(closed).toEqual([])
    expect(sockets).toHaveLength(before)
    expect(errors).toEqual([])
  } finally {
    await Promise.all(pages.map(page=>page.close()))
    await app.stop()
    await close()
  }
})
