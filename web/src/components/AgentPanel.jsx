import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Bot, CornerDownLeft, Hourglass, Loader2, Plug, RotateCcw, Sparkles, Wrench, X, Puzzle } from 'lucide-react'
import { del, get, post, relativeTime } from '../api.js'
import { localize, useI18n } from '../i18n.js'
import { ConnectAgent } from './ConnectAgent.jsx'
import { AgentPlugins } from './AgentPlugins.jsx'
import { ReviewCard } from './ReviewCard.jsx'
import { FileOfferCard } from './FileOfferCard.jsx'
import { slot } from '../plugins.js'

// A mark while someone else pays for this person's AI here, where a deployment decides that (web/src/plugins.js).
const AgentFunding = slot('AgentFunding')

function renderText(text) {
  // Minimal markdown: code spans, bold, and line breaks.
  return String(text).split('\n').map((line, index) => (
    <p key={index}>
      {line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, partIndex) =>
        part.startsWith('`') && part.endsWith('`') ? <code key={partIndex}>{part.slice(1, -1)}</code>
          : part.startsWith('**') && part.endsWith('**') ? <strong key={partIndex}>{part.slice(2, -2)}</strong> : part)}
    </p>
  ))
}

const toolLabel = (name, input) => {
  const target = input?.path ?? input?.query ?? input?.kind ?? ''
  return `${name}${target ? ` · ${target}` : ''}`
}

/**
 * The single place the user talks to the research agent. Whatever they are
 * looking at (file, selection, compile errors) travels with each message;
 * proposals the agent makes appear inline for review.
 *
 * On a server without a model (`state.outside`), a message waits for the
 * user's own agent, connected through the SDK: it is shown as waiting, then as
 * taken by that agent, whose replies arrive like the built-in agent's.
 */

export function AgentPanel({ projectId, state, context, onClearSelection, proposals, canEdit, onJump, onShowComment, presetRef }) {
  const { t, lang } = useI18n()
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [plugins, setPlugins] = useState(false)
  const [, tick] = useState(0)
  const scroller = useRef(null)
  const input = useRef(null)
  const { status, messages = [], busy, results = {}, requests = [], outside = null } = state
  // Requests go to an agent outside the server; `seen` is when one last asked for work.
  const listening = Boolean(outside?.seen) && Date.now() - Date.parse(outside.seen) < 90_000
  const canAsk = Boolean(status?.ready || outside)
  const waiting = new Map(requests.filter(request => request.messageId).map(request => [request.messageId, request]))

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }) }, [messages.length, busy])
  useEffect(() => {
    if (presetRef) presetRef.current = preset => { setText(preset); setTimeout(() => input.current?.focus(), 0) }
  }, [presetRef])
  // "Seen a minute ago" goes stale by itself.
  useEffect(() => {
    if (!outside?.seen) return undefined
    const timer = setInterval(() => tick(count => count + 1), 30_000)
    return () => clearInterval(timer)
  }, [outside?.seen])

  async function withdraw(request) {
    setError('')
    try { await del(`/api/projects/${projectId}/agent/requests/${request.id}`) } catch (problem) { setError(problem.message) }
  }

  async function send(message = text) {
    if (!message.trim() || busy) return
    setError('')
    try {
      await post(`/api/projects/${projectId}/agent/messages`, { text: message.trim() })
      setText('')
    } catch (problem) { setError(problem.message) }
  }

  const quick = [
    { label: t('quickPolish'), text: '请润色我选中的段落：保持原意、术语、公式、数值与引用不变，只提出最小修改。', needs: 'selection' },
    { label: t('quickExplain'), text: '请编译项目，解释每个错误的原因，并为能修复的错误提出修改。' },
    { label: t('quickReview'), text: '请以审稿人的角度审阅我当前打开的这一节，用 add_comment 留下 3–5 条具体、可执行的评论。' },
    { label: t('quickEvidence'), text: '请检查图谱：哪些声明缺少实验证据、哪些数值与记录的指标不一致？给出需要补充的运行或链接建议。' },
    { label: t('quickClaims'), text: '请通读论文，找出带有具体数值或结论的主要声明，用 ontology_add_claim 登记，并把已有的实验结果关联上。' },
  ]
  const openProposals = proposals.filter(proposal => proposal.status === 'open')

  return (
    <div className="panel agent-panel">
      {connecting && <ConnectAgent projectId={projectId} onClose={() => setConnecting(false)} />}
      {plugins && <AgentPlugins projectId={projectId} onClose={() => setPlugins(false)} />}
      <div className="panel-head">
        <Bot size={16} /><span className="strong">{t('agent')}</span>
        <span className={`status-dot ${status?.ready || listening ? 'ok' : outside ? 'wait' : 'off'}`} title={localize(status?.reason ?? '', lang)} />
        {outside && !status?.ready
          ? <span className="muted small agent-outside">{t('outsideAgent')}{outside.seen ? ` · ${relativeTime(outside.seen, lang)}` : ''}</span>
          : <span className="muted small">{status?.backend === 'dsh' ? 'DeepSeek Harness' : status?.backend === 'direct' ? 'DeepSeek API' : t('aiUnavailable')} · {status?.model}</span>}
        {AgentFunding && status?.ready && <AgentFunding projectId={projectId} busy={busy} />}
        <span className="grow" />
        <button className="ghost tiny" title={t('agentPlugins')} onClick={() => setPlugins(true)}><Puzzle size={13} /></button>
        <button className="ghost tiny" title={t('connectAgent')} onClick={() => setConnecting(true)}><Plug size={13} /></button>
        <button className="ghost tiny" title={t('resetChat')} onClick={() => del(`/api/projects/${projectId}/agent`)}><RotateCcw size={13} /></button>
      </div>
      {!status?.ready && !outside && status?.reason && <div className="warn-box small">{status.reason}</div>}
      <div className="agent-scroll" ref={scroller}>
        {messages.length === 0 && (
          <div className="agent-empty">
            <Sparkles size={22} />
            <p className="muted small">{t('agentPlaceholder')}</p>
          </div>
        )}
        {messages.map(message => {
          if (message.role === 'user') {
            const request = waiting.get(message.id)
            return (
              <div key={message.id} className="msg user">
                {message.content.context?.selection && <div className="msg-context small">↳ {message.content.context.selection.file}:{message.content.context.selection.fromLine}–{message.content.context.selection.toLine}</div>}
                {renderText(message.content.text)}
                {request && (
                  <div className={`msg-request small ${request.status}`}>
                    {request.status === 'taken' ? <><Loader2 size={11} className="spin" /> {request.takenBy}</> : <><Hourglass size={11} /> {t('waitingOutside')}</>}
                    <button className="chip-x" title={t('withdraw')} onClick={() => withdraw(request)}><X size={11} /></button>
                  </div>
                )}
              </div>
            )
          }
          if (message.role === 'tool') {
            // A note from an outside agent on what it is doing has no result to wait for.
            const result = message.content.note ? { ok: true } : results[message.content.id]
            return (
              <div key={message.id} className={`msg tool ${result ? (result.ok ? 'ok' : 'fail') : 'running'}`}>
                <Wrench size={12} /> <span>{toolLabel(message.content.name, message.content.input)}</span>
                {result && !result.ok && <span className="tool-error" title={result.preview}>{result.preview.slice(0, 120)}</span>}
              </div>
            )
          }
          if (message.role === 'error') return <div key={message.id} className="msg error"><AlertCircle size={13} /> {message.content.text}</div>
          return <div key={message.id} className="msg assistant">{renderText(message.content.text)}</div>
        })}
        {busy && <div className="msg thinking"><Loader2 size={14} className="spin" /> {t('thinking')}</div>}
        {openProposals.slice(0, 6).map(proposal => <ReviewCard key={proposal.id} compact projectId={projectId} proposal={proposal} canEdit={canEdit} onJump={onJump} onShowComment={onShowComment} />)}
      </div>
      <div className="agent-compose">
        <div className="context-row small">
          <span className="muted">{t('context')}:</span>
          {context.file && <span className="chip">{context.file}{context.line ? `:${context.line}` : ''}</span>}
          {context.selection
            ? <span className="chip accent">{t('selection')} {context.selection.fromLine}–{context.selection.toLine}<button className="chip-x" onClick={onClearSelection}><X size={10} /></button></span>
            : <span className="muted">{t('noSelection')}</span>}
        </div>
        <div className="quick-row">
          {quick.map(item => (
            <button key={item.label} className="chip-button" disabled={busy || !canAsk || !canEdit || (item.needs === 'selection' && !context.selection)} onClick={() => send(item.text)}>{item.label}</button>
          ))}
        </div>
        {error && <div className="error-box small">{error}</div>}
        <div className="compose-box">
          <textarea ref={input} rows={3} value={text} disabled={!canEdit} placeholder={t('agentPlaceholder')} onChange={event => setText(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
          <button className="primary send" disabled={busy || !text.trim() || !canAsk || !canEdit} onClick={() => send()}><CornerDownLeft size={15} /></button>
        </div>
        {openProposals.length > 6 && <p className="small muted">+{openProposals.length - 6} {t('review')}</p>}
      </div>
    </div>
  )
}

export function ReviewPanel({ projectId, proposals, canEdit, onJump, onShowComment }) {
  const { t } = useI18n()
  const open = proposals.filter(proposal => proposal.status === 'open')
  // Whole files agents offered (a figure their code made): read again whenever the proposals change.
  const [offers, setOffers] = useState([])
  useEffect(() => { get(`/api/projects/${projectId}/file-proposals`).then(setOffers).catch(() => setOffers([])) }, [projectId, proposals])
  return (
    <div className="panel">
      <div className="panel-head"><span className="strong">{t('review')}</span><span className="badge">{open.length + offers.length}</span></div>
      <div className="panel-scroll">
        {!open.length && !offers.length && <p className="muted small pad">{t('noProposals')}</p>}
        {offers.map(offer => <FileOfferCard key={offer.id} projectId={projectId} offer={offer} canEdit={canEdit} />)}
        {open.map(proposal => <ReviewCard key={proposal.id} projectId={projectId} proposal={proposal} canEdit={canEdit} onJump={onJump} onShowComment={onShowComment} />)}
      </div>
    </div>
  )
}
