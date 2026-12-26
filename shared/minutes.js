// Markdown 是唯一可编辑版本。页面、PDF 和任务状态都从本次稿件重建，原始转写只用于回听。
const infoKeys = {
  title: /^(?:会议主题|会议名称|主题|meeting title|subject)$/i,
  date: /^(?:会议时间|会议日期|录制时间|日期|meeting time|date|recorded)$/i,
  people: /^(?:参会人(?:员)?|出席人(?:员)?|与会者|attendees|participants)$/i,
  duration: /^(?:录音时长|会议时长|时长|duration)$/i,
}
export function minuteField(line) {
  const pair = line.match(/^([^:：]{1,18})[:：]\s*(.+)$/)
  if (!pair) return
  const name = Object.keys(infoKeys).find(k=>infoKeys[k].test(pair[1].trim()))
  if (name) return [name,pair[2].trim()]
}

const types = {
  info: /^(会议信息|会议概况|meeting details)$/i,
  summary: /^(总结|会议总结|摘要|重点|会议摘要|本机摘要.*|summary|key points|on-device summary.*)$/i,
  decision: /^(结论与决定|决策|结论|会议结论|decisions?)$/i,
  actions: /^(待办(?:事项)?|行动项|后续行动|action items|tasks|next steps)$/i,
  open: /^(待确认|遗留问题|未决问题|open questions)$/i,
  timeline: /^(时间线|时间轴|timeline)$/i,
  discussion: /^(讨论要点|议题|会议讨论|discussion)$/i,
}
const headingKind = text => Object.keys(types).find(k=>types[k].test(text))
export function isMinutes(markdown) {
  const titles = markdown.split(/\r?\n/).filter(line=>/^##? /.test(line)).map(line=>line.replace(/^##? /,'').trim())
  if (titles.some(t=>/^(?:概念与定义|例子与推导|复习问题|concepts|examples and derivations|review questions)$/i.test(t))) return false
  return titles.some(t=>/^(?:会议纪要|meeting minutes)$/i.test(t) || ['info','decision','discussion','actions','open'].includes(headingKind(t))) ||
    titles.some(t=>headingKind(t)==='summary') && titles.some(t=>headingKind(t)==='timeline')
}

// 混合单位、无标签数字或不完整比例不作图。保留原文便于核对。
function proportions(text) {
  const items = text.replace(/[。.]$/,'').split(/[,，、;；]\s*/)
  if (items.length < 2 || items.length > 6) return
  const data = []
  for (const item of items) {
    const m = item.match(/^([^\d%％,，:：]{1,22}?)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[%％]$/)
    if (!m || +m[2] > 100 || !m[1].trim()) return
    data.push({label:m[1].trim(),percent:+m[2]})
  }
  if (new Set(data.map(x=>x.label)).size !== data.length || Math.abs(data.reduce((sum,x)=>sum+x.percent,0)-100)>0.001) return
  return data
}

export function toggleMinuteTask(markdown, index) {
  const lines = markdown.split('\n')
  if (Number.isInteger(index) && lines[index]) {
    lines[index] = lines[index].replace(/^(\s*[-*+] \[)([ xX])\]/,(_,start,mark)=>start+(mark===' '?'x':' ')+']')
  }
  return lines.join('\n')
}

export function minuteReport(markdown, defaults={}) {
  const info = {...defaults}
  const sections = []
  let section, topic = '', structured = false
  for (const [line,raw] of markdown.split(/\r?\n/).entries()) {
    const cleaned = raw.trim().replace(/\*\*(.+?)\*\*/g,'$1')
    if (!cleaned) continue
    const head = cleaned.match(/^(#{1,4})\s+(.+)$/)
    if (head) {
      const kind = headingKind(head[2])
      if (head[1].length === 1 && !kind && !section) { info.title = head[2]; continue }
      if (head[1].length > 2 && section) { topic = head[2]; continue }
      if (kind) structured = true
      topic = ''
      section = {kind:kind || 'detail',title:head[2],rows:[]}
      sections.push(section)
      continue
    }
    const item = cleaned.replace(/^[-+*]\s+/,'')
    if (!section || section.kind === 'info') {
      const field = minuteField(item)
      if (field) { info[field[0]] = field[1]; continue }
    }
    const check = raw.match(/^\s*[-*+] \[([ xX])\]\s*/)
    const value = check ? item.replace(/^\[[ xX]\]\s*/,'') : item
    const stamp = value.match(/^\[((?:\d+:)?\d{1,2}:[0-5]\d)\]\s*/)
    const text = value.slice(stamp?.[0].length || 0)
    if (!section) {
      section = {kind:'summary',title:'',rows:[]}
      sections.push(section)
    }
    const row = {line,text,topic,stamp:stamp?.[1],depth:/^\s+[-*+]/.test(raw)?1:0}
    if (check) row.done = check[1]!==' '
    const pair = text.match(/^([^:：\d。！？]{2,24})[：:]\s*(.+)$/)
    if (pair && !pair[2].startsWith('//')) { row.label=pair[1]; row.value=pair[2] }
    if (check) row.owner = text.match(/^([^\s，。！？：:]{2,8})(?=负责|負責)/)?.[1]
    row.chart = proportions(text) || (pair && proportions(pair[2]))
    section.rows.push(row)
  }
  const visible = sections.filter(s=>s.rows.length)
  const tasks = visible.flatMap(s=>s.rows.filter(r=>r.done!==undefined))
  return {info,sections:visible,tasks,structured}
}
