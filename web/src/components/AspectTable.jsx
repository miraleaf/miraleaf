import { useState } from 'react'
import { Download, Plus, Settings2, Trash2 } from 'lucide-react'
import { api } from '../api.js'
import { useI18n } from '../i18n.js'
import { CONCEPT_RELATIONS, CONCEPT_TYPES, DEFAULT_ASPECTS } from '../../../shared/capture.js'

/**
 * The comparison table of a collection: one row per source, one column per
 * aspect (base model, training data, how camera motion is represented…),
 * filled by "Find concepts and links with AI" and kept on each item. Editors
 * choose the columns; the table exports as Markdown or CSV.
 */
export function AspectTable({ collection, items, selected, onSelect, canEdit, onAspects, onError }) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  if (!collection) return null
  const aspects = collection.aspects ?? []
  const sources = items.filter(item => item.kind !== 'concept')
  const filled = sources.filter(item => aspects.some(aspect => item.facets?.[aspect.key])).length

  function download(kind) {
    const cell = (item, aspect) => {
      const facet = item.facets?.[aspect.key]
      if (!facet) return ''
      const pages = [...new Set((facet.evidence ?? []).map(quote => quote.page).filter(Boolean))]
      return `${facet.stated ? facet.summary : `(${t('libNotStated')}) ${facet.summary}`}${pages.length ? ` [p. ${pages.join(', ')}]` : ''}`
    }
    const header = [t('titleLabel'), ...aspects.map(aspect => aspect.label)]
    const rows = sources.map(item => [item.title, ...aspects.map(aspect => cell(item, aspect))])
    const text = kind === 'csv'
      ? [header, ...rows].map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n')
      : [header, header.map(() => '---'), ...rows].map(row => `| ${row.map(value => String(value).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`).join('\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([kind === 'csv' ? `﻿${text}` : text], { type: kind === 'csv' ? 'text/csv' : 'text/markdown' }))
    link.download = `${collection.personal ? 'library' : collection.name}.${kind === 'csv' ? 'csv' : 'md'}`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <div className="aspect-table-wrap card">
      <div className="row gap-s aspect-table-head">
        <span className="small muted grow">{t('libCompareHint').replace('{n}', filled).replace('{total}', sources.length)}</span>
        {canEdit && <button className="ghost small" onClick={() => setEditing(value => !value)}><Settings2 size={14} />{t('libEditAspects')}</button>}
        <button className="ghost small" onClick={() => download('md')}><Download size={14} />Markdown</button>
        <button className="ghost small" onClick={() => download('csv')}>CSV</button>
      </div>
      {editing && <AspectEditor collection={collection} onSaved={async () => { setEditing(false); await onAspects() }} onError={onError} />}
      <div className="aspect-table-scroll">
        <table className="aspect-table">
          <thead>
            <tr><th className="aspect-title-col">{t('titleLabel')}</th>{aspects.map(aspect => <th key={aspect.key} title={aspect.question}>{aspect.label}</th>)}</tr>
          </thead>
          <tbody>
            {sources.map(item => (
              <tr key={item.id} className={item.id === selected ? 'active' : ''} onClick={() => onSelect(item.id)}>
                <td className="aspect-title-col"><div className="strong">{item.title}</div><div className="muted small">{[item.authors?.[0] && `${item.authors[0]}${item.authors.length > 1 ? ' et al.' : ''}`, item.date?.slice(0, 4)].filter(Boolean).join(' · ')}</div></td>
                {aspects.map(aspect => {
                  const facet = item.facets?.[aspect.key]
                  if (!facet) return <td key={aspect.key} className="muted">—</td>
                  const pages = [...new Set((facet.evidence ?? []).map(quote => quote.page).filter(Boolean))]
                  const unverified = (facet.evidence ?? []).some(quote => !quote.verified)
                  return (
                    <td key={aspect.key} className={facet.stated ? '' : 'unstated'}>
                      {facet.concepts?.length > 0 && <div className="row gap-s wrap aspect-chips">{facet.concepts.map(name => <span key={name} className="chip accent">{name}</span>)}</div>}
                      <div className="aspect-summary">{facet.stated ? facet.summary : `${t('libNotStated')} · ${facet.summary}`}</div>
                      {pages.length > 0 && <div className="small muted">p. {pages.join(', ')}{unverified ? ` · ⚠ ${t('libQuoteMissing')}` : ''}</div>}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function AspectEditor({ collection, onSaved, onError }) {
  const { t } = useI18n()
  const [rows, setRows] = useState(() => collection.aspects.map(aspect => ({ ...aspect })))
  const set = (index, field, value) => setRows(old => old.map((row, position) => position === index ? { ...row, [field]: value } : row))
  async function save(list) {
    try { await api('PUT', `/api/library/collections/${collection.id}/aspects`, { aspects: list }); onSaved() } catch (problem) { onError(problem.message) }
  }
  return (
    <div className="aspect-editor">
      <p className="small muted">{t('libAspectsHint')}</p>
      {rows.map((row, index) => (
        <div key={index} className="aspect-editor-row">
          <input className="small" value={row.label} placeholder={t('libAspectLabel')} onChange={event => set(index, 'label', event.target.value)} />
          <textarea className="small" rows={2} value={row.question} placeholder={t('libAspectQuestion')} onChange={event => set(index, 'question', event.target.value)} />
          <select className="small" value={row.relation} title={t('libAspectRelation')} onChange={event => set(index, 'relation', event.target.value)}>
            {CONCEPT_RELATIONS.map(value => <option key={value} value={value}>{t(`libLink_${value}`)}</option>)}
          </select>
          <select className="small" value={row.type} title={t('libAspectType')} onChange={event => set(index, 'type', event.target.value)}>
            {CONCEPT_TYPES.map(value => <option key={value} value={value}>{t(`libConcept_${value}`)}</option>)}
          </select>
          <button className="ghost tiny danger" onClick={() => setRows(old => old.filter((_, position) => position !== index))}><Trash2 size={13} /></button>
        </div>
      ))}
      <div className="row gap-s">
        {rows.length < 12 && <button className="small" onClick={() => setRows(old => [...old, { key: `a_${Date.now().toString(36)}`, label: '', question: '', relation: 'uses', type: 'method' }])}><Plus size={13} />{t('libAddAspect')}</button>}
        <button className="ghost small" onClick={() => setRows(DEFAULT_ASPECTS.map(aspect => ({ ...aspect })))}>{t('libDefaultAspects')}</button>
        <span className="grow" />
        <button className="primary small" disabled={!rows.some(row => row.label.trim())} onClick={() => save(rows.filter(row => row.label.trim()))}>{t('libSave')}</button>
      </div>
    </div>
  )
}
