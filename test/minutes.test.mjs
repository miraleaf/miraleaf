import test from 'node:test'
import assert from 'node:assert/strict'
import { meetingDraft } from '../shared/capture-processing.js'
import { minuteReport, isMinutes, toggleMinuteTask } from '../shared/minutes.js'
import { minutesMarkup } from '../shared/minutes-page.js'
import { spokenLines, summaryPrompt, localSummary } from '../shared/spoken-minutes.js'

test('organize meeting metadata, topics, literal sources and local action status',()=>{
  const source = [
    '会议主题：纸桥测试','参会人：小杉、南星','会议时间：周五下午',
    '[00:01] 议题：材料','[00:10] 纸张：每组两张纸。','[01:00] 议题：承重测试',
    '[01:04] 比例：短桥 40%，长桥 60%。','[02:12] 我们决定采用同一套砝码。',
    '[02:50] 小杉负责检查天平。','[03:00] 谁负责记录？',
  ].join('\n')
  const md=meetingDraft(source)
  assert.ok(isMinutes(md))
  const {info,sections,tasks}=minuteReport(md)
  assert.deepEqual(info,{title:'纸桥测试',people:'小杉、南星',date:'周五下午'})
  const topics=sections.find(s=>s.kind==='discussion').rows
  assert.deepEqual(topics.map(r=>r.topic),['材料','承重测试'])
  assert.deepEqual(topics[1].chart.map(v=>v.percent),[40,60])
  assert.equal(tasks.length,1)
  assert.equal(tasks[0].owner,'小杉')
  assert.equal(tasks[0].stamp,'02:50')
  const done=toggleMinuteTask(md,tasks[0].line)
  assert.ok(minuteReport(done).tasks[0].done)
  assert.equal(toggleMinuteTask(done,tasks[0].line),md)
  assert.equal(toggleMinuteTask(md,0),md)
  assert.equal(toggleMinuteTask(md,-1),md)
  assert.equal(minuteReport(md).sections.find(s=>s.kind==='open').rows[0].text,'谁负责记录？')
  const html=minutesMarkup(md,{audio:true,source:true})
  assert.ok(html.includes('miraleaf-minute://seek/170'))
  assert.ok(html.includes('miraleaf-minute://source/0'))
  assert.ok(!minutesMarkup(done,{readOnly:true}).includes('miraleaf-minute://'))
})

test('do not create percentage charts or attendees without explicit evidence',()=>{
  for (const text of ['甲组 20%，乙组 30%','甲组 50%，甲组 50%','甲组 1 小时，乙组 99%','减少 30% 和 70%','甲组 120%，乙组 -20%']) {
    const {info,sections}=minuteReport('## 讨论要点\n- '+text)
    assert.ok(!sections[0].rows[0].chart)
    assert.equal(info.people,undefined)
  }
  assert.ok(!isMinutes('## 重点\n- 纸桥\n## 复习问题\n- 为什么能承重？\n## 时间线\n- [00:15] 纸桥'))
  assert.ok(!isMinutes('第三周的小组记录'))
})

test('arbitrary edits are inert in the shared report and task toggles retain line endings',()=>{
  const md = '# <img src=x>\r\n## <script>alert(1)</script>\r\n  - [ ] [1:02:03] <a href="javascript:1">x</a>\r\n'
  const html = minutesMarkup(md,{language:'en',source:true})
  assert.doesNotMatch(html,/<img|<script|href="javascript:/i)
  assert.match(html,/&lt;img src=x&gt;/)
  assert.match(html,/miraleaf-minute:\/\/seek\/3723/)
  assert.equal(toggleMinuteTask(md,2),md.replace('[ ]','[x]'))
  const plain = minuteReport('## Decision log\n### Subject\n- A plain note.\n- **Summary**: record this.')
  assert.equal(plain.sections[0].rows[1].label,'Summary')
  assert.equal(plain.sections[0].rows[1].topic,'Subject')
})

test('a long meeting without announced topics still keeps evidence after the introduction',()=>{
  const md=meetingDraft(Array.from({length:72},(_,i)=>'[0:'+String(Math.floor(i/2)).padStart(2,'0')+':00] 模型测量样本 '+i+'。').join('\n'))
  assert.match(md,/模型测量样本 60/)
  assert.ok(minuteReport(md).sections.some(s=>s.kind==='discussion'))
})

test('short spoken reports keep numerical evidence, caveats and the closing recommendation',()=>{
  const input = [
    '[00:00] 我们今天讨论一个关于纸桥的议题。','[00:04] 呃，就是','[00:12] 首先先考虑为什么要换纸。',
    '[00:32] 原来成功率只有百分之二十。','[00:50] 增加支架后提升百分之八，达到',
    '[00:53] 百分之五十。','[01:15] 这项研究没有公布完整结果。',
    '[02:41] 误差是零点零四毫米，另一种是一半，零点零零二。','[03:42] 支架成本是三十元。',
    '[04:10] 如果反复使用，建议选择可更换支架。',
  ].join('\n')
  const md = meetingDraft(input)
  const {info,sections,tasks} = minuteReport(md)
  assert.equal(info.title,'纸桥')
  const summary = sections.find(s=>s.kind==='summary').rows
  assert.ok(summary.some(r=>r.stamp==='00:32' && r.text.includes('成功率 20% → 50%，增幅待核对')))
  assert.ok(!summary.some(r=>r.text.includes('提升8%')))
  assert.equal(tasks.length,0)
  assert.ok(!sections.some(s=>s.kind==='decision'))
  const rows = sections.find(s=>s.kind==='discussion').rows
  assert.ok(rows.some(r=>r.stamp==='00:50' && r.text.includes('提升8%，达到50%')))
  assert.ok(rows.some(r=>r.stamp==='04:10' && r.text.includes('可更换支架')))
  assert.match(md,/支架成本是三十元/)
  assert.doesNotMatch(md,/呃|就是/)
  const checks = sections.find(s=>s.kind==='open').rows
  assert.deepEqual(checks.map(r=>r.stamp),['00:50','02:41'])
  assert.match(checks[0].text,/20% → 50%/)
  assert.match(checks[1].text,/0\.04、0\.002/)
  assert.match(minutesMarkup(md,{audio:true}),/miraleaf-minute:\/\/seek\/250/)
})

test('valid relative changes, half values and times are preserved without warnings',()=>{
  const source = '[00:00] 下午三点五分开始。\n[00:30] 初始成功率40%。\n[00:44] 提升50%，达到60%。\n[01:18] 误差0.04毫米，另一种是一半，0.02毫米。\n[01:53] 另一轮成功率百分之四十五点五。'
  const md=meetingDraft(source)
  assert.match(md,/三点五分/)
  assert.match(md,/45\.5%/)
  assert.doesNotMatch(md,/待确认/)
  assert.equal(meetingDraft('[00:05] 嗯。\n[00:07] 就是\n[00:19] (清嗓)\n[00:21] [silence]'),'')
  assert.deepEqual(spokenLines('手写行\n[00:00] a\n[00:21] b'),['手写行','[00:00] a','[00:21] b'])
})

test('device summary uses source timestamps and rejects new values, units, commitments and inverted meaning',()=>{
  const source = '[00:06] 纸桥重量为20克。\n[00:40] 纸桥没有通过测试。\n[00:53] 建议保留纸桥横梁。\n[01:20] 纸桥支架成本约30元。'
  assert.match(summaryPrompt(source),/^1\|纸桥重量为20克。/)
  for (const line of ['1|纸桥重量为21克。','1|纸桥重量为20米。','1|纸桥重量为20%。','2|纸桥通过测试。','3|决定保留纸桥横梁。','4|纸桥支架成本30元。','5|纸桥需要返工。','1|<script>纸桥重量</script>','1|[01:00] 纸桥重量为20克。']) {
    assert.equal(localSummary(source,line),'',line)
  }
  const checked=localSummary(source,'3|建议保留纸桥横梁。\n3|建议保留纸桥横梁。\n4|纸桥支架成本约30元。')
  assert.equal(checked,'## 本机摘要 · 待核对\n- [00:53] 建议保留纸桥横梁。\n- [01:20] 纸桥支架成本约30元。')
  const long=Array.from({length:180},(_,i)=>'[0:'+String(Math.floor(i/3)).padStart(2,'0')+':00] 纸桥的第 '+i+' 组对照测量。').join('\n')
  const prompt=summaryPrompt(long)
  assert.ok(prompt.length<1800)
  assert.match(prompt,/第 179 组/)
})
