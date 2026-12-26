import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, CircleAlert, FolderOpen, FolderPlus, Loader2, RefreshCw, RotateCcw, Square, Terminal, X } from 'lucide-react'
import { writingClients } from '@shared/writing-cli.js'
import { bridge } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { AiReply } from './AiReply.jsx'
import { ChangeRefs } from './ChangeRefs.jsx'
import { ConfirmAction } from './ConfirmAction.jsx'
import './writing-cli.css'

const desktop = bridge?.writing
const empty = { rows: [], draft: '' }
const setup = {
  codex: 'https://developers.openai.com/codex/cli/',
  claude: 'https://code.claude.com/docs/en/setup',
  gemini: 'https://geminicli.com/docs/get-started/installation/',
}
const actions = {
  read_experiment_file: ['Read experiment data', '读取实验数据'],
  list_experiment_files: ['List experiment files', '查看实验文件'],
  read_file: ['Read manuscript', '读取论文'],
  search_project: ['Search project', '搜索项目'],
  project_overview: ['Inspect project', '查看项目概况'],
  diagnose_compile: ['Diagnose compile errors', '诊断编译错误'],
  get_user_context: ['Check selection', '查看选区'],
  propose_edit: ['Propose edit', '提交改稿提议'],
  create_file: ['Propose new file', '提议新增文件'],
  list_proposals: ['Check pending edits', '查看待审改稿'],
  get_diff: ['Compare versions', '对比改动'],
  guide: ['Read writing guide', '查看写作指南'],
}

// 生命周期跟随论文。面板切换时保持正在进行的工作，不把本机对话发送到服务器的 Agent 队列。
export function useWritingCli(projectId, userId, enabled, refresh) {
  const [name, select] = useState('')
  const [available, setAvailable] = useState(null)
  const [folders, setFolders] = useState([])
  const [chats, setChats] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const active = useRef(null)
  const nextTurn = useRef(0)
  const chat = chats[name] ?? empty
  const request = useCallback((action, data) => desktop.request(projectId, userId, action, data), [projectId, userId])
  const update = useCallback((key, fn) => setChats(all => ({ ...all, [key]: fn(all[key] ?? empty) })), [])
  const detect = useCallback(() => {
    setError('')
    request('status').then(setAvailable).catch(() => { setAvailable([]); setError('connection') })
  }, [request])
  useEffect(() => {
    if (!desktop || !enabled) return
    const detach = desktop.onEvent(event => {
      const job = active.current
      if (!job || event.projectId !== projectId || event.userId !== userId || event.turn !== job.turn) return
      update(job.name, chat => {
        const rows = [...chat.rows]
        const last = rows.at(-1)
        if (event.type === 'text') {
          if (last?.role === 'assistant' && last.turn === job.turn) rows[rows.length - 1] = { ...last, text: last.text + event.text }
          else rows.push({ role: 'assistant', turn: job.turn, text: event.text })
        } else if (event.type === 'tool') {
          const i = rows.findIndex(row => row.id === event.id)
          rows[i < 0 ? rows.length : i] = { ...event, role: 'tool' }
        }
        return { ...chat, rows }
      })
    })
    return () => {
      active.current = null
      detach()
      request('close').catch(() => {})
    }
  }, [enabled, projectId, userId, request, update])
  useEffect(() => {
    setChats({})
    setFolders([])
    setBusy(false)
    setPicking(false)
    setError('')
    select('')
  }, [userId, projectId, enabled])

  async function changeFolders(id) {
    setPicking(true)
    setError('')
    try {
      const result = await request(id ? 'remove' : 'pick', id)
      if (result.status !== 'done') return setError(result.status)
      if (id) {
        setFolders(list => list.filter(f => f.id !== id))
        // 移除目录后，不再自动把含有实验数据的旧回答带入后续请求。
        setChats(all => Object.fromEntries(Object.entries(all).map(([key, chat]) =>
          [key, { ...chat, historyFrom: chat.rows.length }])))
      } else setFolders(result.folders)
    } catch { setError('folder') } finally { setPicking(false) }
  }

  function draft(value) { update(name, current => ({ ...current, draft: value })) }
  async function send(text, context, fromEditor = false) {
    if (active.current || !text.trim() || !enabled || !name || picking) return
    const turn = ++nextTurn.current
    active.current = { name, turn }
    setBusy(true)
    setError('')
    const history = chat.rows.slice(chat.historyFrom || 0).filter(row => !row.interrupted && (row.role === 'user' || row.role === 'assistant'))
      .slice(-12).map(row => ({ role: row.role, text: row.text.slice(0, 4000) }))
    const message = { role: 'user', text, turn, context: { file: context.file, line: context.line } }
    update(name, current => ({ ...current, draft: fromEditor ? current.draft : '', rows: [...current.rows, message] }))
    const selection = context.selection
    const { status } = await request('send', { name, turn, text, history,
      context: { ...message.context, selection: selection && {
        fromLine: selection.fromLine, toLine: selection.toLine, text: selection.text?.slice(0, 20000),
      } },
    }).catch(() => ({ status: 'connection' }))
    if (active.current?.turn !== turn) return
    active.current = null
    setBusy(false)
    if (status !== 'done') {
      update(name, current => ({
        ...current, draft: fromEditor ? current.draft : current.draft || text,
        rows: status === 'cancelled' ? current.rows.filter(row => row.turn !== turn) :
          current.rows.map(row => row.turn === turn ? { ...row, interrupted: true, status: row.status === 'running' ? 'fail' : row.status } : row),
      }))
      if (status !== 'cancelled') setError(status)
      if (status === 'account') setFolders([])
    }
    refresh().catch(() => {})
  }

  if (!desktop || !enabled) return null
  return {
    name, available, busy, picking, error, folders, ...chat, draftText: draft, changeFolders, send, detect,
    choose(key) { if (key) detect(); select(key); setError('') },
    stop() { request('stop').catch(() => setError('connection')) },
    reset() { update(name, () => empty); setError('') },
  }
}

export function WritingSelector({ cli }) {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  return <select className="writing-selector" value={cli.name} disabled={cli.busy || cli.picking}
    aria-label={zh ? '写作助手' : 'Writing assistant'} onChange={event => cli.choose(event.target.value)}>
    <option value="">{zh ? '项目 Agent' : 'Project agent'}</option>
    <optgroup label={zh ? '本机 CLI' : 'Local CLI'}>
      {Object.entries(writingClients).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </optgroup>
  </select>
}

export function WritingCli({ cli, projectId, context, onClearSelection, onJump, onOpenReview, proposals, presetRef }) {
  const { lang, t } = useI18n()
  const L = (en, zh) => lang === 'zh' ? zh : en
  const { name, available, busy, picking, folders, draft, rows, error } = cli
  const label = writingClients[name]
  const ready = available?.includes(name)
  const disabled = !ready || busy || picking
  const [reset, setReset] = useState(false)
  const scroller = useRef(null)
  const follow = useRef(true)
  const input = useRef(null)
  useEffect(() => {
    if (presetRef) presetRef.current = text => { cli.draftText(text); input.current?.focus() }
    return () => { if (presetRef) presetRef.current = null }
  }, [presetRef, name])
  useEffect(() => {
    const el = scroller.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [rows, busy, proposals])
  const relevant = proposals.filter(p => p.source === 'agent' && p.status === 'open' && p.agentLabel === label)
  const errors = {
    missing: L('CLI not found. Check the installation and refresh.', '未找到 CLI，请检查安装后重新检测。'),
    version: L('Update the CLI and try again.', '请更新 CLI 后重试。'),
    login: L('Sign in to the CLI in your terminal and try again.', '请在终端登录该 CLI 后重试。'),
    connection: L('Check your connection and Miraleaf server version, then retry.', '请检查网络和 Miraleaf 服务端版本后重试。'),
    folder: L('Choose a readable folder below the drive root.', '请选择磁盘根目录下可读取的文件夹。'),
    account: L('Sign in again with edit access to this paper.', '请使用有编辑权限的账号重新登录。'),
    busy: L('A request is already running.', '已有请求正在运行。'),
    stopped: L('Stopped. Submitted proposals remain in Review.', '已停止。已提交的提议仍可在审阅中查看。'),
    timeout: L('The CLI timed out. Check pending edits before retrying.', 'CLI 已超时。重试前请检查已有提议。'),
    failed: L('The CLI failed. Check sign-in, usage limits and the CLI version in your terminal.', 'CLI 运行失败，请在终端检查登录、额度和版本。'),
  }
  function send() {
    if (disabled || !draft.trim()) return
    follow.current = true
    cli.send(draft, context)
  }
  function suggest(text) { cli.draftText(text); input.current?.focus() }
  return <div className="panel agent-panel writing-cli">
    <div className="panel-head">
      <Terminal size={16} /><WritingSelector cli={cli}/>
      <span className="grow"/>
      <button className="ghost tiny" disabled={busy || picking} title={L('Detect CLIs again', '重新检测 CLI')} onClick={cli.detect}><RefreshCw size={14}/></button>
      <button className="ghost tiny" title={t('resetChat')} disabled={busy || !rows.length && !draft} onClick={() => setReset(true)}><RotateCcw size={14}/></button>
    </div>
    {reset && <ConfirmAction title={L('Clear this local conversation?', '清空这段本机对话？')} action={t('resetChat')}
      detail={L('Drafts in this chat will be removed. Existing proposals remain in Review.', '本对话的草稿会一并清空。已有提议仍保留在审阅中。')}
      onConfirm={cli.reset} onClose={() => setReset(false)}/>}
    <div className="agent-scroll" ref={scroller} onScroll={event => {
      const el = event.currentTarget
      follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40
    }}>
      {!rows.length && <div className="agent-empty">
        <Terminal size={22}/>
        <p className="strong">{ready ? L(`Write with ${label}`, `与 ${label} 一起写作`) : label}</p>
        {ready ? <>
          <p className="muted small">{L('Select text or add an experiment folder. Review proposed edits directly on the page.', '选中论文段落，或添加实验文件夹。改稿提议可直接在文中审阅。')}</p>
          <div className="writing-examples">
            {context.selection && <button disabled={!!draft} onClick={() => suggest(L('Polish the selection. Keep all numbers, formulas and citations unchanged.', '润色选区，保留全部数值、公式和引用。'))}>{t('quickPolish')}</button>}
            <button disabled={!!draft} onClick={() => suggest(folders.length
              ? L('Check the results against the shared experiment files. Cite the data sources and propose corrections.', '对照实验文件核对论文结果，注明数据来源并提出修订。')
              : L('Read the current section. Which claims need more experimental evidence?', '阅读当前章节，哪些结论还需要实验支撑？'))}>
              {folders.length ? L('Check experiment results', '核对实验结果') : L('Check the evidence', '检查实验证据')}
            </button>
          </div>
        </> : available ? <>
          <p className="muted small">{L(`Couldn’t find ${name}. Install it, sign in from your terminal, then check again.`, `未检测到 ${name}。请安装并在终端登录后重新检测。`)}</p>
          <div className="writing-examples">
            <a className="link small" href={setup[name]} target="_blank" rel="noreferrer">{L('Installation guide', '安装指南')} ↗</a>
            <button onClick={cli.detect}>{L('Check again', '重新检测')}</button>
          </div>
        </> : <Loader2 className="spin" size={16}/>}
      </div>}
      {rows.map((row, i) => row.role === 'user' ? <div className="msg user" key={i}>
        {row.context?.file && <div className="msg-context small">{row.context.file}{row.context.line ? ':' + row.context.line : ''}</div>}
        <p>{row.text}</p>
      </div> : row.role === 'assistant' ? <div className="msg assistant" key={i}><AiReply>{row.text}</AiReply></div> :
        <div className={'msg tool ' + row.status} key={i}>
          {row.status === 'ok' ? <Check size={13}/> : row.status === 'fail' ? <CircleAlert size={13}/> : <Loader2 className="spin" size={13}/>}
          <span title={row.name}>{actions[row.name]?.[lang === 'zh' ? 1 : 0] ?? row.name}{row.path && ' · ' + row.path}</span>
        </div>)}
      {busy && <div className="msg thinking" role="status"><Loader2 size={14} className="spin"/>{label} · {t('thinking')}</div>}
      <ChangeRefs projectId={projectId} proposals={relevant} canEdit onJump={onJump} onOpenReview={onOpenReview}/>
    </div>
    <div className="agent-compose">
      {error && <div role="alert" className={(error === 'stopped' ? 'muted' : 'error-box') + ' small'}>{errors[error] || errors.failed}</div>}
      <div className="context-row small">
        {context.file && <span className="chip">{context.file}{context.line ? ':' + context.line : ''}</span>}
        {context.selection && <span className="chip accent">{t('selection')} {context.selection.fromLine}–{context.selection.toLine}
          <button className="chip-x" aria-label={L('Clear selection', '清除选区')} onClick={onClearSelection}><X size={12}/></button></span>}
        {folders.map(folder => <span key={folder.id} className="chip accent"><FolderOpen size={12}/>{folder.name}
          <button className="chip-x" aria-label={L('Remove ', '移除 ') + folder.name} disabled={busy || picking} onClick={() => cli.changeFolders(folder.id)}><X size={12}/></button></span>)}
      </div>
      <div className="writing-box">
        <textarea ref={input} rows={3} value={draft} maxLength={20000} aria-label={t('agentPlaceholder')}
          placeholder={L(`Ask ${label} to revise this paper…`, `让 ${label} 修改论文或分析实验数据…`)}
          onChange={event => cli.draftText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }}/>
        <div className="row gap">
          <button className="ghost small" disabled={disabled} onClick={() => cli.changeFolders()}><FolderPlus size={15}/>{L('Add folder', '添加文件夹')}</button>
          <span className="muted small">{L('Read only', '只读')}</span><span className="grow"/>
          {busy ? <button className="primary" aria-label={L('Stop', '停止')} onClick={cli.stop}><Square size={14} fill="currentColor"/></button>
            : <button className="primary" aria-label={t('send')} disabled={disabled || !draft.trim()} onClick={send}><ArrowUp size={17}/></button>}
        </div>
      </div>
      <span className="muted small">{L('MCP · The CLI may send data to its model provider.', 'MCP · CLI 可能将读取的数据发送给模型服务商。')}</span>
    </div>
  </div>
}
