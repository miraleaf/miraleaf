import { useEffect, useRef } from 'react'
import { ArrowDown, ArrowUp, BookOpenText, Library, Search, BookOpen, FileText, Globe, HardDrive, MessageSquareQuote, NotebookPen, Shapes } from 'lucide-react'
import { relativeTime } from '../../api.js'
import { useI18n } from '../../i18n.js'
import { citeStatus } from './status.js'

const kindIcon = { paper: FileText, blog: BookOpen, post: MessageSquareQuote, web: Globe, note: NotebookPen, concept: Shapes }
const names = item => {
  const people = item.authors?.length ? item.authors : item.editors ?? []
  return people.length > 3 ? `${people.slice(0, 3).join(', ')} et al.` : people.join(', ')
}

/**
 * The items of a collection as a table: title and authors, where it appeared
 * (by the venue's short name, with a mark on a preprint and on an entry that
 * lacks a field), year, when it was added. A column head sorts; the box at the
 * left of a row (or shift- and ⌘-click) selects several for the bulk bar; the
 * arrow keys move through the rows.
 */
export function LibraryTable({ drafts, items, selected, onSelect, checked, onChecked, sort, reversed, onSort, local, empty, filtered, onReset, onRead }) {
  const { t, lang } = useI18n()
  const body = useRef(null)
  const anchor = useRef(null)

  // Arrow keys move the open item, as in a file list.
  useEffect(() => {
    const onKey = event => {
      if (document.querySelector('dialog[open]') || !['ArrowDown', 'ArrowUp'].includes(event.key) || event.metaKey || event.ctrlKey || event.altKey) return
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.activeElement?.isContentEditable) return
      if (!items.length) return
      const at = items.findIndex(item => item.id === selected)
      const next = items[Math.max(0, Math.min(items.length - 1, at < 0 ? 0 : at + (event.key === 'ArrowDown' ? 1 : -1)))]
      event.preventDefault()
      onSelect(next.id)
      body.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [items, selected, onSelect])

  function toggle(item, event) {
    const next = new Set(checked)
    if (event.shiftKey && anchor.current) {
      const [from, to] = [items.findIndex(entry => entry.id === anchor.current), items.findIndex(entry => entry.id === item.id)].sort((a, b) => a - b)
      for (const entry of items.slice(Math.max(0, from), to + 1)) next.add(entry.id)
    } else if (next.has(item.id)) next.delete(item.id)
    else next.add(item.id)
    anchor.current = item.id
    onChecked(next)
  }
  const all = items.length > 0 && items.every(item => checked.has(item.id))
  const Direction = ['title', 'author'].includes(sort) !== reversed ? ArrowUp : ArrowDown
  const EmptyIcon = filtered ? Search : Library
  const head = (key, label, className = '') => (
    <button className={`lib-th ${className} ${sort === key ? 'on' : ''}`} onClick={() => onSort(key)}>{label}{sort === key && <Direction size={12} />}</button>
  )

  return (
    <div className="lib-table card" ref={body}>
      <div className="lib-row lib-head">
        <input type="checkbox" className="lib-check" checked={all} aria-label={t('selectAll')} onChange={() => onChecked(all ? new Set() : new Set(items.map(item => item.id)))} />
        <span className="lib-icon" />
        <span className="lib-main row gap-s">{head('title', t('libColTitle'))}{head('author', t('libSortAuthor'))}</span>
        <span className="lib-th lib-venue">{t('libColVenue')}</span>
        {head('year', t('libColYear'), 'lib-year')}
        {head('added', t('libColAdded'), 'lib-added')}
      </div>
      {items.map(item => {
        const Icon = kindIcon[item.kind] ?? Globe
        const status = citeStatus(item)
        const lacks = status.missing.map(field => t(`refsField_${field}`)).join(lang === 'zh' ? '、' : ', ')
        return (
          <div key={item.id} data-id={item.id} className={`lib-row ${item.id === selected ? 'active' : ''} ${checked.has(item.id) ? 'checked' : ''}`}
            onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) toggle(item, event); else onSelect(item.id) }}>
            <input type="checkbox" className="lib-check" aria-label={`${t('uxSelect')} · ${item.title}`} checked={checked.has(item.id)} onClick={event => event.stopPropagation()} onChange={event => toggle(item, event.nativeEvent)} />
            <span className="lib-icon"><Icon size={14} className="muted" /></span>
            <div className="lib-main">
              <button type="button" className="lib-title">{item.title}</button>
              {drafts[item.id] && <span className="lib-mark warn">{t('uxUnsaved')}</span>}
              <div className="lib-sub muted small">
                <span className="ellipsis">{item.kind === 'concept' ? t(`libConcept_${item.conceptType ?? 'topic'}`) : names(item) || '—'}</span>
                {item.tags?.slice(0, 4).map(tag => <span key={tag} className="chip">{tag}</span>)}
              </div>
            </div>
            <div className="lib-venue small">
              <span className="ellipsis" title={item.venue ?? item.publisher ?? ''}>{status.venue}</span>
              {status.preprint && <span className="lib-mark warn" title={t('refsPreprint')}>{t('refsPreprint')}</span>}
              {lacks && <span className="lib-mark error" title={`${t('libLacks')} ${lacks}`}>!</span>}
            </div>
            <span className="lib-year small">{status.year}</span>
            <span className="lib-added small muted">{local[item.key] && <HardDrive size={11} className="lib-pdf" aria-label={t('libPdfHere')} />}{relativeTime(item.created, lang)}</span>
            {item.kind !== 'concept' && !drafts[item.id] && <button className="ghost small open-reader" title={t('uxGoRead')} aria-label={`${t('uxGoRead')} · ${item.title}`}
              onClick={event => { event.stopPropagation(); onRead(item.id) }}><BookOpenText size={16} /></button>}
          </div>
        )
      })}
      {items.length === 0 && <div className="lib-none muted">
        <EmptyIcon size={30} strokeWidth={1.6} />
        <p>{empty || t('uxLoading')}</p>
        {onReset && <button onClick={onReset}>{t(filtered ? 'uxReset' : 'libAdd')}</button>}
      </div>}
    </div>
  )
}
