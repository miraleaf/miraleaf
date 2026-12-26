import { useEffect, useRef, useState } from 'react'
import { Check, Download, FileUp, Folder, Loader2, X } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { post } from '../../api.js'
import { followIdentity } from '../../desktop.js'
import { articleAliases, folderFor } from '@shared/discovery.js'
import { Modal } from '../Modal.jsx'
import { downloadFolders, prepareBatch } from './collect.js'

export function BatchCollect({ items, collection, onClose, onSaved }) {
  const { t, lang } = useI18n()
  const [text,setText] = useState('')
  const [files,setFiles] = useState([])
  const [papers,setPapers] = useState(false)
  const [rows,setRows] = useState([])
  const [mode,setMode] = useState('topic')
  const [names,setNames] = useState({})
  const [busy,setBusy] = useState(false)
  const [progress,setProgress] = useState('')
  const [error,setError] = useState('')
  const input = useRef()
  const nextMode = useRef(false)
  const previewRequest = useRef(null)
  useEffect(() => () => previewRequest.current?.abort(), [])
  // 预览尚未写入，关闭时可直接取消；已提交的入库操作要等服务器确认。
  const canClose = !busy || !rows.length
  const close = () => {
    if (!canClose) return
    previewRequest.current?.abort()
    onClose()
  }
  const groups = new Map()
  for (const row of rows) {
    const key = row.groups[mode]
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key).push(row)
  }
  const picked = rows.filter(r => r.checked).map(row => {
    const group = row.groups[mode]
    const name = Object.hasOwn(names,group) && names[group].trim()
    return { ...row, item: { ...row.item, folder: row.existing?.folder || name || group } }
  })
  const action = async run => {
    setBusy(true)
    setError('')
    setProgress('')
    try { await run() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const preview = () => action(async () => {
    const request = new AbortController()
    previewRequest.current = request
    const data = await prepareBatch({ files, papers, text, t, progress: setProgress, signal: request.signal })
    if (request.signal.aborted) return
    const existing = new Map(items.flatMap(item => articleAliases(item).filter(key => !key.startsWith('t:')).map(key => [key,item])))
    setRows(data.map(row => ({ ...row, existing: articleAliases(row.item).map(key => existing.get(key)).find(Boolean),
      groups: Object.fromEntries(['topic','section','source','year'].map(by => [by,folderFor(row,by,lang)])) })))
  })
  const update = (group, changes) => setRows(old => old.map(row => group.includes(row) ? { ...row, ...changes } : row))
  const select = (group,label) => <label className="row gap-s">
    <input type="checkbox" aria-label={label} checked={group.every(r => r.checked)} onChange={e => update(group,{checked:e.target.checked})} />
  </label>
  const save = () => action(async () => {
    const results = await post('/api/library/collections/' + collection.id + '/batch', picked.map(r => r.item))
    for (const result of results) await followIdentity(result)
    await onSaved(results)
  })
  const choose = value => {
    nextMode.current = value
    input.current.click()
  }
  return <Modal label={t('libBatch')} onClose={close}>
    <div className="modal batch-collect">
      <div className="row gap"><h3 className="serif">{t('libBatch')}</h3>
        <span className="grow muted ellipsis">{collection.personal ? t('libPersonal') : collection.name}</span>
        <button className="ghost tiny" aria-label={t('uxClose')} disabled={!canClose} onClick={close}><X size={17}/></button></div>
      {!rows.length ? <>
        <textarea value={text} onChange={e => setText(e.target.value)} disabled={busy} aria-label={t('batchLinks')} rows={6} placeholder={t('batchHint')}/>
        <div className="row gap wrap">
          <input type="file" hidden multiple accept=".pdf" ref={input} onChange={e => { setPapers(nextMode.current); setFiles([...e.target.files]); e.target.value = '' }} />
          <button disabled={busy} onClick={() => choose(false)}><FileUp size={15}/>{t('batchReport')}</button>
          <button disabled={busy} onClick={() => choose(true)}><FileUp size={15}/>{t('batchPapers')}</button>
        </div>
        {files.length > 0 && <div className="row gap-s"><span className="grow ellipsis">{t(papers ? 'batchPapers' : 'batchReport')} · {files.map(f => f.name).join(', ')}</span><button disabled={busy} className="ghost tiny" onClick={() => setFiles([])}><X size={15}/></button></div>}
        <small className="muted">{t('batchLocal')}</small>
      </> : <>
        <div className="row gap wrap">{select(rows,t('batchAll'))}
          <span>{t('batchPicked')} {picked.length} / {rows.length}</span>
          {rows.some(r => r.missing) && <span className="muted">{t('batchUnknown')} {rows.filter(r => r.missing).length}</span>}
          <div className="grow" />
          <label className="row gap-s">{t('batchGroup')}<select disabled={busy} value={mode} onChange={e => { setNames({}); setMode(e.target.value) }}>
            {['topic','section','source','year'].map(key => <option key={key} value={key}>{t('batch' + key[0].toUpperCase() + key.slice(1))}</option>)}
          </select></label>
        </div>
        <small className="muted">{t('batchFolderHint')}</small>
        <fieldset disabled={busy} className="batch-preview">
          {[...groups].map(([key,group]) => <section key={key}>
            <div className="row gap">{select(group,key)}<Folder size={16}/>
              <input maxLength={80} className="grow" value={Object.hasOwn(names,key) ? names[key] : key} placeholder={key} aria-label={t('libFolder')} onChange={e => setNames({ ...names, [key]: e.target.value })}/>
              <b>{group.length}</b>
            </div>
            {group.map(r => <div key={r.key} className="row gap batch-entry">{select([r],r.item.title)}
              <div className="grow"><input className="batch-title" aria-label={t('libColTitle')} value={r.item.title} maxLength={500} title={r.item.title}
                onChange={e => update([r], { item: { ...r.item, title: e.target.value } })}/>
                <small>{r.pages.length > 0 && t('batchPage') + ' ' + r.pages.join(', ') + ' · '}
                  {r.existing && t('batchExisting') + ' · '}{r.missing && t('batchUnknown') + ' · '}
                  {r.item.url ? <a target="_blank" rel="noreferrer" href={r.item.url}>{r.item.url}</a> : r.file?.name}</small>
              </div>
            </div>)}
          </section>)}
        </fieldset>
        <small className="muted">{t('batchZipHint')}</small>
      </>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="row gap wrap">
        {busy && <span className="row gap-s"><Loader2 className="spin" size={16}/>{progress}</span>}
        {!busy && !!rows.length && <button className="ghost" onClick={() => { setRows([]); setNames({}); setError('') }}>{t('batchReset')}</button>}
        <div className="grow" />
        {rows.length ? <>
          <button disabled={busy || !picked.length} onClick={() => action(() => downloadFolders(picked))}><Download size={15}/>{t('batchZip')}</button>
          <button className="primary" disabled={busy || !picked.length || picked.some(r => !r.item.title.trim())} onClick={save}><Check size={15}/>{t('batchCollect')} {picked.length}</button>
        </> : <button className="primary" disabled={busy || (!text.trim() && !files.length)} onClick={preview}>{t('batchPreview')}</button>}
      </div>
    </div>
  </Modal>
}
