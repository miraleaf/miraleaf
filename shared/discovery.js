import { sourceNames, relatedTerms } from './subscription-sources.js'
import { deviceZone, suggestedTime, validZone } from './subscription-time.js'
export { arxivSchedule, nextRun } from './subscription-time.js'
import { fromText, itemKey, normalizeArxiv, normalizeUrl, webUrl } from './capture.js'

// A report can link to the same work at its abstract, PDF and several HTML figures.
export function collectSources(pages) {
  const found = new Map()
  function add(raw, page, label = '') {
    if (!raw || raw.length > 2000) return
    const original = webUrl(raw)
    if (/^https?:/i.test(raw)) {
      let url
      try { url = new URL(raw) } catch { return }
      if (url.username || url.password || !url.hostname.includes('.') || /\.(local|localhost)$/i.test(url.hostname)) return
      if (/(^|\.)arxiv\.org$/i.test(url.hostname)) {
        raw = normalizeArxiv(url.href) || normalizeArxiv(url.pathname.split('/').at(2) || '')
        if (!raw) return
      }
    } else if (!normalizeArxiv(raw) && !/^(?:doi:\s*)?10\.\d{4,9}\//i.test(raw)) return
    const item = fromText(raw)
    if (!item?.url) return
    const key = itemKey(item)
    if (!found.has(key)) found.set(key, { item, key, pages: [], label: '', section: '' })
    const row = found.get(key)
    if (original && original.includes('#') && page.number) {
      row.item.links ??= []
      if (row.item.links.length < 20 && !row.item.links.includes(original)) row.item.links.push(original)
    }
    if (page.number && !row.pages.includes(page.number)) row.pages.push(page.number)
    if (!row.label && label && !/^https?:/i.test(label)) row.label = label.slice(0, 160)
    if (!row.section && page.section) row.section = page.section
  }
  for (const page of pages) {
    for (const link of page.links ?? []) add(link.url, page, link.label)
    const pattern = /https?:\/\/[^\s<>"'，。！？；）】]+|(?:doi:\s*)?10\.\d{4,9}\/[^\s<>"'，。；）】]+|(?:arxiv\s*[:：]?\s*)?\b\d{4}\.\d{4,5}(?:v\d+)?\b/gi
    for (const line of (page.text ?? '').split('\n')) {
      const matches = [...line.matchAll(pattern)]
      for (const [match] of matches) {
        if (page.number && /^\d/.test(match) && !match.startsWith('10.')) continue
        const label = matches.length === 1 && !page.number ? line.replace(match, '').replace(/^[\s*#•-]+|[\s—:-]+$/g, '') : ''
        add(match.replace(/[.,;)\]]+$/, '').replace(/^arxiv：/i, 'arxiv:'), page, label)
      }
    }
  }
  return [...found.values()]
}

const topics = [
  [/survey|review\b|综述|调研/i, '综述与调研', 'Surveys'],
  [/dataset|benchmark|corpus|data collection|数据集|评测|采集/i, '数据与评测', 'Datasets & evaluation'],
  [/memory|retrieval|self.improv|记忆|检索|自改进/i, '记忆与检索', 'Memory & retrieval'],
  [/world model|dynamics|simulation|世界模型|动力学|仿真/i, '世界模型与仿真', 'World models & simulation'],
  [/sensor|sensing|gel[s]?ight|传感|感知/i, '传感与感知', 'Sensing'],
  [/representations?|embedding|表征|预训练/i, '表征学习', 'Representations'],
  [/manipulation|robot|grasp|control|操作|控制|抓取/i, '操作与控制', 'Manipulation & control'],
  [/touch|tactile|haptic|触觉/i, '触觉研究', 'Touch & haptics'],
  [/video|generation|diffusion|视频|生成/i, '生成模型', 'Generative models'],
  [/language model|llm\b|语言模型/i, '语言模型', 'Language models'],
]

export function folderFor({ item, section = '', label = '' }, mode, lang) {
  const zh = lang === 'zh'
  const source = item.venue || (item.ids?.arxiv ? 'arXiv' : item.ids?.doi ? 'DOI' : item.url ? new URL(item.url).hostname : '')
  if (mode === 'year') return item.date?.slice(0, 4) || (zh ? '年份待核对' : 'Year unknown')
  if (mode === 'section' && section) return section.slice(0, 80)
  if (mode === 'topic') {
    const match = topics.find(([re]) => re.test([item.title, label].join(' '))) ?? topics.find(([re]) => re.test(section))
    if (match) return match[zh ? 1 : 2]
    if (section) return section.slice(0, 80)
  }
  return source?.slice(0, 80) || (zh ? '待分类' : 'Unfiled')
}

// 只接受论文摘要里明确标记为本作代码的链接，拒绝背景中提到的框架。
export function projectRepo(row) {
  const text = row.item.abstract || ''
  const match = text.match(/(?:our (?:project|code|implementation)|(?:source )?code (?:is |and data are )?(?:available|released)|we (?:open.source|release) (?:our |the )?code|代码(?:已开源|见|地址))[^。\n]{0,65}?https:\/\/github\.com\/([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100})(?=$|[\s/),;。])/i)
  if (!match) return
  const name = match[2].replace(/\.+$/,'').replace(/\.git$/i,'')
  if (name && !name.startsWith('.')) return match[1]+'/'+name
}

export function articleAliases(item) {
  const repo = projectRepo({item})
  const title = item.title?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  return [item.ids?.arxiv && 'a:' + item.ids.arxiv, item.ids?.doi && 'd:' + item.ids.doi.toLowerCase(),
    item.ids?.pmid && 'p:' + item.ids.pmid, repo && 'r:' + repo.toLowerCase(), item.url && 'u:' + normalizeUrl(item.url), title?.length >= 12 && 't:' + title].filter(Boolean)
}

export const splitTerms = text => text.split(/[,，、;；\n]/).map(term => term.trim()).filter(Boolean)

export function subscriptionDraft(lang, timeZone = deviceZone(), now = Date.now()) {
  return { name: '', query: '', exclude: '', focus: '', days: 7, limit: 10, weekday: -2, timeZone, time: suggestedTime(timeZone,now),
    mode: 'auto', months: 3, extend: true,
    sources: ['arxiv', 'crossref'], enabled: true, ai: false, lang }
}

// Simple edits also work on a self-hosted server without a model.
export function editDraft(current, message) {
  const patch = {}
  const words = message.trim().replace(/：/g, ':').replace(/((?:周|星期)[一二三四五六日天])(?=[一二三四五六七八九十])/g,'$1 ').replace(/[零一二三四五六七八九十两]{1,3}(?=点|时|天|篇|条|个?月)/g, value => {
    const number = c => '零一二三四五六七八九'.indexOf(c)
    const [a,b] = value.replace('两','二').split('十')
    return b === undefined ? number(a) : (a ? number(a) : 1) * 10 + (b ? number(b) : 0)
  })
  const day = words.match(/(?:每?周|星期)([一二三四五六日天])|\b(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|nesday|rsday|urday)?\b/i)
  const zones = { 北京:'Asia/Shanghai',上海:'Asia/Shanghai',东京:'Asia/Tokyo',纽约:'America/New_York',
    美东:'America/New_York',洛杉矶:'America/Los_Angeles',美西:'America/Los_Angeles',伦敦:'Europe/London',巴黎:'Europe/Paris' }
  const city = words.match(/(北京|上海|东京|纽约|美东|美西|洛杉矶|伦敦|巴黎)时(?:间|区)/)?.[1]
  const zone = words.match(/\b(?:UTC(?![+\-])|[A-Z][A-Za-z_]+(?:\/[A-Za-z_0-9+\-]+)+)\b/)?.[0]
  if (city) patch.timeZone = zones[city]
  else if (zone && validZone(zone)) patch.timeZone = zone
  if (/工作日|周一(?:到|至|[-~])周?五|weekdays?|mon(?:day)?\s*(?:to|-)\s*fri(?:day)?/i.test(words)) patch.weekday = -2
  else if (day) patch.weekday = day[1] ? '日一二三四五六天'.indexOf(day[1]) % 7 : ['sun','mon','tue','wed','thu','fri','sat'].indexOf(day[2].toLowerCase())
  else if (/每天|每日|daily|every day/i.test(words)) patch.weekday = -1
  const clock = words.match(/(下午|晚上|上午|中午)?\s*(\d{1,2})(?::(\d{2})|[点时](半|\d{1,2})?分?)/)
  if (clock) {
    const hour = Number(clock[2]) + (/下午|晚上/.test(clock[1]) && +clock[2] < 12 ? 12 : 0)
    patch.time = String(hour).padStart(2,'0') + ':' + String(clock[3] ?? (clock[4] === '半' ? 30 : clock[4] || 0)).padStart(2,'0')
  }
  const days = words.match(/(\d+)\s*(?:天|days?)/i)
  const opening = words.match(/(?:首[期轮次]|第一[期轮次]|first (?:issue|run))[^，。；,;0-9]{0,16}(\d+)\s*(?:篇|条|papers?)/i)
  if (opening) patch.firstLimit = +opening[1]
  const count = words.replace(opening?.[0] || '', '').match(/(\d+)\s*(?:篇|条|papers?)|top\s*(\d+)/i)
  if (days) patch.days = +days[1]
  const months = words.match(/(\d+)\s*(?:个?月|months?)/i)
  if (/(?:近|过去|回顾|首期|最近)\s*(?:一|1)?年|past year|last year/i.test(words)) patch.months = 12
  else if (months) patch.months = +months[1]
  else if (/(?:初期|首期|起步|回顾|近|最近)\s*半年/.test(words)) patch.months = 6
  if (/不(?:要)?(?:再)?(?:扩展|延伸|扩大|扩至|扩到)|no extension/i.test(words)) patch.extend = false
  else if (/扩展|延伸|扩大|扩至|扩到|extend/i.test(words)) patch.extend = true
  if (/只(?:推|看|追|要)(?:送)?(?:近期|最近|近\s*\d+\s*天|新(?:论文|文献|文章|$)|最新)|仅(?:推|追)新|不(?:要)?补(?:推|旧)|recent only/i.test(words)) patch.mode = 'recent'
  else if (patch.months || patch.extend || /自适应|自动收敛|自动追新|逐步追新|允许补推|adaptive/i.test(words)) patch.mode = 'auto'
  if (/(?:成倍|翻倍|加倍|倍增|doubl(?:e|ing) the window)/i.test(words)) patch.doubleWindow = !/(?:不再|不要|取消|关闭|停止)(?:按需)?(?:成倍|翻倍|加倍|倍增)/.test(words)
  if (/(?:优先|尤其关注|重点关注)[^，,；。;]{0,6}(?:综述|survey)|(?:综述|survey)[^，,；。;]{0,7}(?:优先|尤其关注|重点关注)|surveys? first/i.test(words)) patch.surveyFirst = !/取消.{0,4}(?:综述|survey)/i.test(words)
  if (/外部\s*agent|external agent/i.test(words)) Object.assign(patch,{external:true,ai:false,semantic:false})
  if (count) patch.limit = +(count[1] || count[2])
  // 支持组合调整，保留模板中没有被提及的部分。
  const available = Object.keys(sourceNames)
  const clauses = words.replace(/只想(?:看|要)|仅关注|只关注/g,'只看').replace(/(?:清空|取消)排除(?:词)?/g,'clear exclusions')
    .split(/[,，。;；\n]|\s+(?:and|then)\s+(?=prefer|exclude|only|add|top)|(?=每周|每天|最多|排除|优先|只看|只用|只推|不要|每期|主题改|关键词改)/i)
  const add = (key,text) => [...new Set([...splitTerms(patch[key] ?? current[key] ?? ''),text])].join(', ')
  for (const part of clauses) {
    const line = part.trim().replace(/^(?:请帮我|请|帮我|我想要?|希望)\s*/,'')
    if (!line) continue
    const sources = available.filter(name => new RegExp('\\b' + name + '\\b','i').test(line))
    const remove = /^(?:去掉|排除|不要|移除|exclude |remove )/i.test(line)
    const append = /^(?:增加|加上|加入|同时|添加|新增|add |include )/i.test(line)
    if (sources.length && (remove || append || /只(?:看|用|搜|要)|only|来源|source/i.test(line))) {
      const previous = patch.sources ?? current.sources
      patch.sources = remove ? previous.filter(key => !sources.includes(key)) :
        append ? [...new Set([...previous,...sources])] : sources
      continue
    }
    const check = line.match(/^(开启|打开|启用|关闭|停用|不再|不要|取消|enable |disable )(?:核验|核对|检查|提取)?\s*(论文指标引文|论文证据|指标引文|负责人(?:和履历|履历)?|公司官网|会议录用(?:状态)?|代码仓库|项目仓库|facts|people|company|venue|repository)(?:核验|核对)?$/i)
    if (check && current.research) {
      const name = check[2].toLowerCase()
      const key = /论文|引文/.test(name) ? 'facts' : name.startsWith('负责人') ? 'people' : name==='公司官网' ? 'company' :
        name.startsWith('会议') ? 'venue' : name.endsWith('仓库') ? 'repository' : name
      patch.checks = {...current.checks,...patch.checks,[key]:/开启|打开|启用|enable/i.test(check[1])}
      continue
    }
    if (/clear exclusions/i.test(line)) { patch.exclude = ''; continue }
    if (/不限类型|取消限定|clear required/i.test(line)) { patch.must = ''; continue }
    if (/清空偏好|clear preferences/i.test(line)) { patch.prefer = ''; continue }
    if (/^不要(?:再)?(?:补推|补旧|扩展|延伸|扩大|扩至|扩到)/.test(line)) continue
    const exclude = line.match(/^(?:排除|不要|去掉|exclude\s+)\s*[: ]?(.+)/i)
    if (exclude) { patch.exclude = add('exclude',exclude[1].trim()); continue }
    const only = line.match(/^(?:只看|只推送?|只收录|限定为?|仅看|仅限|only\s+)\s*[: ]?(.+)/i)
    const prefer = line.match(/^(?:优先|重点|关注|prefer\s+)(?:推荐|关注|看|考虑|收录)?\s*[: ]?(.+)/i)
    if (only || prefer) {
      const term = (only || prefer)[1].trim().replace(/^关于/,'').replace(/(?:的论文|的文献|的文章)$/,'').trim()
      if (!term || /^(?:近期|最近|新论文|新文献|新文章|新$|最新|近\s*\d|工作日|\d+\s*(?:篇|条|papers?)|recent\b)/i.test(term)) continue
      patch[only ? 'must' : 'prefer'] = term
      continue
    }
    const query = line.match(/^(?:订阅|(?:主题|关键词|方向|检索词)(?:换成|改为|改成)?|改成|改为|换成|追踪|跟踪|follow\s+|track\s+|subscribe to\s+|(?:增加|加入|添加|新增|加上)(?:关键词)?|add\s+)\s*[: ]?(.+)/i)
    if (query && !/^(?:星期|工作日|每周|每天|每日|\d{1,2}:)/.test(query[1])) {
      const term = query[1].trim()
      const text = relatedTerms(term).filter(t => /[a-z]/i.test(t)).slice(0,3).join(', ') || term
      patch.query = append ? add('query',text) : text
      if (!append) patch.name = term.slice(0,80)
    }
  }
  if (!current.query && !patch.query) {
    const topic = clauses.map(v => v.trim()).find(v => v && !/^(?:[0-9]|(?:改成)?(?:每周|周[一二三四五六日天]|每天|工作日|最近|首期|每期|最多|只用|只看|优先|排除|不要)|only |prefer |exclude |top |weekdays?|daily|every )/i.test(v))
    if (topic) {
      const name = topic.replace(/^(?:i(?:'d like| want) to )?(?:follow |track |subscribe to )?(?:research on |papers (?:about|on) )/i,'').replace(/^(?:请|麻烦)?(?:帮我)?(?:我想要?|我要|我希望|给我|想要?)?(?:关注|看|订阅|了解|追踪|跟踪|推送)?\s*/,'')
        .replace(/\s*(?:(?:方面|相关|方向)?的?(?:内容|研究进展|文献|论文|文章|最新进展)|相关的?)$/,'').trim()
      if (name && name.length <= 150 && !/https?:\/\/|@|(?:密钥|密码|api[_ -]?key)/i.test(name)) {
        patch.name = name.slice(0,80)
        patch.query = relatedTerms(name).filter(t => /[a-z]/i.test(t)).slice(0,4).join(', ') || name
      }
    }
  }
  return patch
}
