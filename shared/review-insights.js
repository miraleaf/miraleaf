/**
 * Review insights: what reviewers of comparable papers praised and criticised,
 * split by accepted / rejected, and how this paper's own abstract compares.
 * Pure text statistics — correlations in a small public sample, not rules.
 */

const pattern = source => new RegExp(source, 'i')

export const weaknessTopics = [
  ['clarity', '表述不清 / 难读', 'Clarity & writing', pattern('unclear|not clear|hard to (follow|read|understand)|difficult to (follow|read|understand)|confus|lack(s|ing)? (of )?clarity|poorly (written|organi[sz]ed)|typos?|grammar|notation|not well[- ](written|organi[sz]ed|explained)|vague|ambiguous')],
  ['overclaim', '结论超出证据', 'Claims beyond the evidence', pattern('over-?claim|over-?stat|exaggerat|misleading|not (well[- ])?(supported|justified|substantiated)|unsupported|unsubstantiated|claims? (is|are|seems?) (too strong|not)|too strong|lack(s|ing)? (of )?evidence')],
  ['novelty', '新意不足', 'Limited novelty', pattern('novelty|incremental|not (very |particularly )?novel|limited (technical )?contribution|marginal contribution|similar to (prior|previous|existing)|straightforward (combination|extension)|well[- ]known')],
  ['baselines', '缺少基线 / 对比', 'Missing baselines or comparisons', pattern('baselines?|comparisons? (with|to|against)|compare(d)? (with|against|to)|missing comparison|not compared|stronger (methods|models)|state[- ]of[- ]the[- ]art (methods|baselines)')],
  ['scope', '实验范围有限', 'Narrow evaluation', pattern('limited (evaluation|experiments?|scope|number)|more (datasets|experiments|benchmarks|tasks|models)|small[- ]scale|only (evaluated|tested|considers?|one|a single|a few)|generali[sz]|toy|synthetic only|single (dataset|benchmark|domain)')],
  ['analysis', '缺少消融 / 分析', 'Missing ablations or analysis', pattern('ablation|lack(s|ing)? (of )?(analysis|insight|explanation)|why (it|this|the method) works|deeper analysis|failure (cases|modes)|error analysis|qualitative')],
  ['rigor', '统计严谨性', 'Statistical rigor', pattern('statistical(ly)? significan|significance test|variance|standard deviation|error bars?|random seeds?|confidence intervals?|multiple runs|cherry[- ]pick')],
  ['repro', '可复现性 / 细节', 'Reproducibility & details', pattern('reproduc|implementation details?|hyper-?parameters?|code (is|was) not|no code|release|details (are|is) missing|missing details|insufficient detail')],
  ['motivation', '动机 / 意义不明', 'Motivation & significance', pattern('motivation|not (clear|convincing|obvious) why|practical (relevance|value|use|impact)|real[- ]world|significance of|why (is|would|should) (this|it)')],
  ['related', '相关工作不足', 'Related work', pattern('related works?|prior works?|literature|missing (citations?|references?)|not (cited|discussed|mentioned)|position(ed|ing)')],
  ['soundness', '方法 / 理论问题', 'Soundness', pattern('theoretical|proof|assumptions?|unsound|flaw|incorrect|not (rigorous|sound)|ill[- ]defined|circular|leak(age)?|confound|bias(ed)?')],
  ['limitations', '未讨论局限', 'Limitations not discussed', pattern('limitations? (are|is|section)? ?(not|missing|lacking|should)|(no|without|lack of) (discussion of )?limitations|does not discuss')],
  ['cost', '成本 / 效率', 'Cost & efficiency', pattern('computational(ly)? (cost|expensive|overhead)|expensive|scalab|efficien|latency|runtime|api cost')],
]

export const strengthTopics = [
  ['clarity', '写作清晰', 'Clear writing', pattern('well[- ]written|clear(ly)? (written|presented|explained|structured)|easy to (follow|read|understand)|well[- ](organi[sz]ed|structured|presented)|clarity')],
  ['novelty', '有新意', 'Novelty', pattern('novel|original|new (perspective|approach|method|idea|benchmark|dataset)|innovative|first (to|work)|interesting idea')],
  ['results', '结果强', 'Strong results', pattern('strong (results|empirical|performance)|outperform|significant(ly)? (improve|better|gain)|state[- ]of[- ]the[- ]art|impressive|convincing results|consistent (gains|improvements)')],
  ['thorough', '实验充分', 'Thorough experiments', pattern('extensive|comprehensive|thorough|ablation|wide range|many (datasets|benchmarks|baselines|models)|rigorous')],
  ['problem', '问题重要 / 动机好', 'Important problem', pattern('important|timely|relevant|well[- ]motivated|significant problem|practical(ly)?|useful|valuable|impact')],
  ['repro', '可复现 / 开源', 'Reproducible', pattern('reproducib|code (is|will be|has been) (available|released|provided)|open[- ]sourc|released|implementation details')],
  ['analysis', '分析深入', 'Insightful analysis', pattern('insight|analysis|in[- ]depth|well[- ]analy[sz]ed|interesting (findings|observations)|case stud')],
  ['simple', '方法简洁', 'Simple & general', pattern('simple|elegant|general(i[sz]able)?|easy to (implement|adopt|use)|plug[- ]and[- ]play|lightweight')],
]

const HEDGES = /\b(may|might|could|possibly|perhaps|suggests?|appears?|seems?|likely|potentially|we believe|we hypothesi[sz]e|to some extent|partially)\b/gi
const BOOSTERS = /\b(novel|state[- ]of[- ]the[- ]art|sota|significant(ly)?|substantial(ly)?|dramatic(ally)?|remarkabl[ey]|superior|outperforms?|first|unprecedented|groundbreaking|extensive|comprehensive|strong(ly)?|consistently)\b/gi
const count = (text, regex) => (text.match(regex) ?? []).length

/** Phrasing features of an abstract (rates are per 100 words). */
export function abstractFeatures(text, title = '') {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  const words = clean ? clean.split(' ').length : 0
  const sentences = clean.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(Boolean)
  const per100 = value => words ? +(value * 100 / words).toFixed(2) : 0
  const first = sentences[0] ?? ''
  return {
    words,
    sentences: sentences.length,
    sentenceLength: sentences.length ? +(words / sentences.length).toFixed(1) : 0,
    numbers: count(clean, /(?<![\w.])\d+(\.\d+)?\s?(%|x|×|points?|pp)?(?![\w.])/g),
    hedges: per100(count(clean, HEDGES)),
    boosters: per100(count(clean, BOOSTERS)),
    contribution: /\b(we|this (paper|work)) (propose|introduce|present|develop|show|demonstrate|find|study|investigate|identify)/i.test(clean) ? 1 : 0,
    methodFirst: /\b(we|this (paper|work))\b/i.test(first) ? 1 : 0,
    limitation: /\b(limitation|however|although|while|despite|fails? to|does not|cannot|only (when|if|for))\b/i.test(clean) ? 1 : 0,
    release: /\b(code|data(set)?|benchmark|models?) (is|are|will be|and \w+ (is|are))? ?(publicly )?(available|released|open[- ]sourced)|github\.com|https?:\/\//i.test(clean) ? 1 : 0,
    titleWords: title.trim() ? title.trim().split(/\s+/).length : 0,
    titleColon: /[:—-]\s/.test(title) ? 1 : 0,
  }
}

export const featureLabels = {
  words: ['摘要词数', 'Abstract length (words)'],
  sentenceLength: ['平均句长（词）', 'Words per sentence'],
  numbers: ['摘要中的量化结果（个）', 'Quantified results in the abstract'],
  hedges: ['保留性措辞 / 100 词', 'Hedges per 100 words'],
  boosters: ['强调性措辞 / 100 词', 'Boosters per 100 words'],
  contribution: ['明确的贡献句（we propose…）', 'Explicit contribution sentence'],
  methodFirst: ['首句直接讲本文工作', 'Opens with the paper’s own work'],
  limitation: ['摘要中交代限制 / 转折', 'States a limitation or contrast'],
  release: ['摘要声明开放代码 / 数据', 'Announces code or data release'],
  titleWords: ['标题词数', 'Title length (words)'],
  titleColon: ['标题为「名称: 说明」式', '“Name: description” title'],
}

const mean = values => values.length ? +(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2) : null

function excerpt(text, regex) {
  const sentences = String(text).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+|\s[-*•]\s/)
  const hit = sentences.find(sentence => regex.test(sentence) && sentence.length > 40)
  if (!hit) return null
  return hit.length > 220 ? `${hit.slice(0, 217).trim()}…` : hit.trim()
}

function topicTable(topics, cohorts, field) {
  return topics.map(([key, zh, en, regex]) => {
    const row = { key, label: `${zh} / ${en}`, quotes: [] }
    for (const [name, papers] of Object.entries(cohorts)) {
      const reviews = papers.flatMap(paper => paper.reviews.map(review => ({ paper, text: review[field] ?? '' }))).filter(item => item.text)
      const hits = reviews.filter(item => regex.test(item.text))
      row[name] = reviews.length ? +(hits.length / reviews.length).toFixed(3) : null
      row[`${name}Papers`] = papers.length ? +(papers.filter(paper => paper.reviews.some(review => regex.test(review[field] ?? ''))).length / papers.length).toFixed(3) : null
      for (const item of hits.slice(0, 12)) {
        if (row.quotes.filter(quote => quote.decision === name).length >= 2) break
        const text = excerpt(item.text, regex)
        if (text && !row.quotes.some(quote => quote.forum === item.paper.id)) row.quotes.push({ text, forum: item.paper.id, title: item.paper.title, venue: item.paper.venue, decision: name, url: item.paper.url })
      }
    }
    row.gap = row.accepted !== null && row.rejected !== null ? +(row.rejected - row.accepted).toFixed(3) : null
    return row
  })
}

/**
 * papers: [{ id, title, abstract, venue, decision: 'accepted'|'rejected', url, reviews: [{ rating, presentation, strengths, weaknesses }] }]
 * own: { title, abstract }
 */
export function analyse(papers, own = {}) {
  const cohorts = { accepted: papers.filter(paper => paper.decision === 'accepted'), rejected: papers.filter(paper => paper.decision === 'rejected') }
  const summary = {}
  const featureMeans = {}
  for (const [name, list] of Object.entries(cohorts)) {
    const reviews = list.flatMap(paper => paper.reviews)
    summary[name] = {
      papers: list.length, reviews: reviews.length,
      rating: mean(reviews.map(review => review.rating).filter(Number.isFinite)),
      presentation: mean(reviews.map(review => review.presentation).filter(Number.isFinite)),
    }
    const features = list.filter(paper => paper.abstract).map(paper => abstractFeatures(paper.abstract, paper.title))
    featureMeans[name] = Object.fromEntries(Object.keys(featureLabels).map(key => [key, mean(features.map(item => item[key]))]))
  }
  const yours = own.abstract ? abstractFeatures(own.abstract, own.title ?? '') : null
  const features = Object.entries(featureLabels).map(([key, [zh, en]]) => ({ key, label: `${zh} / ${en}`, accepted: featureMeans.accepted[key], rejected: featureMeans.rejected[key], yours: yours?.[key] ?? null }))
  const weaknesses = topicTable(weaknessTopics, cohorts, 'weaknesses').sort((a, b) => (b.gap ?? -1) - (a.gap ?? -1))
  const strengths = topicTable(strengthTopics, cohorts, 'strengths').sort((a, b) => (a.gap ?? 1) - (b.gap ?? 1))
  const enough = cohorts.accepted.length >= 3 && cohorts.rejected.length >= 3
  const findings = []
  const percent = value => `${Math.round(value * 100)}%`
  if (enough) {
    for (const row of weaknesses.filter(row => row.gap >= 0.1).slice(0, 4)) findings.push({ kind: 'weakness', key: row.key, text: `被拒论文的审稿意见更常提到「${row.label.split(' / ')[0]}」：${percent(row.rejected)} 对 ${percent(row.accepted)} / Reviews of rejected papers raise “${row.label.split(' / ')[1]}” more often: ${percent(row.rejected)} vs ${percent(row.accepted)}` })
    for (const row of strengths.filter(row => row.gap <= -0.1).slice(0, 3)) findings.push({ kind: 'strength', key: row.key, text: `录用论文更常被称赞「${row.label.split(' / ')[0]}」：${percent(row.accepted)} 对 ${percent(row.rejected)} / Accepted papers are praised for “${row.label.split(' / ')[1]}” more often: ${percent(row.accepted)} vs ${percent(row.rejected)}` })
    if (yours) for (const row of features) {
      if (row.accepted === null || row.rejected === null) continue
      const spread = Math.abs(row.accepted - row.rejected)
      const scale = Math.max(Math.abs(row.accepted), Math.abs(row.rejected), 0.01)
      if (spread / scale < 0.15) continue
      const towardRejected = Math.abs(row.yours - row.rejected) < Math.abs(row.yours - row.accepted)
      if (towardRejected) findings.push({ kind: 'yours', key: row.key, text: `你的摘要在「${row.label.split(' / ')[0]}」上更接近被拒样本：你 ${row.yours}，录用均值 ${row.accepted}，被拒均值 ${row.rejected} / On “${row.label.split(' / ')[1]}” your abstract sits closer to the rejected sample: yours ${row.yours}, accepted ${row.accepted}, rejected ${row.rejected}` })
    }
  }
  return {
    summary, features, weaknesses, strengths, findings, enough,
    papers: papers.map(paper => ({ id: paper.id, title: paper.title, venue: paper.venue, decision: paper.decision, url: paper.url, reviews: paper.reviews.length, rating: mean(paper.reviews.map(review => review.rating).filter(Number.isFinite)) })),
  }
}
