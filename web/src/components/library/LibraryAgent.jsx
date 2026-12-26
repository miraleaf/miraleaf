import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, Bot, Clock3, FileText, LockKeyhole, MessagesSquare, Plug, RotateCcw, X } from 'lucide-react'
import { del, get, post, watchAccount } from '../../api.js'
import { useI18n } from '../../i18n.js'
import { AiReply } from '../AiReply.jsx'
import { ConnectAgent } from '../ConnectAgent.jsx'
import { Modal } from '../Modal.jsx'
import './libraryAgent.css'

function Turn({ turn, onCancel, onRestore, onRead, busy }) {
  const { t } = useI18n()
  const pending = ['waiting', 'taken'].includes(turn.status)
  return <article className="lib-agent-turn" data-status={turn.status}>
    <div className="lib-agent-question">
      <div>{turn.question}</div>
      <details>
        <summary><FileText size={12}/> {t('libAgentSelection')} · {turn.papers.length}</summary>
        <ol>{turn.papers.map(item => <li key={item.id}>{item.title}</li>)}</ol>
      </details>
    </div>
    <div className="lib-agent-by">
      {pending ? <Clock3 size={14}/> : <Bot size={15}/>}
      {turn.agent && <strong>{turn.agent}</strong>}
      {turn.status !== 'done' && <span role="status">{t(({ waiting: 'libAgentWait', taken: 'libAgentTaken', failed: 'libAgentFailed', cancelled: 'libAgentCancelled' })[turn.status])}</span>}
      {pending && <button className="link small" disabled={busy} onClick={() => onCancel(turn.id)}>{t('libAgentCancel')}</button>}
    </div>
    {pending && turn.progress && <AiReply className="small muted">{turn.progress}</AiReply>}
    {turn.answer && <AiReply papers={turn.papers} onPdf={ref => onRead(turn.papers[ref.paper - 1].id, ref)}>{turn.answer}</AiReply>}
    {!pending && <button className="ghost tiny" onClick={() => onRestore(turn)}>
      <RotateCcw size={12}/>{t(turn.status === 'done' ? 'libAgentFollow' : 'libAgentRestore')}
    </button>}
  </article>
}

// 勾选项由列表提供，历史消息只显示发送时的快照。收起面板保留草稿，切换文献集则重置。
export function LibraryAgent({ open, compact, collectionId, selected, onRemove, onRestore, onClose, onRead, resume }) {
  const { t } = useI18n()
  const [data, setData] = useState({ participants: [], requests: [] })
  const [question, setQuestion] = useState(resume?.question ?? '')
  const [prior, setPrior] = useState(resume?.prior ?? null)
  const [assignee, setAssignee] = useState(resume?.assignee ?? null)
  const restoreTop = useRef(resume?.top)
  const [connect, setConnect] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const area = useRef(null)
  const scroll = useRef(null)
  const follow = useRef(true)
  const ticket = useRef(0)
  const url = '/api/library/collections/' + collectionId + '/requests'
  const refresh = useCallback(async () => {
    const order = ++ticket.current
    try {
      const next = await get(url)
      if (ticket.current === order) setData(next)
    } catch (problem) {
      if (ticket.current === order) setError(problem.message)
    }
  }, [url])
  useEffect(() => {
    if (!open) return
    follow.current = true
    refresh()
    const stop = watchAccount(['library-agent', 'library'], refresh)
    return () => { ticket.current++; stop() }
  }, [open, refresh])
  useEffect(() => {
    const node = scroll.current
    if (node && restoreTop.current != null && data.requests.length) {
      node.scrollTop = restoreTop.current
      restoreTop.current = null
      follow.current = false
      return
    }
    // 长答复从问题开头看起，避免自动跳到结尾而错过表头和论文编号。
    if (node && follow.current && node.lastElementChild) {
      node.scrollTop += node.lastElementChild.getBoundingClientRect().top - node.getBoundingClientRect().top - 14
    }
  }, [open, data.requests, selected.length])
  if (!open) return null

  const { participants, requests } = data
  const offline = assignee && !participants.some(p => p.id === assignee.id)
  const queue = !assignee && !participants.some(p => !p.projectId)
  const valid = selected.length > 0 && selected.length <= 50 && !!question.trim() && !busy && !offline
  async function send(event) {
    event.preventDefault()
    if (!valid) return
    setBusy(true)
    setError('')
    try {
      await post(url, { itemIds: selected.map(item => item.id), question: question.trim(), assignee: assignee?.id, previousId: prior?.id })
      follow.current = true
      setQuestion('')
      setPrior(null)
      await refresh()
    } catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }
  async function cancel(id) {
    setBusy(true)
    setError('')
    try { await del(url + '/' + id) }
    catch (problem) { setError(problem.message) }
    finally { setBusy(false); refresh() }
  }
  function restore(turn) {
    const complete = onRestore(turn.papers)
    setError(complete ? '' : t('libAgentMissing'))
    setPrior(turn.status === 'done' ? turn : null)
    if (!question && turn.status !== 'done') setQuestion(turn.question)
    area.current?.focus()
  }
  const panel = <aside className="library-detail card lib-agent" aria-label={t('libAgentTitle')}>
    <div className="lib-agent-head">
      <MessagesSquare size={17}/><strong>{t('libAgentTitle')}</strong>
      <button className="ghost tiny" onClick={() => setConnect(true)}><Plug size={14}/>{t('connectAgent')}</button>
      <button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={16}/></button>
    </div>
    <div className="lib-agent-sources">
      <div className="row gap-s small">
        <strong>{t('libAgentSelection')} · {selected.length}</strong>
        <span className="grow"/>
        {compact && <button className="link small" onClick={onClose}>{t('libAgentChange')}</button>}
      </div>
      {selected.length ? <ol>{selected.map((item, index) =>
        <li key={item.id}>
          <span>{index + 1}</span><span title={item.title}>{item.title}</span>
          <button className="ghost tiny" aria-label={t('libAgentRemove') + ' · ' + item.title} onClick={() => onRemove(item.id)}><X size={13}/></button>
        </li>)}</ol> : <p className="muted small">{t('libAgentNone')}</p>}
      {selected.length > 50 && <div className="error-text small">{t('libAgentLimit')}</div>}
    </div>
    <div className="lib-agent-log" ref={scroll} onScroll={event => {
      const node = event.currentTarget
      follow.current = node.scrollTop + node.clientHeight >= node.scrollHeight - 48
    }}>
      {!requests.length && <div className="lib-agent-empty">
        <Bot size={24}/>
        <strong>{t('libAgentEmpty')}</strong>
        <span>{t('libAgentHint')}</span>
        <button className="small" disabled={busy || !!question} onClick={() => { setQuestion(t('libAgentPrompt')); area.current?.focus() }}>{t('libAgentExample')}</button>
      </div>}
      {requests.map(turn => <Turn key={turn.id} turn={turn} busy={busy} onCancel={cancel} onRestore={restore}
        onRead={(id, ref) => {
          if (!onRead(id, ref, { question, prior, assignee, top: scroll.current.scrollTop })) setError(t('libAgentMissing'))
        }}/>)}
    </div>
    <form className="lib-agent-form" onSubmit={send}>
      {error && <div className="error-box small" role="alert">{error}</div>}
      {prior && <div className="lib-agent-prior"><span className="ellipsis">{t('libAgentPrior')} · {prior.question}</span><button type="button" className="ghost tiny" aria-label={t('cancel')} onClick={() => setPrior(null)}><X size={13}/></button></div>}
      <div className="row gap-s small">
        <span className={'status-dot' + (!queue && !offline ? ' ok' : '')}/>
        <select aria-label={t('libAgentTarget')} value={assignee?.id || ''} disabled={busy}
          onChange={event => setAssignee(participants.find(p => p.id === event.target.value) ?? null)}>
          <option value="">{t('libAgentAny')}</option>
          {offline && <option value={assignee.id} disabled>{assignee.name} · {t('libAgentOffline')}</option>}
          {participants.map(p => <option key={p.id} value={p.id}>{p.name}{p.projectId ? ' · ' + t('libAgentProject') : ''}{participants.filter(a => a.name === p.name).length > 1 ? ' · ' + p.id.slice(0, 5) : ''}</option>)}
        </select>
        <LockKeyhole size={12}/><span>{t('libAgentPrivate')}</span>
      </div>
      {queue && <div className="muted small">{t('libAgentQueue')}</div>}
      <div className="lib-agent-compose">
        <textarea ref={area} rows={3} maxLength={8000} aria-label={t('libAgentInput')} placeholder={t('libAgentInput')}
          disabled={busy} value={question} onChange={event => setQuestion(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !compact) send(event)
          }}/>
        <button type="submit" className="primary small" disabled={!valid}><ArrowUp size={15}/>{t(queue ? 'libAgentQueueSend' : 'send')}</button>
      </div>
    </form>
    {connect && <ConnectAgent participants={participants} onClose={() => setConnect(false)}/>}
  </aside>
  return compact ? <Modal label={t('libAgentTitle')} onClose={onClose}>{panel}</Modal> : panel
}
