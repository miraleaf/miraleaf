import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { subscriptionDraft } from '../shared/discovery.js'
import { officialSubscriptionsPath, subscriptionDirectoryPath } from '../shared/public-pages.js'

test('the bilingual directory shows official topics and opt-in community shares', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const owner = client(app.base), guest = client(app.base)
  await owner.register('curator@topics.test')
  const plan = {...subscriptionDraft('zh','Asia/Shanghai'),query:'Private search terms',enabled:true}
  const create = async name => {
    const {data:{id},status} = await owner.post('/api/subscriptions',{...plan,name})
    assert.equal(status,201)
    return id
  }
  const share = async id => {
    const {data,status} = await owner.post(`/api/subscriptions/${id}/share`,{confirm:true})
    assert.equal(status,200)
    return data.token
  }
  const entry = (feed,en,zh) => ({feed,title:{en,zh},description:{en:'Research overview',zh:'研究方向'}})
  const world = await create('世界模型原始标题')
  const tactile = await create('触觉原始标题')
  const hidden = await create('Unlisted subscriber topic')
  const pending = await create('Unpublished topic')
  const [worldToken,tactileToken,hiddenToken] = await Promise.all([world,tactile,hidden].map(share))
  app.config.env.MIRALEAF_OFFICIAL_SUBSCRIPTIONS = JSON.stringify([
    entry(world,'World models','世界模型'),entry(tactile,'Tactile robotics','机器人触觉'),entry(pending,'Unpublished topic','未公开专题'),
  ])

  const directory = async lang => {
    const reply = await guest.get(officialSubscriptionsPath+'?lang='+lang)
    assert.equal(reply.status,200)
    assert.equal(reply.headers.get('cache-control'),'no-store')
    return reply.data.toString()
  }
  const en = await directory('en'), zh = await directory('zh')
  assert.match(en, /<html lang="en">/)
  assert.match(zh, /<html lang="zh-CN">/)
  for (const [page,name,token,lang] of [[en,'World models',worldToken,'en'],[zh,'世界模型',worldToken,'zh'],
    [en,'Tactile robotics',tactileToken,'en'],[zh,'机器人触觉',tactileToken,'zh']]) {
    assert.ok(page.includes(`<h3 class="topic">${name}</h3>`))
    assert.ok(page.includes(`/s/${token}?lang=${lang}`))
    assert.ok(!page.includes(hiddenToken) && !page.includes('Private search terms') && !page.includes(pending))
  }
  assert.deepEqual((await guest.get('/api/shared/subscriptions/'+worldToken)).data.officialTitle,{en:'World models',zh:'世界模型'})
  assert.equal((await guest.get('/api/shared/subscriptions/'+hiddenToken)).data.officialTitle,undefined)

  const {data:{feeds}} = await owner.get('/api/subscriptions')
  const saved = feeds.find(feed=>feed.id===world)
  assert.equal((await owner.put('/api/subscriptions/'+world,{...saved.config,enabled:false,baseUpdated:saved.updated})).status,200)
  assert.ok(!(await directory('en')).includes(worldToken))
  await owner.del('/api/subscriptions/'+tactile+'/share')
  assert.ok(!(await directory('zh')).includes(tactileToken))
})

test('publishing and switching back to private manage the directory, preview and followers atomically', async t=>{
  const app = await boot()
  t.after(()=>app.stop())
  const owner = client(app.base), follower = client(app.base), guest = client(app.base)
  await owner.register('publisher@topics.test')
  await follower.register('reader@topics.test')
  const plan = {...subscriptionDraft('zh','UTC'),name:'Public sails <b>study</b>',query:'private query',
    focus:'private scope',enabled:false,visibility:'public'}
  const saved = await owner.post('/api/subscriptions',plan)
  assert.equal(saved.status,201)
  const api = '/api/subscriptions/'+saved.data.id
  const {data:{token}} = await owner.get(api+'/share')
  const preview = '/api/shared/subscriptions/'+token
  const readDirectory = async()=> (await guest.get(subscriptionDirectoryPath+'?lang=zh')).data.toString()
  const first = await readDirectory()
  assert.match(first,/Public sails &lt;b&gt;study&lt;\/b&gt;/)
  assert.match(first,/创建订阅时选择公开/)
  assert.equal((await owner.get('/api/subscriptions')).data.publicTokenRate,1)
  assert.ok(first.includes(`/s/${token}?lang=zh`))
  assert.doesNotMatch(first,/private query|private scope|<b>study/)
  assert.equal((await guest.get(preview)).data.plan.query,undefined)
  const {data:following} = await follower.post(preview+'/follow',{confirm:true})

  // 兼容旧客户端省略可见范围的更新，保持链接和目录状态。
  const {visibility,...legacyPlan} = plan
  assert.equal((await owner.put(api,legacyPlan)).status,200)
  assert.equal((await owner.get(api+'/share')).data.token,token)
  assert.equal((await owner.put(api,{...plan,visibility:'private'})).status,200)
  assert.equal((await guest.get(preview)).status,404)
  assert.ok(!(await readDirectory()).includes(token))
  assert.equal((await follower.get('/api/subscriptions')).data.feeds.find(f=>f.id===following.id).following,'ended')

  const link = await owner.post(api+'/share',{confirm:true})
  assert.equal(link.status,200)
  assert.notEqual(link.data.token,token)
  assert.ok(!(await readDirectory()).includes(link.data.token))
  assert.equal((await owner.put(api,plan)).status,200)
  assert.ok((await readDirectory()).includes(link.data.token))
  await owner.del(api+'/share')
  assert.ok(!(await readDirectory()).includes(link.data.token))
  assert.equal((await owner.get('/api/subscriptions')).data.feeds[0].config.visibility,undefined)
})
