import { setTimeout as delay } from 'node:timers/promises'
import { execFile } from 'node:child_process'
import { normalizeArxiv, normalizeDoi } from '../shared/capture.js'
import { pdfInstitutions } from './subscription-institutions.mjs'
import { samePaper, PREPRINT_DOI } from './published.mjs'

// 可信网页由部署者维护。检索词、论文中的网址和模型输出均不能改变请求目的地。
const official = [
  {kind:'company',name:'SIMATE',url:'https://mate-robot.cn/about/'},
  {kind:'company',name:'Sharpa Robotics',brand:'Sharpa',url:'https://www.sharpa.com/'},
  {kind:'company',name:'NVIDIA',url:'https://research.nvidia.com/'},
  {kind:'company',name:'Google DeepMind',url:'https://deepmind.google/'},
  {kind:'company',name:'Microsoft Research',url:'https://www.microsoft.com/en-us/research/'},
  {kind:'company',name:'Physical Intelligence',url:'https://www.physicalintelligence.company/'},
  {kind:'accepted',name:'RSS 2026',url:'https://roboticsconference.org/2026/program/papers/',field:'cs.RO'},
  {kind:'directory',name:'National University of Singapore',url:'https://www.comp.nus.edu.sg/cs/people/'},
  {kind:'directory',name:'Fraunhofer IPK',url:'https://www.ipk.fraunhofer.de/en/contact/contact-persons.html'},
  {kind:'directory',name:'Nanyang Technological University',url:'https://www.ntu.edu.sg/rrc/our-people'},
]
const tidy = s => String(s || '').normalize('NFKC').replace(/\s+/g,' ').trim()
const plain = html => tidy(html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
  .replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/&nbsp;|&#160;/g,' ').replace(/&#39;|&apos;/g,"'"))
const escape = s => s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')
const exact = s => tidy(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const includesName = (text,name) => new RegExp('(?:^|[^\\p{L}])'+escape(name)+'(?!\\p{L})','iu').test(text)

export function firstPage(buffer,signal) {
  return new Promise((resolve,reject) => {
    const child = execFile('pdftotext',['-f','1','-l','1','-raw','-','-'],
      {signal,timeout:6000,maxBuffer:256*1024},(error,out)=>error ? reject(error) : resolve(out))
    child.stdin.on('error',reject)
    child.stdin.end(buffer)
  })
}

// 姓名旁的明确角色或同一脚注才可采信。通讯作者不自动等于负责人。
export function paperRoles(text,authors) {
  const roles = []
  const body = tidy(text).replaceAll('∗','*')
  const header = body.split(/\babstract\b/i)[0].slice(0,2500)
  for (const [role,label] of [['lead','project (?:lead(?:er)?|director)'],['corresponding','corresponding authors?']]) {
    const marks = [...body.matchAll(new RegExp('([†‡*§✉])\\s*'+label+'\\b','gi'))].map(m=>m[1])
    for (const person of authors) {
      if (person.length<4 || !person.includes(' ')) continue
      const name = escape(tidy(person))
      const direct = body.match(new RegExp('\\b'+label+'\\s*[:：]\\s*'+name+'(?!\\p{L})|(?<!\\p{L})'+name+'\\s*\\('+label+'\\)','iu'))
      const tagged = header.match(new RegExp('(?<!\\p{L})'+name+'([\\d,†‡*§✉]{1,16})','iu'))
      const marker = marks.find(m=>tagged?.[1].trim().includes(m))
      if (direct || marker) roles.push({person,role,marker})
    }
  }
  return roles
}

const position = 'tech lead|head of the [A-Za-z &-]{2,68} department|(?:(?:assistant|associate|full|adjunct|distinguished|emeritus) )?professor|(?:senior |principal |staff )?research (?:fellow|scientist|engineer)|(?:principal |senior )?researcher|教授|副教授|研究员'
function appointment(text,person) {
  const parts = person.split(' ')
  const names = parts.length===2 ? [person,parts.reverse().join(' ')] : [person]
  for (const name of names) {
    const n = escape(name)
    const quote = text.match(new RegExp('(?<!\\p{L})(?:'+n+'(?:,? | is (?:an? )?)(?:'+position+')|(?:'+position+') '+n+')(?!\\p{L})','iu'))?.[0]
    if (quote) return quote
  }
}

// 作者明确、题名完整一致、出版方登记为会议论文才算正式收录。
function proceedings(item,works) {
  for (const work of works) {
    const title = work.title?.[0], venue = work['container-title']?.[0], doi = normalizeDoi(work.DOI || '')
    const authors = (work.author || []).map(a=>a.family).filter(Boolean)
    if (!doi || PREPRINT_DOI.test(doi) || !venue || work.type!=='proceedings-article' || !authors.length ||
        /workshop|preprint|withdrawn|retracted|erratum|correction|retraction/i.test(venue+' '+title) ||
        work['update-to']?.length || exact(item.title)!==exact(title) || !samePaper(item,{title,authors}) ||
        !authors.some(f=>item.authors.some(a=>includesName(a,f)))) continue
    return {status:'published',name:venue.slice(0,220),url:'https://doi.org/'+doi,via:'Crossref'}
  }
}

export async function limited(response,max) {
  if (!response.ok || Number(response.headers.get('content-length'))>max) {
    await response.body?.cancel()
    throw Error('Unavailable evidence')
  }
  let length = 0
  const chunks = []
  for await (const chunk of response.body) {
    if ((length+=chunk.length)>max) throw Error('Evidence too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function createVerifier(fetch,{sites=[],extract=firstPage,clock=Date.now}={}) {
  const catalog = [...official,...sites].filter(s=>{
    const u = URL.parse(s?.url)
    return u?.protocol==='https:' && !u.username && !u.password && !u.port && s.name && typeof s.name==='string'
  })
  let previous = Promise.resolve()
  function crossref(read,signal) {
    const task = previous.then(async () => {
      signal.throwIfAborted()
      return read()
    })
    previous = task.catch(()=>{}).then(()=>delay(400))
    return task
  }
  return async function verify(articles,signal,categories=[],checks={},illustrate) {
    const cache = new Map()
    function read(url,result,kind,pdf=false,remember) {
      if (!cache.has(url)) cache.set(url,(async()=>{
        const stop = AbortSignal.any([signal,AbortSignal.timeout(pdf ? 65000 : 20000)])
        stop.throwIfAborted()
        result.requests[kind]=(result.requests[kind] || 0)+1
        const response = await fetch(url,{redirect:'error',signal:stop,headers:{'user-agent':'Miraleaf library'}})
        const bytes = await limited(response,pdf ? 20*1024*1024 : 3*1024*1024)
        if (!pdf) return bytes.toString()
        if (bytes.subarray(0,5).toString()!=='%PDF-') throw Error('Invalid PDF')
        remember?.(bytes)
        return extract(bytes,stop)
      })().catch(()=>null))
      return cache.get(url)
    }
    const accepted = catalog.filter(s=>s.kind==='accepted' && (!s.field || categories.includes(s.field))).slice(0,6)
    async function checkVenue(item,result) {
      const query = new URLSearchParams({'query.title':item.title,rows:5,filter:'type:proceedings-article',
        select:'DOI,title,author,container-title,type,update-to'})
      const url = 'https://api.crossref.org/works?'+query
      result.venueSources = [{name:'Crossref',url}]
      try {
        const works = JSON.parse(await crossref(()=>read(url,result,'venue'),signal))?.message?.items
        if (!Array.isArray(works)) throw Error()
        result.venue = proceedings(item,works)
      } catch { result.failed.push('Crossref') }
      if (result.venue) return
      for (const site of accepted) {
        result.venueSources.push({name:site.name,url:site.url})
        const html = await read(site.url,result,'venue')
        if (!html) { result.failed.push(site.name); continue }
        // 只认官方录用表的同一个条目，不能拼接其他论文的作者。
        for (const [entry] of html.matchAll(/<(tr|li|article)\b[^>]*>[\s\S]*?<\/\1>/gi)) {
          const body = plain(entry)
          if (body.length>1200 || /withdrawn|reject|workshop|submission|retract/i.test(body) ||
              !new RegExp('(?:^|\\s)'+escape(item.title)+'(?:$|\\s)','i').test(body) || !item.authors.some(name=>name.length>4 && includesName(body,name))) continue
          result.venue = {status:'accepted',name:site.name,url:site.url}
          return
        }
      }
    }
    async function checkPeople(row,result,remember) {
      const {item,version} = row
      const arxiv = normalizeArxiv(item.ids?.arxiv)
      let header = ''
      if (arxiv && Number.isInteger(version) && version>0) {
        const url = 'https://arxiv.org/pdf/'+arxiv+'v'+version
        let text = await read(url,result,'paper',true,remember)
        let source = url
        if (!text) {
          result.failed.push('PDF')
          source = url.replace('/pdf/','/html/')
          const html = await read(source,result,'paper')
          text = html && plain(html.split(/<article\b/i)[1]?.split(/<section\b/i)[0] || '')
        }
        // 预印本的索引题名有时比 PDF 多一个缩写前缀。此时还要匹配版本号和署名。
        const title = exact(item.title.replace(/^[A-Z][A-Za-z0-9-]{1,12}:\s+/,''))
        const start = exact(text?.slice(0,3000))
        const identified = title.length>=24 && start.includes(title) && text?.includes(arxiv+'v'+version) &&
          item.authors.some(person=>person.length>4 && includesName(text.slice(0,2000),person))
        if (text && (start.includes(exact(item.title)) || identified)) {
          header = tidy(text).split(/\babstract\b/i)[0].slice(0,2500)
          // 部分排版把署名单位和通讯作者放在首页脚注。
          header += ' '+text.split('\n').filter(line=>/^\s*(?:\d+\s*)?(?:Department of |School of |Institute of )/i.test(line)).join(' ')
          result.paper = source
          if (source===url && !row.institutions?.length) {
            const names=pdfInstitutions(text,item)
            if(names.length) { row.institutions=names; row.institutionSource='pdf' }
          }
          if (checks.people!==false) result.people = paperRoles(text,item.authors).map(person=>({...person,url:source}))
        } else result.failed.push('arXiv')
      }
      const affiliations = [...(row.institutions || []),header].join(' ')
      const matches = catalog.filter(s=>(s.kind==='company' && checks.company!==false || ['directory','profile'].includes(s.kind) && result.people.length) && includesName(affiliations,s.name))
      for (const site of matches.slice(0,6)) {
        const html = await read(site.url,result,site.kind==='company' ? 'company' : 'people')
        if (!html) { result.failed.push(site.name); continue }
        const body = plain(html)
        if (site.kind==='company' && includesName(body,site.brand || site.name)) {
          result.companies.push({name:site.name,url:site.url,source:includesName(header,site.name) ? result.paper : item.url,
            work:body.includes(item.title) && item.authors.some(a=>a.length>4 && includesName(body,a))})
        }
        // 个人主页需要同时核对页面题头、论文署名单位和本人陈述的职位。
        if (site.kind==='profile') for (const p of result.people) {
          const title = plain(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '')
          if (!includesName(title,p.person)) continue
          const quote = body.match(new RegExp('\\b(?:'+position+') at '+escape(site.name)+'(?!\\p{L})','iu'))?.[0]
          if (quote && !p.bio) p.bio = {name:site.name,quote,url:site.url,self:true}
        }
        if (site.kind==='directory') for (const p of result.people) {
          const quote = appointment(body,p.person)
          if (quote && !p.bio) p.bio = {name:site.name,quote,url:site.url}
        }
      }
    }
    const queue = [...articles]
    async function worker() {
      while (queue.length) {
        const row = queue.shift()
        let paper
        const result = {people:[],companies:[],failed:[],requests:{},disabled:Object.keys(checks).filter(key=>checks[key]===false)}
        if (row.item.authors?.length && !signal.aborted) {
          const tasks = []
          if (checks.venue!==false) tasks.push(checkVenue(row.item,result))
          if (checks.company!==false || checks.people!==false) tasks.push(checkPeople(row,result,bytes=>{ paper=bytes }))
          const outcomes = await Promise.allSettled(tasks)
          if (outcomes.some(r=>r.status==='rejected')) result.failed.push('verification')
        } else result.skipped = true
        row.verification = {...result,checkedAt:clock()}
        // 仅在当前论文处理期间复用已下载的同版本 PDF，避免组合图重复下载。
        if (illustrate && !signal.aborted) await illustrate(row,paper)
      }
    }
    await Promise.all([worker(),worker()])
  }
}
