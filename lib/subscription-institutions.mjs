// 只使用这篇论文的署名信息。姓名、邮箱、参考文献和资助说明都不能证明所属机构。
const compact = v => v.normalize('NFKC').replace(/\s+/g,' ').trim()
const key = s => compact(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const decode = s => s.replace(/&(#x[\da-f]+|#\d+|amp|apos|quot|nbsp|lt|gt);/gi,(_,code)=>{
  if(code[0]!=='#') return ({amp:'&',apos:"'",quot:'"',nbsp:' ',lt:'<',gt:'>'})[code.toLowerCase()]
  const n=code[1].toLowerCase()==='x'?parseInt(code.slice(2),16):Number(code.slice(1))
  return n>0 && n<=0x10ffff ? String.fromCodePoint(n) : ' '
})
const institution = /\b(?:universit\p{L}*|univ\.?|institut\p{L}*|college|polytechnic|politecnico|istituto|hospital|academy|academia|laborator(?:y|ies)|labs?|school|centre|center|research|robotics|technolog(?:y|ies)|llc|inc|ltd|gmbh|group|corporation|AI|ETH|EPFL|MIT|UC|UCL)\b|大学|研究院|研究所|科学院|实验室|公司|学院|医院/iu
const department = /^(?:(?:the )?(?:faculty|department|division|dept\.?|school|laboratory|college|institute|center|centre) of |.*\b(?:dept\.?|department|lab|laboratory|centre|center|school)$)/i
const university = /\b(?:universit\p{L}*|univ\.?|politecnico|istituto|academy of sciences|institute of (?:science and )?technology|ETH|EPFL|MIT|TU [A-Z]\p{L}+|Imperial College)\b|大学|科学院/iu
const noise = /\b(?:abstract|introduction|acknowledg\w*|funded|funding|supported|support|sponsored|grant|contribut\w*|internship|intern|copyright|thanks|affiliations?|co-first|first author|author[s]?|preprint|conference|published|proceedings|transactions|arxiv|dataset|project page|we |our |propose|present|available at|performed|completed|correspond\w*|project (?:lead(?:er)?|director)|team lead(?:er)?|joint work|interns?|supervis(?:ion|or)|advis(?:or|ing)|technical report|journal|letters|editor|manuscript|equal advising|also with|is now|work done)\b|https?:|www\.|[<>{}@\\=]|[a-z0-9-]+\.(?:org|com|io|edu|ai)(?:\/|$)/i
const country = /^(?:China|P\.?R\.? China|Hong Kong|Japan|South Korea|Republic of Korea|Singapore|Italy|France|Spain|Switzerland|Germany|India|Canada|USA|U\.S\.A|UK|U\.K|United States(?: of America)?|United Kingdom|Australia|UAE|(?:The )?Netherlands|Russia|Sweden|Denmark|Israel|Taiwan|Austria|Finland)\.?$/i

function clean(raw) {
  let value=compact(decode(raw))
    .replace(/^(?:affiliations?|address)\s*:\s*/i,'')
    .replace(/^[\s\d*✉†‡§¶,.:()[\]∗#•-]+/u,'')
    .split(/(?:\s+\(e-?$|\.\s+(?=\S+@|\{)|\{[^{}]*\}@|\(?\be-?mails?\s*[:：]|\b(?:project page|equal contribution|corresponding author|code available|website)\b|\s+(?:https?:\/\/|www\.)|\[[\d.]+(?:mm|pt|em)\])/i)[0]
    .replace(/[, ]+\d{1,2}$|[\s,.;*†‡∗✉(\-]+$/iu,'')
    .replace(/[.,; ]+$/,'')
  if (!value || value.length>280 || noise.test(value)) return ''
  value=value.replace(/,\s*(?:[A-Z]{2}\s+\d{5}(?: USA)?|\d{5,6}(?: USA)?)$/,'')
  const parts=value.split(/,\s*/).filter(Boolean)
  const postal=parts.findIndex((p,i)=>i>0 && /\d{3,}|\d-\d|[A-Z]{1,3}\d{1,2}(?:\s|$)/.test(p))
  if(postal>=1) parts.splice(postal)
  if(parts.length>2 && /^[A-Z]{2}$/.test(parts.at(-1)) && !institution.test(parts.at(-2))) parts.splice(-2)
  if(parts.length>1 && country.test(parts.at(-1))) {
    parts.pop()
    if(parts.length>1 && !institution.test(parts.at(-1)) && !/\b(?:California|Texas|Illinois|Maryland|Washington|North Carolina|Wisconsin|Pennsylvania|Massachusetts|New York|Michigan|Minnesota|Indiana|Rutgers|Technology)$/i.test(parts.at(-2))) parts.pop()
  }
  // 例如“院系，大学，城市，国家”优先显示学校。保留能区分不同校区的名称。
  const parent=parts.findIndex(p=>university.test(p) && !/^(?:the )?(?:school|faculty|department) of /i.test(p))
  if(parent>0 && (parts.slice(0,parent).some(p=>department.test(p)) || !university.test(parts[0]))) parts.splice(0,parent)
  if(parts.length>1 && /^(?:the )?(?:dept\.?|school|department|laboratory|faculty)\b/i.test(parts[0]) && institution.test(parts.at(-1))) parts.splice(0,parts.length-1)
  if(parts.length>1 && university.test(parts[0]) && (department.test(parts[1]) || /\b(?:street|road|avenue|lane)\b/i.test(parts[1]))) parts.splice(1)
  if(parts.length>1 && /^(?:department|school|faculty|the .*laboratory)\b/i.test(parts[0]) && !institution.test(parts.at(-1))) return ''
  if(parts.length===2 && (key(parts[0]).includes(key(parts[1])) || /^[A-Z]{2}$/.test(parts[1]) && parts[0].endsWith(' LLC'))) parts.pop()
  value=parts.join(', ').replace(/[\s,.]+$/,'')
  if(/^(?:AI|Robotics|Research|Laboratory|University|Institute|Lab|Technology|College|Group|Department|School)$/i.test(value)) return ''
  return value.length>=2 && value.length<=180 && /\p{L}/u.test(value) ? value : ''
}

// 结构化元数据不要求有 University 等字样，以免遗漏短公司名与非英语机构。
export function institutionNames(values) {
  const names=new Map()
  for(const v of Array.isArray(values)?values:[]) {
    if(typeof v!=='string') continue
    const name=clean(v.slice(0,500))
    if(name && !names.has(key(name))) names.set(key(name),name)
    if(names.size>=30) break
  }
  return [...names.values()]
}

function headerLines(text, item, pdf) {
  const names=[]
  const authors=(item.authors||[]).filter(a=>typeof a==='string').map(key).filter(s=>s.length>1)
  const title=key(item.title||'')
  const lines=text.replace(/(\p{L})-\n(?=\p{Ll})/gu,'$1').replace(/[\u2002\u2003]+/g,'|').split(/\n/).map(compact).filter(Boolean)
  let body=false,explicit=false,inByline=false
  // PDF 页眉里的刊名和题名不可作为单位。只看已匹配作者之后的署名和首页脚注。
  const first=pdf ? lines.findIndex(l=>{ const k=key(l); return authors.some(a=>a.length>3?k.includes(a):k===a) }) : 0
  if (first<0) return []
  for(let i=first;i<lines.length;i++){
    let line=lines[i]
    if(line==='__BYLINE__') { inByline=true; continue }
    if(/^(?:abstract\b|introduction\b|keywords?\b|index terms\b|摘要|fig(?:ure)?\.?\s*\d)/i.test(line)) body=true
    if(pdf && names.length && /^(?:equal advising|equal contribution|code available|https?:\/\/|[\w.-]+\.github\.io)/i.test(line)) body=true
    // 部分期刊在首页底部列出带编号的署名脚注。
    if(body && pdf) line=line.replace(/^.*\.\s+(?=\d{1,2}[A-Z])/,'')
    if(body && (!pdf || !/^(?:\d{1,2}\s*[A-Z]|\d{1,2}\s*[\p{Script=Han}])|\b(?:is|are) (?:with|affiliated with)\b/u.test(line))) continue
    if(line.length>1500 || /(?:funded |sponsored |supported |acknowledg)/i.test(line)) continue
    const labeled=/^(?:affiliations?|address)\s*:/i.test(line)
    if(labeled) explicit=true
    else if(!/^(?:[|#]|\d|\[\d)/.test(line)) explicit=false
    if(labeled) line=line.replace(/^(?:affiliations?|address)\s*:\s*/i,'')
    if(pdf) {
      // 仅拼接明显未完的署名行，避免把作者之后的图注或段落拼入机构名。
      for(let j=0;j<5;j++) {
        const next=lines[i+1]||''
        if(!/^(?:[A-Z]|of |for )/.test(next) || /^(?:Abstract|Keywords|Correspond|Email|Figure)/.test(next)) break
        if(!/(?:,|\b(?:and|of|the|National|Hong|ETH|Polytechnic))$/i.test(line) &&
           !/^(?:University|College|Department|Laboratory|Institute|Engineering|of |for )/.test(next)) break
        if(!/\b(?:is|are) with\b/i.test(next) && authors.includes(key(next))) break
        line+=' '+lines[++i]
      }
    }
    const chunks=line.replace(/,\s+and with\s+/gi,';#').replace(/\.\s+(?=[^.;]{3,64}\b(?:is|are) with\b)/gi,';').replace(/(?:^|\s)(?:\[(\d{1,2})\]|(\d{1,2})\]|\d{1,2}(?=[A-Z]))/g,'\n#').split(/[\n;；|]/)
    for(let part of chunks) {
      part=part.trim()
      const withName=part.match(/\b(?:is|are) (?:with|affiliated with)\s+(.+)/i)
      if(withName) part=withName[1]
      const marked=part.startsWith('#')
      if(body && pdf && !withName && !institution.test(part) && !/^#?[A-Z]{3,12}\.?$/.test(part)) continue
      const candidate=clean(part)
      if(!candidate || candidate.length<2 || /^[A-Z]{1,2}$/.test(candidate) || /\b(?:and|at|the|of|for|in|a|on|uni|univer|technis|dept)$/i.test(candidate)) continue
      const k=key(candidate)
      if(title.includes(k) || authors.some(a=>a.length>3?k.includes(a):k===a) || /[.!?]\s+[A-Z][a-z]+ [a-z]+ /.test(candidate)) continue
      if(!institution.test(candidate) && !(/^[A-Z][\w&’. -]{1,48}$/.test(candidate) &&
        (labeled || explicit && marked || marked && /^[A-Z][a-z]+[A-Z]/.test(candidate) && !body || /^[A-Z]{2,9}$/.test(candidate)))) continue
      if(!labeled && !marked && !withName && !explicit && !pdf && !inByline) continue
      if(!marked && !withName && !labeled && !explicit && /[:!?]|\b(?:a|the|an) (?:new|novel)\b/i.test(part)) continue
      names.push(candidate)
    }
  }
  return [...new Set(names)].slice(0,30)
}

export function htmlInstitutions(html,item) {
  const meta=[]
  for(const [tag] of html.slice(0,120000).matchAll(/<meta\b[^>]{1,1200}>/gi)) {
    if(/\bname=["']citation_author_institution["']/i.test(tag)) meta.push(tag.match(/\bcontent=["']([^"']+)["']/i)?.[1])
  }
  const heading=html.slice(0,400000).replace(/^[\s\S]*?<article\b[^>]*>/i,'')
    .split(/<section\b|<figure\b|<(?:div|h\d|p)\b[^>]*class=["'][^"']*\b(?:ltx_abstract|abstract|kwd-group)\b/i,1)[0]
    .replace(/<!--[\s\S]*?-->|<(script|style|annotation|title)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
    .replace(/<div\b[^>]*class=["'][^"']*\bltx_authors\b[^>]*>/gi,'\n__BYLINE__\n')
    .replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi,'\n')
    .replace(/<span\b[^>]*\bltx_(?:ERROR|contact_name)\b[^>]*>[\s\S]*?<\/span>/gi,'')
    .replace(/<(?:span|div|li|p)\b[^>]*class=["'][^"']*\b(?:ltx_role_affiliation|ltx_role_address|aff|affiliation)\b[^>]*>/gi,'\nAffiliation: ')
    .replace(/<sup\b[^>]*>([\s\S]*?)<\/sup>/gi,(_,v)=>/\d/.test(v)?' |#':' |')
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|tr)>/gi,'\n')
    .replace(/<[^>]+>/g,'')
  return institutionNames([...meta,...headerLines(decode(heading),item,false)])
}
export function pdfInstitutions(text,item) {
  return institutionNames(headerLines(text.slice(0,24000),item,true))
}
