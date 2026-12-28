import test from 'node:test'
import assert from 'node:assert/strict'
import { connectEvents } from '../web/src/api.js'

function setup(t, userId) {
  const sockets = [], events = [], details = []
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis,'location',{value:new URL('https://example.test'),configurable:true})
  t.after(()=>{if(prior) Object.defineProperty(globalThis,'location',prior); else delete globalThis.location})
  const original=globalThis.WebSocket
  globalThis.WebSocket=class {
    constructor() { sockets.push(this) }
    close() { this.onclose?.() }
  }
  t.after(()=>{globalThis.WebSocket=original})
  t.mock.timers.enable({apis:['setTimeout', 'Date'], now: 20000})
  const stop=connectEvents('demo',message=>{events.push(message.type); details.push(message)},undefined,userId)
  t.after(stop)
  return {sockets,events,stop,details}
}

test('离开项目不计为断线，旧连接的延迟回调不能更新页面',t=>{
  const {sockets,events,stop}=setup(t)
  const ws=sockets[0]
  ws.onopen()
  const late=ws.onmessage
  stop()
  late({data:'{"type":"files"}'})
  t.mock.timers.tick(20000)
  assert.deepEqual(events,['connected'])
  assert.equal(sockets.length,1)
})

test('同一次掉线的重试只报告一次，恢复后的第二次断线仍会报告',t=>{
  const {sockets,events,stop}=setup(t)
  sockets[0].onopen()
  sockets[0].onclose()
  t.mock.timers.tick(1000)
  sockets[1].onclose()
  t.mock.timers.tick(2000)
  sockets[2].onopen()
  sockets[2].onclose()
  stop()
  t.mock.timers.tick(20000)
  assert.equal(sockets.length,3)
  assert.deepEqual(events,['connected','disconnected','connected','disconnected'])
})

const flush = () => new Promise(resolve => setImmediate(resolve))

test('协作连接按首次异常分类，重试保留原因，连接异常不推断设备断网',t=>{
  const {sockets,details}=setup(t)
  const next=code=>{
    const s=sockets.at(-1)
    s.onopen()
    s.onclose({code,reason:'do not record this'})
    const event=details.at(-1)
    t.mock.timers.tick(15000)
    return event
  }
  assert.equal(next(1012).link.cause,'restart')
  assert.equal(next(1013).link.cause,'busy')
  assert.equal(next(1011).link.cause,'server')
  assert.equal(next(1006).link.cause,'transport')
  assert.equal(next(1000).link.cause,'closed')
  sockets.at(-1).onclose({code:1006})
  assert.equal(details.at(-1).link.cause,'closed')
  assert.doesNotMatch(JSON.stringify(details),/do not record/)
})

test('握手失败但无法核实登录时继续退避，确认已退出时停止重连',async t=>{
  const {sockets,events,details}=setup(t,'current')
  let online=false
  const probe=t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'/api/me')
    if (!online) throw new Error('offline')
    return Response.json({user:null})
  })
  await sockets[0].onclose({code:1006})
  t.mock.timers.tick(1000)
  await flush()
  assert.equal(probe.mock.callCount(),1)
  assert.equal(sockets.length,1, '服务不可达时先退避，不创建多余连接')
  online=true
  t.mock.timers.tick(2000)
  await flush()
  assert.equal(details.at(-1).access,'login')
  t.mock.timers.tick(30000)
  assert.equal(probe.mock.callCount(),2)
  assert.equal(sockets.length,1)
  assert.ok(!events.includes('connected'))
})

test('权限检查中离开项目，迟到的响应不得修改状态或重连',async t=>{
  const {sockets,events,stop}=setup(t,'current')
  const reply=Promise.withResolvers()
  t.mock.method(globalThis,'fetch',()=>reply.promise)
  sockets[0].onopen()
  const closing=sockets[0].onclose({code:4403})
  stop()
  reply.resolve(Response.json({user:null}))
  await closing
  t.mock.timers.tick(30000)
  assert.deepEqual(events,['connected','disconnected'])
  assert.equal(sockets.length,1)
})

test('服务繁忙时遵守 Retry-After，恢复前台不会越过服务端要求的等待时间',async t=>{
  const browser = new EventTarget()
  globalThis.window = browser
  t.after(()=>{delete globalThis.window})
  const {sockets,stop}=setup(t,'current')
  let ready=false
  const probe=t.mock.method(globalThis,'fetch',async ()=>ready
    ? Response.json({user:{id:'current'},csrf:'new'})
    : new Response(null,{status:503,headers:{'Retry-After':'15'}}))
  sockets[0].onopen()
  sockets[0].onclose({code:1013})
  t.mock.timers.tick(4999)
  assert.equal(probe.mock.callCount(),0)
  t.mock.timers.tick(1600)
  await flush()
  assert.equal(probe.mock.callCount(),1)
  ready=true
  browser.dispatchEvent(new Event('focus'))
  t.mock.timers.tick(14999)
  assert.equal(probe.mock.callCount(),1)
  t.mock.timers.tick(1)
  await flush()
  assert.equal(sockets.length,2)
  stop()
  browser.dispatchEvent(new Event('online'))
  assert.equal(sockets.length,2)
})

test('离线期间停止探测，联网后立即核对账号并只重连一次',async t=>{
  const browser = new EventTarget()
  globalThis.window = browser
  const before=Object.getOwnPropertyDescriptor(globalThis.navigator,'onLine')
  Object.defineProperty(globalThis.navigator,'onLine',{value:false,configurable:true})
  t.after(()=>{
    delete globalThis.window
    if (before) Object.defineProperty(globalThis.navigator,'onLine',before)
    else delete globalThis.navigator.onLine
  })
  const {sockets}=setup(t,'current')
  const probe=t.mock.method(globalThis,'fetch',async ()=>Response.json({user:{id:'current'},csrf:'new'}))
  sockets[0].onopen()
  sockets[0].onclose({code:1006})
  t.mock.timers.tick(60000)
  assert.equal(probe.mock.callCount(),0)
  Object.defineProperty(globalThis.navigator,'onLine',{value:true,configurable:true})
  browser.dispatchEvent(new Event('online'))
  browser.dispatchEvent(new Event('focus'))
  await flush()
  assert.equal(probe.mock.callCount(),1)
  assert.equal(sockets.length,2)
})
