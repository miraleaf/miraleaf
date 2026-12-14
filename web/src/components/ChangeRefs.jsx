import { useMemo, useState } from 'react'
import { AlertTriangle, Check, FilePen, X } from 'lucide-react'
import { post } from '../api.js'
import { useI18n } from '../i18n.js'
import { headingBefore } from '@shared/revision.js'

const plain = text => text.replace(/%.*$/gm, '').replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?|[{}$~]/g, ' ').replace(/\s+/g, ' ').trim()

/** Where a hunk stands, as a reader names the place: the abstract, or the heading it is under. */
function placeOf(base, line, t) {
  if (!base) return ''
  const above = base.split('\n').slice(0, line + 1).join('\n')
  if (above.lastIndexOf('\\begin{abstract}') > above.lastIndexOf('\\end{abstract}')) return t('refAbstract')
  return plain(headingBefore(base, line))
}

/**
 * What the agents proposed and nobody settled yet, in the agent's conversation: one line per changed passage, each a
 * link to the place on the page (the Visual page shows the change there, with its accept and reject; the source
 * editor marks it). The change itself is not repeated here: the page shows it.
 */
export function ChangeRefs({ projectId, proposals, canEdit, onJump, onOpenReview, limit = 12 }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState('')
  const [failed, setFailed] = useState({})
  const rows = useMemo(() => proposals.flatMap(proposal => proposal.hunks.map(hunk => ({
    proposal, hunk, key: `${proposal.id}:${hunk.index}`,
    // Lines added between two lines belong to what stands before them.
    place: placeOf(proposal.base, hunk.removed.length ? hunk.oldStart : Math.max(0, hunk.oldStart - 1), t),
    words: plain((hunk.removed.length ? hunk.removed : hunk.added).join(' ')).slice(0, 90),
  }))), [proposals, t])
  if (!rows.length) return null

  async function decide(action, row) {
    setBusy(row.key)
    try {
      const result = await post(`/api/projects/${projectId}/proposals/${row.proposal.id}/${action}`, { hunk: row.hunk.index })
      const refused = (result.outcomes ?? []).find(outcome => !outcome.ok)
      setFailed(state => ({ ...state, [row.key]: refused ? refused.reason ?? t('conflict') : undefined }))
    } catch (problem) { setFailed(state => ({ ...state, [row.key]: problem.message })) } finally { setBusy('') }
  }

  return (
    <div className="change-refs">
      <div className="change-refs-head small muted"><FilePen size={12} />{t('refChanges')} · {rows.length}</div>
      {rows.slice(0, limit).map(row => (
        <div key={row.key} className="change-ref small" data-hunk={row.key}>
          <button className="link change-ref-link" style={{ display: 'block' }} title={`${row.proposal.path}:${row.hunk.oldStart + 1}${row.proposal.rationale ? `\n${row.proposal.rationale}` : ''}`}
            onClick={() => onJump?.(row.proposal.path, row.hunk.oldStart + 1, row.proposal, row.hunk.index)}>
            <span className="strong">{row.proposal.agentLabel && row.proposal.agentLabel + ' · '}{row.place || row.proposal.path.split('/').pop()}</span>
            <span className="muted"> · L{row.hunk.oldStart + 1}</span>
            {row.proposal.rationale && row.hunk.index === 0 && <span style={{ display: 'block', whiteSpace: 'normal', lineHeight: 1.45 }}>{row.proposal.rationale.slice(0, 130)}{row.proposal.rationale.length > 130 ? '…' : ''}</span>}
            {row.words && <span className="change-ref-words"> {row.words}</span>}
          </button>
          {failed[row.key] && <span className="conflict" title={failed[row.key]}><AlertTriangle size={12} /></span>}
          {canEdit && (
            <>
              <button className="tiny accept" disabled={busy === row.key} title={t('accept')} onClick={() => decide('accept', row)}><Check size={12} /></button>
              <button className="tiny ghost" disabled={busy === row.key} title={t('reject')} onClick={() => decide('reject', row)}><X size={12} /></button>
            </>
          )}
        </div>
      ))}
      {rows.length > limit && <button className="link small" onClick={onOpenReview}>+{rows.length - limit} · {t('review')}</button>}
    </div>
  )
}
