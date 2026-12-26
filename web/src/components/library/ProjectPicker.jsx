import { useEffect, useState } from 'react'
import { get } from '../../api.js'
import { useI18n } from '../../i18n.js'

/** 原生下拉菜单弹出后不一定会刷新选项，先加载可写项目，再提供入口。 */
export function ProjectPicker({ busy, onPick }) {
  const { t } = useI18n()
  const [projects, setProjects] = useState([])
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    get('/api/projects').then(list => {
      if (!cancelled) setProjects(list.filter(project => project.role !== 'viewer'))
    }).catch(problem => { if (!cancelled) setError(problem.message) })
    return () => { cancelled = true }
  }, [attempt])
  if (error) return <button className="tiny" title={error} onClick={() => { setError(''); setAttempt(attempt + 1) }}>{t('uxRetry')} · {t('libToProject')}</button>
  if (!projects.length) return null
  return <select className="tiny lib-project" value="" disabled={busy} aria-label={t('libToProject')} title={t('libToProject')}
    onChange={event => onPick(projects.find(project => project.id === event.target.value))}>
    <option value="" disabled>{busy ? '…' : `→ ${t('libToProject')}`}</option>
    {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
  </select>
}
