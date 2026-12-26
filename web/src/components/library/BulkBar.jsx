import { useState } from 'react'
import { Loader2, RefreshCw, Tag, Trash2, X } from 'lucide-react'
import { del, patch, post } from '../../api.js'
import { useI18n } from '../../i18n.js'
import { followIdentity } from '../../desktop.js'
import { NameDialog } from '../Modal.jsx'
import { ConfirmAction } from '../ConfirmAction.jsx'
import { BibExport } from './LibraryExport.jsx'
import { ProjectPicker } from './ProjectPicker.jsx'

/** 批量操作只接收当前列表的勾选项。概念可以整理、复制和删除，但不能作为文献引用。 */
export function BulkBar({ items, collections, collection, canEdit, askButton, onClear, onChanged, onNotice, onError }) {
  const { t } = useI18n()
  const [progress, setProgress] = useState(null)
  const [dialog, setDialog] = useState('')
  const sources = items.filter(item => item.kind !== 'concept')
  const papers = sources.filter(item => item.kind === 'paper')
  const others = collections.filter(entry => entry.id !== collection.id && entry.role !== 'viewer')
  const run = async (total, action) => {
    const step = done => setProgress({ done, total })
    step(0)
    onError('')
    onNotice('')
    try {
      await action(step)
      await onChanged()
    } catch (problem) {
      // 一部分可能已经成功。刷新列表后，重试只处理剩余条目。
      await onChanged().catch(() => {})
      if (dialog) throw problem
      onError(problem.message)
    } finally { setProgress(null) }
  }

  const toProject = project => run(sources.length, async () => {
    const answer = await post(`/api/projects/${project.id}/bibliography/import`, { itemIds: sources.map(item => item.id) })
    for (const result of answer.results) if (result.previousKey) await followIdentity({ item: { key: result.itemKey }, previousKey: result.previousKey })
    const added = answer.results.filter(result => result.status === 'added')
    onNotice(`${t('libAddedTo').replace('{project}', project.name).replace('{file}', answer.file ?? '.bib')} · ${t('refsImported')} ${added.length} · ${t('refsExisting')} ${answer.results.length - added.length}${added.some(result => result.preprint) ? ` · ${t('refsPreprint')} ${added.filter(result => result.preprint).length}` : ''}`)
  })

  const checkPublished = () => run(papers.length, async step => {
    const counts = { updated: 0, same: 0, failed: 0 }
    for (const [index, item] of papers.entries()) {
      try {
        const answer = await post(`/api/library/items/${item.id}/published`, { apply: true })
        if (answer.applied) { await followIdentity(answer.item); counts.updated += 1 } else if (!answer.found && answer.failures?.length) counts.failed += 1
        else counts.same += 1
      } catch { counts.failed += 1 }
      step(index + 1)
    }
    onNotice(t('libChecked').replace('{updated}', counts.updated).replace('{same}', counts.same).replace('{failed}', counts.failed))
  })

  const addTag = async value => {
    const name = value.replace(/^#/, '').trim()
    if (!name || name.length > 60) throw new Error(t('libTagLength'))
    await run(items.length, async step => {
      for (const [index, item] of items.entries()) {
        if (!item.tags?.includes(name)) await patch(`/api/library/items/${item.id}`, { baseUpdated: item.updated, tags: [...(item.tags ?? []), name] })
        step(index + 1)
      }
      onNotice(t('libTagged').replace('{n}', items.length).replace('{tag}', name))
    })
  }
  const copyTo = target => target && run(items.length, async step => {
    let added = 0
    for (const [index, item] of items.entries()) {
      const result = await post(`/api/library/items/${item.id}/copy`, { collectionId: target })
      if (result.created) added++
      step(index + 1)
    }
    onNotice(`${t('batchNew')} ${added} · ${t('batchMerged')} ${items.length - added}`)
  })
  const remove = () => run(items.length, async step => {
    for (const [index, item] of items.entries()) { await del(`/api/library/items/${item.id}`); step(index + 1) }
    onClear()
  })

  return (
    <div className="lib-bulk">
      {dialog === 'tag' && <NameDialog label={t('libBulkTag')} action={t('libAdd')} onSave={addTag} onClose={() => setDialog('')} />}
      {dialog === 'delete' && <ConfirmAction title={t('libDeleteMany').replace('{n}', items.length)}
        action={t('delete')} onConfirm={remove} onClose={() => setDialog('')} />}
      <button className="ghost tiny" disabled={!!progress} onClick={onClear} aria-label={t('cancel')} title={t('cancel')}><X size={12} /></button>
      <span className="strong small">{t('libSelected').replace('{n}', items.length)}</span>
      {!progress && askButton}
      {progress && <span className="small row gap-s" role="status"><Loader2 size={12} className="spin" />{progress.done}/{progress.total}</span>}
      <span className="grow" />
      {!progress && (
        <>
          {sources.length > 0 && <ProjectPicker onPick={toProject} />}
          {canEdit && papers.length > 0 && <button className="tiny" onClick={checkPublished}><RefreshCw size={11} />{t('libBulkCheck')}</button>}
          {sources.length > 0 && <BibExport bulk collection={collection} items={sources} onNotice={onNotice} onError={onError} />}
          {canEdit && <button className="tiny" onClick={() => setDialog('tag')}><Tag size={11} />{t('libBulkTag')}</button>}
          {others.length > 0 && (
            <select className="tiny" value="" aria-label={t('libBulkCopy')} onChange={event => copyTo(event.target.value)}>
              <option value="">{t('libBulkCopy')}…</option>
              {others.map(entry => <option key={entry.id} value={entry.id}>{entry.personal ? t('libPersonal') : entry.name}</option>)}
            </select>
          )}
          {canEdit && <button className="tiny danger" aria-label={t('libBulkDelete')} onClick={() => setDialog('delete')}><Trash2 size={11} /></button>}
        </>
      )}
    </div>
  )
}
