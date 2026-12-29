import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { boot } from './helpers.mjs'
import { createArxivApi } from '../lib/arxiv-api.mjs'
import { openArxivIndex } from '../lib/arxiv-index.mjs'
import { createArxivMirror } from '../lib/arxiv-mirror.mjs'
import { parseArxivPage } from '../lib/arxiv-oai.mjs'
import { createDiscovery } from '../lib/discovery.mjs'
import { createSubscriptions } from '../lib/subscriptions.mjs'
import { subscriptionDraft } from '../shared/discovery.js'

const day=86400000, now=Date.parse('2030-04-05T10:00:00Z')
const terms=['saffron tiles'], from='2030-04-03', query={terms,from,ms:now}
const xml=(body,ms=now)=>'<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><responseDate>'+
  new Date(ms).toISOString()+'</responseDate>'+body+'</OAI-PMH>'
const page=(body,token='',ms=now)=>xml('<ListRecords>'+body+'<resumptionToken>'+token+'</resumptionToken></ListRecords>',ms)
const empty=ms=>xml('<error code="noRecordsMatch"/>',ms)
function record({id='3004.91234',stamp='2030-04-05',title='Saffron tiles &amp; lattices',deleted=false,
    comments='',v2=false,first='2030-04-05T07:00:00Z'}={}) {
  return '<record><header'+(deleted?' status="deleted"':'')+'><identifier>oai:arXiv.org:'+id+
    '</identifier><datestamp>'+stamp+'</datestamp></header>'+(deleted?'':'<metadata>'+
    '<arXivRaw xmlns="http://arxiv.org/OAI/arXivRaw/"><id>'+id+'</id><submitter>Never stored</submitter>'+
    '<version version="v1"><date>'+first+'</date></version>'+
    (v2?'<version version="v2"><date>Sat, 6 Apr 2030 06:44:00 GMT</date></version>':'')+
    '<authors>Coral Glen and Rowan Dot</authors><categories>cs.CV cs.LG</categories>'+
    '<title>'+title+'</title><abstract>We compare two tessellations in 32 trials with a baseline.</abstract>'+
    '<comments>'+comments+'</comments><doi>10.1234/fake-sample</doi></arXivRaw></metadata>')+'</record>'
}
function temp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'test-oai-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
function fixture(t,days=35,available) {
  const file=path.join(temp(t),'arxiv.sqlite')
  const open=()=>openArxivIndex(file,days,available)
  let store=open()
  t.after(()=>store.close())
  return {get db(){return store},restart(){store.close();store=open()}}
}

test('OAI 按来源格式解析，忽略提交人，拒绝截断、错误标识及非法 XML',()=>{
  const {records:[r]}=parseArxivPage(page(record()))
  assert.equal(r.title,'Saffron tiles & lattices')
  assert.equal(r.categories,'cs.CV cs.LG')
  assert.equal(r.doi,'10.1234/fake-sample')
  assert.ok(!JSON.stringify(r).includes('Never stored'))
  assert.equal(parseArxivPage(empty(now)).records.length,0)
  for (const bad of ['<!DOCTYPE x>'+page(record()),page(record()).slice(0,-9),page(''),'<html/>',
    page(record({id:'bad'})), page(record({stamp:'2030-02-29'})),page(record({first:'bad'}))])
    assert.throws(()=>parseArxivPage(bad),/invalid_oai/)
  assert.throws(()=>parseArxivPage(xml('<error code="badResumptionToken"/>')),/bad_token/)
  assert.throws(()=>parseArxivPage(xml('<error code="badArgument"/>')),/oai_error/)
})

test('分页提交与覆盖范围同步，重启续传，失败重放不会重复入库或跳过边界日',t=>{
  const f=fixture(t)
  const first=f.db.claim(now)
  assert.deepEqual(first.params,{metadataPrefix:'arXivRaw',from:'2030-03-01'})
  assert.equal(f.db.claim(now),null)
  f.db.apply(first.id,page(record(),'01+/=token'),now)
  assert.equal(f.db.search(query),null)
  f.restart()
  const next=f.db.claim(now)
  assert.deepEqual(next.params,{resumptionToken:'01+/=token'})
  assert.throws(()=>f.db.apply(next.id,page(record({id:'3004.98765'})+record({stamp:'2028-01-01'})),now),/invalid_oai/)
  assert.equal(f.db.status().papers,1)
  f.db.fail(next.id,'bad_token',now)
  assert.equal(f.db.claim(now+100),null)
  const retry=f.db.claim(now+60000)
  assert.deepEqual(retry.params,first.params)
  f.db.apply(retry.id,page(record(),'second'),now+60000)
  f.db.apply(f.db.claim(now+61000).id,page(record({id:'3004.99999'}),'',now+61000),now+61000)
  assert.equal(f.db.status().through,now)
  assert.equal(f.db.status().papers,2)
  assert.equal(f.db.claim(now+62000),null)
  assert.equal(f.db.search({...query,from:'2030-02-28'}),null)
  assert.equal(f.db.search({...query,from:'2030-02-28',limit:1}).truncated,true)
  assert.equal(f.db.search({...query,limit:1}).truncated,true)
  assert.equal(f.db.search({...query,terms:['CS.cv']}).rows.length,2)
  assert.equal(f.db.search({...query,terms:['saffron lattice']}).rows.length,0)
  assert.equal(f.db.search({...query,ms:now+day}),null)
  const delta=f.db.claim(now+day)
  assert.equal(delta.params.from,'2030-04-05')
  f.db.apply(delta.id,empty(now+day),now+day)
  assert.equal(f.db.search({...query,ms:now+day}).rows.length,2)
})

test('更正只更新最新版本，元数据维护不触发旧文推送，删除和撤回不再命中',t=>{
  const {db}=fixture(t)
  db.apply(db.claim(now).id,page(record()+record({id:'3004.91000',first:'2029-03-02'})+
    record({id:'3004.91001',comments:'This paper has been withdrawn by its authors.'})),now)
  assert.equal(db.search(query).rows.length,1)
  const tomorrow={...query,ms:now+day}
  db.apply(db.claim(tomorrow.ms).id,page(record({stamp:'2030-04-06',title:'Ivory tiles',v2:true}),'',tomorrow.ms),tomorrow.ms)
  assert.equal(db.search(tomorrow).rows.length,0)
  const [row]=db.search({...tomorrow,terms:['ivory tiles']}).rows
  assert.equal(row.version,2)
  assert.equal(row.item.date,'2030-04-05')
  assert.equal(row.updated,'2030-04-06')
  assert.deepEqual(row.item.authors,['Coral Glen','Rowan Dot'])
  const ms=now+day*2
  db.apply(db.claim(ms).id,page(record({stamp:'2030-04-07',deleted:true}),'',ms),ms)
  assert.equal(db.search({...query,ms,terms:['ivory tiles']}).rows.length,0)
  assert.equal(db.status().removed,2)
})

test('空间不足先停回填，回填与日更不重叠，旧数据不得覆盖新记录',t=>{
  let free=2.5
  const {db}=fixture(t,70,()=>free*1024**3)
  db.apply(db.claim(now).id,page(record()),now)
  assert.equal(db.claim(now),null)
  assert.equal(db.status().error,'low_disk')
  assert.equal(db.search(query).rows.length,1)
  free=5
  const h=db.claim(now+900000)
  assert.deepEqual(h.params,{metadataPrefix:'arXivRaw',from:'2030-01-25',until:'2030-02-28'})
  db.apply(h.id,page(record({stamp:'2030-02-19',deleted:true}),'history'),now+900000)
  assert.equal(db.status().coverage,'2030-03-01')
  const daily=db.claim(now+day)
  assert.equal(daily.kind,'daily')
  db.apply(daily.id,empty(now+day),now+day)
  const again=db.claim(now+day)
  assert.equal(again.params.resumptionToken,'history')
  db.apply(again.id,page(record({stamp:'2030-02-20',deleted:true}),'',now+day),now+day)
  assert.equal(db.status().coverage,'2030-01-25')
  assert.equal(db.search({...query,ms:now+day}).rows.length,1)
})

test('工作进程遇限流后续传，定时订阅直接从共享库投递，完整空结果不再外查',async t=>{
  const app=await boot({}, {listen:false})
  t.after(()=>app.stop())
  let ms=now-180000, harvests=0, searches=0
  const fetch=async url=>{
    const u=new URL(url)
    if (u.hostname==='export.arxiv.org') {
      searches++
      return new Response('<feed><opensearch:totalResults>0</opensearch:totalResults></feed>')
    }
    assert.equal(u.hostname,'oaipmh.arxiv.org')
    assert.equal(u.searchParams.get('verb'),'ListRecords')
    if (++harvests===1) return new Response(null,{status:429,headers:{'Retry-After':'120'}})
    if (harvests===2) return new Response(page(record(),'foo/token+=',ms))
    assert.deepEqual([...u.searchParams],[['verb','ListRecords'],['resumptionToken','foo/token+=']])
    return new Response(page(record({id:'3004.99222',deleted:true}),'',ms))
  }
  const arxivApi=createArxivApi(fetch,0,()=>ms)
  const mirror=createArxivMirror({dataDir:app.dataDir,arxivApi,clock:()=>ms,days:35})
  t.after(()=>mirror.close())
  const discovery=createDiscovery(fetch,{arxivApi,mirror})
  const config={...subscriptionDraft('en','UTC'),enabled:true,query:'saffron tiles',name:'Saffron tiles',
    sources:['arxiv'],time:'10:00',weekday:-1,days:1,mode:'recent',ai:false,semantic:false,external:true}
  const scan=(query=config.query)=>discovery.scan({...config,query},ms,AbortSignal.timeout(5000))
  await scan()
  assert.equal(searches,1)
  assert.equal((await mirror.sync())[0].error,'HTTP 429')
  assert.equal((await mirror.status()).retryAt,ms+120000)
  ms+=119999
  assert.deepEqual(await mirror.sync(),[])
  ms++
  const [one,two]=await Promise.all([mirror.sync(4),mirror.sync(4)])
  assert.deepEqual(one,two)
  assert.equal(one.at(-1).complete,true)
  assert.equal(harvests,3)
  assert.equal((await scan('absent subject')).sources[0].count,0)
  const user=app.sql.addUser({name:'Lilac',email:'lilac@example.test'})
  const service=createSubscriptions({sql:app.sql,ai:{ready:()=>false},clock:()=>ms,
    discovery:{scan:discovery.scan,figure:async()=>null}})
  t.after(()=>service.close())
  const {id}=service.configure(user,config)
  ms=now
  service.tick()
  await service.idle()
  const issue=service.issue(user,id)
  assert.equal(issue.summary.sources[0].local,true)
  assert.equal(issue.articles.length,1)
  assert.equal(searches,1)
  ms+=day
  await scan()
  assert.equal(searches,2)
})

test('服务定时器只在有有效订阅时自动启动，同一批只拉取一次',async t=>{
  let scans=0
  const schedule=globalThis.setInterval
  const timers=[]
  t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{
    if (ms===15000) timers.push(fn)
    return schedule(fn,ms,...args)
  })
  t.mock.method(globalThis,'fetch',async url=>{
    assert.ok(String(url).startsWith('https://oaipmh.arxiv.org/'))
    scans++
    return new Response(empty(Date.now()))
  })
  const app=await boot({MIRALEAF_ARXIV_SYNC:'auto',MIRALEAF_ARXIV_HISTORY_DAYS:'1'},{listen:false})
  t.after(()=>app.stop())
  const run=()=>timers.forEach(fn=>fn())
  const file=path.join(app.dataDir,'arxiv-metadata.sqlite')
  run()
  assert.equal(fs.existsSync(file),false)
  const user=app.sql.addUser({name:'Mint',email:'mint@example.test'})
  const service=createSubscriptions({sql:app.sql,ai:{ready:()=>false},discovery:{}})
  const {id}=service.configure(user,{...subscriptionDraft('en','UTC'),query:'saffron tiles',name:'Saffron tiles',
    sources:['arxiv'],enabled:true,ai:false,semantic:false})
  await service.close()
  app.sql.run('UPDATE subscriptions SET next_run=? WHERE id=?',Date.now()+day,id)
  app.sql.run('UPDATE users SET disabled=1 WHERE id=?',user.id)
  run()
  assert.equal(fs.existsSync(file),false)
  app.sql.run('UPDATE users SET disabled=0 WHERE id=?',user.id)
  run()
  run()
  for (let i=0;i<250 && !scans;i++) await wait(20)
  assert.equal(scans,1)
  const reader=new DatabaseSync(file,{readOnly:true})
  try {
    const done=()=>JSON.parse(reader.prepare('SELECT data FROM sync').get().data).through
    for (let i=0;i<250 && !done();i++) await wait(20)
    assert.ok(done())
    run()
    await wait(50)
    assert.equal(scans,1)
  } finally { reader.close() }
})
