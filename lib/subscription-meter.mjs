import { splitUsage } from './agent/usage.mjs'
import { jsonIn } from './library-ai.mjs'

// 供应商只返回整次请求的用量。按同一响应中结构化引文的字节占比分摊输出，基础引文始终保留。
export function measuredCall(phase,result,weight=4,withFacts=true) {
  const {input,cached,output} = splitUsage(result.usage)
  const cost = Math.max(0,Math.ceil(result.cost))
  let facts = 0
  if (phase==='screening' && withFacts && output) {
    const answer = jsonIn(result.text)
    if (Array.isArray(answer?.matches)) {
      const full = Buffer.byteLength(JSON.stringify(answer))
      const short = Buffer.byteLength(JSON.stringify(answer,(key,value)=>key==='facts' ? undefined : value))
      facts = Math.min(cost,Math.round(weight*output*(full-short)/full))
    }
  }
  return {phase,input,cached,output,cost,facts}
}

export function breakdown(calls) {
  const usage = {screening:0,reading:0,calls}
  let facts = 0
  for (const call of calls) {
    usage[call.phase] += call.cost
    facts += call.facts
  }
  usage.modules = {screening:usage.screening-facts,facts,reading:usage.reading,
    paper:0,company:0,people:0,venue:0,repository:0,figure:0}
  return usage
}

// 只归集本轮模型回执，账户内其他并行工作不参与。无调用和回执缺失分开记录。
export function subscriptionMeter(ai,config,summary,publicSubscription) {
  const calls = []
  let missing = false
  const meter = phase => ({ready:()=>ai.ready(),async complete(person,request) {
    try {
      const result = await ai.complete(person,{...request,detail:true,publicSubscription})
      if (typeof result==='string') { missing=true; return result }
      if (Number.isFinite(result.cost) && result.usage) {
        const call = measuredCall(phase,result,ai.outputWeight,config.checks?.facts!==false)
        if (result.charged !== undefined) call.charged = result.charged
        call.count = JSON.parse(request.prompt).articles.length
        calls.push(call)
      } else missing=true
      return result.text
    } catch (error) { missing=true; throw error }
  }})
  function finish(articles) {
    const usage = breakdown(calls)
    if (calls.some(call=>call.charged !== undefined)) usage.charged = calls.reduce((sum,call)=>sum+(call.charged ?? call.cost),0)
    if (missing || summary.matchFailed) usage.incomplete = true
    usage.checks = {paper:0,company:0,people:0,venue:0,repository:0,figure:0}
    for (const a of articles) {
      if (a.verification) {
        for (const [key,count] of Object.entries(a.verification.requests || {})) usage.checks[key]+=count
      }
    }
    // 仓库热度在排名前核对，因此还包括最终没有推送的论文。
    usage.checks.repository = summary.repositoryRequests || 0
    usage.checks.figure = summary.figureRequests || 0
    summary.usage = usage
  }
  return {meter,finish}
}
