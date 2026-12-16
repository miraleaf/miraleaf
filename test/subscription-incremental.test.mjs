import test from 'node:test'
import assert from 'node:assert/strict'
import { boot } from './helpers.mjs'
import { subscriptionCost } from '../shared/subscription-cost.js'
import { subscriptionDraft, editDraft } from '../shared/discovery.js'
import { createSubscriptions } from '../lib/subscriptions.mjs'
import { materialChange } from '../lib/subscription-incremental.mjs'
import { breakdown, measuredCall } from '../lib/subscription-meter.mjs'
import { createVerifier } from '../lib/subscription-verification.mjs'

const day = Date.parse('2026-08-04T09:00:00Z')
const research = {goal:'彩纸船的速度',milestones:['实测航速'],priority:['真实水池'],fields:['速度'],exclude:['纸飞机'],
  topics:[{level:'A',name:'船速',terms:['paper ferry'],test:'需要水池测试'}]}
const plan = {...subscriptionDraft('zh','Asia/Shanghai'),name:'彩纸船',query:'paper ferry',sources:['arxiv'],
  research,semantic:true,ai:true,enabled:false,limit:1}
const original = 'We measure speed on a garden pond.'
const added = 'New experiments on 24 boats improve accuracy by 12%.'
function paper(i,version=1,abstract=original,ms=day-1000) {
  return {source:'arxiv',matches:[],institutions:[],version,updatedAt:ms,updated:'2026-08-04',item:{
    title:'Paper ferry with sail number '+i,authors:['Glade Sand'],abstract,date:'2026-08-04',ids:{arxiv:'2608.'+(99000+i)}}}
}
async function fixture(t,rows,config={}) {
  const app = await boot()
  t.after(()=>app.stop())
  const sql=app.sql, user=sql.addUser({name:'Cloud Pond'})
  const requests=[]
  let ms=day
  const discovery={scan:async()=>({sources:[{source:'arxiv',count:rows.length,latestVersionAt:Math.max(0,...rows.map(r=>r.updatedAt))}],candidates:rows})}
  const ai={ready:()=>true,complete:async(_,req)=>{
    const q=JSON.parse(req.prompt)
    requests.push(q)
    if (requests.length===config.failAt) throw Error('network failure')
    const article=q.articles[0]
    const answer=q.research ? {matches:config.none ? [] : [{index:0,topic:1,milestone:0,reason:'水池数据',relevance:25,contribution:14,support:9,
      evidence:original,facts:[{field:'速度',quote:original}],change:article.previous ? added : undefined}]} :
      {overview:'本期有新进展',articles:[{index:0,evidence:original}]}
    return {text:JSON.stringify(answer),usage:{input_tokens:200,output_tokens:100},cost:600}
  }}
  const make = ()=>createSubscriptions({sql,ai,discovery,clock:()=>ms})
  const feed=make().configure(user,{...plan,...config}).id
  async function run(){
    ms+=60000
    const subs=make()
    subs.start(user,feed)
    await subs.idle()
    return subs.issue(user,feed)
  }
  return {sql,user,feed,requests,run,make}
}

test('no rebilling of rejected, unpushed or initial overflow candidates, even on a new service',async t=>{
  const rows=Array.from({length:65},(_,i)=>paper(i))
  const {requests,run,sql,user,make,feed}=await fixture(t,rows)
  const first=await run()
  assert.equal(first.summary.reviewed,60)
  assert.equal(first.summary.usage.screening,1200)
  assert.equal(first.summary.usage.reading,600)
  assert.equal(first.articles.length,1)
  assert.equal(requests.length,3)
  const second=await run()
  assert.equal(second.summary.incremental.cacheHits,59)
  assert.equal(second.summary.incremental.baseline,5)
  assert.equal(second.summary.reviewed,0)
  assert.equal(second.summary.usage.calls.length,0)
  assert.equal(second.articles.length,0)
  rows[2]=paper(2,2,original+' We fixed a typo.',day+30000)
  rows[3]=paper(3,2,original+' '+added,day+30000)
  rows.push(paper(88,1,original,day+30000))
  const third=await run()
  assert.equal(third.summary.reviewed,2)
  assert.equal(third.summary.incremental.minor,1)
  assert.equal(third.summary.incremental.updates,1)
  assert.equal(requests[3].articles.find(a=>a.version===2).previous,original)
  assert.equal((await run()).summary.reviewed,0)
  make().remove(user,feed)
  assert.equal(sql.get('SELECT count(*) AS n FROM subscription_screenings WHERE feed=?',feed).n,0)
})

test('empty first selection still advances, partial batches retry only missing records',async t=>{
  const rows=Array.from({length:45},(_,i)=>paper(i))
  const {run,requests}=await fixture(t,rows,{none:true,failAt:2})
  assert.equal((await run()).summary.partial,true)
  const next=await run()
  assert.equal(next.summary.reviewed,15)
  assert.equal(requests.at(-1).articles.length,15)
  assert.equal((await run()).summary.usage.screening,0)
  assert.equal(requests.length,3)
})

test('old issues establish source cutoff without claiming cached rejections',async t=>{
  const rows=[paper(1),paper(2)]
  const {run,sql,feed,requests}=await fixture(t,rows,{none:true})
  const first=await run()
  sql.run('DELETE FROM subscription_screenings WHERE feed=?',feed)
  sql.run("UPDATE subscription_runs SET summary=json_remove(summary,'$.incremental') WHERE id=?",first.run)
  rows.push(paper(99,1,original,day+3000))
  const next=await run()
  assert.equal(next.summary.incremental.baseline,2)
  assert.equal(next.summary.incremental.cacheHits,0)
  assert.equal(next.summary.reviewed,1)
  assert.equal(requests[1].articles[0].title,rows[2].item.title)
})

test('evidence extraction can be disabled while preserving the core grounding quote',async t=>{
  const {run,requests}=await fixture(t,[paper(1)],{checks:{facts:false}})
  const report=await run()
  assert.deepEqual(requests[0].research.fields,[])
  assert.deepEqual(report.articles[0].audit.facts,[])
  assert.equal(report.articles[0].judgment.evidence,original)
  assert.equal(report.summary.usage.modules.facts,0)
  const calls=[]
  const verify=createVerifier(async url=>{calls.push(url);return Response.json({message:{items:[]}})})
  const article=paper(1)
  await verify([article],AbortSignal.timeout(1500),[],{people:false,company:false,venue:false})
  assert.equal(calls.length,0)
  await verify([article],AbortSignal.timeout(1500),[],{people:false,company:false,venue:true})
  assert.equal(calls.length,1)
  assert.deepEqual(article.verification.requests,{venue:1})
})

test('minor changes and promises are free, metering partitions each charge once',()=>{
  assert.equal(materialChange(original,original+' We will release the dataset.'),false)
  assert.equal(materialChange(original,original.toUpperCase()),false)
  assert.equal(materialChange(original,original+' '+added),true)
  const usage=breakdown([measuredCall('screening',{cost:420,usage:{input_tokens:20,output_tokens:100},
    text:JSON.stringify({matches:[{reason:'a',facts:[{quote:original}]}]})})])
  assert.ok(usage.modules.facts>0)
  assert.equal(Object.values(usage.modules).reduce((a,b)=>a+b),420)
})

test('per-module forecasts isolate optional facts, calendar totals and free checks',()=>{
  const price=(checks,candidates=5,picks=1)=>subscriptionCost({...plan,checks},day,4,{candidates,picks})
  const regular=price({}), shorter=price({facts:false})
  assert.deepEqual(price({company:false,people:false,venue:false,repository:false}).delta,regular.delta)
  assert.deepEqual(price({},0).monthly,[0,0])
  assert.deepEqual(price({},1,0).delta.modules.reading,[0,0])
  assert.ok(regular.delta.total[1]<regular.first.total[0])
  for (const i of [0,1]) {
    assert.equal(regular.delta.total[i]-shorter.delta.total[i],regular.delta.modules.facts[i])
    assert.equal(regular.monthly[i],regular.delta.total[i]*regular.runs)
  }
  assert.deepEqual(editDraft(plan,'不要核验负责人，关闭论文证据，开启会议录用'),{checks:{people:false,facts:false,venue:true}})
})

test('a delivered paper requires a new claim even if its version changed',async t=>{
  const rows=[paper(1)]
  const {run,requests}=await fixture(t,rows)
  await run()
  rows[0]=paper(1,2,original+' Formatting corrected.',day+72000)
  assert.equal((await run()).summary.reviewed,0)
  assert.equal(requests.length,2)
  rows[0]=paper(1,3,original+' '+added,day+127000)
  const update=await run()
  assert.equal(update.articles[0].audit.change,added)
  assert.equal(update.articles[0].category,'revision')
  assert.equal((await run()).summary.reviewed,0)
})
