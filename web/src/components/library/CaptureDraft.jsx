import { useState } from 'react'
import { MinutesReader, downloadDraft } from './MinutesReader.jsx'
import { Download, FileText } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { documentDraft, meetingDraft } from '../../../../shared/capture-processing.js'

// 与 iOS 共用生成器。保留原笔记，只有用户选择采用后才修改编辑区。
export function CaptureDraft({ source, title, apply }) {
  const { t, lang } = useI18n()
  const [draft, setDraft] = useState(null)
  const [reading,setReading] = useState(false)
  const create = mode => {
    if (draft?.mode===mode && draft.source===source && mode==='meeting') { setReading(true); return }
    const tex = mode === 'tex'
    const content = tex
      ? (source.includes('\\begin{document}') ? source : documentDraft([{lines:source.split(/\r?\n/).map(text=>({text}))}]).source)
      : meetingDraft(source,mode,lang)
    setDraft({source,content,tex,mode})
    setReading(mode==='meeting')
  }
  const download = () => downloadDraft(draft.content,draft.tex)
  return <details className="capture-draft small">
    <summary><FileText size={14}/>{t('capturePrepare')}</summary>
    <div className="row gap-s wrap">
      <button type="button" className="small" onClick={()=>create('meeting')}>{t('captureMeeting')}</button>
      <button type="button" className="small" onClick={()=>create('lecture')}>{t('captureLecture')}</button>
      <button type="button" className="small" onClick={()=>create('tex')}>LaTeX</button>
    </div>
    {draft?.mode==='meeting' && source===draft.source && reading && <MinutesReader
      title={title} content={draft.content} source={source} onChange={content=>setDraft({...draft,content})}
      onClose={()=>setReading(false)} apply={apply && (value=>{apply(value);setDraft(null);setReading(false)})} download={download}/>}
    {draft && source === draft.source && !reading && <>
      <label>{t('captureCheck')}<textarea rows={10} value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
      <div className="row gap-s wrap">
        <button type="button" className="small" onClick={download} disabled={!draft.content.trim()}><Download size={14}/>{draft.tex?'.tex':'.md'}</button>
        {apply && <button type="button" className="small" disabled={!draft.content.trim() || draft.content.length>20000}
          onClick={()=>{ apply(draft.content); setDraft(null) }}>{t('captureApply')}</button>}
      </div>
    </>}
  </details>
}
