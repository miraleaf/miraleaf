import { AiReply } from './AiReply.jsx'
import { Fragment, useState } from 'react'
import { AlertTriangle, Check, FileText, MessageSquare, X } from 'lucide-react'
import { post } from '../api.js'
import { useI18n } from '../i18n.js'
import { wordChanges } from '../../../shared/align.js'
import { reviewParts } from '../../../shared/hunks.js'

/**
 * One side of a hunk with the words that differ marked. Lines that were rewritten
 * beyond recognition are shown whole: marking nearly every word helps nobody.
 */
function Side({ text, other, className }) {
  if (!text) return null
  const changes = other ? wordChanges(text, other).filter(change => change.end > change.start) : []
  const marked = changes.reduce((sum, change) => sum + change.end - change.start, 0)
  // Nothing of this side differs (the other only adds or only drops words): show it as it is.
  if (other && !changes.length) return <div className={className}>{text}</div>
  if (!changes.length || marked > text.length * 0.7) return <div className={`${className} whole`}>{text}</div>
  const parts = []
  let at = 0
  for (const [index, change] of changes.entries()) {
    if (change.start > at) parts.push(text.slice(at, change.start))
    parts.push(<span key={index} className="w">{text.slice(change.start, change.end)}</span>)
    at = change.end
  }
  if (at < text.length) parts.push(text.slice(at))
  return <div className={className}>{parts}</div>
}

function Context({ lines }) {
  if (!lines.length) return null
  const visible = lines.length > 5 ? [...lines.slice(0, 2), '…', ...lines.slice(-2)] : lines
  return visible.map((line, i) => <div key={i} className="ctx">{line || ' '}</div>)
}

function hunkLocation(hunk, lang) {
  const first = hunk.oldStart + 1
  const range = hunk.table && hunk.oldEnd > first
  const lines = range ? first + '–' + hunk.oldEnd : first
  if (lang === 'zh') return (hunk.table ? '表格 · ' : '') + '第 ' + lines + ' 行'
  return (hunk.table ? 'Table · ' : '') + (range ? 'Lines ' : 'Line ') + lines
}

/** A proposal rendered as red/green hunks with the changed words marked, each accepted or rejected on its own. */
export function ReviewCard({ projectId, proposal, canEdit, onJump, onShowComment, compact = false }) {
  const { t, lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [conflicts, setConflicts] = useState({})
  const [error, setError] = useState('')

  async function decide(action, hunk) {
    setBusy(true)
    setError('')
    try {
      const result = await post(`/api/projects/${projectId}/proposals/${proposal.id}/${action}`, { hunk })
      if (action === 'accept') {
        const failed = (result.outcomes ?? []).filter(outcome => !outcome.ok)
        if (failed.length) setConflicts(Object.fromEntries(failed.map(outcome => [outcome.hunk, outcome.reason])))
      }
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }

  const changed = Object.entries(proposal.checks?.groups ?? {}).filter(([, group]) => !group.ok)
  return (
    <div className={`review-card ${compact ? 'compact' : ''}`} id={`proposal-${proposal.id}`}>
      <div className="review-head">
        <button className="link strong" onClick={() => onJump?.(proposal.path, (proposal.hunks[0]?.oldStart ?? 0) + 1, proposal)}><FileText size={14} />{proposal.path}</button>
        <span className="muted small" title={proposal.source === 'agent' ? proposal.authorName : undefined}>{proposal.source === 'agent' ? proposal.agentLabel ?? 'Agent' : proposal.authorName ?? proposal.source}</span>
        {proposal.commentId && onShowComment && <button className="link small" title={t('answersComment')} onClick={() => onShowComment(proposal.commentId)}><MessageSquare size={12} />{t('answersComment')}</button>}
        <span className="grow" />
        {canEdit && proposal.status === 'open' && (
          <>
            <button className="small accept" disabled={busy} onClick={() => decide('accept', 'all')}><Check size={13} />{t('acceptAll')}</button>
            <button className="small ghost" disabled={busy} onClick={() => decide('reject', 'all')}><X size={13} />{t('rejectAll')}</button>
          </>
        )}
      </div>
      {proposal.rationale && (proposal.source === 'agent'
        ? <AiReply className="review-rationale small">{proposal.rationale}</AiReply>
        : <p className="review-rationale small">{proposal.rationale}</p>)}
      {changed.length > 0 && (
        <div className="warn-box small"><AlertTriangle size={13} /> {t('checksFailed')}: {changed.map(([key, group]) => `${key} −${group.missing.length}/+${group.extra.length}`).join(' · ')}</div>
      )}
      {error && <div className="error-box small">{error}</div>}
      {proposal.hunks.map((hunk, index) => (
        <div key={`${index}-${hunk.oldStart}`} className="hunk">
          <div className="hunk-head small">
            <button className="link muted" onClick={() => onJump?.(proposal.path, hunk.oldStart + 1, proposal, hunk.index)}>
              {hunkLocation(hunk, lang)}
            </button>
            {conflicts[index] && <span className="conflict"><AlertTriangle size={12} /> {t('conflict')}</span>}
            <span className="grow" />
            {canEdit && proposal.status === 'open' && (
              <>
                <button className="tiny accept" disabled={busy} onClick={() => decide('accept', index)} title={t('accept')}><Check size={12} /></button>
                <button className="tiny ghost" disabled={busy} onClick={() => decide('reject', index)} title={t('reject')}><X size={12} /></button>
              </>
            )}
          </div>
          <pre className="hunk-body">
            {reviewParts(hunk).map((part, partIndex) => (
              <Fragment key={partIndex}>
                <Context lines={part.before} />
                <Side className="del" text={part.removed.join('\n')} other={part.added.join('\n')} />
                <Side className="add" text={part.added.join('\n')} other={part.removed.join('\n')} />
                <Context lines={part.after} />
              </Fragment>
            ))}
          </pre>
        </div>
      ))}
    </div>
  )
}
