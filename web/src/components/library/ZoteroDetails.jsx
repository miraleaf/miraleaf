import { useEffect, useState } from 'react'
import { api } from '../../api.js'
import { useI18n } from '../../i18n.js'

/** The original record is only fetched when opened. Treat Zotero's markup as data. */
export function ZoteroDetails({ item }) {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  const [open, setOpen] = useState(false)
  const [record, setRecord] = useState(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    api('GET', `/api/library/items/${item.id}/zotero`, undefined, { signal: controller.signal })
      .then(setRecord)
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message) })
    return () => controller.abort()
  }, [item.id, open, retry, item.updated])
  return <details className="library-zotero-details" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{zh ? 'Zotero 笔记、批注和附件' : 'Zotero notes, annotations and attachments'}</summary>
    {error && <div role="alert">{error} <button type="button" onClick={() => { setError(''); setRetry(value => value + 1) }}>{zh ? '重试' : 'Retry'}</button></div>}
    {open && !record && !error && <span role="status">{zh ? '正在读取' : 'Loading'}</span>}
    {record && <>
      {record.notes.map(note => <section key={note.key}>
        <h3>{note.title || (zh ? '笔记' : 'Note')}</h3><p>{note.text}</p>
      </section>)}
      {record.attachments.map(attachment => <section key={attachment.key}>
        <h3>{attachment.title || attachment.main || attachment.expectedName || (zh ? '附件' : 'Attachment')}</h3>
        {attachment.omitted && <p>{zh ? '原文件缺失，迁移时已跳过' : 'Original file was unavailable and omitted'}</p>}
        {attachment.linkMode === 3 && /^https?:\/\//i.test(attachment.url ?? '') &&
          <a href={attachment.url} target="_blank" rel="noreferrer">{zh ? '打开原链接' : 'Open original link'}</a>}
        {attachment.files.length > 0 && <ul>{attachment.files.map(file => <li key={file.path}>{file.path}</li>)}</ul>}
        {record.annotations.filter(a => a.attachment === attachment.key).map(annotation => <section key={annotation.key}>
          <small>{annotation.pageLabel && `${zh ? '页码' : 'Page'} ${annotation.pageLabel}`}{annotation.author && ` · ${annotation.author}`}</small>
          {annotation.text && <blockquote>{annotation.text}</blockquote>}
          {annotation.comment && <p>{annotation.comment}</p>}
        </section>)}
      </section>)}
      {record.annotations.filter(a => !record.attachments.some(attachment => attachment.key === a.attachment)).map(annotation => <section key={annotation.key}>
        <h3>{zh ? '批注' : 'Annotation'} {annotation.pageLabel}</h3>
        <p>{annotation.text}</p><p>{annotation.comment}</p>
      </section>)}
    </>}
  </details>
}
