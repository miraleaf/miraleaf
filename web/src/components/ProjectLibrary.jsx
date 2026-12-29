import { Modal } from './Modal.jsx'
import { useEffect, useMemo, useState } from 'react'
import { Library, X } from 'lucide-react'
import { del, get, post, put } from '../api.js'
import { useI18n } from '../i18n.js'
import './project-library.css'

export const linkName = (entry, t) => [entry.personal ? `${t('libPersonal')} (${entry.addedByName})` : entry.name, entry.folder?.name].filter(Boolean).join(' / ')

const folderId = folder => folder ? folder.kind + ':' + folder.key : ''

// 新建项目和已有项目使用相同的选择器。更换库时清空旧范围，避免误带其他库的订阅。
export function LibraryPicker({ libraries, value, change, busy, editing = false, onLoaded }) {
  const { lang, t } = useI18n()
  const zh = lang === 'zh'
  const [options, setOptions] = useState(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const { collectionId, folder, feeds = [] } = value ?? {}
  useEffect(() => {
    setError('')
    setOptions(null)
    onLoaded(null)
    if (!collectionId) return
    let active = true
    get(`/api/library/collections/${collectionId}/project-options`).then(data => {
      if (!active) return
      setOptions({ ...data, collectionId })
      onLoaded(collectionId)
    }).catch(problem => { if (active) setError(problem.message) })
    return () => { active = false }
  }, [collectionId, retry, onLoaded])
  const choices = collectionId && options?.collectionId === collectionId ? options : null
  const folders = useMemo(() => {
    const tree = new Map(choices?.folders.filter(f => f.kind === 'tree').map(f => [f.key, f]))
    return choices?.folders.map(f => {
      const parts = [f.name]
      for (let p = tree.get(f.parent); p && parts.length < 12; p = tree.get(p.parent)) parts.unshift(p.name)
      return { ...f, label: parts.join(' / ') }
    }) ?? []
  }, [choices])
  return <div className="link-picker small">
    <label>{zh ? '关联文献库' : 'Link a library'}
      <select value={collectionId ?? ''} disabled={busy || editing} onChange={e => change(e.target.value ? { collectionId: e.target.value } : null)}>
        <option value="">{zh ? '暂不关联' : 'Skip for now'}</option>
        {libraries.map(c => <option key={c.id} value={c.id}>{c.personal ? t('libPersonal') : c.name} ({c.items})</option>)}
      </select>
    </label>
    {collectionId && <>
      {!choices && !error && <span role="status" className="muted">{t('uxLoading')}</span>}
      {choices && (folders.length > 0 || folder) && <label>{zh ? '共享范围' : 'Share'}
        <select disabled={busy} value={folderId(folder)} onChange={event => {
          const next = folders.find(f => folderId(f) === event.target.value)
          change({ ...value, folder: next ? { kind: next.kind, key: next.key } : null })
        }}>
          <option value="">{zh ? '整个文献库' : 'Entire collection'}</option>
          {folder && !folders.some(f => folderId(f) === folderId(folder)) && <option disabled value={folderId(folder)}>{zh ? '原文件夹已空，请重新选择' : 'Empty folder, select again'}</option>}
          {folders.map(f => <option key={folderId(f)} value={folderId(f)}>{f.label}</option>)}
        </select>
      </label>}
      {choices?.feeds.length > 0 && <details className="linked-feeds" open={editing || undefined}>
        <summary>{zh ? '同时共享订阅' : 'Include subscriptions'} · {feeds.length}/{choices.feeds.length}</summary>
        {choices.feeds.map(feed => <label key={feed.id}>
          <input type="checkbox" disabled={busy} checked={feeds.includes(feed.id)} onChange={e =>
            change({ ...value, feeds: e.target.checked ? [...feeds, feed.id] : feeds.filter(id => id !== feed.id) })} />
          {feed.name}
        </label>)}
      </details>}
      {error && <div className="error-box" role="alert">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>{t('uxRetry')}</button></div>}
      <span className="muted">{zh
        ? `${folder ? '文件夹内' : '全库'}文献与所选订阅的书目、摘要和原文链接对可编辑的项目成员可见，后续更新自动同步。引用或导入时才写入 .bib。${folder ? '不含子文件夹。' : ''}`
        : `Project editors can browse ${folder ? 'this folder (excluding subfolders)' : 'the whole collection'} and selected feeds, including abstracts, links and future updates. Only citing or importing adds a .bib entry.`}</span>
    </>}
  </div>
}

export function ProjectLibrary({ project, userId, onClose, retry, revision, onChange }) {
  const { t, lang } = useI18n()
  const zh = lang === 'zh'
  const [mounted, setMounted] = useState([])
  const [mine, setMine] = useState([])
  const [context, setContext] = useState(null)
  const [choice, setChoice] = useState(null)
  const [loaded, setLoaded] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const canEdit = project.role !== 'viewer'
  const base = `/api/projects/${project.id}/library`
  useEffect(() => {
    let active = true
    Promise.all([get(base), get('/api/library'), canEdit && get(base + '/context')]).then(([list, library, sharing]) => {
      if (!active) return
      setMounted(list)
      setMine(library.collections.filter(c => c.role === 'owner'))
      setContext(sharing)
      setError('')
    }).catch(problem => { if (active) setError(problem.message) })
    return () => { active = false }
  }, [base, canEdit, revision, reload])

  const run = async (action, success) => {
    setBusy(true)
    setError('')
    try {
      await action()
      setMessage(success)
      setChoice(null)
      onChange()
      setReload(n => n + 1)
    } catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }
  const editing = mounted.some(entry => entry.id === choice?.collectionId)
  const available = mine.filter(c => c.id === choice?.collectionId || !mounted.some(entry => entry.id === c.id))

  return <Modal label={t('refsMount')} onClose={onClose}>
    <div className="modal project-library" onClick={event => event.stopPropagation()}>
      <div className="row between"><h3 className="serif"><Library size={17} /> {t('refsMount')}</h3><button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button></div>
      {retry && !message && <p className="warn-box small" role="status">{zh
        ? '项目已创建，文献库关联未完成。请重新选择文献库。'
        : 'Project created. Select the collection again.'}</p>}
      {mounted.map(entry => {
        const feeds = context?.feeds?.filter(f => f.collectionId === entry.id) ?? []
        return <div className="project-link" key={entry.id}>
          <div className="grow">
            <strong>{linkName(entry, t)}</strong>
            <div className="muted small">{entry.addedByName} · {entry.items} {zh ? '篇' : 'sources'}{!entry.shared && (zh ? ' · 旧版关联，尚未共享' : ' · Legacy link, sharing off')}</div>
            {feeds.length > 0 && <div className="small">{t('subscriptions')} · {feeds.map(f => f.name).join(' · ')}</div>}
          </div>
          {canEdit && entry.addedBy === userId && mine.some(c => c.id === entry.id) && <button className="small" disabled={busy} onClick={() =>
            setChoice({ collectionId: entry.id, folder: entry.folder && { kind: entry.folder.kind, key: entry.folder.key }, feeds: feeds.map(f => f.id) })}>{zh ? '调整范围' : 'Edit scope'}</button>}
          {canEdit && <button className="ghost small danger" disabled={busy} onClick={() => run(() => del(base + '/' + entry.id), zh ? '已解除绑定，已有引用保留。' : 'Unlinked. Existing citations are preserved.')}>{t('libUnmount')}</button>}
        </div>
      })}
      {context?.collections?.length > 0 && <label className="link-visibility small">
        <input type="checkbox" disabled={busy} checked={!context.hidden} onChange={e => {
          const hidden = !e.target.checked
          setContext({ ...context, hidden })
          run(async () => {
            try { await put(base + '/visibility', { hidden }) }
            catch (problem) { setContext(context); throw problem }
          }, zh ? '已更新我的显示偏好。' : 'Display preference saved.')
        }} />{zh ? '在我的引用面板显示项目文献和订阅' : 'Show project sources and feeds in my references panel'}
      </label>}
      {canEdit && context && <>
        {available.length > 0 && <LibraryPicker libraries={available} value={choice} change={setChoice} editing={editing} busy={busy} onLoaded={setLoaded} />}
        <div className="small muted">{zh ? '仅可绑定自己拥有的库。个人笔记、批注、订阅检索条件和本地 PDF 不共享。' : 'Link collections you own. Notes, annotations, search rules and local PDFs stay private.'}</div>
        {choice && <div className="row gap">
          <button className="primary" disabled={busy || loaded !== choice.collectionId} onClick={() => run(() => post(base, choice), zh ? '共享范围已更新。' : 'Shared sources updated.')}>{editing ? (zh ? '保存范围' : 'Save changes') : t('libMount')}</button>
          <button disabled={busy} onClick={() => setChoice(null)}>{t('cancel')}</button>
        </div>}
      </>}
      {message && <div className="small leaf" role="status">{message}</div>}
      {error && <div className="error-box" role="alert">{error} <button onClick={() => setReload(n => n + 1)}>{t('uxRetry')}</button></div>}
    </div>
  </Modal>
}
