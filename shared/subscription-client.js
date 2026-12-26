// 两端共用的订阅交互规则。只处理数据，网络、弹窗和页面跳转由各客户端负责。
import { subscriptionDraft, nextRun } from './discovery.js'
import { sourceNames } from './subscription-sources.js'
import { editions } from './subscription-editions.js'
import { validZone } from './subscription-time.js'
import { checkKeys, moduleEnabled, subscriptionCost, publicSubscriptionCharge } from './subscription-cost.js'

import { inboxDefaults, inboxPath, readBatches } from './subscription-inbox.js'

// 截断对话时保留完整的 Unicode 字符，避免移动端解码半个代理对。
const clip = (text, limit) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
export function planRequest(current, message, turns) {
  const history = turns.slice(-6).map(({ message, reply }) => ({
    message: clip(message, 2000), reply: clip(reply, 1500),
  }))
  return { conversation: true, current, message: message.trim(), history }
}

export function canConfirm(form, { message = '', question, hasAi, existingSemantic } = {}) {
  return !!(!question && !message.trim() && form.name?.trim() && form.query?.trim() && form.sources?.length &&
    (hasAi || !form.semantic || existingSemantic) &&
    (!form.external || (form.sources.includes('arxiv') && !form.ai && !form.semantic)))
}

export function articleChange(result) {
  return result.item ? { saved: result.item.id, collection: result.item.collectionId, seen: true } : result
}

export function savePlanRequest(id, form, updated) {
  const body = id && updated != null ? { ...form, baseUpdated: updated } : form
  return { body, method: id ? 'PUT' : 'POST', path: '/api/subscriptions' + (id ? '/' + id : ''), runNow: !id }
}

// 同一套评分维度用于桌面详情和手机展开视图。历史简报可能只有总分。
const scoreLabels = {
  subSemanticScores:['意图吻合,具体贡献,证据支持,来源与摘要,新鲜度,开放入口','Fit,Contribution,Support,Metadata,Recency,Access'],
  subFieldScores:['主题相关,方法或论证,材料或验证,来源与摘要,新鲜度,开放入口','Relevance,Method,Materials,Metadata,Recency,Open access'],
  subScreenScores: ['题意线索,实证线索,数据或综述,迁移线索,材料入口,首发时效','Topic,Evaluation,Resource,Transfer,Links,Recency'],
  subResearchScores: ['问题契合,证据强度,增量贡献,迁移价值,可复核性,首发时效','Relevance,Evidence,Contribution,Transfer,Traceability,Recency'],
  subValueScores: ['主题相关,实验线索,数据与基准,来源与摘要,新鲜度,开放入口', 'Relevance,Evaluation,Data,Metadata,Recency,Open links'],
  subScores: ['主题相关,团队影响,社区热度,出处与证据,新鲜度,开放复现', 'Relevance,Team impact,Community,Venue & evidence,Freshness,Openness'],
}

export function articleScore(article) {
  const rated = article.rubric === 'research-v1'
  const screened = article.rubric === 'screen-v1'
  const audit=article.audit || article.scoreProfile==='audit'
  const signals=article.signals || article.hasSignals
  const max = rated || screened ? [25,25,15,15,15,5] : audit ? [25,20,20,15,10,10] : signals ? [25,15,10,15,25,10] : [25,20,20,15,10,10]
  const scoring = rated ? ['subResearchScores','subResearchProfile','subResearchRules'] :
    screened ? ['subScreenScores','subValueProfile','subScreenRules'] :
    audit ? ['subScores','subProfile','subScoreAudit'] :
    article.judgment || article.scoreProfile==='judgment' ? ['subSemanticScores','subValueProfile','subSemanticRules'] :
    article.evidence || article.scoreProfile==='evidence' ? ['subFieldScores','subValueProfile','subFieldRules'] :
    signals ? ['subValueScores','subValueProfile','subValueRules'] :
    ['subScores','subProfile','subRules']
  const [zh, en] = scoreLabels[scoring[0]].map(names => names.split(','))
  const scores = article.scores
  const metrics = !scores?.length ? [] : max.map((limit, i) => ({
    name: { zh: zh[i], en: en[i] }, value: scores[i] ?? null, limit,
  }))
  return { screened, profile: scoring[1], rules: scoring[2], metrics }
}

export function articlePresentation(article) {
  const { item, figure, figureChecked, version, material, reading, judgment } = article
  const ids = item.ids ?? {}
  const canFind = !!(ids.arxiv && version || ids.pmcid || ids.pmid ||
    ids.doi && !['dataset', 'book', 'chapter', 'dissertation'].includes(material))
  const authors = item.authors ?? []
  return {
    metrics: articleScore(article).metrics,
    canFind, withImage: !!figure || (!figureChecked && canFind),
    links: editions(article), reason: judgment?.reason || reading?.reason,
    venue: item.venue || sourceNames[article.source] || article.source,
    institutions: (article.institutions ?? []).join(' · '),
    authors: authors.slice(0, 4).join(', ') + (authors.length > 4 ? ' +' + (authors.length - 4) : ''),
  }
}

export function planOverview(form, now, weight, existing, rate = 1) {
  const cost = subscriptionCost(form, now, weight)
  const tokens = existing ? cost.delta.total : cost.first.total
  return { next: nextRun(form, now), sources: form.sources.map(id => sourceNames[id] || id),
    tokens: rate < 1 ? tokens.map(cost => publicSubscriptionCharge(cost, rate)) : tokens }
}

// JavaScriptCore 通过 JSON 使用这些纯函数。批量计算，列表滚动期间无需再次跨语言调用。
export const subscriptionClient = {
  draft: (lang, zone, now) => subscriptionDraft(lang, validZone(zone) ? zone : 'UTC', now),
  sources: () => Object.entries(sourceNames), articleChange, planRequest, canConfirm, savePlanRequest,
  inboxPath: options => inboxPath({ ...options, timeZone: validZone(options.timeZone) ? options.timeZone : 'UTC' }),
  planOverview, readBatches, defaults: () => inboxDefaults,
  researchChecks: form => checkKeys.map(key => ({ key, enabled: moduleEnabled(form, key) })),
  page: (page, feed) => page.articles.map(a => ({ ...a, feed: a.feed || feed, presentation: articlePresentation(a) })),
}
