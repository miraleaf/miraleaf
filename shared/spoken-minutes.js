// 只整理带时间的口述片段。原转写和手写笔记都不在这里改写。
import { minuteField } from './minutes.js'

const cue = /^\s*(\[(?:\d+:)?\d{1,2}:[0-5]\d\])\s*/
const seconds = stamp => stamp.slice(1,-1).split(':').reduce((t,n)=>60*t+Number(n),0)
const explicit = /^(?:议题|讨论主题|接下来讨论|关于|topic\b|agenda item\b|下一步|待办|待确认|请|(?:我们)?决定|[^，。！？\s]{1,6}负责|(?:we (?:decided|agreed)|please|todo)\b)/i
const boundary = /^(?:首先|其次|最后|另外|此外|再看|至于|接下[来來]|还有|但是|不过|因此|所以|现在|目前|相比|在.+的情况下|(?:next|finally|however|therefore|in contrast)\b)/i
const notable = /关键|重点|核心|重要|结论|表明|意味着|说明|建议|更适合|更加适合|倾向|优先|推荐|需要考虑|结果显示|值得|未能|没有公布|还不清楚|\b(?:key|important|recommend|prefer|suggest|conclude|finding|uncertain)\b/i
const number = /\d|[零〇一二三四五六七八九十百千万两]+(?:点[零〇一二三四五六七八九]+|[万亿个次倍元刀秒分天周月年米克瓦牛成毫])/
const incomplete = /(?:[，、,]|比方说|然后|还是|就是|一个|或者|关于|将近|达到|提高到|上升到|其中|应该|需要|如果|因为|的话|能够|对于|以及|考虑|的话是|的是|通过|[在的地比和用把从到将这]|(?:\b(?:the|and|or|for|of|to|with|is|at|a|an|in)))$/i

// 只转换明确的百分数和小数。零的个数、约数、单位、百分点和相对增幅不能混用。
export function numericText(s) {
  const digits = text=>text.replace(/[零〇一二三四五六七八九]/g,c=>String('零一二三四五六七八九'.indexOf(c==='〇'?'零':c)))
  return s.replace(/(?<=百分之)[，,\s呃嗯]+/g,'')
    .replace(/(?:将近|接近)百?之呃?(?=\d+[%％])/g,'将近')
    .replace(/百分之\s*(\d+|[一二三四五六七八九]?十[一二三四五六七八九]?|[零〇一二三四五六七八九]{1,2})(?:[.点]([零〇一二三四五六七八九\d]+))?(?![\d零〇一二三四五六七八九十百千万点])[%％]?/g,(_,n,tail)=>{
      const [a,b] = digits(n).split('十')
      return (b===undefined ? a : (a||'1')+(b||'0'))+(tail ? '.'+digits(tail) : '')+'%'
    })
    .replace(/(?<![十百千万\d零〇一二三四五六七八九])([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])(?=刀|美元|元钱)/g,(_,n)=>{
      const [a,b]=digits(n).split('十')
      return b===undefined ? a : (a||'1')+(b||'0')
    })
    .replace(/([零〇一二三四五六七八九\d])点([零〇一二三四五六七八九\d]+)/g,
      (all,a,b,at,input)=>/[十百千万\d零〇一二三四五六七八九]/.test(input[at-1]||'') || /[时時分秒刻]/.test(input[at+all.length]||'') ? all : digits(a)+'.'+digits(b))
}

function cleanSpeech(s) {
  // 保留否定、程度和条件，只移除独立语气词和明显的重复起句。
  const t = s.replace(/^(?:\[(?:blank_audio|silence|music)\]|[（(](?:咳嗽|清嗓|笑声|静音|音乐|silence|music)[)）])$/i,'')
    .replace(/(?:^|[，,\s])(?:呃+|嗯+|唔+|额+|uh+|um+)(?=[，,。.!！\s]|$)[，,\s]*/gi,(m,pos)=>!pos?'':/[a-z]/i.test(m)?' ':'，')
    .replace(/呃+(?=[一-龥\d])/g,'')
    .replace(/^(?:且)?(?:然后的话|然后|就是说|也就是说|那个|就是|其实的话|其实)(?:[，,\s]+|(?=如果|还是|现在|比较|对于|要|应该))/,'')
    .replace(/^(但是|因此|现在|因为)的话[，,]?/,'$1')
    .replace(/^现在现在/,'现在').replace(/^所以说/,'').replace(/因为的话/g,'因为')
    .replace(/^首先先/,'首先')
    .replace(/^(?:然后)(?=还有|再|现在|比较|此外|另外)/,'')
    .replace(/(提升|提高|增加|减少|下降)[，,]又\1/,'$1')
    .replace(/^[，,、\s]+/,'').replace(/([，,]){2,}/g,'$1').trim()
  if (/^(?:就是|那个|然后|是说|就是说|啊|哦|嗯|呃|唔|[，。,.！？\s])+$/u.test(t)) return ''
  return numericText(t)
}

export function spokenLines(text) {
  const raw = text.split(/\r?\n/)
  if (raw.filter(l=>cue.test(l)).length<4) return raw
  const lines = []
  let pending
  function flush() {
    if (pending) lines.push(pending.stamp+' '+numericText(pending.text))
    pending = null
  }
  for (const line of raw) {
    const stamp = line.match(cue)?.[1]
    if (!stamp) { flush(); lines.push(line); continue }
    const source = line.slice(line.indexOf(stamp)+stamp.length).trim()
    if (minuteField(source) || explicit.test(source)) { flush(); lines.push(line); continue }
    let t = cleanSpeech(source)
    if (!t) continue
    const time = seconds(stamp)
    if (pending) {
      const prev = pending.text
      const soft = incomplete.test(prev) || /^(?:的(?:时候|话)|才能|能够|包括|还有|以及|或是|并且|[，,]|[零〇\d])/.test(t)
      const limit = /[\u3400-\u9fff]/.test(prev) ? 92 : 210
      if (time<pending.last || time-pending.last>18 || time-pending.time>28 ||
          /[。！？；!?;.]$/.test(prev) || prev.length+t.length>limit ||
          (!soft && /(?:议题|话题|准确率|成功率|任务|的程度|[％%])$/.test(prev)) ||
          /^(?:然后)?再(?:加上|增加|往上)/.test(t) ||
          (!soft && (boundary.test(t) || prev.length>=limit/2))) flush()
    }
    if (!pending) { pending = {stamp,text:t,time,last:time}; continue }
    const prev = pending.text
    if (/[用把要在是的和]$/.test(prev) && prev.at(-1)===t[0]) t=t.slice(1)
    const sep = /[a-z0-9,]$/i.test(prev) && /^[a-z0-9]/i.test(t) && /[a-z]/i.test(prev+t) ? ' ' :
      !/[，,]$/.test(prev) && /^(?:但是|也就是|就是|因为|因此|所以|然后|并且|包括|不过|它|如果|能够|还有)/.test(t) ? '，' : ''
    pending.text = prev + sep + t
    pending.last = time
  }
  flush()
  return lines
}

function sectionName(text,zh) {
  for (const [re,cn,en] of [
    [/价格|成本|预算|每[件台个]|美元|[元刀]左右|\b(?:price|cost|budget)\b/i,'成本与取舍','Costs and trade-offs'],
    [/误差|精度|精准度|精确度|公差|分辨率|\b(?:precision|resolution|margin of error)\b/i,'测量与精度','Measurement and precision'],
    [/(?:准确率|正确率|成功率|对照|基线|提升|下降|提高|降低|翻倍|对比|\b(?:accuracy|baseline|increas\w*|decreas\w*)\b)/i,'结果对比','Comparison'],
    [/常用|实现|原理|计算出|做法|操作流程|\b(?:implementation|procedure|mechanism)\b/i,'实现方法','Implementation'],
    [/研究|预测|表征|发现|验证|\b(?:research|predict\w*|findings?)\b/i,'研究与验证','Research and validation'],
    [/建议|倾向|更适合|更加适合|优先|推荐|\b(?:recommend|prefer|suggest)\b/i,'方案建议','Recommendations'],
    [/为什么|如何|原因|背景|问题|\b(?:why|background|problem)\b/i,'问题背景','Background'],
  ]) if (re.test(text)) return zh?cn:en
}

// 无显式议程的录音按实际跨度取样，避免短会议只留下开场，长会议只留下结尾。
// 先保证每段都有依据，再优先取有数值、结论或限制条件的完整句。
export function spokenDiscussion(rows,zh) {
  const span = rows.at(-1).seconds - rows[0].seconds
  const width = Math.max(30,Math.min(300,Math.ceil(span/6)))
  const windows = new Map()
  for (const [index,r] of rows.entries()) {
    const bucket = Math.floor((r.seconds-rows[0].seconds)/width)
    if (!windows.has(bucket)) windows.set(bucket,[])
    const value = r.sentence
    const score = 4*Number(number.test(value)) + 5*Number(notable.test(value)) + 4*Number(/[%％].+[%％]/.test(value)) +
      2*Number(/[。.!！]$/.test(value)) + Number(value.length>=12) + 3*Number(/越.+越|如果.+就|[\d.]+%/.test(value)) -
      5*Number(incomplete.test(value)) - 4*Number(value.length<6)
    windows.get(bucket).push({...r,score,index})
  }
  const heads = [], topics = new Map(), timeline = []
  for (const block of windows.values()) {
    const ranked = [...block].sort((a,b)=>b.score-a.score)
    const best = ranked[0]
    if (best.score<0 && ranked.length===1 && !number.test(best.sentence)) continue
    heads.push(best)
    const selected = ranked.slice(0,span<360?3:2)
    for (const row of block) {
      if (selected.length>=5) break
      if (!selected.includes(row) && (number.test(row.sentence) || row.index===rows.length-1)) selected.push(row)
    }
    selected.sort((a,b)=>a.index-b.index)
    const fallback = sectionName(block.map(r=>r.sentence).join(' '),zh)
    let title
    for (const r of selected) {
      const label = sectionName(r.sentence,zh)
      title = label || title || fallback || (zh?'讨论片段':'Discussion')+' · '+r.stamp.slice(1,-1)
      if (!topics.has(title)) {
        topics.set(title,[])
        timeline.push(r.stamp+' '+(label || fallback || best.sentence))
      }
      topics.get(title).push(r.quote)
    }
  }
  const {checks,flagged,trend} = measurementChecks(rows,zh)
  // 口述增幅与前后读数冲突时，概览展示原始读数和疑点，不把有争议的增幅当作结论。
  const top = heads.filter(r=>!flagged.has(r.stamp))
    .sort((a,b)=>b.score-a.score||b.index-a.index).slice(0,trend?2:3)
  if (trend) top.push(trend)
  top.sort((a,b)=>a.seconds-b.seconds)
  return {topics,timeline,summary:top.map(r=>r.quote),checks}
}

// 只提示相邻语句中的量值矛盾，不替听者选择一个数值或把增幅擅自改成百分点。
function measurementChecks(rows,zh) {
  const checks = [], flagged = new Set()
  let rate, rise, decimal, series
  function warn(r,cn,en) {
    flagged.add(r.stamp)
    checks.push(r.stamp+' '+(zh?cn:en))
  }
  for (const [index,r] of rows.entries()) {
    const text = r.sentence
    for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*[%％]/g)) {
      const value = Number(m[1])
      const previous = m.index<4 && rate && r.seconds-rate.seconds<55 ? rows[index-1]?.sentence.slice(-8) || '' : ''
      const prefix = previous+text.slice(Math.max(0,m.index-18),m.index)
      if (/(?:提升|增长|增加|提高|上升|增幅|up by|increased by)(?:了|约|大约|近|为|\s)*$/i.test(prefix)) {
        rise = {value,seconds:r.seconds}
        continue
      }
      const approx = /(?:约|接近|将近|近|大概|about|nearly|around)\s*$/i.test(prefix)
      const reading = (approx ? (zh?'约 ':'~') : '')+m[1]+'%'
      const next = {value,seconds:r.seconds,row:r,reading}
      if (rate && rise && r.seconds-rate.seconds<=55 && rise.seconds>=rate.seconds &&
          /(?:达到|到了|至|升到|提高到|接近|将近|reached|\bto\b)/i.test(prefix) &&
          Math.abs(value-rate.value-rise.value)>0.5 && Math.abs(value-rate.value*(1+rise.value/100))>0.5) {
        if (!series) series = {row:rate.row,readings:[rate.reading],last:rate}
        if (series.last===rate && series.readings.length<5) {
          series.readings.push(reading)
          series.last = next
        }
        warn(r,'核对增幅和统计口径（'+rate.value+'% → '+value+'%，口述提升 '+rise.value+'%）。',
          'Check the reported increase of '+rise.value+'% against '+rate.value+'% → '+value+'%.')
      }
      rate = next
      rise = null
    }
    for (const m of text.matchAll(/\d+\.\d+/g)) {
      const value = Number(m[0])
      const before = text.slice(0,m.index)
      const join = decimal?.row===r ? before.slice(decimal.end) : (decimal?.tail || '')+before
      if (decimal && value>0 && decimal.value>0 && r.seconds-decimal.seconds<=25 &&
          /一半|half/i.test(join) && join.length<48 && Math.abs(value*2-decimal.value)>decimal.value*0.01) {
        warn(r,'核对原始数值和单位。口述“一半”与 '+decimal.text+'、'+m[0]+' 不一致。',
          'Check the values and units. '+m[0]+' is not half of '+decimal.text+'.')
      }
      const end = m.index + m[0].length
      decimal = {row:r,seconds:r.seconds,text:m[0],value,end,tail:text.slice(end)}
    }
  }
  let trend
  if (series) {
    const metric = series.row.sentence.match(/准确率|成功率|正确率|通过率|合格率|召回率|\baccuracy\b/i)?.[0]
    const label = metric || (zh?'口述数值':'Reported figures')
    const text = label+' '+series.readings.join(' → ')+(zh?'，增幅待核对。' : '. Check the reported increases.')
    trend = {seconds:series.row.seconds,quote:series.row.stamp+' '+text}
    flagged.add(series.row.stamp)
  }
  return {checks:[...new Set(checks)],flagged,trend}
}


// 给端侧模型一组有编号的原话。长录音按全程分层取样，末段和数值优先，绝不从旧摘要再次摘要。
function evidence(source) {
  const rows = []
  for (const line of spokenLines(source)) {
    const stamp = line.match(cue)?.[1] || ''
    const text = line.replace(cue,'').trim()
    if (text.length<3 || minuteField(text)) continue
    for (let i=0;i<text.length;i+=160) rows.push({stamp,text:text.slice(i,i+160)})
  }
  if (rows.reduce((n,r)=>n+r.text.length+6,0)<=1700) return rows
  const selected = []
  const count = Math.min(12,rows.length)
  for (let i=0;i<count;i++) {
    const group = rows.slice(Math.floor(i*rows.length/count),Math.floor((i+1)*rows.length/count))
    const score = r=>2*Number(notable.test(r.text))+Number(number.test(r.text))
    const row = i===count-1 ? group.at(-1) : group.reduce((a,b)=>score(b)>score(a)?b:a)
    selected.push({...row,text:row.text.slice(0,130)})
  }
  return selected
}

export function summaryPrompt(source) {
  return evidence(source).map((r,i)=>(i+1)+'|'+r.text).join('\n')
}

const quantities = s=>numericText(s).replace(/％/g,'%').toLowerCase().match(/(?:\d+(?:\.\d+)?|[零〇一二三四五六七八九十百千万亿两]+(?=[年月天元刀秒倍次个牛克米毫万亿]))(?:\s*(?:%|个百分点|毫米|厘米|毫秒|千克|公斤|美元|万元|小时|分钟|[年月天元刀秒倍次个牛克米万亿]|(?:mm|cm|km|kg|mg|ms|hz|n|m|s|g)\b))?/g)?.map(v=>v.replace(/\s/g,'')) || []
const negative = /不(?!过|仅|但|单)|难以|難以|无|未|没|並非|无法|沒有|\b(?:no|not|never|cannot|without)\b|n't\b/i
const tentative = /可能|或许|预计|倾向|建议|待定|大约|接近|将近|(?<![上下])左右|[约近]\s*\d|\b(?:may|might|perhaps|approximately|recommend|suggest)\b/i
const commitment = /决定|决议|确定采用|已确认|负责|截止|必须|同意|\b(?:decided|agreed|approved|must|deadline|assigned)\b/i

// 手机与桌面都用原音片段核对数值、单位和判断，未经核对的输出不能成为任务。
export function supportedFinding(source,text) {
  const sourceText = source.toLowerCase()
  if (negative.test(sourceText)!==negative.test(text) || commitment.test(text) ||
      tentative.test(sourceText) && !tentative.test(text)) return false
  const values = quantities(sourceText)
  if (quantities(text).some(n=>!values.includes(n))) return false
  // 至少两个词或相邻汉字对能回到引用行。无法核实的行被丢弃，不插入空标题。
  const words = new Set(Array.from(text.toLowerCase().matchAll(/(?=([一-龥]{2}))|([a-z]{3,})/g),m=>m[1]||m[2]))
  if ([...words].filter(w=>sourceText.includes(w)).length<2) return false
  return true
}

// 模型只可提出短摘要。编号、时间、数字、负面判断和正文结构仍以原始材料为准。
export function localSummary(source, answer, language='zh') {
  const rows = evidence(source)
  const used = new Set(), result = []
  for (const line of answer.split(/\r?\n/)) {
    const m = line.trim().match(/^(\d{1,4})\s*\|\s*([^|#<>\[\]{}]{5,160})$/)
    if (!m) continue
    const index = Number(m[1])-1, row = rows[index], text = m[2].trim()
    if (!row || used.has(index) || result.length>=4 || /https?:\/\//i.test(text)) continue
    if (!supportedFinding(row.text,text)) continue
    used.add(index)
    result.push('- '+(row.stamp?row.stamp+' ':'')+text)
  }
  if (!result.length) return ''
  return '## '+(language==='zh'?'本机摘要 · 待核对':'On-device summary · verify')+'\n'+result.join('\n')
}
