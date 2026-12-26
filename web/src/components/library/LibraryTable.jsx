import { useEffect, useLayoutEffect, useRef } from 'react'
import { ArrowDown, ArrowUp, BookOpenText, Library, Search, BookOpen, FileText, Globe, HardDrive, MessageSquareQuote, NotebookPen, Shapes } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { opensNewWindow } from '../../desktop.js'
import { addedDate, citeStatus } from './status.js'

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
export function LibraryTable({ drafts, items, concepts, compact, selected, onSelect, checked, onChecked, sort, reversed, onSort, local, empty, filtered, onReset, onRead }) {
  const { t, lang } = useI18n()
  const body = useRef(null)
  const anchor = useRef(null)
  const pendingClick = useRef(null)
  useEffect(() => () => clearTimeout(pendingClick.current), [])

  // 等详情栏打开、标题折行后再定位，避免选中的行被挤出窗口。
  useLayoutEffect(() => {
    if (selected && !document.querySelector('dialog[open]')) {
      body.current?.querySelector('.lib-row.active')?.scrollIntoView({ block: 'nearest' })
    }
  }, [selected])

  // Arrow keys move the open item, as in a file list.
  useEffect(() => {
    const onKey = event => {
      if (document.querySelector('dialog[open], .library-action-panel:popover-open') || !['ArrowDown', 'ArrowUp'].includes(event.key) || event.metaKey || event.ctrlKey || event.altKey) return
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.activeElement?.isContentEditable) return
      if (!items.length) return
      const at = items.findIndex(item => item.id === selected)
      const next = items[Math.max(0, Math.min(items.length - 1, at < 0 ? 0 : at + (event.key === 'ArrowDown' ? 1 : -1)))]
      event.preventDefault()
      clearTimeout(pendingClick.current)
      onSelect(next.id)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [items, selected, onSelect])

  function toggle(item, event) {
    clearTimeout(pendingClick.current)
    const next = new Set(checked)
    if (event.shiftKey && anchor.current) {
      const [from, to] = [items.findIndex(entry => entry.id === anchor.current), items.findIndex(entry => entry.id === item.id)].sort((a, b) => a - b)
      for (const entry of items.slice(Math.max(0, from), to + 1)) next.add(entry.id)
    } else if (next.has(item.id)) next.delete(item.id)
    else next.add(item.id)
    anchor.current = item.id
    onChecked(next)
  }
  function select(item, event) {
    clearTimeout(pendingClick.current)
    if (event.metaKey || event.ctrlKey || event.shiftKey) return toggle(item, event)
    if (compact || item.kind === 'concept' || !event.detail || event.nativeEvent.pointerType === 'touch') return onSelect(item.id)
    // 桌面预览会缩窄列表。等双击事件确定后再打开详情，以免第二击落到别处。
    if (event.detail === 1) pendingClick.current = setTimeout(() => onSelect(item.id), 320)
  }
  const all = items.length > 0 && items.every(item => checked.has(item.id))
  const Direction = ['title', 'author'].includes(sort) !== reversed ? ArrowUp : ArrowDown
  const EmptyIcon = filtered ? Search : Library
  const head = (key, label, className = '') => (
    <button className={`lib-th ${className} ${sort === key ? 'on' : ''}`} onClick={() => onSort(key)}>{label}{sort === key && <Direction size={12} />}</button>
  )

  return (
    <div className={`lib-table card${concepts ? ' concepts' : ''}`} ref={body}>
      <div className="lib-row lib-head">
        <input type="checkbox" className="lib-check" disabled={!items.length} checked={all} aria-label={t('selectAll')} onChange={() => onChecked(all ? new Set() : new Set(items.map(item => item.id)))} />
        <span className="lib-icon" />
        <span className="lib-main row gap-s">{head('title', t('libColTitle'))}{!concepts && head('author', t('libSortAuthor'), 'lib-author-sort')}</span>
        {!concepts && head('author', t('libSortAuthor'), 'lib-creator')}
        <span className="lib-th lib-venue">{t('libColVenue')}</span>
        {head('date', t('libColDate'), 'lib-year')}
        {head('added', t('libColAdded'), 'lib-added')}
      </div>
      {items.map(item => {
        const Icon = kindIcon[item.kind] ?? Globe
        const status = citeStatus(item)
        const lacks = status.missing.map(field => t(`refsField_${field}`)).join(lang === 'zh' ? '、' : ', ')
        const creator = names(item)
        const dateAdded = addedDate(item)
        return (
          <div key={item.id} data-id={item.id} className={`lib-row ${item.id === selected ? 'active' : ''} ${checked.has(item.id) ? 'checked' : ''}`}
            onClick={event => select(item, event)}
            onDoubleClick={event => {
              if (item.kind === 'concept' || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.target.closest('input, .open-reader')) return
              clearTimeout(pendingClick.current)
              event.preventDefault()
              onRead(item.id)
            }}>
            <input type="checkbox" className="lib-check" aria-label={`${t('uxSelect')} · ${item.title}`} checked={checked.has(item.id)} onClick={event => event.stopPropagation()} onChange={event => toggle(item, event.nativeEvent)} />
            <span className="lib-icon"><Icon size={14} className="muted" /></span>
            <div className="lib-main">
              <button type="button" title={item.title} className="lib-title">{item.title}</button>
              {drafts[item.id] && <span className="lib-mark warn">{t('uxUnsaved')}</span>}
              <div className="lib-sub muted small">
                <span className="lib-byline ellipsis">{item.kind === 'concept' ? t(`libConcept_${item.conceptType ?? 'topic'}`) : creator}</span>
                {concepts && item.tags?.slice(0, 3).map(tag => <span key={tag} className="chip">{tag}</span>)}
              </div>
            </div>
            {!concepts && <span className="lib-creator small ellipsis" title={creator}>{creator}</span>}
            <div className="lib-venue small">
              <span className="ellipsis" title={item.venue ?? item.publisher ?? ''}>{status.venue}</span>
              {status.preprint && <span className="lib-mark warn" title={t('refsPreprint')}>{t('refsPreprint')}</span>}
              {lacks && <span className="lib-mark error" title={`${t('libLacks')} ${lacks}`}>!</span>}
            </div>
            <span className="lib-year small" title={item.date || undefined}>
              <span className="lib-full-date ellipsis">{item.date}</span><span className="lib-short-year">{status.year}</span>
            </span>
            <span className="lib-added small muted" title={dateAdded || undefined}>{dateAdded.slice(0, 10)}</span>
            {item.kind !== 'concept' && !drafts[item.id] && <button className="ghost small open-reader" title={t('uxGoRead')} aria-label={`${t('uxGoRead')} · ${item.title}`}
              onClick={event => {
                event.stopPropagation()
                if (opensNewWindow(event)) window.open(`/library/read/${item.id}`, '_blank', 'noopener')
                else onRead(item.id)
              }}>
              {local[item.key] ? <><BookOpenText size={16} /><HardDrive className="lib-pdf" size={10} aria-label={t('libPdfHere')} /></> : <BookOpenText size={16} />}
            </button>}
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
