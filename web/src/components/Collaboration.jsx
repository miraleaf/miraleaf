import { Feedback } from './Feedback.jsx'
import { usage } from '../usage.js'
import { AiReply } from './AiReply.jsx'
import { authorColour } from '../commentIdentity.js'
import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowLeft, ArrowUpRight, CornerDownRight, X, MessagesSquare, Check, BookOpen } from 'lucide-react'
import './collaboration.css'

// Replies can arrive in any order. Never infer ownership of old messages by proximity.
export function conversations(messages, requests) {
  const rows = [], tasks = new Map()
  const pending = new Map(requests.map(r => [r.id, r]))
  for (const m of messages) {
    const c = m.content, id = c.request
    if (m.role === 'user' && id) {
      const open = pending.get(id)
      const row = { id, title: c.subject || c.text.split('\n')[0].slice(0, 100), author: open?.takenBy || c.recipient, open,
        prior: tasks.get(c.handoff), handoff: c.handoff, links: c.commentId ? [{ kind: 'comment', id: c.commentId }] : [], brief: c.text,
        selection: c.context?.selection, created: m.created, notes: [], next: [] }
      row.prior?.next.push(row)
      rows.push(row)
      tasks.set(id, row)
    } else if (id && tasks.has(id)) {
      const row = tasks.get(id)
      row.author = c.by || row.author
      row.notes.push({ id: m.id, text: c.note ? c.name : c.text, note: c.note, failed: m.role === 'error', at: m.created })
      if (c.final) {
        row.finished = true
        row.failed = m.role === 'error'
        for (const link of c.links || []) if (!row.links.some(l => l.id === link.id)) row.links.push(link)
      }
    } else rows.push({ message: m, id: m.id })
  }
  return rows
}

const language = lang => (en, zh) => lang === 'zh' ? zh : en

// 从入队时刻计时，切换面板或重新打开项目都不会重新等 30 秒。
// 仅普通消息允许改发。继续等待只关闭提醒，不撤回消息，也不会调用模型。
export function useAgentReminder({ requests, messages, participants }, enabled) {
  const [ignored, setIgnored] = useState([])
  const [due, setDue] = useState(null)
  const next = React.useMemo(() => {
    if (!enabled) return null
    const byId = new Map(messages.filter(m => m.role === 'user' && m.content.request).map(m => [m.content.request, m.content]))
    for (const request of requests) {
      if (request.kind !== 'message' || request.status !== 'waiting' || ignored.includes(request.id)) continue
      const message = byId.get(request.id)
      if (!message || message.handoff || !Number.isFinite(Date.parse(request.created))) continue
      const listening = participants?.some(agent => !request.assignee || agent.id === request.assignee)
      return { request, listening, preview: (message.subject || message.text || '').slice(0, 64) }
    }
    return null
  }, [enabled, participants, requests, messages, ignored])
  const id = next?.request.id
  const created = next?.request.created
  useEffect(() => {
    if (!id) { setDue(null); return }
    const delay = Math.min(30_000, Date.parse(created) + 30_000 - Date.now())
    if (delay <= 0) { setDue(id); return }
    const timer = setTimeout(() => setDue(id), delay)
    return () => clearTimeout(timer)
  }, [id, created])
  useEffect(() => { if (id && id === due) usage('agent.wait','view') },[id,due])
  if (!id || id !== due) return null
  return { ...next, dismiss: () => setIgnored(ids => [...ids, id]) }
}

export function AgentWaitNotice({ reminder, lang, onOpen, transfer }) {
  const L = language(lang)
  return <div className={onOpen ? 'toast warn-box notice-toast' : 'warn-box small'} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}>
    <div role="status" style={{ overflowWrap: 'anywhere' }}>
      {L('Waiting over 30 seconds. ', '已等候 30 秒以上。')}
      {Date.now()-Date.parse(reminder.request.created)>=86400000 && <time>{L('Sent on ', '发送于 ')}{reminder.request.created.slice(0,10)} · </time>}
      {reminder.listening ? L('An agent is connected but has not claimed the task.', '已有助手接入，尚未领取。')
        : L('No agent is listening. After authorizing, connect your agent and ask it to check this project’s queue.', '暂无助手接收。授权后还需在外部助手中完成连接，并让它接收本项目的任务。')}
      {!onOpen && <div className="ellipsis" dir="auto">“{reminder.preview}”</div>}
    </div>
    <div className="row gap wrap">
      {(onOpen || transfer) && <button className="link" onClick={onOpen || (() => transfer(reminder.request))}>
        {onOpen ? L('View request', '查看消息') : L('Switch to Miraleaf AI', '改发给 Miraleaf AI')}
      </button>}
      {!onOpen && <Feedback area="agent" diagnostic="unclaimed"/>}
      <button className="ghost small" onClick={reminder.dismiss}>{L('Keep waiting', '继续等待')}</button>
    </div>
  </div>
}

const time = stamp => new Date(stamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
function Avatar({ name = '?' }) {
  return <span className="co-avatar" aria-hidden style={{ background: authorColour(name) }}>{Array.from(name)[0]?.toUpperCase()}</span>
}

function Body({ text, lang, short = false, rich = false }) {
  const L = language(lang)
  const [more, setMore] = useState(false)
  if (!text) return null
  const max = short ? 220 : 850
  return <div className="co-copy">
    {rich ? <AiReply className={!more && text.length > max ? 'ai-preview' : ''}>{text}</AiReply>
      : <span>{more || text.length <= max ? text : text.slice(0, max) + '…'}</span>}
    {text.length > max && <button className="co-link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? L('Less','收起') : L('Read more','展开全文')}</button>}
  </div>
}

export function TaskCard({ task, lang, inspect, pass, withdraw, proposals, onJump, agents, connect, transfer }) {
  const L = language(lang)
  const { open, notes, author, prior } = task
  const waiting = open?.status === 'waiting' && open.kind === 'message'
  const offline = waiting && !(open.assignee ? agents.some(agent => agent.id === open.assignee) : agents.length)
  const pending = proposals.filter(p => task.links.some(l => l.id === p.id) && p.status === 'open')
  return <article className="co-card">
    {prior && <button className="co-link co-from" onClick={() => inspect(prior)}><CornerDownRight size={13}/>{prior.author} → {author || L('Next reader','下一位')}</button>}
    <button className="co-question" onClick={() => inspect(task)}>{task.title}<ArrowUpRight size={15}/></button>
    <div className="co-by"><Avatar name={author}/><strong>{author || L('Open request','待领取')}</strong><time>{time(notes.at(-1)?.at || task.created)}</time>
      {open && <><span role="status">{open.status === 'taken' ? L('Working','处理中') : L('Waiting','待领取')}</span>
        <button className="co-link" onClick={() => withdraw(open)}>{L('Withdraw','撤回')}</button></>}
      {task.failed && <span role="alert">{L('Could not finish','未完成')}</span>}
    </div>
    {open && !notes.length && task.title !== task.brief && <Body text={task.brief} lang={lang} short/>}
    {offline && <div className="small muted" role="status">{L(
      'No agent is listening for this task. Ask the original agent to check this project’s queue, or withdraw the message.',
      '目前没有助手在接收这条请求。请让原助手重新连接并检查本项目的任务队列，或撤回消息。')}</div>}
    {notes.filter(n => n.text).map(n => <div key={n.id} className={n.note ? 'co-note' : ''}><Body rich={!n.failed} text={n.text} lang={lang} short/></div>)}
    {!open && !notes.some(n => n.text) && <Body text={task.brief} lang={lang} short/>}
    {task.finished && !notes.some(n => n.text) && <span>{L('Completed','已完成')}</span>}
    {pending.map(p => <button className="co-action" key={p.id} onClick={() => onJump(p.path, (p.hunks[0]?.oldStart ?? 0) + 1, p, p.hunks[0]?.index)}><BookOpen size={14}/>{L('Review on page','在正文中审核')} · {p.path}</button>)}
    <div className="co-actions">
      {offline && <button className="co-link" onClick={connect}>{L('Connect an agent', '连接 Agent')}</button>}
      {waiting && !task.handoff && transfer && <button className="co-link" onClick={() => transfer(open)}>{L('Switch to Miraleaf AI', '改发给 Miraleaf AI')}</button>}
      <button className="co-link" onClick={() => inspect(task)}>{pending.length ? L('Compare & decide','对照并处理') : task.links.length ? L('Discussion & changes','讨论与改稿') : L('Details','查看详情')}</button>
      {pass && task.finished && !task.failed && <button className="co-link" onClick={() => pass(task)}>{L('Pass on','交给下一位')} <ArrowRight size={14}/></button>}
    </div>
  </article>
}

function Change({ id, load, proposal, lang, onJump, decide }) {
  const L = language(lang)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    load(id).then(d => { if (live) setData(d) }).catch(() => { if (live) setError(L('Change unavailable','无法读取改稿')) })
    return () => { live = false }
  }, [id, proposal, load])
  const act = async action => {
    setBusy(true)
    setError('')
    try { await decide(id, action); setData(await load(id)) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  if (!data) return <p role="status">{error || L('Reading change…','正在读取改稿…')}</p>
  const open = data.status === 'open'
  const status = open ? L('For review','待审核') : data.status === 'superseded' ? L('Revised','已有新版')
    : data.applied ? (data.applied === data.changes.length + data.more ? L('Accepted','已采纳') : L('Partly accepted','部分采纳')) : L('Declined','未采纳')
  const changes = open && proposal ? proposal.hunks.map(h => ({ removed: h.removed.join('\n'), added: h.added.join('\n') })) : data.changes
  const small = changes.length === 1 && changes[0].removed.length + changes[0].added.length < 1300
  const review = small && proposal && open && decide
  const labels = { formulas: L('Formula','公式'), numbers: L('Number','数字'), labels: L('Label','标签'), refs: L('Reference','交叉引用'), cites: L('Citation','文献') }
  const changesToCheck = Object.entries(proposal?.checks?.groups ?? {}).filter(([, group]) => !group.ok)
  return <div className="co-change">
    <div className="co-by"><strong>{data.path}</strong><span className={open ? 'co-wait' : 'co-state'}>{status}</span>
      {open && proposal && onJump && <button className="co-link" onClick={() => onJump(proposal)}>{L('On page','回到原文')} <ArrowUpRight size={14}/></button>}</div>
    <details open={small && data.status !== 'superseded'}>
      <summary>{open ? L('Compare wording','对照文字') : L('Original suggestion','当时的建议')}</summary>
      {changes.map((c, i) => <div key={i} className="co-diff">
        {c.removed && <div><b>{L('Before','原文')}</b><Body text={c.removed} lang={lang}/></div>}
        {c.added && <div className="co-added"><b>{L('Proposed','建议')}</b><Body text={c.added} lang={lang}/></div>}
      </div>)}
      {!!data.more && <p>{L('Excerpt from a longer edit','长篇改稿节选')}</p>}
    </details>
    {data.rationale && <details><summary>{L('Why this edit?','为什么这样改？')}</summary><Body rich text={data.rationale} lang={lang}/></details>}
    {open && changesToCheck.length > 0 && <div className="co-check">
      <strong>{L('Check these details before accepting','采纳前请核对')}</strong>
      {changesToCheck.map(([key, g]) => <div key={key}>{labels[key] || key}　{g.missing.length > 0 && <del>{g.missing.join(', ')}</del>} {g.extra.length > 0 && <ins>{g.extra.join(', ')}</ins>}</div>)}
    </div>}
    {open && proposal && !small && onJump && <button className="co-action" onClick={() => onJump(proposal)}>{L('Review passages on page','在正文中逐处核对')}</button>}
    {review && <div className="co-actions"><button className="co-action" disabled={busy} onClick={() => act('accept')}><Check size={14}/>{L('Accept edit','采纳改稿')}</button>
      <button className="co-link" disabled={busy} onClick={() => act('reject')}>{L('Keep original','保留原文')}</button></div>}
    {error && <p role="alert">{error}</p>}
  </div>
}

export function ReadingRoom({ rows, initial, lang, comments = [], proposals = [], load, pass, decide, onJump, onComment, close, title }) {
  const L = language(lang)
  const [focus, setFocus] = useState(initial)
  const [filter, setFilter] = useState('')
  const body = useRef(null), selected = useRef(null)
  const authors = [...new Set(rows.map(t => t.author).filter(Boolean))]
  const visible = filter && authors.includes(filter) ? rows.filter(t => t.author === filter) : rows
  const current = visible.find(t => t.id === focus) || visible[0]
  const i = visible.indexOf(current)
  const go = t => { if (!t) return; if (filter && t.author !== filter) setFilter(''); setFocus(t.id) }
  useEffect(() => {
    body.current?.scrollTo(0, 0)
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current?.id, filter])
  if (!current) return <button onClick={close}>{L('Close','关闭')}</button>
  const { prior, notes, author, open, selection } = current
  // Keep discussion in reading order, followed by the most recent suggestion first.
  const discussion = current.links.filter(link => link.kind !== 'proposal')
  const changes = current.links.filter(link => link.kind === 'proposal').reverse()
  return <div className="co-room" onKeyDown={e => {
    if (e.target.tagName === 'SELECT' || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); go(visible[i + (e.key === 'ArrowLeft' ? -1 : 1)]) }
  }}>
    <header className="co-top"><MessagesSquare size={21}/><strong>{title || L('Collaboration','协作记录')}</strong>
      {close && <button className="co-link" aria-label={L('Close','关闭')} onClick={close}><X size={20}/></button>}
    </header>
    <div className="co-filters" aria-label={L('Filter by collaborator','选择协作者')}>
      {['', ...authors].map(who => <button key={who} aria-pressed={filter === who} onClick={() => {
        setFilter(who); if (who && current.author !== who) setFocus(rows.find(t => t.author === who).id)
      }}>{who && <Avatar name={who}/>}{who || L('Everyone','全部')}</button>)}
    </div>
    <select className="co-steps" aria-label={L('Choose a step','选择协作步骤')} value={current.id}
      onChange={e => go(visible.find(t => t.id === e.target.value))}>
      {visible.map(t => <option key={t.id} value={t.id}>{t.author || L('Unassigned','待领取')} · {t.title}</option>)}
    </select>
    <nav className="co-index" aria-label={L('Conversation','协作步骤')}>
      {visible.map(t => <button key={t.id} ref={t === current ? selected : null} aria-current={t === current ? 'step' : undefined} onClick={() => go(t)}>
        <Avatar name={t.author}/><span><small>{t.author || L('Unassigned','待领取')}{t.open ? ' · ' + (t.open.status === 'taken' ? L('Working','处理中') : L('Waiting','等待中')) : ''}</small>{t.title}</span>
      </button>)}
    </nav>
    <article className="co-reader" ref={body} tabIndex={0} aria-live="polite">
      <div key={current.id} className="co-sheet">
        {prior && <button className="co-link co-from" onClick={() => go(prior)}><ArrowLeft size={14}/> {prior.author} · {prior.title}</button>}
        <h2>{current.title}</h2>
        {current.brief !== current.title && <details className="co-brief"><summary>{L('Original request','查看原始任务')}</summary><Body text={current.brief} lang={lang}/></details>}
        {selection && <blockquote>{selection.text}</blockquote>}
        <div className="co-by"><Avatar name={author}/><strong>{author || L('Open request','待领取')}</strong><time title={new Date(current.created).toLocaleString()}>{time(current.created)}</time></div>
        {open && <p role="status">{open.status === 'taken' ? L('Working on this request','正在处理这条任务') : L('Waiting for pickup','正在等待领取')}</p>}
        {notes.map(n => <div key={n.id} className={n.note ? 'co-note' : 'co-answer'}>
          {n.failed && <strong>{L('Could not finish','未完成')}</strong>}
          <Body rich={!n.failed} text={n.text} lang={lang}/>
        </div>)}
        {[...discussion, ...changes].map(link => {
          if (link.kind === 'proposal') return <Change key={link.id} id={link.id} lang={lang} load={load} decide={decide} onJump={onJump} proposal={proposals.find(p => p.id === link.id)}/>
          const thread = comments.find(c => c.id === link.id)
          return thread ? <section className="co-change" key={link.id}>
            <div className="co-by"><strong>{L('Discussion','讨论')}</strong><span className="co-state">{thread.resolved ? L('Resolved','已解决') : L('Open','讨论中')}</span>
              {onComment && <button className="co-link" onClick={() => onComment(thread.id)}>{L('On page','回到原文')}<ArrowUpRight size={14}/></button>}</div>
            <blockquote>{thread.quote}</blockquote>
            {[thread,...thread.replies].map(r => {
              const name = r.agentLabel || r.authorName
              return <div key={r.id} className="co-reply">
                <div className="co-by"><Avatar name={name?.split(' (')[0]}/><b>{name}</b><time>{time(r.created)}</time></div>
                <Body rich={r.byAgent} text={r.content} lang={lang} short/>
              </div>
            })}
          </section> : <p key={link.id}>{L('Discussion unavailable','讨论已不可用')}</p>
        })}
        {current.next.map(t => <button key={t.id} className="co-link co-next" onClick={() => go(t)}>{t.author} · {t.title}<ArrowRight size={16}/></button>)}
      </div>
    </article>
    <footer className="co-foot">
      <button className="co-link" disabled={!i} onClick={() => go(visible[i - 1])}><ArrowLeft size={16}/>{L('Previous','上一步')}</button>
      {pass && current.finished && !current.failed && <button className="co-action" onClick={() => pass(current)}>{L('Pass on','交给下一位')}<CornerDownRight size={15}/></button>}
      <button className="co-link" disabled={i === visible.length - 1} onClick={() => go(visible[i + 1])}>{L('Next','下一步')}<ArrowRight size={16}/></button>
    </footer>
  </div>
}
