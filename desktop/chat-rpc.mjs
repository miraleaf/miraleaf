import { spawn } from 'node:child_process'
import path from 'node:path'

// 只允许本机发现的程序。消息、文件名、用户输入都走管道，不拼入命令。
export function chatEnv(client) {
  const env = { ...process.env, PATH: client.dirs.join(path.delimiter) }
  for (const key of Object.keys(env)) {
    if (/^(MIRALEAF_|SUPERLEAF_|ELECTRON_|NODE_OPTIONS$|CLAUDECODE$|CODEX_THREAD_ID$)/i.test(key)) delete env[key]
  }
  env.NO_PROXY = env.no_proxy = ['127.0.0.1', 'localhost', env.NO_PROXY || env.no_proxy].filter(Boolean).join(',')
  return env
}

export function chatError(error) {
  const message = String(error?.message || error || '')
  if (/login|log in|sign in|authenticat|auth required|api.key|unauthorized|401|not logged/i.test(message)) return 'login'
  if (/unknown option|unexpected argument|unrecognized|unknown argument|invalid value|method not found|unsupported version/i.test(message)) return 'version'
  return 'failed'
}

// 两种原生协议均使用逐行 JSON-RPC。只接受请求对应的答复，不把协议日志透传给页面。
export function chatRpc({client,cwd,args,env,notify,request,exit}) {
  const windows = process.platform==='win32'
  const child = spawn(client.command,[...client.args,...args],{
    cwd, env:{...chatEnv(client),...env}, stdio:['pipe','pipe','pipe'], detached:!windows, windowsHide:true, shell:false,
  })
  let seq=0, closed=false, buffer='', diagnostic=''
  const pending=new Map()
  function close(error=new Error('closed'), ended=false) {
    if (closed) return
    closed=true
    for (const job of pending.values()) job.reject(error)
    pending.clear()
    if (!ended && child.pid && child.exitCode==null) {
      try {
        if (windows) {
          const kill=spawn(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
          kill.on('error',()=>child.kill())
        } else process.kill(-child.pid,'SIGKILL')
      } catch { child.kill() }
    }
    exit(error)
  }
  function send(body) {
    if (closed) throw Error('closed')
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',...body})+'\n')
  }
  function call(method,params,timeout=30000) {
    if (closed) return Promise.reject(Error('closed'))
    const id=++seq
    const job=Promise.withResolvers()
    pending.set(id,job)
    const timer=setTimeout(()=>job.reject(Error('timeout')),timeout)
    try { send({id,method,params}) } catch (error) { job.reject(error) }
    return job.promise.finally(()=>{clearTimeout(timer);pending.delete(id)})
  }
  function read(line) {
    let row
    try { row=JSON.parse(line) } catch { return }
    if (!row || typeof row!=='object') return
    const {id,method,params,error,result}=row
    if (method && id!=null) {
      const answer=request?.(method,params)
      send(answer===undefined ? {id,error:{code:-32601,message:'Unsupported client method'}} : {id,result:answer})
    } else if (method) notify(method,params ?? {})
    else if (error) pending.get(id)?.reject(Error(error.code===-32000 && /auth/i.test(error.message) ? 'login' : error.message))
    else pending.get(id)?.resolve(result)
  }
  child.stdout.setEncoding('utf8').on('data',chunk=>{
    const lines=(buffer+chunk).split('\n')
    buffer=lines.pop()
    if (buffer.length>4*1024*1024) return close(Error('limit'))
    try { for (const line of lines) if (!closed) read(line) } catch (error) { close(error) }
  })
  child.stderr.setEncoding('utf8').on('data',chunk=>{diagnostic=(diagnostic+chunk).slice(-4096)})
  child.stdin.on('error',()=>close(Error(diagnostic||'closed')))
  child.on('error',error=>close(error,true))
  child.on('close',()=>close(Error(diagnostic||'closed'),true))
  return {call,send,close}
}
