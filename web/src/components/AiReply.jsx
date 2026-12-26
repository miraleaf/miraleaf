import { memo, useMemo } from 'react'
import { aiMarkup } from '../aiMarkup.js'
import './aiReply.css'

// 长回答只在内容变化时重新排版。引文保留在内存中，DOM 只包含索引和可分享的页码。
export const AiReply = memo(function AiReply({ children, className = '', onPdf, papers }) {
  const linked = !!onPdf
  const { html, refs } = useMemo(() => {
    const refs = []
    const html = aiMarkup(children, linked ? { refs, papers } : null)
    return { html, refs }
  }, [children, linked, papers])
  function follow(event) {
    const link = event.target.closest('a[data-pdf-ref]')
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const ref = refs[link.dataset.pdfRef]
    if (!ref) return
    event.preventDefault()
    event.stopPropagation()
    onPdf(ref)
  }
  return <div className={'ai-markdown ' + className} onClick={linked ? follow : undefined} dangerouslySetInnerHTML={{ __html: html }} />
})
