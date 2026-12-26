import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client, textPdf } from './helpers.mjs'
import { subscriptionDraft, editDraft } from '../shared/discovery.js'
import { createDiscovery, planScan, selectArticles } from '../lib/discovery.mjs'
import { createSubscriptions, adjustSubscription } from '../lib/subscriptions.mjs'
import { externalSelection } from '../lib/agent/external-subscriptions.mjs'

const now=Date.parse('2026-04-17T03:00:00Z')
const config={...subscriptionDraft('zh','Asia/Shanghai',now),name:'瓷片样本',query:'ceramic sample',sources:['arxiv'],
  weekday:-1,time:'14:30',months:12,days:7,firstLimit:60,limit:5,doubleWindow:true,external:true,surveyFirst:true}
const description='An optical experiment on clay disks measures wear after each cycle.'
function sample(i,age=1) {
  const date=new Date(now-(age-1)*86400000).toISOString().slice(0,10)
  return {item:{title:'Ceramic sample '+i,abstract:description,date,ids:{arxiv:'2604.'+(91000+i)}},
    updated:date,signals:['measure'],matches:['ceramic sample'],score:58,version:1}
}

test('independent first issue and follow-up sizes, external planning does not invoke the server model',async()=>{
  const message='第一轮推送 60 篇，近一年，接下来每天推送 5 篇，近 7 天不足则翻倍，综述优先，使用外部 Agent'
  const current={...config,external:false,months:3,ai:true,semantic:true}
  const patch=editDraft(current,message)
  assert.deepEqual([patch.firstLimit,patch.limit,patch.months,patch.doubleWindow,patch.surveyFirst],[60,5,12,true,true])
  let calls=0
  const {draft}=await adjustSubscription({ready:()=>true,complete:()=>{calls++}}, {},{current,message})
  assert.equal(calls,0)
  assert.equal(draft.external,true)
  assert.equal(draft.ai||draft.semantic,false)
  assert.equal(planScan(config,now).from,'2025-04-17')
})

test('double after deduplication, suppress repeated revisions, prioritize surveys within a window and stop on incomplete sources',()=>{
  const plan=planScan(config,now,{issues:4})
  assert.deepEqual(plan.windows,[7,14,28,56,112,224,366])
  const rows=[1,2,3,8,14,15,28,29].map((age,i)=>sample(i,age))
  rows[0].version=2
  rows[4].item.title+=': a survey'
  rows[7].score=100
  const past=[{aliases:['a:2604.91000'],version:1}]
  const result=selectArticles(rows,past,5,plan)
  assert.deepEqual(result.picked.map(p=>p.item.ids.arxiv),[1,2,4,3,5].map(i=>'2604.'+(91000+i)))
  assert.equal(result.windowDays,28)
  assert.equal(selectArticles(rows,past,5,plan,[{error:'timeout'}]).picked.length,2)
  assert.equal(selectArticles(rows,[],2,plan).windowDays,7)
})

test('a real 60-item external selection is checked, saved once and subsequently capped at five',async t=>{
  const app=await boot()
  t.after(()=>app.stop())
  const sql=app.sql,user=sql.addUser({name:'Tile'})
  let requests=0
  const discovery=createDiscovery(async url=>{
    requests++
    const ids=new URL(url).searchParams.get('id_list').split(',')
    return new Response('<feed>'+ids.map(id=>'<entry><id>https://arxiv.org/abs/'+id+'v1</id><title>Ceramic sample '+id+'</title><summary>'+description+'</summary><author><name>Slate</name></author><published>2026-04-14T08:00:00Z</published><updated>2026-04-14T08:00:00Z</updated></entry>').join('')+'</feed>')
  },{gap:0})
  const subs=createSubscriptions({sql,clock:()=>now,discovery:{curated:discovery.curated},ai:{ready:()=>true,complete:()=>assert.fail('no model')}})
  const selection=externalSelection.parse({overview:'陶片表面测量',articles:Array.from({length:60},(_,i)=>({
    arxiv:sample(i).item.ids.arxiv,reason:'采集条件',evidence:description,topic:'测量'}))})
  const {id}=subs.configure(user,config)
  assert.throws(()=>subs.configure(user,{...config,ai:true}))
  assert.throws(()=>subs.configure(user,{...config,firstLimit:61}))
  const other=sql.addUser({name:'Panel'})
  assert.throws(()=>subs.start(other,id,false,selection))
  subs.start(user,id,false,selection)
  await subs.idle()
  const issue=subs.issue(user,id)
  assert.equal(issue.articles.length,60)
  const timeline={sort:'daily',timeZone:'America/Los_Angeles',feed:id}
  const page=subs.inbox(user,timeline)
  assert.equal(page.more,true)
  assert.equal(page.articles.length,40)
  const tail=subs.inbox(user,{...timeline,after:page.articles.at(-1).id})
  assert.equal(tail.more,false)
  const all=[...page.articles,...tail.articles]
  assert.equal(new Set(all.map(a=>a.id)).size,60)
  assert.ok(all.every(a=>a.day==='2026-04-16' && a.item.date==='2026-04-14'))
  assert.throws(()=>subs.inbox(user,{sort:'daily',timeZone:'Nowhere/Future'}))
  assert.equal(subs.inbox(other,timeline).articles.length,0)
  assert.equal(requests,4)
  assert.equal(issue.summary.usage.calls.length,0)
  assert.equal(issue.summary.analyzed,60)
  assert.equal(subs.list(user).feeds[0].next,Date.parse('2026-04-18T06:30:00Z'))
  assert.throws(()=>subs.start(user,id,false,selection))
  const few={...selection,articles:selection.articles.slice(0,5)}
  await assert.rejects(discovery.curated(config,now,AbortSignal.timeout(5000),planScan(config,now),{...few,articles:[{...few.articles[0],evidence:'nonexistent passage'}]}))
  subs.start(user,id,false,few)
  await subs.idle()
  assert.equal(subs.issue(user,id).articles.length,0)
})

test('scores use first publication, break ties by publication, extend without moving the next scheduled delivery',async t=>{
  const app=await boot()
  t.after(()=>app.stop())
  const {sql}=app,user=sql.addUser({name:'Juniper'})
  const d=createDiscovery(async url=>{
    const ids=new URL(url).searchParams.get('id_list').split(',')
    return new Response('<feed>'+ids.map(id=>{
      const date=['2026-04-16','2026-02-02','2026-02-03','2026-01-12'][Number(id.at(-1))]
      return '<entry><id>https://arxiv.org/abs/'+id+'v2</id><title>Ceramic sample '+id+'</title><summary>'+description+'</summary><author><name>Silica</name></author><published>'+date+'T08:00:00Z</published><updated>2026-04-16T10:00:00Z</updated></entry>'
    }).join('')+'</feed>')
  },{gap:0})
  const s=createSubscriptions({sql,clock:()=>now,discovery:{curated:d.curated},ai:{ready:()=>false}})
  t.after(()=>s.close())
  const {id}=s.configure(user,{...config,limit:1})
  const pick=(i,points)=>({arxiv:sample(i).item.ids.arxiv,topic:'材料',reason:'测量方法',evidence:description,
    assessment:{relevance:points,evidence:20,contribution:10,transfer:12,traceability:9}})
  const batch=(...articles)=>({overview:'测试',articles})
  assert.throws(()=>externalSelection.parse(batch(pick(0,26))))
  assert.throws(()=>externalSelection.parse(batch(pick(0,20),{...pick(1,15),assessment:undefined})))
  const a=externalSelection.parse(batch(pick(0,15),pick(1,23),pick(2,23)))
  assert.throws(()=>s.start(user,id,false,{...a,supplement:true}))
  s.start(user,id,false,a)
  await s.idle()
  const issue=s.issue(user,id)
  assert.deepEqual(issue.articles.map(p=>[p.rank,p.score,p.item.date,p.scores.at(-1)]),[
    [1,77,'2026-02-03',3],[2,77,'2026-02-02',3],[3,71,'2026-04-16',5]])
  const next=s.list(user).feeds[0].next
  const more=externalSelection.parse({...batch(pick(3,25),pick(0,12)),supplement:true})
  assert.throws(()=>s.start(user,id,false,{...more,supplement:undefined}))
  s.start(user,id,false,more)
  await s.idle()
  assert.equal(s.issue(user,id).articles.length,1)
  assert.equal(s.list(user).feeds[0].next,next)
  const sorted=s.inbox(user).articles
  assert.deepEqual(sorted.map(x=>x.score),[78,77,77,71])
  assert.deepEqual(s.inbox(user,{after:sorted[1].id}).articles.map(x=>x.score),[77,71])
  assert.deepEqual(s.inbox(user,{sort:'latest'}).articles.map(x=>x.item.date),['2026-04-16','2026-02-03','2026-02-02','2026-01-12'])
  // 同一天跨期按分数合并。洛杉矶的午夜位于两次推送之间，较新的推送即使分低也先读。
  sql.run('UPDATE subscription_runs SET finished=? WHERE id=?',Date.parse('2026-04-17T08:00:00Z'),issue.run)
  const daily=(timeZone,after)=>s.inbox(user,{sort:'daily',timeZone,after}).articles.map(a=>[a.day,a.score])
  assert.deepEqual(daily('Asia/Shanghai').map(x=>x[1]),[78,77,77,71])
  assert.deepEqual(daily('America/Los_Angeles'),[
    ['2026-04-17',77],['2026-04-17',77],['2026-04-17',71],['2026-04-16',78]])
  assert.deepEqual(daily('America/Los_Angeles',sorted.at(-1).id),[['2026-04-16',78]])
  // 模拟旧简报按扫描次序写入的 rank，跨页与单篇回读都应重算。
  sql.run('UPDATE subscription_articles SET rank=10-rank WHERE run=?',issue.run)
  const first=s.issue(user,id,issue.run).articles[0]
  assert.equal(first.rank,1)
  assert.equal(s.article(user,id,first.id).rank,1)
  assert.equal(s.inbox(user).articles.find(p=>p.id===first.id).rank,1)
})

test('embedded editions check ownership, version and upstream content before returning document bytes',async t=>{
  const before=globalThis.fetch
  const urls=[]
  let failure=false
  globalThis.fetch=async(url,options)=>{
    if (!String(url).startsWith('https://arxiv.org/')) return before(url,options)
    urls.push(String(url))
    assert.equal(options.redirect,'error')
    return new Response(failure?'<html>try later</html>':url.includes('/pdf/')?
      textPdf([['Clay samples']]):'<article>Testing the clay</article>')
  }
  const app=await boot().finally(()=>{globalThis.fetch=before})
  t.after(()=>app.stop())
  const a=client(app.base),b=client(app.base)
  const user=await a.register('clay@lab.test')
  await b.register('stone@lab.test')
  const s=createSubscriptions({sql:app.sql,clock:()=>now,ai:{ready:()=>false},discovery:{
    curated:createDiscovery(async()=>new Response('<feed><entry><id>https://arxiv.org/abs/2604.91021v2</id><title>Ceramic sample 21</title><summary>'+description+'</summary><author><name>Ridge</name></author><published>2026-04-13T01:00:00Z</published><updated>2026-04-14T03:00:00Z</updated></entry></feed>'),{gap:0}).curated,
  }})
  t.after(()=>s.close())
  const {id}=s.configure(user,config)
  s.start(user,id,false,externalSelection.parse({overview:'Clay',articles:[{arxiv:'2604.91021',reason:'Clay',evidence:description,topic:'Surface'}]}))
  await s.idle()
  const article=s.issue(user,id).articles[0]
  const path='/api/subscriptions/'+id+'/articles/'+article.id+'/document/'
  assert.equal((await b.get(path+'pdf')).status,404)
  assert.equal((await a.get(path+'file')).status,400)
  assert.equal(urls.length,0)
  const pdf=await a.get(path+'pdf?url=https://invalid.test/')
  assert.equal(pdf.status,200)
  assert.match(pdf.headers.get('content-type'),/octet-stream/)
  assert.match(pdf.headers.get('content-security-policy'),/sandbox/)
  assert.match(pdf.headers.get('cache-control'),/no-store/)
  assert.equal(pdf.data.subarray(0,5).toString(),'%PDF-')
  assert.match((await a.get(path+'html')).data.toString(),/Testing the clay/)
  assert.deepEqual(urls,['https://arxiv.org/pdf/2604.91021v2','https://arxiv.org/html/2604.91021v2'])
  failure=true
  for(const kind of ['html','pdf']) assert.equal((await a.get(path+kind)).status,502)
})
