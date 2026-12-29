import { setTimeout as delay } from 'node:timers/promises'

// 在 Node 22 上，仅由 AbortSignal.any 引用的 timeout 信号可能提前被回收。
// 持有计时器直到整个请求（含读取响应体）或本轮扫描结束。
export async function withDeadline(signal, ms, run) {
  const controller = new AbortController()
  const timer = setTimeout(()=>controller.abort(new DOMException('Deadline exceeded','TimeoutError')),ms)
  timer.unref()
  try { return await run(AbortSignal.any([signal,controller.signal])) }
  finally { clearTimeout(timer) }
}

export function requestQueue(gap) {
  let queue = Promise.resolve()
  let after = 0
  return (signal, read) => {
    signal.throwIfAborted()
    const job = queue.then(async () => {
      if (Date.now() < after) await delay(after - Date.now(), undefined, {signal})
      signal.throwIfAborted()
      after = Date.now() + gap
      return read()
    })
    queue = job.catch(()=>{})
    // 前面可能有慢响应。等待超时后立即返回，轮到本任务时也不再发送。
    return new Promise((resolve,reject)=>{
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort',abort,{once:true})
      job.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort))
    })
  }
}

export async function checkedResponse(response) {
  if (response.ok) return response
  const error = new Error('HTTP ' + response.status)
  const wait = response.headers?.get?.('retry-after')
  const ms = wait && (/^\d+$/.test(wait) ? Number(wait)*1000 : Date.parse(wait)-Date.now())
  if (Number.isSafeInteger(ms) && ms > 0) error.retryAfterMs = ms
  try { await response.body?.cancel?.() } catch {}
  throw error
}

// 每个服务实例只创建一份。检索、批量查号、文献库解析共享间隔和限流状态。
export function createArxivApi(fetch, gap = 3100, clock = Date.now) {
  const pace = requestQueue(gap)
  let resumeAt = 0
  const checkLimit = () => {
    const retryAfterMs = resumeAt - clock()
    if (retryAfterMs>0) throw Object.assign(new Error('arXiv cooldown'),{retryAfterMs})
  }
  async function request(url, signal, timeout, consume) {
    checkLimit()
    return pace(signal,()=>withDeadline(signal,timeout,async requestSignal=>{
      checkLimit()
      try {
        const response = await checkedResponse(await fetch(url,{
          headers:{'user-agent':'Miraleaf library'},signal:requestSignal,
        }))
        // 收到响应头时连接可能仍在传输。完整读完响应再让下一个请求出队。
        return await consume(response)
      } catch (error) {
        if (error.message==='HTTP 429' || (error.message==='HTTP 503' && error.retryAfterMs)) {
          resumeAt = clock() + (error.retryAfterMs || 120000)
        }
        if (requestSignal.aborted) throw requestSignal.reason
        throw error
      }
    }))
  }
  const read = (params,signal,timeout=28000) => request(
    'https://export.arxiv.org/api/query?' + new URLSearchParams(params),signal,timeout,r=>r.text())
  // OAI-PMH 与 Atom 共用请求间隔和退避，翻页令牌只作为参数传给固定的官方端点。
  const harvest = (params,signal,consume) => request(
    'https://oaipmh.arxiv.org/oai?' + new URLSearchParams({verb:'ListRecords',...params}),signal,90000,consume)
  return {read,pace,harvest}
}
