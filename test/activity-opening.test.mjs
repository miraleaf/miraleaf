import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

test('only the configured activity keeps its exact opening selection after a new day',async t=>{
  const app=await boot()
  t.after(()=>app.stop())
  const author=client(app.base), first=client(app.base), later=client(app.base), normal=client(app.base)
  for(const [i,user] of [author,first,later,normal].entries()) await user.register('reader'+i+'@demo.test')
  const {data:{id:feed}}=await author.post('/api/subscriptions',{...subscriptionDraft('zh','Asia/Shanghai'),
    name:'Synthetic sensors',query:'sample',enabled:false,sources:['arxiv']})
  function issue(run,when,count){
    app.sql.run('INSERT INTO subscription_runs(id,feed,started,finished,summary) VALUES(?,?,?,?,?)',run,feed,when-100,when,JSON.stringify({count}))
    for(let i=0;i<count;i++){
      const article={item:{title:'Simulated paper '+run+' '+i,date:'2026-01-10',authors:[]},source:'arxiv',score:99-i}
      app.sql.run('INSERT INTO subscription_articles(id,run,rank,aliases,version,data) VALUES(?,?,?,?,?,?)',run+'-'+i,run,i+1,'[]',null,JSON.stringify(article))
    }
  }
  const end=Date.parse('2026-01-12T08:00:00Z')
  issue('older',end-86400000,4)
  issue('start',end-2000,50)
  issue('extra',end,40)
  const {data:{token}}=await author.post('/api/subscriptions/'+feed+'/share',{confirm:true})
  const path='/api/shared/subscriptions/'+token
  const preview=async()=> (await first.get(path+'?activity=1&end='+end)).data
  const follow=async(user,activity=true)=>(await user.post(path+'/follow',{confirm:true,...(activity?{activity:true}:{})})).data
  const count=async(user,id)=>(await user.get('/api/subscriptions/'+id)).data.runs.reduce((n,r)=>n+r.count,0)
  app.config.env.MIRALEAF_ACTIVITY_ISSUE=String(end)
  assert.equal((await preview()).openingCount,undefined)
  app.config.env.MIRALEAF_ACTIVITY_SHARE=token
  assert.equal((await preview()).openingCount,90)
  assert.equal((await preview()).papers.length,3)
  assert.equal((await first.get(path)).data.openingCount,undefined)
  assert.equal(await count(first,(await follow(first)).id),90)
  issue('new',end+86400000,3)
  assert.equal((await preview()).total,3)
  assert.equal((await preview()).openingCount,90)
  assert.equal(await count(normal,(await follow(normal,false)).id),3)
  const subscribed=await follow(later)
  assert.equal((await follow(later)).id,subscribed.id)
  assert.equal(await count(later,subscribed.id),93)
  app.config.env.MIRALEAF_ACTIVITY_ISSUE=String(end+1)
  assert.equal((await preview()).openingCount,undefined)
  assert.equal((await later.post(path+'/follow',{confirm:true,activity:true,end})).status,400)
})
