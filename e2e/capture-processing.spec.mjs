import { test, expect } from '@playwright/test'
import { boot } from '../test/helpers.mjs'
import { meetingDraft, documentDraft } from '../shared/capture-processing.js'

test('organize a synced capture with the same generator as iOS, review before saving', async ({ page }) => {
  const app = await boot()
  try {
    const login = await page.request.post(app.base + '/api/auth/register', {data:{
      name:'Folded wing lab', email:'leaf-wind@example.test', password:'local-glider-test', uiLanguage:'en',
    }})
    const { csrf } = await login.json()
    const { personal } = await (await page.request.get(app.base+'/api/library')).json()
    const note = '[00:40] We agreed to test the paper wing. Who will log the readings?\n[07:12] Lift is the key question.\na = 1/2'
    const saved = await page.request.post(app.base+'/api/library/collections/'+personal+'/items',{
      headers:{'x-csrf-token':csrf}, data:{kind:'note',title:'Wind tunnel meeting',note},
    })
    const {item} = await saved.json()
    await page.goto(app.base+'/library?c='+personal+'&item='+item.id)
    const details = page.locator('.capture-draft')
    await details.locator('summary').click()
    for (const [mode,name] of [['meeting','Meeting minutes'],['lecture','Lecture outline'],['tex','LaTeX']]) {
      await details.getByRole('button',{name}).click()
      const expected=mode==='tex' ? documentDraft([{lines:note.split('\n').map(text=>({text}))}]).source : meetingDraft(note,mode,'en')
      if (mode==='meeting') {
        const reader=page.locator('.minutes-reader')
        await expect(reader.locator('.mn-report h1')).toHaveText('Wind tunnel meeting')
        await reader.getByRole('button',{name:'Edit',exact:true}).click()
        await expect(reader.locator('textarea')).toHaveValue(expected)
        await reader.getByRole('button',{name:'Close',exact:true}).click()
      }
      await expect(details.locator('textarea')).toHaveValue(expected)
    }
    const download = page.waitForEvent('download')
    await details.getByRole('button',{name:'.tex'}).click()
    expect((await download).suggestedFilename()).toBe('capture.tex')
    await details.getByRole('button',{name:'Replace editor text with draft'}).click()
    await expect(page.locator('.library-detail textarea').filter({visible:true}).last()).toHaveValue(/\\frac\{1\}\{2\}/)
    const record=await (await page.request.get(app.base+'/api/library/items/'+item.id)).json()
    expect(record.note).toBe(note)
  } finally { await app.stop() }
})
