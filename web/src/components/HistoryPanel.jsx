import { useEffect, useState } from 'react'
import { History, RotateCcw, Save } from 'lucide-react'
import { get, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'

export function HistoryPanel({ projectId, canEdit, refreshKey }) {
  const { t, lang } = useI18n()
  const [versions, setVersions] = useState([])
  const [events, setEvents] = useState([])
  const [label, setLabel] = useState('')
  const [open, setOpen] = useState(null)
  const [changes, setChanges] = useState(null)
  const [fileDiff, setFileDiff] = useState(null)

  const load = () => {
    get(`/api/projects/${projectId}/versions`).then(setVersions)
    get(`/api/projects/${projectId}/history`).then(setEvents)
  }
  useEffect(load, [projectId, refreshKey])

  async function show(version) {
    setOpen(version.id)
    setFileDiff(null)
    setChanges(await get(`/api/projects/${projectId}/versions/${version.id}/diff`))
  }

  return (
    <div className="panel">
      <div className="panel-head"><History size={15} /><span className="strong">{t('history')}</span></div>
      {canEdit && (
        <form className="row gap-s pad" onSubmit={async event => { event.preventDefault(); if (!label.trim()) return; await post(`/api/projects/${projectId}/versions`, { label: label.trim() }); setLabel(''); load() }}>
          <input className="small grow" placeholder={t('versionLabel')} value={label} onChange={event => setLabel(event.target.value)} />
          <button className="small primary"><Save size={12} />{t('saveVersion')}</button>
        </form>
      )}
      <div className="panel-scroll">
        <h4 className="section-label">{t('versions')}</h4>
        {versions.map(version => (
          <div key={version.id} className={`version ${open === version.id ? 'open' : ''}`}>
            <div className="row gap-s" onClick={() => show(version)}>
              <span className="strong small">{version.label}</span>
              {version.auto ? <span className="role-pill">{t('autosave')}</span> : null}
              <span className="grow" />
              <span className="muted small">{version.author ?? '—'} · {relativeTime(version.created, lang)}</span>
            </div>
            {open === version.id && changes && (
              <div className="version-changes small">
                {changes.length === 0 && <span className="muted">= {t('changes')}: 0</span>}
                {changes.map(change => (
                  <div key={change.path} className={`change ${change.status}`} onClick={async () => change.status === 'modified' && setFileDiff(await get(`/api/projects/${projectId}/versions/${version.id}/diff?path=${encodeURIComponent(change.path)}`))}>
                    <span>{change.status === 'added' ? '+' : change.status === 'deleted' ? '−' : '~'}</span> {change.path}
                    {change.added !== undefined && <span className="muted"> +{change.added} −{change.removed}</span>}
                  </div>
                ))}
                {fileDiff && (
                  <pre className="hunk-body">{fileDiff.lines.filter((line, index, all) => line.kind !== 'same' || all.slice(Math.max(0, index - 2), index + 3).some(near => near.kind !== 'same')).map((line, index) => (
                    <div key={index} className={line.kind === 'add' ? 'add' : line.kind === 'del' ? 'del' : 'ctx'}>{line.text || ' '}</div>
                  ))}</pre>
                )}
                {canEdit && <button className="small" onClick={async () => { if (confirm(`${t('restore')} “${version.label}”?`)) { await post(`/api/projects/${projectId}/versions/${version.id}/restore`); load() } }}><RotateCcw size={12} />{t('restore')}</button>}
              </div>
            )}
          </div>
        ))}
        <h4 className="section-label">{t('activity')}</h4>
        {events.slice(0, 80).map(event => (
          <div key={event.seq} className="event small"><span className="strong">{event.actor ?? 'system'}</span> <span className="muted">{event.action}</span> {event.detail.path ?? event.detail.name ?? event.detail.title ?? event.detail.runId ?? ''} <span className="muted">· {relativeTime(event.created, lang)}</span></div>
        ))}
      </div>
    </div>
  )
}
