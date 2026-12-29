import { AiReply } from './AiReply.jsx'
import { ConfirmAction } from './ConfirmAction.jsx'
import { Modal } from './Modal.jsx'
import { AgentWaitNotice, TaskCard, ReadingRoom, conversations } from './Collaboration.jsx'
import { GithubRepositories } from './GithubRepositories.jsx'
import { Github, MessagesSquare, ArrowDown, Eye, EyeOff } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Bot, CornerDownLeft, Loader2, Plug, RotateCcw, Sparkles, Wrench, X, Puzzle } from 'lucide-react'
import { del, get, post, relativeTime } from '../api.js'
import { localize, useI18n } from '../i18n.js'
import { ConnectAgent } from './ConnectAgent.jsx'
import { AgentPlugins } from './AgentPlugins.jsx'
import { decideEdit } from '../reviewActions.js'
import { ReviewSelection } from './ReviewSelection.jsx'
import { ReviewCard } from './ReviewCard.jsx'
import { FileOfferCard } from './FileOfferCard.jsx'
import { ChangeRefs } from './ChangeRefs.jsx'
import { WritingCli } from './WritingCli.jsx'
import { WritingSelector } from './AssistantMenu.jsx'
import { slot } from '../plugins.js'

function renderPrompt(text) {
  // Minimal markdown: code spans, bold, and line breaks.
  return String(text).split('\n').map((line, index) => (
    <p key={index}>
      {line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, partIndex) =>
        part.startsWith('`') && part.endsWith('`') ? <code key={partIndex}>{part.slice(1, -1)}</code>
          : part.startsWith('**') && part.endsWith('**') ? <strong key={partIndex}>{part.slice(2, -2)}</strong> : part)}
    </p>
  ))
}

const toolLabel = (name, input, lang) => {
  if (name === 'inspect_page') {
    const view = input?.view === 'pdf' ? 'PDF' : 'Visual'
    return lang === 'zh' ? `查看 ${view}${input?.page ? ' 第 ' + input.page + ' 页' : ''}` : `Inspect ${view}${input?.page ? ' · p. ' + input.page : ''}`
  }
  const target = input?.path ?? input?.query ?? input?.kind ?? ''
  return `${name}${target ? ` · ${target}` : ''}`
}

function pageError(preview, L) {
  let reply
  try { reply = JSON.parse(preview) } catch { return L('Page access unavailable', '无法读取页面') }
  switch (reply.error) {
    case 'unavailable': return reply.view === 'pdf' ? L('No compiled PDF available', '暂无可用的编译 PDF') : L('Visual is not ready', 'Visual 页面尚未就绪')
    case 'out_of_range': return L(`Only ${reply.pages} pages`, `共 ${reply.pages} 页，页码超出范围`)
    case 'editor_timeout': return L('Page request timed out', '读取页面超时')
    case 'editor_disconnected': return L('Editor disconnected', '编辑窗口已断开')
    case 'changed': return L('Page changed. Try again.', '页面已更新，请重试')
    default: return L('Could not read the page', '读取页面失败')
  }
}

/**
 * The single place the user talks to the research agent. Whatever they are
 * looking at (file, selection, compile errors) travels with each message.
 * What the agent proposes is shown where it applies, on the Visual page and
 * in the source editor; the conversation only links each changed passage
 * (ChangeRefs), it does not repeat the diff.
 *
 * On a server without a model (`state.outside`), a message waits for the
 * user's own agent, connected through the SDK: it is shown as waiting, then as
 * taken by that agent, whose replies arrive like the built-in agent's.
 */

export function AgentPanel(props) {
  return props.cli?.name ? <WritingCli key={props.cli.name} {...props}/> : <ProjectAgent {...props}/>
}

function ProjectAgent({ cli, desktopDownload, assignment, setAssignment, comments, onShowComment, refresh, text, setText, projectId, state, context, onClearSelection, proposals, canEdit, onJump, onOpenReview, presetRef, reminder, checkTex, fixBuild, fixBusy, pageView, allowPages, setAllowPages }) {
  const AgentFunding = slot('AgentFunding')
  const { t, lang } = useI18n()
  const [error, setError] = useState('')
  const [view, setView] = useState('')
  const follow = useRef(true)
  const [unread, setUnread] = useState(false)
  const L = (en, zh) => lang === 'zh' ? zh : en
  const { assignee = '', subject = '', handoff } = assignment
  const change = fields => setAssignment(current => ({ ...current, ...fields }))
  const [sending, setSending] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [queueOnce, setQueueOnce] = useState(false)
  const [github, setGithub] = useState(false)
  const [plugins, setPlugins] = useState(false)
  const [, tick] = useState(0)
  const scroller = useRef(null)
  const input = useRef(null)
  const { status, messages = [], busy, results = {}, requests = [], outside = null } = state
  // Requests go to an agent outside the server; `seen` is when one last asked for work.
  const listening = Boolean(outside?.seen)
  const agents = state.participants ?? []
  const repositories = state.githubGrants?.[assignee || (status?.ready && !handoff ? 'builtin' : '')]
  // Keep a draft addressed to its original recipient even if the connection goes away.
  const unavailable = Boolean(assignee && !agents.some(a => a.id === assignee))
  const withoutListener = Boolean(outside && !agents.length && !assignee && !handoff)
  useEffect(() => { if (!withoutListener) setQueueOnce(false) }, [withoutListener])
  const canAsk = Boolean(status?.ready || (outside && (agents.length || queueOnce))) && !unavailable && (!handoff || !!assignee)
  const showRecipients = Boolean(agents.length || assignee || handoff)
  const backend = status?.backend === 'dsh' ? 'DeepSeek Harness' : status?.backend === 'direct' ? 'DeepSeek API' : t('aiUnavailable')

  const rows = conversations(messages, requests)
  const tasks = rows.filter(row => !row.message)
  const load = useCallback(id => get('/api/projects/' + projectId + '/agent/changes/' + id), [projectId])
  const decide = async (id, action) => {
    const proposal = proposals.find(p => p.id === id)
    if (!proposal) throw new Error(t('conflict'))
    const result = await decideEdit(projectId, proposal, action, 'all')
    const conflict = result.outcomes?.find(o => !o.ok)
    if (conflict) throw new Error(conflict.reason || t('conflict'))
  }
  function pass(task) {
    setView('')
    const others = agents.filter(a => a.name !== task.author)
    change({ handoff: task.id, assignee: others.length === 1 ? others[0].id : '', subject: '' })
    setTimeout(() => input.current?.focus(), 0)
  }
  const prior = tasks.find(row => row.id === handoff)
  const inspect = task => setView(task.id)
  const latest = () => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
    follow.current = true
    setUnread(false)
  }
  useEffect(() => {
    if (follow.current) latest()
    else setUnread(true)
  }, [messages.length, busy])
  useEffect(() => {
    if (handoff && !prior) change({ handoff: undefined })
  }, [handoff, prior?.id])
  const forward = canEdit && agents.length ? pass : null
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

  async function send(message = text, preflight) {
    if (!message.trim() || busy || sending || !canEdit || !canAsk) return
    setSending(true)
    setError('')
    try {
      if (preflight && !await preflight()) return
      await post(`/api/projects/${projectId}/agent/messages`, { text: message.trim(), assignee: assignee || undefined, subject: subject || undefined, handoff,
        pageView: status?.ready && !assignee && !handoff ? pageView?.() : undefined })
      follow.current = true
      setAssignment({})
      setQueueOnce(false)
      latest()
      setText(current => current === message ? '' : current)
    } catch (problem) {
      setError(problem.message)
      if (problem.code === 'agent_unavailable') refresh?.().catch(() => {})
    } finally { setSending(false) }
  }

  const [confirmReset, setConfirmReset] = useState(false)
  const [transfer, setTransfer] = useState(null)
  const canTransfer = canEdit && status?.ready && !busy && !sending
  // 外部助手可能在确认框打开期间领取消息。此时立即撤掉改发入口。
  useEffect(() => {
    if (transfer && !requests.some(r => r.id === transfer.id && r.status === 'waiting')) setTransfer(null)
  }, [requests, transfer])
  async function useBuiltin() {
    try {
      await post(`/api/projects/${projectId}/agent/requests/${transfer.id}/use-builtin`, {})
      follow.current = true
    } catch (problem) {
      throw new Error(localize(problem.message, lang))
    } finally {
      refresh?.().catch(() => {})
    }
  }
  const quick = [
    { label: t('quickPolish'), text: '请润色我选中的段落：保持原意、术语、公式、数值与引用不变，只提出最小修改。', needs: 'selection' },
    { label: t('quickExplain'), text: '请编译项目，解释首个错误的原因，并为能修复的错误提出修改。', preflight: checkTex,
      action: fixBuild && (async () => { if (await fixBuild()) { setQueueOnce(false); latest() } }) },
    { label: t('quickReview'), text: '请以审稿人的角度审阅我当前打开的这一节，用 add_comment 留下 3–5 条具体、可执行的评论。' },
    { label: t('quickEvidence'), text: '请检查图谱：哪些声明缺少实验证据、哪些数值与记录的指标不一致？给出需要补充的运行或链接建议。' },
    { label: t('quickClaims'), text: '请通读论文，找出带有具体数值或结论的主要声明，用 ontology_add_claim 登记，并把已有的实验结果关联上。' },
  ]
  const english = ['Polish the selection with minimal edits. Preserve the meaning, terms, formulas, values and citations.',
    'Compile the project, explain the first error and propose a fix if possible.', 'Review this section and leave specific comments on the relevant passages.',
    'Which claims lack experimental evidence or disagree with the recorded metrics?', 'Identify the main claims and link them to the experimental results.']
  const linked = new Set(tasks.flatMap(t => t.links.map(link => link.id)))
  const agentProposals = proposals.filter(p => p.status === 'open' && p.source === 'agent' && !linked.has(p.id))

  return (
    <div className="panel agent-panel">
      {connecting && <ConnectAgent cli={cli} projectId={projectId} desktopDownload={desktopDownload} builtinReady={status?.ready} participants={agents} onClose={() => { setConnecting(false); refresh?.() }} />}
      {confirmReset && <ConfirmAction title={L('Clear this conversation and withdraw open requests?', '清空此对话并撤回未完成的任务？')}
        action={t('resetChat')} onClose={() => setConfirmReset(false)} onConfirm={() => del('/api/projects/' + projectId + '/agent')} />}
      {github && canEdit && <GithubRepositories key={projectId} projectId={projectId} builtinReady={status?.ready} participants={agents}
        desktopDownload={desktopDownload} onClose={() => { setGithub(false); refresh?.() }} />}
      {plugins && <AgentPlugins projectId={projectId} onClose={() => setPlugins(false)} />}
      {transfer && <ConfirmAction title={L('Send this request to Miraleaf AI?', '将这条请求改发给 Miraleaf AI？')}
        detail={L('Miraleaf AI will receive the original message and selection and use your project or personal AI allowance. If it accepts the request, the external agent can no longer claim it.',
          '将原消息和当时的选区交给内置助手，使用项目或个人 AI 额度。内置助手接收后，外部 Agent 将无法再领取这条请求。')}
        action={L('Send to Miraleaf AI', '确认改发')} onClose={() => setTransfer(null)} onConfirm={useBuiltin} />}
      <div className="panel-head">
        <Bot size={16} /><span className="strong">{status?.ready && !assignee && !handoff ? 'Miraleaf AI' : t('agent')}</span>
        {assignee ? <>
          <span className={`status-dot ${unavailable ? 'wait' : 'ok'}`} />
          <span className="muted small">{unavailable ? L('Offline', '离线') : t('agentReadyForTasks')}</span>
        </> : outside ? <>
          <span className={`status-dot ${listening ? 'ok' : 'wait'}`} />
          <span className="muted small agent-outside">{t('outsideAgent')}{outside.seen ? ` · ${relativeTime(outside.seen, lang)}` : ''}</span>
        </> : <>
          <span className={`status-dot ${status?.ready ? 'ok' : 'off'}`} title={localize(status?.reason ?? '', lang)} />
          <span className="muted small" title={backend}>{status?.model || backend}</span>
          {AgentFunding && status?.ready && <AgentFunding projectId={projectId} busy={busy} />}
        </>}
        <span className="grow" />
        {canEdit && <button className="ghost tiny" title={L('GitHub repositories', 'GitHub 仓库')} aria-label={L('GitHub repositories', 'GitHub 仓库')} onClick={() => setGithub(true)}><Github size={14}/></button>}
        <button className="ghost tiny" title={t('agentPlugins')} onClick={() => setPlugins(true)}><Puzzle size={13} /></button>
        <button className="ghost tiny" title={t('connectAgent')} aria-label={t('agentAdvanced')} onClick={() => setConnecting(true)}><Plug size={13} /></button>
        <button className="ghost tiny" title={t('resetChat')} onClick={() => setConfirmReset(true)}><RotateCcw size={13} /></button>
      </div>
      {cli && <WritingSelector cli={cli}/>}
      {!status?.ready && !outside && status?.reason && <div className="warn-box small">{status.reason}</div>}
      {withoutListener && <div role="status" className="small muted">
        {L('No agent is accepting tasks. You can still ask in your assistant. ', '暂无助手接收指派。你仍可在外部助手中直接提问。')}
        <button className="link" onClick={() => setConnecting(true)}>{t('connectAgent')}</button>
        <label className="row gap-s">
          <input type="checkbox" checked={queueOnce} onChange={event => setQueueOnce(event.target.checked)} />
          {L('Queue one message for an external agent to pick up later', '允许下一条消息排队，等待外部助手上线领取')}
        </label>
      </div>}
      {tasks.length > 0 && <div className="co-launch">
        <button className="co-link" onClick={() => inspect(tasks.at(-1))}><MessagesSquare size={15}/>{L('Collaboration','协作记录')}</button>
        {unread && <button className="co-link" onClick={latest}>{L('New activity','新进展')}<ArrowDown size={14}/></button>}
      </div>}
      {view && tasks.length > 0 && <Modal label={L('Collaboration','协作记录')} onClose={() => setView('')}>
        <ReadingRoom rows={tasks} initial={view} lang={lang} comments={comments} proposals={proposals} load={load}
          pass={forward} decide={canEdit ? decide : null} close={() => setView('')}
          onComment={id => { setView(''); onShowComment(id) }}
          onJump={p => { setView(''); onJump(p.path, (p.hunks[0]?.oldStart ?? 0) + 1, p, p.hunks[0]?.index) }}/>
      </Modal>}
      <div className="agent-scroll" ref={scroller} onScroll={e => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32
        if (follow.current) setUnread(false)
      }}>
        {messages.length === 0 && (
          <div className="agent-empty">
            <Sparkles size={22} />
            <p className="strong">{L('Work on this paper', '一起完善这篇论文')}</p>
            <p className="muted small">{L('Select a passage for targeted edits, or ask a question about the whole project.', '选中一段文字即可针对它修改，也可以直接提问，讨论整个项目。')}</p>
          </div>
        )}
        {rows.map(row => {
          const { message } = row
          if (!message) return <TaskCard key={row.id} task={row} lang={lang} inspect={inspect} pass={forward} withdraw={withdraw} proposals={proposals} onJump={onJump}
            agents={agents} connect={() => setConnecting(true)} transfer={canTransfer && reminder?.request.id !== row.id ? setTransfer : null}/>
          if (message.role === 'user') {
            return (
              <div key={message.id} className="msg user">
                {message.content.context?.selection && <div className="msg-context small">↳ {message.content.context.selection.file}:{message.content.context.selection.fromLine}–{message.content.context.selection.toLine}</div>}
                {renderPrompt(message.content.text)}
              </div>
            )
          }
          if (message.role === 'tool') {
            // A note from an outside agent on what it is doing has no result to wait for.
            const result = message.content.note ? { ok: true } : results[message.content.id]
            const issue = result && !result.ok && (message.content.name === 'inspect_page' ? pageError(result.preview, L) : result.preview)
            return (
              <div key={message.id} className={`msg tool ${result ? (result.ok ? 'ok' : 'fail') : 'running'}`}>
                {message.content.by ? <strong>{message.content.by}</strong> : <Wrench size={12} />} <span>{toolLabel(message.content.name, message.content.input, lang)}</span>
                {issue && <span className="tool-error" title={issue}>{issue.slice(0, 120)}</span>}
              </div>
            )
          }
          if (message.role === 'error') return <div key={message.id} className="msg error"><AlertCircle size={13} /> {message.content.text}</div>
          return <div key={message.id} className="msg assistant">{message.content.by && <strong>{message.content.by}</strong>}<AiReply>{message.content.text}</AiReply></div>
        })}
        {busy && <div className="msg thinking"><Loader2 size={14} className="spin" /> {t('thinking')}</div>}
        <ChangeRefs projectId={projectId} proposals={agentProposals} canEdit={canEdit} onJump={onJump} onOpenReview={onOpenReview} />
      </div>
      <div className="agent-compose">
        {reminder && <AgentWaitNotice reminder={reminder} lang={lang} transfer={canTransfer ? setTransfer : null} />}
        <div className="context-row small">
          <span className="muted">{t('context')}:</span>
          {status?.ready && !assignee && !handoff && setAllowPages && <button className={`chip-button chip${allowPages ? ' accent' : ''}`}
            aria-pressed={allowPages} disabled={busy || sending} onClick={() => setAllowPages(!allowPages)}
            title={L('Send individual Visual or PDF pages to the model on request. Includes local builds even when PDF sharing is off.', '允许按需将 Visual 或 PDF 单页内容发给模型。关闭 PDF 共享时也可读取本机编译结果。')}>
            {allowPages ? <Eye size={12} /> : <EyeOff size={12} />} Visual / PDF
          </button>}
          {canEdit && repositories > 0 && <button className="chip-button chip accent" onClick={() => setGithub(true)}
            title={L('Manage GitHub access for this paper', '管理本项目的 GitHub 授权')}><Github size={12}/> GitHub · {repositories}</button>}
          {context.file && <span className="chip">{context.file}{context.line ? `:${context.line}` : ''}</span>}
          {context.selection
            ? <span className="chip accent">{t('selection')} {context.selection.fromLine}–{context.selection.toLine}<button className="chip-x" onClick={onClearSelection}><X size={10} /></button></span>
            : <span className="muted">{t('noSelection')}</span>}
        </div>
        {showRecipients && <div className="co-assign">
          {prior && <div className="co-context"><span title={prior.title}>{L('Include reply from ','附上答复 · ')}{prior.author} · {prior.title}</span>
            <button className="chip-x" aria-label={L('Cancel handoff','取消交接')} onClick={() => change({ handoff: undefined, assignee: '', subject: '' })}><X size={14}/></button>
          </div>}
          <div className="co-recipient">
            <select aria-label={L('Assign to','指派给')} disabled={!canEdit || sending} value={unavailable ? 'offline' : assignee}
              onChange={e => { setError(''); change({ assignee: e.target.value }) }}>
              {unavailable && <option value="offline" disabled>{L('Choose an agent', '重新选择助手')}</option>}
              <option value="">{prior ? L('Choose next reader','选择下一位') : status?.ready ? L('Miraleaf AI · Built-in', 'Miraleaf AI · 内置助手') : L('Any available agent','任一可用 Agent')}</option>
              {agents.map(a => <option key={a.id} value={a.id}>{a.name}{agents.filter(x => x.name === a.name).length > 1 ? ' · ' + a.id.slice(0, 5) : ''} · {t('online')}</option>)}
            </select>
            {!!assignee && <input aria-label={L('Subject','主题')} disabled={sending || !canEdit} placeholder={L('Short title (optional)','简短标题（选填）')} value={subject} maxLength={120} onChange={e => change({ subject: e.target.value })}/>}
          </div>
        </div>}
        {prior && !text && <div className="quick-row">
          {[
            [L('Second opinion','独立复核'), L('Please check the previous answer against the manuscript. What would you keep or change, and why?', '请对照稿件复核上一条答复。哪些地方应该保留或修改？请说明理由。')],
            [L('Reply and revise','回复并改稿'), L('Please reply in the linked discussion and propose a revision to the passage. Link the edit to the comment.', '请在关联的讨论中回复，提出这段文字的改稿，并把改稿关联到原批注。')],
          ].map(([label, prompt]) => <button className="chip-button" key={label} disabled={sending || !canEdit}
            onClick={() => { setText(prompt); if (!subject) change({ subject: label }); input.current?.focus() }}>{label}</button>)}
        </div>}
        {!prior && <div className="quick-row">
          {quick.map((item, index) => (
            <button key={item.label} className="chip-button" disabled={busy || sending || !canAsk || !canEdit || (item.action && fixBusy) || (item.needs === 'selection' && !context.selection)} onClick={item.action || (() => send(lang === 'zh' ? item.text : english[index], item.preflight))}>{item.label}</button>
          ))}
        </div>}
        {unavailable
          ? <div className="warn-box small" role="status">{L('Your agent is offline. Choose another agent or wait for it to reconnect.', '所选助手已离线。请选择其他助手，或等待它重新连接。')}</div>
          : error && <div className="error-box small" role="alert">{error}</div>}
        <div className="compose-box">
          <textarea ref={input} aria-label={t('agentPlaceholder')} rows={3} value={text} disabled={!canEdit} placeholder={prior ? L('What should they check or change?', '希望下一位检查或修改什么？') : t('agentPlaceholder')} onChange={event => setText(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
          <button className="primary send" aria-label={t('send')} disabled={busy || sending || !text.trim() || !canAsk || !canEdit} onClick={() => send()}><CornerDownLeft size={15} /></button>
        </div>
      </div>
    </div>
  )
}

export function ReviewPanel({ projectId, proposals, canEdit, onJump, onShowComment, agent, compiling, mineOnly, showAll, offers = [] }) {
  const { t, lang } = useI18n()
  const open = proposals.filter(proposal => proposal.status === 'open')
  const [keys, setKeys] = useState([])
  const [busy, setBusy] = useState(false)
  const eligible = open.filter(p => p.source === 'agent' && !p.commentId)
  const selected = eligible.filter(p => keys.includes(p.id + '/' + p.updated))
  const select = items => setKeys(items.map(p => p.id + '/' + p.updated))
  const toggle = p => select(selected.includes(p) ? selected.filter(item => item !== p) : [...selected, p])
  return (
    <div className="panel">
      <div className="panel-head"><span className="strong">{t('review')}</span><span className="badge">{open.length + offers.length}</span>
        {mineOnly && <><span className="small">{lang === 'zh' ? '我提出的' : 'Mine'}</span>
          <button className="link small" onClick={showAll}>{lang === 'zh' ? '查看全部' : 'Show all'}</button></>}
      </div>
      {canEdit && eligible.length > 1 && <ReviewSelection projectId={projectId} eligible={eligible}
        tasks={conversations(agent.messages, agent.requests)} selected={selected} select={select} busy={busy} setBusy={setBusy} compiling={compiling}/>}
      <div className="panel-scroll">
        {!open.length && !offers.length && <p className="muted small pad">{t('noProposals')}</p>}
        {offers.map(offer => <FileOfferCard key={offer.id} projectId={projectId} offer={offer} canEdit={canEdit} />)}
        {open.map(proposal => <ReviewCard key={proposal.id} projectId={projectId} proposal={proposal} canEdit={canEdit} onJump={onJump} onShowComment={onShowComment}
          compiling={compiling} batchBusy={busy} selected={selected.includes(proposal)} limit={selected.length >= 12}
          toggle={eligible.length > 1 && eligible.includes(proposal) ? () => toggle(proposal) : null} />)}
      </div>
    </div>
  )
}
