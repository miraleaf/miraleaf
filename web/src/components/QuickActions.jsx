import { useEffect, useId, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { Modal } from './Modal.jsx'

export function QuickActions({ items, onClose }) {
  const { t } = useI18n()
  const id = useId()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const selected = useRef(null)
  const terms = query.trim().toLowerCase().split(/\s+/)
  const matches = items.filter(({ label, keywords }) => {
    const name = `${label} ${keywords ?? ''}`.toLowerCase()
    return terms.every(term => name.includes(term))
  }).slice(0, 60)
  const active = Math.min(index, matches.length - 1)
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }) }, [active, query])
  function choose(item) {
    if (!item) return
    onClose()
    item.run()
  }
  function keyDown(event) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') { event.preventDefault(); choose(matches[active]) }
    if (matches.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      setIndex((active + (event.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length)
    }
  }
  return (
    <Modal label={t('uxMenu')} onClose={onClose}>
      <div className="modal quick-actions">
        <div className="row gap">
          <Search size={18} />
          <input className="grow" role="combobox" aria-label={t('uxFind')} aria-expanded="true" aria-controls={id}
            aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
            placeholder={t('uxFind')} value={query} onChange={event => { setQuery(event.target.value); setIndex(0) }} onKeyDown={keyDown} />
          <button className="ghost" aria-label={t('uxClose')} onClick={onClose}><X size={16} /></button>
        </div>
        <div id={id} role="listbox" aria-label={t('uxMenu')}>
          {matches.map(({ label, Icon, hint, run }, i) => (
            <button key={i} id={`${id}-${i}`} ref={i === active ? selected : null} type="button" role="option" aria-selected={i === active}
              tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => choose({ run })}>
              <Icon size={16} /><span className="grow ellipsis">{label}</span><span className="muted small">{hint}</span>
            </button>
          ))}
        </div>
        {!matches.length && <p className="muted center" role="status">{t('uxEmpty')}</p>}
        <div className="small muted">↑ ↓ {t('uxSelect')}　↵ {t('uxRun')}　Esc {t('uxClose')}</div>
      </div>
    </Modal>
  )
}
