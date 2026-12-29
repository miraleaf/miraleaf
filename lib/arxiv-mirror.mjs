import { Worker } from 'node:worker_threads'
import path from 'node:path'
import { limited } from './subscription-verification.mjs'

function client(file,days,onExit) {
  const worker=new Worker(new URL('./arxiv-worker.mjs',import.meta.url),{
    workerData:{file,days},execArgv:[],
  })
  const pending=new Map()
  let sequence=0,failed=false
  const stop=()=>{
    if (failed) return
    failed=true
    for (const task of pending.values()) task.reject(Error('index_error'))
    pending.clear()
    onExit()
  }
  worker.on('error',stop)
  worker.on('exit',stop)
  worker.on('message',({id,value,error})=>{
    const task=pending.get(id)
    pending.delete(id)
    if (error) task?.reject(Error(error))
    else task?.resolve(value)
  })
  return (op,...args)=>new Promise((resolve,reject)=>{
    if (failed) return reject(Error('index_error'))
    const id=++sequence
    pending.set(id,{resolve,reject})
    worker.postMessage({id,op,args})
  })
}

// 每批只取一页，翻页、检索和交互请求公平使用同一个限速队列。
export function createArxivMirror({dataDir,arxivApi,days=370,clock=Date.now}) {
  const stop=new AbortController()
  let send,running,closing
  const rpc=(...args)=>{
    if (closing && args[0]!=='fail') return Promise.reject(Error('stopped'))
    send??=client(path.join(dataDir,'arxiv-metadata.sqlite'),days,()=>{send=null})
    return send(...args)
  }
  async function page() {
    const job=await rpc('claim',clock())
    if (!job) return null
    try {
      const xml=await arxivApi.harvest(job.params,stop.signal,r=>limited(r,32*1024*1024))
      stop.signal.throwIfAborted()
      return await rpc('apply',job.id,xml,clock())
    } catch (e) {
      const reason=stop.signal.aborted?'stopped':e.name==='TimeoutError'?'timeout':
        /^(HTTP \d{3}|arXiv cooldown|bad_token|invalid_oai|oai_error|index_error|expired_lease)$/.test(e.message)?e.message:'network'
      await rpc('fail',job.id,reason,clock(),e.retryAfterMs)
      return {error:reason}
    }
  }
  function sync(pages=1) {
    if (!running) running=(async()=>{
      const results=[]
      while (!stop.signal.aborted && results.length<pages) {
        const result=await page()
        if (!result) break
        results.push(result)
        if (result.error || result.complete) break
      }
      return results
    })().finally(()=>{ running=null })
    return running
  }
  return {sync,status:()=>rpc('status'),search:criteria=>rpc('search',criteria),
    close() {
      stop.abort()
      return closing??=Promise.resolve(running).catch(()=>{}).then(()=>send?.('close').catch(()=>{}))
    }}
}
