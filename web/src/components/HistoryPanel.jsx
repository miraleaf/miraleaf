import { useEffect, useRef, useState } from 'react'
import { Bookmark, ChevronRight, Eye, FileText, History, RotateCcw, Save } from 'lucide-react'
import { api, get, post, relativeTime } from '../api.js'
import { localize, useI18n } from '../i18n.js'
import { DiffSide } from './DiffSide.jsx'

// The server records stable event identifiers. Only system-generated version names are bilingual.
const activity = {
  'version.save': '保存了版本 / saved a version',
  'project.create': '创建了项目 / created the project', 'member.join': '加入了项目 / joined the project',
  'file.create': '新建了文件 / created a file', 'file.update': '更新了文件 / updated a file',
  'file.visual-edit': '在页面上编辑了文件 / edited a file on the page', 'file.rename': '重命名了文件 / renamed a file',
  'file.delete': '删除了文件 / deleted a file', 'version.restore': '恢复了历史版本 / restored a version',
  'comment.add': '发表了评论 / added a comment', 'revision.create': '新建了修订轮次 / started a revision',
  'proposal.create': '提出了修改建议 / suggested an edit', 'proposal.accept': '接受了修改建议 / accepted an edit',
  'proposal.undo': '撤销了已接受的修改 / undid an accepted edit',
  'proposal.reject': '拒绝了修改建议 / rejected an edit', 'proposal.amend': '调整了修改建议 / amended a suggestion',
  'proposal.supersede': '替换了先前的建议 / replaced an earlier suggestion',
  'bibliography.import': '导入了参考文献 / imported references', 'bibliography.update': '更新了参考文献 / updated a reference',
  'bibliography.settings': '更新了参考文献设置 / updated bibliography settings', 'bibliography.confirm': '核对了参考文献 / checked a reference',
  'file-proposal.create': '提议添加文件 / proposed a file', 'file-proposal.accept': '接受了文件 / accepted a file',
  'file-proposal.reject': '拒绝了文件 / rejected a file', 'submission.profile': '更新了投稿设置 / updated submission settings',
  'ontology.node': '更新了图谱节点 / updated a graph node', 'ontology.verify': '核验了证据 / checked evidence',
  'ontology.ingest': '导入了实验 / imported a run', 'ontology.scan': '扫描了项目 / scanned a project',
  'review.round': '更新了审稿轮次 / updated a review round', 'agent.request': '向 Agent 发出了请求 / requested agent help',
  'agent.request.closed': '结束了 Agent 请求 / closed an agent request',
}
const generatedLabels = new Set(['AI 修改前 / before the first AI edit', 'AI 修改之后 / after the latest AI edit'])
const versionName = (version, lang) => version.auto || generatedLabels.has(version.label) ? localize(version.label, lang) : version.label

// 折叠时中止请求。快速切换版本或文件时，只显示当前地址的数据。
function HistoryLoad({ url, children }) {
  const { t, lang } = useI18n()
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    api('GET', url, undefined, { signal: controller.signal })
      .then(data => setResult({ url, data }))
      .catch(() => { if (!controller.signal.aborted) setResult({ url, failed: true }) })
    return () => controller.abort()
  }, [url, attempt])

  if (result?.url !== url) return <span className="muted" role="status">{t('uxLoading')}</span>
  if (result.failed) return <div className="row gap-s muted" role="alert">
    {lang === 'zh' ? '无法加载历史记录' : 'Could not load history'}
    <button className="link small" onClick={() => { setResult(null); setAttempt(n => n + 1) }}>{t('uxRetry')}</button>
  </div>
  return children(result.data)
}

function ActivityDiff({ event, diff }) {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  const [limit, setLimit] = useState(20)
  if (diff.unavailable) return <span className="muted">{zh ? '这条旧记录未保留可核对的修改内容。' : 'No saved diff is available for this older entry.'}</span>
  const conflicts = event.detail.conflicts
  return <>
    {conflicts > 0 && <div className="muted">{zh ? `${conflicts} 处修改因冲突未应用。` :
      conflicts === 1 ? 'One conflicting change was not applied.' : `${conflicts} conflicting changes were not applied.`}</div>}
    {!diff.changes.length && !conflicts && <span className="muted">{zh ? '文件内容未变化。' : 'The file was unchanged.'}</span>}
    {diff.keysOnly && <div className="muted">{zh ? '这条记录只保存了导入的引用键。' : 'Only the imported citation keys were saved.'}</div>}
    {diff.excerpt && <div className="muted">{zh ? '仅显示当时保存的片段。' : 'Only saved excerpts are shown.'}</div>}
    {diff.changes.slice(0, limit).map(({ line, removed, added }, i) => (
      <div className="activity-change" key={i}>
        <div className="activity-location row gap-s">
          <FileText size={12} aria-hidden="true" /><span className="grow">{diff.path}</span>
          {line && <span className="muted">{zh ? `第 ${line} 行` : `Line ${line}`}</span>}
        </div>
        <pre className="hunk-body">
          <DiffSide className="del" text={removed === '' ? ' ' : removed} other={added} />
          <DiffSide className="add" text={added === '' ? ' ' : added} other={removed} />
        </pre>
      </div>
    ))}
    {limit < diff.changes.length && <button className="link small" onClick={() => setLimit(n => n + 20)}>
      {zh ? '显示更多修改' : 'Show more changes'}
    </button>}
  </>
}

const savedAt = (version, lang) => [version.author, new Date(version.created).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en')].filter(Boolean).join(' · ')

function ActivityRow({ projectId, event, canEdit, busy, restore, preview, setPreview, lastSaved }) {
  const { t, lang } = useI18n()
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState(null)
  const { detail, action, versions = [] } = event
  const savedHere = versions.some(v => v.id === lastSaved) ? lastSaved : null
  useEffect(() => { if (savedHere) setChoice(savedHere) }, [savedHere])
  const version = versions.find(v => v.id === choice) ?? versions[0]
  const previewing = version && version.id === preview
  const previewLabel = lang === 'zh' ? '预览' : 'Preview'
  const label = action === 'proposal.accept' && detail.conflicts && detail.applied === 0
    ? '因冲突未能接受建议 / could not accept a conflicting edit' : activity[action] ?? action
  const target = action === 'file.rename' ? `${detail.from} → ${detail.to}`
    : action.startsWith('proposal.') ? '' : detail.path ?? detail.file ?? detail.name ?? detail.title ?? detail.runId
  const time = <time className="muted" dateTime={event.created} title={new Date(event.created).toLocaleString(lang)}>{relativeTime(event.created, lang)}</time>
  const summary = <span>
    <span className="strong">{event.actor ?? 'Miraleaf'}</span> {localize(label, lang)}{target && ` ${target}`}
    {!version && <span className="muted"> · {time}</span>}
  </span>
  return (
    <div className="event small">
      <div className="activity-line">
        <div className="grow">
          {event.expandable ? (
            <button className="ghost activity-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
              <ChevronRight size={14} aria-hidden="true" />{summary}
            </button>
          ) : <div className="activity-summary">{summary}</div>}
          {version && <div className="activity-version row gap-s" title={versionName(version, lang) + ' · ' + savedAt(version, lang)}>
            {time}
            <Bookmark size={12} aria-hidden="true" />
            {versions.length === 1 ? <span className="ellipsis">{versionName(version, lang)}</span> : (
              <select aria-label={t('versions')} value={version.id} onChange={e => {
                setChoice(e.target.value)
                if (previewing) setPreview(e.target.value)
              }}>
                {versions.map((v, index) => (
                  <option key={v.id} value={v.id} title={savedAt(v, lang)}>
                    {versions.length - index}/{versions.length} · {versionName(v, lang)}
                  </option>
                ))}
              </select>
            )}
          </div>}
        </div>
        {version && <div className="version-tools row">
          <button className="tiny" aria-expanded={previewing} onClick={() => {
            setChoice(version.id)
            setPreview(previewing ? null : version.id)
          }}><Eye size={13} aria-hidden="true" />{previewLabel}</button>
          {canEdit && <button className="tiny" disabled={busy} onClick={() => restore(version)}>
            <RotateCcw size={12} aria-hidden="true" />{t('restore')}
          </button>}
        </div>}
      </div>
      {open && <div className="activity-diff">
        <HistoryLoad url={`/api/projects/${projectId}/history/${event.seq}/diff`}>
          {diff => <ActivityDiff event={event} diff={diff} />}
        </HistoryLoad>
      </div>}
      {previewing && <VersionPreview key={version.id} projectId={projectId} version={version} />}
    </div>
  )
}

function VersionDiff({ diff }) {
  const { lang } = useI18n()
  if (!diff.lines.length) return <span className="muted">{lang === 'zh' ? '空文件' : 'Empty file'}</span>
  if (diff.lines.length === diff.added || diff.lines.length === diff.removed) {
    return <pre className="hunk-body"><div className={diff.added ? 'add' : 'del'}>{diff.lines.map(line => line.text).join('\n')}</div></pre>
  }
  const lines = diff.lines.filter((line, index, all) => line.kind !== 'same' ||
    all.slice(Math.max(0, index - 2), index + 3).some(near => near.kind !== 'same'))
  return <pre className="hunk-body">
    {lines.map((line, index) => (
      <div key={index} className={line.kind === 'add' ? 'add' : line.kind === 'del' ? 'del' : 'ctx'}>{line.text || ' '}</div>
    ))}
  </pre>
}

function SavedFiles({ url, manifest }) {
  const { lang, t } = useI18n()
  const [path, setPath] = useState(manifest.main)
  const file = manifest.files.find(item => item.path === path) ?? manifest.files[0]
  if (!file) return <span className="muted">{lang === 'zh' ? '此版本没有文件' : 'No files in this version'}</span>
  const source = `${url}/file?path=${encodeURIComponent(file.path)}`
  return <>
    <select className="small" aria-label={t('files')} value={file.path} onChange={e => setPath(e.target.value)}>
      {manifest.files.map(item => <option value={item.path} key={item.path}>{item.path}</option>)}
    </select>
    {file.type === 'text' ? (
      <HistoryLoad url={source}>{text => <pre className="version-text">{text || (lang === 'zh' ? '空文件' : 'Empty file')}</pre>}</HistoryLoad>
    ) : /^image\/(png|jpeg|gif)$/.test(file.type) ? <img src={source} alt={file.path} />
      : <a href={source} download={file.path.split('/').pop()}>{file.path} · {Math.ceil(file.size / 1024)} KB</a>}
  </>
}

function VersionPreview({ projectId, version }) {
  const { lang } = useI18n()
  const [path, setPath] = useState(null)
  const url = `/api/projects/${projectId}/versions/${version.id}`
  return (
    <div className="version-preview">
      <div className="strong">{versionName(version, lang)} <span className="muted">{savedAt(version, lang)}</span></div>
      <HistoryLoad url={url + '/manifest'}>{manifest => <SavedFiles url={url} manifest={manifest} />}</HistoryLoad>
      <div className="version-changes">
        <span className="strong">{lang === 'zh' ? '从此版本到当前的修改' : 'Changes since this version'}</span>
        <HistoryLoad url={url + '/diff'}>{changes => changes.length === 0
          ? <span className="muted">{lang === 'zh' ? '与当前版本相同' : 'Same as the current version'}</span>
          : changes.map(change => (
            <div key={change.path} className={`change ${change.status}`}>
              <span>{change.status === 'added' ? '+' : change.status === 'deleted' ? '−' : '~'}</span> {change.text
                ? <button className="link" aria-expanded={path === change.path} onClick={() => setPath(path === change.path ? null : change.path)}>{change.path}</button>
                : change.path}
              {change.added !== undefined && <span className="muted"> +{change.added} −{change.removed}</span>}
              {path === change.path && <HistoryLoad url={`${url}/diff?path=${encodeURIComponent(path)}`}>{diff => <VersionDiff diff={diff} />}</HistoryLoad>}
            </div>
          ))}
        </HistoryLoad>
      </div>
    </div>
  )
}

export function HistoryPanel({ projectId, canEdit, refreshKey }) {
  const { t, lang } = useI18n()
  const [events, setEvents] = useState([])
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null)
  const [lastSaved, setLastSaved] = useState(null)
  const listRequest = useRef(0)

  const load = () => {
    const request = ++listRequest.current
    get(`/api/projects/${projectId}/history?versions=1`)
      .then(rows => { if (request === listRequest.current) setEvents(rows) })
      .catch(problem => { if (request === listRequest.current) setError(problem.message) })
  }
  useEffect(load, [projectId, refreshKey])

  async function saveVersion(event) {
    event.preventDefault()
    if (!label.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const saved = await post(`/api/projects/${projectId}/versions`, { label: label.trim() })
      setPreview(null)
      setLastSaved(saved.id)
      setLabel('')
      load()
    } catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }

  async function restore(version) {
    const target = `“${versionName(version, lang)}” (${savedAt(version, lang)})`
    const question = lang === 'zh' ? `将整个项目恢复到${target}？恢复前会自动保存当前版本。`
      : `Restore the whole project to ${target}? The current version will be saved first.`
    if (busy || !canEdit || !confirm(question)) return
    setBusy(true)
    setError('')
    try {
      await post(`/api/projects/${projectId}/versions/${version.id}/restore`)
      setPreview(null)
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
        <h4 className="section-label">{t('activity')}</h4>
        {events.map(event => (
          <ActivityRow key={event.seq} projectId={projectId} event={event} canEdit={canEdit} busy={busy}
            restore={restore} preview={preview} setPreview={setPreview} lastSaved={lastSaved} />
        ))}
      </div>
    </div>
  )
}
