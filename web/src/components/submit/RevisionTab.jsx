import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Bot, Check, Copy, Download, FileDiff, GitPullRequestArrow, Loader2, MessageSquareText, Plus, Scissors, Trash2, X } from 'lucide-react'
import { api, del, get, patch, post, relativeTime } from '../../api.js'
import { localize, useI18n } from '../../i18n.js'
import { canMark, markedManuscript } from '../../desktop.js'
import { useTexProgress } from '../../texProgress.js'
import { parseReviews } from '@shared/revision.js'
import './revision.css'

/** Rows a textarea needs to show its text, within bounds. */
const rowsFor = (text, width = 54, most = 10) => Math.min(most, Math.max(2, String(text ?? '').split('\n').reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / width)), 0)))
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all)

/** What the agent is told when a single point is handed to it: the point's thread is the comment it works on. */
const pointInstruction = (point, round) => `This thread is point ${point.label} of the journal's reviews (revision round "${round.title}"). Find the passage it concerns and decide what should change. If the paper should change, propose it with propose_edit with comment_id set to this thread; if it needs an experiment or a decision only the authors can make, say so under the thread instead. Then write the authors' response for the letter with revision_respond (point "${point.label}"): what was done and where, written as it will stand in the letter once your proposal is accepted (no "proposed" or "pending" in it).`

/** The form a decision letter goes through: paste, split into reviewers and points, correct, import. */
function ImportForm({ projectId, versions, suggested, onDone, onCancel }) {
  const { t } = useI18n()
  const [title, setTitle] = useState(suggested)
  const [versionId, setVersionId] = useState(versions.find(version => !version.auto)?.id ?? '')
  const [journal, setJournal] = useState('')
  const [manuscript, setManuscript] = useState('')
  const [text, setText] = useState('')
  const [parsed, setParsed] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const count = parsed?.reviewers.reduce((sum, reviewer) => sum + reviewer.points.filter(point => point.text.trim()).length, 0) ?? 0

  const change = (ri, pi, value) => setParsed(state => ({ ...state, reviewers: state.reviewers.map((reviewer, r) => r !== ri ? reviewer : { ...reviewer, points: reviewer.points.map((point, p) => p !== pi ? point : { ...point, text: value }) }) }))
  const drop = (ri, pi) => setParsed(state => ({ ...state, reviewers: state.reviewers.map((reviewer, r) => r !== ri ? reviewer : { ...reviewer, points: reviewer.points.filter((point, p) => p !== pi) }).filter(reviewer => reviewer.points.length) }))
  const join = (ri, pi) => setParsed(state => ({ ...state, reviewers: state.reviewers.map((reviewer, r) => r !== ri ? reviewer : { ...reviewer, points: reviewer.points.flatMap((point, p) => p === pi ? [] : p === pi - 1 ? [{ ...point, text: `${point.text}\n\n${reviewer.points[pi].text}` }] : [point]) }) }))
  const rename = (ri, value) => setParsed(state => ({ ...state, reviewers: state.reviewers.map((reviewer, r) => r !== ri ? reviewer : { ...reviewer, name: value }) }))

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const reviewers = parsed.reviewers.map(reviewer => ({ name: reviewer.name.trim() || t('revReviewer'), editor: Boolean(reviewer.editor), points: reviewer.points.filter(point => point.text.trim()).map(point => ({ text: point.text.trim().slice(0, 7000), ...(point.section ? { section: point.section } : {}) })) })).filter(reviewer => reviewer.points.length)
      onDone(await post(`/api/projects/${projectId}/revisions`, { title: title.trim() || suggested, versionId: versionId || null, journal: journal.trim(), manuscript: manuscript.trim(), letter: parsed.letter.slice(0, 40_000), reviewers }))
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }

  return (
    <div className="rev-import">
      <div className="row gap-s">
        <input className="small rev-title" aria-label={t('revRound')} placeholder={t('revRound')} value={title} onChange={event => setTitle(event.target.value)} />
        <select className="small grow" aria-label={t('revSubmitted')} title={t('revSubmitted')} value={versionId} onChange={event => setVersionId(event.target.value)}>
          <option value="">{t('revSubmitted')}: {t('revNoVersion')}</option>
          {versions.map(version => <option key={version.id} value={version.id}>{version.label}</option>)}
        </select>
        {onCancel && <button className="tiny ghost" title={t('cancel')} onClick={onCancel}><X size={13} /></button>}
      </div>
      <div className="row gap-s">
        <input className="small grow" placeholder={t('revJournal')} value={journal} onChange={event => setJournal(event.target.value)} />
        <input className="small grow" placeholder={t('revManuscript')} value={manuscript} onChange={event => setManuscript(event.target.value)} />
      </div>
      {!parsed && (
        <>
          <textarea className="small" rows={10} placeholder={t('revPaste')} value={text} onChange={event => setText(event.target.value)} />
          <button className="small primary" disabled={text.trim().length < 20} onClick={() => setParsed(parseReviews(text))}><Scissors size={12} />{t('revSplit')}</button>
        </>
      )}
      {parsed && (
        <>
          {parsed.reviewers.map((reviewer, ri) => (
            <div key={ri} className="rev-preview">
              <input className="small strong" value={reviewer.name} onChange={event => rename(ri, event.target.value)} />
              {reviewer.points.map((point, pi) => (
                <div key={pi} className="rev-preview-point">
                  <span className="chip">{pi + 1}</span>
                  <textarea className="small" rows={rowsFor(point.text, 50)} value={point.text} onChange={event => change(ri, pi, event.target.value)} />
                  <span className="rev-preview-tools">
                    {pi > 0 && <button className="tiny ghost" title={t('revJoin')} onClick={() => join(ri, pi)}>↑</button>}
                    <button className="tiny ghost" title={t('delete')} onClick={() => drop(ri, pi)}><X size={12} /></button>
                  </span>
                </div>
              ))}
            </div>
          ))}
          {error && <div className="error-box small">{error}</div>}
          <div className="row gap-s">
            <button className="small" onClick={() => setParsed(null)}>{t('cancel')}</button>
            <span className="grow" />
            <button className="small primary" disabled={!count || busy} onClick={submit}>{busy ? <Loader2 size={12} className="spin" /> : <Check size={12} />}{fill(t('revImport'), { n: count })}</button>
          </div>
        </>
      )}
    </div>
  )
}

/** The marked-up manuscript: which two versions, the build (desktop app only), the PDF kept for everyone. */
function MarkedRow({ projectId, round, versions, canEdit, hasDesktop, onChanged }) {
  const { t, lang } = useI18n()
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const labelOf = id => versions.find(version => version.id === id)?.label ?? ''
  const able = hasDesktop && canMark
  const installing = useTexProgress(projectId, 'marked', busy, t)

  async function build() {
    setBusy(true)
    setError('')
    try {
      const result = await markedManuscript(projectId, { from: round.versionId, to: to || null })
      if (!result.bytes) { setError(localize(result.issues?.find(issue => issue.level === 'error')?.message ?? 'failed', lang)); return }
      const query = new URLSearchParams({ from: labelOf(round.versionId), to: to ? labelOf(to) : '', mode: result.status === 'partial' ? `${result.mode}!` : result.mode, ...(Number.isInteger(result.pages) ? { pages: String(result.pages) } : {}) })
      await api('PUT', `/api/projects/${projectId}/revisions/${round.id}/marked.pdf?${query}`, result.bytes, { headers: { 'content-type': 'application/pdf' } })
      onChanged()
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }

  const marked = round.marked
  const mode = marked?.mode?.replace(/!$/, '')
  return (
    <div className="rev-block">
      <div className="row gap-s">
        <FileDiff size={14} /><span className="strong small">{t('revMarked')}</span>
        <span className="grow" />
        {canEdit && (
          <button className="small" disabled={!able || !round.versionId || busy} title={installing?.title || (!able ? t('revNeedsDesktop') : !round.versionId ? t('revNeedsVersion') : '')} onClick={build}>
            {busy ? <Loader2 size={12} className="spin" /> : <FileDiff size={12} />}{busy ? installing?.label ?? t('revBuilding') : able ? t('revBuild') : t('revNeedsDesktop')}
          </button>
        )}
      </div>
      <div className="row gap-s">
        <select className="small grow" aria-label={t('revSubmitted')} title={t('revSubmitted')} disabled={!canEdit} value={round.versionId ?? ''} onChange={async event => { await patch(`/api/projects/${projectId}/revisions/${round.id}`, { versionId: event.target.value || null }); onChanged() }}>
          <option value="">{t('revSubmitted')}: {t('revNoVersion')}</option>
          {versions.map(version => <option key={version.id} value={version.id}>{version.label}</option>)}
        </select>
        <span className="muted">→</span>
        <select className="small grow" aria-label={t('revNow')} value={to} onChange={event => setTo(event.target.value)}>
          <option value="">{t('revNow')}</option>
          {versions.filter(version => version.id !== round.versionId).map(version => <option key={version.id} value={version.id}>{version.label}</option>)}
        </select>
      </div>
      {error && <div className="error-box small">{error}</div>}
      {marked && (
        <div className="row gap-s small rev-marked">
          <span className="muted ellipsis grow" title={new Date(marked.created).toLocaleString()}>
            {[marked.pages ? fill(t('revPages'), { n: marked.pages }) : '', mode ? t(`revMode_${mode}`) : '', `${marked.from || '—'} → ${marked.to || t('revNow')}`, marked.by, relativeTime(marked.created, lang)].filter(Boolean).join(' · ')}
          </span>
          {marked.mode?.endsWith('!') && <span className="role-pill warn">{t('revPartial')}</span>}
          <a className="button small" href={`/api/projects/${projectId}/revisions/${round.id}/marked.pdf?download`} download="marked-manuscript.pdf"><Download size={12} />{t('revDownload')}</a>
        </div>
      )}
    </div>
  )
}

function Point({ projectId, point, round, canEdit, onSaved, onJump, onOpenPanel, onOpenThread, onError }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(null)
  const [asking, setAsking] = useState(false)
  // Changes made by hand since the submitted version that this point does not quote yet (null: the list is closed).
  const [pick, setPick] = useState(null)
  const value = draft ?? point.response
  const act = async request => { try { onSaved(await request) } catch (problem) { onError(problem.message) } }
  async function togglePick() {
    if (pick) { setPick(null); return }
    try { setPick((await get(`/api/projects/${projectId}/revisions/${round.id}/changes`)).filter(change => !change.points.includes(point.id))) } catch (problem) { onError(problem.message) }
  }

  async function save() {
    if (draft === null || draft === point.response) { setDraft(null); return }
    try { onSaved(await patch(`/api/projects/${projectId}/revision-points/${point.id}`, { response: draft })); setDraft(null) } catch (problem) { onError(problem.message) }
  }
  async function askAgent() {
    setAsking(true)
    try { await post(`/api/projects/${projectId}/comments/${point.commentId}/agent`, { instruction: pointInstruction(point, round) }); onOpenPanel('agent') } catch (problem) { onError(problem.message) } finally { setAsking(false) }
  }

  return (
    <div className={`rev-point ${point.resolved ? 'done' : ''}`} data-point={point.label}>
      <div className="row gap-s">
        <span className="chip accent">{point.label}</span>
        {point.resolved && <span className="rev-flag ok" title={t('revResolved')}><Check size={11} /></span>}
        {point.proposals > 0 && <button className="tiny ghost rev-flag" title={t('review')} onClick={() => onOpenPanel('review')}><GitPullRequestArrow size={12} />{point.proposals}</button>}
        {point.rejected > 0 && !point.changes.length && Boolean(point.response) && <span className="rev-flag warn" title={t('revCheckResponse')}><AlertTriangle size={11} /></span>}
        <span className="grow" />
        {point.commentId && <button className="tiny ghost" title={t('revThread')} onClick={() => onOpenThread(point.commentId)}><MessageSquareText size={13} />{point.replies || ''}</button>}
        {canEdit && <button className={`tiny ghost ${pick ? 'on' : ''}`} title={t('revQuote')} onClick={togglePick}><FileDiff size={13} /></button>}
        {canEdit && point.commentId && <button className="tiny ghost" title={t('agent')} disabled={asking} onClick={askAgent}>{asking ? <Loader2 size={13} className="spin" /> : <Bot size={13} />}</button>}
        {canEdit && <button className="tiny ghost" title={t('delete')} onClick={async () => { try { onSaved(await del(`/api/projects/${projectId}/revision-points/${point.id}`)) } catch (problem) { onError(problem.message) } }}><Trash2 size={12} /></button>}
      </div>
      <p className={`rev-text ${open ? '' : 'clamp'}`} onClick={() => setOpen(!open)}>{point.text}</p>
      <textarea className="small" rows={rowsFor(value)} placeholder={t('revResponse')} disabled={!canEdit} value={value}
        onChange={event => setDraft(event.target.value)} onBlur={save} />
      {point.changes.map(change => (
        <div key={change.id} className="rev-change">
          <span className="row gap-s small muted">
            <button className="link small ellipsis grow" onClick={() => onJump(change.path, 1)}>{change.path}{change.location ? ` — ${change.location}` : ''}</button>
            {canEdit && <button className="tiny ghost" title={t('delete')} onClick={() => act(del(`/api/projects/${projectId}/revision-points/${point.id}/changes/${change.id}`))}><X size={11} /></button>}
          </span>
          {change.before && <span className="del">{change.before}</span>}
          {change.after && <span className="add">{change.after}</span>}
        </div>
      ))}
      {pick && (
        <div className="rev-pick">
          {pick.length === 0 && <span className="small muted">{t('revNoChanges')}</span>}
          {pick.map((change, index) => (
            <button key={index} className="rev-change" title={t('revQuote')} onClick={async () => { await act(post(`/api/projects/${projectId}/revision-points/${point.id}/changes`, { path: change.path, location: change.location, before: change.before, after: change.after })); setPick(null) }}>
              <span className="small muted">{change.path}{change.location ? ` — ${change.location}` : ''}</span>
              {change.before && <span className="del clamp">{change.before}</span>}
              {change.after && <span className="add clamp">{change.after}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Revision rounds: the reviewers' points of a decision letter, the marked-up manuscript, the response letter. */
export function RevisionTab({ projectId, canEdit, hasDesktop, comments = [], proposals = [], refreshKey, onJump, onOpenPanel, onOpenThread, onAskAgent }) {
  const { t } = useI18n()
  const store = `miraleaf.revision.${projectId}`
  const [rounds, setRounds] = useState(null)
  const [roundId, setRoundId] = useState(() => { try { return localStorage.getItem(store) } catch { return null } })
  const [round, setRound] = useState(null)
  const [versions, setVersions] = useState([])
  const [importing, setImporting] = useState(false)
  const [adding, setAdding] = useState(null)
  const [copied, setCopied] = useState(false)
  const [wording, setWording] = useState(false)
  const [error, setError] = useState('')
  // A point's state lives in its thread and in the proposals that answer it: follow both.
  const signature = useMemo(() => `${comments.map(comment => `${comment.id}${comment.resolved ? 1 : 0}${comment.replies?.length ?? 0}`).join('')}|${proposals.map(proposal => `${proposal.id}${proposal.status}${proposal.hunks?.length ?? 0}`).join('')}`, [comments, proposals])

  const choose = id => { setRoundId(id); try { id ? localStorage.setItem(store, id) : localStorage.removeItem(store) } catch { /* private mode */ } }
  const load = useCallback(async () => {
    const [list, saved] = await Promise.all([get(`/api/projects/${projectId}/revisions`), get(`/api/projects/${projectId}/versions`)])
    setRounds(list)
    // Named versions first: the submitted one is among them; automatic snapshots follow.
    setVersions([...saved.filter(version => !version.auto), ...saved.filter(version => version.auto)])
    const chosen = list.find(item => item.id === roundId) ?? list[0] ?? null
    setRound(chosen ? await get(`/api/projects/${projectId}/revisions/${chosen.id}`) : null)
  }, [projectId, roundId])
  useEffect(() => { load().catch(problem => setError(problem.message)) }, [load, refreshKey, signature])

  /** The letter as a Word file: its plainest LaTeX form, converted here in the browser like the paper itself (shared/docx). */
  async function letterDocx() {
    setWording(true)
    try {
      const source = await (await api('GET', `/api/projects/${projectId}/revisions/${round.id}/letter?format=doc`, undefined, { raw: true })).text()
      const { exportDocx, MIME } = await import('@shared/docx/index.js')
      const { bytes } = await exportDocx({ texts: { 'letter.tex': source }, main: 'letter.tex' })
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes], { type: MIME })), download: 'response-letter.docx' })
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
    } catch (problem) { setError(problem.message) } finally { setWording(false) }
  }

  if (!rounds) return <div className="panel-scroll" />
  const letterUrl = format => `/api/projects/${projectId}/revisions/${round.id}/letter?format=${format}&download`
  // Responses are written as they will stand once their proposals are accepted: the letter says how many are still open.
  const pendingProposals = (round?.reviewers ?? []).flatMap(reviewer => reviewer.points).reduce((sum, point) => sum + (point.proposals ?? 0), 0)
  const setMeta = async change => { try { setRound(await patch(`/api/projects/${projectId}/revisions/${round.id}`, change)) } catch (problem) { setError(problem.message) } }

  return (
    <div className="panel-scroll rev">
      {error && <div className="error-box small" onClick={() => setError('')}>{error}</div>}
      {(importing || !round) ? (
        canEdit
          ? <ImportForm projectId={projectId} versions={versions} suggested={`R${rounds.length + 1}`} onCancel={round ? () => setImporting(false) : null} onDone={made => { setImporting(false); choose(made.id); setRound(made); load().catch(() => {}) }} />
          : <p className="muted small">{t('revEmpty')}</p>
      ) : (
        <>
          <div className="row gap-s">
            <select className="small grow" aria-label={t('revRound')} value={round.id} onChange={event => choose(event.target.value)}>
              {rounds.map(item => <option key={item.id} value={item.id}>{item.title}{item.journal ? ` · ${item.journal}` : ''}</option>)}
            </select>
            {canEdit && <button className="small" onClick={() => setImporting(true)}><Plus size={12} />{t('revNew')}</button>}
            {canEdit && <button className="tiny ghost" title={t('delete')} onClick={async () => { if (!window.confirm(t('revDeleteRound'))) return; await del(`/api/projects/${projectId}/revisions/${round.id}`); choose(null); setRound(null); load().catch(() => {}) }}><Trash2 size={13} /></button>}
          </div>
          <div className="row gap-s small">
            <span className="muted grow" data-testid="rev-progress">{fill(t('revProgress'), { a: round.answered, n: round.total, c: round.changed })}</span>
            {canEdit && <button className="small" onClick={() => onAskAgent(`Work through the revision round "${round.title}": call revision_points, and for every point that has no response yet, find the passage, propose the change with propose_edit (comment_id = the point's thread) where the paper should change, and write the authors' response with revision_respond. Points that need a new experiment or the authors' decision: say so in the response and under the thread, and change nothing.`)}><Bot size={12} />{t('revAgentAll')}</button>}
          </div>

          <MarkedRow projectId={projectId} round={round} versions={versions} canEdit={canEdit} hasDesktop={hasDesktop} onChanged={() => load().catch(() => {})} />

          <div className="rev-block">
            <div className="row gap-s">
              <span className="strong small">{t('revLetter')}</span>
              {pendingProposals > 0 && <button className="tiny ghost rev-flag warn" data-testid="rev-letter-pending" title={t('revLetterPending')} onClick={() => onOpenPanel('review')}><GitPullRequestArrow size={12} />{pendingProposals}</button>}
              <span className="grow" />
              {['tex', 'md', 'txt'].map(format => <a key={format} className="button tiny" href={letterUrl(format)} download={`response-letter.${format}`}><Download size={11} />.{format}</a>)}
              <button className="tiny" disabled={wording} onClick={letterDocx}>{wording ? <Loader2 size={11} className="spin" /> : <Download size={11} />}.docx</button>
              <button className="tiny" onClick={async () => {
                const text = await (await api('GET', `/api/projects/${projectId}/revisions/${round.id}/letter?format=md`, undefined, { raw: true })).text()
                await navigator.clipboard.writeText(text)
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              }}><Copy size={11} />{copied ? t('revCopied') : t('revCopy')}</button>
            </div>
            {canEdit && (
              <details className="small">
                <summary className="muted">{t('revOpening')} / {t('revClosing')}</summary>
                <textarea className="small" rows={3} placeholder={t('revOpening')} defaultValue={round.opening} onBlur={event => event.target.value !== round.opening && setMeta({ opening: event.target.value })} />
                <textarea className="small" rows={2} placeholder={t('revClosing')} defaultValue={round.closing} onBlur={event => event.target.value !== round.closing && setMeta({ closing: event.target.value })} />
              </details>
            )}
          </div>

          {round.reviewers.map(reviewer => (
            <section key={`${reviewer.editor ? 'e' : 'r'}${reviewer.name}`}>
              <h4 className="section-label row gap-s">
                <span className="grow">{reviewer.name}</span>
                {canEdit && <button className="tiny ghost" title={t('revAddPoint')} onClick={() => setAdding({ reviewer: reviewer.name, editor: reviewer.editor, text: '' })}><Plus size={12} /></button>}
              </h4>
              {reviewer.points.map(point => <Point key={point.id} projectId={projectId} point={point} round={round} canEdit={canEdit} onSaved={setRound} onJump={onJump} onOpenPanel={onOpenPanel} onOpenThread={onOpenThread} onError={setError} />)}
              {adding && adding.reviewer === reviewer.name && adding.editor === reviewer.editor && (
                <form className="rev-point" onSubmit={async event => {
                  event.preventDefault()
                  try { setRound(await post(`/api/projects/${projectId}/revisions/${round.id}/points`, adding)); setAdding(null) } catch (problem) { setError(problem.message) }
                }}>
                  <textarea className="small" rows={3} autoFocus value={adding.text} onChange={event => setAdding({ ...adding, text: event.target.value })} />
                  <div className="row gap-s"><span className="grow" /><button type="button" className="small" onClick={() => setAdding(null)}>{t('cancel')}</button><button className="small primary" disabled={!adding.text.trim()}>{t('revAddPoint')}</button></div>
                </form>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  )
}
