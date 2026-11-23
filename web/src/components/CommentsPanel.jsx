import { useState } from 'react'
import { Bot, Check, FilePen, MessageSquarePlus, RotateCcw, Sparkles, Trash2 } from 'lucide-react'
import { del, patch, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'

export function CommentsPanel({ projectId, comments, selection, currentFile, onJump, activeId, me, role, agentBusy, onShowProposal }) {
  const { t, lang } = useI18n()
  const [draft, setDraft] = useState('')
  const [replies, setReplies] = useState({})
  const [showResolved, setShowResolved] = useState(false)
  const [error, setError] = useState('')
  // The thread someone was sent to is shown even when it is resolved.
  const visible = comments.filter(comment => showResolved || !comment.resolved || comment.id === activeId)

  async function add() {
    if (!selection || !draft.trim()) return
    try {
      await post(`/api/projects/${projectId}/comments`, { fileId: currentFile.id, start: selection.start, end: selection.end, quote: selection.text.slice(0, 4000), content: draft.trim() })
      setDraft('')
    } catch (problem) { setError(problem.message) }
  }

  /** Reply in a thread; a reply that mentions @agent hands the thread to the agent. */
  async function reply(comment) {
    const content = replies[comment.id]?.trim()
    if (!content) return
    setError('')
    try {
      const sent = await post(`/api/projects/${projectId}/comments/${comment.id}/replies`, { content })
      setReplies(current => ({ ...current, [comment.id]: '' }))
      // 'queued': the server has no model, the thread waits for the user's own agent.
      if (sent?.agent && sent.agent !== 'started' && sent.agent !== 'queued') setError(t(sent.agent === 'busy' ? 'agentBusyNow' : sent.agent === 'forbidden' ? 'agentEditorsOnly' : sent.agent === 'quota' ? 'agentQuota' : 'agentUnavailable'))
    } catch (problem) { setError(problem.message) }
  }

  async function askAgent(comment) {
    setError('')
    try { await post(`/api/projects/${projectId}/comments/${comment.id}/agent`, {}) } catch (problem) { setError(problem.message) }
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <span className="strong">{t('comments')}</span><span className="badge">{comments.filter(comment => !comment.resolved).length}</span>
        <span className="grow" />
        <label className="small muted row gap-s"><input type="checkbox" checked={showResolved} onChange={event => setShowResolved(event.target.checked)} />{t('showResolved')}</label>
      </div>
      <div className="comment-compose">
        {selection ? <blockquote className="small">{selection.text.slice(0, 220)}</blockquote> : <p className="muted small">{t('selectTextToComment')}</p>}
        <textarea rows={2} value={draft} placeholder={t('commentPlaceholder')} disabled={!selection} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) add() }} />
        <button className="small primary" disabled={!selection || !draft.trim()} onClick={add}><MessageSquarePlus size={13} />{t('addComment')}</button>
        {error && <div className="error-box small">{error}</div>}
      </div>
      <div className="panel-scroll">
        {visible.map(comment => (
          <div key={comment.id} className={`comment ${comment.resolved ? 'resolved' : ''} ${activeId === comment.id ? 'active' : ''}`} id={`comment-${comment.id}`}>
            <div className="comment-head small">
              {comment.byAgent ? <Bot size={13} /> : null}<span className="strong">{comment.authorName}</span>
              <span className="muted">{relativeTime(comment.created, lang)}</span>
              <span className="grow" />
              {comment.path && <button className="link small" onClick={() => onJump(comment.path, comment.line, comment)}>{comment.path}{comment.line ? `:${comment.line}` : ''}</button>}
            </div>
            {/* A thread about the paper as a whole (a reviewer's point) is anchored nowhere and quotes nothing. */}
            {(comment.fileId || comment.quote) && <blockquote className={`small ${comment.current === null ? 'stale' : ''}`}>{(comment.current ?? comment.quote).slice(0, 240)}</blockquote>}
            <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{comment.content}</p>
            {comment.replies.map(reply => (
              <div key={reply.id} className="reply small">{reply.byAgent ? <Bot size={12} /> : null}<span className="strong">{reply.authorName}</span> {reply.content}</div>
            ))}
            {comment.proposals.filter(proposal => proposal.status === 'open').map(proposal => (
              <button key={proposal.id} className="comment-proposal small" onClick={() => onShowProposal(proposal, comment)}><FilePen size={12} />{t('proposedChange')} · {proposal.path}</button>
            ))}
            {comment.proposals.length > 0 && comment.proposals.every(proposal => proposal.status !== 'open') && (
              <div className="muted small">{t(comment.proposals.some(proposal => proposal.applied > 0) ? 'proposalSettled' : 'proposalRejected')}</div>
            )}
            <div className="comment-actions">
              <input className="small" placeholder={role === 'viewer' ? t('reply') : t('replyOrAgent')} value={replies[comment.id] ?? ''} onChange={event => setReplies({ ...replies, [comment.id]: event.target.value })}
                onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) reply(comment) }} />
              {role !== 'viewer' && !comment.resolved && (
                <button className="tiny ghost" title={t('askAgentResolve')} disabled={agentBusy} onClick={() => askAgent(comment)}><Sparkles size={12} /></button>
              )}
              {(role !== 'viewer' || comment.author === me.user.id) && (
                <button className="tiny ghost" title={comment.resolved ? t('reopen') : t('resolve')} onClick={() => patch(`/api/projects/${projectId}/comments/${comment.id}`, { resolved: !comment.resolved })}>
                  {comment.resolved ? <RotateCcw size={12} /> : <Check size={12} />}
                </button>
              )}
              {(comment.author === me.user.id || role === 'owner') && (
                <button className="tiny ghost danger" title={t('delete')} onClick={() => del(`/api/projects/${projectId}/comments/${comment.id}`)}><Trash2 size={12} /></button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
