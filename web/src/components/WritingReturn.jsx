import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, History, X } from 'lucide-react'
import { get } from '../api.js'
import { changeSummary, difference, lastPlace, lastProgress, rememberPlace, rememberProgress } from '../writingReturn.js'

export function useWritingReturn({ project, projectId, user, current, mode, area, editor, visual, connected, setMode,
  setCurrentId, setSheet, setNotice, zh }) {
  const [place] = useState(() => lastPlace(user, projectId))
  const [changes, setChanges] = useState(null)
  const [target, setTarget] = useState(null)
  const [resumed, setResumed] = useState(false)
  const [closed, setClosed] = useState(false)
  const entered = useRef(false)
  const active = useRef(false)
  const dirty = useRef(null)
  const state = useRef()
  state.current = { project, current, mode, connected, target }
  const refresh = useCallback(() => dirty.current?.(), [])

  // 不依赖客户端时钟。只将前台窗口确实读取的状态记为已看，连续编辑合并一次读取。
  useEffect(() => {
    if (!project?.id) return
    let live = true, timer, request = 0
    let before = lastProgress(user, projectId)
    async function sync() {
      if (document.hidden || state.current.connected === false) return
      const ticket = ++request
      try {
        const snapshot = await get(`/api/projects/${projectId}/progress` + (before ? '?after=' + before.head : ''))
        if (!live || request !== ticket || document.hidden || state.current.connected === false) return
        const next = difference(before, snapshot)
        if (next) { setChanges(next); setClosed(false) }
        before = null
        rememberProgress(user, projectId, snapshot)
      } catch { /* 恢复提示不能阻断打开项目。 */ }
    }
    dirty.current = () => {
      clearTimeout(timer)
      timer = setTimeout(sync, 1250)
    }
    function visible() {
      ++request
      clearTimeout(timer)
      if (document.hidden) return
      before = lastProgress(user, projectId)
      sync()
    }
    document.addEventListener('visibilitychange', visible)
    sync()
    return () => {
      live = false
      clearTimeout(timer)
      dirty.current = null
      document.removeEventListener('visibilitychange', visible)
    }
  }, [project?.id, projectId, user])

  const capture = useCallback(() => {
    const { current, project, mode, target } = state.current
    if (!project || target || !active.current) return
    if (mode === 'pdf') return rememberPlace(user, projectId, { mode })
    if (mode === 'source' && current && editor.current?.ready()) {
      rememberPlace(user, projectId, { mode, fileId: current.id, ...editor.current.location() })
    }
    if (mode === 'visual') {
      const block = visual.current?.readingLocation()
      const file = project.files.find(f => f.path === block?.file)
      if (file) rememberPlace(user, projectId, { mode, fileId: file.id, line: block.line })
    }
  }, [projectId, user, editor, visual])

  function resume() {
    if (!place) return
    const found = project.files.find(f => f.id === place.fileId && f.type === 'text')
    if (place.fileId && !found) {
      setNotice(zh ? '上次编辑的文件已移除，已保留当前页面。' : 'The previous file was removed. You can keep working here.')
      setResumed(true)
      return
    }
    setSheet(null)
    setMode(place.mode)
    if (found) setCurrentId(found.id)
    if (found && place.mode !== 'pdf') setTarget({ ...place, path: found.path })
    setResumed(true)
    active.current = true
  }

  useLayoutEffect(() => {
    if (!project?.id || entered.current) return
    entered.current = true
    active.current = !place
    const route = history.state
    if (route?.continueWriting === projectId && place) {
      history.replaceState({ ...route, continueWriting: null }, '', location.href)
      resume()
    }
    if (!document.hidden) {
      const valid = place && (!place.fileId || project.files.some(file => file.id === place.fileId))
      rememberPlace(user, projectId, valid ? place : { mode })
    }
  }, [project?.id])

  useEffect(() => {
    if (!target) return
    let timer
    const start = performance.now()
    function move() {
      if (mode !== target.mode || current?.id !== target.fileId) return setTarget(null)
      const line = Number.isSafeInteger(target.line) ? target.line : 1
      if (mode === 'visual' && visual.current?.scrollToFile(target.path, line)) return setTarget(null)
      if (mode === 'source' && editor.current?.ready()) {
        editor.current.resume(line, Number.isSafeInteger(target.column) ? target.column : 0)
        return setTarget(null)
      }
      if (performance.now() - start > 6000) {
        setTarget(null)
        setNotice(zh ? '上次的位置暂不可用，请检查连接或文件。' : 'Position unavailable. Check the file or connection.')
        return
      }
      timer = setTimeout(move, 80)
    }
    move()
    return () => clearTimeout(timer)
  }, [target, current?.id, mode])

  useLayoutEffect(() => {
    const root = area.current
    if (!root || !project?.id) return
    let timer
    function interacted(event) {
      if (document.hidden || event.target.closest?.('.pdf-pane') && state.current.mode !== 'pdf') return
      active.current = true
      if (state.current.target) setTarget(null)
      clearTimeout(timer)
      timer = setTimeout(capture, 350)
    }
    function scrolled() {
      if (document.hidden || !active.current) return
      clearTimeout(timer)
      timer = setTimeout(capture, 350)
    }
    const hide = () => { if (document.hidden) capture() }
    const events = ['pointerdown','keydown','wheel','input']
    for (const name of events) root.addEventListener(name, interacted, { capture: true, passive: true })
    root.addEventListener('scroll', scrolled, true)
    window.addEventListener('pagehide', capture)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearTimeout(timer)
      if (!document.hidden) capture()
      for (const name of events) root.removeEventListener(name, interacted, true)
      root.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('pagehide', capture)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [project?.id, capture])

  function modeChosen() {
    active.current = true
    setResumed(true)
    setTarget(null)
  }
  useEffect(() => { if (!document.hidden) capture() }, [mode, current?.id, capture, target])

  return { place: resumed ? null : place, changes, resume, refresh, modeChosen, closed, close: () => setClosed(true) }
}

export function WritingReturn({ progress, project, zh, canEdit, pending, mine, onReview, onHistory, onComment, openFile }) {
  const { changes, place } = progress
  const [expanded, setExpanded] = useState(false)
  if (progress.closed || !(changes || place || pending)) return null
  const file = project.files.find(f => f.id === place?.fileId)
  const where = place?.mode === 'pdf' ? 'PDF' : file && place?.line ? `${file.path} · L${place.line}` : ''
  const files = changes?.ids.map(id => project.files.find(f => f.id === id)).filter(Boolean) ?? []
  const summary = changeSummary(changes, zh)
  if (!summary && !where && !pending) return null
  return <div className="writing-return small">
    <div className="writing-return-row">
      {where && <button className="link small" title={where} onClick={progress.resume}><ArrowRight size={13}/>
        {zh ? '继续上次位置' : 'Resume'}<span className="ellipsis">{where}</span></button>}
      {summary && <button className="ghost small" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <History size={13}/>{zh ? '上次离开后' : 'Since last visit'} · {summary}<ChevronDown size={12}/></button>}
      {!!pending && <button className="link small" onClick={() => onReview(false)}>
        {zh ? `${pending} 条待审` : `${pending} pending`}</button>}
      {!!mine && canEdit && <button className="link small" onClick={() => onReview(true)}>
        {zh ? `我提出的 ${mine} 条` : `${mine} mine`}</button>}
      <button className="ghost tiny dismiss-return" aria-label={zh ? '关闭继续提示' : 'Dismiss activity'} onClick={progress.close}><X size={13}/></button>
    </div>
    {expanded && <div className="writing-updates">
      {files.map(f => <button className="link small" key={f.id} onClick={() => openFile(f)}>{f.path}</button>)}
      {!!changes.comments && <button className="link small" onClick={onComment}>{zh ? '打开评论' : 'Open comments'}</button>}
      <button className="link small" onClick={onHistory}>{zh ? '查看历史' : 'View history'}</button>
    </div>}
  </div>
}
