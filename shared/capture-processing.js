import { minuteField } from './minutes.js'
import { spokenLines, spokenDiscussion } from './spoken-minutes.js'

// 没有模型或无法联网时仍可从原始行生成可校对的文稿。绝不把 OCR 内容直接当成 TeX 命令。
const escapes = { '\\':'\\textbackslash{}', '~':'\\textasciitilde{}', '^':'\\textasciicircum{}' }
const escapeTex = s => s.replace(/[\\#$%&_{}~^]/g, c => escapes[c] || '\\' + c)
const symbols = {
  'α':'alpha','β':'beta','γ':'gamma','δ':'delta','ε':'epsilon','θ':'theta','λ':'lambda','μ':'mu','σ':'sigma',
  'τ':'tau','φ':'phi','ω':'omega','ρ':'rho','π':'pi','η':'eta','ν':'nu','χ':'chi','ψ':'psi','ξ':'xi','κ':'kappa',
  'Δ':'Delta','Γ':'Gamma','Ω':'Omega','Σ':'Sigma','Θ':'Theta','Φ':'Phi','Λ':'Lambda','Π':'Pi',
  '×':'times','÷':'div','·':'cdot','≤':'leq','≥':'geq','≠':'neq','≈':'approx','±':'pm','∞':'infty','∂':'partial',
  '∇':'nabla','∈':'in','→':'to','⇒':'Rightarrow','∀':'forall','∃':'exists','∫':'int','∑':'sum','∏':'prod',
}
const superscript = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ', subscript = '₀₁₂₃₄₅₆₇₈₉₊₋ₙᵢ'
const script = (value, alphabet) => [...value].map(c => '0123456789+-ni'[alphabet.indexOf(c)]).join('')
const commands = new Set([...Object.values(symbols), ...('frac dfrac tfrac sqrt sin cos tan exp log ln lim max min det left right big Big ' +
  'le ge ne equiv propto approx infty sin cos cot arcsin arccos arctan sum prod int iint oint vec hat bar tilde dot ddot mathrm ' +
  'mathbf mathit mathcal mathbb boldsymbol overline underline langle rangle lvert rvert lVert rVert mid vert Vert ldots cdots ' +
  'ldotp circ otimes oplus subset subseteq supset cup cap notin emptyset mapsto rightarrow leftrightarrow leqslant geqslant ' +
  'varphi varepsilon zeta upsilon omega nu pi Psi Xi Upsilon quad qquad bigl bigr partial nabla pm mp').split(' ')])

// 只接收单条数学表达式。文字、宏定义、环境和文件操作全部留在普通文本中。
export function mathTex(raw) {
  let value = raw.trim().replace(/^\\\[|\\\]$/g,'').replace(/^\${1,2}|\${1,2}$/g,'').trim()
  if (!value || value.length > 1400 || /[\r\n]|\\[^a-zA-Z,;! ]|\^\^/.test(value)) return null
  value = value.replace(/[−–]/g,'-').replace(/＝/g,'=').replace(/＋/g,'+')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ]+/gu, s => '^{'+script(s,superscript)+'}')
    .replace(/[₀₁₂₃₄₅₆₇₈₉₊₋ₙᵢ]+/gu, s => '_{'+script(s,subscript)+'}')
    .replace(/√\s*(?:\(([^()]+)\)|([a-zA-Z0-9]))/g, (_,a,b) => '\\sqrt{'+(a||b)+'}')
    .replace(/(^|[^\\A-Za-z])sqrt\(([^()]+)\)/g,'$1\\sqrt{$2}')
    .replace(/(^|[^\\A-Za-z])(sin|cos|tan|ln|log|exp|lim)\b/g,'$1\\$2')
    .replace(/([_^])([+-]?\d+)/g,'$1{$2}')
    .replace(/(^|[=+<>\s-])(\d+|[a-zA-Z]|\([^()]+\))\s*\/\s*(\d+|[a-zA-Z]|\([^()]+\))(?=$|[\s,+=)\-])/g,
      (_,prefix,a,b) => prefix+'\\frac{'+a.replace(/^\((.*)\)$/,'$1')+'}{'+b.replace(/^\((.*)\)$/,'$1')+'}')
  value = [...value].map(c => symbols[c] ? '\\'+symbols[c]+' ' : c).join('').trim()
  if (/[^a-zA-Z0-9\\{}()[\]+\-.,!:;='|/*<>^_ ]/.test(value) || /\\$|[_^]\s*(?:[_^}]|$)|(?:^|{)\s*[_^]/.test(value)) return null
  if ([...value.matchAll(/\\([a-zA-Z]+)/g)].some(m => !commands.has(m[1]))) return null
  let depth = 0
  for (const c of value) {
    if (c === '{' && ++depth > 24) return null
    if (c === '}' && --depth < 0) return null
  }
  if (depth !== 0 || (value.match(/\\left\b/g)||[]).length !== (value.match(/\\right\b/g)||[]).length) return null
  return value
}

const looksLikeMath = s => /[=＝≈≤≥≠∫∑√∞⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉^]|[a-zA-Zα-ω]_(?:\d|[ijkn]\b|{)|\\(?:frac|sqrt|sum|int)\b|\d\s*\/\s*\d/.test(s)
const formulaLine = s => looksLikeMath(s) && !/^\d+\/\d+\/\d+$/.test(s) && !/https?:|www\.|[一-龥]|(?:^|[^a-zA-Z])(?!sqrt\b|frac\b|dfrac\b|tfrac\b|left\b|right\b)[A-Za-z]{4,}/.test(s.replace(/\\[A-Za-z]+/g,''))
// 仅提取正文中边界清晰的表达式，不把整句话当作等式，也不把路径和日期当作分数。
const inline = /(\$[^$\n]+\$|\\\(.+?\\\)|(?<![A-Za-z0-9_/])(?:[a-zA-Zα-ωΑ-Ω0-9√⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉_^()]+(?:\s*[-+−=＝×÷≤≥≈≠/]\s*[a-zA-Zα-ωΑ-Ω0-9√⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉_^()]+)*)(?![A-Za-z0-9_/]))/gu
function inlineText(s, add) {
  return s.replaceAll('\u0000','').split(inline).map((chunk,i) => {
    if (!(i%2)) return escapeTex(chunk)
    const explicit = chunk.startsWith('$') || chunk.startsWith('\\(')
    if (!explicit && ((!looksLikeMath(chunk) && !/[α-ωΑ-Ω]/.test(chunk)) || /[A-Za-z]{4,}|\/.*\//.test(chunk))) return escapeTex(chunk)
    const math = mathTex(!explicit ? chunk : chunk.startsWith('$') ? chunk.slice(1,-1) : chunk.slice(2,-2))
    if (!math) return escapeTex(chunk)
    add()
    return '\\('+math+'\\)'
  }).join('')
}

// OCR 会把分子、分母、上标拆成独立行。仅当几何位置和内容都匹配时才重组，保留原行号。
function layoutLines(lines, rules) {
  const rows = lines.map((line,i)=>({...line,index:i+1}))
  if (!rows.some(row=>row.box) || rows.length>500) return rows
  const pieces = rows.filter(r=>r.box && r.text.length<=80 && mathTex(r.text) && !/[a-zA-Z]{5,}/.test(r.text))
  const combined = new Set()
  const near = (a,b) => b.x-a.x-(a.w+b.w)/2
  for (const [x,y,w] of rules) {
    const center = x+w/2
    const aligned = pieces.filter(({box:b,index}) => !combined.has(index) && Math.abs(b.x-center)<w*.18 &&
      b.w<=w*1.16 && b.w>=w*.23 && Math.abs(b.y-y)>.46*b.h && Math.abs(b.y-y)<1.7*b.h)
    const above = aligned.filter(r=>r.box.y<y)
    const below = aligned.filter(r=>r.box.y>y)
    if (above.length!==1 || below.length!==1) continue
    const num = above[0], den = below[0]
    const prefix = pieces.find(r=>!combined.has(r.index) && /[=＝≈≤≥]$/.test(r.text.trim()) &&
      Math.abs(r.box.y-y)<.6*r.box.h && Math.abs(x-r.box.x-r.box.w/2)<1.3*r.box.h)
    const target = prefix || num
    const fraction = (prefix?.text || '')+'\\frac{'+num.text+'}{'+den.text+'}'
    if (!mathTex(fraction)) continue
    target.layout = fraction
    target.confidence = Math.min(...[num,den,target].map(r=>r.confidence ?? 1))
    if (prefix) combined.add(num.index)
    combined.add(den.index)
  }
  for (const tail of pieces) {
    if (combined.has(tail.index) || !/^(?:\d{1,3}|[ijkn])$/.test(tail.text)) continue
    const b = tail.box
    const matches = pieces.filter(({box:a,text,index,layout}) =>
      !combined.has(index) && !layout && /[a-zA-Z0-9)]$/.test(text) && (looksLikeMath(text) || text.length===1) &&
      b.h < .85*a.h && b.h > .36*a.h && Math.abs(near(a,b))<.4*a.h &&
      Math.abs(b.y-a.y)>.32*a.h && Math.abs(b.y-a.y)<.95*a.h)
    if (matches.length!==1) continue
    const base = matches[0]
    base.layout = base.text+(b.y<base.box.y?'^':'_')+'{'+tail.text+'}'
    base.confidence = Math.min(base.confidence??1,tail.confidence??1)
    combined.add(tail.index)
  }
  return rows.filter(r=>!combined.has(r.index))
}

export function documentDraft(pages) {
  const review = []
  let count = 0, enhanced = 0, incomplete = false
  const sections = pages.map(({lines,rules=[]},p) => {
    const parts = ['% Page '+(p+1)]
    for (const line of layoutLines(lines,rules)) {
      const s = line.text.trim()
      if (!s) continue
      const model = line.formula && mathTex(line.formula)
      const formula = (line.layout && mathTex(line.layout)) || model || (formulaLine(s) && mathTex(s))
      // 文字置信度低只提示校对。仅缺页或公式无法解析时才建议桌面补处理。
      const missingMath = !formula && (line.formula || (formulaLine(s) && !s.includes('$')))
      if (missingMath) incomplete = true
      if (line.confidence < 0.65 || line.formula && !model || missingMath)
        review.push({page:p+1,line:line.index,text:s})
      if (formula) {
        count++
        if (model && !line.layout) enhanced++
        parts.push('\n\\[\n'+formula+'\n\\]\n')
      } else {
        const heading = s.match(/^(?:#{1,2}\s+|(?:第[一二三四五六七八九十\d]+[章节]|[1-9]\d{0,2}[.、])\s*)(.{1,68})$/)
        const value = inlineText(heading ? heading[1] : s,()=>count++)
        parts.push(heading ? '\n\\section*{'+value+'}\n' : value)
      }
    }
    if (parts.length === 1) {
      incomplete = true
      review.push({ page:p+1, line:0, text:'' })
    }
    return parts.join('\n')
  })
  const body = sections.join('\n\n\\newpage\n\n')
  const cjk = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/.test(body)
  const source = (cjk ? '% !TeX program = lualatex\n\\documentclass[UTF8,fontset=fandol]{ctexart}' : '\\documentclass{article}') +
    '\n\\usepackage{amsmath,amssymb}\n\\begin{document}\n'+body+'\n\\end{document}\n'
  return {source, count, enhanced, review, incomplete}
}

// 纪要只引用原文，不补全发言人、日期或承诺。每个时间段保留至少一句，方便回听长录音。
export function meetingDraft(text, style='meeting', language='zh') {
  const zh = language === 'zh', lecture = style === 'lecture'
  const labels = zh ? ['重点','结论与决定','待办','待确认','概念与定义','例子与推导','时间线','复习问题'] :
    ['Key points','Decisions','Action items','Open questions','Concepts','Examples and derivations','Timeline','Review questions']
  const groups = labels.map(()=>[])
  const timeline = new Map(), seen = new Set(), context = []
  const fields = new Map(), topics = new Map(), speech = []
  let topic = ''
  const remember = (name,quote)=>{
    if (!topics.has(name)) topics.set(name,[])
    topics.get(name).push(quote)
  }
  // Whisper 原始时间范围和手机逐字稿统一使用起始时间。
  text = text.replace(/([a-z,])\r?\n\[\d+:\d\d:\d\d\.\d+ --> \d+:\d\d:\d\d\.\d+\]\s+(?=[a-z])/g,'$1 ')
  text = text.replace(/^\s*\[(\d+:\d\d:\d\d)\.\d+ --> \d+:\d\d:\d\d\.\d+\]\s*/gm,'[$1] ')
  let stamp = '', seconds = 0
  const lines = lecture ? text.split(/\r?\n/) : spokenLines(text)
  for (const line of lines) {
    const match = line.match(/^\s*(\[(?:\d+:)?\d{1,2}:\d{2}\])\s*/)
    if (match) {
      stamp = match[1]
      seconds = stamp.slice(1,-1).split(':').reduce((a,b)=>a*60+Number(b),0)
    }
    const content = line.slice(match?.[0].length || 0).trim()
    if (!lecture) {
      const field = minuteField(content)
      if (field && !fields.has(field[0])) { fields.set(field[0],content); continue }
      const opening = content.match(/^(?:我们|今天|现在|这次|本次|大家|一起|来|主要|要|想|先|将)*(?:讨论|聊聊|探讨)(?:一下|一个)?关于(.{2,28}?)(?:的)?(?:一个)?(?:议题|话题|问题)[。！？]?$/)
      if (match && opening && !fields.has('title')) {
        fields.set('title',(zh?'会议主题：':'Subject: ')+opening[1])
        continue
      }
      // 只取发言中明确说出的议题名，避免给人名、时间或决定补充猜测。
      const agenda = content.match(/^(?:议题|讨论主题|接下来讨论|关于|topic\b|agenda item\b)\s*[:：]?\s*([^，,。！？!?:：]{2,36})[。:：，,]?$/i)
      if (agenda) { topic = agenda[1].trim(); continue }
    }
    for (const raw of content.split(/(?<=[。！？；!?])|(?<=\.)\s+|[,，]\s*(?=(?:我[们們])?[决決]定|下一步|[请請]|[一-龥]{1,6}[负負][责責]|\b(?:we (?:agreed|decided)|please|what|who|how|why)\b)/i)) {
      const sentence = raw.trim()
      const identity = topic + '\n' + sentence
      if (!sentence || seen.has(identity)) continue
      seen.add(identity)
      const quote = (stamp ? stamp+' ' : '') + sentence
      const framing = !lecture && /^(?:[，,\s呃嗯]|就是)*(?:首先|先|我们|下面|今天).{0,16}(?:讨论|考虑|看看|分析|解释|介绍).{0,6}(?:为什么|如何|怎么|是否)/.test(sentence)
      const question = !framing && /[?？]|待确认|待確認|尚未|是否|怎[么麼]|为什[么麼]|為什麼|有待|需要确认|还没决定|未決定|^(?:what|who|how|why)\b|\b(?:unresolved|open question|whether)\b/i.test(sentence)
      const action = /待[办辦]|下一步|[负負][责責]|跟[进進]|[记記]得|截止|之前完成|[请請].{0,24}(?:发|發|交|完成|检查|檢查|准备|準備)|需要.{0,18}(?:做|交|整理|完成)|\b(?:action items?|follow[- ]?up|todo|please (?:send|prepare|record|check|review|follow)|will|by (?:friday|monday|tomorrow))\b/i.test(sentence)
      const decision = /[决決]定|敲定|一致同意|确定采用|確定採用|结论是|結論是|最终选择|最終選擇|达成共识|達成共識|\b(?:decided|agreed|approved|conclusion)\b/i.test(sentence)
      const concept = /定[义義]|定理|称为|稱為|是指|原理|公式|概念|\b(?:theorem|defined|definition|refers to|principle)\b/i.test(sentence)
      const example = /[举舉]例|例如|比如|推[导導]|由此|[证證]明|假[设設]|\b(?:example|consider|proof|suppose|derive)\b/i.test(sentence)
      const key = /关键|關鍵|重[点點]|核心|总结|總結|主要|重要|结论|結論|\b(?:key|important|summary|main)\b/i.test(sentence)
      if (question) groups[lecture ? 7 : 3].push(quote)
      else if (lecture && (concept || example)) groups[concept ? 4 : 5].push(quote)
      else if (decision || action) {
        if (decision) groups[1].push(quote)
        if (action) groups[2].push(quote)
      } else if (!lecture && topic) remember(topic,quote)
      else if (!lecture && match) speech.push({stamp,seconds,sentence,quote,key})
      else if (key) groups[0].push(quote)
      else if (context.length < 4 || (!lecture && /^[^:：]{2,20}[:：]/.test(sentence))) context.push(quote)
      const bucket = stamp ? Math.floor(seconds / 300) : Math.floor((seen.size-1)/8)
      const rank = Number(key)*4 + Number(decision || concept)*2 + Number(action || example)
      if (!timeline.has(bucket) || timeline.get(bucket).rank < rank) timeline.set(bucket,{rank,quote})
    }
  }
  if (!seen.size) return ''
  groups[6] = [...timeline.keys()].sort((a,b)=>a-b).map(key=>timeline.get(key).quote)
  if (speech.length>=4 && !topics.size) {
    const report = spokenDiscussion(speech,zh)
    groups[0].push(...report.summary)
    groups[3].push(...report.checks)
    for (const [title,rows] of report.topics) for (const row of rows) remember(title,row)
    if (report.timeline.length>1) groups[6] = report.timeline
  } else for (const row of speech) (row.key ? groups[0] : context).push(row.quote)
  if (!groups[0].length) groups[0] = context
  else if (!lecture && context.length) for (const quote of context) remember(zh?'讨论背景':'Background',quote)
  const sections = []
  if (fields.size) sections.push('## '+(zh?'会议信息':'Meeting details')+'\n'+[...fields.values()].map(s=>'- '+s).join('\n'))
  const order = lecture ? [0,4,5,7,1,2,6] : [0,1,8,3,2,6]
  for (const i of order) {
    if (i === 8) {
      if (topics.size) sections.push('## '+(zh?'讨论要点':'Discussion')+'\n'+[...topics].map(([title,rows])=>
        '### '+title+'\n'+rows.map(s=>'- '+s).join('\n')).join('\n\n'))
    } else if (groups[i].length && (i!==6 || groups[i].length>1)) {
      sections.push('## '+labels[i]+'\n'+groups[i].map(s=> (i===2 ? '- [ ] ' : '- ')+s).join('\n'))
    }
  }
  return sections.join('\n\n')
}
