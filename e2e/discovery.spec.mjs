import { sampleFigure } from '../test/paper-figure.mjs'
import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'
import { boot, client, textPdf } from '../test/helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'
import { createSubscriptions } from '../lib/subscriptions.mjs'
import { createDiscovery } from '../lib/discovery.mjs'
import { createArxivMirror } from '../lib/arxiv-mirror.mjs'
import { createArxivApi } from '../lib/arxiv-api.mjs'
import { stamp } from '../shared/subscription-time.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
test.use({timezoneId:'Asia/Shanghai'})

test('来源超时展示自动重试时间，恢复后简报只补发一次',async ({page})=>{
  const app=await boot()
  let ready=false
  const slot=Date.parse('2032-06-08T10:00:00Z')
  let now=slot-60000
  const fetch=async url=>{
    if (!url.startsWith('https://oaipmh.arxiv.org/')) throw new DOMException('test timeout','TimeoutError')
    return new Response('<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><responseDate>2032-06-08T10:01:00Z</responseDate>'+
      '<ListRecords><record><header><identifier>oai:arXiv.org:3206.92123</identifier><datestamp>2032-06-08</datestamp></header>'+
      '<metadata><arXivRaw xmlns="http://arxiv.org/OAI/arXivRaw/"><id>3206.92123</id>'+
      '<title>Ribbon kite flight paths</title><authors>Peach Hazel</authors>'+
      '<version version="v1"><date>2032-06-08T08:00:00Z</date></version>'+
      '<abstract>We evaluate ribbon kite paths in 24 trials.</abstract></arXivRaw></metadata></record></ListRecords></OAI-PMH>')
  }
  const arxivApi=createArxivApi(fetch,0)
  const mirror=createArxivMirror({dataDir:app.dataDir,arxivApi,clock:()=>now})
  const discovery=createDiscovery(fetch,{arxivApi,mirror})
  const service=createSubscriptions({sql:app.sql,clock:()=>now,
    discovery:{scan:discovery.scan,figure:async()=>null},ai:{ready:()=>false}})
  try {
    const {user}=await (await page.request.post(app.base+'/api/auth/register',{data:{
      name:'Elm',email:'kite@example.test',password:crypto.randomUUID(),uiLanguage:'zh',
    }})).json()
    const {id}=service.configure(user,{...subscriptionDraft('zh','UTC'),name:'Ribbon',query:'ribbon kite',
      time:'10:00',weekday:-1,enabled:true,sources:['arxiv'],mode:'recent',days:3,ai:false})
    const history=async()=>{
      await page.goto(app.base+'/subscriptions')
      await page.locator('.flow-topic').selectOption(id)
      if (!ready) await expect(page.locator('.notice-box[role=status]')).toContainText('将自动重试 2032-06-08 18:02')
      else await expect(page.locator('.notice-box[role=status]')).toHaveCount(0)
      await button(page,'往期简报').click()
    }
    now=slot
    service.tick()
    await service.idle()
    await history()
    await expect(page.locator('.sub-next')).toContainText('将自动重试 2032-06-08 18:02')
    await expect(page.locator('.sub-summary')).toContainText('请求超时')
    now+=120000
    ready=true
    await mirror.sync()
    service.tick()
    await service.idle()
    await history()
    await expect(page.locator('.sub-next')).toContainText('下次扫描 2032-06-09 18:00')
    await expect(page.locator('.sub-summary')).toContainText('已补发')
    await expect(page.locator('.sub-stamps')).toContainText('元数据同步时间')
    await expect(page.locator('.sub-overview button')).toHaveCount(1)
  } finally {
    await service.close()
    await mirror.close()
    await app.stop()
  }
})

test('a scheduled topic, library citation and folder archive on a narrow and wide screen', async ({ page }) => {
  // Mock just the two outbound article sources. The application, subscriptions and library use a real temporary store.
  const previous = globalThis.fetch
  const date = new Date().toISOString()
  globalThis.fetch = (url, options) => {
    if (String(url).startsWith('https://arxiv.org/')) return Promise.resolve(sampleFigure(url))
    if (String(url).startsWith('https://export.arxiv.org/')) return Promise.resolve(new Response(
      '<feed><updated>' + date + '</updated><entry><id>https://arxiv.org/abs/2601.99091v2</id><title>Contact loops for a tactile sensing benchmark</title>' +
      '<updated>' + date + '</updated><published>' + date + '</published><author><name>Velvet Pond</name></author>' +
      '<summary>Our imaginary machine folds paper sails.</summary></entry></feed>'))
    if (String(url).startsWith('https://api.crossref.org/')) return Promise.resolve(Response.json({ message: { items: [] } }))
    return previous(url,options)
  }
  const app = await boot().finally(() => { globalThis.fetch = previous })
  try {
    const signup = await page.request.post(app.base + '/api/auth/register',{data:{
      email: 'sail@example.test', name:'Paper boat', password:'temporary-paper-sails', uiLanguage:'zh',
    }})
    expect(signup.ok()).toBeTruthy()
    await page.setViewportSize({width:1280,height:720})
    await page.goto(app.base + '/subscriptions')
    await page.locator('.sub-compose textarea').fill('我想要触觉相关的内容')
    await button(page,'生成方案').click()
    await expect(page.locator('.sub-plan-card h2')).toHaveText('触觉')
    await expect(page.locator('.sub-adjust input').first()).toBeHidden()
    await page.locator('.sub-compose textarea').fill('每周五早上八点，最多两篇')
    await button(page,'发送').click()
    await expect(page.locator('.sub-plan-card')).toContainText('周五 08:00')
    await button(page,'撤销本次调整').click()
    await expect(page.locator('.sub-plan-card')).toContainText('工作日 13:30')
    await expect(button(page,'确认订阅')).toBeInViewport({ratio:1})
    await page.locator('.sub-adjust summary').first().click()
    await expect(page.locator('.sub-timing')).toContainText('常规公告')
    await expect(page.locator('.sub-timing')).toContainText('接口预计可查')
    await expect(page.getByLabel('首期回顾月数')).toHaveValue('3')
    await expect(page.getByLabel('首期不足时扩至半年')).toBeChecked()
    await expect(page.getByLabel('频率')).toHaveValue('-2')
    await expect(page.locator('#sub-settings [type=time]')).toHaveValue('13:30')
    await page.getByLabel('推荐方式').selectOption('recent')
    await expect(page.getByLabel('首期回顾月数')).toHaveCount(0)
    await page.locator('.sub-compose textarea').fill('工作日 09:30，首期回顾两个月，自动收敛，不要扩展')
    await button(page,'发送').click()
    await expect(page.locator('.sub-plan-card')).toContainText('工作日 09:30')
    await page.locator('.sub-adjust summary').first().click()
    await expect(page.getByLabel('首期回顾月数')).toHaveValue('2')
    await expect(page.getByLabel('首期不足时扩至半年')).not.toBeChecked()
    await expect(page.locator('.sub-timing')).toContainText('可能早于')
    await button(page,'采用工作日 13:30').click()
    await expect(page.locator('#sub-settings [type=time]')).toHaveValue('13:30')
    await page.locator('.sub-compose textarea').fill('每周二 07:45，排除 medical，最近 14 天，最多 5 篇')
    await button(page,'发送').click()
    await expect(page.locator('.sub-plan-card')).toContainText('周二 07:45')
    await expect(button(page,'确认订阅')).toBeInViewport({ratio:1})
    await button(page,'确认订阅').click()
    await expect(page.locator('.sub-paper h2')).toContainText('Contact loops')
    await button(page,'往期简报').click()
    await expect(page.locator('.sub-phase')).toContainText('首期回顾')
    await expect(page.locator('.sub-phase')).toContainText('版本更新 1')
    await expect(page.locator('.sub-stamps')).toContainText('arXiv 接口时间 · ' + stamp(Date.parse(date),'Asia/Shanghai'))
    await page.keyboard.press('Escape')
    await button(page,'论文详情').click()
    await expect(page.locator('.sub-signals')).toContainText('数据或基准')
    await expect(page.locator('.sub-figure-view img')).toHaveJSProperty('naturalWidth',480)
    await button(page,'原文').click()
    await expect(page.locator('.sub-thumb')).toHaveJSProperty('naturalWidth',240)
    await button(page,'返回列表').click()
    await expect(page.locator('.flow-document')).toHaveCount(0)
    await expect(page.locator('.sub-figure figcaption, .sub-figure .sub-figure-tools')).toHaveCount(0)
    await expect(page.locator('.sub-figure-view img')).toHaveAttribute('alt',/Overview of the sail/)
    await page.setViewportSize({width:900,height:740})
    const figureBox=await page.locator('.sub-figure').boundingBox()
    const scoreBox=await page.locator('.flow-side').boundingBox()
    expect(figureBox.width).toBe(450)
    expect(scoreBox.width).toBeGreaterThan(820)
    expect(scoreBox.y).toBeGreaterThanOrEqual(figureBox.y+figureBox.height-1)
    await page.setViewportSize({width:1600,height:950})
    const image=page.locator('.flow-paper .sub-figure-view img')
    expect((await image.boundingBox()).width).toBe(800)
    await expect(image).toHaveCSS('object-fit','contain')
    await button(page,'放大查看核心图').click()
    await expect(page.getByRole('dialog',{name:'论文核心图'})).toBeVisible()
    await expect(page.getByRole('link',{name:'定位原图'})).toHaveAttribute('href','https://arxiv.org/html/2601.99091v2#F2')
    const expanded=page.locator('.sub-figure-modal img')
    await expect(expanded).toBeInViewport({ratio:.99})
    expect((await expanded.boundingBox()).width).toBeGreaterThan(1500)
    await button(page,'实际大小').click()
    await expect(button(page,'适应窗口')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.sub-figure-modal')).toHaveCount(0)
    await button(page,'加入文献库').click()
    await button(page,'已入库，查看引用').click()
    await expect(page.locator('.library-title-input')).toHaveValue(/Contact loops/)
    await button(page,'文献集操作').click()
    await button(page,'批量收集').click()
    await page.locator('.batch-collect textarea').fill('2601.99091\nhttps://arxiv.org/html/2601.99091v2#sample\nPaper trial https://test.example.org/trial')
    await button(page,'预览分类').click()
    await expect(page.locator('.batch-title')).toHaveCount(2)
    await page.locator('.batch-preview section input.grow').first().fill('预备实验')
    const [download] = await Promise.all([page.waitForEvent('download'),button(page,'下载分类包').click()])
    const files = Object.keys(unzipSync(await readFile(await download.path())))
    expect(files.filter(name => name.startsWith('预备实验/'))).toHaveLength(2)
    await button(page,'确认入库 2').click()
    await expect(page.locator('.library-notice')).toContainText('新增 1 · 合并 1')
    await page.locator('.lib-filter').filter({hasText:'预备实验'}).click()
    await expect(page.locator('.lib-title')).toHaveCount(1)
    await button(page,'文献集操作').click()
    await button(page,'批量收集').click()
    await page.locator('.batch-collect input[type=file]').dispatchEvent('cancel',{bubbles:true})
    await expect(page.locator('.batch-collect')).toBeVisible()
    const originals = ['Toy boat dataset','Wind sensor'].map(name => ({
      name: name + '.pdf', mimeType: 'application/pdf', buffer: textPdf([[name,'These pages stay on this device.']]),
    }))
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'),button(page,'导入多篇 PDF').click()])
    await chooser.setFiles(originals)
    await button(page,'预览分类').click()
    await expect(page.locator('.batch-title')).toHaveCount(2)
    const [pack] = await Promise.all([page.waitForEvent('download'),button(page,'下载分类包').click()])
    const archive = unzipSync(await readFile(await pack.path()))
    expect(Object.keys(archive).filter(name => name.endsWith('.pdf'))).toHaveLength(2)
    expect(Buffer.from(archive['数据与评测/001 - Toy boat dataset.pdf'])).toEqual(originals[0].buffer)
    expect(Buffer.from(archive['传感与感知/002 - Wind sensor.pdf'])).toEqual(originals[1].buffer)
    await page.keyboard.press('Escape')
    await button(page,'订阅').click()
    await page.reload()
    await expect(button(page,'已入库，查看引用')).toBeVisible()
    await page.setViewportSize({width:375,height:812})
    await button(page,'放大查看核心图').click()
    await expect(page.locator('.sub-figure-modal img')).toHaveJSProperty('naturalWidth',480)
    expect(await page.locator('.sub-figure-modal').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy()
    await page.keyboard.press('Escape')
    await expect(page.locator('.sub-paper h2')).toContainText('Contact loops')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await button(page,'往期简报').click()
    await expect(page.locator('.sub-stamps')).toBeVisible()
    await page.keyboard.press('Escape')
    await button(page,'调整订阅').click()
    await page.locator('.sub-adjust summary').first().click()
    await expect(page.getByLabel('首期回顾月数')).toHaveValue('2')
    expect(await page.locator('.sub-editor').evaluate(node => node.scrollWidth <= node.clientWidth)).toBeTruthy()
    await expect(page.locator('.sub-actions button.primary')).toBeInViewport({ratio:1})
    await page.locator('.sub-timing').scrollIntoViewIfNeeded()
    await expect(page.locator('.sub-actions button.primary')).toBeInViewport({ratio:1})
    await expect(page.locator('.sub-editor h3')).toBeInViewport({ratio:1})
    await page.keyboard.press('Escape')
    await button(page,'立即扫描').click()
    await expect(button(page,'立即扫描')).toBeEnabled()
    await button(page,'往期简报').click()
    await expect(page.locator('.sub-history option')).toHaveCount(2)
    await page.locator('.sub-history select').selectOption({index:1})
    await button(page,'查看原简报').click()
    await expect(button(page,'已入库，查看引用')).toBeVisible()
  } finally { await app.stop() }
})

test('daily timeline, topic and star filters, embedded editions, scroll and mobile return', async ({ page }) => {
  const app = await boot()
  try {
    const signup = await page.request.post(app.base + '/api/auth/register',{data:{
      email:'snow@example.test', name:'试读', password:'temporary-snow-crystal', uiLanguage:'zh',
    }})
    const { user } = await signup.json()
    // 只替换外部检索源。用三个不同的简报日期验证跨期阅读。
    let now = Date.parse('2026-12-13T01:30:00Z')
    const titles = [
      ['Tactile sensing in paper folding trials','Contact maps for a tactile sensing glove'],
      ['A small world model for a wind-powered toy boat','World model feedback from miniature sails'],
      ['Tactile sensing with a flexible fingertip array','Calibrating tactile sensing on folded surfaces'],
    ]
    let round = 0
    const discovery = createDiscovery(async url => {
      if (url.startsWith('https://arxiv.org/')) return new Response('',{status:404})
      const date = new Date(now).toISOString()
      const entries = titles[round].map((title,i) =>
        '<entry><id>https://arxiv.org/abs/2612.990' + round + i + 'v1</id><title>' + title + '</title>' +
        '<published>' + date + '</published><updated>' + date + '</updated><author><name>' +
        (round ? 'Fern Creek' : 'Velvet Pond') + '</name></author><summary>We compare two ways to sense a crease in a paper sail.' +
        (round === 1 ? ' A longer abstract about a small sail.'.repeat(12) : '') + '</summary></entry>')
      return new Response('<feed>' + entries.join('') + '</feed>')
    }, {gap:0})
    const service = createSubscriptions({ sql:app.sql, discovery, clock:() => now })
    const make = (name,query) => service.configure(user,{ ...subscriptionDraft('zh'), name, query, sources:['arxiv'], enabled:false }).id
    const touch = make('具身触觉数据','tactile sensing')
    const video = make('世界模型与视频生成','world model')
    for (const id of [touch,video,touch]) {
      service.start(user,id)
      await service.idle()
      round++
      now += 86400000
    }
    await service.close()
    const title=page.locator('.flow-paper h2')
    const rows=page.locator('.flow-scroll .flow-paper')
    const days=page.locator('.flow-scroll .flow-day time')
    await page.goto(app.base+'/subscriptions?view=unread')
    await expect(title).toHaveCount(6)
    await expect(page.getByText(/收件箱|未读|Inbox|Unread/)).toHaveCount(0)
    await expect(days).toHaveText(['2026年12月15日','2026年12月14日','2026年12月13日'])
    await expect(rows.first().locator('.flow-byline time')).toHaveText('2026-12-15')
    expect(await page.locator('.flow-scroll').evaluate(el=>el.clientWidth/innerWidth)).toBeGreaterThan(.95)
    await rows.first().locator('.sub-star').click()
    await expect(rows.first().locator('.sub-star')).toHaveAttribute('aria-pressed','true')
    await button(page,'已标星').first().click()
    await expect(title).toHaveCount(1)
    await button(page,'已标星').first().click()
    await expect(title).toHaveCount(6)
    await page.getByRole('searchbox').fill('Velvet')
    await expect(title).toHaveCount(2)
    await expect(days).toHaveText(['2026年12月13日'])
    await page.getByRole('searchbox').fill('no results')
    await expect(page.locator('.flow-message')).toContainText('没有匹配的论文')
    await button(page,'以此新建订阅').click()
    await expect(page.locator('.sub-compose textarea')).toHaveValue('no results')
    await page.keyboard.press('Escape')
    await button(page,'清除筛选').click()
    await expect(title).toHaveCount(6)
    await page.locator('.flow-topic').selectOption(video)
    await expect(title).toHaveCount(2)
    await page.locator('.flow-topic').selectOption('')
    await expect(title).toHaveCount(6)
    await page.route('**/document/pdf',route=>route.fulfill({contentType:'application/octet-stream',body:textPdf([['Paper sail'],['Results']])}))
    await page.route('**/document/html',route=>route.fulfill({contentType:'application/octet-stream',body:
      '<article><h1>Sail text</h1><div onclick="alert()">Table</div><math><mi>k</mi></math><script>alert()</script><img src="https://invalid.test/img"><a href="https://invalid.test">unsafe</a></article>'}))
    await rows.nth(4).scrollIntoViewIfNeeded()
    const y=await page.locator('.flow-scroll').evaluate(e=>e.scrollTop)
    const pane=page.locator('.flow-document')
    await rows.nth(4).getByRole('button',{name:'原文'}).click()
    await expect(pane.locator('.flow-source')).toContainText('Velvet Pond')
    await expect(page.locator('.flow-mini')).toHaveCount(6)
    await expect(page.locator('.flow-mini[aria-current=true]')).toBeInViewport()
    await pane.getByRole('button',{name:'PDF'}).click()
    await expect(pane.locator('.reader-pdf-page canvas').first()).toBeVisible()
    await expect(pane.locator('.reader-pdf-page')).toHaveCount(2)
    await pane.getByRole('button',{name:'HTML'}).click()
    const doc=page.frameLocator('.flow-html')
    await expect(doc.locator('h1')).toHaveText('Sail text')
    await expect(doc.locator('mi')).toHaveText('k')
    await expect(doc.locator('script, [onclick], img, a[href]')).toHaveCount(0)
    await page.route('**/document/pdf',route=>route.fulfill({status:502}),{times:1})
    await pane.getByRole('button',{name:'PDF'}).click()
    await expect(pane.locator('.flow-message')).toContainText('暂时无法在此阅读 PDF')
    await pane.locator('.flow-local input').setInputFiles({name:'reference.pdf',mimeType:'application/pdf',buffer:textPdf([['Reference']])})
    await expect(pane.locator('.flow-file')).toContainText('reference.pdf')
    await expect(pane.locator('.reader-pdf-page canvas').first()).toBeVisible()
    await button(page,'返回列表').click()
    await expect(pane).toHaveCount(0)
    expect(await page.locator('.flow-scroll').evaluate(e=>e.scrollTop)).toBe(y)
    await rows.nth(4).getByRole('button',{name:'PDF'}).click()
    await page.locator('.flow-mini').first().click()
    await expect(pane.locator('.flow-doc-meta')).toContainText(await title.first().textContent())
    await pane.locator('.flow-collect').click()
    await expect(pane.locator('.flow-saved')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(rows.first()).toBeInViewport()
    await expect(pane).toHaveCount(0)
    await expect(rows.first().locator('.flow-saved')).toBeVisible()
    await page.setViewportSize({width:375,height:812})
    await title.first().click()
    await expect(page.locator('.flow-rail')).toBeHidden()
    await expect(pane.locator('.flow-source')).toBeVisible()
    expect(await pane.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBeTruthy()
    await button(page,'返回列表').click()
    await expect(pane).toHaveCount(0)
    expect(await page.locator('.flow-scroll').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBeTruthy()

  } finally { await app.stop() }
})

test('device clock skew and travel do not move a saved schedule or shift publication dates',async ({browser}) => {
  const original = globalThis.fetch
  // 用同一条 UTC 记录检查两个本地日期落在不同日历日。
  const version = new Date(Date.now() - 86400000)
  version.setUTCHours(4,15,0,0)
  const date = version.toISOString()
  globalThis.fetch = async (url,options) => {
    if(String(url).startsWith('https://export.arxiv.org/')) return new Response(
      '<feed><updated>' + new Date().toISOString() + '</updated><entry><id>https://arxiv.org/abs/2601.99899v1</id>' +
      '<title>Tactile sensing on a snow crystal</title><updated>' + date + '</updated><published>' + date + '</published>' +
      '<author><name>Lake Drift</name></author><summary>We study the shape of a paper snow crystal.</summary></entry></feed>')
    if(String(url).startsWith('https://api.crossref.org/')) return Response.json({ message: { items: [] } })
    return original(url,options)
  }
  const app = await boot().finally(() => {globalThis.fetch=original})
  const west = await browser.newContext({timezoneId:'America/Los_Angeles',locale:'zh-CN'})
  let east
  try {
    const signup = await west.request.post(app.base+'/api/auth/register',{data:{
      email:'drift@example.test',name:'Drift',password:'test-lake-drift',uiLanguage:'zh',
    }})
    expect(signup.ok()).toBeTruthy()
    const page = await west.newPage()
    await page.clock.setFixedTime(new Date('2003-02-03T01:00:00Z'))
    await page.goto(app.base+'/subscriptions')
    await page.locator('.sub-compose textarea').fill('我想要触觉相关的内容')
    await button(page,'生成方案').click()
    await page.locator('.sub-adjust summary').first().click()
    await expect(page.getByLabel('订阅时区')).toHaveValue('America/Los_Angeles')
    await expect(page.getByLabel('扫描时间')).toHaveValue('09:30')
    await expect(page.locator('.sub-timing')).not.toContainText('2003-')
    await page.getByLabel('订阅时区').selectOption('Europe/Paris')
    await expect(page.locator('.sub-local')).toContainText('America/Los_Angeles')
    await button(page,'改用本机时区').click()
    await expect(page.getByLabel('订阅时区')).toHaveValue('America/Los_Angeles')
    await button(page,'确认订阅').click()
    await button(page,'往期简报').click()
    await expect(page.locator('.sub-stamps')).toContainText('America/Los_Angeles')
    await page.keyboard.press('Escape')
    await button(page,'论文详情').click()
    const feeds = async () => (await (await west.request.get(app.base+'/api/subscriptions')).json()).feeds
    const [saved] = await feeds()
    expect(saved.config.timeZone).toBe('America/Los_Angeles')
    await expect(page.locator('.sub-dates')).toContainText(stamp(+version,saved.config.timeZone))
    await expect(page.locator('.sub-dates')).toContainText(date.slice(0,10)+' UTC')
    east = await browser.newContext({timezoneId:'Asia/Tokyo',locale:'zh-CN',storageState:await west.storageState()})
    const tokyo = await east.newPage()
    await tokyo.goto(app.base+'/subscriptions?feed='+saved.id)
    await button(tokyo,'往期简报').click()
    await expect(tokyo.locator('.sub-next')).toContainText('09:30 · America/Los_Angeles')
    await expect(tokyo.locator('.sub-next')).toContainText(stamp(saved.next,'Asia/Tokyo'))
    await tokyo.keyboard.press('Escape')
    await button(tokyo,'论文详情').click()
    await expect(tokyo.locator('.sub-dates')).toContainText(stamp(+version,'Asia/Tokyo'))
    await expect(tokyo.locator('.sub-dates')).toContainText(date.slice(0,10)+' UTC')
    await button(tokyo,'调整订阅').click()
    await tokyo.locator('.sub-adjust summary').first().click()
    await expect(tokyo.getByLabel('订阅时区')).toHaveValue('America/Los_Angeles')
    await expect(tokyo.locator('.sub-local')).toContainText(stamp(saved.next,'Asia/Tokyo'))
    await tokyo.setViewportSize({width:375,height:812})
    expect(await tokyo.locator('.sub-editor').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBeTruthy()
    expect(await tokyo.locator('.sub-editor-body').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBeTruthy()
    await tokyo.keyboard.press('Escape')
    expect((await feeds())[0].next).toBe(saved.next)
  } finally {
    await east?.close()
    await west.close()
    await app.stop()
  }
})

test('a one-line conversation proposes, revises and confirms a plan, then screens abstracts by intent',async ({page}) => {
  const previous = globalThis.fetch
  const date = new Date().toISOString().slice(0,10)
  const calls = [], scans = []
  globalThis.fetch = async (url,opts) => {
    if (String(url).startsWith('https://agent.example.test/')) {
      const data = JSON.parse(opts.body)
      const request = JSON.parse(data.messages[0].content)
      calls.push(request)
      const response = request.articles ? {matches:[{
        index:request.articles.find(x=>x.title.startsWith('A paper')).index,relevance:23,contribution:14,support:8,
        topic:1,milestone:0,facts:[{field:'控制信号',quote:'after an action'}],
        reason:'比较动作改变后不同的环境轨迹，直接检验交互预测。',evidence:'predict paths after an action',
      }]} : request.history.length ? {
        reply:'改为每周五早上九点，优先检查真实设备上的交互验证。',changes:{weekday:5,time:'09:00',limit:5,focus:'追踪动作条件下的环境预测，优先真实设备上的闭环验证。'},
      } : {
        reply:'我会关注能根据动作推演环境变化的研究，先从跨学科索引收集论文，排除单纯的视频美化。',
        changes:{name:'世界模型',query:'world model, learned simulator',focus:'优先关注可交互的环境预测与闭环验证。',profile:'compute',sources:['openalex'],time:'09:30',research:{
            goal:'验证动作改变后的环境轨迹',milestones:['闭环预测'],priority:['真实设备'],exclude:['离线美化'],
            topics:[{level:'A',name:'受控模拟',test:'需预测动作后果',terms:['learned simulator']},
              {level:'B',name:'轨迹评测',test:'验证交互',terms:['action benchmark']},
              {level:'C',name:'设备迁移',test:'验证可迁移性',terms:['transfer experiment']}],
            weekly:1,fields:['控制信号','延迟'],watch:['Paper Ferry'],categories:[],
          }},
      }
      return Response.json({content:[{type:'text',text:JSON.stringify(response)}],usage:{input_tokens:20,output_tokens:30}})
    }
    if (String(url).startsWith('https://api.openalex.org/')) {
      scans.push(url)
      return Response.json({meta:{count:2},results:[
        {id:'https://openalex.org/W998021',publication_date:date,title:'World model as a label in a stamp catalog'},
        {id:'https://openalex.org/W998022',publication_date:date,title:'A paper ferry in a virtual pond',
          abstract_inverted_index:{We:[0],predict:[1],paths:[2],after:[3],an:[4],action:[5]}}
      ]})
    }
    return previous(url,opts)
  }
  const app = await boot({MIRALEAF_AI_BACKEND:'direct',DEEPSEEK_BASE_URL:'https://agent.example.test',DEEPSEEK_API_KEY:'test-only'}).finally(()=>{globalThis.fetch=previous})
  try {
    await page.request.post(app.base+'/api/auth/register',{data:{email:'pond@example.test',name:'试读',password:'test-paper-ferries',uiLanguage:'zh'}})
    const feeds = async()=> (await (await page.request.get(app.base+'/api/subscriptions')).json()).feeds
    const say = async message => {
      await page.locator('.sub-compose textarea').fill(message)
      await page.locator('.sub-compose textarea').press('Enter')
    }
    await page.setViewportSize({width:1440,height:900})
    await page.goto(app.base+'/subscriptions')
    const shot = async file => {
      if (process.env.MIRALEAF_CATALOG_SHOTS) await page.screenshot({path:process.env.MIRALEAF_CATALOG_SHOTS+'/'+file+'.png',animations:'disabled'})
    }
    await expect(page.getByRole('heading',{name:'你想持续关注什么？'})).toBeVisible()
    await expect(page.locator('.sub-presets, #sub-settings, .sub-plan-card')).toHaveCount(0)
    await shot('subscription-ask')
    await say('我想要世界模型相关的内容')
    await expect(page.locator('.sub-plan-card')).toContainText('世界模型')
    await expect(page.locator('.sub-plan-card')).toContainText('Agent 语义筛选')
    await expect(page.locator('.sub-plan-card')).toContainText('OpenAlex')
    await expect(page.locator('.sub-scope')).toBeHidden()
    await page.locator('.sub-adjust summary').first().click()
    await expect(page.locator('.sub-scope')).toContainText('受控模拟')
    const price = page.locator('.sub-plan-card .sub-cost summary')
    await expect(price).toContainText('首期预计约')
    const original = await price.textContent()
    await page.getByLabel('每期最多筛选的候选篇数').selectOption('15')
    expect(await price.textContent()).not.toEqual(original)
    await page.getByLabel('每期最多筛选的候选篇数').selectOption('60')
    await price.click()
    await page.locator('.sub-reference input').fill('2000000')
    const medium = await price.textContent()
    await page.getByLabel('论文指标引文',{exact:true}).uncheck()
    expect(await price.textContent()).not.toEqual(medium)
    const reduced = await price.textContent()
    await page.getByLabel('负责人和履历',{exact:true}).uncheck()
    expect(await price.textContent()).toEqual(reduced)
    await page.getByLabel('负责人和履历',{exact:true}).check()
    await page.getByLabel('论文指标引文',{exact:true}).check()
    await page.getByLabel('每期新增或修订').fill('0')
    await expect(price).toContainText('0 token')
    await page.getByLabel('每期新增或修订').fill('5')
    await expect(price).toContainText('占试算额度')
    await price.click()
    await page.locator('.sub-adjust summary').first().click()
    await say('每周五上午九点，优先真机实验，最多五篇')
    await expect(page.locator('.sub-plan-card')).toContainText('周五 09:00')
    expect(calls[1].history[0].message).toContain('世界模型')
    expect(calls[1].current.sources).toEqual(['openalex'])
    await expect(button(page,'确认订阅')).toBeInViewport({ratio:1})
    await shot('subscription-agent-plan')
    await page.locator('.sub-compose textarea').fill('还有一项修改')
    await expect(button(page,'确认订阅')).toBeDisabled()
    await page.locator('.sub-compose textarea').fill('')
    await page.setViewportSize({width:375,height:812})
    await shot('subscription-agent-mobile')
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(375)
    expect(await feeds()).toHaveLength(0)
    expect(scans).toHaveLength(0)
    await button(page,'确认订阅').click()
    await expect(page.locator('.sub-paper h2')).toContainText('paper ferry')
    await expect(page.locator('.sub-why')).toContainText('Agent 推荐理由')
    await expect(page.locator('.sub-why blockquote')).toHaveText('predict paths after an action')
    await page.locator('.sub-why .sub-audit summary').click()
    await expect(page.locator('.sub-why .sub-audit')).toContainText('after an action')
    await button(page,'往期简报').click()
    await expect(page.locator('.sub-summary .sub-cost')).toContainText('本期约用')
    await page.keyboard.press('Escape')
    await button(page,'论文详情').click()
    await expect(page.locator('.sub-checks')).toContainText('录用状态未独立核实')
    await expect(page.locator('.sub-why .sub-audit')).toContainText('未取得可核对引文 · 延迟')
    expect(calls[2].research.priority).toEqual(['真实设备'])
    expect(calls[2].articles).toHaveLength(2)
    expect(calls[2].focus).toContain('真实设备')
    expect(scans).toHaveLength(1)
    const [saved] = await feeds()
    expect(saved.config).toMatchObject({name:'世界模型',sources:['openalex'],weekday:5,time:'09:00',limit:5,semantic:true})
    await button(page,'调整订阅').click()
    await expect(page.locator('.sub-plan-card')).toContainText('周五 09:00')
    await page.keyboard.press('Escape')
    await button(page,'新建订阅').click()
    await expect(page.locator('.sub-compose textarea')).toHaveValue('')
    await page.keyboard.press('Escape')
    expect(await feeds()).toHaveLength(1)
  } finally { await app.stop() }
})

test('only saved feed items reach co-authors and survive as citations in an exported project', async ({ page, browser }) => {
  // 只模拟外部论文源。真实的服务器定时器、文献库、两个会话和导出的文件贯穿整个测试。
  const previous = globalThis.fetch
  const titles = ['Tactile sensing in toy gliders', 'Tactile sensing on paper wings']
  // 文章必须早于扫描开始时间，避免毫秒级的时钟差使它被归为未来发表。
  const when = new Date(Date.now() - 60000).toISOString()
  let round = 0
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://arxiv.org/')) return sampleFigure(url)
    if (String(url).startsWith('https://export.arxiv.org/')) {
      const papers = titles.slice(0, 1 + round).map((title, i) =>
        '<entry><id>https://arxiv.org/abs/2611.991' + i + '1v1</id><title>' + title +
        '</title><updated>' + when + '</updated><published>' + when +
        '</published><author><name>Rowan Lake</name></author><summary>Tactile sensing in a folding trial.</summary></entry>')
      return new Response('<feed>' + papers.join('') + '</feed>')
    }
    if (String(url).startsWith('https://api.crossref.org/')) return Response.json({ message: { items: [] } })
    if (String(url).startsWith('https://')) return new Response('', { status: 404 })
    return previous(url, init)
  }
  const app = await boot().finally(() => { globalThis.fetch = previous })
  const other = await browser.newContext()
  try {
    const owner = client(app.base), writer = client(app.base)
    await owner.register('pilot@example.test', 'Pilot')
    await writer.register('collaborator@example.test', 'Writer')
    for (const [user, context] of [[owner, page.context()], [writer, other]]) {
      const [name, value] = user.cookie.split('=')
      await context.addCookies([{ name, value, url: app.base }])
    }
    const { id: collection } = (await owner.post('/api/library/collections', { name: 'Flight lab' })).data
    const items = '/api/library/collections/' + collection
    await owner.post(items + '/members', { email: 'collaborator@example.test', role: 'editor' })
    expect((await writer.post('/api/library/invitations/' + collection + '/accept')).status).toBe(200)
    await page.goto(app.base + '/subscriptions')
    const say = async text => {
      const box = page.locator('.sub-compose textarea')
      await box.fill(text)
      await box.press('Enter')
    }
    await say('我想要触觉相关的内容')
    await expect(page.locator('.sub-plan-card')).toBeVisible()
    await say('每天早上八点，只看 arXiv，最多两篇')
    await expect(page.locator('.sub-plan-card')).toContainText('08:00')
    expect((await owner.get('/api/subscriptions')).data.feeds).toEqual([])
    await button(page, 'Confirm subscription').click()
    const title = page.locator('.sub-paper h2')
    await expect(title).toContainText(titles[0], { timeout: 20000 })
    await expect(page.locator('.sub-figure-view img')).toHaveJSProperty('naturalWidth', 480)
    await expect(page.locator('.flow-day time')).toHaveText(/^[A-Z][a-z]+ \d+, \d{4}$/)
    await expect(page.getByText(/Inbox|Unread/)).toHaveCount(0)
    await button(page,'Source').click()
    await expect(page.locator('.flow-source')).toContainText('First submitted')
    await button(page,'Back to list').click()
    await expect(page.locator('.flow-document')).toHaveCount(0)
    await expect(page.locator('.flow-paper .sub-figure')).toHaveText('')
    await expect(page.getByText(/Key figure|Full caption|View in paper/)).toHaveCount(0)
    await page.locator('.sub-star').click()
    await expect(page.locator('.sub-star')).toHaveAttribute('aria-pressed', 'true')
    expect((await writer.get(items + '/items')).data).toEqual([])
    const save = async () => {
      const paper=page.locator('.flow-paper').filter({hasText:titles[round]})
      await paper.getByLabel('Save to', { exact: true }).selectOption(collection)
      await paper.locator('.flow-collect').click()
      await expect(paper.locator('.flow-saved')).toBeVisible()
    }
    await save()
    const [feed] = (await owner.get('/api/subscriptions')).data.feeds
    expect((await writer.get('/api/subscriptions')).data.feeds).toEqual([])
    expect((await writer.get('/api/subscriptions/' + feed.id)).status).toBe(404)
    // 仅将测试库的下次执行时间提前，第二期由服务自身唤醒。
    round++
    app.sql.run('UPDATE subscriptions SET next_run=? WHERE id=?', Date.now() - 1000, feed.id)
    await expect.poll(async () => (await owner.get('/api/subscriptions')).data.feeds[0].total,
      { timeout: 35000, intervals: [500, 1000] }).toBe(2)
    await page.reload()
    await expect(title).toHaveCount(2)
    await expect(page.locator('.flow-day')).toHaveCount(1)
    await save()
    expect((await writer.get(items + '/items')).data.map(item => item.title).sort()).toEqual([...titles].sort())
    await page.close()

    const { id } = (await owner.post('/api/projects', { name: 'Paper wing trials', template: 'paper' })).data
    const { token } = (await owner.post('/api/projects/' + id + '/invites', { role: 'editor' })).data
    expect((await writer.post('/api/invites/' + token + '/accept')).status).toBe(200)
    const coauthor = await other.newPage()
    await coauthor.goto(app.base + '/project/' + id)
    const paragraph = coauthor.locator('.vx-page p.vp').filter({ hasText: 'Self-supervised pretraining' }).first()
    await coauthor.locator('[data-tool="refs"]').click()
    await coauthor.locator('.refs-collection').selectOption(collection)
    const row = coauthor.locator('.refs-item').filter({ hasText: titles[0] })
    await expect(row).toBeVisible()
    await paragraph.click({ position: { x: 12, y: 8 } })
    await paragraph.evaluate(node => {
      getSelection().selectAllChildren(node)
      getSelection().collapseToEnd()
    })
    await button(row, 'Cite').click()
    await expect(row.locator('.refs-tag.ok')).toContainText('×1', { timeout: 15000 })
    const key = (await row.locator('.refs-tag.ok').innerText()).split('×')[0].trim()
    await coauthor.locator('[data-tool="submit"]').click()
    await button(coauthor, 'Export').click()
    const [file] = await Promise.all([coauthor.waitForEvent('download'), coauthor.locator('[data-export=zip]').click()])
    const zip = unzipSync(await readFile(await file.path()))
    expect(strFromU8(zip['sections/introduction.tex']).split('\\cite{' + key + '}')).toHaveLength(2)
    expect(strFromU8(zip['refs.bib'])).toContain(titles[0])
    expect(strFromU8(zip['refs.bib'])).not.toContain(titles[1])
  } finally {
    await other.close()
    await app.stop()
  }
})
