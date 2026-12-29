import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Languages, Loader2, Pause, X } from 'lucide-react'
import { translationLayout } from './pdfBlocks.js'
import { drawBackdrop } from './backdrop.js'
import { fitParagraph } from './reflow.js'
import './translation.css'

const hint = 'Miraleaf AI 将分批翻译论文文字，消耗 AI 用量。译文仅保存在本机。'

export function TranslationButton({ job, ready }) {
  const { available, shown, busy, started, done, loaded } = job
  const label = available ? (shown ? '查看原文' : '查看译文') : busy ? '翻译中' : done ? '无可译文字' : started ? '继续翻译' : '全文翻译'
  const tip = available ? (shown ? '选中译文可查看对应原句' : '打开本机译文，不消耗 AI 用量')
    : !ready ? 'Miraleaf AI 暂不可用' : done ? '未找到可翻译的文字，请使用可选中文字的 PDF' : hint
  const Icon = busy && !available ? Loader2 : Languages
  return <button className="ghost small reader-translate" aria-label={label} title={label + ' · ' + tip}
    aria-pressed={shown && available} disabled={!loaded || (!available && (busy || !ready || done))}
    onClick={available ? job.toggle : job.run}>
    <Icon size={16} /><span>{label}</span>
  </button>
}

export function TranslationStatus({ job, ready }) {
  const { available, shown, done, skipped, progress, temporary, busy, stopping, error } = job
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    setHidden(false)
    if (done && available && shown && !temporary && !skipped) {
      const timer = setTimeout(() => setHidden(true), 4500)
      return () => clearTimeout(timer)
    }
  }, [done, shown, busy, error, temporary])
  if (hidden || (!busy && !error && !shown)) return null
  let text
  if (busy) text = stopping ? '本批完成后暂停' : 'Miraleaf AI 正在翻译'
  else if (error) text = error
  else if (!done) text = '翻译已暂停'
  else if (!available) text = '未找到可翻译的文字，请使用带文字层的 PDF'
  else text = [skipped ? `${skipped} 页无可译文字，已保留原样` : '', temporary ? '' : '译文已保存在本机', '选中译文可查看原句'].filter(Boolean).join(' · ')
  return <div className="translation-status" role={error ? 'alert' : 'status'}>
    <span>{text}{!done && ' · ' + progress + ' 页'}{temporary && ' · 无法保存到本机，译文仅本次可用'}</span>
    {busy ? <button className="small ghost" onClick={job.pause} disabled={stopping}><Pause size={13}/>暂停</button> : <>
      {!done && <button className="small ghost" onClick={job.run} disabled={!ready} title={ready ? hint : 'Miraleaf AI 暂不可用'}>{error ? '重试' : '继续翻译'}</button>}
      <button className="small ghost" aria-label="关闭翻译提示" onClick={() => setHidden(true)}><X size={14}/></button>
    </>}
  </div>
}

function TranslatedBlock({ block }) {
  const ref = useRef(null)
  const { left, top, width, height, size, lines, centered, before = 0, after = 0, original, dark } = block
  const prose = lines > 1 && !centered && !dark && width >= 14 * size && /\p{Script=Han}/u.test(block.answers.join(''))
  const bullet = prose && /^[•▪–-]\s/.test(block.answers[0])
  // 长网址会将上一行的几个汉字拉得很开，此类段落沿左边界自然换行。
  const align = centered ? 'center' : prose && block.answers.some(s => /https?:\/\/\S{12}/.test(s)) ? 'start' : undefined
  useLayoutEffect(() => {
    const box = ref.current, frame = box.parentElement
    const limit = frame.getBoundingClientRect().height
    const preferred = size * (original ? 1 : size < 7 ? 1.09 : 1.03)
    const leading = Math.min(height / lines / preferred, 1.4)
    function fits(value) {
      box.style.fontSize = value + 'px'
      return box.getBoundingClientRect().height <= limit + .2 && box.scrollWidth <= box.clientWidth + 1
    }
    // 先恢复字号、行距和原坐标。只给确实放不下的短标签借用两侧间隙。
    frame.style.left = left + 'px'
    frame.style.width = width + 'px'
    box.style.width = ''
    box.style.transform = ''
    box.style.letterSpacing = ''
    if (prose && fitParagraph(box, preferred, height, limit)) return
    for (const spacing of [1.55, 1.4, 1.25, leading]) {
      if (spacing < leading) continue
      box.style.lineHeight = spacing
      if (fits(preferred)) return
    }
    if (lines === 1 && !original && before + after > 0) {
      box.style.whiteSpace = 'nowrap'
      const needed = Math.max(0, box.scrollWidth + .5 - width)
      box.style.whiteSpace = ''
      const extra = Math.min(needed, before + after)
      const shift = Math.min(before, Math.max(extra - after, centered || width < 2 * size ? extra / 2 : 0))
      frame.style.left = left - shift + 'px'
      frame.style.width = width + extra + 'px'
      if (fits(preferred)) return
    }
    // 略收字宽比大幅缩小字号更清晰。极长内容仍须完整显示，不省略、不截断。
    const minimum = size * .9
    if (!fits(minimum)) {
      box.style.width = '115%'
      box.style.transform = 'scaleX(' + 1 / 1.15 + ')'
    }
    let lo = size * .1, hi = preferred
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2
      if (fits(mid)) lo = mid
      else hi = mid
    }
    box.style.fontSize = lo + 'px'
  }, [block, prose])
  return <div className={'translated-block' + (prose ? ' translated-prose' : '') + (bullet ? ' translated-list' : '')}
    style={{ left, top, width, height, textAlign: align,
      color: original ? 'transparent' : dark ? '#fff' : undefined, fontWeight: size >= 13 || dark || block.heading ? 650 : 400 }}>
    <div ref={ref} data-start={block.start}>
      {block.sentences.map((source, i) => {
        const answer = block.answers[i]
        const lead = i === 0 && block.lead
        const space = i === 1 && block.lead === block.answers[0] ||
          i > 0 && /[a-zA-Z0-9,;:]$/.test(block.answers[i - 1]) && /^[a-zA-Z0-9]/.test(answer)
        return <span data-original={source} key={i} data-start={block.starts[i]}>
          {lead ? <><b>{lead}</b>{answer.slice(lead.length)}</> : space ? ' ' + answer : answer}
        </span>
      })}
    </div>
  </div>
}

export function TranslationLayer({ record, page }) {
  const background = useRef(null)
  const blocks = useMemo(() => translationLayout(record), [record])
  const [layout, setLayout] = useState()
  useEffect(() => drawBackdrop(page, blocks, background.current, setLayout), [page, blocks])
  return <div className="translation-layer" lang="zh-CN">
    <div className="translation-background" ref={background} aria-hidden="true" />
    {layout?.map((block, i) => <TranslatedBlock key={i} block={block} />)}
    {layout === null && <span className="translation-status" role="alert">本页译文排版失败，已保留原文</span>}
  </div>
}

// 选到半句时显示完整原句。按 DOM 阅读顺序取所有相交句子，兼容反向、跨段和跨页选择。
export function selectionOriginal(root, range) {
  const paragraphs = []
  let last, from
  for (const span of root.querySelectorAll('.translated-block [data-original]')) {
    if (!range.intersectsNode(span)) continue
    // 行内小标题和正文可位于不同的文字节点。仅边界接触、未选到文字的句子应排除。
    if (span.contains(range.startContainer) || span.contains(range.endContainer)) {
      const part = range.cloneRange()
      if (!span.contains(range.startContainer)) part.setStart(span, 0)
      if (!span.contains(range.endContainer)) part.setEnd(span, span.childNodes.length)
      if (!part.toString().trim()) continue
    }
    from ??= Number(span.dataset.start)
    if (span.parentNode !== last) paragraphs.push([])
    paragraphs.at(-1).push(span.dataset.original)
    last = span.parentNode
  }
  if (paragraphs.length) return { quote: paragraphs.map(parts => parts.join(' ')).join('\n'), from }
}

export function OriginalSelection({ container, scale }) {
  const [popup, setPopup] = useState(null)
  const card = useRef(null)
  useEffect(() => {
    const root = container.current
    let frame, dragging = false
    function refresh() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const selection = getSelection()
        if (dragging || card.current?.contains(selection.anchorNode)) return
        if (!selection.rangeCount || selection.isCollapsed || !root.contains(selection.anchorNode)) return setPopup(null)
        const range = selection.getRangeAt(0)
        const text = selectionOriginal(root, range)?.quote
        if (!text) return setPopup(null)
        const bounds = root.getBoundingClientRect()
        const rects = [...range.getClientRects()].filter(r => r.width && r.bottom > bounds.top && r.top < bounds.bottom)
        if (!rects.length) return setPopup(null)
        const end = rects.at(-1)
        // 几个字的表头只需一张小卡片，尽量不挡住相邻列。
        const width = Math.min(480, bounds.width - 20, Math.max(132, text.length * 9 + 32))
        const left = Math.max(bounds.left + 10, Math.min(end.left, bounds.right - width - 10))
        const below = bounds.bottom - end.bottom - 16
        const above = rects[0].top - bounds.top - 16
        const up = below < 105 && above > below
        // 表格或图例本身字号很小，按屏幕上实际显示的字高判断，选中时一并放大中文。
        const start = range.startContainer
        const element = start.nodeType === Node.TEXT_NODE ? start.parentElement : start
        const compact = parseFloat(getComputedStyle(element).fontSize) * scale < 14
        const translation = compact && text.length <= 180 ? selection.toString().trim() : ''
        setPopup({ text, translation, style: { left, width, maxHeight: Math.min(240, Math.max(86, up ? above : below)),
          top: up ? Math.max(bounds.top + 94, rects[0].top - 8) : Math.min(bounds.bottom - 94, end.bottom + 8), transform: up ? 'translateY(-100%)' : undefined } })
      })
    }
    function down(event) {
      if (card.current?.contains(event.target)) return
      dragging = true
      setPopup(null)
    }
    function up() { dragging = false; refresh() }
    function escape(event) {
      if (event.key === 'Escape' && card.current) { setPopup(null); getSelection().removeAllRanges() }
    }
    const events = [[document, 'pointerdown', down], [document, 'pointerup', up], [document, 'pointercancel', up],
      [document, 'selectionchange', refresh], [document, 'keydown', escape], [root, 'scroll', refresh], [window, 'resize', refresh]]
    for (const [node, type, fn] of events) node.addEventListener(type, fn)
    refresh()
    return () => {
      cancelAnimationFrame(frame)
      for (const [node, type, fn] of events) node.removeEventListener(type, fn)
    }
  }, [container, scale])
  return popup && createPortal(<aside className="selection-original" ref={card} style={popup.style} aria-label="选文原文">
    {popup.translation && <div className="selection-translation">{popup.translation}</div>}
    <strong>原文</strong><div>{popup.text}</div>
  </aside>, document.body)
}
