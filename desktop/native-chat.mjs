import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { nativeProviders } from './chat-providers.mjs'
import { chatError } from './chat-rpc.mjs'
import { openWritingMcp } from './writing-mcp.mjs'
import { writingPrompt } from './writing-cli.mjs'

// 每个窗口、账号和项目有独立的会话池。客户端只在批准的轮次内拥有工具访问权。
export function createNativeChats({providers=nativeProviders, idleMs=15*60_000}={}) {
  const sessions=new Map()
  const fingerprint=(client,folders)=>JSON.stringify([client.command,client.args,client.dirs,client.revision,client.model,folders.map(f=>f.id)])
  function authorized(name,client,folders) {
    const session=sessions.get(name)
    return !!session?.authorizedUntil && Date.now()<session.authorizedUntil && session.fingerprint===fingerprint(client,folders)
  }
  function reset(name) {
    for (const [key,entry] of sessions) {
      if (name && name!==key) continue
      sessions.delete(key)
      clearTimeout(entry.timer)
      entry.life.abort()
      if (entry.cwd) fs.rm(entry.cwd,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
    }
  }
  async function run({name,client,forward,folders,signal,report,input,remember=false}) {
    signal.throwIfAborted()
    const identity=fingerprint(client,folders)
    if (sessions.get(name)?.fingerprint!==identity) reset(name)
    let entry=sessions.get(name)
    if (entry?.turn) return 'busy'
    if (!entry) {
      entry={fingerprint:identity, life:new AbortController()}
      sessions.set(name,entry)
    }
    clearTimeout(entry.timer)
    const drop=()=>{if (sessions.get(name)===entry) reset(name)}
    const stop=()=>{
      try { entry.provider?.stop() } catch { /* 进程可能已经退出。 */ }
      drop()
    }
    const life=entry.life.signal
    const grant=new AbortController()
    const turn=entry.turn={signal:AbortSignal.any([signal,life,grant.signal]),forward,report,length:0}
    signal.addEventListener('abort',stop,{once:true})
    const continued=!!entry.provider
    try {
      if (!continued) {
        const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'miraleaf-writing-'))
        if (life.aborted) { await fs.rm(cwd,{recursive:true,force:true});return 'stopped' }
        entry.cwd=cwd
        const mcp=await openWritingMcp({forward,folders,signal:life,current:()=>entry.turn})
        life.throwIfAborted()
        const emit=text=>{
          const active=entry.turn
          if (!active || active.signal.aborted || !text || typeof text!=='string') return
          if ((active.length+=text.length)>256000) return drop()
          active.report({type:'text',text})
        }
        entry.provider=await providers[name]({cwd,client,mcp,signal:life,emit,lost:drop})
      }
      life.throwIfAborted()
      // 会话中模型已经持有上下文，只有新开进程才补充已完成的最近对话。
      const prompt=writingPrompt(continued ? {...input,history:[]} : input)
      const interrupted=Promise.withResolvers()
      const abort=()=>interrupted.reject(Error('closed'))
      life.addEventListener('abort',abort,{once:true})
      try { await Promise.race([entry.provider.send(prompt),interrupted.promise]) }
      finally { life.removeEventListener('abort',abort) }
      if (!turn.length || life.aborted) throw Error('empty')
      entry.authorizedUntil=remember ? Date.now()+idleMs : 0
      entry.timer=setTimeout(drop,idleMs).unref()
      return 'done'
    } catch (error) {
      drop()
      if (signal.aborted) return 'stopped'
      return ['login','version','timeout','quota','model','limit','connection'].includes(error.message) ? error.message : chatError(error)
    } finally {
      signal.removeEventListener('abort',stop)
      grant.abort()
      entry.turn=null
    }
  }
  return {run,reset,authorized}
}
