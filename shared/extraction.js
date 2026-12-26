import { DEFAULT_ASPECTS } from './capture.js'

// 研究贡献和引用格式分开。同一篇会议论文可以是综述、模型或评测基准。
export const RESEARCH_TYPES = ['survey', 'model', 'benchmark', 'other']

// 仅用于预选。优先采用上次确认的类型，再看题名和作者对贡献的表述。
export function suggestResearchType(item, text = '') {
  if (item.kind !== 'paper') return ''
  if (RESEARCH_TYPES.includes(item.researchType)) return item.researchType
  const title = item.title ?? ''
  const opening = [item.abstract, text.slice(0, 3200)].filter(Boolean).join(' ').replace(/\s+/g, ' ')
  if (/\b(survey|systematic review|literature review|scoping review|meta-analysis|a review of)\b|综述|研究进展|系统性?回顾/i.test(title)) return 'survey'
  if (/\b(we (survey|review)|this (survey|review)|we (present|provide) (a |an )?(.{0,25} )?(survey|review))\b|本文.{0,12}(综述|系统梳理)/i.test(opening)) return 'survey'
  if (/\b(benchmarks?|benchmarking|evaluation suite|test suite)\b|评测基准|基准测试|评估基准|测评基准/i.test(title)) return 'benchmark'
  // 取贡献陈述里最先出现的对象，避免把模型论文中随后提到的测试集当成主贡献。
  const contribution = opening.match(/\b(?:we (?:introduce|propose|present|release|build|train|develop)|this paper (?:introduces|presents))\b[^.!?]{0,70}?\b(benchmark|model|method|network|architecture|algorithm)\b/i)
    ?? opening.match(/(?:我们|本文).{0,18}?(?:构建|提出|发布|训练).{0,15}?(基准|模型|方法|网络)/)
  if (contribution) return /benchmark|基准/i.test(contribution[1]) ? 'benchmark' : 'model'
  if (/\b(models?|networks?|transformers?|architectures?|algorithm|method)\b|模型|算法|网络架构/i.test(title)) return 'model'
  return ''
}

const profiles = {
  survey: [
    { key: 'survey_scope', label: 'Scope · 综述范围', question: 'What field, period, inclusion criteria and research questions define the review?', relation: 'about', type: 'topic' },
    { key: 'survey_taxonomy', label: 'Taxonomy · 分类体系', question: 'Which categories and distinctions organize the literature? Preserve the authors’ grouping and terminology.', relation: 'about', type: 'topic' },
    { key: 'survey_methods', label: 'Representative methods · 代表性方法', question: 'Which named approaches represent each category? Attribute them to the reviewed work and explain their differences.', relation: 'about', type: 'method' },
    { key: 'survey_comparison', label: 'Comparison criteria · 比较维度', question: 'Which benchmarks, criteria and trade-offs are used to compare prior work? Separate reported findings from new experiments.', relation: 'about', type: 'metric' },
    { key: 'survey_gaps', label: 'Open problems · 研究空白', question: 'What limitations, unresolved problems and future directions do the authors identify?', relation: 'about', type: 'topic' },
  ],
  model: [
    { key: 'proposed_method', label: 'Proposed model or method · 核心贡献', question: 'Which model or method is introduced here? Explain the new architecture, objective or algorithm and distinguish it from inherited components.', relation: 'proposes', type: 'method' },
    ...DEFAULT_ASPECTS.map(aspect => aspect.key === 'conditioning'
      ? { ...aspect, label: 'Inputs and representation · 输入与表示', question: 'Which inputs or signals does the proposed approach use? How are they encoded and combined?' }
      : aspect),
    { key: 'ablation', label: 'Ablations and limits · 消融与局限', question: 'Which ablations isolate the contribution? What failure modes and limitations are reported?', relation: 'about', type: 'topic' },
  ],
  benchmark: [
    { key: 'benchmark_resource', label: 'Benchmark · 基准与数据集', question: 'Which new benchmark, test suite or dataset is introduced? Give its name, scale, provenance and annotation process. Only link newly introduced resources here.', relation: 'proposes', type: 'dataset' },
    { key: 'benchmark_tasks', label: 'Tasks and coverage · 任务与覆盖范围', question: 'Which capabilities are tested, through which tasks, domains and difficulty levels?', relation: 'about', type: 'task' },
    { key: 'benchmark_protocol', label: 'Evaluation protocol · 评测协议', question: 'How are splits, test conditions, contamination checks and scoring procedures defined?', relation: 'uses', type: 'method' },
    { key: 'benchmark_metrics', label: 'Metrics · 评价指标', question: 'Which metrics, aggregation rules and preferred score directions define success?', relation: 'uses', type: 'metric' },
    { key: 'benchmark_baselines', label: 'Systems evaluated · 受测模型与基线', question: 'Which named systems and baselines were tested? Compare their reported results and failure modes under matched conditions.', relation: 'about', type: 'model' },
  ],
  other: [
    { key: 'research_question', label: 'Research question · 研究问题', question: 'What question or hypothesis is investigated, and in what setting?', relation: 'about', type: 'topic' },
    { key: 'research_design', label: 'Study design · 研究设计', question: 'What methods, data sources or analytical tools support the study?', relation: 'uses', type: 'method' },
    { key: 'research_findings', label: 'Findings and limits · 结论与局限', question: 'What are the main findings, supporting evidence, scope and limitations?', relation: 'about', type: 'topic' },
  ],
}

// 对旧客户端和非论文保留原问题。已有的自定义问题可随论文类型一并使用。
export function extractionAspects(researchType, collection) {
  if (!RESEARCH_TYPES.includes(researchType)) return collection.aspects
  const aspects = profiles[researchType]
  if (!collection.customAspects) return aspects
  const extras = collection.aspects.filter(extra => !aspects.some(aspect => aspect.key === extra.key))
  return [...aspects, ...extras].slice(0, 12)
}

export function extractionRules(researchType) {
  if (researchType === 'survey') return 'This is a survey. Extract the taxonomy, representative prior work and synthesis. Reviewed methods, datasets and models are subjects of discussion (about), never inventions or training inputs of the survey. Attribute claims to their sources.'
  if (researchType === 'benchmark') return 'This is a benchmark paper. Separate the new test resource from its tasks, protocol, metrics and evaluated systems. Include named baselines as subjects of evaluation (about). Do not credit the benchmark with proposing or training the systems tested.'
  if (researchType === 'model') return 'This is a model or method paper. Distinguish the proposed contribution from its pretrained backbone, training data, implementation tools and evaluation sets. Exclude comparison-only baselines.'
  return 'Answer about what THIS source itself does. Methods, models and datasets that appear only in related work, baselines or comparisons are not answers.'
}

// 在建议和写入时使用同一规则，避免把综述涵盖的工作或受测模型归为论文原创。
export function conceptRelation(researchType, relation, type) {
  if (researchType === 'survey') return 'about'
  if (researchType === 'benchmark' && (type === 'model' || ['trained_on', 'evaluated_on', 'builds_on'].includes(relation))) return 'about'
  return relation
}
