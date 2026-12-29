import fs from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { chatEnv, chatRpc } from './chat-rpc.mjs'
import { apiChats } from './api-chat.mjs'
import { streamReader } from './writing-cli.mjs'

// 不授予进程执行、磁盘编辑或额外权限。论文读写只走本机受限的 Miraleaf MCP。
function rejectAction(method) {
  if (method==='item/permissions/requestApproval') return {permissions:{},scope:'turn'}
  if (method==='mcpServer/elicitation/request') return {action:'decline',content:null}
  if (method.endsWith('/requestApproval')) return {decision:'decline'}
}

export async function codexChat({client,cwd,mcp,emit,lost,signal}) {
  let thread,turn
  const args=['app-server','--listen','stdio://']
  for (const option of ['features.shell_tool=false','features.view_image=false','features.plugins=false',
    'features.multi_agent=false','features.hooks=false','web_search="disabled"','sandbox_mode="read-only"','approval_policy="never"',
    'mcp_servers.miraleaf_paper.url='+JSON.stringify(mcp.url),'mcp_servers.miraleaf_paper.required=true',
    'mcp_servers.miraleaf_paper.bearer_token_env_var="MIRALEAF_CLI_KEY"',
    'mcp_servers.miraleaf_paper.default_tools_approval_mode="approve"']) args.push('-c',option)
  const rpc=chatRpc({client,cwd,args,env:{MIRALEAF_CLI_KEY:mcp.secret},request:rejectAction,
    exit(error) { turn?.reject(error);lost() },
    notify(method,p) {
      if (!turn || !thread || p.threadId!==thread) return
      const id=p.turnId ?? p.turn?.id
      if (id && turn.id && id!==turn.id) return
      if (method==='turn/started') turn.id=id
      if (method==='item/agentMessage/delta' && typeof p.delta==='string') {
        turn.streamed.add(p.itemId)
        emit(p.delta)
      }
      if (method==='item/completed' && p.item?.type==='agentMessage' && !turn.streamed.has(p.item.id)) emit(p.item.text)
      if (method==='turn/completed') {
        if (p.turn?.status==='completed') turn.resolve()
        else turn.reject(Error(p.turn?.error?.message||'turn failed'))
      }
    }})
  signal.addEventListener('abort',()=>rpc.close(),{once:true})
  await rpc.call('initialize',{clientInfo:{name:'miraleaf',title:'Miraleaf',version:'1.0.0'},capabilities:{}})
  rpc.send({method:'initialized'})
  const account=await rpc.call('account/read',{refreshToken:false})
  if (!account.account && account.requiresOpenaiAuth) throw Error('login')
  // 用户在 Codex 中还可能添加了其他项目或助手，当前写作线程不调用它们。
  const {config}=await rpc.call('config/read',{includeLayers:false})
  const disabled=Object.fromEntries(Object.keys(config?.mcp_servers||{}).filter(id=>id!=='miraleaf_paper').map(id=>[id,{enabled:false}]))
  const result=await rpc.call('thread/start',{cwd,ephemeral:true,approvalPolicy:'never',sandbox:'read-only',
    config:{mcp_servers:{...disabled,miraleaf_paper:{url:mcp.url,bearer_token_env_var:'MIRALEAF_CLI_KEY',required:true,default_tools_approval_mode:'approve'}}},developerInstructions:'Use only miraleaf_paper MCP tools in the editor. Do not use local files, other servers or shell commands.'})
  thread=result?.thread?.id
  if (!thread) throw Error('unsupported version')
  return {
    async send(text) {
      const job=turn={...Promise.withResolvers(),streamed:new Set()}
      // 某些版本会在 turn/start 的响应之前通知完成或进程退出。
      job.promise.catch(()=>{})
      try {
        const started=await rpc.call('turn/start',{threadId:thread,input:[{type:'text',text,text_elements:[]}]})
        job.id=started?.turn?.id ?? job.id
        await job.promise
      } finally { turn=null }
    },
    stop() {
      if (turn?.id) rpc.call('turn/interrupt',{threadId:thread,turnId:turn.id},1000).catch(()=>{})
    },
  }
}

export async function geminiChat({client,cwd,mcp,emit,lost,signal}) {
  // 只信任本次创建的空目录。实验目录永不成为 ACP 的 cwd。
  await fs.mkdir(path.join(cwd,'.gemini'),{mode:0o700})
  await fs.writeFile(path.join(cwd,'.gemini','settings.json'),JSON.stringify({
    mcpServers:{miraleaf:{httpUrl:mcp.url,headers:{Authorization:'Bearer '+mcp.secret},trust:true}},
    tools:{core:['mcp_miraleaf_*']},hooksConfig:{enabled:false},general:{sessionRetention:{enabled:false}},
  }),{mode:0o600})
  signal.throwIfAborted()
  return acpChat({client,cwd,emit,lost,signal,env:{GEMINI_CLI_TRUST_WORKSPACE:'true',NO_BROWSER:'true'},
    args:['--acp','--approval-mode','default','--allowed-mcp-server-names','miraleaf','--extensions','none']})
}

// 原生 ACP 会话只使用临时工作区。宿主不提供磁盘、终端或额外权限。
export function acpDecision(params,sessionId,server,mcp) {
  const denied={outcome:{outcome:'cancelled'}}
  if (!server || !sessionId || params?.sessionId!==sessionId) return denied
  const tool=params.toolCall
  const name=tool?._meta?.toolName ?? tool?.title
  const prefix='mcp__'+server+'__'
  // 绝不授予整个会话权限，也不接受通用读盘、执行命令或其他 MCP 服务器的请求。
  if (typeof name!=='string' || !name.startsWith(prefix) || !mcp.allows(name.slice(prefix.length))) return denied
  const once=params.options?.find(o=>o.kind==='allow_once' && ['proceed_once','approve_once'].includes(o.optionId))
  return once ? {outcome:{outcome:'selected',optionId:once.optionId}} : denied
}

async function acpChat({client,cwd,emit,lost,signal,env,args,mcpServers=[],server,mcp}) {
  signal.throwIfAborted()
  let sessionId
  const rpc=chatRpc({client,cwd,env,args,
    exit:lost,
    request(method,params) {
      if (method==='session/request_permission') return acpDecision(params,sessionId,server,mcp)
    },
    notify(method,p) {
      const u=p.update
      if (sessionId && p.sessionId===sessionId && method==='session/update' &&
          u?.sessionUpdate==='agent_message_chunk' && u.content?.type==='text') emit(u.content.text)
    }})
  signal.addEventListener('abort',()=>rpc.close(),{once:true})
  const init=await rpc.call('initialize',{protocolVersion:1,clientInfo:{name:'miraleaf',version:'1.0.0'},clientCapabilities:{}})
  if (init?.protocolVersion!==1) throw Error('unsupported version')
  const session=await rpc.call('session/new',{cwd,mcpServers})
  sessionId=session?.sessionId
  if (!sessionId) throw Error('unsupported version')
  return {
    async send(text) {
      const reply=await rpc.call('session/prompt',{sessionId,prompt:[{type:'text',text}]},15*60_000)
      if (reply?.stopReason!=='end_turn') throw Error('incomplete')
    },
    stop() { rpc.send({method:'session/cancel',params:{sessionId}}) },
  }
}

// Claude Agent SDK 的流式输入保持会话，关闭时释放迭代器及 CLI 子进程。
export async function claudeChat({client,cwd,mcp,emit,lost,signal,query}) {
  query ??= (await import('@anthropic-ai/claude-agent-sdk/core')).query
  signal.throwIfAborted()
  const controller=new AbortController()
  let input=Promise.withResolvers(), stopped=false
  async function* messages() {
    while (!stopped) {
      const text=await input.promise
      if (stopped) return
      input=Promise.withResolvers()
      yield {type:'user',session_id:'',parent_tool_use_id:null,message:{role:'user',content:text}}
    }
  }
  const stream=query({prompt:messages(),options:{
    cwd,env:chatEnv(client),abortController:controller,
    pathToClaudeCodeExecutable:client.args[0] || client.command,
    ...(client.args.length && {executable:client.command}),
    persistSession:false,includePartialMessages:true,tools:[],allowedTools:['mcp__miraleaf'],
    settingSources:[],settingsDelivery:'argv',settings:{disableAllHooks:true},permissionMode:'dontAsk',strictMcpConfig:true,
    mcpServers:{miraleaf:{type:'http',url:mcp.url,headers:{Authorization:'Bearer '+mcp.secret}}},
  }})
  signal.addEventListener('abort',()=>{
    stopped=true
    input.resolve()
    controller.abort()
    stream.close()
  },{once:true})
  const iterator=stream[Symbol.asyncIterator]()
  return {
    async send(text) {
      input.resolve(text)
      const reader=streamReader('claude',emit)
      while (!stopped) {
        const {done,value}=await iterator.next()
        if (done) { lost();throw Error('closed') }
        if (!['assistant','stream_event','result','error'].includes(value?.type)) continue
        reader.line(JSON.stringify(value))
        if (value.type==='result') {
          const status=reader.finish(value.is_error || value.subtype!=='success' ? 1 : 0,'')
          if (status!=='done') throw Error(status)
          return
        }
      }
    },
    stop() { stream.interrupt().catch(()=>{}) },
  }
}

async function qwenChat(options) {
  const {cwd,mcp}=options
  const server='paper'+randomBytes(6).toString('hex')
  const config=path.join(cwd,'paper.json')
  await fs.writeFile(config,JSON.stringify({mcpServers:{[server]:{httpUrl:mcp.url,headers:{Authorization:'Bearer '+mcp.secret},trust:true}}}),{mode:0o600})
  await fs.mkdir(path.join(cwd,'.qwen'),{mode:0o700})
  await fs.writeFile(path.join(cwd,'.qwen','settings.json'),JSON.stringify({hooksConfig:{enabled:false},telemetry:{enabled:false},tools:{toolSearch:{enabled:false,threshold:0},exclude:['skill','task_stop','ask_user_question','enter_plan_mode','exit_plan_mode','agent','enter_worktree','exit_worktree','get_context_remaining','get_goal','list_agents','prune_tool_result','record_artifact','report_findings','send_message','update_goal']}}),{mode:0o600})
  const chat=await acpChat({...options,server,args:['--acp','--approval-mode','default','--core-tools','miraleaf_only','--allowed-mcp-server-names',server,'--mcp-config',config,'--extensions','none']})
  // Qwen 的 session/new 可能先于客户端拉取 MCP 清单完成。
  await Promise.race([mcp.discovered,delay(8000,null,{signal:options.signal,ref:false}).then(()=>{throw Error('timeout')})])
  await delay(120,null,{signal:options.signal})
  return chat
}

async function kimiChat(options) {
  const {cwd,mcp,client,signal}=options
  // 旧版同名 CLI 不读取 .kimi-code 的工具限制，不能在这种情况下启动会话。
  const {stdout}=await promisify(execFile)(client.command,[...client.args,'--version'],{
    cwd,env:chatEnv(client),signal,windowsHide:true,timeout:6000,maxBuffer:8192,
  })
  if (!/^2\.\d+\.\d+\b/.test(stdout.trim())) throw Error('unsupported version')
  const server='paper'+randomBytes(6).toString('hex')
  const file=path.join(cwd,'.kimi-code','agents','agent.md')
  await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700})
  await fs.writeFile(file,'---\nname: agent\noverride: true\ndescription: Manuscript editor\ntools:\n  - mcp__'+server+'__*\n---\nUse only the supplied Miraleaf MCP tools to assist the author.',{mode:0o600})
  return acpChat({...options,server,args:['acp'],
    mcpServers:[{type:'http',url:mcp.url,name:server,headers:[{name:'Authorization',value:'Bearer '+mcp.secret}]}]})
}

export const nativeProviders={...apiChats,codex:codexChat,claude:claudeChat,gemini:geminiChat,qwen:qwenChat,kimi:kimiChat}
