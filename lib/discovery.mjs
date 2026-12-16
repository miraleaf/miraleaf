import { setTimeout as delay } from 'node:timers/promises'
import { fromArxivAtom, fromCrossref, normalizeArxiv, normalizeDoi, webUrl } from '../shared/capture.js'
import { articleAliases, arxivSchedule, splitTerms } from '../shared/discovery.js'
import { itemInput } from './library.mjs'
import { requireValue } from './model.mjs'
import { searchIndex, validDate } from './discovery-sources.mjs'
import { checkListings, searchGroups, repositoryEvidence } from './subscription-research.mjs'
import { createFigureReader } from './subscription-figures.mjs'
import { createVerifier } from './subscription-verification.mjs'
import { filterEvidence } from './subscription-evidence.mjs'

export const day = 86_400_000
const date = ms => new Date(ms).toISOString().slice(0, 10)
const arxivApi = 'https://export.arxiv.org/api/query?'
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
  const months = stage === 'start' ? config.months : 1
  const since = monthsBefore(ms,months)
  const primaryFrom = stage === 'recent' || recentFrom < since ? recentFrom : since
  const from = stage === 'start' && config.extend ? monthsBefore(ms,6) : primaryFrom
  return { stage, recentFrom, primaryFrom, from, until:date(ms), issues, seen }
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
    const institutions = [...entry.matchAll(/<arxiv:affiliation>([^<>]+)<\/arxiv:affiliation>/g)].map(m => m[1])
    rows.push({ item, source: 'arxiv', material:'preprint', version, updated, updatedAt:timeOf(stamp), institutions: [...new Set(institutions)] })
  }
  if (!rows.length && !/<opensearch:totalResults[^>]*>\s*0\s*</.test(xml)) throw new Error('Unrecognised arXiv response')
  return rows
}

// 检索与配图分别排队，下载预览不占用 Atom 检索 API 的队列。
function requestQueue(gap) {
  let queue = Promise.resolve()
  let after = 0
  return function paced(signal, read) {
    const job = queue.then(async () => {
      if (Date.now() < after) await delay(after - Date.now(), undefined, { signal })
      signal.throwIfAborted()
      after = Date.now() + gap
      return read()
    })
    queue = job.catch(() => {})
    return job
  }
}

// Keep requests to the Atom API serial and apart, including bulk identifier lookups.
export function createDiscovery(fetch, { gap = 3100, sites = [] } = {}) {
  const paced = requestQueue(gap)
  const request = async (url, signal) => {
    const response = await fetch(url, { headers: { 'user-agent': 'Miraleaf library' }, signal: AbortSignal.any([AbortSignal.timeout(28000), signal]) })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    return response
  }
  const arxiv = (params, signal) => paced(signal, async () => {
    const response = await request(arxivApi + new URLSearchParams(params), signal)
    const xml = await response.text()
    const header = xml.split('<entry>',1)[0]
    const rows = arxivEntries(xml)
    const updatedAt = timeOf(header.match(/<updated\b[^>]*>\s*([^<\s]+)/)?.[1])
    const total = Number(header.match(/<opensearch:totalResults[^>]*>\s*(\d+)/)?.[1])
    return { rows, updatedAt, truncated: Number.isFinite(total) ? total > params.max_results : rows.length >= params.max_results }
  })

  async function lookup(ids, signal = AbortSignal.timeout(30000)) {
    const list = [...new Set(ids.map(normalizeArxiv))]
    requireValue(list.every(Boolean), '无效的 arXiv 编号 / invalid arXiv id')
    const { rows } = await arxiv({ id_list: list.join(','), max_results: list.length }, signal)
    return rows.filter(row => list.includes(row.item.ids.arxiv)).map(row => row.item)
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
        works.set(doi,{item,source:'crossref',material:work.type === 'posted-content' ? 'posted' : item.type,updated:item.date,indexedAt,institutions:[...new Set(institutions)].slice(0,30),cited:work['is-referenced-by-count']})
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
        const batch = await arxiv({ search_query: terms.map(t => 'all:"' + t + '"').join(' OR '), sortBy: 'lastUpdatedDate', sortOrder: 'descending', max_results: 100 }, signal)
        return { source,...batch }
      } catch (error) {
        return { source, rows: [], error: /^HTTP \d+$/.test(error.message) ? error.message : 'unavailable' }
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
    const listings = checkListings(config,ms,url=>paced(listingSignal,async () => {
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
      }
      return combined
    })
    return {sources,from:plan.from,until:plan.until,candidates:batches.flatMap(b=>b.candidates),
      searches:chosen.slice(0,batches.length),groupCount:groups.length,listings:await listings}
  }

  async function repository(row,signal) {
    return repositoryEvidence(row,url=>request(url,AbortSignal.any([signal,AbortSignal.timeout(5000)])))
  }
  const figure = createFigureReader(fetch,requestQueue(Math.min(gap,1000)))
  return { lookup, scan, figure, repository, verify:createVerifier(fetch,{sites}) }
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
  const ranked = [...candidates].sort((a,b) => tier(a) - tier(b) || level(a) - level(b) || order(b) - order(a) || b.updated.localeCompare(a.updated))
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
    const revised = row.version > 1 && version > 0 && row.version > version
    if ((prior && !revised) || aliases.some(key => current.has(key))) { repeats++; continue }
    const kind = tier(row)
    const old = kind === 2
    const event = row.version > 1 ? row.updated : row.item.date
    const beyond = event < plan.primaryFrom
    // 先过价值门槛，再分层。历史补读至少提供一类可核对的线索，稳定追新后要求两类。
    const evidence = row.audit ? 1 + Number(row.audit.support > 0) : row.judgment ? 1 + Number(row.scores[2] > 0) : row.signals.length
    // 影响力和热度缺失不影响资格，入选门槛只看本作的相关性、贡献和证据。
    const eligible = row.audit ? row.scores[0]+row.audit.method+row.audit.support >= (old ? 35 : 27) : row.score >= (old ? 45 : 40)
    if (event < plan.from || !eligible ||
      (old && (plan.stage === 'recent' || evidence < (plan.stage === 'track' ? 2 : 1)))) {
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
  const counts = Object.fromEntries(['new','revision','review'].map(key => [key,picked.filter(p => p.category === key).length]))
  return { picked, repeats, filtered, counts, blocked, extended: picked.some(p => extended.includes(p)) }
}
