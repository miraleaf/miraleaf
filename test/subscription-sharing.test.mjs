import { existsSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'
import { createDiscovery } from '../lib/discovery.mjs'
import { createSubscriptions } from '../lib/subscriptions.mjs'
import { externalSelection } from '../lib/agent/external-subscriptions.mjs'

test('a revocable public preview and private delivery copies with independent reading state',async t=>{
  const app=await boot()
  t.after(()=>app.stop())
  const a=client(app.base), b=client(app.base), guest=client(app.base)
  const owner=await a.register('pond@sample.test'), other=await b.register('reed@sample.test')
  let now=Date.parse('2026-04-17T03:00:00Z')
  const evidence='We compare three synthetic sail samples under a fixed load.'
  const d=createDiscovery(async url=>{
    const ids=new URL(url).searchParams.get('id_list').split(',')
    return new Response('<feed>'+ids.map(id=>'<entry><id>https://arxiv.org/abs/'+id+'v1</id><title>Woven sail '+id+'</title><summary>'+evidence+'</summary><author><name>Lake</name></author><published>2026-04-14T08:00:00Z</published><updated>2026-04-14T08:00:00Z</updated></entry>').join('')+'</feed>')
  },{gap:0})
  const subs=createSubscriptions({sql:app.sql,clock:()=>now,discovery:{curated:d.curated,figure:async()=>({
    figure:{source:'https://arxiv.org/',caption:'Synthetic sail',image:'https://arxiv.org/sail.png'},
    preview:Buffer.from('full figure'),thumb:Buffer.from('thumbnail')
  })},ai:{ready:()=>false}})
  t.after(()=>subs.close())
  const config={...subscriptionDraft('zh','Asia/Shanghai',now),name:'Sails <b>sample</b>',query:'woven sail',
    focus:'private-only',enabled:false,external:true,sources:['arxiv'],limit:5}
  const {id}=subs.configure(owner,config)
  const run=async i=>{
    subs.start(owner,id,false,externalSelection.parse({overview:'private-only',articles:[
      {arxiv:'2604.9163'+i,topic:'private-only',reason:'private-only',evidence}]}))
    await subs.idle()
    assert.equal(subs.issue(owner,id).articles.length,1)
  }
  const path='/api/subscriptions/'+id+'/share'
  assert.deepEqual((await a.get(path)).data,{active:false})
  assert.equal((await a.post(path)).status,400)
  assert.ok((await b.post(path,{confirm:true})).status>=400)
  const {data:link}=await a.post(path,{confirm:true})
  assert.equal(subs.list(owner).feeds[0].publishing,true)
  assert.ok(!JSON.stringify(subs.list(owner)).includes(link.token))
  assert.match(link.token,/^[\w-]{32}$/)
  assert.ok(link.url.endsWith('/s/'+link.token+'?lang=en'))
  await a.patch('/api/account/preferences',{uiLanguage:'zh'})
  assert.ok((await a.get(path)).data.url.endsWith('/s/'+link.token+'?lang=zh'))
  assert.equal((await a.post(path,{confirm:true,includeQuery:true})).data.token,link.token)
  const pub='/api/shared/subscriptions/'+link.token
  assert.equal((await guest.get(pub)).data.total,0)
  assert.equal((await guest.post(pub+'/follow',{confirm:true})).status,401)
  assert.equal((await b.post(pub+'/follow')).status,400)
  await run(0)
  now+=86400000
  await run(1)
  now+=1000
  await run(2)
  const preview=await guest.get(pub)
  assert.equal(preview.data.total,2)
  assert.match(preview.headers.get('cache-control'),/no-store/)
  assert.doesNotMatch(JSON.stringify(preview.data),new RegExp('private-only|query|'+owner.id+'|'+id))
  if(existsSync(new URL('../dist/index.html',import.meta.url))){
    const view=await guest.get('/s/'+link.token)
    assert.equal(view.status,200)
    assert.match(view.headers.get('x-robots-tag'),/noindex/)
    assert.match(view.data.toString(),/Sails &lt;b&gt;sample/)
    assert.doesNotMatch(view.data.toString(),/private-only|<b>sample/)
  }
  const follow=()=>b.post(pub+'/follow',{confirm:true})
  const {data:copy}=await follow()
  assert.equal(copy.existing,false)
  assert.deepEqual((await follow()).data,{...copy,existing:true})
  assert.equal((await a.get(path)).data.followers,1)
  const c=client(app.base)
  const third=await c.register('field@sample.test')
  const extra=await c.post(pub+'/follow',{confirm:true})
  const secondImage=subs.issue(third,extra.data.id).articles[0].figure.image
  const copied='/api/subscriptions/'+copy.id
  assert.equal((await b.post(copied+'/run')).status,409)
  assert.equal((await b.put(copied,config)).status,409)
  assert.equal((await b.post(copied+'/share',{confirm:true})).status,409)
  const issue=subs.issue(other,copy.id)
  assert.equal(issue.runs.length,2)
  assert.doesNotMatch(JSON.stringify(issue),new RegExp('private-only|woven sail|'+id+'|'+owner.id+'|'+link.token))
  const paper=issue.articles[0]
  assert.equal((await b.get(paper.figure.image)).data.toString(),'full figure')
  assert.ok((await a.get(paper.figure.image)).status>=400)
  assert.equal((await b.post(copied+'/articles/'+paper.id,{starred:true})).status,200)
  assert.ok(!subs.issue(owner,id).articles[0].starred)
  now+=86400000
  await run(3)
  assert.equal(subs.issue(other,copy.id).runs.length,3)
  assert.equal(subs.list(other).feeds[0].following,'active')
  assert.ok((await b.del(path)).status>=400)
  assert.equal((await a.del(path)).status,200)
  assert.ok(!subs.list(owner).feeds[0].publishing)
  assert.equal((await guest.get(pub)).status,404)
  assert.equal((await guest.get('/s/'+link.token)).status,404)
  assert.equal((await follow()).status,404)
  assert.equal(subs.list(other).feeds[0].following,'ended')
  const next=(await a.post(path,{confirm:true,includeQuery:true})).data
  assert.notEqual(next.token,link.token)
  assert.equal(next.plan.query,config.query)
  now+=86400000
  await run(4)
  assert.equal(subs.issue(other,copy.id).runs.length,3)
  assert.equal((await b.get(paper.figure.thumbnail)).data.toString(),'thumbnail')
  assert.equal((await a.del('/api/subscriptions/'+id)).status,200)
  assert.equal((await guest.get('/api/shared/subscriptions/'+next.token)).status,404)
  assert.equal((await b.get(paper.figure.image)).data.toString(),'full figure')
  assert.equal((await c.get(secondImage)).data.toString(),'full figure')
  assert.equal((await b.del(copied)).status,200)
  assert.equal(subs.list(other).feeds.length,0)
  assert.equal((await c.get(secondImage)).data.toString(),'full figure')
  assert.equal((await c.del('/api/subscriptions/'+extra.data.id)).status,200)
  assert.equal(app.sql.get('SELECT count(*) AS n FROM subscription_figures').n,0)
})
