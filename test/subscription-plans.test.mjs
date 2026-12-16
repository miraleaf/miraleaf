import test from 'node:test'
import assert from 'node:assert/strict'
import { articleAliases, editDraft, subscriptionDraft } from '../shared/discovery.js'
import { adjustSubscription } from '../lib/subscriptions.mjs'
import { createDiscovery, planScan, selectArticles } from '../lib/discovery.mjs'
import { filterEvidence } from '../lib/subscription-evidence.mjs'
import { matchArticles } from '../lib/subscription-matching.mjs'

import { activeResearch, searchGroups, researchPlan, listingDate, checkListings, repositoryEvidence, projectRepo } from '../lib/subscription-research.mjs'

const research = researchPlan.parse({
  goal:'验证动作改变后的环境轨迹',milestones:['闭环预测'],priority:['真实设备'],exclude:['离线美化'],
  topics:[{level:'A',name:'受控模拟',test:'需预测动作后果',terms:['learned simulator']},
    {level:'B',name:'轨迹评测',test:'验证交互',terms:['action benchmark']},
    {level:'C',name:'设备迁移',test:'验证可迁移性',terms:['transfer experiment']}],
  weekly:1,fields:['控制信号','延迟'],watch:['Paper Ferry'],categories:[],
})
const now = Date.parse('2026-10-10T16:30:00Z')
const local = { ready:() => false }
const draft = (profile,query = 'paper market') => ({...subscriptionDraft('zh','Pacific/Auckland',now),name:'纸船',query,profile})
const scan = (config,fetch) => createDiscovery(fetch).scan(config,now,new AbortController().signal)
const start = {current:subscriptionDraft('zh','Pacific/Auckland',now),message:'我想要世界模型相关的内容',conversation:true}

test('conversation plans, asks a question, preserves history and rejects malformed replies without silent fallback',async () => {
  const {draft:initial,mode} = await adjustSubscription(local,{},start,now)
  assert.equal(mode,'local')
  assert.equal(initial.name,'世界模型')
  assert.match(initial.query,/world model/)
  assert.equal(initial.semantic,false)
  const en = await adjustSubscription(local,{}, {...start,message:'I want to follow research on world models'},now)
  assert.equal(en.draft.name,'world models')
  const {draft:updated} = await adjustSubscription(local,{}, {...start,current:initial,message:'工作日早上九点，优先真机实验，最多五篇'},now)
  assert.deepEqual(updated,{...initial,weekday:-2,time:'09:00',limit:5,prefer:'真机实验'})
  const agent = fn => ({ready:()=>true,complete:async (_,req)=>JSON.stringify(fn(JSON.parse(req.prompt)))})
  const ask = await adjustSubscription(agent(()=>({question:'想关注哪些研究？'})),{},start,now)
  assert.ok(ask.question)
  assert.deepEqual(ask.draft,start.current)
  const history = [{message:start.message,reply:ask.question}]
  const proposal = await adjustSubscription(agent(req=>{
    assert.deepEqual(req.history,history)
    assert.equal(req.clock.zone,start.current.timeZone)
    return {reply:'推荐追踪环境动态。',changes:{name:'环境动态',query:'paper world',focus:'环境动态预测',sources:['openalex'],profile:'compute',research,enabled:false,ai:true}}
  }),{}, {...start,history,message:'环境动态'},now)
  assert.equal(proposal.draft.semantic,true)
  assert.equal(proposal.draft.enabled,true)
  assert.equal(proposal.draft.ai,false)
  assert.equal(proposal.draft.time,'09:30')
  const change = await adjustSubscription(agent(()=>({reply:'改为周三。',changes:{weekday:3,semantic:false}})),{}, {...start,current:proposal.draft,message:'每周三'},now)
  assert.deepEqual(change.draft,{...proposal.draft,weekday:3,research:{...research,weekly:3}})
  await assert.rejects(adjustSubscription(agent(()=>({reply:'好',changes:{name:'简报',sources:['other']}})),{},start))
  await assert.rejects(adjustSubscription(local,{}, {...start,message:'只用 ClinicalTrials.gov'}),/手动查阅/)
})

test('the planner keeps misplaced schedule fields without accepting conflicts or invalid sources', async () => {
  const changes = { name:'纸船', query:'paper boats', focus:'航迹', profile:['lab','empirical'], sources:['arxiv'], research }
  const plan = (extra, suffix = '') => adjustSubscription({
    ready: () => true,
    complete: async () => JSON.stringify({ reply:'按工作日跟进。', changes, ...extra }) + suffix,
  }, {}, start, now)
  const { draft } = await plan({ weekday:-2, time:'13:30', limit:2, enabled:false }, '}')
  assert.equal(draft.profile, 'lab')
  assert.equal(draft.time, '13:30')
  assert.equal(draft.limit, 2)
  assert.equal(draft.enabled, true)
  await assert.rejects(plan({ time:'29:99' }))
  await assert.rejects(plan({ sources:['other'] }))
  await assert.rejects(plan({ changes:{ ...changes, profile:['lab','unknown'] } }))
  await assert.rejects(plan({ changes:{ ...changes, time:'12:00' }, time:'13:30' }))
  await assert.rejects(plan({ limit:2 }, '}{"time":"12:00"}'))
})

test('screening accepts a different phrase, drops a homonym and an invented quote, and does not resubmit seen records',async () => {
  const config = {...draft('compute'),sources:['openalex'],semantic:true,focus:'比较船的航迹'}
  const titles = ['Paper market and price index','Mapping colored boats on the pond','A second fleet of blue ferries']
  const results = titles.map((title,i)=>({title,id:'https://openalex.org/W9900'+i,publication_date:'2026-10-09'}))
  const fetch = async ()=>Response.json({meta:{count:3},results})
  const {candidates} = await scan(config,fetch)
  assert.equal(candidates.length,3)
  assert.equal((await scan({...config,semantic:false},fetch)).candidates.length,1)
  const ai = {ready:()=>true,complete:async (_,req)=>{
    const {articles,focus} = JSON.parse(req.prompt)
    assert.equal(focus,config.focus)
    return JSON.stringify({matches:articles.map(({title,index})=>({
      index,reason:'运动轨迹',evidence:title === titles[2] ? 'fabricated evidence' : title.slice(0,13),
      relevance:title === titles[0] ? 4 : 23,contribution:12,support:6,
    }))})
  }}
  const plan = planScan(config,now)
  const result = await matchArticles(ai,{},config,candidates,[],plan)
  assert.equal(result.reviewed,3)
  assert.equal(result.candidates.length,1)
  const [item] = result.candidates
  assert.deepEqual(item.matches,[])
  assert.equal(item.item.title,titles[1])
  assert.equal(item.judgment.reason,'运动轨迹')
  assert.deepEqual(item.scores.slice(0,3),[23,12,6])
  const seen = [{aliases:articleAliases(item.item)}]
  const next = await matchArticles(ai,{},config,candidates,seen,plan)
  assert.equal(next.reviewed,2)
  assert.equal(next.candidates.length,0)
  await assert.rejects(matchArticles(local,{},config,candidates,[],plan),/unavailable/)
})

test('source, topic, nested inclusion and preference edits preserve unrelated settings',async () => {
  const current = {...draft('clinical'),sources:['pubmed','crossref']}
  const message = '主题改为糖尿病，只看随机对照试验，只用 PubMed，每周五 09:30，最多 5 篇'
  const { draft:updated } = await adjustSubscription(local,{}, {current,message})
  assert.deepEqual(updated,{...current,name:'糖尿病',query:'diabetes, diabetic',must:'随机对照试验',sources:['pubmed'],weekday:5,time:'09:30',limit:5})
  assert.deepEqual(editDraft(current,'我只想看随机对照试验每周三早上九点最多五篇'),{must:'随机对照试验',weekday:3,time:'09:00',limit:5})
  assert.deepEqual(editDraft(current,'每周五只推5篇'),{weekday:5,limit:5})
  assert.deepEqual(editDraft(current,'只看近 7 天，清空排除词'),{days:7,mode:'recent',exclude:''})
  await assert.rejects(adjustSubscription(local,{}, {current,message:'只用 ClinicalTrials.gov'}),/手动查阅/)
  assert.deepEqual(editDraft(updated,'加上 Crossref，排除综述，优先儿童'),{sources:['pubmed','crossref'],exclude:'综述',prefer:'儿童'})
  assert.deepEqual(editDraft(draft('social'),'只看小学教育，优先课堂干预，每周三 08:30，最多 6 篇'),
    {must:'小学教育',prefer:'课堂干预',weekday:3,time:'08:30',limit:6})
  assert.deepEqual(editDraft(current,'关键词改为 oral history，首期回顾六个月，每周三最多 5 篇'),
    {query:'oral history',name:'oral history',months:6,mode:'auto',weekday:3,limit:5})
  await assert.rejects(adjustSubscription(local,{}, {current:{...current,profile:'missing'},message}))
  await assert.rejects(adjustSubscription(local,{}, {current:updated,message:'移除 PubMed'}))
})

test('source-specific identifiers, precision, indexing and material survive the library schema',async () => {
  const config = {...draft('field'),days:14,sources:['pubmed','openalex','eric','datacite'],query:'sky paper'}
  const urls = {}
  const {sources,candidates} = await scan(config,async url => {
    const {hostname,searchParams} = new URL(url)
    urls[hostname] = searchParams
    const title = 'Sky paper'
    if (hostname === 'www.ebi.ac.uk') {
      const base = {source:'MED',title:title+' observations',pmid:'99000211',firstPublicationDate:'2026-10-08',firstIndexDate:'2026-10-10'}
      return Response.json({hitCount:3,resultList:{result:[base,
        {...base,pmid:'99000212',pubTypeList:{pubType:['Retracted Publication']}},{...base,source:'PPR',pmid:'99000213'}]}})
    }
    if (hostname === 'api.openalex.org') {
      const base = {id:'https://openalex.org/W9909001',title:title+' study',type:'book',publication_date:'2026-10-09',
        updated_date:'2026-10-10T09:08:07',abstract_inverted_index:{winter:[1],Monitoring:[0],sites:[2]}}
      return Response.json({meta:{count:3},results:[base,
        {...base,id:'https://openalex.org/W9909002',publication_date_precision:'month'},
        {...base,title:title+' record',doi:'https://doi.org/10.9987/paper-12',ids:{pmid:'https://pubmed.ncbi.nlm.nih.gov/99000211/'}}]})
    }
    if (hostname === 'api.ies.ed.gov') {
      const base = {id:'ED993421',title:title+' teaching report',publicationdate:'2026-10-08',publicationtype:['Reports - Research']}
      return Response.json({response:{numFound:4,docs:[base,{...base,id:'EJ993422',publicationdate:'2026-00-00'}]}})
    }
    if (hostname === 'api.datacite.org') {
      const record = (n,issued) => ({attributes:{doi:'10.9876/sky-'+n,titles:[{title:title+' dataset '+n}],
        types:{resourceTypeGeneral:'Dataset'},registered:'2026-10-10T02:00:00Z',dates:[{dateType:'Issued',date:issued}]}})
      return Response.json({meta:{total:3},data:[record(1,'2026-10-06'),record(2,'2019-02-01'),record(3,'2026')]})
    }
    throw Error('unexpected host')
  })
  assert.match(urls['www.ebi.ac.uk'].get('query'),/SRC:MED AND FIRST_PDATE:/)
  assert.match(urls['api.openalex.org'].get('filter'),/is_retracted:false/)
  assert.match(urls['api.ies.ed.gov'].get('search'),/publicationdate:\[2026-09-27 TO 2026-10-10\]/)
  assert.equal(urls['api.datacite.org'].get('resource-type-id'),'dataset')
  assert.equal(candidates.length,5)
  const [pubmed,openalex,alias,eric,data] = candidates
  assert.equal(pubmed.item.ids.pmid,'99000211')
  assert.equal(pubmed.item.date,'2026-10-08')
  assert.equal(sources[0].recordDate,'2026-10-10')
  assert.equal(openalex.item.abstract,'Monitoring winter sites')
  assert.equal(openalex.item.type,'book')
  assert.equal(sources[1].recordDate,'2026-10-10')
  assert.equal(sources[1].updatedAt,undefined)
  assert.equal(alias.item.ids.doi,'10.9987/paper-12')
  assert.ok(articleAliases(alias.item).includes('p:99000211'))
  assert.equal(eric.item.type,'report')
  assert.equal(sources[2].split,true)
  assert.deepEqual(sources.map(s=>s.incompleteDates),[0,1,1,1])
  assert.equal(data.item.date,'2026-10-06')
  assert.deepEqual(data.item.tags,['Dataset'])
  assert.equal(data.indexedAt,Date.parse('2026-10-10T02:00:00Z'))
  const selected = selectArticles(candidates,[],10,planScan(config,now),sources)
  assert.equal(selected.repeats,1)
  assert.equal(selected.picked.length,4)
  const previous = [{aliases:['d:10.9987/paper-12']}]
  assert.equal(selectArticles(candidates,previous,10,planScan(config,now),sources).repeats,2)
})

test('date-ordered results do not repeat the first page when the recent window is full',async () => {
  let calls = 0
  const config = {...draft('clinical'),sources:['pubmed']}
  const {sources} = await scan(config,async () => {
    calls++
    return Response.json({hitCount:60,resultList:{result:[{source:'MED',pmid:'99000211',
      title:'A fictional systematic review',firstPublicationDate:'2026-10-09'}]}})
  })
  assert.equal(calls,1)
  assert.equal(sources[0].recentTruncated,true)
  assert.equal(sources[0].split,false)
  assert.equal(selectArticles([],[],5,planScan(config,now,{issues:3}),sources).blocked,true)
})

test('a preferred method affects order within the current freshness tier and weak archives cannot fill gaps',async () => {
  const config = {...draft('empirical'),query:'paper market',sources:['openalex','crossref'],prefer:'双重差分'}
  const open = (id,date,title,words='') => ({
    id:'https://openalex.org/W991000'+id,publication_date:date,title:'Paper market '+title,
    abstract_inverted_index:Object.fromEntries(words.split(' ').map((word,i)=>[word,[i]])),
  })
  const results = [open(1,'2026-10-10','blue','fixed effects'),open(2,'2026-10-09','yellow','difference-in-differences'),
    open(3,'2026-09-12','pink','Difference-in-differences panel data'),open(4,'2026-09-11','white')]
  const fetch = async url => url.includes('openalex.org') ? Response.json({meta:{count:4},results}) : new Response(null,{status:429})
  const {sources,candidates} = await scan(config,fetch)
  assert.equal(sources[1].error,'HTTP 429')
  assert.equal(candidates[0].score,candidates[1].score)
  assert.equal(candidates[1].preferred,'difference-in-differences')
  assert.deepEqual(candidates[2].signals,['method','material'])
  assert.deepEqual(candidates[2].evidence,['Difference-in-differences','panel data'])
  const plan = planScan(config,now)
  const first = selectArticles(candidates,[],5,plan,sources)
  assert.equal(first.blocked,true)
  assert.deepEqual(first.picked.map(p=>p.item.title),['Paper market yellow','Paper market blue'])
  const full = selectArticles(candidates,[],5,plan,[sources[0]])
  assert.deepEqual(full.picked.map(p=>p.category),['new','new','review'])
  assert.equal(full.filtered,1)
  const next = selectArticles(candidates,full.picked.slice(0,1),5,planScan(config,now,{issues:1}),[sources[0]])
  assert.deepEqual(next.picked.map(p=>p.item.title),['Paper market blue'])
  const required = await scan({...config,must:'双重差分',exclude:'pink'},fetch)
  assert.deepEqual(required.candidates.map(p=>p.item.title),['Paper market yellow'])
})

test('material filters and discipline signals use the work itself, independent of author',() => {
  const item = {title:'A notebook of paper stars',authors:['Sky Calendar']}
  const examples = [
    ['clinical','Randomised controlled trial with measured outcomes'],
    ['text','An interpretation of manuscript fragments'],
    ['law','Comparative analysis of court opinions'],
    ['social','Qualitative interviews with students'],
    ['empirical','A natural experiment with panel data'],
    ['formal','Proof under weak assumptions'],
    ['field','Monitoring with a satellite dataset'],
    ['lab','Characterization using repeated samples'],
  ]
  for (const [id,abstract] of examples) {
    const result = filterEvidence(draft(id),{item:{...item,abstract}})
    assert.equal(result.evidence.filter(Boolean).length,2,id)
  }
  assert.equal(filterEvidence({...draft('formal'),exclude:'预印本'},{item,material:'preprint'}),null)
  assert.equal(filterEvidence({...draft('social'),must:'小学教育'},{item,subjects:['Elementary school']}).preferred,undefined)
  assert.equal(filterEvidence({...draft('social'),must:'小学教育'},{item:{...item,authors:['Elementary School']}}),null)
  assert.equal(filterEvidence({...draft('empirical'),must:'双重差分'},{item:{...item,abstract:'Where did we place the samples?'}}),null)
})

test('a private protocol filters weekly work in the saved time zone, not by device or UTC',() => {
  const monday = Date.parse('2026-10-11T23:00:00Z')
  const config = {...draft('compute'),research,semantic:true}
  assert.deepEqual(activeResearch(config,monday).topics.map(t=>t.level),['A','B','C'])
  const west = {...config,timeZone:'America/Los_Angeles'}
  assert.deepEqual(activeResearch(west,monday).topics.map(t=>t.level),['A','B'])
  assert.ok(searchGroups(config,monday).flat().includes('transfer experiment'))
  assert.ok(!searchGroups(west,monday).flat().includes('transfer experiment'))
  assert.deepEqual(searchGroups({...west,semantic:false},monday),[['paper market']])
  assert.equal(researchPlan.safeParse({...research,categories:['../../secrets']}).success,false)
  assert.equal(researchPlan.safeParse({...research,topics:[{...research.topics[0],terms:['https://invalid.example.test']}]}).success,false)
})

test('actual arXiv listings, partial failures and repository provenance stay distinct from estimates',async () => {
  const listing = day=>'<html><h3>Showing new listings for '+day+'</h3></html>'
  assert.equal(listingDate(listing('Friday, 9 October 2026')),'2026-10-09')
  assert.equal(listingDate(listing('Friday, 31 February 2026')),undefined)
  assert.equal(listingDate('<p>updated 2026-10-09</p>'),undefined)
  const config = {...draft('compute'),semantic:true,research:{...research,categories:['cs.CV','cs.AI','cs.LG']}}
  const pages = await checkListings(config,now,async url=>{
    if (url.includes('cs.LG')) throw Error('offline')
    return new Response(listing(url.includes('cs.CV')?'Friday, 9 October 2026':'Thursday, 8 October 2026'))
  },()=>now)
  assert.deepEqual(pages.map(row=>row.status),['observed','behind','unknown'])
  assert.equal(pages[2].date,undefined)
  assert.equal(pages[0].checkedAt,now)
  const row = {item:{abstract:'Our code is at https://github.com/fake-pond/paper-ferry.'}}
  assert.equal(projectRepo(row),'fake-pond/paper-ferry')
  assert.ok(articleAliases(row.item).includes('r:fake-pond/paper-ferry'))
  assert.equal(projectRepo({item:{abstract:'Based on https://github.com/fake-org/framework'}}),undefined)
  const stats = await repositoryEvidence(row,async url=>{
    assert.equal(url,'https://api.github.com/repos/fake-pond/paper-ferry')
    return Response.json({full_name:'fake-pond/paper-ferry',private:false,license:{spdx_id:'MIT'},stargazers_count:30,forks_count:2})
  },()=>now)
  assert.equal(stats.stars,30)
  assert.equal(stats.checkedAt,now)
  assert.equal((await repositoryEvidence(row,async ()=>Response.json({full_name:'other/project'}))).failed,true)
})

test('detailed screening verifies quotes and weekly boundaries and requires substantive changes for repeat versions',async () => {
  const config = {...draft('compute'),semantic:true,research}
  const plan = {...planScan(config,now),started:now}
  const quote = 'We compare actions on a paper pond'
  const change = 'We released the new trail annotations'
  const row = {source:'arxiv',matches:[],updated:'2026-10-09',version:2,item:{ids:{arxiv:'2609.99001'},title:'A blue ferry',
    abstract:quote+'. '+change+'. Our code is at https://github.com/fake-pond/paper-ferry.',date:'2026-09-23'}}
  const history = [{aliases:['a:2609.99001'],version:1}]
  const check = async (previous,extra={}) => {
    const ai = {ready:()=>true,complete:async ()=>JSON.stringify({matches:[{
      index:0,topic:1,milestone:0,reason:'对照不同动作',evidence:quote,relevance:22,contribution:12,support:8,
      facts:[{field:'控制信号',quote},{field:'延迟',quote:'invented 240 FPS'}],change,...extra,
    }]})}
    return matchArticles(ai,{},config,[row],history,plan,{previous:new Map([['2609.99001',previous]]),
      repository:async ()=>({url:'https://github.com/fake-pond/paper-ferry',stars:99,forks:5,license:'MIT',checkedAt:now})})
  }
  const {candidates} = await check(quote)
  assert.equal(candidates.length,1)
  const [item] = candidates
  assert.equal(item.audit.change,change)
  assert.deepEqual(item.audit.facts,[{field:'控制信号',quote}])
  assert.deepEqual(item.audit.gaps,['延迟','method','advantage','limitation','training','inference','release'])
  assert.deepEqual(item.scores,[22,null,10,11,10,8])
  assert.equal(item.score,61)
  assert.equal(selectArticles(candidates,history,5,plan).picked[0].category,'revision')
  assert.equal((await check(quote+'. '+change)).candidates.length,0)
  assert.equal((await check(quote,{change:'an invented result'})).candidates.length,0)
  assert.equal((await check(quote,{topic:3})).candidates.length,0)
  assert.equal((await check(quote,{topic:999})).candidates.length,0)
})

test('screen up to sixty unique candidates in two batches, keep verified results on partial failure',async () => {
  const config = {...draft('compute'),semantic:true,research}
  const plan = {...planScan(config,now),started:now}
  const rows = Array.from({length:64},(_,n)=>({source:'openalex',matches:[],updated:n<35?'2026-10-09':'2026-09-26',
    item:{date:n<35?'2026-10-09':'2026-09-26',title:'Paper market sample '+n,abstract:'We evaluate a new paper boat.'}}))
  const run = async partial => {
    let calls = 0
    return matchArticles({ready:()=>true,complete:async (_,req)=>{
      const {articles} = JSON.parse(req.prompt)
      assert.equal(articles.length,30)
      if (++calls===2 && partial) throw Error('temporary failure')
      return JSON.stringify({matches:[{index:0,relevance:22,contribution:11,support:7,reason:'New boats',evidence:'We evaluate',
        topic:1,milestone:0,facts:[]}]})
    }},{},config,rows,[],plan)
  }
  const result = await run(false)
  assert.equal(result.reviewed,60)
  assert.equal(result.remaining,4)
  assert.deepEqual(result.windows.map(w=>w.count),[35,60])
  const failed = await run(true)
  assert.equal(failed.reviewed,30)
  assert.equal(failed.partial,true)
  assert.equal(failed.candidates.length,1)
})
