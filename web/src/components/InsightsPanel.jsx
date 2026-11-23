import { useEffect, useState } from 'react'
import { ExternalLink, Loader2, Search, Sparkles } from 'lucide-react'
import { get, post, relativeTime } from '../api.js'
import { localize, useI18n } from '../i18n.js'

const percent = value => value === null || value === undefined ? '–' : `${Math.round(value * 100)}%`

function TopicTable({ rows, lang, L }) {
  const [open, setOpen] = useState(null)
  return (
    <div className="topic-table">
      <div className="topic-row head small muted"><span /><span>{L('录用', 'Accepted')}</span><span>{L('被拒', 'Rejected')}</span></div>
      {rows.filter(row => (row.accepted ?? 0) + (row.rejected ?? 0) > 0).map(row => (
        <div key={row.key}>
          <button className={`topic-row ${open === row.key ? 'open' : ''}`} onClick={() => setOpen(open === row.key ? null : row.key)}>
            <span className="topic-label">{localize(row.label, lang)}</span>
            <span className="bar accepted" title={percent(row.accepted)}><i style={{ width: percent(row.accepted ?? 0) }} /><b>{percent(row.accepted)}</b></span>
            <span className="bar rejected" title={percent(row.rejected)}><i style={{ width: percent(row.rejected ?? 0) }} /><b>{percent(row.rejected)}</b></span>
          </button>
          {open === row.key && row.quotes.map((quote, index) => (
            <blockquote key={index} className="small review-quote">
              <span className={`role-pill ${quote.decision === 'accepted' ? 'owner' : 'warn'}`}>{quote.decision === 'accepted' ? L('录用', 'accepted') : L('被拒', 'rejected')}</span> “{quote.text}”
              <a href={quote.url} target="_blank" rel="noopener noreferrer"> {quote.title.slice(0, 60)} <ExternalLink size={10} /></a>
            </blockquote>
          ))}
        </div>
      ))}
    </div>
  )
}

export function InsightsPanel({ projectId, canEdit, refreshKey, onAskAgent, embedded }) {
  const { lang } = useI18n()
  const L = (zh, en) => lang === 'zh' ? zh : en
  const [data, setData] = useState(null)
  const [queries, setQueries] = useState('')
  const [error, setError] = useState('')

  const load = () => get(`/api/projects/${projectId}/insights`).then(next => {
    setData(next)
    setQueries(current => current || (next.queries ?? [next.own?.title, next.suggested]).filter(Boolean).join('\n'))
  }).catch(problem => setError(problem.message))
  useEffect(() => { load() }, [projectId, refreshKey])
  useEffect(() => {
    if (data?.status !== 'running') return
    const timer = setInterval(load, 2500)
    return () => clearInterval(timer)
  }, [data?.status])

  async function run() {
    setError('')
    try { setData(await post(`/api/projects/${projectId}/insights`, { queries: queries.split('\n').map(line => line.trim()).filter(line => line.length > 1).slice(0, 4) })) }
    catch (problem) { setError(problem.message) }
  }

  if (!data) return <p className="pad muted">…</p>
  const report = data.status === 'done' ? data.report : null
  const sum = report?.summary
  return (
    <div className="insights-panel">
      <div>
        {data.updated && data.status === 'done' && <span className="muted small">{relativeTime(data.updated, lang)}</span>}
        <p className="small muted">{L('从 OpenReview 找到与本文相近、且公开了审稿意见的论文，对比录用与被拒论文的审稿人各自在说什么，再对照你的摘要。', 'Finds papers close to yours with public reviews on OpenReview, compares what reviewers say about accepted and rejected ones, and sets your abstract against them.')}</p>
        {canEdit && (
          <div className="insights-form">
            <textarea className="small" rows={3} value={queries} onChange={event => setQueries(event.target.value)} placeholder={L('每行一组检索词', 'one search per line')} />
            <button className="primary small" disabled={data.status === 'running'} onClick={run}>
              {data.status === 'running' ? <Loader2 size={13} className="spin" /> : <Search size={13} />}
              {data.status === 'running' ? `${L('分析中', 'Analysing')} ${data.progress?.total ? `${data.progress.done}/${data.progress.total}` : ''}` : L('检索并分析', 'Search and analyse')}
            </button>
          </div>
        )}
        {error && <div className="error-box small">{error}</div>}
        {data.status === 'error' && <div className="error-box small">{L('分析失败：', 'Analysis failed: ')}{localize(data.error ?? '', lang)}</div>}

        {report && (
          <>
            <div className="scan-stats">
              <div><strong>{sum.accepted.papers}</strong><span>{L('录用论文', 'accepted')}</span></div>
              <div><strong>{sum.rejected.papers}</strong><span>{L('被拒论文', 'rejected')}</span></div>
              <div><strong>{sum.accepted.reviews + sum.rejected.reviews}</strong><span>{L('审稿意见', 'reviews')}</span></div>
              <div><strong>{sum.accepted.rating ?? '–'} / {sum.rejected.rating ?? '–'}</strong><span>{L('平均评分', 'mean rating')}</span></div>
              <div><strong>{sum.accepted.presentation ?? '–'} / {sum.rejected.presentation ?? '–'}</strong><span>{L('表达分', 'presentation')}</span></div>
            </div>
            <p className="small muted">{Object.entries(data.venues ?? {}).map(([venue, count]) => `${venue} ×${count}`).join(' · ')}</p>
            <div className="caveat small">
              {report.enough
                ? L('这是小样本里的相关性，不是因果，也不是录用规则；只有公开审稿的会议（主要是 ICLR、NeurIPS、TMLR）会出现在这里。把它当作自查清单。', 'These are correlations in a small sample — not causes and not acceptance rules. Only venues with public reviews (mainly ICLR, NeurIPS, TMLR) appear. Treat it as a checklist.')
                : L(`样本太少（录用 ${sum.accepted.papers} 篇、被拒 ${sum.rejected.papers} 篇），不足以比较，下面只列出原始统计。换一组更宽的检索词再试。`, `The sample is too small to compare (${sum.accepted.papers} accepted, ${sum.rejected.papers} rejected); only raw counts are shown. Try broader search terms.`)}
            </div>

            {report.findings.length > 0 && (
              <>
                <h4 className="section-label">{L('主要发现', 'Findings')}</h4>
                {report.findings.map((item, index) => <div key={index} className={`lint-item small ${item.kind === 'yours' ? 'warning' : ''}`}>{item.kind === 'yours' ? '◆' : '•'} {localize(item.text, lang)}</div>)}
              </>
            )}
            {canEdit && (
              <button className="small" onClick={() => onAskAgent(L(
                '请先调用 review_insights，再用 openreview_paper 各读 2 篇录用和 2 篇被拒的相近论文的完整审稿意见。然后通读我的摘要、引言和结论，并用 ontology_context 核对其中数值与证据。请指出最可能被审稿人质疑的 5 处表述（过度声明、含糊、缺少量化、动机不清等），说明各自对应哪类审稿意见，并用 propose_edit 给出修改；不得改动数值，也不要把结论说得比证据更强。',
                'Call review_insights first, then use openreview_paper to read the full reviews of two accepted and two rejected comparable papers. Read my abstract, introduction and conclusion, and check their numbers against the evidence with ontology_context. Point out the five statements reviewers are most likely to challenge (overclaiming, vagueness, missing quantification, unclear motivation…), say which kind of reviewer comment each maps to, and submit fixes with propose_edit. Do not change any number and do not make a conclusion stronger than its evidence.'))}>
                <Sparkles size={13} />{L('让 Agent 据此逐条改稿', 'Have the agent revise accordingly')}
              </button>
            )}

            <h4 className="section-label">{L('审稿人指出的问题（占审稿意见的比例）', 'Weaknesses raised (share of reviews)')}</h4>
            <TopicTable rows={report.weaknesses} lang={lang} L={L} />
            <h4 className="section-label">{L('审稿人称赞的方面', 'Strengths praised')}</h4>
            <TopicTable rows={report.strengths} lang={lang} L={L} />

            <h4 className="section-label">{L('摘要与标题的写法', 'How abstracts and titles are written')}</h4>
            <table className="feature-table small">
              <thead><tr><th /><th>{L('录用', 'Acc.')}</th><th>{L('被拒', 'Rej.')}</th><th>{L('你的', 'Yours')}</th></tr></thead>
              <tbody>{report.features.map(row => <tr key={row.key}><td>{localize(row.label, lang)}</td><td>{row.accepted ?? '–'}</td><td>{row.rejected ?? '–'}</td><td className="strong">{row.yours ?? '–'}</td></tr>)}</tbody>
            </table>

            <h4 className="section-label">{L('样本论文', 'Sampled papers')} ({report.papers.length})</h4>
            {report.papers.map(paper => (
              <div key={paper.id} className="node-row small">
                <span className={`role-pill ${paper.decision === 'accepted' ? 'owner' : 'warn'}`}>{paper.decision === 'accepted' ? L('录用', 'acc') : L('被拒', 'rej')}</span>
                <a className="grow" href={paper.url} target="_blank" rel="noopener noreferrer">{paper.title}</a>
                <span className="muted">{paper.rating ?? ''}</span>
              </div>
            ))}
            {data.errors?.length > 0 && <p className="small muted">{data.errors.length} {L('个请求失败：', 'requests failed: ')}{data.errors[0]}</p>}
          </>
        )}
      </div>
    </div>
  )
}
