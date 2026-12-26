import { expect } from '@playwright/test'
import { boot } from '../test/helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

export async function publishFromDirectory(page, env, checkNotice) {
  const app = await boot(env)
  try {
    await page.setViewportSize({width:390,height:840})
    await page.goto(app.base+'/?lang=zh')
    await page.getByRole('button',{name:'菜单'}).click()
    await page.locator('.lp-links > a').filter({hasText:/^订阅$/}).click()
    await expect(page.getByRole('heading',{name:'触觉与机器人'})).toBeVisible()
    await expect(page.getByRole('heading',{name:'世界模型'})).toBeVisible()
    expect(await page.evaluate(()=> document.documentElement.scrollWidth)).toBe(390)

    await page.getByRole('link',{name:'创建订阅'}).click()
    await expect(page).toHaveURL(/\/subscriptions\?lang=zh&new=1$/)
    await expect(page.locator('.auth-card')).toBeVisible()
    const auth = await page.request.post(app.base+'/api/auth/register',{data:{
      email:'public-topic@sample.test',name:'Ivy',password:crypto.randomUUID(),uiLanguage:'zh',
    }})
    expect(auth.ok()).toBe(true)
    const {csrf} = await auth.json()
    const existing = await page.request.post(app.base+'/api/subscriptions',{headers:{'x-csrf-token':csrf},data:{
      ...subscriptionDraft('zh','UTC'),name:'已有订阅',query:'Sailcloth',enabled:false,
    }})
    expect(existing.ok()).toBe(true)
    await page.reload()
    await page.getByRole('dialog').locator('textarea').fill('我想追踪绢帆材料')
    await page.getByRole('button',{name:'生成方案'}).click()
    await expect(page.getByRole('radio',{name:'私有',exact:true})).toBeChecked()
    await page.getByRole('radio',{name:'公开',exact:true}).check()
    await checkNotice(page.locator('.sub-public-discount'))
    await page.route('**/api/subscriptions/*/run',route=>route.fulfill({status:202,json:{job:'browser-test'}}))
    await page.getByRole('button',{name:'确认订阅',exact:true}).click()
    await expect(page.locator('.flow-bar')).toBeVisible()
    await page.getByRole('link',{name:'发现订阅'}).click()
    const community = page.getByRole('region',{name:'社区订阅'})
    await expect(community.getByRole('heading',{name:/绢帆材料/})).toBeVisible()
    await community.getByRole('link',{name:/查看并关注/}).click()
    await expect(page.getByRole('heading',{name:/绢帆材料/})).toBeVisible()
  } finally {
    await page.close()
    await app.stop()
  }
}
