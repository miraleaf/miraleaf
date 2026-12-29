import { documentLinks } from '../shared/subscription-editions.js'
import { checkedResponse, createArxivApi, requestQueue } from './arxiv-api.mjs'
import { fromArxivAtom, fromCrossref, normalizeArxiv, normalizeDoi, webUrl } from '../shared/capture.js'
import { articleAliases, arxivSchedule, splitTerms } from '../shared/discovery.js'
import { itemInput } from './library.mjs'
import { requireValue } from './model.mjs'
import { searchIndex, validDate } from './discovery-sources.mjs'
import { checkListings, searchGroups, repositoryEvidence } from './subscription-research.mjs'
import { institutionNames } from './subscription-institutions.mjs'
import { createFigureReader } from './subscription-figures.mjs'
import { createVerifier, limited } from './subscription-verification.mjs'
import { filterEvidence } from './subscription-evidence.mjs'

export const day = 86_400_000
const date = ms => new Date(ms).toISOString().slice(0, 10)
const timeOf = value => typeof value === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null

// 以日历月回溯，月末夹到目标月的最后一天。
function monthsBefore(ms, n) {
  const d = new Date(ms)
  const last = new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-n+1,0))
  last.setUTCDate(Math.min(last.getUTCDate(),d.getUTCDate()))
  return date(last)
}

export function planScan(config, ms, { issues = 0, seen = 0 } = {}) {
  const recentFrom = date(ms - (config.days - 1) * day)
  const stage = config.mode !== 'auto' ? 'recent' : issues === 0 ? 'start' : issues >= 3 || seen >= 10 ? 'track' : 'narrow'
  const doubling = !!config.doubleWindow && stage !== 'start' && stage !== 'recent'
  const months = stage === 'start' || doubling ? config.months : 1
  const since = monthsBefore(ms,months)
  const primaryFrom = stage === 'recent' || recentFrom < since ? recentFrom : since
  const from = stage === 'start' && config.extend && months<6 ? monthsBefore(ms,6) : primaryFrom
  const plan = {stage,recentFrom,primaryFrom,from,until:date(ms),issues,seen}
  if (doubling) {
    const span = 1 + (Date.parse(plan.until)-Date.parse(from))/day
    plan.windows = []
    for(let days=config.days; days<span; days*=2) plan.windows.push(days)
    plan.windows.push(span)
  }
  if (config.surveyFirst) plan.surveyFirst = true
  if (config.external) plan.external = true
  return plan
}

export { paperFigure } from './subscription-figures.mjs'

export function arxivEntries(xml) {
  if (!/<feed\b/.test(xml) || !xml.includes('</feed>') || /<title>Error<\/title>/.test(xml)) throw new Error('Invalid arXiv feed')
  const rows = []
  for (const [entry] of xml.matchAll(/<entry>[\s\S]*?<\/entry>/g)) {
    const url = entry.match(/<id>\s*(https?:\/\/arxiv\.org\/abs\/[^<\s]+)\s*<\/id>/)?.[1]
    const arxiv = url && normalizeArxiv(url)
    const item = arxiv && fromArxivAtom(entry, arxiv)
    if (!item) continue
    const version = Number(url.match(/v(\d+)$/)?.[1] ?? 1)
    const stamp = entry.match(/<updated>\s*([^<\s]+)/)?.[1]
    const updated = stamp?.slice(0,10) ?? item.date
    const institutions = [...entry.matchAll(/<arxiv:affiliation\b[^>]*>([^<>]+)<\/arxiv:affiliation>/gi)].map(m => m[1])
    rows.push({ item, source: 'arxiv', material:'preprint', version, updated, updatedAt:timeOf(stamp), institutions: institutionNames(institutions) })
  }
  if (!rows.length && !/<opensearch:totalResults[^>]*>\s*0\s*</.test(xml)) throw new Error('Unrecognised arXiv response')
  return rows
}

// Keep requests to the Atom API serial and apart, including bulk identifier lookups.
export function createDiscovery(fetch, { gap = 3100, sites = [], arxivApi = createArxivApi(fetch,gap), mirror } = {}) {
  const request = async (url, signal) => checkedResponse(await fetch(url, {
    headers: { 'user-agent': 'Miraleaf library' }, signal: AbortSignal.any([AbortSignal.timeout(28000), signal]),
  }))
  const arxiv = async (params, signal) => {
    // 大批量检索允许较慢的 Atom 响应，仍受整轮扫描的总时限约束。
    const xml = await arxivApi.read(params,signal,params.search_query ? 50000 : 28000)
    const header = xml.split('<entry>',1)[0]
    const rows = arxivEntries(xml)
    const updatedAt = timeOf(header.match(/<updated\b[^>]*>\s*([^<\s]+)/)?.[1])
    const total = Number(header.match(/<opensearch:totalResults[^>]*>\s*(\d+)/)?.[1])
    return { rows, updatedAt, truncated: Number.isFinite(total) ? total > params.max_results : rows.length >= params.max_results }
  }

  async function lookup(ids, signal = AbortSignal.timeout(30000)) {
    const list = [...new Set(ids.map(normalizeArxiv))]
    requireValue(list.every(Boolean), '无效的 arXiv 编号 / invalid arXiv id')
    const { rows } = await arxiv({ id_list: list.join(','), max_results: list.length }, signal)
    return rows.filter(row => list.includes(row.item.ids.arxiv)).map(row => row.item)
  }

  // 外部 Agent 只送入标识与解读。题名、作者、日期和配图地址均从论文源重新读取。
  async function curated(config,ms,signal,plan,selection) {
    const found = new Map()
    let updatedAt = 0
    for (let i=0;i<selection.articles.length;i+=15) {
      const batch = selection.articles.slice(i,i+15)
      const data = await arxiv({id_list:batch.map(a=>a.arxiv).join(','),max_results:batch.length},signal)
      updatedAt = Math.max(updatedAt,data.updatedAt || 0)
      for(const row of data.rows) found.set(row.item.ids.arxiv,row)
    }
    const candidates = selection.articles.map(({arxiv,reason,evidence,topic,limits,assessment},index)=>{
      const row = found.get(arxiv)
      requireValue(row && validDate(row.item.date) && row.item.date>=plan.from && row.item.date<=plan.until &&
        validDate(row.updated) && row.updated>=row.item.date && row.updated<=plan.until && row.updatedAt && row.updatedAt<=ms && row.item.abstract?.includes(evidence),'Unknown or unverified selection')
      const item = itemInput.parse(row.item)
      const scored = rank(row,{...config,semantic:true},splitTerms(config.query),plan.until)
      requireValue(scored,'Selection conflicts with feed filters')
      return {...scored,...(assessment && reviewedScore(assessment,item.date,plan.until)),item,externalRank:index+1,externalTopic:topic,reading:{reason,limits,evidence}}
    })
    return {candidates,sources:[{source:'arxiv',count:candidates.length,updatedAt,verifiedSelection:true}]}
  }

  async function crossref(terms, plan, signal) {
    const { from, until, recentFrom, primaryFrom } = plan
    const works = new Map()
    let updatedAt = null
    async function page(start, end, sort) {
      const url = 'https://api.crossref.org/works?' + new URLSearchParams({
        'query.title':terms.join(' '),rows:80,sort,order:'desc',filter:'from-pub-date:' + start + ',until-pub-date:' + end,
        select:'DOI,title,author,container-title,issued,publisher,type,abstract,link,volume,issue,page,is-referenced-by-count,indexed',
      })
      const { message } = await (await request(url,signal)).json()
      for (const work of message.items) {
        const indexedAt = timeOf(work.indexed?.['date-time'])
        if (indexedAt && (!updatedAt || updatedAt < indexedAt)) updatedAt = indexedAt
        const doi = normalizeDoi(work.DOI)
        if (!doi || !work.title?.[0] || works.has(doi)) continue
        const item = fromCrossref(work,doi)
        const institutions = (work.author ?? []).flatMap(a => a.affiliation?.map(v => v.name).filter(Boolean) ?? [])
        works.set(doi,{item,source:'crossref',material:work.type === 'posted-content' ? 'posted' : item.type,updated:item.date,indexedAt,institutions:institutionNames(institutions),cited:work['is-referenced-by-count']})
      }
      return (message['total-results'] ?? (message.items.length === 80 ? 81 : message.items.length)) > message.items.length
    }
    const truncated = await page(from,until,'published')
    const oldest = [...works.values()].at(-1)?.updated
    let recentTruncated = false, split = false, error
    // 日期排序可能被仅命中单词的记录占满。单独检索近期，旧文不会挤进这个候选窗口。
    if (truncated) {
      try {
        if (!validDate(oldest) || oldest >= recentFrom) {
          recentTruncated = await page(recentFrom,until,'relevance')
          split = true
        }
        if (recentFrom > primaryFrom && (!recentTruncated || plan.stage === 'start')) {
          await page(primaryFrom,date(Date.parse(recentFrom)-day),'relevance')
          split = true
        }
      } catch { error = 'partial' }
    }
    const rows = [...works.values()].filter(row => validDate(row.item.date))
    return { source:'crossref', rows, incompleteDates:works.size - rows.length, updatedAt, truncated, recentTruncated, split, error, oldest }
  }

  async function scanGroup(config,ms,signal,plan,terms) {
    requireValue(terms.length, '需要检索词 / a query is required')
    const { from, until } = plan
    const batches = await Promise.all(config.sources.map(async source => {
      try {
        if (source === 'crossref') return await crossref(terms,plan,signal)
        if (source !== 'arxiv') return await searchIndex(source,terms,plan,url => request(url,signal))
        // 完整覆盖且同步及时的空结果也有效。初建、落后或读库异常时沿用受限速保护的远端检索。
        if (mirror) {
          const local = await mirror.search({terms,from,ms}).catch(()=>null)
          signal.throwIfAborted()
          if (local && local.updatedAt>=arxivSchedule(ms,true).api-3600000) return {source,...local}
        }
        const batch = await arxiv({ search_query: terms.map(t => 'all:"' + t + '"').join(' OR '), sortBy: 'lastUpdatedDate', sortOrder: 'descending', max_results: 100 }, signal)
        return { source,...batch }
      } catch (error) {
        // 只保存稳定分类，底层异常可能包含检索词、代理地址等隐私信息。
        const reason = /^HTTP \d{3}$/.test(error?.message) ? error.message :
          error?.message === 'arXiv cooldown' ? 'cooldown' :
          error?.name === 'TimeoutError' || signal.reason?.name === 'TimeoutError' ? 'timeout' :
          ['Invalid arXiv feed','Unrecognised arXiv response'].includes(error?.message) ? 'invalid_response' :
          error?.name === 'TypeError' && error?.cause?.code ? 'network' : 'unavailable'
        return { source, rows: [], error: reason, ...(error?.retryAfterMs && {retryAfterMs:error.retryAfterMs}) }
      }
    }))
    const sources = batches.map(({ source, rows, ...meta }) => ({
      source, count:rows.length, oldest:rows.at(-1)?.updated, ...meta,
      latestVersionAt:source === 'arxiv' ? Math.max(0,...rows.map(r => r.updatedAt || 0)) || null : undefined,
      stale: source === 'arxiv' && !!meta.updatedAt && meta.updatedAt < arxivSchedule(ms,true).api - 3600000,
    }))
    const candidates = []
    for (const row of batches.flatMap(batch => batch.rows)) {
      const { item, updated } = row
      if (!validDate(item.date) || !validDate(updated) || updated < from || updated > until || item.date > updated || row.updatedAt > ms) continue
      if (!(row.version > 1) && item.date < from) continue
      if (item.pdfUrl && !webUrl(item.pdfUrl)) delete item.pdfUrl
      item.authors = item.authors.slice(0, 200)
      const parsed = itemInput.safeParse(item)
      if (!parsed.success) continue
      const scored = rank(row, config, terms, until)
      if (scored) candidates.push({ ...scored, item: parsed.data })
    }
    return { sources, from, until, candidates }
  }
  async function scan(config,ms,signal,plan = planScan(config,ms)) {
    const groups = searchGroups(config,ms)
    if (!config.semantic || !config.research) return scanGroup(config,ms,signal,plan,groups[0])
    // 首组总是包含主线词。其余主题分批轮换，避免对服务端发起无界请求。
    const chosen = [groups[0]]
    const offset = (plan.round ?? plan.issues) * 2
    for (let i=0; i<Math.min(2,groups.length-1); i++) chosen.push(groups[1+(offset+i)%(groups.length-1)])
    const listingSignal = AbortSignal.any([signal,AbortSignal.timeout(45000)])
    const listings = checkListings(config,ms,url=>arxivApi.pace(listingSignal,async () => {
      const response = await request(url,AbortSignal.any([listingSignal,AbortSignal.timeout(8000)]))
      const html = await response.text()
      return {text:()=>html}
    }))
    const batches = []
    for (const terms of chosen) {
      if (signal.aborted && batches.length) break
      batches.push(await scanGroup(config,ms,signal,plan,terms))
    }
    const sources = config.sources.map((source,i) => {
      const parts = batches.map(b=>b.sources[i])
      const combined = {...parts[0],count:parts.reduce((total,s)=>total+s.count,0),
        incompleteDates:parts.reduce((total,s)=>total+(s.incompleteDates||0),0),
        split:parts.some(s=>s.split),truncated:parts.some(s=>s.truncated),stale:parts.some(s=>s.stale),
        recentTruncated:parts.some(s=>s.recentTruncated || (!s.split && s.truncated && (!s.oldest || s.oldest>=plan.recentFrom))),
        oldest:parts.map(s=>s.oldest).filter(Boolean).sort().at(-1),
        recordDate:parts.map(s=>s.recordDate).filter(Boolean).sort().at(-1),
        updatedAt:Math.max(...parts.map(s=>s.updatedAt || 0)) || undefined,
        latestVersionAt:Math.max(...parts.map(s=>s.latestVersionAt || 0)) || undefined}
      if (parts.some(s=>s.error) || batches.length < chosen.length) {
        combined.error = parts.every(s=>s.error && !s.count) ? parts[0].error : 'partial'
        const wait = Math.max(...parts.map(s=>s.retryAfterMs || 0))
        if (wait) combined.retryAfterMs = wait
      }
      if (parts.some(s=>s.local)) combined.local=parts.every(s=>s.local)
      return combined
    })
    return {sources,from:plan.from,until:plan.until,candidates:batches.flatMap(b=>b.candidates),
      searches:chosen.slice(0,batches.length),groupCount:groups.length,listings:await listings}
  }

  async function repository(row,signal) {
    return repositoryEvidence(row,url=>request(url,AbortSignal.any([signal,AbortSignal.timeout(5000)])))
  }
  const figure = createFigureReader(fetch,requestQueue(Math.min(gap,1000)))
  // 请求路径只能指定格式。来源来自当前用户有权阅读的论文，不转发用户凭据。
  async function document(article,kind,signal) {
    const url = ['pdf','html'].includes(kind) && documentLinks(article)[kind]
    requireValue(url, '没有可内嵌的原文 / No embedded edition',404)
    const pdf = kind === 'pdf'
    try {
      const response = await fetch(url,{redirect:'error',headers:{'user-agent':'Miraleaf reader'},
        signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])})
      const data = await limited(response,(pdf ? 48 : 10)*1024*1024)
      if (pdf ? data.subarray(0,5).toString()==='%PDF-' : /<article[\s>]/i.test(data.toString())) return data
    } catch { /* 未提供 HTML 或暂时不可访问时，允许在同一面板切换格式。 */ }
    requireValue(false,'原文暂不可用 / Edition unavailable',502)
  }

  return { lookup, scan, curated, document, figure, repository, verify:createVerifier(fetch,{sites}) }
}

// 外部阅读只接受五个分项。按首发日计算时效，不让抓取时间、修订和作者声望改变分数。
function publicationPoints(published,asOf) {
  const age = (Date.parse(asOf)-Date.parse(published))/day
  return age<7 ? 5 : age<30 ? 4 : age<90 ? 3 : age<180 ? 2 : age<366 ? 1 : 0
}

export function reviewedScore({relevance,evidence,contribution,transfer,traceability},published,asOf) {
  const freshness = publicationPoints(published,asOf)
  const scores = [relevance,evidence,contribution,transfer,traceability,freshness]
  return {rubric:'research-v1',scores,score:scores.reduce((sum,v)=>sum+v,0)}
}

function rank(row, config, terms, until) {
  const { item, updated } = row
  const normalize = value => value.toLowerCase().replace(/[\s-]+/g, ' ')
  const title = normalize(item.title)
  const text = title + ' ' + normalize(item.abstract ?? '')
  const matches = terms.filter(t => text.includes(normalize(t)))
  // Agent 在召回后按题意筛选，题名和摘要不必逐字包含检索短语。
  if (!matches.length && !config.semantic) return null
  const filter = filterEvidence(config,row)
  if (!filter) return null
  const { preferred,evidence } = filter
  // 只使用本篇可核对的线索。作者和其在其他方向的历史不参与评分。
  const published = row.version > 1 ? updated : item.date
  const age = (Date.parse(until) - Date.parse(published)) / day
  const links = [...new Set((item.abstract?.match(/https?:\/\/[^\s<>\\{}]+/gi) ?? [])
    .map(link => webUrl(link.replace(/[.,;:)]+$/, ''))).filter(Boolean))].slice(0, 6)
  const repo = links.some(url => /^https?:\/\/(?:github\.com|huggingface\.co)\/[\w.-]+\/[\w.-]+/i.test(url))
  const measure = /\b\d+(?:\.\d+)?\s*(?:%|fps\b|ms\b|hours?\b|trials?\b|datasets?\b|tasks?\b|benchmarks?\b)|\d+\s*(?:小时|毫秒|次实验|个任务)/i.test(item.abstract || '')
  const evaluation = /\b(?:ablation|baselines?|outperforms?|compared (?:with|to)|experiments?|real world|evaluat(?:e|ion|ed))\b|消融|基线|对比实验|真机|评测/.test(text)
  const resource = /\b(?:datasets?|benchmarks?|open source|open weights|corpus|testbed)\b|数据集|开源|基准/.test(text)
  const signals = evidence ? ['method','material'].filter((_,i) => evidence[i]) :
    Object.entries({measure,evaluation,resource,repo}).filter(([,found]) => found).map(([key]) => key)
  if (evidence && row.access) signals.push('access')
  // 外部 Agent 缺席时只显示自动初筛线索，避免把没有核对过的材料标成已评审。
  if (config.external) {
    const survey = isSurvey(item)
    const scores = [
      matches.length ? (matches.some(t=>title.includes(normalize(t))) ? 23 : 16) : 0,
      (measure ? 7 : 0)+(evaluation ? 9 : 0)+(survey && /systematic|inclusion|taxonomy|系统综述|分类体系/i.test(text) ? 6 : 0),
      resource || survey ? 10 : 0,
      /transfer|generaliz|cross.sensor|multi.task|across|迁移|泛化|跨平台/i.test(text) ? 8 : 0,
      (item.pdfUrl ? 4 : 0)+(repo ? 5 : 0),
      publicationPoints(item.date,until),
    ]
    return {...row,matches,links,scores,signals,preferred,evidence,possible:100,rubric:'screen-v1',score:scores.reduce((a,b)=>a+b,0)}
  }
  const scores = [
    !matches.length ? 0 : Math.min(25, (matches.some(t => title.includes(normalize(t))) ? 22 : 15) + (matches.length - 1) * 3),
    evidence ? (evidence[0] ? 15 : null) : measure || evaluation ? (measure ? 8 : 0) + (evaluation ? 7 : 0) : null,
    (evidence ? evidence[1] : resource) ? 10 : null,
    5 + (item.venue ? 5 : 0) + (item.abstract ? 5 : 0),
    age < 3 ? 25 : age < 7 ? 20 : age < 30 ? 12 : age < 90 ? 6 : 2,
    evidence ? (row.access ? 10 : item.pdfUrl ? 3 : 0) : (item.pdfUrl ? 3 : 0) + (repo ? 7 : 0),
  ]
  const score = scores.reduce((sum, value) => sum + (value ?? 0), 0)
  return { ...row, matches, links, scores, signals, preferred, evidence, possible:100, score }
}

// 只在同一时间窗口内优先综述，避免旧综述挤走新论文。
export function isSurvey(item) {
  return /\b(survey|systematic review|scoping review|literature review|a review|meta-analysis)\b|综述|述评/i.test(item.title) ||
    /\b(?:we (?:systematically )?(?:survey|review)|this (?:survey|review) (?:presents?|examines?|covers?|reviews?|surveys?|characterizes?|provides?|organizes?))\b/i.test(item.abstract || '')
}

// 版本号只在相同 arXiv ID 下有意义，不能把同名预印本或 DOI 的版本号借给另一篇。
export function selectArticles(candidates, history, limit, plan, sources = []) {
  const seen = new Map()
  for (const { aliases, version } of history) {
    for (const alias of aliases) seen.set(alias,Math.max(seen.get(alias) ?? 0,version ?? 0))
  }
  const current = new Set()
  const recent = [], archive = [], extended = []
  let repeats = 0, filtered = 0
  const cutoff = plan.recentFrom
  const truncatedSince = (s,since) => s.truncated && (!validDate(s.oldest) || s.oldest >= since)
  const start = plan.stage === 'start'
  // 首期回顾有单独的首选窗口。后续补推需确认近期检索没有被截断。
  const blocked = !!plan.noBackfill || sources.some(s => s.error || s.stale ||
    (!start && (s.split ? s.recentTruncated : truncatedSince(s,cutoff))))
  const tier = a => a.item.date >= cutoff && !(a.version > 1) ? 0 :
    a.version > 1 && a.updated >= cutoff ? 1 : 2
  // 偏好只在同一新鲜度内影响顺序，不提高原始评分或绕过门槛。
  const order = a => a.score + (a.preferred ? 8 : 0)
  const level = a => a.audit ? {A:0,B:1,C:2}[a.audit.level] : 0
  const age = a => 1+(Date.parse(plan.until)-Date.parse(a.item.date))/day
  const band = a => plan.windows?.findIndex(n=>n>=age(a)) ?? 0
  const priority = a => plan.surveyFirst && isSurvey(a.item) ? 1 : 0
  const ranked = [...candidates].sort((a,b) => {
    if (plan.curated) return band(a)-band(b) || a.externalRank-b.externalRank
    return band(a)-band(b) || (start && plan.surveyFirst ? 0 : tier(a)-tier(b)) ||
      priority(b)-priority(a) || level(a)-level(b) || order(b)-order(a) || b.updated.localeCompare(a.updated)
  })
  // 同批记录可能只有一条同时列出 PMID 和 DOI。无论哪条入选，都保留这对标识以便下次去重。
  const related = new Map()
  for (const {item} of ranked) {
    const {doi,pmid} = item.ids || {}
    if (!doi || !pmid) continue
    const d = 'd:' + doi.toLowerCase(), p = 'p:' + pmid
    related.set(d,p)
    related.set(p,d)
  }
  for (const row of ranked) {
    const aliases = articleAliases(row.item)
    for (const key of aliases) if (related.has(key) && !aliases.includes(related.get(key))) aliases.push(related.get(key))
    const prior = aliases.some(key => seen.has(key))
    const version = seen.get('a:' + row.item.ids?.arxiv)
    const revised = row.version > 1 && version > 0 && row.version > version && (!plan.external || !!row.audit?.change)
    if ((prior && !revised) || aliases.some(key => current.has(key))) { repeats++; continue }
    const kind = (plan.windows || plan.external) && row.item.date < cutoff ? 2 : tier(row)
    const old = kind === 2
    const event = row.version > 1 ? row.updated : row.item.date
    const beyond = event < plan.primaryFrom
    // 先过价值门槛，再分层。历史补读至少提供一类可核对的线索，稳定追新后要求两类。
    const evidence = row.audit ? 1 + Number(row.audit.support > 0) : row.judgment ? 1 + Number(row.scores[2] > 0) : row.signals.length
    // 影响力和热度缺失不影响资格，入选门槛只看本作的相关性、贡献和证据。
    const eligible = row.audit ? row.scores[0]+row.audit.method+row.audit.support >= (old ? 35 : 27) : row.score >= (old ? 45 : 40)
    const reviewed = plan.curated && row.externalRank
    const survey = plan.surveyFirst && isSurvey(row.item) && row.item.abstract?.length>=120 && row.matches?.length>0
    if (event < plan.from || ((plan.windows || plan.external) && row.item.date<plan.from) ||
        (!reviewed && !survey && (!eligible || (old && (plan.stage === 'recent' || evidence < (plan.stage === 'track' && !plan.windows ? 2 : 1)))))) {
      filtered++
      continue
    }
    for (const alias of aliases) current.add(alias)
    const bucket = old ? (beyond ? extended : archive) : recent
    bucket.push({ ...row, aliases, revised, category: ['new','revision','review'][kind] })
  }
  // 首期优先在用户指定的月份内填满。此后即使只有一篇近期论文也单独推送。
  const canReview = !blocked && (start || !recent.length)
  const reviewLimit = start ? limit - recent.length : Math.min(limit,plan.stage === 'track' ? 1 : 3)
  const picked = recent.slice(0,limit)
  if (canReview && reviewLimit > 0) {
    picked.push(...archive.slice(0,reviewLimit))
    if (start && picked.length < limit && !sources.some(s => truncatedSince(s,plan.primaryFrom))) {
      picked.push(...extended.slice(0,limit-picked.length))
    }
  }
  if (plan.windows || (start && (plan.curated || plan.surveyFirst))) {
    const available = [...recent,...(blocked ? [] : archive),...(!blocked && start ? extended : [])]
    if (start) available.sort((a,b)=>plan.curated ? a.externalRank-b.externalRank : priority(b)-priority(a) || tier(a)-tier(b) || order(b)-order(a))
    // 去重后由近及远逐窗补足，第一档始终优先。来源失败时不混入更早的论文。
    picked.splice(0,picked.length,...available.slice(0,limit))
  }
  const counts = Object.fromEntries(['new','revision','review'].map(key => [key,picked.filter(p => p.category === key).length]))
  const windowDays = plan.windows && (blocked ? plan.windows[0] : picked.length < limit ? plan.windows.at(-1) :
    plan.windows.find(n=>picked.every(row=>age(row)<=n)))
  return { picked, repeats, filtered, counts, blocked, ...(windowDays && {windowDays}), extended: picked.some(p => extended.includes(p)) }
}
