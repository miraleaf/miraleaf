import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {captureRuntime} from '../desktop/captures.mjs'
import {transcribeCapture,organizeRecording} from '../desktop/recording.mjs'
import {minutesResponse,minutesRequests,composeOutline,outlineBatches} from '../shared/meeting-outline.js'
import {meetingDraft} from '../shared/capture-processing.js'
import {minuteReport} from '../shared/minutes.js'

test('resume inside a long file and keep absolute times across speech batches and silent parts',async()=>{
  const batches=[
    {seconds:300,clips:[{part:1,start:0}],nextPart:1,nextSecond:300,text:'[00:04:56.000 --> 00:04:59.000] test one'},
    {seconds:24,clips:[{part:1,start:0},{part:2,start:10},{part:3,start:18}],nextPart:4,nextSecond:0,
      rows:[{start:3,text:'test two'},{start:18.5,text:'test three'}]},
    {seconds:12,clips:[{part:4,start:0}],text:'[00:00:02.000 --> 00:00:08.000] end'},
  ]
  const requests=[]
  const result=await transcribeCapture(4,async a=>{requests.push([a.part,a.second]);return batches.shift()},()=>{})
  assert.deepEqual(requests,[[1,0],[1,300],[4,0]])
  assert.deepEqual(result.segments.map(s=>s.start),[0,310,318,324])
  assert.equal(result.segments[1].text,'')
  assert.equal(result.segments[0].cues[1].start,303)
  assert.equal(result.lines.at(-1),'[00:05:26] end')
  await assert.rejects(transcribeCapture(1,async()=>({seconds:2,clips:[{part:1,start:0}],nextPart:1,nextSecond:0,text:''}),()=>{}),/audio/)
})

test('local runtime uses installed multilingual weights ahead of bundled Tiny and respects explicit settings',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'miraleaf-speech-check-'))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const speech=path.join(dir,'speech')
  await fs.mkdir(speech)
  await fs.writeFile(path.join(dir,'ggml-tiny.bin'),'')
  const preferred=path.join(speech,'ggml-medium.bin')
  await fs.writeFile(preferred,'')
  assert.equal(captureRuntime(dir,{},dir).whisperModel,preferred)
  assert.equal(captureRuntime(dir,{MIRALEAF_WHISPER_MODEL:'chosen'},dir).whisperModel,'chosen')
  assert.equal(await organizeRecording('text','draft','zh',null,()=>{}),'draft')
})

test('same evidence on phone and desktop, preserve qualifiers, tasks and timestamps and reject invented outcomes',()=>{
  const source=['主题：纸船试航','[00:01] 纸船经过两轮水池试航。','[00:20] 纸船防水率接近72%。','[00:45] 改为涂层后，纸船防水率达到91%。',
    '[01:00] 暂时没有发现漏水。','[01:18] 纸船仍需要晾干。','[01:46] 今后建议延长试航时间。','[02:04] 推荐继续测试纸船的稳定性。',
    '[02:20] 建议保留原来的设计。','[02:30] 待办：明天整理图片。'].join('\n')
  const draft=meetingDraft(source,'meeting','zh')
  const answer=['1-3|水池试航|纸船防水率从72%提高至91%。','4-5|漏水情况|暂时没有发现漏水，纸船仍需要晾干。',
    '6-8|设计建议|建议保留原来的设计，并延长试航时间。',
    '1-2|新读数|纸船防水率达到97%。','1-2|编造|已决定批准纸船生产。','14-16|无效|推荐继续测试纸船的稳定性。'].join('\n')
  const result=minutesResponse(source,draft,'zh',[answer])
  assert.notEqual(result,draft)
  assert.equal(result,composeOutline(source,draft,[{batch:outlineBatches(source)[0],answer}],'zh'))
  assert.match(result,/纸船防水率从约72%提高至91%/)
  assert.match(result,/\[01:00\] 暂时没有发现漏水/)
  assert.equal(minuteReport(result).tasks.length,1)
  assert.doesNotMatch(result,/97%|批准纸船|无效/)
  assert.equal(minutesResponse(source,draft,'zh',[answer.split('\n')[0]]),draft)
  assert.equal(minutesResponse(source,draft,'zh',[]),draft)
  const long=Array.from({length:60},()=>source).join('\n')
  assert.ok(minutesRequests(long,'zh').length>1)
  assert.equal(minutesResponse(long,draft,'zh',[answer]),draft)
})


test('accept an equivalent negative paraphrase and isolate conflicts in reported measurements',()=>{
  const source=['[00:01] 纸船试航还没有办法测出纸面湿度。','[00:20] 纸船通过率为31%。',
    '[00:25] 改造后提升7%至接近51%。','[00:39] 外层纸张厚度为0.04毫米。','[00:44] 内层是外层的一半，为0.001毫米。'].join('\n')
  const answer=['1-1|试航|纸船试航难以测出纸面湿度。','1-1|错误|纸船试航已经能够测出纸面湿度。',
    '2-3|通过率|改造后纸船通过率提升7%至51%。'].join('\n')
  const text=minutesResponse(source,meetingDraft(source),'zh',[answer])
  const [main,checks]=text.split('## 待确认')
  assert.match(main,/纸船试航难以测出纸面湿度/)
  assert.doesNotMatch(main,/已经能够|提升7%/)
  assert.match(main,/改造后纸船通过率达到约51%/)
  assert.match(checks,/31% → 51%，口述提升 7%/)
  assert.match(checks,/一半.*0\.04、0\.001/)
})

test('minutes API requires explicit consent and a browser session, only submits spoken rows and survives provider failure',async t=>{
  const {boot,client}=await import('./helpers.mjs')
  const {startMockLlm}=await import('./mock-llm.mjs')
  const llm=await startMockLlm()
  t.after(()=>llm.close())
  const app=await boot({MIRALEAF_AI_BACKEND:'direct',DEEPSEEK_API_KEY:'sample',DEEPSEEK_BASE_URL:llm.url})
  t.after(()=>app.stop())
  const user=client(app.base), route='/api/captures/minutes'
  const transcript='[00:02] 纸船通过了水池试航。\n[00:28] 建议保留纸船设计。'
  const [body]=minutesRequests(transcript,'zh')
  assert.notEqual((await user.post(route,body)).status,200)
  await user.register('notebook@example.test')
  for (const bad of [{...body,consent:false},{...body,audio:'media'},{...body,rows:['a\nb']},{...body,rows:Array(21).fill('x'.repeat(215))}])
    assert.ok([400,413].includes((await user.post(route,bad)).status))
  assert.equal(llm.requests.length,0)
  const token=(await user.post('/api/tokens',{scope:'full',name:'test'})).data.token
  assert.equal((await client(app.base).post(route,body,{authorization:'Bearer '+token})).status,403)
  llm.queue({final:'1-1|试航结果|纸船通过了水池试航。\n2-2|保留设计|建议保留纸船设计。'})
  const request=async payload=>(await user.post(route,payload)).data
  const draft=meetingDraft('主题：内部笔记\n'+transcript)
  const result=await organizeRecording(transcript,draft,'zh',request,()=>{})
  assert.match(result,/### 试航结果/)
  assert.match(result,/主题：内部笔记/)
  assert.deepEqual(JSON.parse(llm.requests.at(-1).body.messages[0].content),body.rows)
  assert.doesNotMatch(JSON.stringify(llm.requests.at(-1)),/内部笔记|00:28/)
  llm.queue({final:'unfinished',stop:'max_tokens'})
  assert.equal(await organizeRecording(transcript,draft,'zh',request,()=>{}),draft)
  assert.equal(await organizeRecording(transcript,draft,'zh',async()=>{throw Error('offline')},()=>{}),draft)
})
