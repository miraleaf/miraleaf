import { useState } from 'react'
import { Copy, Download, FileDown, Loader2, RefreshCw, Tag, Trash2, X } from 'lucide-react'
import { del, get, patch, post } from '../../api.js'
import { useI18n } from '../../i18n.js'
import { followIdentity } from '../../desktop.js'
import { BIB_TARGETS, formatBib, targetName } from '@shared/bibformat.js'

const stored = (key, initial) => { try { return localStorage.getItem(key) ?? initial } catch { return initial } }

/** Save a text as a file from the browser. */
function download(name, text) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/x-bibtex;charset=utf-8' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}

/**
 * What can be done to several items at once: put them into a project's .bib,
 * look their published versions up (with a count of what changed, what is still
 * a preprint and what could not be asked), export them as BibTeX for a target,
 * tag them, copy them to another collection, delete them.
 */
export function BulkBar({ items, collections, collectionId, canEdit, onClear, onChanged, onNotice, onError }) {
  const { t, lang } = useI18n()
  const [projects, setProjects] = useState(null)
  const [progress, setProgress] = useState(null)
  const sources = items.filter(item => item.kind !== 'concept')
  const others = collections.filter(entry => entry.id !== collectionId && entry.role !== 'viewer')
  const run = async (label, action) => {
    setProgress({ label, done: 0, total: sources.length })
    try { await action(done => setProgress({ label, done, total: sources.length })) } catch (problem) { onError(problem.message) } finally { setProgress(null) }
  }

  const toProject = projectId => projectId && run('project', async () => {
    const answer = await post(`/api/projects/${projectId}/bibliography/import`, { itemIds: sources.map(item => item.id) })
    for (const result of answer.results) if (result.previousKey) await followIdentity({ item: { key: result.itemKey }, previousKey: result.previousKey })
    const added = answer.results.filter(result => result.status === 'added')
    onNotice(`${t('libAddedTo').replace('{project}', projects?.find(project => project.id === projectId)?.name ?? '').replace('{file}', answer.file ?? '.bib')} · ${t('refsImported')} ${added.length} · ${t('refsExisting')} ${answer.results.length - added.length}${added.some(result => result.preprint) ? ` · ${t('refsPreprint')} ${added.filter(result => result.preprint).length}` : ''}`)
    onChanged()
  })

  const checkPublished = () => run('check', async step => {
    const counts = { updated: 0, same: 0, failed: 0 }
    const papers = sources.filter(item => item.kind === 'paper')
    for (const [index, item] of papers.entries()) {
      try {
        const answer = await post(`/api/library/items/${item.id}/published`, { apply: true })
        if (answer.applied) { await followIdentity(answer.item); counts.updated += 1 } else if (!answer.found && answer.failures?.length) counts.failed += 1
        else counts.same += 1
      } catch { counts.failed += 1 }
      step(index + 1)
    }
    onNotice(t('libChecked').replace('{updated}', counts.updated).replace('{same}', counts.same).replace('{failed}', counts.failed))
    onChanged()
  })

  const addTag = () => {
    const name = prompt(t('libBulkTag'))?.trim().replace(/^#/, '')
    if (!name) return
    return run('tag', async step => {
      for (const [index, item] of sources.entries()) { if (!(item.tags ?? []).includes(name)) await patch(`/api/library/items/${item.id}`, { tags: [...(item.tags ?? []), name] }); step(index + 1) }
      onChanged()
    })
  }
  const copyTo = target => target && run('copy', async step => {
    for (const [index, item] of items.entries()) { await post(`/api/library/items/${item.id}/copy`, { collectionId: target }); step(index + 1) }
    onNotice(t('libCopied'))
    onChanged()
  })
  const remove = () => confirm(t('libDeleteMany').replace('{n}', items.length)) && run('delete', async step => {
    for (const [index, item] of items.entries()) { await del(`/api/library/items/${item.id}`); step(index + 1) }
    onClear()
    onChanged()
  })

  return (
    <div className="lib-bulk">
      <button className="ghost tiny" onClick={onClear} title={t('cancel')}><X size={12} /></button>
      <span className="strong small">{t('libSelected').replace('{n}', items.length)}</span>
      {progress && <span className="small row gap-s"><Loader2 size={12} className="spin" />{progress.done}/{progress.total}</span>}
      <span className="grow" />
      {!progress && (
        <>
          <select className="tiny" value="" title={t('libToProject')} onFocus={() => { if (!projects) get('/api/projects').then(list => setProjects(list.filter(project => project.role !== 'viewer'))).catch(problem => onError(problem.message)) }} onChange={event => toProject(event.target.value)}>
            <option value="">→ {t('libToProject')}</option>
            {(projects ?? []).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          {canEdit && <button className="tiny" onClick={checkPublished}><RefreshCw size={11} />{t('libBulkCheck')}</button>}
          <select className="tiny" value="" title={t('libBulkBib')} onChange={event => event.target.value && download('library.bib', formatBib(sources, { target: event.target.value }))}>
            <option value="">⤓ BibTeX</option>
            {BIB_TARGETS.map(option => <option key={option.id} value={option.id}>{targetName(option, lang)}</option>)}
          </select>
          {canEdit && <button className="tiny" onClick={addTag}><Tag size={11} />{t('libBulkTag')}</button>}
          {others.length > 0 && (
            <select className="tiny" value="" onChange={event => copyTo(event.target.value)}>
              <option value="">{t('libBulkCopy')}…</option>
              {others.map(entry => <option key={entry.id} value={entry.id}>{entry.personal ? t('libPersonal') : entry.name}</option>)}
            </select>
          )}
          {canEdit && <button className="tiny danger" onClick={remove}><Trash2 size={11} /></button>}
        </>
      )}
    </div>
  )
}
