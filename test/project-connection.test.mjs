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

function browserProject(t,userId) {
  const browser = globalThis.window = new EventTarget()
  const doc = globalThis.document = new EventTarget()
  doc.hidden = false
  t.after(()=>{ delete globalThis.window; delete globalThis.document })
  const session=setup(t,userId)
  const socket=session.sockets[0]
  const sent=[]
  socket.send=data=>sent.push(data)
  socket.onopen()
  const ready=()=>socket.onmessage({data:'{"type":"probe-ready"}'})
  return {...session,socket,browser,doc,sent,ready}
}

test('唤醒后旧连接仍显示打开却无响应，核对原账号后只重连一次',async t=>{
  const {socket,sockets,browser,details,events,sent,ready}=browserProject(t,'current')
  const auth=t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'/api/me')
    return Response.json({user:{id:'current'},csrf:'new'})
  })
  ready()
  browser.dispatchEvent(new Event('online'))
  browser.dispatchEvent(new Event('focus'))
  assert.deepEqual(sent,['probe'])
  t.mock.timers.tick(10000)
  assert.equal(details.at(-1).link.cause,'probe')
  t.mock.timers.tick(1000)
  await flush()
  assert.equal(auth.mock.callCount(),1)
  assert.equal(sockets.length,2)
  sockets[1].onopen()
  socket.onclose({code:1006})
  socket.onmessage({data:'{"type":"files"}'})
  assert.deepEqual(events,['connected','disconnected','connected'])
})

test('旧服务不支持探测时不误断，后台冻结不超时，前台收到应答不重建连接',t=>{
  const {socket,sockets,doc,browser,events,sent,ready,stop}=browserProject(t)
  browser.dispatchEvent(new Event('online'))
  t.mock.timers.tick(80000)
  assert.deepEqual(sent,[])
  ready()
  browser.dispatchEvent(new Event('online'))
  doc.hidden=true
  doc.dispatchEvent(new Event('visibilitychange'))
  t.mock.timers.tick(90000)
  assert.deepEqual(sent,['probe'])
  doc.hidden=false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(sent,['probe','probe'])
  socket.onmessage({data:'{"type":"probe-ok"}'})
  t.mock.timers.tick(11000)
  assert.deepEqual(events,['connected'])
  assert.equal(sockets.length,1)
  stop()
  t.mock.timers.tick(90000)
  assert.equal(sent.length,2)
})

test('前台没有唤醒事件时也能发现失联，正常消息会推迟空闲探测',t=>{
  const {socket,sent,ready,events}=browserProject(t)
  ready()
  t.mock.timers.tick(55000)
  socket.onmessage({data:'{"type":"files"}'})
  t.mock.timers.tick(55000)
  assert.deepEqual(sent,[])
  t.mock.timers.tick(5000)
  assert.deepEqual(sent,['probe'])
  t.mock.timers.tick(10000)
  assert.deepEqual(events,['connected','files','disconnected'])
})

test('项目握手卡住时超时重试，忽略已放弃连接的迟到成功',async t=>{
  const {sockets,details,events}=setup(t,'current')
  const requests=[]
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests.push(options.method || 'GET')
    return Response.json({user:{id:'current'},csrf:'new'})
  })
  t.mock.timers.tick(20000)
  assert.equal(details.at(-1).link.cause,'handshake')
  t.mock.timers.tick(1000)
  await flush()
  assert.deepEqual(requests,['GET','HEAD'])
  sockets[0].onopen()
  sockets[1].onopen()
  assert.deepEqual(events,['disconnected','connected'])
})

test('核对连接权限时服务短暂不可达，自动退避后恢复，明确撤权后停止',async t=>{
  const {sockets,details}=setup(t,'current')
  let online=false,member=true
  const probe=t.mock.method(globalThis,'fetch',async url=>{
    if (!online) return new Response(null,{status:503,headers:{'Retry-After':'4'}})
    if (url==='/api/me') return Response.json({user:{id:'current'},csrf:'fresh'})
    return new Response(null,{status:member ? 200 : 403})
  })
  sockets[0].onopen()
  await sockets[0].onclose({code:4403})
  assert.equal(details.at(-1).access,'unreachable')
  online=true
  t.mock.timers.tick(3999)
  assert.equal(probe.mock.callCount(),1)
  t.mock.timers.tick(1)
  await flush()
  assert.equal(sockets.length,2)
  sockets[1].onopen()
  member=false
  await sockets[1].onclose({code:4403})
  assert.equal(details.at(-1).access,'revoked')
  t.mock.timers.tick(60000)
  await flush()
  assert.equal(sockets.length,2)
  assert.equal(probe.mock.callCount(),5)
})

test('仅有同一连接明确的停服通知才将缺失关闭码归为重启',t=>{
  const {sockets,details,events}=setup(t)
  sockets[0].onopen()
  sockets[0].onmessage({data:'{"type":"service-restart"}'})
  sockets[0].onclose({code:1005})
  assert.equal(details.at(-1).link.cause,'restart')
  assert.deepEqual(events,['connected','disconnected'])
  t.mock.timers.tick(2000)
  sockets[1].onopen()
  sockets[0].onmessage({data:'{"type":"service-restart"}'})
  sockets[1].onclose({code:1005})
  assert.equal(details.at(-1).link.cause,'transport')
})

test('探测期间被系统挂起，唤醒时重新探测，不按过期时钟断开正常连接',t=>{
  const {socket,ready,sent,events,browser}=browserProject(t)
  ready()
  browser.dispatchEvent(new Event('online'))
  t.mock.timers.tick(90000)
  assert.deepEqual(sent,['probe','probe'])
  socket.onmessage({data:'{"type":"probe-ok"}'})
  t.mock.timers.tick(10000)
  assert.deepEqual(events,['connected'])
})

test('断网时项目和文件未收到 close 也会暂停，后台联网后只核对一次原账号',async t=>{
  const {socket,browser,doc,sockets,events,details,ready}=browserProject(t,'current')
  ready()
  const before=Object.getOwnPropertyDescriptor(navigator,'onLine')
  const setOnline=value=>Object.defineProperty(navigator,'onLine',{value,configurable:true})
  t.after(()=>before?Object.defineProperty(navigator,'onLine',before):delete navigator.onLine)
  const auth=t.mock.method(globalThis,'fetch',async ()=>Response.json({user:{id:'current'},csrf:'fresh'}))
  doc.hidden=true
  setOnline(false)
  browser.dispatchEvent(new Event('offline'))
  t.mock.timers.tick(90000)
  assert.equal(details.at(-1).link?.cause,'offline')
  assert.equal(auth.mock.callCount(),0)
  setOnline(true)
  browser.dispatchEvent(new Event('online'))
  await flush()
  doc.hidden=false
  doc.dispatchEvent(new Event('visibilitychange'))
  socket.onclose({code:1006})
  assert.equal(auth.mock.callCount(),1)
  assert.equal(sockets.length,2)
  sockets[1].onopen()
  assert.deepEqual(events,['connected','disconnected','connected'])
})

test('极短的网络切换只探测一次，旧探测超时不会断开已恢复的连接',t=>{
  const {socket,browser,events,sent,ready}=browserProject(t)
  ready()
  const before=Object.getOwnPropertyDescriptor(navigator,'onLine')
  const setOnline=value=>Object.defineProperty(navigator,'onLine',{value,configurable:true})
  t.after(()=>before?Object.defineProperty(navigator,'onLine',before):delete navigator.onLine)
  browser.dispatchEvent(new Event('online'))
  t.mock.timers.tick(8500)
  setOnline(false)
  browser.dispatchEvent(new Event('offline'))
  t.mock.timers.tick(2000)
  setOnline(true)
  browser.dispatchEvent(new Event('online'))
  socket.onmessage({data:'{"type":"probe-ok"}'})
  t.mock.timers.tick(20000)
  assert.deepEqual(sent,['probe','probe'])
  assert.deepEqual(events,['connected'])
})
