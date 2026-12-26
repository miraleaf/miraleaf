import { usage } from '../usage.js'
import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Code2, ExternalLink, FileText, Globe2, Loader2 } from 'lucide-react'
import { Feedback } from '../components/Feedback.jsx'
import { useI18n } from '../i18n.js'
import { PdfReader } from './Reader.jsx'
import { documentLinks, editions } from '@shared/subscription-editions.js'
import { sourceNames } from '@shared/subscription-sources.js'

export { editions }

export function Editions({ article, mode, select }) {
  const { t } = useI18n()
  const links = editions(article)
  return <div className="flow-editions">
    {[[Globe2,'source',t('subOriginal')],[FileText,'pdf','PDF'],[Code2,'html','HTML']].map(([Icon,key,title]) =>
      links[key] && <button className="ghost small" key={key} aria-pressed={mode ? key===mode : undefined}
        onClick={()=>select(key)}><Icon size={15}/>{title}</button>)}
  </div>
}

// 只转移排版、数学与本篇插图。原始页面不进入应用 DOM，不保留脚本、表单、外部导航或事件。
export function readingHtml(html,url) {
  const inert=document.implementation.createHTMLDocument('')
  const template = inert.createElement('template')
  const start=html.search(/<article[\s>]/i)
  const end=html.toLowerCase().lastIndexOf('</article>')
  if (start<0 || end<=start) throw Error('No article')
  template.innerHTML = html.slice(start,end+10)
  const pmc = new URL(url).pathname.match(/^\/articles\/PMC(\d{1,9})\/$/)?.[1]
  const root = template.content.querySelector('article')
  if (!root) throw Error('No article')
  const permitted = new Set(('article section header footer aside nav h1 h2 h3 h4 h5 h6 p div span a sup sub em i b strong u code pre kbd s small abbr cite time mark blockquote br hr ul ol li dl dt dd figure figcaption img table caption thead tbody tfoot tr td th colgroup col '+
    'math mrow mi mn mo mtext mspace mfrac msqrt mroot mstyle msub msup msubsup mover munder munderover mmultiscripts mprescripts none mfenced mtable mtr mtd merror mpadded menclose mphantom semantics').split(' '))
  const clean = node => {
    if (node.nodeType===3) return inert.createTextNode(node.textContent)
    if (!permitted.has(node.localName)) return null
    const math = node.namespaceURI==='http://www.w3.org/1998/Math/MathML'
    const out = math ? inert.createElementNS(node.namespaceURI,node.localName) : inert.createElement(node.localName)
    if (node.classList.contains('ltx_pubnotes') || node.classList.contains('ltx_author_notes')) out.className='credits'
    if (node.classList.contains('ltx_pubnote')) out.className='credit'
    if (node.classList.contains('ltx_title_abstract')) out.className='abstract-title'
    for (const key of ['id','alt','title','rowspan','colspan','display','mathvariant','stretchy','linethickness']) {
      if (node.hasAttribute(key)) out.setAttribute(key,node.getAttribute(key))
    }
    if (node.localName==='a' && node.getAttribute('href')?.startsWith('#')) out.setAttribute('href',node.getAttribute('href'))
    if (node.localName==='img') {
      try {
        const path=node.getAttribute('src')
        if(!path) return null
        // LaTeXML 通常提供「编号v版本/文件名」，少数页面直接使用文件名。
        const relative=new URL(path,url)
        const src=relative.href.startsWith(url+'/') ? relative : new URL(path,url+'/')
        if (pmc) {
          if (relative.origin!=='https://cdn.ncbi.nlm.nih.gov' || !relative.pathname.startsWith('/pmc/blobs/') ||
              !relative.pathname.split('/').includes(pmc)) return null
        } else if (!src.href.startsWith(url+'/')) return null
        out.loading='lazy'
        out.referrerPolicy='no-referrer'
        out.src=pmc ? relative.href : src.href
      } catch { return null }
    }
    for (const child of node.childNodes) {
      const element = clean(child)
      if (element) out.append(element)
    }
    return out
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https://arxiv.org https://cdn.ncbi.nlm.nih.gov">
    <style>body{padding:24px clamp(16px,4vw,68px);max-width:870px;margin:auto;font:18px/1.7 Georgia,serif;color:#192635;overflow-wrap:anywhere}
    h1,h2,h3,h4{line-height:1.28;text-wrap:balance}h1{font-size:1.8em}p{margin:.8em 0}a{color:#404fc5}
    .credits{display:block;font:14px/1.55 Georgia,serif;color:#637085;text-wrap:pretty;margin:10px 0}.credit{display:block}
    .abstract-title{font-size:1.15em;margin:26px 0 4px}
    img{max-width:100%;height:auto}figure{margin:24px auto;text-align:center}figcaption,table,aside{font-size:.88em;text-align:left}
    table,pre,math[display=block]{display:block;overflow:auto;margin:1em auto}td,th{padding:4px 8px}pre{white-space:pre-wrap}nav{display:none}</style></head>
    <body>${clean(root).outerHTML}</body></html>`
}

function FullText({article,mode,select}) {
  const { t } = useI18n()
  const [data,setData] = useState(null)
  const [failed,setFailed] = useState(false)
  const [attempt,retry] = useState(0)
  const [local,setLocal]=useState('')
  const url = editions(article)[mode]
  const path = '/api/subscriptions/'+article.feed+'/articles/'+article.id+'/document/'+mode
  useEffect(()=>{
    const started = performance.now()
    const stop = new AbortController()
    async function load() {
      setFailed(false)
      setData(null)
      setLocal('')
      const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(50000)])
      if (!documentLinks(article)[mode]) throw Error()
      const r=await fetch(path,{signal})
      if (!r.ok || Number(r.headers.get("content-length"))>48*1024*1024) throw Error()
      const value = mode==='html' ? readingHtml(await r.text(),url) : {data:new Uint8Array(await r.arrayBuffer())}
      if (!stop.signal.aborted) {
        if (mode==='html') usage('reading.html','ok',performance.now()-started)
        setData(value)
      }
    }
    load().catch(()=>{ if (!stop.signal.aborted) { usage(mode==='html'?'reading.html':'reading.pdf','download',performance.now()-started); setFailed(true) } })
    return ()=>stop.abort()
  },[path,mode,url,attempt,article.item.ids?.arxiv,article.version])
  if (failed) return <div className="flow-message" role="status">
    <p>{t('subNoFormat').replace('{format}',mode.toUpperCase())}</p>
    <Feedback area="reading" diagnostic="failed"/>
    {documentLinks(article)[mode] && <button onClick={()=>{usage('reading.retry','start');retry(v=>v+1)}}>{t('uxRetry')}</button>}
    <button onClick={()=>select(mode==='html'?'pdf':'source')}>{mode==='html'?'PDF':t('subOriginal')}</button>
    {mode==='pdf' && <label className="flow-local">{t('subChoosePdf')}
      <input type="file" accept="application/pdf" onChange={async e=>{
        const file=e.target.files[0]
        if(!file) return
        try { setData({data:new Uint8Array(await file.arrayBuffer())}); setLocal(file.name); setFailed(false) } catch {setFailed(true)}
      }}/>
    </label>}
    <a onClick={()=>usage('reading.original','start')} href={url} rel="noreferrer" target="_blank">{t('subOutside')}</a>
  </div>
  if (!data) return <div className="flow-message" role="status"><Loader2 size={18} className="spin"/>{t('uxLoading')}</div>
  return mode==='html' ? <iframe title="HTML" sandbox="" referrerPolicy="no-referrer" className="flow-html" srcDoc={data}/> :
    <>{local && <small className="flow-file ellipsis">{t('subLocalFile')} · {local}</small>}
      <PdfReader source={data} annotations={[]} canEdit={false} onFailure={()=>setFailed(true)}/></>
}

export function PaperCredits({article,select}) {
  const {t}=useI18n()
  const {item,institutions,institutionSource}=article
  const format=['pdf','html'].includes(institutionSource) && editions(article)[institutionSource] && institutionSource
  return <>
    <p><strong>{t('subInstitutions')}</strong>　{institutions?.length ? institutions.join(' · ') : t('subNoInstitution')}
      {format && <>　<button className="link" onClick={()=>select(format)}>{format.toUpperCase()}</button></>}
    </p>
    {item.authors?.length>0 && <p><strong>{t('subPaperAuthors')}</strong>　{item.authors.join(', ')}</p>}
  </>
}

export function DocumentPane({article, mode, select, back, move, first, last, actions, dates, details}) {
  const { t }=useI18n()
  const url=editions(article)[mode]
  return <section className="flow-document" aria-label={t('subReadingPane')}>
    <div className="flow-doc-bar">
      <button className="ghost small flow-back" onClick={back}><ArrowLeft size={16}/>{t('subBack')}</button>
      <Editions article={article} mode={mode} select={select}/>
      <div className="grow"/>
      <button className="ghost small flow-step" disabled={first} onClick={()=>move(-1)} aria-label={t('subPrev')}><ChevronLeft size={17}/></button>
      <button className="ghost small flow-step" disabled={last} onClick={()=>move(1)} aria-label={t('subNextPaper')}><ChevronRight size={17}/></button>
      {url && <a onClick={()=>usage('reading.original','start')} href={url} target="_blank" rel="noreferrer" title={t('subOutside')} aria-label={t('subOutside')}><ExternalLink size={16}/></a>}
    </div>
    <div className="flow-doc-meta"><span className="ellipsis">{article.item.title}</span>{actions}</div>
    {mode==='source' ? <div className="flow-source" key={article.id}>
      <div><strong>{sourceNames[article.source] || article.source}</strong>　{article.item.ids?.arxiv || article.item.ids?.doi}</div>
      <h2>{article.item.title}</h2>
      <PaperCredits article={article} select={select}/>
      {dates}
      {article.item.venue && <p>{article.item.venue}</p>}
      {article.item.abstract && <><h3>{t('subAbstract')}</h3><p>{article.item.abstract}</p></>}
      {details}
    </div> : <FullText key={article.id+mode} article={article} mode={mode} select={select}/>}
  </section>
}
