import { useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Download, FileText, Printer, X } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { Modal } from '../Modal.jsx'
import { isMinutes, toggleMinuteTask } from '../../../../shared/minutes.js'
import { minutesMarkup } from '../../../../shared/minutes-page.js'
import '../../../../shared/minutes.css'
import './minutes-reader.css'

// 同一个原稿可能有多个相同的句子，以时间和编辑区行号回溯，永远不去查找别的文献或录音。
function recordPosition(text, seconds) {
  const rows = [...text.matchAll(/^\s*\[((?:\d+:)?\d{1,2}:[0-5]\d)(?:\.\d+ --> [\d:.]+)?\]/gm)]
  return rows.findIndex(m=>m[1].split(':').reduce((a,b)=>a*60+Number(b),0)===seconds)
}

export function MinutesReader({title,content,source='',onChange,onClose,apply,download}) {
  const {lang,t}=useI18n()
  const [mode,setMode]=useState('view')
  const [position,setPosition]=useState(-1)
  const readOnlyDraft=!onChange
  const page=useRef(null)
  const html=useMemo(()=>minutesMarkup(content,{title,language:lang,source:!!source,readOnly:readOnlyDraft}),[content,title,lang,source,readOnlyDraft])
  const rows=useMemo(()=>source.split(/\r?\n/),[source])
  const label=t('captureMeeting')
  const activate=event=>{
    const link=event.target.closest('a')
    if (!link) return
    event.preventDefault()
    const href=link.getAttribute('href') || ''
    if (href.startsWith('#minute-row-')) {
      page.current.querySelector(href)?.scrollIntoView({block:'start'})
      return
    }
    const match=href.match(/^miraleaf-minute:\/\/(task|seek|source)\/(\d+)$/)
    if (!match) return
    const [,action,id]=match
    if (action==='task') {
      onChange?.(toggleMinuteTask(content,Number(id)))
      requestAnimationFrame(()=>page.current?.querySelector('#minute-row-'+id+' .mn-check')?.focus({preventScroll:true}))
    } else if (source) {
      const index=action==='seek'?recordPosition(source,Number(id)):-1
      const number=index<0?-1:rows.map((r,i)=>/^\s*\[[\d:.]+(?: --> [\d:.]+)?\]/.test(r)?i:-1).filter(n=>n>=0)[index]
      setPosition(number)
      setMode('source')
      requestAnimationFrame(()=>page.current?.querySelector('mark')?.scrollIntoView({block:'center'}))
    }
  }
  const print=()=>{
    // 打印独立副本，避免把文献库、原文和对话框控件带入 PDF。
    const copy=page.current.querySelector('article').cloneNode(true)
    copy.classList.add('mn-print')
    copy.querySelectorAll('a').forEach(a=>a.removeAttribute('href'))
    document.body.append(copy)
    try { window.print() } finally { copy.remove() }
  }
  return createPortal(<Modal label={label} onClose={onClose}>
    <div className="modal minutes-reader">
      <div className="minutes-tools">
        <div className="segmented">
          {['view',...(readOnlyDraft?[]:['edit']),...(source?['source']:[])].map(m=>
            <button key={m} type="button" aria-pressed={mode===m} className={mode===m?'on':''} onClick={()=>setMode(m)}>
              {m==='view'?label:m==='edit'?t('captureEdit'):t('captureOriginal')}
            </button>)}
        </div>
        <span className="grow"/>
        {mode==='view' && <button type="button" onClick={print} title={t('capturePrint')} aria-label={t('capturePrint')}><Printer size={15}/>PDF</button>}
        <button type="button" className="icon ghost" aria-label={t('uxClose')} onClick={onClose}><X size={18}/></button>
      </div>
      <div className="minutes-body" ref={page}>
        <div hidden={mode!=='view'} onClick={activate} onKeyDown={e=>{if(e.key===' ' && e.target.matches('.mn-check')) e.target.click()}}
          dangerouslySetInnerHTML={{__html:html}}/>
        {mode==='edit' && <textarea aria-label={t('captureCheck')} spellCheck={false} value={content} onChange={e=>onChange(e.target.value)}/>}
        {mode==='source' && <div className="minutes-record">{rows.map((line,i)=><p key={i}>{i===position?<mark>{line}</mark>:line}</p>)}</div>}
      </div>
      <div className="minutes-tools">
        <button type="button" onClick={download} disabled={!content.trim()}><Download size={15}/> .md</button>
        <span className="grow"/>
        {apply && <button type="button" className="primary" disabled={!content.trim() || content.length>20000} onClick={()=>apply(content)}>
          <Check size={15}/>{source?t('captureApply'):t('captureUse')}
        </button>}
      </div>
    </div>
  </Modal>,document.body)
}

export function downloadDraft(content, tex=false) {
  const url = URL.createObjectURL(new Blob([content], {type:'text/plain;charset=utf-8'}))
  const a = document.createElement('a')
  a.href = url
  a.download = tex ? 'capture.tex' : 'notes.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// 识别已同步的纪要，直接打开阅读页，避免把整理过的稿件再次摘要。
export function SavedMinutes({title,source,apply}) {
  const {t}=useI18n()
  const [draft,setDraft]=useState(null)
  if (!isMinutes(source)) return null
  return <>
    <button type="button" className="minutes-open" onClick={()=>setDraft(source)}><FileText size={16}/>{t('captureRead')}</button>
    {draft!==null && <MinutesReader title={title} content={draft} onChange={apply && setDraft} onClose={()=>setDraft(null)}
      apply={apply && (value=>{apply(value);setDraft(null)})} download={()=>downloadDraft(draft)}/>}
  </>
}
