import { test,expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { boot,client } from '../test/helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'
import { createSubscriptions } from '../lib/subscriptions.mjs'
import { createDiscovery } from '../lib/discovery.mjs'

test('share a feed, preview before signing in, follow and revoke across two accounts',async({browser,page})=>{
  const app=await boot()
  const guest=await browser.newPage({locale:'en-US',viewport:{width:390,height:844}})
  const errors=[]
  for(const tab of [guest,page])tab.on('pageerror',err=>errors.push(err.message))
  try {
    const signup=await page.request.post(app.base+'/api/auth/register',{data:{
      email:'elm@paper.test',name:'晨雾',password:'temporary-elm-branches',uiLanguage:'zh',
    }})
    const {user}=await signup.json()
    const now=Date.parse('2026-04-20T06:00:00Z')
    const d=createDiscovery(async url=>{
      if(url.startsWith('https://arxiv.org/html/'))return new Response(
        '<article><div class="ltx_authors"><span class="ltx_role_affiliation"><sup>1</sup>Bayview University<sup>2</sup>Drift Lab<sup>3</sup>Sail Robotics</span></div></article>')
      if(url.startsWith('https://arxiv.org/'))return new Response('',{status:404})
      const titles=['Tactile signals in fine paper folding','Learning tactile cues from tabletop sail models']
      return new Response('<feed>'+titles.map((title,i)=>
        '<entry><id>https://arxiv.org/abs/2604.9731'+i+'v1</id><title>'+title+'</title>'+
        '<published>2026-04-19T08:00:00Z</published><updated>2026-04-19T08:00:00Z</updated>'+
        '<author><name>Lake</name></author><summary>We measure tactile cues on folded paper.</summary></entry>'
      ).join('')+'</feed>')
    },{gap:0})
    const service=createSubscriptions({sql:app.sql,discovery:d,clock:()=>now})
    const {id}=service.configure(user,{...subscriptionDraft('zh','Asia/Shanghai',now),name:'机器人触觉与数据表征',
      query:'tactile',focus:'private-only',sources:['arxiv'],enabled:false})
    service.start(user,id)
    await service.idle()
    await service.close()
    const other=client(app.base)
    await other.register('cloud@paper.test','Cloud','temporary-cloud-pattern')
    await page.goto(app.base+'/subscriptions')
    await expect(page.locator('.flow-paper h2')).toHaveCount(2)
    const first=page.locator('.flow-paper').first()
    await expect(first.locator('.flow-institutions')).toHaveText('Bayview University · Drift Lab+1')
    await expect(first).not.toContainText('Lake')
    await first.locator('.flow-institutions').click()
    await expect(first.locator('.flow-more')).toContainText('Sail Robotics')
    await expect(first.locator('.flow-more')).toContainText('Lake')
    await expect(first.locator('.flow-more button').filter({hasText:'HTML'})).toBeVisible()
    await first.locator('.flow-institutions').click()
    await page.locator('.flow-share').click()
    const dialog=page.locator('.ss-dialog')
    await expect(dialog.locator('input[type=checkbox]')).not.toBeChecked()
    await dialog.locator('input[type=checkbox]').check()
    await dialog.locator('.ss-consent button.primary').click()
    const url=await dialog.locator('.ss-link input').inputValue()
    expect(url).toMatch(/\/s\/[\w-]{32}\?lang=zh$/)
    expect(await dialog.locator('textarea').inputValue()).toContain(url)
    await expect(dialog.locator('.ss-social > :nth-child(-n+6)')).toHaveText(['X','LinkedIn','Telegram','微信扫码','小红书','微博'])
    const external=dialog.locator('.ss-social a')
    await expect(external).toHaveCount(4)
    for(const anchor of await external.all()){
      expect(new URL(await anchor.getAttribute('href')).searchParams.get('url')).toBe(url)
      await expect(anchor).toHaveAttribute('rel','noreferrer')
    }
    const download=async(width,height)=>{
      const [file]=await Promise.all([page.waitForEvent('download'),dialog.locator('.ss-media button.primary').click()])
      const bytes=await readFile(await file.path())
      expect([bytes.readUInt32BE(16),bytes.readUInt32BE(20)]).toEqual([width,height])
    }
    await download(1080,1440)
    await dialog.locator('.ss-formats button').nth(1).click()
    await download(1080,1080)
    await dialog.locator('.ss-formats button').nth(2).click()
    await download(1200,630)
    await dialog.locator('.ss-wechat').click()
    await download(480,480)
    await dialog.locator('.ss-red').click()
    const draft=dialog.locator('textarea')
    await expect(draft).toHaveValue(/#科研/)
    await expect(draft).not.toHaveValue(/https?:|localhost|扫码/)
    await download(1080,1440)
    await draft.fill('不允许 example.com')
    await expect(dialog.locator('.ss-copy')).toBeDisabled()
    await draft.fill('触觉论文选读')
    await dialog.locator('.ss-wechat').click()
    await expect(draft).toHaveValue(/https?:/)
    await dialog.locator('.ss-red').click()
    await expect(draft).toHaveValue('触觉论文选读')
    await dialog.locator('header button').click()
    await expect(page.locator('.flow-share')).toHaveAttribute('data-sharing','true')
    await page.locator('.flow-share').click()
    await expect(dialog.locator('.ss-link input')).toHaveValue(url)
    await page.setViewportSize({width:390,height:844})
    expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    await guest.goto(url)
    await expect(guest.locator('.ss-page article')).toHaveCount(2)
    await expect(guest.locator('.ss-institutions').first()).toContainText('Bayview University')
    await expect(guest.locator('.ss-page')).not.toContainText('private-only')
    expect(await guest.locator('body').evaluate(e=>e.scrollWidth)).toBeLessThanOrEqual(390)
    await guest.getByRole('button',{name:'登录后关注'}).click()
    await guest.locator('input[type=email]').fill('cloud@paper.test')
    await guest.locator('input[name=password]').fill('temporary-cloud-pattern')
    await guest.locator('form button.primary').click()
    await guest.locator('.ss-plan button').click()
    await expect(guest.locator('.modal .sub-plan-card')).toBeVisible()
    await guest.goto(url)
    await guest.getByRole('button',{name:'关注此订阅'}).click()
    await expect(guest.locator('.flow-paper h2')).toHaveCount(2)
    await expect(guest.locator('.flow-share')).toHaveCount(0)
    await expect(guest.locator('.flow-institutions').first()).toContainText('Drift Lab')
    await expect(guest.getByText('Following',{exact:true})).toBeVisible()
    await dialog.locator('.ss-revoke .ss-danger').click()
    await dialog.locator('.ss-revoke .ss-danger').click()
    await expect(dialog.locator('.ss-consent')).toBeVisible()
    await guest.reload()
    await expect(guest.locator('.flow-paper h2')).toHaveCount(2)
    await guest.goto(url)
    await expect(guest.locator('.ss-status')).toContainText('分享链接已关闭或不存在')
    expect(errors).toEqual([])
  }finally{
    await guest.close()
    await app.stop()
  }
})

test('international sharing shortcuts stay in the first row on desktop and narrow screens',async({page})=>{
  const app=await boot()
  try{
    const signup=await page.request.post(app.base+'/api/auth/register',{data:{
      email:'spruce@paper.test',name:'Spruce',password:'temporary-spruce-forest',uiLanguage:'en',
    }})
    const {user}=await signup.json()
    const service=createSubscriptions({sql:app.sql})
    service.configure(user,{...subscriptionDraft('en','Europe/Paris'),name:'Paper crafts',query:'origami',enabled:false})
    await service.close()
    await page.goto(app.base+'/subscriptions')
    await page.locator('.flow-share').click()
    await page.locator('.ss-consent button.primary').click()
    await expect(page.locator('.ss-link input')).toHaveValue(/\/s\/[\w-]{32}\?lang=en$/)
    const buttons=page.locator('.ss-social > :nth-child(-n+6)')
    await expect(buttons).toHaveText(['X','LinkedIn','Telegram','WeChat QR','Xiaohongshu','Weibo'])
    for(const width of [1280,390,320]){
      await page.setViewportSize({width,height:850})
      const positions=await buttons.evaluateAll(nodes=>nodes.map(el=>el.offsetTop))
      expect(positions.slice(0,3)).toEqual(Array(3).fill(positions[0]))
      expect(positions.slice(3)).toEqual(Array(3).fill(positions[3]))
      expect(positions[3]).toBeGreaterThan(positions[0])
      expect(await page.locator('.ss-social').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    }
  }finally{await app.stop()}
})
