import { SaxesParser } from 'saxes'
import { normalizeArxiv, normalizeDoi } from '../shared/capture.js'

const protocol = 'http://www.openarchives.org/OAI/2.0/'
const format = 'http://arxiv.org/OAI/arXivRaw/'
const invalid = () => { throw new Error('invalid_oai') }
const clean = text => text.replace(/\s+/g,' ').trim()
const fields = new Set(['id','authors','title','abstract','comments','categories','journal-ref','doi','license'])

function paper(r) {
  const id = r.identifier?.match(/^oai:arXiv\.org:(.+)$/i)?.[1]
  if (!id || normalizeArxiv(id)!==id || !/^\d{4}-\d\d-\d\d$/.test(r.stamp) ||
      !Number.isFinite(Date.parse(r.stamp)) || new Date(r.stamp).toISOString().slice(0,10)!==r.stamp) invalid()
  const base = {id,stamp:r.stamp}
  if (r.deleted) return {...base,removed:'deleted'}
  if (r.id!==id || !r.versions.length) invalid()
  const versions=r.versions.sort((a,b)=>a.n-b.n)
  const first=versions[0], last=versions.at(-1)
  if (first.n!==1 || last.ms<first.ms) invalid()
  // 仅明确撤稿、无公开元数据的记录不参与检索。保留墓碑，防止旧批次回灌。
  if (!r.title || /^(?:\[?withdrawn\b|(?:this |the )?(?:paper|article|submission|manuscript|preprint) (?:has been |is |was )?withdrawn\b|we (?:have )?withdraw (?:this|the) (?:paper|article|submission|manuscript|preprint)\b)/i
      .test(r.comments || '') || /^(?:\[withdrawn\]|withdrawn(?: by (?:the )?authors?)?\.?$)/i.test(r.title) ||
      /^(?:this (?:paper|article|submission) (?:has been |is |was )?withdrawn\b|\[withdrawn\])/i.test(r.abstract||'')) {
    return {...base,removed:'withdrawn'}
  }
  return {...base,version:last.n,updatedAt:last.ms,submittedAt:first.ms,
    title:r.title,abstract:r.abstract||'',authors:r.authors||'',categories:r.categories||'',
    doi:normalizeDoi((r.doi||'').split(/\s+/)[0])||null, venue:r['journal-ref']||null, license:r.license||null}
}

// 只接收 ListRecords 的 arXivRaw。不要把提交人信息、未识别字段或原始 XML 写入数据库。
export function parseArxivPage(xml) {
  if (typeof xml!=='string') xml=new TextDecoder('utf-8',{fatal:true}).decode(xml)
  const parser=new SaxesParser({xmlns:true})
  const records=[], stack=[]
  let responseAt, record, token, expires, version, error, list=false, text=''
  parser.on('doctype',invalid)
  parser.on('error',invalid)
  parser.on('opentag',node=>{
    text=''
    const name=node.local, parent=stack.at(-1)
    if (!parent && (name!=='OAI-PMH' || node.uri!==protocol)) invalid()
    if (stack.length>12) invalid()
    if (node.uri===protocol) {
      if (name==='ListRecords' && parent==='OAI-PMH') list=true
      if (name==='error' && parent==='OAI-PMH') error=node.attributes.code?.value || 'unknown'
      if (name==='record' && parent==='ListRecords') record={versions:[]}
      if (name==='header' && record) record.deleted=node.attributes.status?.value==='deleted'
      if (name==='resumptionToken') expires=Date.parse(node.attributes.expirationDate?.value)||null
    } else if (node.uri===format && name==='version') {
      version=Number(node.attributes.version?.value?.match(/^v(\d+)$/)?.[1])
    }
    stack.push(name)
  })
  const append=value=>{ text+=value; if (text.length>2_000_000) invalid() }
  parser.on('text',append)
  parser.on('cdata',append)
  parser.on('closetag',node=>{
    const name=stack.pop(), parent=stack.at(-1)
    if (node.uri===protocol) {
      if (name==='responseDate' && parent==='OAI-PMH') responseAt=Date.parse(text.trim())
      if (name==='resumptionToken' && parent==='ListRecords') token=text.trim()
      if (record && parent==='header' && name==='identifier') record.identifier=text.trim()
      if (record && parent==='header' && name==='datestamp') record.stamp=text.trim()
      if (name==='record' && parent==='ListRecords') {
        if (!record) invalid()
        records.push(paper(record))
        record=null
      }
    } else if (node.uri===format && record) {
      if (parent==='arXivRaw' && fields.has(name)) record[name]=clean(text)
      if (parent==='version' && name==='date') {
        const ms=Date.parse(text.trim())
        if (!Number.isFinite(ms) || !Number.isSafeInteger(version) || version<1) invalid()
        record.versions.push({n:version,ms})
      }
    }
    text=''
  })
  parser.write(xml).close()
  if (!Number.isFinite(responseAt) || token?.length>8192) invalid()
  if (error && error!=='noRecordsMatch') throw new Error(error==='badResumptionToken'?'bad_token':'oai_error')
  if (error ? list || records.length : !list || !records.length) invalid()
  return {records,responseAt,token:token||null,expires:expires||null}
}
