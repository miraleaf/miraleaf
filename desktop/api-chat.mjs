import { apiClients } from '../shared/writing-cli.js'

// 目的地址只来自桌面程序。项目页面和模型只能选择预置助手，不能重定向带有密钥的请求。
export const apiTargets = {
  deepseek: { host:'api.deepseek.com', path:'/chat/completions', model:'deepseek-flash', portal:'https://platform.deepseek.com/api_keys' },
  'qwen-api': { host:'dashscope.aliyuncs.com', path:'/compatible-mode/v1/chat/completions', model:'qwen-plus', portal:'https://bailian.console.aliyun.com/' },
  'kimi-api': { host:'api.moonshot.cn', path:'/v1/chat/completions', model:'kimi-k3.2-flash', portal:'https://platform.kimi.com/console/api-keys' },
  doubao: { host:'ark.cn-beijing.volces.com', path:'/api/v3/chat/completions', model:'', portal:'https://console.volcengine.com/ark/region:cn-beijing/apiKey' },
  glm: { host:'open.bigmodel.cn', path:'/api/paas/v4/chat/completions', model:'glm-5.3', portal:'https://bigmodel.cn/usercenter/proj-mgmt/apikeys' },
  minimax: { host:'api.minimax.cn', path:'/v1/chat/completions', model:'MiniMax-M4', portal:'https://platform.minimaxi.com/user-center/basic-information/interface-key' },
  hunyuan: { host:'tokenhub.tencentmaas.com', path:'/v1/chat/completions', model:'hy3', portal:'https://console.cloud.tencent.com/tokenhub' },
}

function fail(status) {
  if ([401,403].includes(status)) throw Error('login')
  if ([402,429].includes(status)) throw Error('quota')
  if ([400,404,422].includes(status)) throw Error('model')
  throw Error('connection')
}

// SSE 可以从任意 UTF-8 字节处分块。只显示正文，工具参数与推理字段留在本地原生会话中。
async function answer(response,emit) {
  if (!response.ok) fail(response.status)
  const calls=new Map()
  let content='',reasoning='',finish='',pending='',bytes=0
  function read(line) {
    if (!line.startsWith('data:')) return
    const data=line.slice(5).trim()
    if (!data || data==='[DONE]') return
    const event=JSON.parse(data)
    if (event.error) fail(Number(event.error.code))
    const part=event.choices?.[0]
    if (!part) return
    const delta=part.delta||{}
    if (typeof delta.content==='string') { content+=delta.content;emit(delta.content) }
    if (typeof delta.reasoning_content==='string') reasoning+=delta.reasoning_content
    for (const chunk of delta.tool_calls||[]) {
      const index=chunk.index ?? 0
      if (!Number.isInteger(index) || index<0 || index>15) throw Error('limit')
      const call=calls.get(index) ?? {id:'',type:'function',function:{name:'',arguments:''}}
      if (chunk.id) call.id=chunk.id
      if (chunk.function?.name) call.function.name+=chunk.function.name
      if (chunk.function?.arguments) call.function.arguments+=chunk.function.arguments
      calls.set(index,call)
    }
    if (part.finish_reason) finish=part.finish_reason
  }
  const decoder=new TextDecoder()
  for await (const chunk of response.body) {
    if ((bytes+=chunk.length)>8*1024*1024) throw Error('limit')
    const lines=(pending+decoder.decode(chunk,{stream:true})).split('\n')
    pending=lines.pop()
    for (const line of lines) read(line)
  }
  read(pending+decoder.decode())
  // 连接中断时不执行半截工具指令，不重发任何一次写入。
  if (finish==='length') throw Error('limit')
  if (!['stop','tool_calls'].includes(finish) || (finish==='tool_calls')!==!!calls.size) throw Error('connection')
  const message={role:'assistant',content:content||null}
  if (reasoning) message.reasoning_content=reasoning
  if (calls.size) message.tool_calls=[...calls.values()]
  return message
}

export async function apiChat({client,mcp,signal,emit,fetchModel=fetch}) {
  const target=apiTargets[client.name]
  if (!target || !Object.hasOwn(apiTargets,client.name)) throw Error('model')
  const history=[]
  let id=0
  async function invoke(method,params) {
    const response=await fetch(mcp.url,{
      method:'POST',redirect:'error',signal,headers:{'content-type':'application/json',authorization:'Bearer '+mcp.secret},
      body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),
    })
    if (!response.ok) throw Error('connection')
    const {result}=await response.json()
    if (!result) throw Error('connection')
    return result
  }
  const {tools:catalog}=await invoke('tools/list',{})
  const tools=catalog.map(({name,description,inputSchema})=>({type:'function',function:{name,description,parameters:inputSchema}}))
  const permitted=new Set(catalog.map(t=>t.name))
  const url='https://'+target.host+target.path
  return {
    async send(text) {
      const key=await client.readKey()
      signal.throwIfAborted()
      if (!key) throw Error('login')
      const messages=[...history,{role:'user',content:text}]
      const seen=new Set()
      for (let round=0;round<10;round++) {
        signal.throwIfAborted()
        const body={model:client.model,stream:true,messages,tools}
        if (client.name==='qwen-api') body.enable_thinking=false
        if (client.name==='minimax') body.reasoning_split=true
        if (client.name==='glm') body.tool_stream=true
        const response=await fetchModel(url,{
          signal,method:'POST',redirect:'error',headers:{authorization:'Bearer '+key,'content-type':'application/json',accept:'text/event-stream'},
          body:JSON.stringify(body),
        })
        const reply=await answer(response,emit)
        signal.throwIfAborted()
        if (!reply.tool_calls) {
          if (!reply.content) throw Error('empty')
          // 跨轮只保留问答，避免重复上传实验数据、思考和已经过期的工具结果。
          history.push({role:'user',content:text},{role:'assistant',content:reply.content})
          while (history.length>24 || (history.length>2 && JSON.stringify(history).length>180000)) history.splice(0,2)
          return
        }
        messages.push(reply)
        const batch=reply.tool_calls.map(call=>{
          const {name,arguments:raw}=call.function
          if (!permitted.has(name) || !call.id || seen.has(call.id)) throw Error('unavailable')
          seen.add(call.id)
          const args=JSON.parse(raw||'{}')
          if (!args || typeof args!=='object' || Array.isArray(args)) throw Error('invalid')
          return {call,name,args}
        })
        for (const {call,name,args} of batch) {
          signal.throwIfAborted()
          const result=await invoke('tools/call',{name,arguments:args})
          const output=result.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n')||''
          messages.push({role:'tool',tool_call_id:call.id,content:(result.isError?'Tool error: ':'')+output.slice(0,150000)})
        }
      }
      throw Error('limit')
    },
    stop() {}, // createNativeChats 中的会话信号同步取消模型请求和本地 MCP。
  }
}

export const apiChats=Object.fromEntries(Object.keys(apiClients).map(name=>[name,apiChat]))
