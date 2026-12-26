import { Temporal } from '@js-temporal/polyfill'

export const publicSubscriptionCharge = (cost, rate) => Math.ceil(cost * rate)

// 用订阅所在时区的完整日历月比较方案，跨夏令时仍按日期计次。
export function monthlyRuns(config,now) {
  const today = Temporal.Instant.fromEpochMilliseconds(Math.trunc(now)).toZonedDateTimeISO(config.timeZone).toPlainDate()
  const first = today.with({day:1})
  let count = 0
  for (let i=0;i<today.daysInMonth;i++) {
    const day = (first.dayOfWeek+i)%7
    if (config.weekday===-1 || config.weekday===day || (config.weekday===-2 && day>0 && day<6)) count++
  }
  return count
}

export const moduleKeys = ['screening','facts','reading','paper','company','people','venue','repository','figure']
export const checkKeys = ['facts','people','company','venue','repository']
export const moduleEnabled = (config,key) => {
  if (key==='figure') return true
  if (key==='reading') return !!config.ai
  if (key==='screening') return !!config.semantic
  if (!config.semantic || !config.research) return false
  if (key==='paper') return config.checks?.people!==false || config.checks?.company!==false
  return config.checks?.[key]!==false
}

// 批次固定提示 + 每篇输入 + 输出权重 × 每篇生成量。引文已经从筛选输出里拆出。
// 参考单期筛选日志和各调用的上下文长度设定区间，候选不足时不按上限计量。
export function issueCost(config,n,picks,weight=4) {
  const full = !!config.research
  const screened = config.semantic ? n : 0
  const batches = Math.ceil(screened/(full ? 30 : 48))
  const read = config.ai ? Math.min(config.limit,picks) : 0
  const reads = Math.ceil(read/20)
  const low = (base,input,output) => batches*base+screened*(input+weight*output)
  const modules = {
    screening:full ? [low(1400,210,25),low(2200,420,65)] : [low(400,110,15),low(700,260,65)],
    facts:moduleEnabled(config,'facts') ? [30,75].map(x=>weight*x*screened) : [0,0],
    reading:read ? [250*reads+read*(250+weight*130),450*reads+read*(550+weight*350)] : [0,0],
    paper:[0,0],company:[0,0],people:[0,0],venue:[0,0],repository:[0,0],figure:[0,0],
  }
  const total = [0,1].map(i=>moduleKeys.reduce((sum,key)=>sum+modules[key][i],0))
  return {modules,total,batches}
}

export function subscriptionCost(config,now,outputWeight=4,scenario={}) {
  const cap = config.semantic ? Math.min(config.candidateLimit ?? 60,config.research ? 60 : 48) : config.limit
  const n = Math.max(0,Math.min(cap,Math.trunc(scenario.candidates ?? 5)))
  const picks = Math.max(0,Math.min(n,config.limit,Math.trunc(scenario.picks ?? 1)))
  const opening = config.mode==='auto' ? config.firstLimit ?? config.limit : config.limit
  const firstCap = config.semantic ? cap : opening
  const first = issueCost({...config,limit:opening},firstCap,firstCap,outputWeight)
  const delta = issueCost(config,n,picks,outputWeight)
  const runs = monthlyRuns(config,now)
  const monthly = delta.total.map(value=>value*runs)
  return {perRun:first.total,first,delta,n,picks,cap,runs,monthly}
}

export function approxTokens(value,lang) {
  const n = Number(value.toPrecision(2))
  if (n===0) return '0'
  if (n<100) return '<100'
  if (lang==='zh' && n>=10000) return n/10000+' 万'
  if (n>=1000000) return n/1000000+'M'
  if (n>=1000) return n/1000+'k'
  return String(n)
}

export function quotaShare(value,allowance) {
  if (!Number.isFinite(allowance) || allowance<=0) return ''
  const pct = value/allowance*100
  if (pct>0 && pct<0.1) return '<0.1%'
  return (pct<10 ? +pct.toFixed(1) : Math.round(pct))+'%'
}
