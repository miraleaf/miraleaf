// 语言模型只给原始片段分组、提炼内容。时间戳、待办、决定和数值疑点均来自可核对的原始证据。
import { minuteField, minuteReport } from './minutes.js'
import { numericText, supportedFinding } from './spoken-minutes.js'

const lineTime = /^\s*(\[(?:\d+:)?\d{1,2}:[0-5]\d\])\s*/
const clean = s=>s.replace(/[|<>#\x00-\x1f]/g,' ').trim()

function spokenValue(line) {
  return clean(numericText(line.replace(lineTime,'').replace(/呃+|嗯+/g,'')
    .replace(/([，,。])[,，]+/g,'$1').replace(/^[，,。]+/,'')
    .replace(/(包括|比如|例如)[^，,。！？]{0,8}[a-z]{1,3}[一-龥](?:的)?方法[^，,。！？]{0,12}[，,]/g,'')
    .replace(/(提升|提高|增加|减少|下降)(?:又.?)?\1/g,'$1')))
}

export function outlineBatches(source,limit=4250) {
  const batches=[]
  let rows=[], size=0
  for (const line of source.split(/\r?\n/)) {
    const stamp=line.match(lineTime)?.[1]
    if (!stamp) continue
    const value=spokenValue(line)
    if (!value || minuteField(value) || /^(?:呃|额|嗯|唔|就是|然后|那个|[.，。,\s])+$/i.test(value)) continue
    for (let i=0;i<value.length;i+=220) {
      const text=value.slice(i,i+220)
      const cost=text.length+8
      if (size && (size+cost>limit || rows.length===120)) {
        batches.push(rows)
        rows=[]
        size=0
      }
      rows.push({text,stamp})
      size+=cost
    }
  }
  if (rows.length) batches.push(rows)
  return batches
}

// 只传音频转写的正文，标题、手写笔记及时间定位留在本机。客户端按原文还原证据行。
export function minutesRequests(transcript,language) {
  return outlineBatches(transcript).map(batch=>({consent:true,language,rows:batch.map(r=>r.text)}))
}

export function minutesResponse(transcript,draft,language,answers) {
  const batches=outlineBatches(transcript)
  if (answers.length!==batches.length || answers.some(a=>typeof a!=='string')) return draft
  return composeOutline(transcript,draft,batches.map((batch,i)=>({batch,answer:answers[i]})),language)
}

// 有时一句话的读数留在下一条，或单位只出现在前一条。只允许相邻的证据，
// 不从整场语音搜索同一个数字，否则会把不同实验的读数拼在一起。
function grounded(batch,start,end,topic,body) {
  const context=batch.slice(start,end+1)
  const refs=context.map(r=>r.text)
  const source=refs.join(' ')
  let text=body
  if (/[一-龥]/.test(source)) {
    if (Array.from((topic+body).matchAll(/[a-zA-Z]{2,}/g)).some(m=>!source.toLowerCase().includes(m[0].toLowerCase()))) return
    // 币种沿用原话，不把口语中的“刀”强行定为某个国家的货币。
    text=text.replace(/(\d+(?:\.\d+)?)美元/g,(v,n)=>source.includes(n+'刀')&&!source.includes(v)?n+'刀':v)
      .replace(/约(\d+(?:\.\d+)?(?:刀|元|美元|%))左右/g,'约$1')
    // 当原话只说一组比较中的第一个单位时，不把推测的同单位写成事实。
    text=text.replace(/(\d+\.\d+)\s*(牛顿|牛|千克|毫秒|毫米|厘米|米|克|秒)/g,(v,n,unit)=>
      source.includes(v) || !source.includes(n) || !source.includes('一半') || !source.includes(unit) ?
        v : n+'（单位待核对）')
    text=text.replace(/(\d+(?:\.\d+)?)%/g,(value,n,at)=>{
      const approx=refs.some(s=>['将近','接近','约','大约'].some(prefix=>s.includes(prefix+value)))
      return approx && !/(?:约|将近|接近|近)\s*$/.test(text.slice(0,at)) ? '约'+value : value
    })
  }
  // 同一个计数带量词和修饰语时，也要能找到原话中的数量与名词，不能只核对数字。
  const valid=s=>{
    const normalized=s.replace(/([一二三四五六七八九十两]+)([点层组项类枚件])/g,(v,n,noun)=>
      new RegExp(n+'个[一-龥]{0,4}'+noun).test(text) ? n+'个'+noun : v)
    return supportedFinding(normalized,text) && supportedFinding(normalized,topic+' '+text)
  }
  // 句尾转换话题时，邻句的推测或否定不应被错误归入本句。
  if (valid(source) || refs.some(valid)) return text
}

function verifiedRows(batch,answer) {
  const result=[]
  for (const raw of answer.split(/\r?\n/)) {
    const m=raw.replace(/\s*\[end of text\]\s*$/i,'').trim().match(/^(\d{1,3})(?:\s*[-–至]\s*(\d{1,3}))?\s*\|\s*([^|#<>\[\]{}]{2,58})\s*\|\s*([^|#<>\[\]{}]{6,320})$/)
    if (!m) continue
    let start=Number(m[1])-1, end=Number(m[2]||m[1])-1
    const topic=m[3].trim(),body=m[4].trim()
    if (start<0 || end<start || end>=batch.length || end-start>=24 || /https?:\/\/|[＠@]|[*_]{2}/i.test(raw)) continue
    let text=grounded(batch,start,end,topic,body)
    if (!text && /\d/.test(body)) {
      if (end+1<batch.length && (text=grounded(batch,start,end+1,topic,body))) end++
      else if (start>0 && (text=grounded(batch,start-1,end,topic,body))) start--
    }
    if (!text) continue
    if (result.some(r=>r.text===text)) continue
    // 语音片段可能在半句话中间断开。以要点开头的原词定位，避免回听从上一议题开始。
    const terms=new Set(Array.from(text.slice(0,24).matchAll(/(?=([一-龥]{2}))|([a-z]{4,})/gi),m=>m[1]||m[2]))
    let anchor=start, score=0
    for (let i=start;i<=Math.min(end+1,batch.length-1);i++) {
      const hits=[...terms].filter(term=>batch[i].text.includes(term)).length
      if (hits>score && hits>=3) { anchor=i; score=hits }
    }
    result.push({start,end,topic,text,stamp:batch[anchor].stamp})
  }
  return result.sort((a,b)=>a.start-b.start)
}

// 模型缺段时保留原摘录。不要让一篇流畅但只覆盖开头的概览覆盖整场讨论。
export function composeOutline(source,draft,results,language='zh') {
  if (!results.length) return draft
  const zh=language==='zh', saved=minuteReport(draft)
  const items=[]
  for (const {batch,answer} of results) {
    const rows=verifiedRows(batch,answer)
    const covered=new Set(rows.flatMap(r=>Array.from({length:r.end-r.start+1},(_,i)=>r.start+i)))
    if (!rows.length || batch.length>6 && (rows.length<2 || rows[0].start>batch.length/4 ||
        covered.size<batch.length*.65 || Math.max(...covered)<batch.length*.8-1)) return draft
    items.push(...rows)
  }
  const sections=[]
  const keep=kind=>{
    const s=saved.sections.find(s=>s.kind===kind)
    const rows=s?.rows.map(r=>body[r.line]) || []
    if (rows.length) sections.push('## '+s.title+'\n'+rows.join('\n'))
  }
  const body=draft.split('\n')
  const subject=source.replace(lineTime,'').match(/^[^。！？\n]{0,16}(?:讨论|聊聊|探讨)(?:一下|一个)?关于(.{2,26}?)(?:的)?(?:一个)?(?:议题|话题|问题)[。！？]/)?.[1]
  const title=saved.info.title || (subject && !items[0].topic.includes(subject) ? subject+' · ' : '')+items[0].topic
  const fields=body.map(l=>l.replace(/^- /,'')).filter(line=>minuteField(line) && minuteField(line)[0]!=='title')
  sections.push('## '+(zh?'会议信息':'Meeting details')+'\n- '+(zh?'会议主题：':'Subject: ')+title+fields.map(v=>'\n- '+v).join(''))
  const highlights=saved.sections.find(s=>s.kind==='summary')?.rows.filter(r=>/增幅待核对|Check the reported increases/i.test(r.text)) || []
  const checks=saved.sections.find(s=>s.kind==='open')?.rows.map(r=>r.text) || []
  // 只对已明确标出的矛盾读数处理，原始口述保留在待确认和逐字稿中。
  for (const item of items) {
    item.text=item.text.replace(/(?:提升|增长|增加|提高|上升)(?:了)?(\d+(?:\.\d+)?%)至(近|约)?(\d+(?:\.\d+)?%)/g,(v,rise,approx,value)=>
      checks.some(s=>s.includes('→ '+value+'，口述提升 '+rise)) ? '达到'+(approx||'')+value : v)
    for (const note of checks) {
      const half=note.match(/口述“一半”与 (\d+\.\d+)、(\d+\.\d+) 不一致/)
      if (!half || !item.text.includes(half[2])) continue
      item.text=item.text.replace(/(?:相应)?(?:为|是)(?:它|其)?(?:的)?一半[，,]即(?=\d)/g,'的口述值为')
        .replace(/[，,](?:约?为|是|约?等于)[^，,。]{0,25}一半[。.]?$/,'。')
      if (/一半/.test(item.text) && !item.text.includes('待核对')) item.text+='（比例待核对）'
    }
  }
  const lead=items.findLast(r=>/建议|倾向|适合|优先|推荐|应当|更值得|更具成本效益|更划算|考虑采用|recommend|prefer|suggest/i.test(r.text)) || items[0]
  const summary=highlights.filter(r=>!r.text.match(/\d+(?:\.\d+)?%/g)?.every(n=>lead.text.includes(n))).slice(0,1).map(r=>body[r.line])
  summary.push('- '+lead.stamp+' '+lead.text)
  sections.push('## '+(zh?'重点':'Key points')+'\n'+summary.join('\n'))
  keep('decision')
  let previous=''
  const discussion=items.filter(r=>r!==lead).map(r=>{
    const row=(r.topic!==previous?'### '+r.topic+'\n':'')+'- '+r.stamp+' '+r.text
    previous=r.topic
    return row
  }).join('\n')
  if (discussion) sections.push('## '+(zh?'讨论要点':'Discussion')+'\n'+discussion)
  keep('open')
  keep('actions')
  return sections.join('\n\n')
}
