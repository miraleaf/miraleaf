import { test, expect } from '@playwright/test'
import { boot, client } from '../test/helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

test('activities remain available by direct link only and visitors opt in once',async({browser,page})=>{
  const app=await boot()
  const guest=await browser.newPage({locale:'zh-CN',viewport:{width:390,height:844}})
  const name='柔性机械手 · 接触感知与稳定抓取'
  const host=client(app.base), reader=client(app.base)
  const requests=[]
  guest.on('request',r=>{if(r.url().endsWith('/follow'))requests.push(r.method())})
  try{
    const {base}=app
    await host.register('owner@feed.test','Demo')
    await reader.register('reader@feed.test','Study','study-topic-paper-read')
    const created=await host.post('/api/subscriptions',{...subscriptionDraft('zh','Asia/Shanghai'),name,query:'sensor',enabled:false,sources:['arxiv']})
    const share='/api/subscriptions/'+created.data.id+'/share'
    const {data:{token}}=await host.post(share,{confirm:true})
    expect(token).toHaveLength(32)
    const config=async()=> (await host.get('/api/config')).data.activity
    expect(await config()).toBeUndefined()
    expect((await host.get('/activities')).status).toBe(404)
    app.config.env.MIRALEAF_ACTIVITY_SHARE=token
    expect(await config()).toEqual({name,token})
    // 活动首期配置命中测试数据时，手机和桌面均需露出首期篇数与按钮。
    const end=Date.parse('2026-01-13T08:00:00Z')
    app.sql.run('INSERT INTO subscription_runs(id,feed,started,finished,summary) VALUES(?,?,?,?,?)',
      'initial',created.data.id,end-100,end,JSON.stringify({count:2}))
    for(let i=1;i<=2;i++) app.sql.run('INSERT INTO subscription_articles(id,run,rank,aliases,version,data) VALUES(?,?,?,?,?,?)',
      'article'+i,'initial',i,'[]',null,JSON.stringify({item:{title:'Synthetic paper '+i,authors:[],date:'2026-01-10'},source:'arxiv',score:90,scores:[23,17,18,14,9,9]}))
    app.config.env.MIRALEAF_ACTIVITY_ISSUE=String(end)
    // Even a Chinese browser and a previous Chinese preference must see the English site first.
    await guest.addInitScript(() => localStorage.setItem('miraleaf.lang', 'zh'))
    for (const route of ['/', '/?lang=en', '/activities', '/activities/?lang=en']) {
      const response = await guest.goto(base+route)
      expect(await response.text()).not.toMatch(/\p{Script=Han}/u)
      await expect(guest.locator(route.startsWith('/activities') ? '.ss-status' : '.lp-hero')).toBeVisible()
      expect(await guest.locator('body').innerText()).not.toMatch(/\p{Script=Han}/u)
      expect(await guest.title()).not.toMatch(/\p{Script=Han}/u)
      await expect(guest.locator('.research-activity, .ss-cover')).toHaveCount(0)
    }
    await guest.getByRole('link',{name:'View in Chinese'}).click()
    await expect(guest.locator('.ss-activity h1')).toBeVisible()
    await guest.locator('header .brand-row').click()
    await expect(guest).toHaveURL(base+'/?lang=zh')
    await guest.getByRole('button',{name:'English'}).click()
    await expect(guest.locator('.research-activity')).toHaveCount(0)
    await guest.getByRole('button',{name:'Chinese'}).click()
    await expect(guest.locator('.lp-hero')).toBeVisible()
    await expect(guest.locator('.research-activity, a[href^="/activities"]')).toHaveCount(0)
    const home = await guest.request.get(base+'/?lang=zh')
    expect(await home.text()).not.toContain(name)
    await guest.goto(base+'/activities?lang=zh')
    await expect(guest.locator('.ss-activity h1')).toHaveText(name.replace(' · ',''))
    await expect(guest.locator('.ss-schedule')).toContainText('订阅后可读首期 2 篇论文')
    for(const width of [1280,390,320]){
      await guest.setViewportSize({width,height:844})
      expect(await guest.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(width)
      await expect(guest.locator('.ss-cover button')).toBeInViewport({ratio:1})
    }
    await guest.locator('.ss-cover button').click()
    await expect(guest.locator('.ss-intent')).toContainText(name)
    await guest.locator('.ss-intent button').click()
    await guest.reload()
    await expect(guest.locator('.ss-cover button')).toHaveText('登录并订阅')
    expect(requests).toEqual([])
    await guest.locator('.ss-cover button').click()
    await guest.locator('input[type=email]').fill('reader@feed.test')
    await guest.locator('input[name=password]').fill('study-topic-paper-read')
    await guest.locator('form button.primary').click()
    await expect(guest.locator('.flow-topic option:checked')).toContainText(name)
    await expect(guest.locator('.flow-paper h2')).toHaveCount(2)
    expect(requests).toEqual(['POST'])
    expect((await host.get(share)).data.followers).toBe(1)
    await guest.goto(base+'/')
    await expect(guest.locator('.dashboard')).toBeVisible()
    await expect(guest.locator('.research-activity, a[href^="/activities"]')).toHaveCount(0)
    await guest.goto(base+'/activities?lang=zh')
    await guest.locator('.ss-cover button').click()
    await expect(guest.locator('.flow-topic option:checked')).toContainText(name)
    expect((await host.get(share)).data.followers).toBe(1)
    const signup=await page.request.post(base+'/api/auth/register',{data:{
      email:'trial@feed.test',name:'Trial',password:'trial-reader-account',uiLanguage:'zh'}})
    expect(signup.ok()).toBeTruthy()
    await page.goto(base+'/activities?lang=zh')
    await page.getByRole('button',{name:'一键订阅'}).click()
    await expect(page.locator('.flow-topic option:checked')).toContainText(name+' · 正在关注')
    expect((await host.get(share)).data.followers).toBe(2)
    await host.del(share)
    expect(await config()).toBeUndefined()
    await page.goto(base+'/activities?lang=zh')
    await expect(page.locator('.ss-status')).toContainText('当前没有')
    await expect(page.locator('.ss-cover button')).toHaveCount(0)
    await page.goto(base+'/')
    await expect(page.locator('.dashboard')).toBeVisible()
    await expect(page.locator('.research-activity')).toHaveCount(0)
  }finally{await guest.close();await app.stop()}
})
