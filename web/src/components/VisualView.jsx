import { useCallback, useEffect, useRef, useState } from 'react'
import { Hourglass, Loader2, Minus, Plus, RefreshCw } from 'lucide-react'
import { get } from '../api.js'
import { useI18n } from '../i18n.js'
import { createVisual } from '../visual/engine.js'
import { createLive } from '../visual/live.js'

const SOURCE_FILE = /\.(tex|sty|cls|bib|bbx|cbx|def|clo|ltx)$/i

/**
 * Page-faithful, editable rendering of the whole document (see visual/engine.js).
 * Follows every LaTeX-relevant text file on its collaboration socket (visual/live.js), as the source editor and the
 * phone do: what others type is drawn as it is typed, and what is typed into a block here goes into the file's
 * document letter by letter. Until those documents have synced the files are read over HTTP, and again when
 * `refreshKey` changes (file events, finished compiles).
 */
export function VisualView({ projectId, project, canEdit, userId = null, user = null, suggesting = false, currentPath, refreshKey, onJump, onFocusBlock, comments, activeComment, proposals, agentBusy, agentQueued = false, onAskAgent, onSelection, onActiveComment, apiRef }) {
  const { t, lang } = useI18n()
  const host = useRef(null)
  const engine = useRef(null)
  const [info, setInfo] = useState(null)
  const [status, setStatus] = useState('')
  const [zoom, setZoom] = useState(0)
  const [loading, setLoading] = useState(true)
  const callbacks = useRef({})
  callbacks.current = { onJump, onFocusBlock, onAskAgent, onSelection, onActiveComment }
  const suggestRef = useRef(suggesting)
  suggestRef.current = suggesting
  useEffect(() => { engine.current?.setSuggesting(suggesting) }, [suggesting])
  const marks = useRef({})
  marks.current = { comments, activeComment, proposals }

  const live = useRef(null)
  /** Draw the files: from their documents once they have synced, read over HTTP before. `force` draws them even when they are what the page shows. */
  const load = useCallback(async (force = true) => {
    const wanted = project.files.filter(file => file.type === 'text' && SOURCE_FILE.test(file.path) && file.size < 600_000)
    live.current?.follow(wanted)
    const followed = live.current?.texts()
    const texts = followed && wanted.every(file => typeof followed[file.path] === 'string')
      ? followed
      : Object.fromEntries(await Promise.all(wanted.map(file => get(`/api/projects/${projectId}/files/${file.id}/raw`).then(text => [file.path, text]).catch(() => [file.path, '']))))
    engine.current?.setFiles(project.files)
    engine.current?.refresh(texts, force)
    engine.current?.setComments(marks.current.comments, marks.current.activeComment ?? null)
    setLoading(false)
  }, [projectId, project.files, project.main])
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    // Every source file's document; the page is drawn from them as soon as they have all synced.
    let drawn = false
    live.current = createLive({
      user: user ?? (userId ? { id: userId, name: '' } : null),
      onRemote: () => engine.current?.remote(),
      onStatus: ({ synced }) => { if (synced && !drawn && live.current?.texts()) { drawn = true; loadRef.current(false).catch(() => {}) } },
    })
    engine.current = createVisual({
      host: host.current, projectId, files: project.files, main: project.main, canEdit, userId, lang, live: live.current,
      onJump: (file, line) => callbacks.current.onJump?.(file, line),
      onFocusBlock: block => callbacks.current.onFocusBlock?.(block),
      onAskAgent: request => callbacks.current.onAskAgent?.(request),
      onSelection: selection => callbacks.current.onSelection?.(selection),
      onActiveComment: id => callbacks.current.onActiveComment?.(id),
      onSaved: () => loadRef.current(),
      onStatus: setStatus,
      onLayout: setInfo,
    })
    engine.current.setProposals(marks.current.proposals)
    engine.current.setSuggesting(suggestRef.current)
    if (apiRef) apiRef.current = engine.current
    loadRef.current().catch(problem => setStatus(problem.message))
    return () => { if (apiRef) apiRef.current = null; engine.current?.destroy(); live.current?.destroy(); live.current = null }
  }, [projectId, project.main, canEdit])

  // The page is never drawn again under typing that is not saved: the engine keeps the files until then (render in visual/engine.js).
  // Files that are already drawn as they are (typing that reached the page through the documents) are not drawn again.
  useEffect(() => { if (!loading) loadRef.current(false).catch(() => {}) }, [refreshKey])
  // A file added, removed or renamed: the same page reads the new list (building the page anew would drop what is being typed).
  const fileList = project.files.map(file => `${file.id} ${file.path}`).join('\n')
  useEffect(() => { if (!loading) loadRef.current().catch(() => {}) }, [fileList])
  useEffect(() => { engine.current?.setComments(comments, activeComment ?? null) }, [comments, activeComment])
  // An accepted hunk changes the text: show the proposals at once, then re-read the files.
  useEffect(() => {
    engine.current?.setProposals(proposals)
    if (!loading) loadRef.current(false).catch(() => {})
  }, [proposals])
  useEffect(() => { engine.current?.setZoom(zoom) }, [zoom])
  useEffect(() => { if (!loading && currentPath) engine.current?.scrollToFile(currentPath) }, [loading])

  const step = delta => setZoom(Math.max(0.3, Math.min(3, +(((zoom || info?.zoom || 1) + delta).toFixed(2)))))
  return (
    <div className="visual-shell">
      <div className="visual-bar small">
        {agentBusy && <span className="chip accent"><Loader2 size={11} className="spin" /> {lang === 'zh' ? 'AI 正在处理，修改建议会显示在页面上' : 'The agent is working; its proposal will show on the page'}</span>}
        {agentQueued && !agentBusy && <span className="chip"><Hourglass size={11} /> {t('waitingOutside')}</span>}
        {info && <span className="chip">{info.name} · {info.columns === 2 ? (lang === 'zh' ? '双栏' : 'two-column') : (lang === 'zh' ? '单栏' : 'one-column')} · {Math.round(info.size)}pt · {info.pages} p{info.profile === 'exact' && <span title={lang === 'zh' ? '版式参数由 TeX 实测' : 'Layout measured by TeX'}> · TeX</span>}</span>}
        <span className="muted ellipsis grow">{status || (canEdit ? (lang === 'zh' ? '直接在页面上编辑，版面随输入实时重排；回车分段，⌘/Ctrl+回车保存，Esc 放弃。选中文字可加粗/斜体，直接输入 \\textit{…}、~\\ref{、~\\cite{ 会就地渲染并提示可选的标签与文献。表格：点单元格直接改它的 LaTeX 源码；拖选或 Shift+点击可选中多个单元格，一起加粗/斜体；图表悬停可改格式、换图。选中文字还可评论或让 AI 修改；点黄色高亮看评论，点红/绿标记接受或拒绝 AI 的修改' : 'Edit on the page; layout re-flows as you type. Enter starts a paragraph, ⌘/Ctrl+Enter saves, Esc reverts. Select text for bold/italic; typing \\textit{…}, ~\\ref{ or ~\\cite{ renders in place and lists labels and references. Tables: click a cell to edit its LaTeX; drag or Shift-click to select several cells and bold/italicise them together; hover a figure or table for format and image tools. Select text to comment or ask the agent to edit it; click a yellow highlight for its comment, a red or green mark to accept or reject a proposed change') : '')}</span>
        <button className="ghost tiny" onClick={() => step(-0.1)}><Minus size={12} /></button>
        <span className="muted">{Math.round((zoom || info?.zoom || 1) * 100)}%</span>
        <button className="ghost tiny" onClick={() => step(0.1)}><Plus size={12} /></button>
        <button className="ghost tiny" title="fit" onClick={() => setZoom(0)}>⤢</button>
        <button className="ghost tiny" title="refresh" onClick={() => loadRef.current()}><RefreshCw size={12} /></button>
      </div>
      <div className="visual-host" ref={host} lang="en" />
      {loading && <div className="visual-loading muted small">…</div>}
    </div>
  )
}
