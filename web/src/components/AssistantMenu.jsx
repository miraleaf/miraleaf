import {useEffect, useRef, useState} from 'react'
import {ArrowDown,ArrowUp,Check,GripVertical,KeyRound,Minus,Plus,SlidersHorizontal,X} from 'lucide-react'
import {apiClients,writingClients,defaultAssistants,moveAssistant} from '@shared/writing-cli.js'
import {useI18n} from '../i18n.js'
import {Modal} from './Modal.jsx'

export function assistantLabel(name,lang,short=false) {
  if (!name) return lang==='zh' ? (short?'项目':'项目 Agent') : (short?'Project':'Project agent')
  const labels=lang==='zh' ? {'qwen-api':'通义千问',doubao:'豆包',glm:'智谱 GLM',hunyuan:'腾讯混元'} : {}
  if (short && ['claude','gemini'].includes(name)) return name==='claude'?'Claude':'Gemini'
  return labels[name] || writingClients[name]
}

function AssistantMenu({cli,close,title}) {
  const {lang}=useI18n()
  const L=(zh,en)=>lang==='zh'?zh:en
  const [items,setItems]=useState(cli.items)
  const [dragged,drag]=useState(null)
  const [target,hover]=useState(null)
  function destination(event) {
    const el=document.elementFromPoint(event.clientX,event.clientY)?.closest('.assistant-shown .assistant-item')
    return el ? items.indexOf(el.dataset.assistant) : -1
  }
  const [error,setError]=useState(false)
  const [saving,setSaving]=useState(false)
  const disabled=saving||cli.picking||cli.busy
  const extras=['',...cli.supported].filter(key=>!items.includes(key))
  function control(label,icon,click,unavailable=false) {
    return <button type="button" className="ghost tiny" disabled={disabled||unavailable} title={label} aria-label={label} onClick={click}>{icon}</button>
  }
  function row(key,index) {
    const name=assistantLabel(key,lang)
    const api=Object.hasOwn(apiClients,key)
    const found=cli.available?.includes(key)
    const badge=!key ? L('项目对话与任务','Project chat and assignments') : api
      ? (found ? L('API · 已配置','API · Configured') : L('API · 需密钥','API · Key required'))
      : (found ? L('CLI · 已安装','CLI · Installed') : L('CLI · 未检测到','CLI · Not detected'))
    const move=to=>setItems(moveAssistant(items,index,to))
    const visible=index>=0
    return <div key={key} data-assistant={key} className={'assistant-item'+(dragged===key?' moving':'')+(target===index && visible?' move-target':'')}>
      {visible && <span className="drag-assistant"
        onPointerDown={event=>{
          if(disabled || event.button!==0) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag(key)
        }}
        onPointerMove={event=>{
          if (event.currentTarget.hasPointerCapture(event.pointerId)) hover(destination(event))
        }}
        onPointerUp={event=>{
          if (event.currentTarget.hasPointerCapture(event.pointerId) && !disabled) move(destination(event))
          hover(null);drag(null)
        }}
        onLostPointerCapture={()=>{hover(null);drag(null)}} title={L('拖动排序','Drag to reorder')}><GripVertical size={16}/></span>}
      <div className="grow"><strong>{name}</strong><div className="muted small">{badge}</div></div>
      {api && control(L('配置 ','Configure ')+name,<KeyRound size={14}/>,()=>cli.configure(key))}
      {visible ? <>
        {control(L('上移 ','Move up ')+name,<ArrowUp size={14}/>,()=>move(index-1),index===0)}
        {control(L('下移 ','Move down ')+name,<ArrowDown size={14}/>,()=>move(index+1),index===items.length-1)}
        {control(L('移除 ','Remove ')+name,<Minus size={15}/>,()=>setItems(items.filter(id=>id!==key)),items.length===1)}
      </> : control(L('添加 ','Add ')+name,<Plus size={16}/>,()=>setItems([...items,key]))}
    </div>
  }
  async function save() {
    setSaving(true)
    try { await cli.arrange(items);close() }
    catch { setError(true); setSaving(false) }
  }
  return <Modal label={title} onClose={()=>{if(!disabled) close()}}>
    <div className="modal assistant-menu">
      <div className="row gap"><SlidersHorizontal size={16}/><strong className="grow">{title}</strong>
        {control(L('关闭','Close'),<X size={15}/>,close)}</div>
      <div className="small muted">{L('拖动或用箭头排序。移除后结束当前授权，保留草稿和密钥。','Drag or use arrows to reorder. Removing a shortcut ends chat access and keeps drafts, keys and installed apps.')}</div>
      <div className="assistant-list">
        <h4>{L('侧边栏','Sidebar')} · {items.length}</h4>
        <div className="assistant-shown">{items.map(row)}</div>
        {extras.length>0 && <><h4>{L('可添加的助手','Available assistants')}</h4>
          <div className="assistant-extras">{extras.map(key=>row(key,-1))}</div></>}
      </div>
      {(error || cli.error==='settings') && <div className="error-box small">{L('无法保存，请检查本机设置后重试。','Unable to save. Check desktop settings and retry.')}</div>}
      <div className="row gap">
        <button type="button" className="ghost small" disabled={disabled} onClick={()=>setItems(defaultAssistants)}>{L('恢复默认','Reset layout')}</button>
        <span className="grow"/>
        <button type="button" className="small" disabled={disabled} onClick={close}>{L('取消','Cancel')}</button>
        <button type="button" className="small primary" disabled={disabled} onClick={save}><Check size={14}/>{L('完成','Done')}</button>
      </div>
    </div>
  </Modal>
}

export function WritingSelector({cli}) {
  const {lang}=useI18n()
  const [open,setOpen]=useState(false)
  const selected=useRef(null)
  const title=lang==='zh'?'管理助手':'Manage assistants'
  useEffect(()=>{ selected.current?.scrollIntoView({block:'nearest',inline:'nearest'}) },[cli.name,cli.items])
  return <>
    <div className="writing-selector" role="group" aria-label={lang==='zh'?'写作助手':'Writing assistant'}>
      <div className="assistant-tabs">
        {cli.items.map(key=><button key={key} ref={key===cli.name?selected:null} type="button" className="ghost" data-provider={key} aria-pressed={key===cli.name}
          title={assistantLabel(key,lang)} disabled={cli.busy||cli.picking}
          onClick={()=>{if(key!==cli.name)cli.choose(key)}}>{assistantLabel(key,lang,true)}</button>)}
      </div>
      <button className="ghost assistant-adjust" type="button" aria-label={title} title={title}
        disabled={cli.busy||cli.picking} onClick={()=>{cli.detect();setOpen(true)}}><SlidersHorizontal size={15}/></button>
    </div>
    {open && <AssistantMenu title={title} cli={cli} close={()=>setOpen(false)}/>}
  </>
}
