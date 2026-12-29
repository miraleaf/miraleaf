import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import {apiClients,writingClients,defaultAssistants,sidebarAssistants,moveAssistant} from '../shared/writing-cli.js'
import {apiChat,apiTargets} from '../desktop/api-chat.mjs'
import {nativeProviders,acpDecision} from '../desktop/chat-providers.mjs'
import {assistantKeys} from '../desktop/assistant-keys.mjs'
import {openWritingMcp} from '../desktop/writing-mcp.mjs'
import {createWritingBridge} from '../desktop/writing-bridge.mjs'

test('检测助手时只返回当前账号已配置的服务商',async()=>{
  const queried=[]
  const bridge=createWritingBridge({
    discover:()=>({codex:{}}),
    fetch:async()=>Response.json({user:{id:'author'}}),
    keys:{list:async(origin,user)=>{queried.push(user);return ['deepseek']}},
  })
  const status=userId=>bridge.request({origin:'https://workspace.example',action:'status',userId})
  assert.deepEqual(await status('other'),['codex'])
  assert.deepEqual(await status('author'),['codex','deepseek'])
  assert.deepEqual(queried,['author'])
})

test('侧边栏可任意排序、隐藏项目入口，过滤未知项并恢复默认值',()=>{
  for(const invalid of [null,[],{},['constructor','user-command']])assert.deepEqual(sidebarAssistants(invalid),defaultAssistants)
  const items=sidebarAssistants(['kimi','kimi',null,'deepseek','codex','qwen-api'])
  assert.deepEqual(items,['kimi','deepseek','codex','qwen-api'])
  assert.deepEqual(moveAssistant(items,0,2),['deepseek','codex','kimi','qwen-api'])
  assert.deepEqual(moveAssistant(items,2,0),['codex','kimi','deepseek','qwen-api'])
  for (const i of [-1,12,undefined])assert.equal(moveAssistant(items,0,i),items)
  assert.deepEqual(sidebarAssistants(items,['codex']),['codex'])
  assert.deepEqual(Object.keys(nativeProviders).sort(),Object.keys(writingClients).sort())
  assert.deepEqual(Object.keys(apiTargets).sort(),Object.keys(apiClients).sort())
})

test('API 密钥按服务器、账户和服务商隔离，保存失败时不会回退为明文，轮换后旧会话失效',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'paper-profiles-'))
  t.after(()=>fs.rm(directory,{recursive:true,force:true}))
  let secure=false
  const storage={isAsyncEncryptionAvailable:async()=>secure,
    encryptStringAsync:async key=>Buffer.from(key.split('').reverse().join('')),
    decryptStringAsync:async value=>({result:value.toString().split('').reverse().join('')})}
  const keys=assistantKeys({directory,storage})
  const profile=['https://one.example','A','deepseek']
  const settings={model:'draft-1',key:'synthetic-only',remember:true}
  await assert.rejects(keys.save(...profile,settings),/storage/)
  assert.deepEqual(await fs.readdir(directory),[])
  await keys.save(...profile,{...settings,remember:false})
  assert.deepEqual(await fs.readdir(directory),[])
  assert.equal((await keys.info(...profile)).persisted,false)
  assert.equal(await (await keys.client(...profile)).readKey(),settings.key)
  keys.clear()
  assert.equal(await keys.client(...profile),null)
  secure=true
  await keys.save(...profile,settings)
  const saved=(await fs.readdir(directory))[0]
  assert.ok(!(await fs.readFile(path.join(directory,saved),'utf8')).includes(settings.key))
  const loaded=assistantKeys({directory,storage})
  assert.deepEqual(await loaded.list(profile[0],'A'),['deepseek'])
  assert.deepEqual(await loaded.list(profile[0],'B'),[])
  assert.deepEqual(await loaded.list('https://two.example','A'),[])
  assert.equal(await loaded.client(profile[0],'A','glm'),null)
  const old=await loaded.client(...profile)
  assert.equal(await old.readKey(),settings.key)
  assert.ok(!JSON.stringify(old).includes(settings.key))
  await loaded.save(...profile,{...settings,key:'',model:'draft-2'})
  assert.equal(await old.readKey(),'')
  const latest=await loaded.client(...profile)
  assert.equal(latest.model,'draft-2')
  assert.equal(await latest.readKey(),settings.key)
  await loaded.save(...profile,{remove:true})
  assert.equal(await latest.readKey(),'')
  assert.deepEqual(await fs.readdir(directory),[])
  await assert.rejects(loaded.save(profile[0],'A','constructor',settings),/unknown/)
  await assert.rejects(loaded.save(...profile,{...settings,model:'https://other.invalid'}),/invalid/)
})

test('ACP 仅在同一活动会话批准当前 MCP 的已授权工具，不给额外权限',()=>{
  const server='paper0031'
  const meta={toolName:'mcp__paper0031__propose_edit'}
  const call={sessionId:'paper',toolCall:{_meta:meta},options:[
    {optionId:'always',kind:'allow_always'},{optionId:'proceed_once',kind:'allow_once'}]}
  const ask=(params,active=true)=>acpDecision(params,'paper',server,{allows:name=>active&&name==='propose_edit'}).outcome
  assert.equal(ask(call).optionId,'proceed_once')
  assert.equal(ask({...call,toolCall:{title:meta.toolName},options:[{optionId:'approve_once',kind:'allow_once'}]}).optionId,'approve_once')
  for (const title of ['mcp__other__propose_edit','mcp__paper0031__accept_proposal','Bash','Read']) {
    assert.equal(ask({...call,toolCall:{title}}).outcome,'cancelled')
  }
  assert.equal(ask(call,false).outcome,'cancelled')
  assert.equal(ask({...call,sessionId:'wrong'}).outcome,'cancelled')
  assert.equal(ask({...call,options:[call.options[0]]}).outcome,'cancelled')
})

function stream(parts) {
  const data=parts.map(([delta,finish_reason=null])=>'data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\r\n\r\n').join('')+'data: [DONE]\n\n'
  const bytes=Buffer.from(data)
  return new Response(new ReadableStream({start(controller){
    for(let i=0;i<bytes.length;i+=5)controller.enqueue(bytes.subarray(i,i+5))
    controller.close()
  }}))
}
async function fixture(t) {
  const controller=new AbortController()
  t.after(()=>controller.abort())
  const calls=[]
  const forward=async request=>{
    if (request.method==='tools/list') return {result:{tools:['propose_edit','accept_proposal','read_file'].map(name=>({name,inputSchema:{type:'object'}}))}}
    calls.push(request.params)
    return {result:{content:[{type:'text',text:'synthetic-result'}]}}
  }
  const mcp=await openWritingMcp({forward,signal:controller.signal,report(){},folders:[]})
  return {mcp,signal:controller.signal,calls}
}

for(const name of Object.keys(apiClients)) {
  test(name+' 桌面直连流式回复，调用 MCP 并续写，不向可见消息透传推理内容和密钥',async t=>{
    const ctx=await fixture(t)
    const client={name,model:apiTargets[name].model||'ep-synthetic',readKey:async()=>'test-key'}
    const target=apiTargets[name]
    const requests=[]
    let output=''
    const chat=await apiChat({...ctx,client,emit:text=>{output+=text},fetchModel:async(url,options)=>{
      assert.equal(url,'https://'+target.host+target.path)
      assert.equal(options.redirect,'error')
      assert.equal(options.headers.authorization,'Bearer test-key')
      assert.ok(!options.body.includes(ctx.mcp.secret))
      assert.ok(!options.body.includes('test-key'))
      const body=JSON.parse(options.body)
      assert.deepEqual(body.tools.map(row=>row.function.name),['propose_edit','read_file'])
      requests.push(body)
      if(requests.length===1)return stream([
        [{reasoning_content:'private-note'}],
        [{tool_calls:[{index:0,id:'p',function:{name:'read_file',arguments:'{"pa'}}]}],
        [{tool_calls:[{index:0,function:{arguments:'th":"main.tex"}'}}]},'tool_calls'],
      ])
      return stream([[{content:'写作'}],[{content:'完成'},'stop']])
    }})
    await chat.send('本轮提问')
    await chat.send('继续')
    assert.equal(output,'写作完成写作完成')
    assert.deepEqual(ctx.calls,[{name:'read_file',arguments:{path:'main.tex'}}])
    assert.equal(requests[1].messages.at(-1).content,'synthetic-result')
    assert.equal(requests[1].messages.at(-2).reasoning_content,'private-note')
    assert.deepEqual(requests[2].messages.map(m=>m.content),['本轮提问','写作完成','继续'])
  })
}

test('失败、缺失片段或未授权工具不会触发写入或自动重试',async t=>{
  const ctx=await fixture(t)
  const client={name:'deepseek',model:'fixture',readKey:async()=>'test-key'}
  const tool=name=>({tool_calls:[{index:0,id:'p',function:{name,arguments:'{}'}}]})
  for(const [res,code] of [[new Response(null,{status:401}),/login/],[new Response(null,{status:429}),/quota/],
    [stream([[tool('propose_edit')]]),/connection/],[stream([[tool('accept_proposal'),'tool_calls']]),/unavailable/]]) {
    let sent=0
    const chat=await apiChat({...ctx,client,emit(){},fetchModel:async()=>{sent++;return res}})
    await assert.rejects(chat.send('test'),code)
    assert.equal(sent,1)
    assert.equal(ctx.calls.length,0)
  }
})
