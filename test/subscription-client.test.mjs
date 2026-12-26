import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import WebSocket from 'ws'
import { boot, client, waitFor } from './helpers.mjs'
import { articleScore, articlePresentation, canConfirm, planRequest, savePlanRequest, subscriptionClient } from '../shared/subscription-client.js'
import { subscriptionDraft } from '../shared/discovery.js'

test('one-line planning, confirmation, editions and figure eligibility use one set of client rules', () => {
  const config = subscriptionClient.draft('zh', 'Asia/Shanghai', 1740902400000)
  assert.deepEqual(config, subscriptionDraft('zh', 'Asia/Shanghai', 1740902400000))
  assert.equal(canConfirm(config), false)
  Object.assign(config, {name:'河边的风',query:'riverside breeze'})
  assert.equal(canConfirm(config), true)
  assert.equal(canConfirm(config, {question:true}), false)
  assert.equal(canConfirm(config, {message:'change timing'}), false)
  assert.equal(canConfirm({...config,semantic:true}, {hasAi:false}), false)
  assert.equal(canConfirm({...config,external:true,ai:true}), false)
  assert.deepEqual(subscriptionClient.articleChange({item:{id:'a',collectionId:'b'}}), {saved:'a',collection:'b',seen:true})
  assert.deepEqual(subscriptionClient.articleChange({starred:false}), {starred:false})
  assert.equal(planRequest(config,'ok',[{message:'a'.repeat(1999)+'🌱',reply:''}]).history[0].message.length,1999)
  assert.deepEqual(articleScore({score:72}).metrics,[])
  const {metrics} = articleScore({rubric:'research-v1',scores:[20,18,12,10,9,4]})
  assert.equal(metrics.reduce((sum,m)=>sum+m.limit,0),100)
  assert.deepEqual(metrics[0],{name:{zh:'问题契合',en:'Relevance'},value:20,limit:25})
  const batches=subscriptionClient.readBatches([...Array.from({length:83},(_,i)=>String(i)), '1'],false)
  assert.deepEqual(batches.map(b=>b.ids.length),[40,40,3])
  assert.ok(batches.every(b=>!b.seen))
  const inbox = new URL(subscriptionClient.inboxPath({query:' 城市 & 声景 ',timeZone:'Asia/Shanghai',view:'unread'}),'https://example.org')
  assert.deepEqual(Object.fromEntries(inbox.searchParams),{sort:'daily',timeZone:'Asia/Shanghai',view:'unread',q:'城市 & 声景'})
  assert.equal(savePlanRequest().runNow, true)
  assert.equal(savePlanRequest('abc').runNow, false)
  const turns = Array.from({length:9}, (_,i)=>({message:String(i).repeat(2100),reply:'abc',previous:config}))
  const body = planRequest(config,'  每周五 ',turns)
  assert.equal(body.message,'每周五')
  assert.equal(body.history.length,6)
  assert.deepEqual(body.history[0],{message:'3'.repeat(2000),reply:'abc'})
  const item={title:'Foam trails',ids:{arxiv:'2501.87654'},authors:['A','B','C','D','E']}
  const paper={item,version:3,judgment:{reason:'wind speed'},reading:{reason:'short note'}}
  const view=articlePresentation(paper)
  assert.equal(view.authors,'A, B, C, D +1')
  assert.equal(articlePresentation({...paper,institutions:['North Brook Lab','Pond University']}).institutions,'North Brook Lab · Pond University')
  assert.equal(view.links.pdf,'https://arxiv.org/pdf/2501.87654v3')
  assert.equal(view.reason,'wind speed')
  assert.equal(view.withImage,true)
  assert.equal(articlePresentation({...paper,figureChecked:1}).withImage,false)
  assert.equal(articlePresentation({...paper,figureChecked:1,figure:{image:'/image'}}).withImage,true)
  assert.equal(articlePresentation({item:{ids:{doi:'10.7777/example'}},material:'dataset'}).canFind,false)
  const [row]=subscriptionClient.page({articles:[paper]},'topic')
  assert.equal(row.feed,'topic')
  assert.deepEqual(row.presentation,view)
})

test('two separate sessions sync private inbox and shared notes while other accounts receive no content', async t => {
  const app=await boot()
  const sockets=[]
  t.after(async()=>{for(const ws of sockets) ws.terminate(); await app.stop()})
  const phone=client(app.base), desktop=client(app.base), peer=client(app.base)
  const password=crypto.randomUUID()
  const email='delta-reader@example.test'
  await phone.register(email,'Delta',password)
  assert.equal((await desktop.post('/api/auth/login',{email,password})).status,200)
  assert.notEqual(phone.cookie,desktop.cookie)
  const member=await peer.register('meadow-peer@example.test','Meadow')
  async function listen(c) {
    const messages=[]
    const ws=new WebSocket(app.base.replace('http','ws')+'/events/me',{headers:{cookie:c.cookie,origin:app.base}})
    sockets.push(ws)
    ws.on('message',data=>messages.push(JSON.parse(data)))
    await once(ws,'open')
    return messages
  }
  const received=await listen(desktop), mobile=await listen(phone), other=await listen(peer)
  const consume=async (queue,type)=>{
    await waitFor(()=>queue.some(m=>m.type===type))
    const [event]=queue.splice(queue.findIndex(m=>m.type===type),1)
    assert.deepEqual(event,{type})
  }
  const base='/api/subscriptions'
  const proposed=await phone.post(base+'/adjust',planRequest(subscriptionClient.draft('zh','Asia/Shanghai'),'关注河岸气流，每周三 09:30，最多 6 篇',[]))
  assert.equal(proposed.status,200)
  const config={...proposed.data.draft,enabled:false}
  const {id:feed}=(await phone.post(base,config)).data
  await consume(received,'subscriptions')
  await consume(mobile,'subscriptions')
  assert.equal((await desktop.get(base)).data.feeds[0].config.limit,6)
  const run=crypto.randomUUID(), article=crypto.randomUUID()
  app.sql.run("INSERT INTO subscription_runs(id,feed,started,finished,summary) VALUES(?,?,?,?,?)",run,feed,Date.now(),Date.now(),'{"count":1}')
  const data={item:{title:'A walk beside a wind tunnel',kind:'paper',authors:['North Bay']},score:74}
  app.sql.run("INSERT INTO subscription_articles(id,run,rank,aliases,data) VALUES(?,?,1,'[]',?)",article,run,JSON.stringify(data))
  const route=base+'/'+feed+'/articles/'+article
  await desktop.post(route,{starred:true})
  await consume(mobile,'subscriptions')
  assert.equal((await phone.get(base+'/inbox?view=later')).data.articles[0].id,article)
  await desktop.post(base+'/seen',{ids:[article],seen:true})
  await consume(mobile,'subscriptions')
  assert.equal((await phone.get(base+'/inbox?view=unread')).data.articles.length,0)
  assert.equal((await peer.post(route,{seen:false})).status,404)
  const personal=(await desktop.get('/api/library')).data.personal
  const save=await phone.post(route,{collectionId:personal})
  await consume(received,'library')
  assert.equal((await desktop.get('/api/library/collections/'+personal+'/items')).data[0].id,save.data.item.id)
  assert.deepEqual(other,[])
  const root='/api/library/collections'
  const {id}=(await phone.post(root,{name:'River lab'})).data
  await phone.post(root+'/'+id+'/members',{email:member.email,role:'editor'})
  await consume(other,'library')
  await peer.post('/api/library/invitations/'+id+'/accept')
  await consume(other,'library')
  const saved=await desktop.post(root+'/'+id+'/items',{title:'Sample at noon',kind:'note',note:'Sheltered'})
  await consume(other,'library')
  const notes='/api/library/items/'+saved.data.item.id+'/annotations'
  received.length=0
  assert.equal((await peer.post(notes,{note:'Morning wind',text:'Temperature'})).status,201)
  await consume(received,'library')
  assert.equal((await phone.get(notes)).data[0].note,'Morning wind')
  await desktop.del(root+'/'+id+'/members/'+member.id)
  await waitFor(()=>other.length>=2)
  other.length=0
  await desktop.patch('/api/library/items/'+saved.data.item.id,{note:'No longer shared'})
  assert.equal((await peer.get(notes)).status,404)
  // 两端拿到了相同的初始版本，较晚提交的旧表单应保留为草稿。
  const original = (await desktop.get(base)).data.feeds[0]
  const updated = savePlanRequest(feed,{...config,limit:3},original.updated)
  assert.equal((await phone.put(updated.path,updated.body)).status,200)
  assert.equal((await desktop.put(updated.path,savePlanRequest(feed,config,original.updated).body)).status,409)
  assert.equal((await phone.get(base)).data.feeds[0].config.limit,3)
  const url = '/api/library/items/'+save.data.item.id
  const baseUpdated = (await phone.get(url)).data.updated
  assert.equal((await desktop.patch(url,{note:'Windward',baseUpdated})).status,200)
  assert.equal((await phone.patch(url,{note:'Stale',baseUpdated})).status,409)
  assert.equal((await desktop.get(url)).data.note,'Windward')
  await desktop.del(base+'/'+feed)
  assert.equal((await phone.get(base)).data.feeds.length,0)
  assert.deepEqual(other,[])
})
