import { useEffect, useRef, useState } from 'react'
import { History, RotateCcw, Save } from 'lucide-react'
import { get, post, relativeTime } from '../api.js'
import { localize, useI18n } from '../i18n.js'

// The server records stable event identifiers. Only system-generated version names are bilingual.
const activity = {
  'project.create': '创建了项目 / created the project', 'member.join': '加入了项目 / joined the project',
  'file.create': '新建了文件 / created a file', 'file.update': '更新了文件 / updated a file',
  'file.visual-edit': '在页面上编辑了文件 / edited a file on the page', 'file.rename': '重命名了文件 / renamed a file',
  'file.delete': '删除了文件 / deleted a file', 'version.restore': '恢复了历史版本 / restored a version',
  'comment.add': '发表了评论 / added a comment', 'revision.create': '新建了修订轮次 / started a revision',
  'proposal.create': '提出了修改建议 / suggested an edit', 'proposal.accept': '接受了修改建议 / accepted an edit',
  'proposal.reject': '拒绝了修改建议 / rejected an edit', 'proposal.amend': '调整了修改建议 / amended a suggestion',
  'proposal.supersede': '替换了先前的建议 / replaced an earlier suggestion',
  'file-proposal.create': '提议添加文件 / proposed a file', 'file-proposal.accept': '接受了文件 / accepted a file',
  'file-proposal.reject': '拒绝了文件 / rejected a file', 'submission.profile': '更新了投稿设置 / updated submission settings',
  'ontology.node': '更新了图谱节点 / updated a graph node', 'ontology.verify': '核验了证据 / checked evidence',
  'ontology.ingest': '导入了实验 / imported a run', 'ontology.scan': '扫描了项目 / scanned a project',
  'review.round': '更新了审稿轮次 / updated a review round', 'agent.request': '向 Agent 发出了请求 / requested agent help',
  'agent.request.closed': '结束了 Agent 请求 / closed an agent request',
}
const generatedLabels = new Set(['AI 修改前 / before the first AI edit', 'AI 修改之后 / after the latest AI edit'])
const versionName = (version, lang) => version.auto || generatedLabels.has(version.label) ? localize(version.label, lang) : version.label

export function HistoryPanel({ projectId, canEdit, refreshKey }) {
  const { t, lang } = useI18n()
  const [versions, setVersions] = useState([])
  const [events, setEvents] = useState([])
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  const [changes, setChanges] = useState(null)
  const diffRequest = useRef(0)
  const [fileDiff, setFileDiff] = useState(null)

  const load = () => {
    get(`/api/projects/${projectId}/versions`).then(setVersions).catch(problem => setError(problem.message))
    get(`/api/projects/${projectId}/history`).then(setEvents).catch(problem => setError(problem.message))
  }
  useEffect(load, [projectId, refreshKey])

  async function saveVersion(event) {
    event.preventDefault()
    if (!label.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await post(`/api/projects/${projectId}/versions`, { label: label.trim() })
      setLabel('')
      load()
    } catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }

  // A slow response for a previous version or file must never replace the latest selection.
  async function compare(version, path) {
    const request = ++diffRequest.current
    setError('')
    setFileDiff(null)
    if (!path) {
      setChanges(null)
      if (open === version.id) { setOpen(null); return }
      setOpen(version.id)
    }
    const query = path ? `?path=${encodeURIComponent(path)}` : ''
    try {
      const result = await get(`/api/projects/${projectId}/versions/${version.id}/diff${query}`)
      if (request !== diffRequest.current) return
      if (path) setFileDiff(result)
      else setChanges({ id: version.id, list: result })
    } catch (problem) { if (request === diffRequest.current) setError(problem.message) }
  }

  async function restore(version) {
    if (busy || !confirm(`${t('restore')} “${versionName(version, lang)}”?`)) return
    setBusy(true)
    setError('')
    try {
      await post(`/api/projects/${projectId}/versions/${version.id}/restore`)
      diffRequest.current++
      setOpen(null)
      load()
    } catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="panel">
      <div className="panel-head"><History size={15} /><span className="strong">{t('history')}</span></div>
      {canEdit && (
        <form className="row gap-s pad" onSubmit={saveVersion}>
          <input className="small grow" maxLength={120} disabled={busy} aria-label={t('versionLabel')} placeholder={t('versionLabel')} value={label} onChange={event => setLabel(event.target.value)} />
          <button disabled={busy || !label.trim()} className="small primary"><Save size={12} />{t(busy ? 'uxSaving' : 'saveVersion')}</button>
        </form>
      )}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="panel-scroll">
        <h4 className="section-label">{t('versions')}</h4>
        {versions.map(version => (
          <div key={version.id} className={`version ${open === version.id ? 'open' : ''}`}>
            <button className="row gap-s version-title ghost" aria-expanded={open === version.id} disabled={busy} onClick={() => compare(version)}>
              <span className="strong small">{versionName(version, lang)}</span>
              {version.auto && version.label !== '自动保存 / autosave' ? <span className="role-pill">{t('autosave')}</span> : null}
              <span className="grow" />
              <span className="muted small">{version.author && `${version.author} · `}{relativeTime(version.created, lang)}</span>
            </button>
            {open === version.id && !changes && !error && <span role="status">{t('uxLoading')}</span>}
            {open === version.id && changes?.id === version.id && (
              <div className="version-changes small">
                {changes.list.length === 0 && <span className="muted">= {t('changes')}: 0</span>}
                {changes.list.map(change => (
                  <div key={change.path} className={`change ${change.status}`}>
                    <span>{change.status === 'added' ? '+' : change.status === 'deleted' ? '−' : '~'}</span> {change.status === 'modified'
                      ? <button className="link" onClick={() => compare(version, change.path)}>{change.path}</button>
                      : change.path}
                    {change.added !== undefined && <span className="muted"> +{change.added} −{change.removed}</span>}
                  </div>
                ))}
                {fileDiff && (
                  <pre className="hunk-body">{fileDiff.lines.filter((line, index, all) => line.kind !== 'same' || all.slice(Math.max(0, index - 2), index + 3).some(near => near.kind !== 'same')).map((line, index) => (
                    <div key={index} className={line.kind === 'add' ? 'add' : line.kind === 'del' ? 'del' : 'ctx'}>{line.text || ' '}</div>
                  ))}</pre>
                )}
                {canEdit && <button className="small" disabled={busy} onClick={() => restore(version)}><RotateCcw size={12} />{t('restore')}</button>}
              </div>
            )}
          </div>
        ))}
        <h4 className="section-label">{t('activity')}</h4>
        {events.slice(0, 80).map(event => (
          <div key={event.seq} className="event small">
            <span className="strong">{event.actor ?? 'Miraleaf'}</span> {localize(activity[event.action] ?? event.action, lang)}{' '}
            {event.action === 'file.rename' ? `${event.detail.from} → ${event.detail.to}`
              : event.detail.path ?? event.detail.name ?? event.detail.title ?? event.detail.runId ?? ''}
            <span className="muted"> · {relativeTime(event.created, lang)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
