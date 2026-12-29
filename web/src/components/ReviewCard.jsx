import { AiReply } from './AiReply.jsx'
import { Fragment, useState } from 'react'
import { AlertTriangle, Check, FileText, MessageSquare, X } from 'lucide-react'
import { checks, decideEdit } from '../reviewActions.js'
import { hasDesktop } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { DiffSide } from './DiffSide.jsx'
import { reviewParts } from '../../../shared/hunks.js'

function Context({ lines }) {
  if (!lines.length) return null
  const visible = lines.length > 5 ? [...lines.slice(0, 2), '…', ...lines.slice(-2)] : lines
  return visible.map((line, i) => <div key={i} className="ctx">{line || ' '}</div>)
}

function hunkLocation(hunk, lang) {
  const first = hunk.oldStart + 1
  const range = hunk.oldEnd > first
  const lines = range ? first + '–' + hunk.oldEnd : first
  if (lang === 'zh') return (hunk.table ? '表格 · ' : '') + '第 ' + lines + ' 行'
  return (hunk.table ? 'Table · ' : '') + (range ? 'Lines ' : 'Line ') + lines
}

/** A proposal rendered as red/green hunks with the changed words marked, each accepted or rejected on its own. */
export function ReviewCard({ projectId, proposal, canEdit, onJump, onShowComment, compact = false, toggle, selected, limit, compiling, batchBusy }) {
  const { t, lang } = useI18n()
  const [saving, setBusy] = useState(false)
  const busy = saving || batchBusy
  const zh = lang === 'zh'
  const isAgent = proposal.source === 'agent'
  const shortcuts = zh ? '选中修改后，Alt + Enter 接受，Alt + Backspace 拒绝' : 'Focus an edit, Alt + Enter to accept, Alt + Backspace to reject'
  const [conflicts, setConflicts] = useState({})
  const [error, setError] = useState('')

  async function decide(action, hunk, verify = false) {
    setConflicts({})
    setBusy(true)
    setError('')
    try {
      const result = await decideEdit(projectId, proposal, action, hunk, verify)
      if (action === 'accept') {
        const failed = (result.outcomes ?? []).filter(outcome => !outcome.ok)
        if (failed.length) setConflicts(Object.fromEntries(failed.map((_, index) => [
          hunk === 'all' ? index : hunk, result.proposal.updated,
        ])))
      }
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }

  const changed = checks(proposal)
  const labels = zh ? { formulas: '公式', numbers: '数字', labels: '标签', refs: '交叉引用', cites: '文献引用' }
    : { formulas: 'Equations', numbers: 'Numbers', labels: 'Labels', refs: 'References', cites: 'Citations' }
  const total = proposal.hunks.length
  const single = isAgent && total === 1
  const tables = proposal.hunks.filter(h => h.table).length
  const stats = proposal.hunks.reduce((n, h) => [n[0] + h.added.length, n[1] + h.removed.length], [0, 0])
  function shortcut(event, index) {
    if (busy || event.target !== event.currentTarget || !event.altKey || event.repeat || event.isComposing ||
        event.ctrlKey || event.metaKey || event.shiftKey || !['Enter', 'Backspace'].includes(event.key)) return
    event.preventDefault()
    decide(event.key === 'Enter' ? 'accept' : 'reject', index)
  }
  return (
    <div className={`review-card ${compact ? 'compact' : ''}`} id={`proposal-${proposal.id}`}>
      <div className="review-head">
        {canEdit && toggle && <input type="checkbox" aria-label={(zh ? '选择 ' : 'Select ') + proposal.path}
          disabled={busy || (limit && !selected)} checked={selected} onChange={toggle}/>}
        <button className="link strong" onClick={() => onJump?.(proposal.path, (proposal.hunks[0]?.oldStart ?? 0) + 1, proposal)}><FileText size={14} />{proposal.path}</button>
        <span className="muted small" title={proposal.source === 'agent' ? proposal.authorName : undefined}>{proposal.source === 'agent' ? proposal.agentLabel ?? 'Agent' : proposal.authorName ?? proposal.source}</span>
        {proposal.commentId && onShowComment && <button className="link small" title={t('answersComment')} onClick={() => onShowComment(proposal.commentId)}><MessageSquare size={12} />{t('answersComment')}</button>}
        <span className="grow" />
        {canEdit && !single && proposal.status === 'open' && (
          <>
            <button className="small accept" disabled={busy} onClick={() => decide('accept', 'all')}><Check size={13} />{t('acceptAll')}</button>
            <button className="small ghost" disabled={busy} onClick={() => decide('reject', 'all')}><X size={13} />{t('rejectAll')}</button>
          </>
        )}
      </div>
      {isAgent && <div className="review-summary small muted">
        <span>{zh ? `${total} 处修改` : `${total} edit${total === 1 ? '' : 's'}`} · +{stats[0]} −{stats[1]}{tables > 0 && (zh ? ` · ${tables} 个表格` : ` · ${tables} table(s)`)}</span>
        {canEdit && hasDesktop && <button className="link small" disabled={busy || compiling} onClick={() => decide('accept', 'all', true)}>
          {zh ? '接受此建议并验证' : 'Accept & verify'}
        </button>}
      </div>}
      {proposal.rationale && (proposal.source === 'agent'
        ? <AiReply className="review-rationale small">{proposal.rationale}</AiReply>
        : <p className="review-rationale small">{proposal.rationale}</p>)}
      {changed.length > 0 && (
        <details className="warn-box small review-checks">
          <summary><AlertTriangle size={13}/> {zh ? '请核对' : 'Check'} {changed.map(([key]) => labels[key] ?? key).join(' · ')}</summary>
          {changed.map(([key, group]) => <div key={key}>
            <strong>{labels[key] ?? key}</strong>
            {[['−', group.missing], ['+', group.extra]].map(([sign, values]) => values.length > 0 &&
              <div key={sign}>{sign} {values.slice(0, 4).map(value => String(value).slice(0, 90)).join(' · ')}{values.length > 4 && ' …'}</div>)}
          </div>)}
        </details>
      )}
      {error && <div className="error-box small">{error}</div>}
      {proposal.hunks.map((hunk, index) => (
        <div key={`${index}-${hunk.oldStart}`} className="hunk" {...(canEdit && isAgent && proposal.status === 'open' ? {
          tabIndex: 0, title: shortcuts, 'aria-keyshortcuts': 'Alt+Enter Alt+Backspace',
          onKeyDown: event => shortcut(event, index),
        } : {})}>
          <div className="hunk-head small">
            <button className="link muted" onClick={() => onJump?.(proposal.path, hunk.oldStart + 1, proposal, hunk.index)}>
              {hunkLocation(hunk, lang)}
            </button>
            {conflicts[index] && conflicts[index] === proposal.updated && <span className="conflict"><AlertTriangle size={12} /> {t('conflict')}</span>}
            <span className="grow" />
            {canEdit && proposal.status === 'open' && (
              <>
                <button className="tiny accept" disabled={busy} onClick={() => decide('accept', index)} title={t('accept')}><Check size={12} />{single && t('accept')}</button>
                <button className="tiny ghost" disabled={busy} onClick={() => decide('reject', index)} title={t('reject')}><X size={12} />{single && t('reject')}</button>
              </>
            )}
          </div>
          {canEdit && isAgent && <div className="hunk-shortcuts small muted">{shortcuts}</div>}
          <pre className="hunk-body">
            {reviewParts(hunk).map((part, partIndex) => (
              <Fragment key={partIndex}>
                <Context lines={part.before} />
                <DiffSide className="del" text={part.removed.join('\n')} other={part.added.join('\n')} />
                <DiffSide className="add" text={part.added.join('\n')} other={part.removed.join('\n')} />
                <Context lines={part.after} />
              </Fragment>
            ))}
          </pre>
        </div>
      ))}
    </div>
  )
}
