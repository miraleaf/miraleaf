import { institutionNames } from './subscription-institutions.mjs'
import { MAX_EXCERPT, normalizeDoi, normalizePmid, normalizePmcid, webUrl } from '../shared/capture.js'

// 每个适配器固定主机、限定字段。发布日用于追新，收录或注册日只用来说明来源进度。
const tidy = (value,length = 300) => String(value ?? '').replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim().slice(0,length)
const list = value => Array.isArray(value) ? value : value ? [value] : []
const asAuthor = person => tidy(person,200)
const isoDay = value => String(value || '').split('T')[0]
const at = value => typeof value === 'string' && /T.*(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) || undefined : undefined
const link = doi => doi ? 'https://doi.org/' + doi : undefined
const types = { article:'article', book:'book', 'book-chapter':'chapter', dissertation:'thesis', report:'report' }
export function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10) === value
}
function abstractFromIndex(index) {
  const words = []
  for (const [word,places] of Object.entries(index || {})) {
    if (Array.isArray(places)) for (const i of places) if (Number.isInteger(i) && i >= 0 && i < MAX_EXCERPT) words[i] = word
  }
  return tidy(words.join(' '),MAX_EXCERPT)
}

const adapters = {
  openalex: {
    url:'https://api.openalex.org/works',
    params(terms,from,until,size) {
      return { filter:'title_and_abstract.search:' + terms.join(' OR ') + ',from_publication_date:' + from + ',to_publication_date:' + until + ',is_retracted:false',
        sort:'publication_date:desc','per-page':size,
        select:'id,title,publication_date,publication_date_precision,updated_date,type,authorships,doi,abstract_inverted_index,primary_location,ids,language,cited_by_count,open_access' }
    },
    results:json => [json.results,json.meta?.count],
    read(work) {
      const doi = normalizeDoi(work.doi) || undefined
      const pmid = normalizePmid(work.ids?.pmid) || undefined
      const place = work.primary_location
      const authors = work.authorships ?? []
      const type = place?.source?.type === 'conference' ? 'conference' : types[work.type]
      const material = work.type === 'preprint' || work.type === 'dataset' ? work.type : type
      // 没有时区的 updated_date 只展示日历日，不拼接虚假的 UTC 时分。
      return { material, recordDate:isoDay(work.updated_date), cited:work.cited_by_count,
        access:work.open_access?.is_oa === true, institutions:authors.flatMap(a => (a.institutions || []).map(i => i.display_name)),
        item:{ ids:{doi,pmid,pmcid:normalizePmcid(work.ids?.pmcid) || undefined}, url:link(doi) || webUrl(place?.landing_page_url) || webUrl(work.id), pdfUrl:webUrl(place?.pdf_url) || undefined,
          date:['month','year'].includes(work.publication_date_precision) ? '' : work.publication_date, title:work.title, type,
          venue:place?.source?.display_name, authors:authors.map(a => a.author?.display_name || a.raw_author_name),
          abstract:abstractFromIndex(work.abstract_inverted_index), language:work.language || undefined } }
    },
  },
  pubmed: {
    url:'https://www.ebi.ac.uk/europepmc/webservices/rest/search',
    params(terms,from,until,size) {
      return {query:'(' + terms.map(t => 'TITLE_ABS:' + t).join(' OR ') + ') AND SRC:MED AND FIRST_PDATE:[' + from + ' TO ' + until + '] sort_date:y',
        resultType:'core',format:'json',pageSize:size}
    },
    results:json => [json.resultList?.result,json.hitCount],
    read(work) {
      const pmid = normalizePmid(work.pmid || work.id)
      const tags = list(work.pubTypeList?.pubType)
      if (!pmid || work.source !== 'MED' || tags.some(v => /retracted publication|retraction of publication/i.test(v))) return
      const authors = list(work.authorList?.author)
      const preprint = tags.some(v => /^preprint$/i.test(v))
      return { material:preprint ? 'preprint' : 'article', recordDate:work.firstIndexDate, cited:work.citedByCount, access:work.isOpenAccess === 'Y', subjects:tags,
        institutions:authors.flatMap(a => list(a.authorAffiliationDetailsList?.authorAffiliation).map(x => x.affiliation)),
        item:{ ids:{pmid,pmcid:normalizePmcid(work.pmcid) || undefined,doi:normalizeDoi(work.doi) || undefined}, url:'https://pubmed.ncbi.nlm.nih.gov/' + pmid + '/',
          date:work.firstPublicationDate, type:preprint ? undefined : 'article', title:work.title, venue:work.journalInfo?.journal?.title,
          authors:authors.map(a => a.fullName || a.collectiveName), abstract:work.abstractText } }
    },
  },
  eric: {
    url:'https://api.ies.ed.gov/eric/',
    params(terms,from,until,size) {
      return {search:'(' + terms.map(t => 'title:' + t).join(' OR ') + ') AND publicationdate:[' + from + ' TO ' + until + ']',
        rows:size,format:'json',fields:'id,title,publicationdate,publicationtype,author,source,description,url,peerreviewed'}
    },
    results:json => [json.response?.docs,json.response?.numFound],
    read(work) {
      if (!/^E[DJ]\d+$/i.test(work.id)) return
      const tags = list(work.publicationtype)
      const type = tags.some(t => /journal articles/i.test(t)) ? 'article' : tags.some(t => /reports/i.test(t)) ? 'report' : undefined
      return { material:type, subjects:tags,
        item:{ ids:{doi:normalizeDoi(list(work.url).join(' ')) || undefined}, url:'https://eric.ed.gov/?id=' + work.id, date:work.publicationdate,
          title:work.title, type, venue:work.source, authors:list(work.author), abstract:work.description } }
    },
  },
  datacite: {
    url:'https://api.datacite.org/dois',
    params(terms,from,until,size) {
      return {query:'(' + terms.map(t => 'titles.title:' + t).join(' OR ') + ') AND registered:[' + from + ' TO ' + until + ']',
        'resource-type-id':'dataset','page[size]':size,sort:'-registered'}
    },
    results:json => [json.data,json.meta?.total],
    read({attributes:a}) {
      const doi = normalizeDoi(a?.doi)
      if (!doi || a.types?.resourceTypeGeneral !== 'Dataset') return
      const issued = a.dates?.find(d => d.dateType === 'Issued')?.date || a.published
      return {institutions:list(a.creators).flatMap(c=>list(c.affiliation).map(v=>typeof v==='string'?v:v?.name)),
        material:'dataset', indexedAt:at(a.registered), recordDate:isoDay(a.registered),
        item:{ ids:{doi}, url:link(doi), title:a.titles?.[0]?.title, date:isoDay(issued), venue:a.publisher?.name || a.publisher,
          authors:list(a.creators).map(c => c.name), tags:['Dataset'],
          abstract:a.descriptions?.find(d => d.descriptionType === 'Abstract')?.description || a.descriptions?.[0]?.description } }
    },
  },
}

export async function searchIndex(source,phrases,plan,get) {
  const adapter = adapters[source]
  if (!adapter) throw new Error('Unknown source')
  const size = source === 'pubmed' ? 40 : 60
  const terms = phrases.map(t => '"' + t.replace(/[\\|"]/g,' ') + '"')
  const works = new Map(), incomplete = new Set()
  let recordDate = '', updatedAt
  async function page(from) {
    const params = adapter.params(terms,from,plan.until,size)
    const response = await get(adapter.url + '?' + new URLSearchParams(params))
    const [results,total] = adapter.results(await response.json())
    if (!Array.isArray(results) || !Number.isFinite(total)) throw new Error('Invalid search response')
    for (const result of results) {
      const row = adapter.read(result)
      if (!row) continue
      const {item} = row
      if (row.indexedAt > (updatedAt || 0)) updatedAt = row.indexedAt
      if (row.recordDate > recordDate && validDate(row.recordDate)) recordDate = row.recordDate
      if (!item.url || !item.title || works.has(item.url)) continue
      if (!validDate(item.date)) { incomplete.add(item.url); continue }
      incomplete.delete(item.url)
      item.kind = 'paper'
      item.title = tidy(item.title,500)
      item.authors = item.authors.map(asAuthor).filter(Boolean).slice(0,200)
      item.venue = tidy(item.venue)
      item.abstract = tidy(item.abstract,MAX_EXCERPT)
      const institutions = institutionNames((row.institutions || []).map(t => tidy(t)))
      works.set(item.url,{...row,source,updated:item.date,institutions})
    }
    return total > results.length
  }
  const truncated = await page(plan.from)
  // 按发表日倒序且日期齐全时，缩短时间窗只会再次返回相同的首屏。
  // ERIC 和 DataCite 不能用末条推测覆盖范围，仍需单独补查近期。
  const ordered = (source === 'openalex' || source === 'pubmed') && !incomplete.size
  const dates = ordered ? [...works.values()].map(row => row.updated) : []
  const oldest = dates.every((d,i) => i === 0 || d <= dates[i-1]) ? dates.at(-1) : undefined
  let recentTruncated = truncated && (!oldest || oldest >= plan.recentFrom), split = false, error
  if (truncated && !oldest && plan.recentFrom > plan.from) {
    try { recentTruncated = await page(plan.recentFrom); split = true }
    catch { error = 'partial' }
  }
  return {source,rows:[...works.values()],recordDate,updatedAt,truncated,recentTruncated,split,error,incompleteDates:incomplete.size,oldest}
}
