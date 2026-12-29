import test from 'node:test'
import assert from 'node:assert/strict'
import { boot } from './helpers.mjs'
import { createDiscovery } from '../lib/discovery.mjs'
import { createArxivApi } from '../lib/arxiv-api.mjs'
import { createSubscriptions, nextRun } from '../lib/subscriptions.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

const slot = Date.parse('2031-02-05T23:59:00Z')
const minute = 60000
const config = { ...subscriptionDraft('en','UTC'), enabled:true, name:'Folding lamps', query:'folding lamps',
  sources:['arxiv'], time:'23:59', weekday:-1, days:1, mode:'recent', ai:false, semantic:false, external:true }
const atom = '<feed><entry><id>http://arxiv.org/abs/3102.91234v1</id><title>Folding lamps in dry sand</title>' +
  '<author><name>Snow Vale</name></author><published>2031-02-05T12:00:00Z</published>' +
  '<updated>2031-02-05T12:00:00Z</updated><summary>We evaluate folding lamps in 18 trials compared with a baseline.</summary></entry></feed>'
const timeout = () => { throw new DOMException('private upstream URL', 'TimeoutError') }

async function fixture(t, source=timeout) {
  const app = await boot({}, {listen:false})
  const {sql}=app
  const user=sql.addUser({name:'Willow',email:'willow-retry@example.test'})
  const state={now:slot-minute, calls:0, source}
  const fetch=async url=>{
    assert.ok(url.startsWith('https://export.arxiv.org/'))
    state.calls++
    return state.source()
  }
  const discovery=createDiscovery(fetch,{gap:0,arxivApi:createArxivApi(fetch,0,()=>state.now)})
  const make=()=>createSubscriptions({sql,publicUrl:'https://app.example.test',ai:{ready:()=>false},discovery:{scan:discovery.scan},clock:()=>state.now})
  let service=make()
  const {id}=service.configure(user,config)
  const feed=()=>service.list(user).feeds[0]
  const issue=()=>service.issue(user,id)
  const tick=async (when=feed().next)=>{
    state.now=when
    service.tick()
    service.tick()
    await service.idle()
  }
  t.after(async()=>{await service.close(); await app.stop()})
  return {state,sql,user,id,service,feed,issue,tick,restart:async()=>{await service.close();service=make()}}
}

test('定时 arXiv 超时后跨天、重启仍补回原期，只交付一次并恢复正常日程',async t=>{
  const {state,feed,issue,tick,restart}=await fixture(t)
  await tick()
  assert.equal(issue().summary.sources[0].error,'timeout')
  assert.doesNotMatch(JSON.stringify(issue()),/private upstream/)
  assert.equal(feed().next,slot+2*minute)
  assert.equal(feed().retrying,true)
  await restart()
  await tick(slot+minute)
  assert.equal(state.calls,1)
  state.source=()=>new Response(atom)
  await tick()
  assert.equal(state.calls,2)
  assert.equal(issue().articles.length,1)
  assert.equal(issue().summary.until,'2031-02-05')
  assert.equal(issue().summary.retryAttempt,1)
  assert.equal(feed().total,1)
  assert.equal(feed().next,nextRun(config,slot))
  assert.ok(!feed().retrying)
  await tick(slot+5*minute)
  assert.equal(state.calls,2)
})

test('遵守 429 的 Retry-After，持续不可用时有限退避，不挤掉下个正常日程',async t=>{
  const {state,feed,tick}=await fixture(t,()=>new Response(null,{status:429,headers:{'retry-after':'900'}}))
  await tick()
  assert.equal(feed().next,slot+15*minute)
  state.source=()=>new Response(null,{status:503})
  for (const gap of [10,30,120,360]) {
    await tick()
    assert.equal(feed().next,state.now+gap*minute)
  }
  await tick()
  assert.equal(state.calls,6)
  assert.equal(feed().next,nextRun(config,slot))
  assert.ok(!feed().retrying)
})

test('手动失败不创建补发任务，正常空结果和确定的请求错误不重试', async t=>{
  const {state,feed,service,user,id,tick}=await fixture(t)
  service.start(user,id)
  await service.idle()
  assert.equal(feed().next,slot)
  for (const response of [()=>new Response(null,{status:400}),()=>new Response('<feed><opensearch:totalResults>0</opensearch:totalResults></feed>')]) {
    state.source=response
    await tick()
    assert.equal(feed().next,nextRun(config,state.now))
    assert.ok(!feed().retrying)
  }
})

test('暂停或修改订阅清除重试，停用用户不投递，删除时清理队列',async t=>{
  const {sql,user,id,service,feed,tick,state}=await fixture(t)
  await tick()
  sql.run('UPDATE users SET disabled=1 WHERE id=?',user.id)
  await tick()
  assert.equal(state.calls,1)
  sql.run('UPDATE users SET disabled=0 WHERE id=?',user.id)
  service.configure(user,{...config,enabled:false},id)
  assert.equal(feed().next,null)
  assert.ok(!feed().retrying)
  service.configure(user,config,id)
  await tick()
  assert.equal(state.calls,2)
  service.configure(user,{...config,time:'12:15'},id)
  assert.ok(!feed().retrying)
  await tick()
  assert.ok(feed().retrying)
  service.remove(user,id)
  assert.equal(sql.get('SELECT count(*) n FROM subscription_retries').n,0)
})

test('手动扫描失败保留待补发任务，成功交付则取消，关注者仅收到一份',async t=>{
  const {sql,user,id,service,feed,tick,state}=await fixture(t)
  const other=sql.addUser({name:'Pine',email:'pine-retry@example.test'})
  const {token}=service.sharing.share(user,id)
  service.sharing.follow(other,token)
  await tick()
  const retryAt=feed().next
  service.start(user,id)
  await service.idle()
  assert.equal(feed().next,retryAt)
  state.source=()=>new Response('<feed><opensearch:totalResults>0</opensearch:totalResults></feed>')
  service.start(user,id)
  await service.idle()
  assert.equal(feed().next,retryAt)
  state.source=()=>new Response(atom)
  service.start(user,id)
  await service.idle()
  assert.ok(!feed().retrying)
  await tick(retryAt)
  assert.equal(state.calls,4)
  assert.equal(feed().total,1)
  assert.equal(service.list(other).feeds[0].total,1)
})

test('升级只接续上一期未交付的旧版定时扫描，排除错时手动扫描和使用模型的订阅',async t=>{
  const {sql,user,id,service,feed,tick,state,restart}=await fixture(t,()=>new Response(atom))
  const manual=service.configure(user,{...config,name:'Other slot'},null).id
  const paid=service.configure(user,{...config,name:'Screened',external:false,ai:true},null).id
  for (const key of [id,manual,paid]) {
    const ms=slot+(key===manual?5*minute:13000)
    const saved=JSON.parse(sql.get('SELECT config FROM subscriptions WHERE id=?',key).config)
    sql.run('INSERT INTO subscription_runs VALUES(?,?,?,?,?)',crypto.randomUUID(),key,ms,ms+30000,
      JSON.stringify({config:saved,failed:true,count:0,sources:[{source:'arxiv',count:0,error:'unavailable'}]}))
    sql.run('UPDATE subscriptions SET next_run=? WHERE id=?',nextRun(saved,ms),key)
  }
  await tick(slot+60*minute)
  await restart()
  await tick(slot+61*minute)
  assert.equal(state.calls,1)
  assert.equal(sql.get('SELECT COUNT(*) n FROM subscription_articles').n,1)
  assert.equal(feed().next,nextRun(config,slot))
})

test('停机跨过正常日程后，丢弃过期重试，仅执行当期',async t=>{
  const {state,issue,tick,restart}=await fixture(t)
  await tick()
  await restart()
  await tick(slot+1440*minute)
  assert.equal(state.calls,2)
  assert.equal(issue().summary.until,'2031-02-06')
  assert.equal(issue().summary.retryAttempt,undefined)
})

test('两条订阅独立退避，补发过程中租约失效，旧任务不得清队或重复投递',async t=>{
  const {sql,user,id,service,feed,tick,state}=await fixture(t)
  const second=service.configure(user,{...config,name:'Paper planes',query:'paper planes'}).id
  await tick()
  assert.equal(state.calls,2)
  assert.equal(sql.get('SELECT COUNT(*) n FROM subscription_retries').n,2)
  const gate=Promise.withResolvers()
  state.source=()=>gate.promise
  state.now=feed().next
  service.start(user,id,true)
  sql.run('UPDATE subscriptions SET job=?,lease_until=? WHERE id=?','newer',state.now+minute,id)
  gate.resolve(new Response(atom))
  await service.idle()
  assert.equal(sql.get('SELECT COUNT(*) n FROM subscription_articles').n,0)
  assert.equal(sql.get('SELECT COUNT(*) n FROM subscription_retries').n,2)
  state.source=()=>new Response(atom)
  await tick(state.now+minute)
  assert.equal(sql.get('SELECT COUNT(*) n FROM subscription_articles').n,1)
  assert.equal(sql.get('SELECT COUNT(*) n FROM subscription_retries').n,0)
  assert.equal(sql.get('SELECT next_run FROM subscriptions WHERE id=?',second).next_run,nextRun(config,slot))
})
