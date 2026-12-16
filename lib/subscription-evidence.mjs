import { relatedTerms } from '../shared/subscription-sources.js'
import { splitTerms } from '../shared/discovery.js'

// 只标识题名、摘要与来源元数据里能找到的词。命中“随机化”不能证明研究质量。
const evidence = {
  text: [
    /close reading|critique|argument|interpretation|counterexample|thought experiment|comparative|textual analysis|细读|论证|批评|比较|反例|阐释/i,
    /archiv\w*|edition|manuscript|catalog\w*|collection|corpus|corpora|oral histor\w*|primary source|memoir|recordings?|scores?\b|档案|史料|文献|原典|版本|馆藏|语料|口述史/i],
  law: [
    /comparative|doctrinal|case stud\w+|legal analysis|interpretation|jurisdiction|比较法|法解释|法域|案例分析/i,
    /case law|judg[e]?ment|court|statute|legislation|treaty|constitution\w*|regulation|判决|法院|法规|立法|条约|宪法/i],
  social: [
    /longitudinal|ethnograph\w+|content analysis|quasi[- ]experimental|randomi[sz]ed|mixed methods|qualitative|replication|preregister\w*|追踪|民族志|内容分析|准实验|预注册|随机分组/i,
    /interviews?|surveys?|questionnaires?|participants?|students?|fieldwork|administrative data|sample of|coding scheme|访谈|调查|问卷|样本|田野|量表/i],
  empirical: [
    /difference[s]?[- ]in[- ]difference[s]?|instrumental variable|discontinuity|natural experiment|fixed effects|event stud\w+|synthetic control|structural model|identification|双重差分|工具变量|断点回归|固定效应|事件研究|自然实验/i,
    /panel data|microdata|survey\w*|administrative (?:records|data)|census|longitudinal|out.of.sample|robustness|面板数据|微观数据|调查|行政记录|样本外|稳健性/i],
  formal: [
    /theorem|proof|prove[ds]?|conjecture|lemma|inequality|optimality|deriv(?:e|ation)|定理|证明|猜想|引理|最优性/i,
    /assumption|counterexample|converg\w*|bounds?\b|simulation|benchmark|uncertaint\w*|finite sample|假设|反例|收敛|误差|模拟|有限样本/i],
  field: [
    /observation\w*|surveys?|monitoring|sampling|field (?:stud\w+|trial|experiment)|ground truth|validation|calibration|测年|调查|观测|监测|采样|田间|验证|校准/i,
    /data ?sets?|catalog\w*|satellite|time series|spatial resolution|sample sites?|specimens?|inventory|station[s]?\b|样地|数据集|时间序列|分辨率|卫星|站点/i],
  lab: [
    /characteri[sz]\w+|spectroscop\w+|microscopy|simulation|measurement|controlled|experimental|validation|表征|光谱|测量|对照|仿真|验证/i,
    /specimens?|samples?|replicat\w+|uncertaint\w+|error bars?|data ?sets?|test conditions|measured|试样|样本|重复|误差|数据集|实测/i],
  clinical: [
    /randomi[sz]ed|placebo|controlled trial|systematic review|meta.analysis|cohort|case.control|cross.sectional|随机|对照试验|系统综述|队列|病例对照/i,
    /end ?points?|outcomes?|confidence intervals?|follow.up|adverse events?|sensitivity|specificity|risk ratio|patients?|participants?|结局|随访|置信区间|不良事件|灵敏度|患者/i],
}
const materialTerms = { article:'journal article', conference:'conference paper', chapter:'book chapter' }
const norm = text => text.toLowerCase().replace(/[\s‐‑–—-]+/g,' ')
export function filterEvidence(config,row) {
  const { item, material, subjects, access } = row
  const category = material || item.type
  const body = [item.title,item.abstract,...(subjects ?? []),materialTerms[category] || category,access ? 'open access' : ''].filter(Boolean).join('\n')
  const text = norm(body)
  const hit = terms => splitTerms(terms || '').flatMap(relatedTerms).find(t => {
    const word = norm(t)
    if (/^[a-z]{1,4}$/.test(word)) return new RegExp('\\b' + word + '\\b').test(text)
    return text.includes(word)
  })
  if ((splitTerms(config.must || '').length && !hit(config.must)) || hit(config.exclude)) return null
  const profile = config.profile
  const signals = evidence[profile]?.map(pattern => body.match(pattern)?.[0] || '')
  return { preferred:hit(config.prefer), evidence:signals }
}
