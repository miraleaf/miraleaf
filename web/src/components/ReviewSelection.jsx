import { useState } from 'react'
import { Check, Play } from 'lucide-react'
import { hasDesktop } from '../desktop.js'
import { post } from '../api.js'
import { checks, reviewed } from '../reviewActions.js'
import { useI18n } from '../i18n.js'

export function ReviewSelection({ projectId, eligible, tasks, selected, select, setBusy, busy, compiling }) {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  const [error, setError] = useState('')
  const groups = tasks.map(task => ({
    ...task, items: eligible.filter(p => task.links?.some(link => link.id === p.id)),
  })).filter(group => group.items.length > 1 && group.items.length <= 12)
  const files = [...new Set(selected.map(p => p.path))]
  const hunks = selected.reduce((total, p) => total + p.hunks.length, 0)
  const flagged = selected.filter(p => checks(p).length).length
  async function apply(verify) {
    setBusy(true)
    setError('')
    try {
      const result = await post(`/api/projects/${projectId}/proposals/accept-selected`, selected.map(({ id, updated }) => ({ id, updated })))
      reviewed(projectId, { ...result, verify, path: selected[0].path, line: selected[0].hunks[0].oldStart + 1 })
      select([])
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }
  return <div className="review-selection small">
    {groups.length > 0 && <select disabled={busy} aria-label={zh ? '按任务勾选' : 'Select by task'} value=""
      onChange={e => select(groups.find(group => group.id === e.target.value)?.items ?? [])}>
      <option value="">{zh ? '按任务勾选…' : 'Select by task…'}</option>
      {groups.map(group => <option key={group.id} value={group.id}>{group.title} ({group.items.length})</option>)}
    </select>}
    {!selected.length ? <span className="muted">{zh ? '勾选要一起接受的 Agent 修改' : 'Select Agent edits to apply together'}</span> : <>
      <div className="row gap wrap"><strong>{zh ? `已选 ${selected.length} 条 · ${files.length} 个文件 · ${hunks} 处` : `${selected.length} selected · ${files.length} files · ${hunks} changes`}</strong>
        <button className="link" disabled={busy} onClick={() => { select([]); setError('') }}>{zh ? '清空' : 'Clear'}</button></div>
      <span className="ellipsis muted" title={files.join('\n')}>{files.join(' · ')}</span>
      {flagged > 0 && <span className="danger">{zh ? `请先核对 ${flagged} 条标记的修改` : `Check ${flagged} flagged edits before accepting`}</span>}
      <div className="row gap wrap">
        <button className="small accept" disabled={busy} onClick={() => apply(false)}><Check size={13}/>{zh ? '接受选中项' : 'Accept selected'}</button>
        {hasDesktop && <button className="small" disabled={busy || compiling} onClick={() => apply(true)}><Play size={12}/>{zh ? '接受选中项并验证' : 'Accept selected & verify'}</button>}
      </div>
      {error && <div className="error-box" role="alert">{error}</div>}
    </>}
  </div>
}
