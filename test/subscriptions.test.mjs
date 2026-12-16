import { sampleFigure } from './paper-figure.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client, waitFor } from './helpers.mjs'
import { arxivSchedule, collectSources, editDraft, folderFor, subscriptionDraft } from '../shared/discovery.js'
import { createDiscovery, paperFigure, planScan, selectArticles } from '../lib/discovery.mjs'
import { adjustSubscription, createSubscriptions, nextRun } from '../lib/subscriptions.mjs'
import { beforeBatch, stamp, suggestedTime, validZone } from '../shared/subscription-time.js'

const config = { ...subscriptionDraft('zh','Asia/Shanghai'), name: '接触测试', query: 'contact loop', exclude: 'pollen', time:'09:30', weekday:-1 }
const start = Date.parse('2026-03-02T01:29:59Z')
const atom = (version = 1) => '<feed><entry><id>http://arxiv.org/abs/2602.99001v' + version + '</id><title>Paper boats in a contact loop</title>' +
  '<author><name>Saffron Fjord</name></author><published>2026-02-28T18:00:00Z</published><updated>2026-03-02T00:40:00Z</updated>' +
  '<summary>Small paper boats cross a test pool. We use twelve loops.</summary></entry></feed>'
const work = (title, number, when = [2026,3,1]) => ({ DOI: '10.9999/fake' + number, title: [title], issued: { 'date-parts': [when] }, type: 'journal-article' })
const crossref = () => Response.json({ message: { items: [
  work('Pollen in the contact loop',1), work('Contact loop for toy sails',2), work('Contact loop in the archives',3,[2009,1,1]),
  work('Contact loop conjecture',4,[2026,3]), work('Paper boats in a contact loop',5), work('Contact loops of tomorrow',6,[2028,1,1]),
] } })

test('report links fold arXiv versions, DOI and anchors; local actions never become sources', () => {
  const pages = [{ number: 1, section: '触觉传感', links: [{ url: 'file:///ignore' }, { url: 'codex://ignore' },
    { url: 'https://arxiv.org/abs/2401.99881v1' }, { url: 'https://arxiv.org/html/2401.99881v2#fig' }, { url: 'https://example.org/read#one' }] },
  { number: 3, text: 'arXiv:2401.99881\nhttps://example.org/read#two\n10.9876/fog' },
  { text: '2401.99881\nhttps://doi.org/10.9876/fog\nhttps://user:secret@example.org/' }]
  const rows = collectSources(pages)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows[0].pages, [1,3])
  assert.equal(rows[0].item.ids.arxiv, '2401.99881')
  assert.equal(folderFor(rows[0], 'topic', 'zh'), '传感与感知')
  assert.equal(folderFor(rows[0], 'section', 'zh'), '触觉传感')
  assert.equal(folderFor(rows[2], 'source', 'en'), 'DOI')
})

test('Beijing day boundaries, weekly schedules and reversible chat drafts', async () => {
  assert.equal(nextRun(config,start), start + 1000)
  assert.equal(nextRun({ ...config, weekday: 1 }, start + 1000), start + 1000 + 7 * 86400000)
  assert.equal(new Date(nextRun({ ...config, time: '00:05' }, start)).toISOString(), '2026-03-02T16:05:00.000Z')
  assert.equal(nextRun({ ...config, enabled: false }, start), null)
  const patch = editDraft(config,'改成每周一下午三点，最多六篇，最近 14 天，排除 forks，只看 arXiv')
  assert.deepEqual(patch,{ weekday: 1, time: '15:00', limit: 6, days: 14, exclude: 'pollen, forks', sources: ['arxiv'] })
  const ai = { ready: () => true, complete: async () => JSON.stringify({ name: '草稿', time: '13:17', enabled: false, ai: true, url: 'ignore' }) }
  const proposed = await adjustSubscription(ai, {}, { current: config, message: 'adjust' })
  assert.deepEqual(proposed.draft, { ...config, name: '草稿', time: '13:17' })
})

test('figures stay on the exact paper and version, other images are ignored', () => {
  const url = 'https://arxiv.org/html/2501.99887v3'
  const figure = src => '<figure id="S1.F2" class="ltx_figure"><img src="' + src + '"><figcaption>Fig. 2 <b>Pool</b></figcaption></figure>'
  const other = figure('https://static.example.test/icon.png') + figure('2501.99887v2/other.png')
  assert.equal(paperFigure(other,url),null)
  assert.deepEqual(paperFigure(other + figure('2501.99887v3/boat.png'),url),
    { source: url + '#S1.F2', caption: 'Fig. 2 Pool', image: url + '/boat.png' })
})

test('scheduled runs survive service recreation, skip disabled users, deduplicate and retain grounded AI readings', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const { sql, services: { library } } = app
  const user = sql.addUser({ name: 'Frost', email: 'frost@example.test' })
  let ms = start, version = 1, online = true, calls = 0
  const discovery = createDiscovery(async url => {
    calls++
    if (!online) return new Response('', { status: 503 })
    if (url.startsWith('https://pmc.ncbi.nlm.nih.gov/')) return Response.json({records:[]})
    if (url.startsWith('https://arxiv.org/')) return sampleFigure(url)
    if (url.includes('crossref.org')) return crossref()
    return new Response(atom(version))
  }, { gap: 0 })
  const ai = { ready: () => true, complete: async () => JSON.stringify({
    overview: 'Should not survive partial evidence',
    articles: [{ index: 0, reason: 'made up', evidence: 'not stated' }, { index: 1, reason: 'made up', evidence: 'not stated' }],
  }) }
  const make = () => createSubscriptions({ sql, library, discovery, clock: () => ms, ai })
  const { id } = make().configure(user, { ...config, ai: true })
  const service = make()
  service.tick()
  assert.equal(calls, 0)
  ms += 2000
  sql.run('UPDATE users SET disabled=1 WHERE id=?',user.id)
  service.tick()
  assert.equal(calls, 0)
  sql.run('UPDATE users SET disabled=0 WHERE id=?',user.id)
  service.tick()
  service.tick()
  assert.throws(() => service.start(user,id), { status: 409 })
  await service.idle()
  assert.equal(calls, 5) // 两个检索源，加上入选原文、一幅图和另一个 DOI 的存档号核对。
  const first = service.issue(user,id)
  assert.equal(first.articles.length,2)
  assert.equal(first.summary.repeats,1)
  assert.equal(first.summary.analyzed,0)
  assert.ok(!first.summary.overview && first.articles.every(p => !p.reading))
  const paper = first.articles.find(a => a.version)
  assert.ok(paper)
  assert.equal(paper.figure.source,'https://arxiv.org/html/2602.99001v1#F2')
  assert.equal(first.summary.usage.checks.figure,3)
  assert.equal(first.summary.usage.modules.figure,0)
  const fetched = calls
  assert.deepEqual(await service.figure(user,id,paper.id),paper.figure)
  assert.equal(calls,fetched)
  assert.equal(paper.scores[1],null)
  assert.equal(service.list(user).feeds[0].unread,2)
  service.mark(user,id,paper.id,{seen:true})
  assert.equal(service.list(user).feeds[0].unread,1)
  const collectionId = library.personal(user.id)
  assert.equal(library.items(user,collectionId).length,0)
  const { item } = service.mark(user,id,paper.id,{collectionId})
  assert.equal(service.mark(user,id,paper.id,{collectionId}).item.id,item.id)
  assert.ok(item.citeKey)
  assert.equal(library.items(user,collectionId).length,1)
  ms += 1000
  service.start(user,id)
  await service.idle()
  assert.equal(service.issue(user,id).articles.length,0)
  version++
  ms += 1000
  ai.complete = async () => JSON.stringify({ overview: 'New boats', articles: [{ index: 0, evidence: 'We use twelve loops.', reason: 'Counted' }] })
  service.start(user,id)
  await service.idle()
  const next = service.issue(user,id)
  assert.equal(next.articles.length,1)
  assert.equal(next.articles[0].revised,true)
  assert.equal(next.articles[0].figure.source,'https://arxiv.org/html/2602.99001v2#F2')
  assert.equal(next.articles[0].reading.reason,'Counted')
  assert.equal(service.issue(user,id,first.run).articles.find(a => a.version).saved,item.id)
  assert.deepEqual(service.inbox(user,{ q: 'SAFFRON' }).articles.map(a => a.run),[next.run, first.run])
  assert.equal(service.inbox(user,{ q: 'twelve loops', view: 'unread' }).articles.length,1)
  ms += 1000
  online = false
  service.start(user,id)
  await service.idle()
  assert.equal(service.issue(user,id).summary.failed,true)
  service.remove(user,id)
  assert.equal(sql.get('SELECT count(*) AS n FROM subscription_articles').n,0)
  assert.equal(sql.get('SELECT count(*) AS n FROM subscription_figures').n,0)
  assert.equal(library.items(user,collectionId).length,1)
})

test('API isolates feeds, validates schedules, atomically imports folders and cites a saved article in a project', async t => {
  const original = globalThis.fetch
  const ms = Date.now()
  const today = new Date(ms).toISOString().slice(0,10)
  globalThis.fetch = async (url,options) => {
    if (String(url).startsWith('https://arxiv.org/')) return sampleFigure(url)
    if (String(url).startsWith('https://export.arxiv.org/')) return new Response(atom().replace(/2026-\d\d-\d\d/g,today))
    if (String(url).startsWith('https://api.crossref.org/')) return new Response('',{status:429})
    return original(url,options)
  }
  t.after(() => { globalThis.fetch = original })
  const app = await boot()
  t.after(() => app.stop())
  const a = client(app.base), b = client(app.base)
  await a.register('lake@example.test')
  await b.register('pond@example.test')
  const base = '/api/subscriptions'
  assert.equal((await a.post(base,{ ...config,time:'99:99' })).status,400)
  for (const timeZone of ['Not/AZone', '+08:00', 'PST', '', 'City/Unknown']) {
    assert.equal((await a.post(base,{...config,timeZone})).status,400)
  }
  const { id } = (await a.post(base,config)).data
  const path = base + '/' + id
  assert.deepEqual((await b.get(base)).data.feeds,[])
  assert.equal((await b.get(path)).status,404)
  assert.equal((await b.post(path+'/run')).status,404)
  assert.equal((await b.del(path)).status,404)
  assert.equal((await a.post(path+'/run')).status,202)
  const issue = await waitFor(async () => {
    const data = (await a.get(path)).data
    return data.run && data
  })
  assert.equal(issue.summary.sources[1].error,'HTTP 429')
  assert.equal(issue.summary.failed,false)
  const article = path + '/articles/' + issue.articles[0].id
  const collectionId = (await a.get('/api/library')).data.personal
  const {figure} = issue.articles[0]
  assert.equal(figure.source,'https://arxiv.org/html/2602.99001v1#F2')
  assert.equal((await b.post(article+'/figure')).status,404)
  assert.deepEqual((await a.post(article+'/figure')).data,figure)
  if (figure.thumbnail) {
    for (const url of [figure.image,figure.thumbnail]) {
      assert.equal((await b.get(url)).status,404)
      const response = await a.get(url)
      assert.equal(response.status,200)
      assert.equal(response.headers.get('content-type'),'image/webp')
      assert.equal(response.data.subarray(8,12).toString(),'WEBP')
    }
  }
  assert.equal((await b.post(article,{starred:true})).status,404)
  assert.equal((await a.post(article,{starred:true,seen:true})).status,400)
  assert.equal((await a.post(article,{starred:true})).data.starred,true)
  assert.equal((await a.get(base)).data.feeds[0].later,1)
  assert.equal((await a.get(base + '/inbox?view=later')).data.articles[0].seen,false)
  assert.equal((await a.get(base + '/inbox?view=other')).status,400)
  assert.equal((await a.get(base + '/inbox?q=%25')).data.articles.length,0)
  assert.equal((await b.get(base + '/inbox?feed=' + id)).data.articles.length,0)
  assert.equal((await b.post(base + '/seen',{ids:[issue.articles[0].id],seen:true})).status,404)
  assert.equal((await a.get('/api/library/collections/' + collectionId + '/items')).data.length,0)
  assert.equal((await a.post(article,{starred:false})).data.starred,false)
  assert.equal((await a.post(article,{ collectionId: (await b.get('/api/library')).data.personal })).status,404)
  const saved = (await a.post(article,{collectionId})).data.item
  assert.equal((await a.get(base + '/inbox?view=saved')).data.articles[0].saved,saved.id)
  assert.equal((await a.get(base + '/inbox?view=unread')).data.articles.length,0)
  assert.ok(saved.citeKey)
  const batch = '/api/library/collections/' + collectionId + '/batch'
  const item = { title:'Toy sail study',kind:'paper',folder:'Toy trials' }
  assert.equal((await b.post(batch,[item])).status,404)
  assert.equal((await a.post(batch,[item, {title:''}])).status,400)
  assert.equal((await a.get('/api/library/collections/' + collectionId + '/items')).data.length,1)
  const data = (await a.post(batch,[item,{ ...item,folder:'Do not move' }])).data
  assert.equal(data[1].created,false)
  assert.equal(data[1].item.folder,item.folder)
  const { id: project } = (await a.post('/api/projects',{name:'Toy notes',template:'paper'})).data
  const result = await a.post('/api/projects/' + project + '/bibliography/import',{itemIds:[saved.id,data[0].item.id],lookup:false})
  assert.equal(result.status,200)
  assert.deepEqual(result.data.results.map(r => r.status),['added','added'])
  assert.equal(result.data.results[0].key,saved.citeKey)
  assert.equal((await a.put(path,{ ...config,enabled:false })).data.next,null)
})

test('private inbox pages are stable when read, and undo is limited to the changed papers', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const { sql, services: { library } } = app
  const service = createSubscriptions({sql,library,ai:{ready:() => false}})
  const user = sql.addUser({ name: 'Mist', email: 'mist@example.test' })
  const other = sql.addUser({ name: 'Sun', email: 'sun@example.test' })
  const feed = service.configure(user,config).id
  const second = service.configure(user,{ ...config, name: 'Toy winds' }).id
  const hidden = service.configure(other,config).id
  for (const [i, topic] of [feed, second, feed, hidden].entries()) {
    const run = crypto.randomUUID()
    sql.run('INSERT INTO subscription_runs(id,feed,started,finished,summary) VALUES(?,?,?,?,?)',run,topic,start+i,start+i,'{"count":16}')
    for (let rank=1; rank<=16; rank++) {
      const data = { score: 94-rank, item:{ title:'Wind log ' + i + '-' + rank, kind:'paper' } }
      sql.run("INSERT INTO subscription_articles(id,run,rank,aliases,data) VALUES(?,?,?,'[]',?)", crypto.randomUUID(),run,rank,JSON.stringify(data))
    }
  }
  const first = service.inbox(user,{ view:'unread' })
  assert.equal(first.more,true)
  assert.equal(first.articles.length,40)
  assert.equal(first.articles[0].item.title,'Wind log 2-1')
  assert.equal(service.inbox(user,{feed:second}).articles.length,16)
  const byScore = service.inbox(user,{sort:'score'})
  const rest = service.inbox(user,{sort:'score',after:byScore.articles.at(-1).id})
  const sorted = [...byScore.articles,...rest.articles]
  assert.equal(new Set(sorted.map(a => a.id)).size,48)
  assert.ok(sorted.every((a,i) => !i || a.score <= sorted[i-1].score))
  const ids = first.articles.map(a => a.id)
  const foreign = service.inbox(other).articles[0].id
  assert.throws(() => service.markPage(user,{ids:[ids[0],foreign],seen:true}),{status:404})
  assert.equal(service.inbox(user).articles[0].seen,false)
  service.mark(user,feed,ids[0],{seen:true})
  const { changed } = service.markPage(user,{ids,seen:true})
  assert.equal(changed.length,39)
  const last = service.inbox(user,{view:'unread',after:ids.at(-1)})
  assert.equal(last.more,false)
  assert.equal(last.articles.length,8)
  service.markPage(user,{ids:changed,seen:false})
  assert.equal(service.list(user).feeds.reduce((n,f) => n+f.unread,0),47)
  const collectionId = library.personal(other.id)
  sql.run("INSERT INTO collection_members(collection_id,user_id,role) VALUES(?,?,'editor')",collectionId,user.id)
  service.mark(user,feed,ids[0],{collectionId})
  assert.equal(service.inbox(user,{view:'saved'}).articles.length,1)
  sql.run('DELETE FROM collection_members WHERE collection_id=? AND user_id=?',collectionId,user.id)
  assert.equal(service.inbox(user,{view:'saved'}).articles.length,0)
  assert.equal(service.inbox(user).articles[0].saved,null)
  assert.equal(service.list(user).feeds.find(f => f.id === feed).saved,0)
})

test('weekday preview agrees across US DST and skips a weekend catch-up', async t => {
  const defaults = subscriptionDraft('zh','Asia/Shanghai')
  assert.equal(defaults.weekday,-2)
  assert.equal(new Date(nextRun(defaults,Date.parse('2026-12-18T05:30:00Z'))).toISOString(),'2026-12-21T05:30:00.000Z')
  for (const [friday, monday, hour] of [['2026-03-06','2026-03-09',0],['2026-10-30','2026-11-02',1]]) {
    const { announcement,api } = arxivSchedule(Date.parse(friday + 'T06:00Z'))
    assert.equal(announcement,Date.parse(monday)+hour*3600000)
    assert.equal(api,announcement+4*3600000)
    assert.equal(arxivSchedule(api,true).api,api)
  }
  assert.deepEqual(editDraft(config,'工作日13:30，首期近三个月，不足延伸至半年，日常最近7天，每期5篇'),
    {weekday:-2,time:'13:30',mode:'auto',months:3,extend:true,days:7,limit:5})
  assert.deepEqual(editDraft(config,'只推最近3天，不要补推'),{mode:'recent',days:3})
  const app = await boot()
  t.after(() => app.stop())
  const user = app.sql.addUser({ name:'Quartz', email:'quartz@example.test' })
  let ms = Date.parse('2026-12-18T03:00Z')
  const service = createSubscriptions({sql:app.sql,clock:() => ms,ai:{ready:()=>false}})
  service.configure(user,{...config,weekday:-2})
  ms = Date.parse('2026-12-19T07:00Z')
  service.tick()
  await service.idle()
  const feed = service.list(user).feeds[0]
  assert.equal(feed.latest,null)
  assert.equal(feed.next, Date.parse('2026-12-21T01:30Z'))
})

test('a new topic starts with calendar months, contracts by reading, and never pads a fresh issue', async () => {
  const ms = Date.parse('2026-05-31T09:00Z')
  const detailed = 'We evaluated a benchmark dataset against baselines in 20 trials. https://github.com/fictional/empty'
  const entries = [
    ['One new paper','2026-05-30','A paper sail folds.'],
    ['Second new paper','2026-05-30',detailed],
    ['Earlier study','2026-03-01',detailed],
    ['Rare study','2025-12-01',detailed],
    ['Too early','2025-11-29',detailed],
    ['Weak older paper','2026-05-01','A passing mention.'],
    ['Old revision','2025-10-10',detailed,'2026-05-30'],
    ['Unrelated sailing','2026-05-30',detailed],
  ].map(([title,published,abstract,updated],i) => '<entry><id>https://arxiv.org/abs/2605.9800' + i + (updated?'v2':'v1') +
    '</id><title>' + (i===7 ? '' : 'Contact loop ') + title + '</title><published>' + published + 'T00:00:00Z</published>' +
    '<updated>' + (updated || published) + 'T00:00:00Z</updated><author><name>Echo Breeze</name></author><summary>' + abstract + '</summary></entry>')
  const discovery = createDiscovery(async url => {
    if (url.includes('crossref.org')) {
      assert.equal(new URL(url).searchParams.get('sort'),'published')
      return Response.json({ message:{items:[{ ...work('Different topic',1), indexed:{'date-time':'2026-05-30T13:12:00Z'} }] } })
    }
    return new Response('<feed><updated>2026-05-29T00:00:00-04:00</updated>' + entries.join('') + '</feed>')
  },{gap:0})
  const plan = planScan(config,ms)
  assert.equal(plan.primaryFrom,'2026-02-28')
  assert.equal(plan.from,'2025-11-30')
  const { candidates,sources } = await discovery.scan(config,ms,new AbortController().signal,plan)
  assert.equal(sources[0].updatedAt,Date.parse('2026-05-29T04:00:00Z'))
  assert.equal(sources[1].updatedAt,Date.parse('2026-05-30T13:12:00Z'))
  assert.equal(candidates.length,6)
  const select = (plan, n = 10, history = [], checks = sources) => selectArticles(candidates,history,n,plan,checks)
  const first = select(plan)
  assert.deepEqual(first.counts,{new:2,revision:1,review:2})
  assert.deepEqual(first.picked.map(a => a.item.ids.arxiv.slice(-1)),['1','0','6','2','3'])
  assert.equal(first.extended,true)
  assert.equal(first.filtered,1)
  assert.equal(select(plan,4).extended,false)
  assert.equal(select(planScan({...config,extend:false},ms)).picked.length,4)
  const narrowing = planScan(config,ms,{issues:1})
  assert.equal(narrowing.stage,'narrow')
  assert.equal(narrowing.from,'2026-04-30')
  assert.equal(select(narrowing).picked.length,3)
  const tracking = planScan(config,ms,{issues:1,seen:10})
  assert.equal(tracking.stage,'track')
  assert.equal(planScan(config,ms,{issues:3}).stage,'track')
  assert.equal(select(tracking,10,first.picked.slice(0,2)).picked.length,1)
  const recent = planScan({...config,mode:'recent'},ms)
  assert.equal(recent.from,'2026-05-25')
  assert.equal(select(recent).picked.length,3)
  const past = {...first.picked[3],updated:'2026-05-08',item:{...first.picked[3].item,date:'2026-05-08'}}
  const fallback = checks => selectArticles([past],[],10,tracking,checks).picked
  assert.equal(fallback(sources).length,1)
  for (const source of [{error:'HTTP 503'},{truncated:true,oldest:'2026-05-28'},{stale:true}]) assert.equal(fallback([source]).length,0)
})

test('different topics do not repeat the same paper during concurrent AI scans or reuse another topic’s progress', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const {sql,services:{library}} = app
  const user = sql.addUser({name:'Foam',email:'foam@example.test'})
  const other = sql.addUser({name:'Surf',email:'surf@example.test'})
  const discovery = createDiscovery(async () => new Response(atom()),{gap:0})
  const ai = {ready:()=>true,complete:async () => {
    await new Promise(resolve => setTimeout(resolve,10))
    return JSON.stringify({overview:'Loop analysis',articles:[{index:0,evidence:'We use twelve loops.'}]})
  }}
  const service = createSubscriptions({sql,library,ai,discovery,clock:()=>start})
  const topic = (user,query) => service.configure(user,{...config,query,ai:true,sources:['arxiv']}).id
  const a = topic(user,'contact loop'), b = topic(user,'paper boats'), c = topic(other,'paper boats')
  for (const [account,feed] of [[user,a],[user,b],[other,c]]) service.start(account,feed)
  await service.idle()
  const issues = [service.issue(user,a),service.issue(user,b)]
  assert.equal(issues.flatMap(i=>i.articles).length,1)
  assert.equal(issues.find(i=>!i.articles.length).summary.overview,undefined)
  assert.equal(service.issue(other,c).articles.length,1)
  service.configure(other,{...config,query:'paper boats',sources:['arxiv']},c)
  service.start(other,c)
  await service.idle()
  assert.equal(service.issue(other,c).summary.stage,'narrow')
  service.configure(other,{...config,query:'test pool',sources:['arxiv']},c)
  service.start(other,c)
  await service.idle()
  assert.equal(service.issue(other,c).summary.stage,'start')
  assert.equal(service.issue(other,c).articles.length,0)
  const item = service.issue(other,c,service.issue(other,c).runs.at(-1).id).articles[0].item
  library.save(other,library.personal(other.id),item)
  service.remove(other,c)
  const d = topic(other,'contact loop')
  service.start(other,d)
  await service.idle()
  assert.equal(service.issue(other,d).articles.length,0)
  await service.close()
})

test('a crowded Crossref page prompts a separate recent search without allowing old, newly indexed records to lead', async () => {
  const now = Date.parse('2026-03-02T08:00Z')
  const calls = []
  const fetch = async url => {
    const params = new URL(url).searchParams
    calls.push([params.get('sort'),params.get('filter')])
    const crowded = params.get('sort') === 'published'
    const entries = crowded ? [work('Irrelevant single word loop',1)] :
      params.get('filter').endsWith('2026-03-02') ? [work('Contact loop in toy gliders',2)] :
      [{...work('Contact loop benchmark dataset',3,[2026,1,8]), abstract:'Experiments on 40 tasks.',indexed:{'date-time':'2026-03-02T07:30:00Z'}}]
    return Response.json({message:{'total-results':crowded ? 250 : entries.length,items:entries}})
  }
  const discovery = createDiscovery(fetch)
  const plan = planScan(config,now)
  const {candidates,sources} = await discovery.scan({...config,sources:['crossref']},now,new AbortController().signal,plan)
  assert.deepEqual(calls,[
    ['published','from-pub-date:2025-09-02,until-pub-date:2026-03-02'],
    ['relevance','from-pub-date:2026-02-24,until-pub-date:2026-03-02'],
    ['relevance','from-pub-date:2025-12-02,until-pub-date:2026-02-23'],
  ])
  assert.equal(sources[0].split,true)
  assert.equal(sources[0].updatedAt,Date.parse('2026-03-02T07:30:00Z'))
  assert.deepEqual(selectArticles(candidates,[],5,plan,sources).picked.map(p => p.category),['new','review'])
  const next = planScan(config,now,{issues:1})
  assert.deepEqual(selectArticles(candidates,[],5,next,sources).picked.map(p=>p.category),['new'])
})

test('local weekly times across DST, skipped and repeated hours, and quarter-hour offsets', () => {
  const wall = (timeZone,time,ms,weekday=-1) => new Date(nextRun({...config,timeZone,time,weekday},Date.parse(ms))).toISOString()
  assert.equal(wall('America/New_York','02:30','2026-03-08T05:00Z'),'2026-03-08T07:30:00.000Z')
  assert.equal(wall('America/New_York','02:30','2026-03-08T07:30Z'),'2026-03-09T06:30:00.000Z')
  assert.equal(wall('America/New_York','01:30','2026-11-01T04:30Z'),'2026-11-01T05:30:00.000Z')
  assert.equal(wall('America/New_York','01:30','2026-11-01T05:30Z'),'2026-11-02T06:30:00.000Z')
  assert.equal(wall('America/New_York','09:30','2026-03-06T14:30Z',-2),'2026-03-09T13:30:00.000Z')
  assert.equal(wall('Europe/Paris','09:30','2026-03-23T08:30Z',1),'2026-03-30T07:30:00.000Z')
  assert.equal(wall('Asia/Kathmandu','09:30','2026-01-01T00:00Z'),'2026-01-01T03:45:00.000Z')
  assert.equal(wall('Pacific/Kiritimati','00:15','2026-01-01T09:00Z'),'2026-01-01T10:15:00.000Z')
  const { api,announcement } = arxivSchedule(Date.parse('2026-12-14T01:00Z'))
  assert.equal(stamp(announcement,'America/New_York'),'2026-12-13 20:00')
  assert.equal(stamp(api,'America/Los_Angeles'),'2026-12-13 21:00')
  assert.equal(stamp(api,'Asia/Tokyo'),'2026-12-14 14:00')
  assert.equal(beforeBatch(api-60000,'Asia/Tokyo'),true)
  assert.equal(beforeBatch(api,'Asia/Tokyo'),false)
  assert.equal(beforeBatch(Date.parse('2026-12-14T17:30Z'),'America/Los_Angeles'),false)
  assert.equal(suggestedTime('Asia/Shanghai',api),'13:30')
  assert.equal(suggestedTime('Asia/Kathmandu',api),'11:15')
  assert.equal(suggestedTime('America/Los_Angeles',api),'09:30')
  assert.equal(validZone('UTC'),true)
  assert.equal(validZone('UTC+8'),false)
  assert.deepEqual(editDraft(config,'纽约时间，工作日 09:30'),{timeZone:'America/New_York',weekday:-2,time:'09:30'})
  assert.deepEqual(editDraft(config,'Europe/Paris 14:05 weekdays'),{timeZone:'Europe/Paris',time:'14:05',weekday:-2})
})

test('a single server handles different local weekdays, preserves zones on edits and keeps legacy schedules',async t => {
  const app = await boot()
  t.after(() => app.stop())
  const {sql} = app
  const west = sql.addUser({name:'Fog',email:'fog@example.test'})
  const east = sql.addUser({name:'Rain',email:'rain@example.test'})
  let ms = Date.parse('2026-12-18T00:00Z')
  const service = createSubscriptions({sql,clock:()=>ms,ai:{ready:()=>false},discovery:{
    scan:async () => ({sources:[{source:'arxiv',count:0}],candidates:[]}),
  }})
  const input = {...config,time:'12:00',weekday:-2}
  const la = service.configure(west,{...input,timeZone:'America/Los_Angeles'})
  const tokyo = service.configure(east,{...input,timeZone:'Asia/Tokyo'})
  assert.equal(la.next,Date.parse('2026-12-18T20:00Z'))
  assert.equal(tokyo.next,Date.parse('2026-12-18T03:00Z'))
  const {timeZone,...legacy} = input
  assert.equal(service.configure(west,legacy,la.id).next,la.next)
  ms = Date.parse('2026-12-19T01:00Z') // 洛杉矶仍为周五，东京已是周六。
  service.tick()
  await service.idle()
  assert.equal(service.issue(west,la.id).runs.length,1)
  assert.equal(service.issue(east,tokyo.id).runs.length,0)
  assert.equal(service.list(east).feeds[0].next,Date.parse('2026-12-21T03:00Z'))
  assert.equal(service.list(west).feeds[0].next,Date.parse('2026-12-21T20:00Z'))
  assert.equal(service.list(west).serverTime,ms)
  sql.run('UPDATE subscriptions SET config=? WHERE id=?',JSON.stringify(legacy),tokyo.id)
  assert.equal(service.list(east).feeds[0].config.timeZone,'Asia/Shanghai')
  assert.equal(service.configure(east,legacy,tokyo.id).next,Date.parse('2026-12-21T04:00Z'))
  await service.close()
})
