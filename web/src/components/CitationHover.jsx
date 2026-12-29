import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, FileQuestion, Loader2, Search } from 'lucide-react'
import { parseInline, isCiteCommand } from '@shared/texdoc.js'
import { post } from '../api.js'
import { useI18n } from '../i18n.js'

export const readerPath = (entry, projectId) => `/library/read/${entry.id}${entry.projectSource ? '/project/' + projectId : ''}`

function citationKeys(raw) {
  const command = parseInline(raw)[0]
  if (command?.t !== 'cmd' || !isCiteCommand(command.name)) return []
  return [...new Set(command.args.filter(arg => !arg.optional).flatMap(arg => arg.value.split(','))
    .map(key => key.trim()).filter(key => key && key !== '*' && key.length <= 300))]
}

// 浮层在可编辑 DOM 外。悬停和轻触只查找来源，保留双击编辑原引用、选区与光标。
export function CitationHover({ area, projectId, symbols, revision, onSearch }) {
  const { lang, t } = useI18n()
  const zh = lang === 'zh'
  const [popup, setPopup] = useState(null)
  const card = useRef(null)
  const close = useRef(null)
  useEffect(() => {
    const host = area.current
    if (!host) return
    let target, timer, closing, ticket = 0
    function dismiss() {
      clearTimeout(timer)
      clearTimeout(closing)
      ticket++
      target?.removeAttribute('data-linked')
      target = null
      setPopup(null)
    }
    close.current = dismiss
    function enter(event) {
      const node = event.target.closest?.('.tx.cite[data-tex], .cm-citation[data-tex]')
      if (!node || event.buttons || event.altKey) return
      clearTimeout(closing)
      if (node === target) return
      dismiss()
      target = node
      const keys = citationKeys(node.dataset.tex)
      if (!keys.length) return
      const request = ++ticket
      timer = setTimeout(async () => {
        if (!node.isConnected) return
        const rect = node.getBoundingClientRect()
        const below = innerHeight - rect.bottom
        const top = below >= Math.min(310, keys.length * 70 + 30) || below >= rect.top
        const style = {
          left: Math.max(8, Math.min(innerWidth - 368, rect.left - 12)),
          [top ? 'top' : 'bottom']: (top ? rect.bottom : innerHeight - rect.top) + 4,
          maxHeight: Math.max(70, Math.min(330, (top ? below : rect.top) - 12)),
        }
        const data = { keys, style }
        setPopup(data)
        try {
          const hits = new Map()
          for (let i = 0; i < keys.length; i += 100) {
            const rows = await post(`/api/projects/${projectId}/library/resolve`, { keys: keys.slice(i, i + 100) })
            if (request !== ticket) return
            for (const row of rows) hits.set(row.key, row)
          }
          if (!node.isConnected) return dismiss()
          node.dataset.linked = hits.size === keys.length ? 'yes' : 'missing'
          setPopup({ ...data, hits })
        } catch (error) {
          if (ticket === request) setPopup({ ...data, error: error.message, retry: () => {
            dismiss()
            enter({ target: node, type: 'click' })
          } })
        }
      }, event.type === 'click' ? 0 : 220)
    }
    function leave(event) {
      if (!target || target.contains(event.relatedTarget) || card.current?.contains(event.relatedTarget)) return
      clearTimeout(closing)
      closing = setTimeout(dismiss, 230)
    }
    function outside(e) {
      if (card.current?.contains(e.target)) clearTimeout(closing)
      else if (e.type === 'pointerdown' && target && !target.contains(e.target)) dismiss()
    }
    function escape(event) { if (event.key === 'Escape') dismiss() }
    function scroll(event) { if (!card.current?.contains(event.target)) dismiss() }
    host.addEventListener('pointerover', enter)
    host.addEventListener('pointerout', leave)
    host.addEventListener('click', enter)
    document.addEventListener('pointerover', outside)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', dismiss)
    return () => {
      dismiss()
      host.removeEventListener('pointerover', enter)
      host.removeEventListener('pointerout', leave)
      host.removeEventListener('click', enter)
      document.removeEventListener('pointerover', outside)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [area, projectId, revision])

  if (!popup) return null
  return createPortal(<div className="citation-hover" ref={card} style={popup.style} role="group" aria-label={t('libReferences')}
    onPointerLeave={() => close.current()} onMouseDown={event => event.preventDefault()}>
    {popup.error ? <div className="error-box small">{popup.error} <button onClick={popup.retry}>{t('uxRetry')}</button></div>
      : !popup.hits ? <div role="status" className="small muted"><Loader2 size={14} className="spin" /> {t('uxLoading')}</div>
        : popup.keys.map(key => {
          const hit = popup.hits.get(key)
          if (hit) return <a key={key} href={readerPath(hit, projectId)} target="_blank" rel="noopener noreferrer">
            <BookOpen size={17} /><span><strong>{hit.title}</strong><small>{key} · {zh ? '打开文献' : 'Open source'}</small></span>
          </a>
          const title = symbols?.citations?.find(entry => entry.key === key)?.title
          return <button key={key} className="ghost" onClick={() => { close.current(); onSearch({ query: title || key }) }}>
            <FileQuestion size={17} /><span><strong>{title || key}</strong><small>{title ? key + ' · ' : ''}{zh ? '未匹配文献，去搜索' : 'No source linked. Search library'}</small></span><Search size={14} />
          </button>
        })}
  </div>, document.body)
}
