import {test, expect} from '@playwright/test'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {boot} from '../test/helpers.mjs'
import {meetingDraft} from '../shared/capture-processing.js'

const source=`会议主题：纸翼实验室 · 第二轮试飞评审
会议时间：2026 年 12 月 16 日　14:00 – 14:36
参会人：阿澄、小岚、闻舟
[00:18] 这次的重点是找到适合课堂复现的纸翼折法，让不同小组用同一套方法比较滑翔距离。
[01:30] 议题：实验设计
[01:45] 释放高度：所有小组统一从一米五的高度松手，避免初始推力影响结果。
[04:36] 纸张选择：同一批次的纸张裁成相同尺寸，折痕位置由模板定位。
[06:20] 我们决定保留宽翼和窄翼两种折法，用同一套投放架复测。
[09:10] 议题：试飞样本
[09:28] 样本分配：宽翼 50%，窄翼 30%，对照组 20%。
[12:35] 环境记录：每次试飞前记录窗户开合状态和风速计读数。
[17:18] 议题：课堂展示
[17:26] 展示方式：在同一张坐标图上叠加两种纸翼的飞行轨迹，标记落点偏差。
[20:07] 小组分工：一人操作投放架，一人读数，其余同学观察轨迹。
[22:46] 侧风超过多少时需要暂停试飞？
[25:35] 阿澄负责在周四前完成投放架校准，记录释放高度。
[29:14] 小岚负责准备两套折叠模板，附上尺寸和材料说明。
[34:05] 闻舟负责整理试飞数据，周五发送给各组。`

test('meeting report, source positions, editable tasks, library and print layout',async({page},testInfo)=>{
  const app=await boot()
  try {
    const register=await page.request.post(app.base+'/api/auth/register',{data:{
      name:'Paper test',email:'flight-notes@example.test',password:'glider-local-demo',uiLanguage:'zh'
    }})
    const {csrf}=await register.json()
    const {personal}=await (await page.request.get(app.base+'/api/library')).json()
    const note=async content=>(await (await page.request.post(app.base+'/api/library/collections/'+personal+'/items',{
      headers:{'x-csrf-token':csrf},data:{kind:'note',title:content===source?'试飞原文':'同步纪要',note:content}
    })).json()).item
    const open=item=>page.goto(app.base+'/library?c='+personal+'&item='+item.id)
    await open(await note(source))
    const details=page.locator('.capture-draft')
    await details.locator('summary').click()
    await details.getByRole('button',{name:'会议纪要'}).click()
    const report=page.locator('.mn-report')
    const reader=page.locator('.minutes-reader')
    await expect(report.locator('h1')).toContainText('纸翼实验室')
    await expect(report.locator('.mn-part .mn-chart')).toHaveCount(1)
    await expect(report.getByRole('checkbox')).toHaveCount(3)
    await page.evaluate(()=>document.fonts.ready)
    await reader.screenshot({path:testInfo.outputPath('desktop.png')})
    await report.locator('.mn-tile').first().click()
    await report.locator('.mn-decision a.mn-time').click()
    await expect(reader.locator('mark')).toContainText('宽翼和窄翼')
    await reader.getByRole('button',{name:'会议纪要'}).click()
    await report.getByRole('checkbox').first().click()
    await expect(report.locator('.mn-counter')).toHaveText('1 / 3')
    await reader.getByRole('button',{name:'编辑',exact:true}).click()
    await expect(reader.locator('textarea')).toHaveValue(/- \[x\] \[25:35\]/)
    await reader.getByRole('button',{name:'会议纪要'}).click()
    for (const width of [320,390]) {
      await page.setViewportSize({width,height:844})
      await expect.poll(()=>reader.evaluate(el=>el.scrollWidth<=el.clientWidth && [...el.querySelectorAll('.minutes-body,.minutes-tools,.mn-report')].every(e=>e.scrollWidth<=e.clientWidth))).toBe(true)
      if (width===390) {
        await reader.locator('.minutes-body').evaluate(e=>e.scrollTop=0)
        await reader.screenshot({path:testInfo.outputPath('phone.png')})
      }
    }
    await page.setViewportSize({width:1230,height:980})
    await page.evaluate(()=>{window.print=()=>document.body.append(document.querySelector('.mn-print').cloneNode(true))})
    await reader.getByRole('button',{name:'打印或保存为 PDF'}).click()
    await expect(page.locator('.mn-print')).toHaveCount(1)
    const bytes = await page.pdf({path:testInfo.outputPath('minutes.pdf'),printBackground:true,preferCSSPageSize:true})
    const pdf = getDocument({data:new Uint8Array(bytes),useSystemFonts:false})
    try {
      const doc = await pdf.promise
      const pages = []
      for (let n=1;n<=doc.numPages;n++) {
        const part = await doc.getPage(n)
        pages.push((await part.getTextContent()).items.map(item=>item.str).join('').replace(/\s+/g,''))
      }
      expect(pages[0]).toContain('纸翼实验室')
      expect(pages.join('')).toContain('闻舟负责整理试飞数据')
      expect(pages.join('')).not.toContain('用草稿替换编辑区内容')
    } finally { await pdf.destroy() }
    await open(await note(meetingDraft(source)))
    await page.getByRole('button',{name:'阅读会议纪要'}).click()
    await expect(reader.locator('.mn-meta')).toContainText('小岚')
    await expect(reader.locator('.mn-source')).toHaveCount(0)
  } finally { await app.stop() }
})
