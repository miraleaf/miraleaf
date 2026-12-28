import { test, expect } from '@playwright/test'
import { restartProject } from './restart-project.mjs'
import { client, textPdf } from '../test/helpers.mjs'
import { withProject } from './recovery-project.mjs'

test('新建文件预览后缀，同名文件、非法路径和二进制文件不提交', async ({page})=>{
  await withProject(page,'zh',async ({url})=>{
    const sent=[]
    page.on('request', req=>{
      if (req.method()==='POST' && req.url().endsWith('/files')) sent.push([req.postDataJSON().path,req.headers()['if-none-match']])
    })
    await page.goto(url)
    await page.getByRole('button',{name:'新建文件',exact:true}).click()
    const dialog=page.getByRole('dialog'), name=dialog.getByRole('textbox')
    const create=dialog.locator('button.primary')
    for (const [path,reason] of [['/text','检查文件路径'],['MAIN.tex','同名文件'],['scan.pdf','上传'],['result.xyz','不支持']]) {
      await name.fill(path)
      await expect(create).toBeDisabled()
      await expect(dialog.getByRole('alert')).toContainText(reason)
      await name.press('Enter')
    }
    expect(sent).toHaveLength(0)
    await name.fill('chapter')
    await expect(dialog).toContainText('将创建 chapter.tex')
    await create.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.file-open[title="chapter.tex"]')).toBeVisible()
    expect(sent).toEqual([['chapter.tex','*']])
  },'off')
})

test('协作断线后自动补回文件变化，保留输入中的草稿', async ({page})=>{
  await withProject(page,'en',async ({app,project,user,url})=>{
    await page.addInitScript(()=>{
      const Native=window.WebSocket
      window.WebSocket=class extends Native {
        constructor(endpoint,...args) {
          super(endpoint,...args)
          if (/\/events\/[a-f0-9-]{36}/.test(String(endpoint))) window.testSocket=this
        }
      }
    })
    await page.goto(url)
    await page.locator('[data-tool=agent]').click()
    const draft=page.locator('.agent-panel textarea')
    await draft.fill('Check the methods later.')
    await expect.poll(()=>page.evaluate(()=>window.testSocket?.readyState)).toBe(1)
    await page.evaluate(()=>new Promise(resolve=>{
      const socket=window.testSocket
      socket.addEventListener('close',()=>resolve(),{once:true})
      socket.close()
    }))
    app.projects.addFile(project,user,'while-away.tex',Buffer.from('Independent addition'))
    await expect(page.locator('.file-open[title="while-away.tex"]')).toBeVisible({timeout:8000})
    await expect(draft).toHaveValue('Check the methods later.')
    await expect(page.locator('.connection-note')).toHaveCount(0)
  })
})

test('服务实际重启后自动回连，断线时输入的正文会同步回服务器', async ({page},testInfo)=>{
  await restartProject(page, testInfo)
})

test('其他标签退出后停止重试，切换账号不能接管原草稿，原账号恢复后同步', async ({page})=>{
  await withProject(page,'zh',async ({url,app,project})=>{
    await page.addInitScript(()=>localStorage.setItem('miraleaf.mode','"source"'))
    let attempts=0
    page.on('websocket',ws=>{ if (/\/(events|collab)\//.test(ws.url())) attempts++ })
    await page.goto(url)
    const content=page.locator('.editor-host .cm-content')
    await expect(content).toContainText('Tidal flats')
    await expect(page.locator('.project-online')).toBeVisible()
    const api=app.base+'/api/'
    const read=async path=>(await page.request.get(api+path)).json()
    const file=(await read('projects/'+project)).files[0].id
    const source=async()=>(await page.request.get(api+'projects/'+project+'/files/'+file+'/raw')).text()
    const logout=async()=>{
      const {csrf}=await read('me')
      expect((await page.request.post(api+'auth/logout',{headers:{'x-csrf-token':csrf}})).ok()).toBe(true)
    }
    await logout()
    const note=page.locator('.connection-note')
    await expect(note).toContainText('登录原账号')
    const stopped=attempts
    await page.evaluate(()=>{
      const view=document.querySelector('.editor-host').editorView
      view.dispatch({changes:{from:view.state.doc.length,insert:'% retained in memory'}})
    })
    await expect(content).toContainText('retained in memory')
    await page.waitForTimeout(1400)
    expect(attempts).toBe(stopped)
    expect((await page.request.post(api+'auth/register',{data:{email:'lagoon-second@example.test',name:'Brook',password:'salt-water-347'}})).status()).toBe(201)
    await note.getByRole('button').click()
    await expect(note).toContainText('账号不同')
    expect(attempts).toBe(stopped)
    await logout()
    expect((await page.request.post(api+'auth/login',{data:{email:'lagoon@example.org',password:'lagoon-plot-846'}})).ok()).toBe(true)
    expect(await source()).not.toContain('retained in memory')
    await note.getByRole('button').click()
    await expect(page.locator('.project-online')).toBeVisible()
    await expect(note).toHaveCount(0)
    await expect.poll(source).toContain('retained in memory')
    await expect(content).toContainText('retained in memory')
  },'off')
})

test('受邀编辑者能看到共享状态和新编译稿，权限撤回时停止同步', async ({page})=>{
  await withProject(page,'zh',async ({app,user})=>{
    const owner=client(app.base)
    const creator=await owner.register('beach-owner@example.test')
    const project=app.projects.create(creator,{name:'Cove',files:[{path:'main.tex',type:'text',text:'Cove'}]})
    const api='/api/projects/'+project
    const {token}=(await owner.post(api+'/invites',{role:'editor'})).data
    const {csrf}=await (await page.request.get(app.base+'/api/me')).json()
    expect((await page.request.post(app.base+'/api/invites/'+token+'/accept',{headers:{'x-csrf-token':csrf}})).ok()).toBe(true)
    const {fingerprint}=(await owner.get(api+'/manifest')).data
    const publish=()=>owner.call('PUT',api+'/pdf?fingerprint='+fingerprint+'&pages=1',textPdf([['A cove']]),{'content-type':'application/pdf'})
    expect((await publish()).status).toBe(201)
    await owner.patch(api,{sharePdf:false})
    await owner.patch(api,{sharePdf:true})
    await page.goto(app.base+'/project/'+project)
    await expect(page.locator('.project-online')).toBeVisible()
    await page.getByRole('button',{name:'PDF',exact:true}).click()
    await expect(page.locator('.pdf-empty')).toContainText('已开启共享，暂时没有 PDF')
    expect((await publish()).status).toBe(201)
    await expect(page.locator('.pdf-page canvas')).toBeVisible({timeout:10000})
    expect((await owner.del(api+'/members/'+user.id)).status).toBe(200)
    const note=page.locator('.connection-note')
    await expect(note).toContainText('确认权限')
    await note.getByRole('button').click()
    await expect(page.locator('.project-online')).toHaveCount(0)
  },'off')
})

test('授权页区分账号连接与选定的写作项目，不自动授权', async ({page})=>{
  await withProject(page,'zh',async ({app,project})=>{
    const redirect_uri='https://reader.example.test/callback'
    const reg=await page.request.post(app.base+'/oauth/register',{data:{client_name:'Field client',redirect_uris:[redirect_uri]}})
    const {client_id}=await reg.json()
    const params=new URLSearchParams({redirect_uri,client_id,response_type:'code',code_challenge_method:'S256',code_challenge:'q'.repeat(43),resource:app.base+'/api/sdk/mcp'})
    await page.setViewportSize({width:390,height:844})
    await page.goto(app.base+'/oauth/authorize?'+params)
    const hint=page.getByText(/列出我的研究订阅/)
    await expect(hint).toBeVisible()
    await page.locator('.auth-card select').selectOption(project)
    await expect(hint).toBeHidden()
    await page.locator('.auth-card select').selectOption('')
    await expect(hint).toBeVisible()
    expect(app.sql.get('SELECT count(*) n FROM tokens').n).toBe(0)
  },'off')
})
