import test from 'node:test'
import assert from 'node:assert/strict'
import { boot,client } from './helpers.mjs'
import { createArxivApi } from '../lib/arxiv-api.mjs'
import { createLibrary } from '../lib/library.mjs'
import { createDiscovery } from '../lib/discovery.mjs'
import { subscriptionDraft } from '../shared/discovery.js'
import { execFileSync } from 'node:child_process'

const xml=id=>'<feed><entry><id>https://arxiv.org/abs/'+id+'v1</id><title>Sky lanterns</title>'+
  '<author><name>Spruce Reed</name></author><published>2030-04-01T00:00:00Z</published></entry></feed>'

test('慢响应读到一半发生内存回收，超时信号仍能结束读取并释放队列',()=>{
  // 在子进程显式触发一次回收，避免依赖整套测试的内存压力。
  const moduleUrl=new URL('../lib/arxiv-api.mjs',import.meta.url).href
  execFileSync(process.execPath,['--expose-gc','--input-type=module','-e',`
    import {createArxivApi} from ${JSON.stringify(moduleUrl)}
    import {setTimeout as delay} from 'node:timers/promises'
    import assert from 'node:assert/strict'
    let calls=0
    const api=createArxivApi(async (_,{signal})=>({
      ok:true,text:()=>++calls===1 ? delay(650,'late',{signal}) : 'done',
    }),0)
    const controller=new AbortController()
    const first=api.read({id_list:'3004.98122'},controller.signal,150)
    const rejected=assert.rejects(first,{name:'TimeoutError'})
    await delay(10)
    global.gc()
    await rejected
    assert.equal(await api.read({id_list:'3004.98123'},controller.signal,150),'done')
  `],{timeout:5000})
})

test('同一个服务的订阅批量查询与文献库解析共用一个连接，读完响应后才放行',{timeout:12000},async t=>{
  const original=globalThis.fetch
  const reading=Promise.withResolvers(), gate=Promise.withResolvers()
  const times=[]
  globalThis.fetch=async url=>{
    assert.equal(new URL(url).hostname,'export.arxiv.org')
    times.push(Date.now())
    const id=new URL(url).searchParams.get('id_list')
    const response=new Response(xml(id))
    if (times.length===1) response.text=async()=>{
      reading.resolve()
      await gate.promise
      return xml(id)
    }
    return response
  }
  const app=await boot().finally(()=>{globalThis.fetch=original})
  t.after(()=>app.stop())
  const user=client(app.base)
  await user.register('lantern@example.test')
  const first=user.post('/api/library/arxiv-batch',['3004.98123'])
  await Promise.race([reading.promise,first.then(()=>assert.fail('批量查号未读取响应'))])
  const second=app.services.library.resolve({arxiv:'3004.98124'})
  let before
  try {
    await new Promise(resolve=>setImmediate(resolve))
    before=times.length
  } finally { gate.resolve() }
  assert.equal((await first).status,200)
  assert.equal((await second).title,'Sky lanterns')
  assert.equal(before,1)
  assert.equal(times.length,2)
  assert.ok(times[1]-times[0]>=3000)
})

test('文献库收到 429 后，排队中的订阅和查号共用冷却时间，不额外抓摘要页',async t=>{
  const app=await boot({},{listen:false})
  t.after(()=>app.stop())
  let now=Date.now(), count=0
  const fetch=async url=>{
    if (new URL(url).hostname==='api.crossref.org') {
      return Response.json({message:{items:[{DOI:'10.9999/lantern',title:['Canvas lanterns'],author:[]}]}})
    }
    count++
    assert.equal(new URL(url).hostname,'export.arxiv.org')
    if (count===1) return new Response(null,{status:429,headers:{'Retry-After':'600'}})
    return new Response(xml('3004.98115'))
  }
  const arxivApi=createArxivApi(fetch,0,()=>now)
  const library=createLibrary(app.sql,app.quota,{fetch,arxivApi})
  const discovery=createDiscovery(fetch,{gap:0,arxivApi})
  const first=library.resolve({arxiv:'3004.98115'})
  const queued=discovery.scan({...subscriptionDraft('en','UTC'),sources:['arxiv'],query:'lanterns'},now,AbortSignal.timeout(5000))
  await assert.rejects(first,{status:503})
  const {sources}=await queued
  assert.equal(sources[0].error,'cooldown')
  assert.equal(sources[0].retryAfterMs,600000)
  now+=599999
  await assert.rejects(library.resolve({arxiv:'3004.98115'}),{status:503})
  assert.deepEqual((await library.search('lanterns')).map(item=>item.source),['crossref'])
  assert.equal(count,1)
  now+=1
  assert.equal((await library.resolve({arxiv:'3004.98115'})).title,'Sky lanterns')
  assert.deepEqual((await library.search('lanterns')).map(item=>item.source),['arxiv','crossref'])
  assert.equal(count,3)
})

test('排队中的请求超时立即返回，前一项结束后也不再发出',async()=>{
  const gate=Promise.withResolvers()
  let count=0
  const api=createArxivApi(async()=>{ count++; await gate.promise; return new Response('ok') },0)
  const abort=new AbortController()
  const first=api.read({id_list:'3004.98122'},AbortSignal.timeout(2000))
  const second=api.read({id_list:'3004.98123'},abort.signal)
  abort.abort()
  try { await assert.rejects(second,{name:'AbortError'}) }
  finally { gate.resolve() }
  await first
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(count,1)
})
