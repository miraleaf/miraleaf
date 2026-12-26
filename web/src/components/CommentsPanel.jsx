import { AiReply } from './AiReply.jsx'
import { useState } from 'react'
import { ArrowUp, Check, FilePen, MessageSquarePlus, RotateCcw, Sparkles, Trash2 } from 'lucide-react'
import { del, patch, post } from '../api.js'
import { useI18n } from '../i18n.js'

import { byline } from '../commentIdentity.js'
import './commentThreads.css'

function Person({ entry, lang }) {
  const { full, name, colour, initial, time } = byline(entry, lang)
  return <div className="thread-person" title={full}>
    <span className="monogram" aria-hidden style={{ backgroundColor: colour }}>{initial}</span>
    <span className="identity"><b>{name}</b>{entry.byAgent && <span className="bot-label">AI</span>}
      <time dateTime={entry.created} title={new Date(entry.created).toLocaleString()}>{time}</time>
    </span>
  </div>
}

function Body({ text, lang, byAgent }) {
  const [expanded, expand] = useState(false)
  const long = text.length > 245
  const cut = Math.max(180, text.lastIndexOf(' ', 235))
  return <div className="comment-body">{byAgent
    ? <AiReply className={long && !expanded ? 'ai-preview' : ''}>{text}</AiReply>
    : long && !expanded ? text.slice(0, cut) + '…' : text}
    {long && <button className="link small" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {lang === 'zh' ? expanded ? '收起' : '展开全文' : expanded ? 'Show less' : 'Show more'}
    </button>}
  </div>
}

export function CommentsPanel({ draft, setDraft, replies, setReplies, projectId, comments, selection, currentFile, onJump, activeId, me, role, agentBusy, onShowProposal }) {
  const { t, lang } = useI18n()
  const [adding, setAdding] = useState(false)
  const [sending, setSending] = useState({})
  const [showResolved, setShowResolved] = useState(false)
  const [error, setError] = useState('')
  // The thread someone was sent to is shown even when it is resolved.
  const visible = comments.filter(comment => showResolved || !comment.resolved || comment.id === activeId)

  async function add() {
    if (!selection || !draft.trim() || adding) return
    setError('')
    setAdding(true)
    try {
      await post(`/api/projects/${projectId}/comments`, { fileId: currentFile.id, start: selection.start, end: selection.end, quote: selection.text.slice(0, 4000), content: draft.trim() })
      setDraft(current => current === draft ? '' : current)
    } catch (problem) { setError(problem.message) }
    finally { setAdding(false) }
  }

  /** Reply in a thread; a reply that mentions @agent hands the thread to the agent. */
  async function reply(comment) {
    const draftReply = replies[comment.id]
    const content = draftReply?.trim()
    if (!content || sending[comment.id]) return
    setSending(current => ({ ...current, [comment.id]: true }))
    setError('')
    try {
      const sent = await post(`/api/projects/${projectId}/comments/${comment.id}/replies`, { content })
      setReplies(current => current[comment.id] === draftReply ? { ...current, [comment.id]: '' } : current)
      // 'queued': the server has no model, the thread waits for the user's own agent.
      if (sent?.agent && sent.agent !== 'started' && sent.agent !== 'queued') setError(t(sent.agent === 'busy' ? 'agentBusyNow' : sent.agent === 'forbidden' ? 'agentEditorsOnly' : sent.agent === 'quota' ? 'agentQuota' : 'agentUnavailable'))
    } catch (problem) { setError(problem.message) }
    finally { setSending(current => ({ ...current, [comment.id]: false })) }
  }

  async function askAgent(comment) {
    setError('')
    try { await post(`/api/projects/${projectId}/comments/${comment.id}/agent`, {}) } catch (problem) { setError(problem.message) }
  }

  return (
    <div className="panel discussion-panel">
      <div className="panel-head">
        <span className="strong">{t('comments')}</span><span className="badge">{comments.filter(comment => !comment.resolved).length}</span>
        <span className="grow" />
        <label className="small muted row gap-s"><input type="checkbox" checked={showResolved} onChange={event => setShowResolved(event.target.checked)} />{t('showResolved')}</label>
      </div>
      {!selection && !draft ? <div className="new-thread-hint">{t('selectTextToComment')}</div> : <div className="comment-compose">
        {selection ? <blockquote className="small">{selection.text.slice(0, 220)}</blockquote> : <p className="muted small">{t('selectTextToComment')}</p>}
        <textarea rows={2} value={draft} placeholder={t('commentPlaceholder')} disabled={!selection} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); add() } }} />
        <button className="small primary" disabled={adding || !selection || !draft.trim()} onClick={add}><MessageSquarePlus size={13} />{t('addComment')}</button>
      </div>}
      {error && <div role="alert" className="error-box small">{error}</div>}
      <div className="panel-scroll">
        {visible.map(comment => (
          <div key={comment.id} className={`comment ${comment.resolved ? 'resolved' : ''} ${activeId === comment.id ? 'active' : ''}`} id={`comment-${comment.id}`}>
            <div className="comment-head small">
              <Person entry={comment} lang={lang} />
              {(role !== 'viewer' || comment.author === me.user.id) && (
                <button className="tiny ghost" title={comment.resolved ? t('reopen') : t('resolve')} onClick={() => patch(`/api/projects/${projectId}/comments/${comment.id}`, { resolved: !comment.resolved })}>
                  {comment.resolved ? <RotateCcw size={12} /> : <Check size={12} />}
                </button>
              )}
              {(comment.author === me.user.id || role === 'owner') && (
                <button className="tiny ghost danger" title={t('delete')} onClick={() => del(`/api/projects/${projectId}/comments/${comment.id}`)}><Trash2 size={12} /></button>
              )}
            </div>
            {(comment.fileId || comment.quote) && <button className={`excerpt ${comment.current === null ? 'stale' : ''}`}
              disabled={!comment.path} onClick={() => onJump(comment.path, comment.line, comment)}>
              {(comment.current || comment.quote).slice(0, 240)}
            </button>}
            <Body byAgent={comment.byAgent} text={comment.content} lang={lang} />
            {comment.replies.length > 0 && <div className="reply-stack">
              {comment.replies.map(entry => <div key={entry.id}>
                <Person entry={entry} lang={lang} />
                <Body byAgent={entry.byAgent} text={entry.content} lang={lang} />
              </div>)}
            </div>}
            {comment.proposals.filter(proposal => proposal.status === 'open').map(proposal => (
              <button key={proposal.id} className="comment-proposal small" onClick={() => onShowProposal(proposal, comment)}><FilePen size={12} />{t('proposedChange')} · {proposal.path}</button>
            ))}
            {/* A proposal the agent replaced with a newer one (superseded) was neither accepted nor rejected. */}
            {comment.proposals.length > 0 && comment.proposals.every(proposal => proposal.status !== 'open') && comment.proposals.some(proposal => proposal.applied > 0 || proposal.status === 'rejected') && (
              <div className="muted small">{t(comment.proposals.some(proposal => proposal.applied > 0) ? 'proposalSettled' : 'proposalRejected')}</div>
            )}
            <div className="thread-foot small">
              {comment.path && <button className="link line-ref" onClick={() => onJump(comment.path, comment.line, comment)}>{comment.path}{comment.line ? `:${comment.line}` : ''}</button>}
              <span className="grow" />
              {comment.resolved && <span className="state"><Check size={13} />{lang === 'zh' ? '已解决' : 'Resolved'}</span>}
            </div>
            <div className="comment-actions">
              <textarea rows={Math.min(6, 1 + Math.floor((replies[comment.id]?.length || 0) / 39))} aria-label={t('reply')} aria-busy={!!sending[comment.id]}
                placeholder={me.user.visitor || role === 'viewer' ? t('reply') : t('replyOrAgent')} value={replies[comment.id] ?? ''}
                onChange={event => { const value = event.target.value; setReplies(old => ({ ...old, [comment.id]: value })) }}
                onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); reply(comment) } }} />
              {!me.user.visitor && role !== 'viewer' && !comment.resolved && (
                <button className="tiny ghost" title={t('askAgentResolve')} disabled={agentBusy} onClick={() => askAgent(comment)}><Sparkles size={12} /></button>
              )}
              <button className="primary send" title={t('reply')} aria-label={t('reply')} disabled={sending[comment.id] || !replies[comment.id]?.trim()} onClick={() => reply(comment)}><ArrowUp size={16} /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
