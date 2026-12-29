import test from 'node:test'
import assert from 'node:assert/strict'
import {createNativeChats} from '../desktop/native-chat.mjs'
import {createWritingBridge} from '../desktop/writing-bridge.mjs'
import {claudeChat} from '../desktop/chat-providers.mjs'
import {waitFor} from './helpers.mjs'

function session(t,idleMs) {
  const client={command:'synthetic',args:[],dirs:[]}
  const runs=[],events=[],calls=[]
  const factory=async ({signal,emit,mcp})=>{
    runs.push({signal,mcp})
    return {async send(prompt) {
      calls.push(prompt)
      if (prompt.endsWith('pause')) return new Promise(()=>{})
      emit('Reply')
    }}
  }
  const pool=createNativeChats({providers:{codex:factory,claude:factory},idleMs})
  t.after(()=>pool.reset())
  const send=(text,options={})=>pool.run({client,name:'codex',folders:[],signal:new AbortController().signal,
    forward:async()=>({result:{tools:[{name:'propose_edit'}]}}),report:e=>events.push(e),
    input:{text,history:[{role:'assistant',text:'previous reply'}],context:{},folders:[]},...options})
  return {client,pool,runs,events,calls,send}
}

test('原生对话复用同一进程，空闲时拒绝工具调用，授权仅限同一助手与目录',async t=>{
  const {pool,runs,calls,send,client}=session(t)
  assert.equal(await send('first',{remember:true}),'done')
  const {mcp}=runs[0]
  const idle=await fetch(mcp.url,{method:'POST',headers:{authorization:'Bearer '+mcp.secret},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})})
  assert.equal(idle.status,403)
  assert.ok(pool.authorized('codex',client,[]))
  assert.equal(pool.authorized('claude',client,[]),false)
  assert.equal(pool.authorized('codex',client,[{id:'new'}]),false)
  assert.equal(pool.authorized('codex',{...client,command:'other'},[]),false)
  assert.equal(await send('follow up'),'done')
  assert.match(calls[0],/previous reply/)
  assert.doesNotMatch(calls[1],/previous reply/)
  assert.equal(runs.length,1)
  assert.equal(pool.authorized('codex',client,[]),false)
  assert.equal(await send('other',{name:'claude'}),'done')
  assert.equal(runs.length,2)
  pool.reset('codex')
  assert.ok(runs[0].signal.aborted)
  assert.equal(runs[1].signal.aborted,false)
})

test('停止、空闲到期和重置后不可沿用会话权限',async t=>{
  const {pool,runs,send,client}=session(t,50)
  const controller=new AbortController()
  const first=send('pause',{signal:controller.signal,remember:true})
  await waitFor(()=>runs.length)
  controller.abort()
  assert.equal(await first,'stopped')
  assert.equal(await send('new',{remember:true}),'done')
  assert.equal(runs.length,2)
  await waitFor(()=>runs[1].signal.aborted)
  assert.equal(pool.authorized('codex',client,[]),false)
})

test('切换账号或失去访问权限后要求重新确认',async()=>{
  let denied=false,count=0
  const bridge=createWritingBridge({
    fetch:async url=>denied ? new Response('',{status:403}) : Response.json(url.endsWith('/me')?
      {user:{id:'a'},csrf:'synthetic'}:{id:'paper',role:'editor'}),
    confirm:async()=>{count++;return true},discover:()=>({codex:{}}),run:async()=>'done',
  })
  const send=(userId='a')=>bridge.request({origin:'https://example.test',userId,projectId:'paper',action:'send',data:{text:'test',history:[],name:'codex',remember:true}})
  assert.equal((await send()).status,'done')
  denied=true
  assert.equal((await send()).status,'account')
  denied=false
  assert.equal((await send('b')).status,'account')
  assert.equal((await send()).status,'done')
  assert.equal(count,2)
  bridge.clear()
})

test('Claude SDK 逐轮发送，回答去重，关闭时释放输入和进程',async()=>{
  const life=new AbortController()
  const answers=[]
  let closed=false
  function query({prompt,options}) {
    assert.equal(options.strictMcpConfig,true)
    assert.deepEqual(options.tools,[])
    assert.equal(options.persistSession,false)
    return {close(){closed=true},async *[Symbol.asyncIterator]() {
      for await (const value of prompt) {
        const text=value.message.content
        yield {type:'stream_event',event:{delta:{type:'text_delta',text}}}
        yield {type:'assistant',message:{content:[{type:'text',text}]}}
        yield {type:'result',subtype:'success',result:text}
      }
    }}
  }
  const chat=await claudeChat({query,cwd:'.',client:{command:'fake',args:[],dirs:[]},mcp:{url:'http://localhost/',secret:'synthetic'},
    emit:text=>answers.push(text),signal:life.signal})
  await chat.send('first')
  await chat.send('second')
  assert.deepEqual(answers,['first','second'])
  life.abort()
  assert.ok(closed)
})

test('Gemini 使用同一 ACP 会话，忽略其他会话和内部推理，拒绝附加权限',async t=>{
  // 用真实管道连接隔离的协议替身，避免依赖用户机器上的登录和模型额度。
  const script=`
    let seq=0
    const send=value=>console.log(JSON.stringify(value))
    const chunk=(sessionId,kind,text)=>send({method:'session/update',params:{sessionId,
      update:{sessionUpdate:kind,content:{type:'text',text}}}})
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params,result}=JSON.parse(line)
      if (method==='initialize') return send({id,result:{protocolVersion:1}})
      if (method==='session/new' && !seq) return send({id,result:{sessionId:'paper'}})
      if (method==='session/prompt' && params.sessionId==='paper') {
        chunk('other','agent_message_chunk','other')
        chunk('paper','agent_thought_chunk','hidden')
        chunk('paper','agent_message_chunk',params.prompt[0].text+'-'+(++seq))
        return send({id:'check-'+id,method:'session/request_permission',params:{sessionId:'paper'}})
      }
      if (result?.outcome?.outcome==='cancelled') return send({id:Number(id.split('-')[1]),result:{stopReason:'end_turn'}})
      process.exit(1)
    })
  `
  const pool=createNativeChats()
  t.after(()=>pool.reset())
  const client={command:process.execPath,args:['-e',script,'--'],dirs:[]}
  const answers=[]
  for (const text of ['one','two']) {
    const result=await pool.run({name:'gemini',client,folders:[],signal:AbortSignal.timeout(5000),
      input:{text,history:[],context:{},folders:[]},report:event=>answers.push(event.text.split('\n').at(-1)),
      forward:async()=>({result:{tools:[{name:'propose_edit'}]}})})
    assert.equal(result,'done')
  }
  assert.deepEqual(answers,['one-1','two-2'])
})
