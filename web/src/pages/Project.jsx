import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Columns2, Maximize2, Minimize2, Ellipsis, FolderOpen, Search, AlertTriangle, ArrowLeft, BookMarked, Bot, ChevronDown, ChevronUp, Download, Eye, ChevronLeft, ChevronRight, FileCode2, FilePen, Pencil, GitPullRequestArrow, GraduationCap, History, Loader2, MessageSquareText, Library, MonitorDown, Network, Play, Send, Share2, Wifi, WifiOff } from 'lucide-react'
import { ProjectConnectionNote, useProjectLink } from '../components/ConnectionStatus.jsx'
import { connectEvents, get, patch, post } from '../api.js'
import { answerPage, visiblePage } from '../agentPages.js'
import { answerCompileRequest, bridge, compileProject, desktopSession, hasDesktop } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { usage } from '../usage.js'
import { ReviewResult } from '../components/ReviewResult.jsx'
import { BuildAdvice } from '../components/BuildAdvice.jsx'
import { useTexProgress } from '../texProgress.js'
import { TexSetup, useTexSetup } from '../components/TexSetup.jsx'
import { navigate } from '../main.jsx'
import { Modal } from '../components/Modal.jsx'
import { DesktopUpdate } from '../components/DesktopUpdate.jsx'
import { DesktopWindowButton } from '../components/DesktopWindowButton.jsx'
import { useVisitorLogin } from '../components/VisitorSession.jsx'
import { QuickActions } from '../components/QuickActions.jsx'
import './workspace.css'
import { Editor, colorFor } from '../components/Editor.jsx'
import { FileTree } from '../components/FileTree.jsx'
import { PdfViewer } from '../components/PdfViewer.jsx'
import { VisualView } from '../components/VisualView.jsx'
import { AgentPanel, ReviewPanel } from '../components/AgentPanel.jsx'
import { AgentWaitNotice, useAgentReminder } from '../components/Collaboration.jsx'
import { useWritingCli } from '../components/WritingCli.jsx'
import { CommentsPanel } from '../components/CommentsPanel.jsx'
import { OntologyPanel } from '../components/OntologyPanel.jsx'
import { HistoryPanel } from '../components/HistoryPanel.jsx'
import { ReviewerPanel } from '../components/ReviewerPanel.jsx'
import { SubmitPanel } from '../components/SubmitPanel.jsx'
import { ShareDialog } from '../components/ShareDialog.jsx'
import { CitationHover } from '../components/CitationHover.jsx'
import { ProjectLibrary } from '../components/ProjectLibrary.jsx'
import { useWritingReturn, WritingReturn } from '../components/WritingReturn.jsx'
import { ReferencesPanel } from '../components/ReferencesPanel.jsx'
import { labelMap, outline as outlineOf } from '@shared/latex.js'

// 按完整头像分配宽度，人数较多时留一个位置显示剩余人数。
function Presence({ online, compact }) {
  const limit = compact ? 3 : 5
  const visible = online.length > limit ? limit - 1 : online.length
  const rest = online.slice(visible)
  return <div className="presence">
    {online.slice(0, visible).map(person => <span key={person.id} className="avatar" style={{ background: colorFor(person.id) }}
      title={person.name}>{[...person.name][0]?.toUpperCase()}</span>)}
    {rest.length > 0 && <span className="avatar presence-more" title={rest.map(person => person.name).join(', ')}>+{rest.length}</span>}
  </div>
}

function WorkspacePane({ compact, open, close, label, className, width, children }) {
  const { t } = useI18n()
  if (!compact) return <aside className={className} style={{ width: open ? width : 0 }} inert={!open}>{children}</aside>
  if (!open) return null
  return (
    <Modal label={label} onClose={close}>
      <div className="sheet">
        <button className="ghost sheet-back" onClick={close}><ArrowLeft size={16} />{t('uxLeave')}</button>
        <aside className={className}>{children}</aside>
      </div>
    </Modal>
  )
}

function useStoredState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : JSON.parse(raw)
    } catch { return initial }
  })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(value)) }, [key, value])
  return [value, setValue]
}

/** "3 min ago" for the shared PDF's caption. */
function timeAgo(iso, t) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000))
  if (minutes < 1) return t('justNow')
  if (minutes < 60) return t('minutesAgo').replace('{n}', minutes)
  if (minutes < 60 * 24) return t('hoursAgo').replace('{n}', Math.round(minutes / 60))
  return new Date(iso).toLocaleDateString()
}

/**
 * Drag handle between two panes. `side` says where the pane it sizes lies
 * relative to the handle. Dragging well below the minimum collapses the pane,
 * dragging back out (or double-clicking, or the chevron) expands it again.
 */
function Splitter({ axis = 'x', side = 'before', size, min, max, collapsed, onResize, onCollapse, label }) {
  const start = event => {
    if (event.button !== 0) return
    event.preventDefault()
    const onToggle = Boolean(event.target.closest('.split-toggle'))
    let moved = false
    const origin = axis === 'x' ? event.clientX : event.clientY
    const base = collapsed ? 0 : size
    const limit = typeof max === 'function' ? max() : max
    document.body.classList.add('resizing', `resizing-${axis}`)
    const move = moveEvent => {
      const delta = ((axis === 'x' ? moveEvent.clientX : moveEvent.clientY) - origin) * (side === 'before' ? 1 : -1)
      if (!moved && Math.abs(delta) < 3) return
      moved = true
      const next = base + delta
      if (next < min * 0.5) { onCollapse(true); if (base) onResize(base) }
      else { onCollapse(false); onResize(Math.round(Math.max(min, Math.min(limit, next)))) }
    }
    const stop = () => {
      document.body.classList.remove('resizing', `resizing-${axis}`)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      // A press on the chevron without dragging is a click.
      if (!moved && onToggle) onCollapse(!collapsed)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }
  const Icon = axis === 'x' ? ((side === 'before') !== Boolean(collapsed) ? ChevronLeft : ChevronRight) : ((side === 'before') !== Boolean(collapsed) ? ChevronUp : ChevronDown)
  return (
    <div className={`splitter ${axis} ${collapsed ? 'collapsed' : ''}`} onPointerDown={start} onDoubleClick={event => { if (!event.target.closest('.split-toggle')) onCollapse(!collapsed) }} title={label}>
      <span className="split-toggle"><Icon size={11} /></span>
    </div>
  )
}

export function Project({ projectId, me, config }) {
  const { t, lang } = useI18n()
  const visitorLogin = useVisitorLogin()
  const [project, setProject] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [currentId, setCurrentId] = useStoredState(`miraleaf.open.${projectId}`, null)
  const [mode, setMode] = useStoredState('miraleaf.mode', 'visual')
  // Suggesting: edits become proposals to accept or reject instead of changing the file.
  const [suggesting, setSuggesting] = useStoredState('miraleaf.suggesting', false)
  // Temporary panes on a narrow screen never overwrite the desktop arrangement.
  const [compact, setCompact] = useState(() => window.innerWidth < 1080)
  const [roomForChat, setRoomForChat] = useState(() => window.innerWidth >= 761)
  const [sheet, setSheet] = useState(null)
  const [desktopPanel, setDesktopPanel] = useStoredState('miraleaf.panel', null)
  const panel = compact ? (sheet === 'files' ? null : sheet) : desktopPanel
  // Hide panes in place. They keep their layout, unsent text and active tab.
  const [focus, setFocus] = useState(false)
  const [mineOnly, setMineOnly] = useState(false)
  const [offers, setOffers] = useState([])
  const [libraryRevision, setLibraryRevision] = useState(0)
  const refreshLibrary = () => setLibraryRevision(n => n + 1)
  const [citationSearch, setCitationSearch] = useState(null)
  const citeBookmark = useRef(null)
  const clearBookmark = () => { citeBookmark.current = null }
  const setPanel = next => {
    setMineOnly(false)
    clearBookmark()
    setCitationSearch(null)
    setFocus(false)
    if (compact) setSheet(next)
    else setDesktopPanel(next)
  }
  const [quick, setQuick] = useState(false)
  const [agentText, setAgentText] = useState('')
  const [commentText, setCommentText] = useState('')
  const submissionDrafts = useRef({ queues: new Map() })
  const [reviewNote, setReviewNote] = useState('')
  const [replies, setReplies] = useState({})
  useEffect(() => {
    const media = matchMedia('(max-width: 1079px)')
    const resized = () => {
      setCompact(media.matches)
      setSheet(hasDesktop && media.matches && desktopPanel==='agent' && chat.matches ? 'agent' : null)
      if (hasDesktop && !media.matches && sheet==='agent') setDesktopPanel('agent')
      setFocus(false)
    }
    const chat = matchMedia('(min-width: 761px)')
    const updateChat = () => setRoomForChat(chat.matches)
    media.addEventListener('change', resized)
    chat.addEventListener('change', updateChat)
    return () => {
      media.removeEventListener('change', resized)
      chat.removeEventListener('change', updateChat)
    }
  }, [sheet,desktopPanel,setDesktopPanel])
  const [insightsKey, setInsightsKey] = useState(0)
  const [pausedReview, setPausedReview] = useState(false)
  const [submitKey, setSubmitKey] = useState(0)
  const [sideWidth, setSideWidth] = useStoredState('miraleaf.sideWidth', 236)
  const [desktopHidden, setDesktopHidden] = useStoredState('miraleaf.sideHidden', false)
  const sideHidden = compact ? sheet !== 'files' : desktopHidden
  const setSideHidden = hidden => {
    setFocus(false)
    if (compact) setSheet(hidden ? null : 'files')
    else setDesktopHidden(hidden)
  }
  const [outlineHeight, setOutlineHeight] = useStoredState('miraleaf.outlineHeight', 240)
  const [outlineHidden, setOutlineHidden] = useStoredState('miraleaf.outlineHidden', false)
  const [drawerWidth, setDrawerWidth] = useStoredState('miraleaf.drawerWidth', 420)
  const [issuesHeight, setIssuesHeight] = useStoredState('miraleaf.issuesHeight', 220)
  const lastPanel = useRef(panel || 'agent')
  if (panel) lastPanel.current = panel
  const [build, setBuild] = useState(null)
  const [buildCount, setBuildCount] = useState(0)
  const compiling = buildCount > 0
  const manualBuild = useRef(false)
  const installing = useTexProgress(projectId, 'compile', compiling, t)
  const [pdfVersion, setPdfVersion] = useState(Date.now())
  const [pdfUrl, setPdfUrl] = useState(null)
  const [previousUrl, setPreviousUrl] = useState(null)
  const [compare, setCompare] = useState(false)
  const [pdfBehind, setPdfBehind] = useState(false)
  const [buildError, setBuildError] = useState('')
  const [decision, setDecision] = useState(null)
  const decisionRef = useRef(null)
  const revision = useRef(0)
  const changed = useCallback(() => {
    revision.current++
    setPdfBehind(true)
    setDecision(item => item?.status === 'verified' ? { ...item, status: 'stale' } : item)
  }, [])
  const reviewed = useCallback(detail => {
    const item = { ...detail, status: detail.status ?? 'ready', key: ++revision.current }
    decisionRef.current = item
    setDecision(item)
    if (item.applied || item.status === 'undone') {
      setPdfBehind(true)
      setSharedPdf(pdf => pdf && { ...pdf, stale: true })
    }
    if (item.verify && hasDesktop) {
      setSheet(open => open==='agent' && window.innerWidth>=761 ? open : null)
      runCompileRef.current(undefined, 'compile')
    }
  }, [])
  useEffect(() => {
    const receive = ({ detail }) => { if (detail.projectId === projectId) reviewed(detail) }
    window.addEventListener('miraleaf:reviewed', receive)
    return () => window.removeEventListener('miraleaf:reviewed', receive)
  }, [projectId, reviewed])
  // The PDF a member shared with the project. Only shown in a plain browser; the desktop app shows its own build.
  const [sharedPdf, setSharedPdf] = useState(null)
  const [issuesOpen, setIssuesOpen] = useState(false)
  const [highlights, setHighlights] = useState([])
  const [selection, setSelection] = useState(null)
  const [cursorLine, setCursorLine] = useState(null)
  const [assignment, setAssignment] = useState({})
  const [comments, setComments] = useState([])
  const [activeComment, setActiveComment] = useState(null)
  const [proposals, setProposals] = useState([])
  const [ontology, setOntology] = useState(null)
  const [agent, setAgent] = useState({ messages: [], busy: false, results: {}, requests: [], outside: null })
  const [symbols, setSymbols] = useState(null)
  const [online, setOnline] = useState([])
  const hasLivePresence = useRef(false)
  const [connection, setConnection] = useState(null)
  const [accessIssue, setAccessIssue] = useState(null)
  const { connected, note, docs } = useProjectLink(projectId, connection, accessIssue)
  const offlineNote = note || 'uxConnecting'
  const interrupted = useRef(null)
  useEffect(() => {
    if (!project || !['visual','source','pdf'].includes(mode)) return
    usage('writing.' + mode,'view')
  }, [mode, project?.id])
  const [share, setShare] = useState(false)
  const [references, setReferences] = useState(false)
  const [historyKey, setHistoryKey] = useState(0)
  const [editorKey, setEditorKey] = useState(0)
  const [visualKey, setVisualKey] = useState(0)
  const [visualFocus, setVisualFocus] = useState(null)
  const [visualSelection, setVisualSelection] = useState(null)
  const visualApi = useRef(null)
  const editorArea = useRef(null)
  const positionKey = `miraleaf.pdf.${me.user.id}.${projectId}`
  const [split, setSplit] = useStoredState(positionKey + '.split', false)
  const [fraction, setFraction] = useStoredState('miraleaf.pdfFraction', .46)
  const [space, setSpace] = useState(0)
  const splitVisible = split && mode !== 'pdf' && space >= 700
  const pdfWidth = Math.max(315, Math.min(space - 375, Math.round(space * fraction)))
  const splitLabel = splitVisible ? (lang === 'zh' ? '收起并排预览' : 'Close side preview') : (lang === 'zh' ? '并排预览 PDF' : 'Preview PDF alongside')
  useEffect(() => {
    if (!editorArea.current) return
    const observer = new ResizeObserver(([entry]) => setSpace(Math.floor(entry.contentRect.width)))
    observer.observe(editorArea.current)
    return () => observer.disconnect()
  }, [project?.id])
  const showPreview = () => {
    if (compact && space < 700) { setMode('pdf'); return }
    if (space < 700) setFocus(true)
    setSplit(true)
  }
  const [windowId] = useState(() => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''))
  const [allowPages, setAllowPages] = useState(true)
  const pageView = () => allowPages ? { windowId, mode, page: visiblePage(editorArea.current, mode) } : undefined
  const pageRequest = useRef(null)
  pageRequest.current = event => {
    if (!allowPages || project?.id !== projectId) return
    const shared = !hasDesktop && sharedPdf
    return answerPage(event, { windowId, project, visual: visualApi.current, editor: editorApi.current,
      pdfUrl: shared ? `/api/projects/${projectId}/pdf` : compare ? previousUrl : pdfUrl, hash: shared?.hash,
      buildId: hasDesktop && !compare && typeof pdfVersion === 'string' ? pdfVersion : undefined })
  }
  const [allText, setAllText] = useState({})
  const editorApi = useRef(null)
  const pendingJump = useRef(null)
  const agentPreset = useRef(null)

  useEffect(() => {
    if (project?.name) document.title = `${project.name} · ${config.siteName}`
    return () => { document.title = config.siteName }
  }, [project?.name, config.siteName])

  const canEdit = project && project.role !== 'viewer'
  const reminder = useAgentReminder(agent, canEdit && !me.user.visitor && connected !== false)
  const files = project?.files ?? []
  const current = files.find(file => file.id === currentId) ?? null

  const progress = useWritingReturn({ project, projectId, user: me.user.id, current, mode, area: editorArea,
    editor: editorApi, visual: visualApi, connected, setMode, setCurrentId, setSheet, setNotice, zh: lang === 'zh' })
  const chooseMode = next => { clearBookmark(); progress.modeChosen(); setMode(next) }
  const searchReferences = (item = {}) => {
    setPanel('refs')
    if (!compact && mode === 'visual') citeBookmark.current = visualApi.current?.citationBookmark()
    setCitationSearch(item)
  }
  useEffect(() => {
    const route = history.state
    if (!project?.id || route?.writingProject !== projectId || route.user !== me.user.id) return
    history.replaceState(null, '', location.href)
    if (route.linkFailed) {
      setReferences('retry')
    } else if (route.itemId && canEdit) searchReferences(route)
  }, [project?.id])

  const loadProject = useCallback(async () => {
    try {
      const data = await get(`/api/projects/${projectId}`)
      setProject(data)
      setBuild(data.build)
      setSharedPdf(data.pdf ?? null)
      // 初次加载的快照可能晚于实时在线名单到达，不能覆盖刚出现的头像。
      if (!hasLivePresence.current) setOnline(data.online)
      return data
    } catch (problem) { setError(problem.message) }
  }, [projectId])
  const loadComments = useCallback(() => get(`/api/projects/${projectId}/comments`).then(setComments), [projectId])
  // A long proposal is listed without its two texts (`texts: false`). One's own suggestions are edited further on the
  // Visual page, which needs them: those are asked for by id, once per state of the suggestion.
  const ownTexts = useRef(new Map())
  const loadProposals = useCallback(async () => {
    const [list, files] = await Promise.all([
      get(`/api/projects/${projectId}/proposals?status=open`),
      get(`/api/projects/${projectId}/file-proposals`).catch(() => null),
    ])
    if (files) setOffers(files)
    const whole = await Promise.all(list.map(item => {
      if (!(item.texts === false && item.source === 'user' && !item.commentId && item.userId === me.user.id)) return item
      const kept = ownTexts.current.get(item.id)
      if (kept?.updated === item.updated) return kept
      return get(`/api/projects/${projectId}/proposals/${item.id}`).then(full => { ownTexts.current.set(item.id, full); return full }).catch(() => item)
    }))
    for (const id of ownTexts.current.keys()) if (!list.some(item => item.id === id)) ownTexts.current.delete(id)
    setProposals(whole)
  }, [projectId, me.user.id])
  const cli = useWritingCli(projectId, me.user.id, !!canEdit && !me.user.visitor, loadProposals)
  // 桌面窄窗口仍让用户对照论文聊天，保留底部工具栏和其他面板的原有布局。
  const dockChat = compact && roomForChat && cli && panel === 'agent'
  const [askingFix, setAskingFix] = useState(false)
  const loadOntology = useCallback(() => get(`/api/projects/${projectId}/ontology`).then(setOntology), [projectId])
  const loadSymbols = useCallback(() => get(`/api/projects/${projectId}/symbols`).then(setSymbols).catch(() => {}), [projectId])
  // The socket can report a listener joining or leaving before an older HTTP snapshot arrives.
  const latestPresence = useRef(null)
  const loadAgent = useCallback(async () => {
    if (me.user.visitor) return
    const before = latestPresence.current
    const data = await get(`/api/projects/${projectId}/agent`)
    const latest = latestPresence.current
    if (latest && (latest !== before || latest.disconnected)) {
      data.participants = latest.participants
      if (data.outside) data.outside.seen = latest.seen
    }
    setAgent(state => ({ ...state, ...data }))
  }, [projectId, me.user.visitor])

  useEffect(() => {
    const started = performance.now()
    loadProject().then(data => {
      usage('writing.load',data?'ok':'error',performance.now()-started)
      if (!data) return
      setPausedReview(data.pausedReview === true)
      if (['partial','failure'].includes(data.build?.status)) setIssuesOpen(true)
      if (!data.files.some(file => file.id === currentId)) setCurrentId(data.files.find(file => file.path === data.main)?.id ?? data.files[0]?.id ?? null)
    })
    loadComments(); loadProposals(); loadOntology(); loadSymbols(); loadAgent()
    // The last PDF this computer built for the project, if any.
    if (!hasDesktop) return
    const readPdf = () => bridge.pdfUrl(projectId).then(url => { setPdfUrl(url); setPdfVersion(Date.now()) }).catch(() => {})
    const built = ({ data }) => {
      if (data?.type === 'pdf' && data.projectId === projectId) {
        setPreviousUrl(null)
        setCompare(false)
        changed()
        readPdf()
      }
    }
    readPdf()
    desktopSession?.addEventListener('message', built)
    return () => desktopSession?.removeEventListener('message', built)
  }, [projectId])

  // 兼容旧桌面版保存的缺少 TeX 报告。每台电脑单独检测，不根据另一台电脑的失败判断。
  const missingTex = build?.noTex || build?.issues?.some(issue => /^(No TeX distribution found|未找到 TeX 发行版|没有找到 TeX 发行版)/i.test(issue.message))
  const setup = useTexSetup(projectId, missingTex, setIssuesOpen, !!project && !build && !pdfUrl)
  const { phase: texSetup, checkTex, prepare, setPhase } = setup
  const preparing = texSetup === 'installing' || texSetup === 'waiting'
  const setupTitle = { ready: 'texReady', failed: 'texFailed', installing: 'texPreparing', waiting: 'texAwaiting' }[texSetup] ?? 'texFirst'

  /** Compile on this computer (desktop app); `requestId` answers a compile the agent asked for. */
  const runCompile = useCallback(async (requestId, action = 'check') => {
    if (!hasDesktop) { setMode('pdf'); return }
    // 安装期间即使多次按下快捷键，也只续编一次。Agent 请求单独返回结果。
    if (!requestId && manualBuild.current) return
    if (!requestId) manualBuild.current = true
    if (!requestId) usage('compile.start','start')
    const item = !requestId ? decisionRef.current : null
    const checking = item?.applied && !item.conflicts
    const report = status => {
      if (checking) setDecision(old => old?.key === item.key ? { ...old, status } : old)
    }
    if (!requestId) setBuildError('')
    setBuildCount(count => count + 1)
    try {
      if (!requestId && !await prepare(action)) return
      if (requestId) changed()
      const started = revision.current
      const result = await compileProject(projectId, { requestId, share: shareRef.current })
      setBuild(result)
      if (!requestId || !manualBuild.current) setPhase(result.noTex ? 'missing' : null)
      setCompare(false)
      setHighlights([])
      setPreviousUrl(result.previousUrl ?? null)
      if (result.pdfUrl) {
        setPdfUrl(result.pdfUrl)
        setPdfVersion(result.id ?? Date.now())
      }
      setVisualKey(key => key + 1)
      if (result.status !== 'success' || !result.pdfUrl) {
        if (result.status !== 'success') setIssuesOpen(true)
        setPdfBehind(true)
        report(result.status === 'success' ? 'unknown' : 'failed')
        return
      }
      if (!requestId) setIssuesOpen(false)
      let current = started === revision.current
      if (checking) {
        // 不把编译期间到达的改动、未发送的本机编辑或另一窗口的构建当作验证通过。
        const atCheck = revision.current
        const manifest = await get(`/api/projects/${projectId}/manifest`).catch(() => null)
        const pending = visualApi.current?.hasPendingEdits() || editorApi.current?.hasPendingEdits()
        current = !!manifest?.fingerprint && manifest.fingerprint === result.fingerprint &&
          atCheck === revision.current && !pending && decisionRef.current?.key === item.key
        report(current ? 'verified' : !manifest || pending ? 'unknown' : 'stale')
      }
      setPdfBehind(!current)
    } catch (problem) {
      if (requestId) setError(problem.message)
      else {
        usage('compile.start','error')
        setBuildError(problem.message)
        setPdfBehind(true)
        report('unknown')
      }
    } finally {
      if (!requestId) manualBuild.current = false
      setBuildCount(count => count - 1)
    }
  }, [projectId, prepare, setPhase, changed])
  const shareRef = useRef(false)
  shareRef.current = Boolean(canEdit && project?.sharePdf)
  const runCompileRef = useRef(runCompile)
  runCompileRef.current = runCompile

  // One event stream drives every panel.
  useEffect(() => connectEvents(projectId, event => {
    if (['connected', 'files', 'project', 'reload', 'text', 'comments', 'proposals', 'versions'].includes(event.type)) progress.refresh()
    switch (event.type) {
      case 'project-library': refreshLibrary(); break
      case 'connected':
        refreshLibrary()
        if (interrupted.current) {
          const { restart, since, access, link } = interrupted.current
          interrupted.current = null
          if (!access) usage(restart ? 'system.restart' : 'system.sync', 'ok', Date.now() - since, link)
          // 补回断线期间漏掉的项目事件，保留当前编辑器和未同步的本地修改。
          loadProject()
          loadSymbols()
          loadComments().catch(() => {})
          loadProposals().catch(() => {})
          setHistoryKey(key => key + 1)
          setVisualKey(key => key + 1)
          setInsightsKey(key => key + 1)
        }
        setAccessIssue(null)
        setConnection('connected')
        if (latestPresence.current?.disconnected) {
          latestPresence.current = null
          loadAgent().catch(() => {})
        }
        break
      case 'disconnected':
        changed()
        // 断线后的登录验证可能再次通知暂停。保留首次中断，恢复时才能匹配同一轮。
        interrupted.current ??= { restart: event.restart, since: Date.now(), access: event.access, link:event.link }
        setAccessIssue(event.access ? event : null)
        hasLivePresence.current = false
        if (!event.access) usage(event.restart ? 'system.restart' : 'system.sync', event.restart ? 'start' : 'error', undefined, event.link)
        setConnection(event.restart ? 'restart' : 'disconnected')
        latestPresence.current = { disconnected: true, participants: [], seen: null }
        setAgent(state => ({ ...state, participants: [], outside: state.outside && { seen: null } }))
        break
      case 'files': case 'project': changed(); loadProject(); loadSymbols(); setVisualKey(key => key + 1); setHistoryKey(key => key + 1); break
      case 'reload': changed(); loadProject(); setEditorKey(key => key + 1); break
      // A file's text changed (someone typing in the source editor, a block saved on another Visual page or on a phone):
      // the Visual page reads the files again; it keeps what is being typed in a block (render in visual/engine.js).
      case 'text': changed(); setVisualKey(key => key + 1); break
      case 'presence':
        if (event.online) {
          hasLivePresence.current = true
          setOnline(event.online)
        }
        break
      case 'comments': loadComments(); break
      case 'proposals': loadProposals(); setHistoryKey(key => key + 1); break
      case 'ontology': loadOntology(); break
      case 'reviews': setPausedReview(false); setInsightsKey(key => key + 1); break
      case 'insights': setInsightsKey(key => key + 1); break
      case 'versions': setHistoryKey(key => key + 1); setSubmitKey(key => key + 1); break
      case 'revisions': setSubmitKey(key => key + 1); break
      // Builds are per user; this is our own report echoed back (e.g. from another window).
      case 'compile.done': setBuild(event.build); break
      case 'pdf': setSharedPdf(event.pdf ?? null); break
      case 'page.request': pageRequest.current?.(event)?.catch(() => {}); break
      // The agent wants a compile: only the desktop app can run one.
      case 'compile.request': if (hasDesktop) answerCompileRequest(event.requestId, runCompileRef.current); break
      case 'agent': {
        const inner = event.event
        if (inner.type === 'message') setAgent(state => ({ ...state, messages: [...state.messages.filter(message => message.id !== inner.message.id), inner.message] }))
        else if (inner.type === 'busy') { setAgent(state => ({ ...state, busy: inner.busy })); if (!inner.busy) { loadProposals(); loadOntology() } }
        else if (inner.type === 'tool_result') setAgent(state => ({ ...state, results: { ...state.results, [inner.id]: inner } }))
        // A request that waits for an agent outside the server: queued, taken, closed or taken back (its line leaves the conversation).
        else if (inner.type === 'request') {
          const open = inner.request.status === 'waiting' || inner.request.status === 'taken'
          setAgent(state => ({
            ...state,
            requests: [...(state.requests ?? []).filter(request => request.id !== inner.request.id), ...(open ? [inner.request] : [])],
            messages: inner.drop ? state.messages.filter(message => message.id !== inner.drop) : state.messages,
          }))
          if (!open) { loadProposals(); loadOntology() }
        } else if (inner.type === 'outside') {
          latestPresence.current = inner
          setAgent(state => ({ ...state, participants: inner.participants ?? [], outside: state.outside && { seen: inner.seen } }))
        }
        break
      }
      default: break
    }
  }, windowId, me.user.id), [projectId, windowId, me.user.id])

  // Export reminders stay long enough to read, then leave on their own.
  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(''), notice === t('uxSync') ? 3200 : 12_000)
    return () => clearTimeout(timer)
  }, [notice, t])

  // Keep the agent's view of "what the user is looking at" current.
  const contextTimer = useRef(null)
  useEffect(() => {
    if (me.user.visitor) return
    clearTimeout(contextTimer.current)
    contextTimer.current = setTimeout(() => {
      post(`/api/projects/${projectId}/agent/context`, {
        file: (mode === 'visual' ? visualFocus?.file : null) ?? current?.path ?? null, line: (mode === 'visual' ? visualFocus?.line : null) ?? cursorLine ?? null,
        selection: mode === 'visual' && visualSelection ? { file: visualSelection.file, fromLine: visualSelection.fromLine, toLine: visualSelection.toLine, text: visualSelection.text.slice(0, 20000) }
          : mode === 'visual' && visualFocus ? { file: visualFocus.file, fromLine: visualFocus.line, toLine: visualFocus.line + visualFocus.text.split('\n').length - 1, text: visualFocus.text.slice(0, 20000) }
          : selection && current ? { file: current.path, fromLine: selection.fromLine, toLine: selection.toLine, text: selection.text.slice(0, 20000) } : null,
      }).catch(() => {})
    }, 300)
  }, [current?.path, cursorLine, selection, mode, visualFocus, visualSelection])

  // Outline and labels need the text of every .tex file.
  useEffect(() => {
    const texFiles = files.filter(file => file.path.endsWith('.tex'))
    Promise.all(texFiles.map(file => get(`/api/projects/${projectId}/files/${file.id}/raw`).then(text => [file.path, text]).catch(() => [file.path, ''])))
      .then(entries => setAllText(Object.fromEntries(entries)))
  }, [project?.updated, files.length, mode])

  const labels = useMemo(() => {
    const main = allText[project?.main] ?? ''
    const order = [main, ...[...main.matchAll(/\\(?:input|include)\{([^}]+)\}/g)].map(match => allText[match[1].endsWith('.tex') ? match[1] : `${match[1]}.tex`] ?? '')]
    return labelMap(order)
  }, [allText, project?.main])
  const outline = useMemo(() => {
    const items = []
    for (const [path, text] of Object.entries(allText)) for (const item of outlineOf(text)) items.push({ ...item, path })
    const mainOrder = [project?.main, ...[...(allText[project?.main] ?? '').matchAll(/\\(?:input|include)\{([^}]+)\}/g)].map(match => match[1].endsWith('.tex') ? match[1] : `${match[1]}.tex`)]
    return items.sort((a, b) => (mainOrder.indexOf(a.path) + 1 || 99) - (mainOrder.indexOf(b.path) + 1 || 99) || a.line - b.line)
  }, [allText, project?.main])

  const openFile = useCallback((file, line) => {
    if (!file) return
    if (file.type && file.type !== 'text') { window.open(`/api/projects/${projectId}/files/${file.id}/raw`, '_blank', 'noopener'); return }
    if (file.id === currentId) { if (line) editorApi.current?.jump(line); return }
    pendingJump.current = line ?? null
    setSelection(null)
    setCurrentId(file.id)
  }, [currentId, projectId])

  function selectFile(file) {
    clearBookmark()
    progress.modeChosen()
    setSheet(null)
    openFile(file)
    if (file.type !== 'text') return
    if (mode === 'visual' && visualApi.current?.scrollToFile(file.path)) return
    setMode('source')
  }

  const jumpTo = useCallback((path, line) => {
    const file = files.find(entry => entry.path === path || entry.path === `${path}.tex`)
    if (file) { if (!dockChat) setSheet(null); setMode('source'); openFile(file, line) }
  }, [files, openFile, dockChat])

  // Run a queued jump once the new editor has synced.
  useEffect(() => {
    const timer = setInterval(() => {
      if (pendingJump.current && editorApi.current && editorApi.current.text().length) {
        editorApi.current.jump(pendingJump.current)
        pendingJump.current = null
      }
    }, 120)
    return () => clearInterval(timer)
  }, [])

  const compile = action => runCompileRef.current(undefined, action)

  useEffect(() => {
    const onKey = event => {
      if (focus && event.key === 'Escape' && !event.defaultPrevented && !event.isComposing &&
          !document.querySelector('dialog[open], .vx-pop, .vx-fmt') && !event.target.closest?.('input, textarea, [contenteditable]')) setFocus(false)
      if (!(event.metaKey || event.ctrlKey) || event.isComposing || event.defaultPrevented || event.altKey) return
      const key = event.key.toLowerCase()
      if (document.querySelector('dialog[open]')) return
      if (event.shiftKey) {
        if (key === ' ' && canEdit && !me.user.visitor && mode !== 'pdf' && editorArea.current?.contains(event.target)) {
          event.preventDefault()
          searchReferences()
        }
        return
      }
      if (key === 'k') { event.preventDefault(); setQuick(true); return }
      if (key !== 's' && key !== 'enter') return
      if (key === 'enter' && event.target.closest('input, textarea, [contenteditable]:not(.cm-content)')) return
      event.preventDefault()
      if (!hasDesktop && key === 's') {
        const hint = mode === 'source' ? 'suggestHint' : 'suggestTitle'
        setNotice(t(!connected ? offlineNote : !canEdit ? 'readOnly' : suggesting && mode !== 'pdf' ? hint : 'uxSync'))
        return
      }
      compile()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [connected, offlineNote, canEdit, mode, suggesting, t, focus, compact])

  async function forwardSearch(path = current?.path, line = editorApi.current?.cursorLine() ?? 1) {
    if (!path || !pdfUrl) return
    const boxes = await bridge.forward(projectId, path, line, 1).catch(() => [])
    setCompare(false)
    if (!boxes.length) setNotice(lang === 'zh' ? '未找到对应的 PDF 位置，请检查排版。' : 'No matching PDF position. Check the layout.')
    if (!splitVisible) setMode('pdf')
    setHighlights(boxes.slice(0, 3))
    setTimeout(() => setHighlights([]), 4500)
  }

  async function inverseSearch(page, x, y) {
    if (!hasDesktop) return
    const target = await bridge.inverse(projectId, page, x, y).catch(() => null)
    if (target?.file) jumpTo(target.file, target.line)
  }

  function askAgent(text) {
    setPanel('agent')
    setTimeout(() => agentPreset.current?.(text), 50)
  }

  /** Send a request straight to the agent with an exact selection (from the Visual page); its proposal shows in place. */
  async function askAgentAbout({ text, selection: about }) {
    if (visitorLogin) return visitorLogin()
    if (cli?.name) {
      if (cli.busy || cli.picking) throw new Error(t('thinking'))
      setPanel('agent')
      void cli.send(text, { file: about?.file, line: about?.fromLine, selection: about }, true)
      return
    }
    clearTimeout(contextTimer.current)
    try {
      if (about) await post(`/api/projects/${projectId}/agent/context`, { file: about.file, line: about.fromLine, selection: { file: about.file, fromLine: about.fromLine, toLine: about.toLine, text: about.text.slice(0, 20000) } })
      await post(`/api/projects/${projectId}/agent/messages`, { text, pageView: pageView() })
    } catch (problem) {
      setNotice(problem.message)
      throw problem
    }
  }

  const citationPosition = () => {
    if (mode === 'visual') return JSON.stringify(['visual', visualApi.current?.citationPosition()])
    const cursor = editorApi.current?.view?.state.selection.main
    return JSON.stringify([mode, currentId, cursor?.anchor, cursor?.head])
  }

  /**
   * Put a citation where the writer is: at the caret of the Visual page (or, when no block has it, at the place clicked next),
   * at the cursor of the source editor when a .tex file is open, else on the clipboard. Answers which of the three happened.
   */
  const insertCitation = (source, options) => {
    if (mode === 'visual' && visualApi.current?.insertCitation) {
      citeBookmark.current?.()
      clearBookmark()
      return visualApi.current.insertCitation(source, options)
    }
    const view = mode === 'source' && /\.tex$/i.test(current?.path ?? '') ? editorApi.current?.view : null
    if (view) {
      const at = view.state.selection.main.head
      const before = view.state.sliceDoc(Math.max(0, at - 1), at)
      const text = `${before && !/[\s~({\[]/.test(before) ? '~' : ''}${source}`
      view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true })
      view.focus()
      return 'inserted'
    }
    navigator.clipboard?.writeText(source).catch(() => {})
    return 'copied'
  }

  const showComment = id => { const comment = comments.find(item => item.id === id); if (!comment) return; setActiveComment(id); if (mode === 'visual' && visualApi.current) visualApi.current.showComment(id); else { setPanel('comments'); jumpTo(comment.path, comment.line) } }
  // A proposed change is shown where it applies: on the Visual page its card opens at the place (one hunk of it when `index` says which), else the source editor goes to its line, where it is marked.
  const jumpProposal = (path, line, proposal, index = null) => { if (!dockChat) setSheet(null); if (!(mode === 'visual' && proposal && visualApi.current?.showProposal(proposal.id, index))) jumpTo(path, line) }
  const fileProposals = useMemo(() => proposals.filter(proposal => proposal.status === 'open' && proposal.path === current?.path), [proposals, current?.path])
  const showReviewCard = key => { setPanel('review'); setTimeout(() => document.getElementById(`proposal-${key.split(':')[0]}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80) }

  const commentRanges = useMemo(() => comments.filter(comment => !comment.resolved && comment.fileId === currentId && comment.start != null)
    .map(comment => ({ id: comment.id, start: comment.start, end: comment.end, title: comment.content, active: comment.id === activeComment })), [comments, currentId, activeComment])
  const claimRanges = useMemo(() => (ontology?.nodes ?? []).filter(node => node.kind === 'claim' && node.selection?.fileId === currentId && node.location?.current)
    .map(node => {
      const text = editorApi.current?.text() ?? ''
      const start = text.indexOf(node.location.current)
      return start >= 0 ? { start, end: start + node.location.current.length, title: node.title } : null
    }).filter(Boolean), [ontology, currentId, editorKey])

  if (error && !project) return <div className="center-page"><div className="error-box">{error} <button className="link" onClick={() => navigate('/')}>{t('backToProjects')}</button></div></div>
  if (!project) return <div className="splash"><span className="brand-mark" /></div>

  const errors = build?.issues?.filter(issue => issue.level === 'error') ?? []
  const failedBuild = build?.status === 'failure' || build?.status === 'partial'
  const canAskFix = failedBuild && canEdit && !me.user.visitor && !missingTex
  const fixTarget = assignment.assignee || (agent.status?.ready ? 'builtin' : 'queue')
  const queueFix = !cli?.name && fixTarget === 'queue' && !agent.participants?.length
  const fixBusy = askingFix || compiling || (cli?.name ? cli.busy || cli.picking : !agent.status || (fixTarget === 'builtin' && agent.busy))

  // 仅从按钮发起，不占用输入框，不把无关选区当成改稿目标。
  async function askBuildFix() {
    if (!canAskFix || fixBusy) return false
    setAskingFix(true)
    try {
      if (cli?.name) {
        setPanel('agent')
        if (!cli.available?.includes(cli.name)) return false
        const text = lang === 'zh'
          ? '请用 diagnose_compile 诊断最近一次编译的首个错误，核实源码后用 propose_edit 提出最小修复，留给我审阅。'
          : 'Use diagnose_compile to check the last build. Explain the first error and propose a minimal verified fix with propose_edit for review.'
        await cli.send(text, { file: errors[0]?.file, line: errors[0]?.line }, true)
      } else {
        await post(`/api/projects/${projectId}/agent/compile-fix`, { buildId: build.id, target: fixTarget })
        setPanel('agent')
      }
      return true
    } catch (problem) {
      setError(problem.message)
      if (problem.code === 'build_changed') loadProject()
      return false
    } finally { setAskingFix(false) }
  }
  // What was asked of an outside agent about the text (a review round is followed in its own panel).
  const asked = (agent.requests ?? []).filter(request => request.kind !== 'review')
  const warnings = build?.issues?.filter(issue => issue.level !== 'error') ?? []
  const mySuggestions = proposals.filter(p => p.status === 'open' && p.source === 'user' && p.userId === me.user.id)
  const searchLabel = lang === 'zh' ? '搜索文献并引用' : 'Search sources and cite'
  const openCount = { review: offers.length + proposals.filter(proposal => proposal.status === 'open').length, comments: comments.filter(comment => !comment.resolved).length }
  const tabs = [
    ['refs', BookMarked, t('refs')], ['agent', Bot, t('agent')], ['comments', MessageSquareText, t('comments'), openCount.comments], ['review', GitPullRequestArrow, t('review'), openCount.review],
    ['history', History, t('history')], ['submit', Send, t('submit')], ['insights', GraduationCap, t('insights')], ['ontology', Network, t('ontology'), ontology?.lint?.issues?.filter(issue => issue.level !== 'info').length],
  ]

  // The desktop app always shows the PDF it compiled itself. A plain browser cannot compile, so it previews what a member shared.
  const sharedUrl = !hasDesktop && sharedPdf ? `/api/projects/${projectId}/pdf` : null
  const showingShared = Boolean(sharedUrl)
  const sharedCaption = showingShared ? t('pdfBy').replace('{name}', sharedPdf.by?.name ?? '—').replace('{time}', timeAgo(sharedPdf.created, t)) : ''
  const preview = () => {
    setCompare(false)
    if (!dockChat) setSheet(null)
    if (mode !== 'pdf' && !splitVisible) showPreview()
  }
  const localWarning = build?.status === 'partial' ? (lang === 'zh' ? '含编译错误' : 'Built with errors')
    : failedBuild || buildError ? (lang === 'zh' ? '上次输出 · 本次失败' : 'Earlier PDF · build failed')
      : pdfBehind ? t('pdfStale') : ''
  const pdfNote = showingShared ? (
    <span className="pdf-note small muted" title={`${sharedCaption} (${new Date(sharedPdf.created).toLocaleString()})`}>
      <span className="ellipsis">{sharedCaption}</span>
      {sharedPdf.stale && <span className="role-pill warn" title={t('pdfStaleHint')}>{t('pdfStale')}</span>}
    </span>
  ) : hasDesktop && <>
    {!compare && localWarning && <span className="role-pill warn">{localWarning}</span>}
    {previousUrl && <button className="small pdf-compare" aria-pressed={compare}
      onClick={() => { setCompare(!compare); setHighlights([]) }}>
      {compare ? (lang === 'zh' ? '上一版 · 返回新版' : 'Previous · Back to latest') : (lang === 'zh' ? '对照上一版' : 'Compare previous')}
    </button>}
  </>

  /** Download the shared PDF, and say what exactly is being downloaded: whose build, compressed or not, behind the source or not. */
  function exportShared() {
    const megabytes = bytes => `${(bytes / 1048576).toFixed(bytes < 1048576 ? 2 : 1)} MB`
    const parts = [t('exportStarted').replace('{name}', sharedPdf.by?.name ?? '—').replace('{time}', timeAgo(sharedPdf.created, t))]
    if (sharedPdf.originalSize) parts.push(t('exportCompressed').replace('{from}', megabytes(sharedPdf.originalSize)).replace('{to}', megabytes(sharedPdf.size)))
    if (sharedPdf.stale) parts.push(t('exportStale'))
    setNotice(parts.join(' '))
    const link = document.createElement('a')
    link.href = `${sharedUrl}?download=1`
    link.download = ''
    link.click()
  }

  // A selection on a typeset page may belong to an included file, independently of the file tree.
  const selectedFile = mode === 'visual' ? files.find(file => file.id === visualSelection?.fileId) : mode === 'source' ? current : null
  const selectedText = selectedFile ? (mode === 'visual' ? visualSelection : selection) : null
  const download = `/api/projects/${projectId}/zip`
  const engineChoice = (
    <select className="small" value={project.engine} disabled={!canEdit} onChange={event => patch(`/api/projects/${projectId}`, { engine: event.target.value }).catch(problem => setError(problem.message))} title={t('engine')}>
      {['pdflatex', 'xelatex', 'lualatex'].map(engine => <option key={engine}>{engine}</option>)}
    </select>
  )
  const compileLabel = preparing ? t(setupTitle) : compiling ? installing?.label ?? t('compiling') : t(pdfUrl ? 'recompile' : 'texBuildPdf')
  const actions = quick ? [
    { label: t(focus ? 'uxExitFocus' : 'uxFocus'), Icon: focus ? Minimize2 : Maximize2, run: () => setFocus(!focus) },
    { label: t('files'), Icon: FolderOpen, run: () => setSideHidden(false) },
    ...tabs.map(([key, Icon, label]) => ({ label, Icon, keywords: key, run: () => setPanel(key) })),
    { label: t('share'), Icon: Share2, run: visitorLogin || (() => setShare(true)) },
    { label: t('downloadZip'), Icon: Download, keywords: 'zip', run: () => { location.href = download } },
    { label: t('visual'), Icon: Eye, run: () => chooseMode('visual') },
    { label: t('source'), Icon: FileCode2, run: () => chooseMode('source') },
    { label: 'PDF', Icon: MonitorDown, run: () => chooseMode('pdf') },
    { label: t('backToProjects'), Icon: ArrowLeft, run: () => navigate('/') },
    ...files.map(file => ({ label: file.path, Icon: FileCode2, hint: t('files'), run: () => selectFile(file) })),
  ] : []

  return (
    <div className={`project-page${focus ? ' focused' : ''}`}>
      <header className="topbar project-bar">
        <button className="ghost tiny" onClick={() => navigate('/')} title={t('backToProjects')}><ArrowLeft size={16} /></button>
        <span className="brand-mark small" />
        <input key={project.name} aria-label={t('projectName')} maxLength={160} className="project-title serif" size={Math.max(12, Math.min(48, [...project.name].reduce((width, char) => width + (/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(char) ? 2 : 1), 2)))} defaultValue={project.name} disabled={project.role !== 'owner'}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') event.currentTarget.value = project.name
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
          }}
          onBlur={event => {
            const field = event.currentTarget
            const name = field.value.trim() || project.name
            field.value = name
            if (name !== project.name) patch(`/api/projects/${projectId}`, { name }).catch(problem => { field.value = project.name; setError(problem.message) })
          }} />
        {project.role === 'viewer' && <span className="role-pill">{t('readOnly')}</span>}
        <Presence online={online} compact={compact} />
        <span className="grow" />
        <DesktopUpdate busy={compiling || cli?.busy || !connected}
          draft={agentText || cli?.draft || commentText || reviewNote || Object.values(replies).some(Boolean)}
          canRestart={() => !visualApi.current?.hasPendingEdits() && !editorApi.current?.hasPendingEdits()} />
        <DesktopWindowButton href="/library" label="desktopLibraryWindow"><span>{t('library')}</span></DesktopWindowButton>
        <button className="ghost small focus-toggle" aria-pressed={focus} title={t(focus ? 'uxExitFocus' : 'uxFocus')} onClick={() => setFocus(!focus)}>
          {focus ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button className="ghost small quick-trigger" onClick={() => setQuick(true)} aria-label={t('uxMenu')} aria-keyshortcuts="Meta+k Control+k" title={t('uxFind')}>
          <Search size={15} /><span>{t('uxMenu')}</span><kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        {connected ? <span className="project-online" title={t('uxSync')}><Wifi size={14} aria-label={t('uxOnline')} /><span>{t('uxOnline')}</span></span> : connected === false
          ? <WifiOff size={14} className="danger" aria-label={t(offlineNote)} />
          : <Loader2 size={14} className="spin muted" aria-label={t('uxConnecting')} />}
        <div className="project-engine">{engineChoice}</div>
        {hasDesktop ? (
          <button className="compile-button" aria-label={compileLabel} disabled={compiling} onClick={() => compile('compile')} title={installing?.title || '⌘/Ctrl + S'}>
            {compiling ? <Loader2 size={15} className="spin" /> : <Play size={15} />}
            <span>{compileLabel}</span>
          </button>
        ) : (
          <a className="button compile-button" href={config?.desktopDownload} target="_blank" rel="noreferrer" title={t('needDesktop')}><MonitorDown size={15} />{t('getDesktop')}</a>
        )}
        <a className="button ghost small" href={download} title={t('downloadZip')}><Download size={14} /></a>
        <button className="ghost small refs-trigger" onClick={() => setPanel('refs')} title={t('libReferences')}><Library size={14} /></button>
        <button className="small share-trigger" aria-label={t('share')} onClick={visitorLogin || (() => setShare(true))}><Share2 size={14} /><span>{t('share')}</span></button>
      </header>

      <ProjectConnectionNote note={note} connected={connected} access={accessIssue} docs={docs} />
      <div className={dockChat ? 'workspace dock-chat' : 'workspace'}>
        <WorkspacePane compact={compact} open={!sideHidden} close={() => setSheet(null)} label={t('files')}
          className={`sidebar ${sideHidden ? 'hidden' : ''}`} width={sideWidth}>
          {compact && <div className="row between pad">{t('engine')}{engineChoice}</div>}
          <FileTree project={project} currentId={currentId} onOpen={selectFile} canEdit={canEdit} onError={setError} />
          <Splitter axis="y" side="after" size={outlineHeight} min={80} max={() => window.innerHeight - 220} collapsed={outlineHidden} onResize={setOutlineHeight} onCollapse={setOutlineHidden} label={t('outline')} />
          <div className={`outline ${outlineHidden ? 'hidden' : ''}`} style={{ height: outlineHidden ? undefined : outlineHeight }}>
            <button aria-expanded={!outlineHidden} className="side-head side-toggle" onClick={() => setOutlineHidden(!outlineHidden)}><span className="strong small">{t('outline')}</span><span className="grow" />{outlineHidden ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button>
            <div className="outline-scroll">
              {outline.map((item, index) => (
                <button key={index} className={`outline-item level-${item.level}`} onClick={() => jumpTo(item.path, item.line)}>{item.title}</button>
              ))}
            </div>
          </div>
        </WorkspacePane>
        <Splitter side="before" size={sideWidth} min={150} max={() => Math.max(200, window.innerWidth - 420)} collapsed={sideHidden} onResize={setSideWidth} onCollapse={setSideHidden} label={t('files')} />

        <section className="center-col">
          <div className="pane-toolbar">
            <FileCode2 size={14} className="muted" /><span className="small strong ellipsis">{mode === 'source' ? current?.path ?? '—' : project.main}</span>
            <span className="grow" />
            <div className="segmented small">
              <button aria-pressed={mode === 'visual'} className={mode === 'visual' ? 'on' : ''} onClick={() => chooseMode('visual')}><Eye size={14} />{t('visual')}</button>
              <button aria-pressed={mode === 'source'} className={mode === 'source' ? 'on' : ''} onClick={() => chooseMode('source')}><FileCode2 size={14} />{t('source')}</button>
              <button aria-pressed={mode === 'pdf'} className={mode === 'pdf' ? 'on' : ''} onClick={() => chooseMode('pdf')}>PDF</button>
            </div>
            {(!compact || space >= 700) && mode !== 'pdf' && <button className="ghost small pdf-toggle" title={splitLabel} aria-label={splitLabel}
              aria-pressed={splitVisible} onClick={() => splitVisible ? setSplit(false) : showPreview()}>
              <Columns2 size={15}/>{space > 810 && (lang === 'zh' ? '并排' : 'Split')}
            </button>}
            {canEdit && !me.user.visitor && mode !== 'pdf' && <button className="ghost small cite-search" title={searchLabel + ' (Ctrl/⌘ ⇧ Space)'}
              aria-label={searchLabel} aria-keyshortcuts="Control+Shift+Space Meta+Shift+Space" onMouseDown={e => e.preventDefault()} onClick={() => searchReferences()}>
              <BookMarked size={14}/>{space > 730 && (lang === 'zh' ? '引用' : 'Cite')}
            </button>}
            {canEdit && mode !== 'pdf' && (
              <div className="segmented small write-mode" title={t('suggestTitle')}>
                <button title={lang === 'zh' ? '直接编辑，修改会同步到正文' : 'Direct editing changes the shared text'} aria-pressed={!suggesting} className={suggesting ? '' : 'on'} onClick={() => setSuggesting(false)}><Pencil size={12} />{lang === 'zh' && space > 580 ? '直接编辑' : t('editing')}</button>
                <button aria-pressed={suggesting} className={suggesting ? 'on suggest' : ''} onClick={() => setSuggesting(true)}><FilePen size={12} />{t('suggesting')}</button>
              </div>
            )}
            {mode === 'source' && hasDesktop && <button className="ghost small" onClick={() => forwardSearch()} disabled={!pdfUrl}>{t('jumpToPdf')} →</button>}
          </div>
          {canEdit && suggesting && mode === 'visual' && <div className="suggest-mode-note small">
            {lang === 'zh' ? '建议模式 · 修改被接受后才会写入正文' : 'Suggesting · Changes enter the paper only after acceptance'}
          </div>}
          {!decision && !focus && <WritingReturn progress={progress} project={project} zh={lang === 'zh'} canEdit={canEdit}
            pending={openCount.review} mine={mySuggestions.length} onReview={mine => { setPanel('review'); setMineOnly(mine) }}
            onHistory={() => setPanel('history')} onComment={() => setPanel('comments')} openFile={selectFile} />}
          {decision && <ReviewResult key={decision.key} result={decision} projectId={projectId}
            busy={compiling} verify={() => compile('compile')} open={preview} shared={sharedPdf} sharing={project.sharePdf !== false}
            locate={() => {
              if (splitVisible && mode === 'visual') visualApi.current?.scrollToFile(decision.path, decision.line)
              if (splitVisible && mode === 'source' && current?.path === decision.path) editorApi.current?.jump(decision.line)
              forwardSearch(decision.path, decision.line)
            }} review={() => setPanel('review')}
            dismiss={() => { decisionRef.current = null; setDecision(null) }}
            reverted={() => { changed(); reviewed({ status: 'undone' }); loadProposals() }} />}
          {buildError && <div className="review-result build-interrupted small" role="alert">
            <span>{lang === 'zh' ? '编译中断，文稿仍可编辑。' : 'Build interrupted. You can keep editing. '}{buildError}</span>
            <button className="small" disabled={compiling} onClick={() => compile('compile')}>{lang === 'zh' ? '重试编译' : 'Retry build'}</button>
            <button className="ghost tiny" onClick={() => setBuildError('')}>×</button>
          </div>}
          <div className="editor-area" ref={editorArea} onPointerDownCapture={clearBookmark} onKeyDownCapture={clearBookmark}>
            <div className="writing-surface" hidden={mode === 'pdf'} onInputCapture={event => {
              if (event.target.isContentEditable && !suggesting) changed()
            }}>
            {current && current.type === 'text' && (
              <div style={{ display: mode === 'source' ? 'contents' : 'none' }}>
                <Editor key={`${current.id}-${editorKey}`} projectId={projectId} fileId={current.id} path={current.path} readOnly={!canEdit} suggesting={canEdit && suggesting} user={me.user}
                  symbols={symbols && { ...symbols, files: files.filter(file => file.path.endsWith('.tex')).map(file => file.path) }}
                  commentRanges={commentRanges} claimRanges={claimRanges} proposals={fileProposals} onProposalClick={showReviewCard}
                  onSelection={setSelection} onCursor={setCursorLine} apiRef={editorApi}
                  onCommentClick={id => { setActiveComment(id); setPanel('comments'); setTimeout(() => document.getElementById(`comment-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50) }} />
              </div>
            )}
            {mode === 'visual' && (
              <VisualView projectId={projectId} project={project} canEdit={canEdit} userId={me.user.id} user={me.user} suggesting={canEdit && suggesting} currentPath={current?.path} refreshKey={visualKey}
                onJump={(path, line) => jumpTo(path, line)}
                onFocusBlock={block => { setVisualFocus(block) }}
                comments={comments} activeComment={activeComment} proposals={proposals} apiRef={visualApi}
                agentBusy={cli?.name ? cli.busy : agent.busy || asked.some(request => request.status === 'taken')} agentQueued={!cli?.name && asked.some(request => request.status === 'waiting')}
                onAskAgent={askAgentAbout} onSelection={setVisualSelection} onActiveComment={setActiveComment} />
            )}
            {!current && mode === 'source' && <div className="pdf-empty muted">—</div>}
            </div>
            {splitVisible && <Splitter side="after" size={pdfWidth} min={315} max={space - 375} collapsed={false}
              onResize={width => setFraction(width / space)} onCollapse={hidden => setSplit(!hidden)} label={splitLabel} />}
            {(mode === 'pdf' || splitVisible) && (
              <div className="pdf-column" style={{ width: splitVisible ? pdfWidth : '100%' }}>
              <PdfViewer key={positionKey} positionKey={positionKey} url={showingShared ? sharedUrl : compare ? previousUrl : pdfUrl} version={showingShared ? sharedPdf.hash : pdfVersion}
                onInverse={showingShared || compare || failedBuild ? null : inverseSearch} highlights={showingShared || compare ? [] : highlights}
                onDownload={showingShared ? exportShared : hasDesktop && !compare ? () => bridge.savePdf(projectId, project.name) : null}
                note={pdfNote}
                empty={hasDesktop ? <button className="primary" disabled={compiling} onClick={() => compile('compile')}><Play size={14}/>{compileLabel}</button> : <span>{t('needDesktop')} <a className="link" href={config?.desktopDownload} target="_blank" rel="noreferrer">{t('getDesktop')} ↗</a><br />{project.sharePdf !== false ? t('pdfWaiting') : t('pdfSharingOff')}</span>} />
              </div>
            )}
          </div>
          {issuesOpen && !texSetup && <Splitter axis="y" side="after" size={issuesHeight} min={90} max={() => window.innerHeight - 220} collapsed={false} onResize={setIssuesHeight} onCollapse={hidden => hidden && setIssuesOpen(false)} label={t('issues')} />}
          <div className={`issues ${issuesOpen ? 'open' : ''}`} hidden={!build && !issuesOpen && !texSetup} style={issuesOpen ? { height: texSetup ? 'auto' : issuesHeight } : undefined}>
            <div className="issues-toolbar">
              <button aria-expanded={issuesOpen} className="issues-head small" onClick={() => setIssuesOpen(!issuesOpen)}>
                {texSetup ? <strong>{t(setupTitle)}{texSetup === 'missing' && !issuesOpen && (lang === 'zh' ? ' · 设置本机 TeX' : ' · Set up TeX')}</strong> : <>
                {build ? <span className={`build-status ${build.status}`}>{build.status}</span> : null}
                {errors.length > 0 && <span className="danger"><AlertTriangle size={12} /> {errors.length} {t('errors')}</span>}
                <span className="muted">{warnings.length} {t('warnings')}</span>
                {build?.pages ? <span className="muted">· {build.pages} p · {(build.durationMs / 1000).toFixed(1)} s</span> : null}
                <span className="grow" />
                </>}
                {issuesOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              </button>
              {!texSetup && canAskFix && <button className="compile-fix small" disabled={fixBusy} onClick={askBuildFix}>
                {askingFix ? <Loader2 className="spin" size={14}/> : <Bot size={14}/>}
                {t(queueFix ? 'compileFixQueue' : 'compileFix')}
              </button>}
            </div>
            {issuesOpen && (texSetup ? (
              <TexSetup setup={setup} compile={compile} busy={compiling} t={t}
                openSettings={() => bridge.openSettings().catch(problem => setError(problem.message))} />
            ) : (
              <div className="issues-list">
                {failedBuild && <BuildAdvice key={build.id} main={project.main} build={build} jumpTo={jumpTo} busy={compiling} managed={setup.managed}
                  settings={bridge?.openSettings ? () => bridge.openSettings().catch(problem => setError(problem.message)) : null}
                  retry={hasDesktop ? () => compile('compile') : null}/>}
                {!build?.issues?.length && <p className="muted small pad">{t(failedBuild ? 'compileCheckLog' : 'noIssues')}</p>}
                {build?.issues?.map((issue, index) => (
                  <button key={index} className={`issue ${issue.level}`} onClick={() => issue.file && jumpTo(issue.file, issue.line)}>
                    <span className="issue-loc">{issue.file ?? '—'}{issue.line ? `:${issue.line}` : ''}</span>
                    <span className="issue-msg">{issue.message}</span>
                  </button>
                ))}
                {build && <a className="small link pad" href={`/api/projects/${projectId}/builds/${build.id}/log`} target="_blank" rel="noreferrer">{lang === 'zh' ? '查看完整日志' : 'View full log'} ↗</a>}
              </div>
            ))}
          </div>
        </section>

        <Splitter side="after" size={drawerWidth} min={280} max={() => Math.max(320, window.innerWidth - 380)} collapsed={!panel} onResize={setDrawerWidth} onCollapse={hidden => setPanel(hidden ? null : lastPanel.current)} label={t(lastPanel.current)} />
        <WorkspacePane compact={compact && !dockChat} open={Boolean(panel)} close={() => setSheet(null)} label={t(panel || 'agent')}
          className={`drawer ${panel ? 'open' : ''}`} width={drawerWidth}>
          {visitorLogin && ['agent', 'insights'].includes(panel) && <div className="pad">
            <p>{t('visitorProtected')}</p>
            <button className="primary" onClick={visitorLogin}>{t('visitorSave')}</button>
          </div>}
          {panel === 'agent' && !visitorLogin && (
            <AgentPanel cli={cli} desktopDownload={config.desktopDownload} assignment={assignment} setAssignment={setAssignment} comments={comments} onShowComment={showComment} refresh={loadAgent} text={agentText} setText={setAgentText} projectId={projectId} state={agent} proposals={proposals} canEdit={canEdit} onJump={jumpProposal} onOpenReview={() => setPanel('review')} presetRef={agentPreset}
              pageView={pageView} allowPages={allowPages} setAllowPages={setAllowPages}
              context={mode === 'visual' && visualSelection ? { file: visualSelection.file, line: visualSelection.fromLine, selection: visualSelection }
                : mode === 'visual' && visualFocus ? { file: visualFocus.file, line: visualFocus.line, selection: { fromLine: visualFocus.line, toLine: visualFocus.line + visualFocus.text.split('\n').length - 1, text: visualFocus.text } } : { file: current?.path, line: cursorLine, selection }}
              reminder={reminder} checkTex={checkTex} fixBuild={canAskFix ? askBuildFix : null} fixBusy={fixBusy}
              onClearSelection={() => { setSelection(null); setVisualFocus(null); setVisualSelection(null) }} />
          )}
          {panel === 'review' && <ReviewPanel mineOnly={mineOnly} showAll={() => setMineOnly(false)} offers={mineOnly ? [] : offers} agent={agent} compiling={compiling} projectId={projectId} proposals={mineOnly ? mySuggestions : proposals} canEdit={canEdit} onJump={jumpProposal} onShowComment={showComment} />}
          {panel === 'comments' && (
            <CommentsPanel draft={commentText} setDraft={setCommentText} replies={replies} setReplies={setReplies} projectId={projectId} comments={comments} me={me}
              selection={selectedText} currentFile={selectedFile ?? current} role={project.role} activeId={activeComment}
              agentBusy={agent.busy}
              onShowProposal={proposal => { const open = proposals.find(item => item.id === proposal.id); if (open) jumpProposal(open.path, (open.hunks[0]?.oldStart ?? 0) + 1, open); if (!(mode === 'visual' && open)) setPanel('review') }}
              onJump={(path, line, comment) => { setSheet(null); setActiveComment(comment?.id); if (mode === 'visual' && comment && visualApi.current) visualApi.current.focusComment(comment.id); else if (comment?.start != null && comment.fileId === currentId) editorApi.current?.select(comment.start, comment.end); else jumpTo(path, line) }} />
          )}
          {panel === 'ontology' && <OntologyPanel projectId={projectId} data={ontology} selection={selectedText} currentFile={selectedFile} canEdit={canEdit} onJump={jumpTo} onAskAgent={askAgent} />}
          {panel === 'insights' && !visitorLogin && <ReviewerPanel note={reviewNote} setNote={setReviewNote} projectId={projectId} canEdit={canEdit} refreshKey={insightsKey} onAskAgent={askAgent} onOpenComments={() => setPanel('comments')} />}
          {panel === 'submit' && (
            <SubmitPanel submissionDrafts={submissionDrafts.current} projectId={projectId} project={project} files={files} comments={comments} proposals={proposals} canEdit={canEdit} me={me} hasDesktop={hasDesktop} refreshKey={submitKey}
              onJump={jumpTo} onShowComment={showComment} onAskAgent={askAgent} onOpenPanel={setPanel}
              onOpenThread={id => { setActiveComment(id); setPanel('comments'); setTimeout(() => document.getElementById(`comment-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80) }} />
          )}
          {panel === 'refs' && <ReferencesPanel libraryRevision={libraryRevision} search={citationSearch} manuscript={() => current?.path === project.main && editorApi.current?.ready()
            ? editorApi.current.text() : allText[project.main]} userId={me.user.visitor ? null : me.user.id}
            onPlaced={state => {
              if (compact && (state === 'inserted' || state === 'armed')) {
                setSheet(null)
                setNotice(t(state === 'armed' ? 'refsArmed' : 'refsInserted'))
              }
            }} projectId={projectId} project={project} canEdit={canEdit} refreshKey={visualKey} onCite={insertCitation} citationPosition={citationPosition} onJump={jumpTo} onMount={() => setReferences(true)} />}
          {panel === 'history' && <HistoryPanel projectId={projectId} canEdit={canEdit} refreshKey={historyKey} />}
        </WorkspacePane>
        <nav className="rail" aria-label={t('uxMenu')}>
          {compact && <button onClick={() => setSideHidden(false)}><FolderOpen size={18} /><span className="rail-label">{t('files')}</span></button>}
          {tabs.map(([key, Icon, label, count]) => (
            <button key={key} data-tool={key} className={panel === key ? 'on' : ''} aria-pressed={panel === key} title={label} onClick={() => setPanel(panel === key ? null : key)}>
              <Icon size={18} />{count ? <span className="rail-badge">{count}</span> : null}
              <span className="rail-label">{label}</span>
            </button>
          ))}
          {compact && <button className="more-tools" onClick={() => setQuick(true)}><Ellipsis size={18} /><span className="rail-label">{t('uxTools')}</span></button>}
        </nav>
      </div>
      {error && <div role="alert" className="toast error-box" onClick={() => setError('')}>{error}</div>}
      {notice && !error && <div className="toast warn-box notice-toast" role="status" onClick={() => setNotice('')}>{notice}</div>}
      {reminder && panel !== 'agent' && !agent.busy && !error && !notice &&
        <AgentWaitNotice reminder={reminder} lang={lang} onOpen={() => setPanel('agent')} />}
      {pausedReview && canEdit && panel !== 'insights' && !reminder && !error && !notice &&
        <div className="toast warn-box notice-toast" role="status">
          {lang==='zh'?'上次 AI 审稿因额度用完而暂停。':'Your last review paused at the AI limit.'}
          <div className="row gap wrap">
            <button className="link small" onClick={()=>{setPausedReview(false);setPanel('insights')}}>
              {lang==='zh'?'查看额度与续审选项':'Check allowance and resume options'}</button>
            <button className="ghost small" onClick={()=>setPausedReview(false)}>{lang==='zh'?'稍后':'Later'}</button>
          </div>
        </div>}
      {quick && <QuickActions items={actions} onClose={() => setQuick(false)} />}
      {canEdit && !me.user.visitor && mode !== 'pdf' && <CitationHover area={editorArea} revision={libraryRevision} projectId={projectId} symbols={symbols} onSearch={searchReferences} />}
      {references && <ProjectLibrary userId={me.user.id} revision={libraryRevision} onChange={refreshLibrary} retry={references === 'retry'} project={{ ...project, id: projectId }} onClose={() => setReferences(false)} />}
      {share && <ShareDialog project={project} me={me} config={config} onClose={() => { setShare(false); loadProject() }} />}
    </div>
  )
}
