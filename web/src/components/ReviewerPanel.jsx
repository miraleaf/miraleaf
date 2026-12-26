import { AiReply } from './AiReply.jsx'
import { useEffect, useState } from 'react'
import { Gavel, Hourglass, Loader2, MessageSquareText, Plug, Sparkles, UserRoundSearch, X } from 'lucide-react'
import { del, get, post, relativeTime } from '../api.js'
import { localize, useI18n } from '../i18n.js'
import { slot } from '../plugins.js'
import { InsightsPanel } from './InsightsPanel.jsx'

const VENUES = [['generic', 'ML conference'], ['aaai', 'AAAI'], ['iclr', 'ICLR'], ['neurips', 'NeurIPS']]

function Scores({ scores, decision, L, t, reader }) {
  // A journal round's outcome is a decision; a conference round's is the rating.
  if (!scores || (scores.rating === undefined && !decision)) return null
  // A reader of a statement, a thesis, a contest paper or a CV scores evidence, writing and the strength of the case.
  const items = [decision ? ['', t(`reviewDecision_${decision}`)] : [L('总评', 'Rating'), scores.rating], [reader ? L('依据', 'Evid.') : L('可靠性', 'Sound.'), scores.soundness], [reader ? L('表达', 'Writing') : L('表达', 'Pres.'), scores.presentation], [reader ? L('分量', 'Case') : L('贡献', 'Contr.'), scores.contribution], [L('把握', 'Conf.'), scores.confidence]]
  return <div className="review-scores">{items.filter(([, value]) => value !== undefined).map(([label, value], index) => <span key={label || 'decision'} className={index === 0 ? 'main' : ''}><b>{value}</b>{label}</span>)}</div>
}

function ReviewBody({ review, L, t, reader }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {review.recommendation && <AiReply className="small strong">{review.recommendation}</AiReply>}
      {review.weaknesses?.length > 0 && (
        <ul className="review-list small">
          {review.weaknesses.map((item, index) => <li key={index}><span className={`role-pill ${item.severity === 'major' ? 'warn' : ''}`}>{item.severity === 'major' ? L('主要', 'major') : L('次要', 'minor')}</span>{item.needs_experiment && <span className="role-pill">{review.decision ? t('reviewNewWork') : reader ? L('需补材料', 'needs material') : L('需实验', 'experiment')}</span>} <AiReply>{item.text}</AiReply></li>)}
        </ul>
      )}
      <button className="link small" onClick={() => setOpen(!open)}>{open ? L('收起', 'Less') : L('摘要、优点与问题', 'Summary, strengths and questions')}</button>
      {open && (
        <div className="small review-more">
          <AiReply>{review.summary}</AiReply>
          {review.strengths?.length > 0 && <><div className="section-label">{L('优点', 'Strengths')}</div><ul className="review-list">{review.strengths.map((item, index) => <li key={index}><AiReply>{item}</AiReply></li>)}</ul></>}
          {review.questions?.length > 0 && <><div className="section-label">{L('给作者的问题', 'Questions')}</div><ul className="review-list">{review.questions.map((item, index) => <li key={index}><AiReply>{item}</AiReply></li>)}</ul></>}
        </div>
      )}
    </>
  )
}

export function ReviewerPanel({ note, setNote, projectId, canEdit, refreshKey, onAskAgent, onOpenComments }) {
  const { lang, t } = useI18n()
  const L = (zh, en) => lang === 'zh' ? zh : en
  const ReviewActions = slot('ReviewActions')
  const [starting, setStarting] = useState(false)
  const [data, setData] = useState(null)
  // Remembered per project: one made from a template starts with the reader of that template (Dashboard.jsx).
  const [venue, setVenue] = useState(() => localStorage.getItem(`miraleaf.venue.${projectId}`) || localStorage.getItem('miraleaf.venue') || 'generic')
  const [picked, setPicked] = useState(0)
  const [error, setError] = useState('')

  const load = () => get(`/api/projects/${projectId}/reviews`).then(setData).catch(problem => setError(problem.message))
  useEffect(() => { load() }, [projectId, refreshKey])
  const running = data?.rounds?.[0]?.status === 'running'
  // Asked for while the server has no model: the round waits for an outside agent, and nothing moves until one comes (an event says so).
  const queued = running && data.rounds[0].request?.status === 'waiting'
  useEffect(() => {
    if (!running || queued) return
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [running, queued])

  async function start(extra = {}) {
    if (starting || running) return
    setStarting(true)
    setError('')
    localStorage.setItem(`miraleaf.venue.${projectId}`, venue)
    if (!readers.some(item => item.key === venue)) localStorage.setItem('miraleaf.venue', venue)
    try { await post(`/api/projects/${projectId}/reviews`, { venue, language: lang === 'zh' ? 'zh' : 'en', note, ...extra }); setPicked(0); await load() }
    catch (problem) { setError(localize(problem.message, lang)); await load() }
    finally { setStarting(false) }
  }

  async function withdraw(request) {
    setError('')
    try { await del(`/api/projects/${projectId}/agent/requests/${request.id}`); setPicked(0); await load() }
    catch (problem) { setError(localize(problem.message, lang)) }
  }

  const readers = (data?.venues ?? []).filter(item => item.kind === 'reader')
  // Journal forms, one per field family: referees file a decision instead of a rating, and a handling editor decides.
  const journals = (data?.venues ?? []).filter(item => item.kind === 'journal')
  // The conference forms as the person's agent plugins have them (their own added, some switched off); the fixed list before the server answers.
  const conferences = data?.venues ? data.venues.filter(item => item.kind === 'conference').map(item => [item.key, lang === 'zh' ? item.zh : item.name]) : VENUES
  const isJournal = key => journals.some(item => item.key === key)
  // A venue kept from before that a plugin no longer offers (removed, switched off): back to the generic form.
  useEffect(() => { if (data?.venues && !data.venues.some(item => item.key === venue)) setVenue('generic') }, [data, venue])
  if (!data) return <div className="panel"><p className="pad muted">…</p></div>
  const round = data.rounds[picked]
  const meta = round?.meta?.status === 'done' ? round.meta.review : null
  const paused = Boolean(round && data.options?.resume?.id === round.id)
  const issue = round?.error || round?.meta?.error
  // Readers of documents that are not papers: an admissions committee, thesis examiners, contest judges, a hiring panel.
  const isReader = key => readers.some(item => item.key === key)
  const reading = isReader(round?.venue)
  const journal = isJournal(round?.venue)
  const groups = journal ? [['must', t('reviewMust')], ['should', t('reviewShould')], ['could', t('reviewCould')]]
    : [['must', L('必须改（否则很可能被拒）', 'Must fix (likely reject otherwise)')], ['should', L('应该改（能提分）', 'Should fix (raises scores)')], ['could', L('可以改（润色）', 'Could fix (polish)')]]
  const startButton = (
    <button className="primary small" disabled={running || starting} onClick={() => start()}>
      {queued ? <Hourglass size={13} /> : running || starting ? <Loader2 size={13} className="spin" /> : <UserRoundSearch size={13} />}{queued ? L('等待中…', 'Waiting…') : running || starting ? L('审稿中…', 'Reviewing…') : L('开始一轮审稿', 'Start a review round')}
    </button>
  )
  const plan = meta?.actions?.map(action => `[${action.priority}] ${action.text}`).join('\n')
  return (
    <div className="panel reviewer-panel">
      <div className="panel-head">
        <span className="strong">{L('模拟审稿', 'Simulated review')}</span>
        <span className="grow" />
        {data.rounds.length > 1 && (
          <select className="tiny" value={picked} onChange={event => setPicked(Number(event.target.value))}>
            {data.rounds.map((item, index) => <option key={item.id} value={index}>{(lang === 'zh' && readers.find(reader => reader.key === item.venue)?.zh) || item.venueName} · {relativeTime(item.created, lang)}</option>)}
          </select>
        )}
      </div>
      <div className="panel-scroll">
        {isReader(venue) ? <p className="small muted">{L('三位读者各自通读全文并在原文上批注，主席再汇总成按优先级排序的修改计划。评审标准事先整理自公开的官方指引，运行时不联网查询。', 'Three readers each read the whole document and anchor their comments in the text; the chair then merges them into a prioritised revision plan. The rubric was prepared ahead of time from public guidance, and nothing is looked up online at run time.')} <a href={`https://github.com/miraleaf/miraleaf/blob/main/agent/reviewer/readers/${venue}.md`} target="_blank" rel="noopener noreferrer">{L('标准与出处', 'Rubric and sources')}</a></p> : isJournal(venue) ? <p className="small muted">{t('reviewJournalIntro')} <a href="https://github.com/miraleaf/miraleaf/tree/main/agent/reviewer/journal" target="_blank" rel="noopener noreferrer">{L('方法论与出处', 'Methodology and sources')}</a></p> : <p className="small muted">{L('三位审稿人（严谨派、新意派、表达派）各自通读全文，把意见批注在原文上并给出评分；领域主席再汇总成按优先级排序的修改计划。审稿方法论是内置的，来自对公开审稿记录的大规模分析与各会议的审稿指南，运行时不联网查询。', 'Three reviewers (rigor, novelty, clarity) each read the whole paper, anchor their comments in the text and score it; an area chair then merges them into a prioritised revision plan. The methodology is built in — distilled from large-scale analyses of public reviews and the venues’ reviewer guides — and nothing is looked up online at run time.')} <a href="https://github.com/miraleaf/miraleaf/blob/main/agent/reviewer/methodology.md" target="_blank" rel="noopener noreferrer">{L('方法论与出处', 'Methodology and sources')}</a></p>}
        {canEdit && (
          <div className="insights-form">
            <div className="row gap-s">
              <select className="small" value={venue} onChange={event => setVenue(event.target.value)}>
                {conferences.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                {journals.length > 0 && <optgroup label={t('reviewVenueJournals')}>{journals.map(item => <option key={item.key} value={item.key}>{t(`reviewVenue_${item.key}`)}</option>)}</optgroup>}
                {readers.length > 0 && <optgroup label={L('其他文书', 'Other documents')}>{readers.map(item => <option key={item.key} value={item.key}>{lang === 'zh' ? item.zh : item.name}</option>)}</optgroup>}
              </select>
              <input className="small grow" value={note} onChange={event => setNote(event.target.value)} placeholder={isReader(venue) ? L('申请的项目、职位要求或想让读者重点看的地方（可选）', 'The programme, the job posting, or what readers should focus on (optional)') : L('希望审稿人重点看什么（可选）', 'What should reviewers focus on? (optional)')} />
            </div>
            {ReviewActions && data.options
              ? <ReviewActions projectId={projectId} refresh={load} options={data.options} start={start} running={running || starting} venue={venue} rounds={data.rounds} selected={round}>{startButton}</ReviewActions>
              : startButton}
          </div>
        )}
        {error && <div className="error-box small">{error}</div>}

        {round && (
          <>
            <div className="review-progress">
              {[...round.reviewers, { ...round.meta, label: round.meta.label ?? 'AC', name: round.meta.name ?? L('领域主席', 'Area chair'), comments: null }].map(slot => (
                <div key={slot.label} className={`review-slot ${slot.status}`}>
                  <span className="strong">{slot.label}</span> <span className="small">{slot.name}</span>
                  <span className="grow" />
                  <span className="small muted">
                    {slot.status === 'running' ? <><Loader2 size={11} className="spin" /> {slot.activity || L('阅读中', 'reading')}</> : slot.status === 'pending' ? L('等待', 'waiting') : slot.status === 'error' ? (paused ? L('已暂停', 'paused') : L('失败', 'failed')) : (slot.review?.decision ? t(`reviewDecision_${slot.review.decision}`) : slot.review?.scores?.rating) ?? '✓'}
                    {slot.comments ? ` · ${slot.comments.length} ${L('条批注', 'comments')}` : ''}
                  </span>
                </div>
              ))}
            </div>
            {round.status === 'running' && round.request && (
              <div className="review-request small">
                {round.request.status === 'waiting' ? <><Hourglass size={12} /> {L('等待外部 Agent', 'Waiting for an outside agent')}</> : <><Plug size={12} /> {round.request.takenBy}</>}
                <span className="grow" />
                {round.request.mine && <button className="tiny ghost" title={L('撤回', 'Withdraw')} onClick={() => withdraw(round.request)}><X size={12} /></button>}
              </div>
            )}
            {paused && round.reviewers.some(slot => slot.comments?.length > 0) && <button className="small" onClick={onOpenComments}>{L('查看原文批注', 'See comments in the text')}</button>}
            {!paused && (round.status === 'error' || round.meta.status === 'error') && (
              <div className="error-box small" role="alert">
                <strong>{L('本轮评审未完成', 'Review incomplete')}</strong>
                {issue && <div>{localize(issue, lang)}</div>}
                {!meta && round.reviewers.some(slot => slot.comments?.length > 0) && (
                  <button className="small" onClick={onOpenComments}><MessageSquareText size={13} />{L('查看原文批注', 'See comments in the text')}</button>
                )}
              </div>
            )}

            {meta && (
              <div className="claim-card review-card chair">
                <div className="row gap-s"><Gavel size={14} className="leaf" /><span className="strong">{journal ? t('reviewEditorLetter') : reading ? L('主席汇总', 'Panel summary') : L('领域主席汇总', 'Meta-review')}</span><span className="grow" /><Scores scores={meta.scores} decision={meta.decision} L={L} t={t} reader={reading} /></div>
                <AiReply className="small strong">{meta.recommendation}</AiReply>
                <AiReply className="small">{meta.summary}</AiReply>
                {groups.map(([priority, label]) => {
                  const items = (meta.actions ?? []).filter(action => action.priority === priority)
                  return items.length > 0 && <div key={priority}><div className="section-label">{label}</div><ol className="review-list small">{items.map((action, index) => <li key={index}><AiReply>{action.text}</AiReply>{action.needs_experiment && <span className="role-pill">{journal ? t('reviewNewWork') : reading ? L('需补材料', 'needs material') : L('需实验', 'experiment')}</span>}</li>)}</ol></div>
                })}
                <div className="row gap-s wrap">
                  <button className="small" onClick={onOpenComments}><MessageSquareText size={13} />{L('查看原文批注', 'See comments in the text')}</button>
                  {canEdit && plan && <button className="small primary" onClick={() => onAskAgent(L(
                    `请用 list_comments 读取审稿人留在原文上的批注，按下面的修改计划从 must 开始逐条处理：只靠改写就能解决的，用 propose_edit 提交修改并 reply_comment 说明；需要新实验或新数据的，不要编造结果，汇总成一份待办清单。改写前用 ontology_context 核对数值。\n\n修改计划：\n${plan}`,
                    `Read the reviewers' anchored comments with list_comments and work through the plan below, "must" items first. Where rewriting is enough, submit the change with propose_edit and explain in reply_comment. Where new experiments or data are needed, do not invent results: collect them into a to-do list. Check numbers with ontology_context before rewording.\n\nRevision plan:\n${plan}`))}>
                    <Sparkles size={13} />{L('让 Agent 按计划改稿', 'Have the agent work through the plan')}
                  </button>}
                </div>
              </div>
            )}
            {round.reviewers.filter(slot => slot.review || (slot.error && !paused)).map(slot => (
              <div key={slot.key} className="claim-card review-card">
                <div className="row gap-s"><span className="strong">{slot.label} · {slot.name}</span><span className="grow" /><Scores scores={slot.review?.scores} decision={slot.review?.decision} L={L} t={t} reader={reading} /></div>
                {slot.error && <div className="error-box small">{localize(slot.error, lang)}</div>}
                {slot.review && <ReviewBody review={slot.review} L={L} t={t} reader={reading} />}
              </div>
            ))}
            {round.status === 'done' && <p className="small muted">{journal ? t('reviewSimNoteJournal') : L('这是一次模拟：真实评审有相当大的随机性，评分只表示这几位模拟审稿人对当前稿件的判断，不是录用预测。', 'This is a simulation. Real reviewing is noisy; the scores are these simulated reviewers’ reading of the current draft, not a prediction of the decision.')}</p>}
          </>
        )}

        {!isJournal(venue) && <details className="howto small">
          <summary>{L('可选：对比 OpenReview 上相近论文的真实审稿意见', 'Optional: compare real OpenReview reviews of papers close to yours')}</summary>
          <InsightsPanel embedded projectId={projectId} canEdit={canEdit} refreshKey={refreshKey} onAskAgent={onAskAgent} />
        </details>}
      </div>
    </div>
  )
}
