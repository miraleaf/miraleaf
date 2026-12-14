import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react'
import { useI18n } from '../i18n.js'

export function TemplateShelf({ groups, labels, creating, busy, pick }) {
  const { t, lang } = useI18n()
  const [category, setCategory] = useState('')
  const track = useRef(null)
  const [edges, setEdges] = useState({ start: true, end: false })
  const list = groups.filter(([key]) => !category || key === category).flatMap(([, items]) => items)
  function measure() {
    const el = track.current
    setEdges({ start: el.scrollLeft < 1, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 })
  }
  useEffect(() => {
    const observer = new ResizeObserver(measure)
    observer.observe(track.current)
    track.current.scrollLeft = 0
    measure()
    return () => observer.disconnect()
  }, [category, list.length])
  function scroll(direction) {
    const el = track.current
    el.scrollBy({ left: direction * el.clientWidth * .85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  return <section className="template-shelf" role="group" aria-label={t('uxTemplates')}>
    <div className="shelf-head">
      <h2>{t('uxTemplates')}</h2>
      <div className="shelf-tabs">
        <button className="ghost small" onClick={() => setCategory('')} aria-pressed={!category}>{t('uxAllTemplates')}</button>
        {groups.map(([key]) => <button className="ghost small" key={key} onClick={() => setCategory(key)} aria-pressed={category === key}>{labels[key][lang]}</button>)}
      </div>
      <div className="row gap-s">
        <button className="small" aria-label={t('uxLessTemplates')} disabled={edges.start} onClick={() => scroll(-1)}><ChevronLeft size={15} /></button>
        <button className="small" aria-label={t('uxMoreTemplates')} disabled={edges.end} onClick={() => scroll(1)}><ChevronRight size={15} /></button>
      </div>
    </div>
    <div ref={track} onScroll={measure} className="shelf-track">
      {list.map(item => {
        const Icon = labels[item.group]?.icon ?? FileText
        return <button className="shelf-item" data-kind={item.group} key={item.key} disabled={busy}
          aria-pressed={creating === item.key} title={item.about?.[lang]} onClick={event => pick(event, item.key)}>
          <span className="template-thumb">
            {item.preview?.length ? <img alt="" loading="lazy" draggable={false} src={`/api/templates/${item.key}/preview/${item.preview[0]}.webp`} /> : <FileText size={32} />}
          </span>
          <span className="template-name"><Icon size={14} />{item.name[lang] ?? item.name.en}</span>
        </button>
      })}
    </div>
  </section>
}
