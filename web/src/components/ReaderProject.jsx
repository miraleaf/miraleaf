import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'
import { BookMarked, X } from 'lucide-react'
import { Modal } from './Modal.jsx'
import { get, post } from '../api.js'
import { navigate } from '../navigation.js'
import { recentProject } from '../writingReturn.js'
import { useI18n } from '../i18n.js'

export function ReaderProject({ item, user }) {
  const { lang, t } = useI18n()
  const zh = lang === 'zh'
  const [open, setOpen] = useState(false)
  const label = zh ? '添加到写作项目' : 'Add to writing project'
  return <>
    <button className="small reader-add" title={label} aria-label={label} onClick={() => setOpen(true)}>
      <BookMarked size={15}/><span>{zh ? '添加到项目' : 'Add to project'}</span>
    </button>
    {open && createPortal(<Picker {...{ item, user, label, zh, t }} close={() => setOpen(false)}/>, document.body)}
  </>
}

function Picker({ item, user, label, zh, t, close }) {
  const [projects, setProjects] = useState(null)
  const [project, setProject] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setError('')
    get('/api/projects').then(rows => {
      if (!live) return
      const editable = rows.filter(p => ['editor', 'owner'].includes(p.role))
      const requested = history.state?.user === user ? history.state.fromProject : null
      const current = editable.find(p => p.id === requested) ?? recentProject(user, editable)
      setProjects(editable)
      setProject(current?.id ?? '')
    }).catch(problem => { if (live) setError(problem.message) })
    return () => { live = false }
  }, [user, attempt])
  async function add() {
    setBusy(true)
    setError('')
    try {
      const reply = await post(`/api/projects/${project}/bibliography/import`, { itemIds: [item.id], lookup: false })
      setResult(reply.results[0])
    } catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }
  const dismiss = () => { if (!busy) close() }
  return <Modal label={label} onClose={dismiss}>
    <div className="modal reader-project">
      <div className="row between"><h3>{label}</h3>
        <button className="ghost tiny" aria-label={t('uxClose')} disabled={busy} onClick={dismiss}><X size={15}/></button>
      </div>
      <strong>{item.title}</strong>
      {!projects && !error && <p role="status">{t('uxLoading')}</p>}
      {projects?.length === 0 && <p>{zh ? '还没有可编辑的项目。' : 'No editable projects yet.'}</p>}
      {!!projects?.length && <label>{zh ? '写作项目' : 'Writing project'}
        <select value={project} disabled={busy || !!result} onChange={event => { setProject(event.target.value); setError('') }}>
          {projects.map(p => <option key={p.id} value={p.id}>{p.name} · {p.ownerName}</option>)}
        </select>
      </label>}
      {project && !result && <p className="muted small">{zh ? '只添加这篇文献的书目信息，项目成员可见。不会上传 PDF 或改动正文。'
        : 'Only this reference is shared with the project. Your PDF stays local and the manuscript stays unchanged.'}</p>}
      {result && <p role="status">{result.status === 'existing' ? (zh ? '项目中已有这篇文献' : 'Already in the project')
        : (zh ? '已添加到项目' : 'Added to project')} · {result.file} · {result.key}</p>}
      {error && <p role="alert" className="error-box">{error}</p>}
      <div className="row gap">
        <button disabled={busy} onClick={dismiss}>{zh ? '继续阅读' : 'Keep reading'}</button>
        {!projects && error && <button onClick={() => setAttempt(n => n + 1)}>{zh ? '重试' : 'Retry'}</button>}
        {projects?.length === 0 && <button className="primary" onClick={() => navigate('/')}>{zh ? '前往创建项目' : 'Go to projects'}</button>}
        {project && !result && <button className="primary" disabled={busy} onClick={add}>{zh ? '添加到参考文献' : 'Add reference'}</button>}
        {result && <button className="primary" onClick={() => navigate('/project/' + project, {
          writingProject: project, user, itemId: item.id, collectionId: item.collectionId, continueWriting: project,
        })}>{zh ? '回到项目引用' : 'Cite in project'}</button>}
      </div>
    </div>
  </Modal>
}
