import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Copy, Download, ExternalLink, Link2, QrCode, Rss, Share2, X } from 'lucide-react'
import { get, post, del } from '../api.js'
import { LanguageSwitch } from '../components/LanguageSwitch.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../navigation.js'
import { Login } from './Login.jsx'
import { Modal } from '../components/Modal.jsx'
import { localizedPath, showActivity } from '@shared/public-pages.js'
import { sourceNames } from '@shared/subscription-sources.js'
import './subscription-sharing.css'

function timing(plan,t) {
  const day=plan.weekday===-2?t('subWorkLabel'):plan.weekday===-1?t('subDaily'):t('subWeek').split(',')[plan.weekday]
  return day+' '+plan.time+' · '+plan.timeZone
}

const sources=plan=>plan.sources.map(s=>sourceNames[s]||s)
const path=token=>'/api/shared/subscriptions/'+token

// 海报的标题和论文名也可能含链接。小红书的草稿、画布和复制操作独立于其他渠道。
const publicText = text => text.replace(/[．。｡](?=[a-z]{2,}\b)/gi,'.').replace(/(?:[a-z]+:\/\/|www\.)[^\s，。！？、」]+|[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.[a-z]{2,}\b(?:\/[^\s，。！？、」]*)?/gi,'').trim()

function Photo({content,format,qrOnly,canvas,url,ready,redFooter}) {
  const {t,lang}=useI18n()
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let live=true
    ready(false)
    setFailed(false)
    import('./subscription-poster.js').then(({poster,qrData})=>{
      if(!live)return
      if(qrOnly) qrData(canvas.current,url)
      else poster(canvas.current,{format,url,redFooter,plan:{...content.plan,
        name:redFooter?publicText(content.plan.name):content.plan.name,
        sources:sources(content.plan).map(s=>redFooter?publicText(s):s)},
        schedule:timing(content.plan,t),papers:redFooter?content.papers.map(p=>({...p,title:publicText(p.title)})):content.papers,t})
      ready(true)
    }).catch(()=>{if(live)setFailed(true)})
    return ()=>{live=false}
  },[content,format,qrOnly,url,lang,redFooter])
  if(failed)return <p role="alert">{t('subSharePosterError')}</p>
  return <canvas ref={canvas} className={qrOnly?'ss-qr':undefined} aria-label={t(qrOnly?'subShareQr':'subSharePoster')}/>
}

function SocialLink({name,base,params}) {
  return <a className="button" target="_blank" rel="noreferrer" href={base+'?'+new URLSearchParams(params)}>
    {name}<ExternalLink size={12}/>
  </a>
}

function ShareOptions({info,content,disable,busy}) {
  const {t,lang}=useI18n()
  const {plan,papers}=content
  const url=location.origin+localizedPath('/s/'+info.token,lang)
  const schedule=timing(plan,t)
  const short=t('subShareIntro').replace('{name}',plan.name)
  const redFooter=t('subRedFooter')
  const makePost=(red=false)=>[short,schedule+' · '+sources(plan).join(' / '),
    ...(papers.length?['',t('subShareRecent'),...papers.map((p,i)=>(i+1)+'. '+p.title)]:[]),'',red?redFooter:url,
    ...(red?[lang==='zh'?'#科研 #论文阅读 #Miraleaf':'#Research #Papers #Miraleaf']:[])].join('\n')
  const [general,setGeneral]=useState()
  const [redDraft,setRedDraft]=useState()
  const [format,setFormat]=useState('tall')
  const [channel,setChannel]=useState('')
  const red=channel==='red'
  const message=red?(redDraft??publicText(makePost(true))):(general??makePost())
  const blocked=red && publicText(message.normalize('NFKC'))!==message.normalize('NFKC').trim()
  const [copied,setCopied]=useState('')
  const [error,setError]=useState('')
  const [confirm,setConfirm]=useState(false)
  const [ready,setReady]=useState(false)
  const canvas=useRef(null)
  const link=useRef(null)
  const box=useRef(null)
  const timer=useRef(null)
  useEffect(()=>()=>clearTimeout(timer.current),[])
  const copy=async(what,ref)=>{
    try{
      await navigator.clipboard.writeText(ref.current.value)
      clearTimeout(timer.current)
      setCopied(what)
      setError('')
      timer.current=setTimeout(()=>setCopied(''),2200)
    }catch{
      ref.current.select()
      setError(t('subShareCopyError'))
    }
  }
  const download=()=>{
    if(!ready||!canvas.current)return
    canvas.current.toBlob(file=>{
      if(!file)return setError(t('subSharePosterError'))
      const a=document.createElement('a')
      a.href=URL.createObjectURL(file)
      a.download='Miraleaf-'+plan.name.replace(/[^\p{L}\p{N}-]+/gu,'-')+'-'+(channel==='qr'?'qr':red?'xiaohongshu-'+format:format)+'.png'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    },'image/png')
  }
  return <div className="ss-layout">
    <section className="ss-media">
      <div className="ss-preview"><Photo key={channel} redFooter={red?redFooter:null} ready={setReady} canvas={canvas} content={content} url={url} format={format} qrOnly={channel==='qr'}/></div>
      {channel==='qr'?<p>{t('subShareScan')}</p>:<div className="ss-formats">
        {[['tall','subShareTall'],['square','subShareSquare'],['wide','subShareWide']].map(([k,name])=>
          <button className="small ghost" key={k} aria-pressed={k===format} onClick={()=>setFormat(k)}>{t(name)}</button>)}
      </div>}
      <button onClick={download} className="primary" disabled={!ready}><Download size={15}/>{t(channel==='qr'?'subShareSaveQR':'subSharePoster')}</button>
    </section>
    <section className="ss-controls">
      <div className="row between"><b>{t('subShareFollowers').replace('{n}',info.followers)}</b>
        <a href={url} target="_blank" rel="noreferrer">{t('subShareView')} <ExternalLink size={13}/></a></div>
      {!red && <div className="ss-link">
        <input ref={link} readOnly value={url} aria-label={t('subShareCopyLink')} onClick={e=>e.target.select()}/>
        <button onClick={()=>copy('link',link)}>{copied==='link'?<Check size={15}/>:<Link2 size={15}/>}{t(copied==='link'?'subShareDone':'subShareCopyLink')}</button>
      </div>}
      <strong>{t('subShareSocial')}</strong>
      <div className="ss-social">
        <SocialLink name="X" base="https://twitter.com/intent/tweet" params={{text:short,url}}/>
        <SocialLink name="LinkedIn" base="https://www.linkedin.com/sharing/share-offsite/" params={{url}}/>
        <SocialLink name="Telegram" base="https://t.me/share/url" params={{text:short,url}}/>
        <button className="ss-wechat" aria-pressed={channel==='qr'} onClick={()=>{setReady(false);setCopied('');setChannel(channel==='qr'?'':'qr')}}><QrCode size={15}/>{t('subShareQr')}</button>
        <button className="ss-red" aria-pressed={channel==='red'} onClick={()=>{
          setFormat('tall')
          setReady(false);setCopied('')
          setChannel(channel==='red'?'':'red')
        }}>{t('subShareRed')}</button>
        <SocialLink name={t('subShareWeibo')} base="https://service.weibo.com/share/share.php" params={{title:short,url}}/>
        {navigator.share && <button className="ss-native" onClick={()=>navigator.share({title:plan.name,text:short,url}).catch(e=>{if(e.name!=='AbortError')setError(e.message)})}>
          <Share2 size={14}/>{t('subShareNative')}</button>}
      </div>
      {channel==='red' && <small>{t('subShareRedHelp')}</small>}
      <label>{t('subSharePost')}<textarea rows={5} ref={box} value={message} onChange={e=>(red?setRedDraft:setGeneral)(e.target.value)}/></label>
      {blocked && <small role="alert">{t('subRedNoLink')}</small>}
      <button className="small ss-copy" onClick={()=>copy('post',box)} disabled={!message.trim()||blocked}>
        {copied==='post'?<Check size={15}/>:<Copy size={15}/>}{t(copied==='post'?'subShareDone':'subShareCopyPost')}</button>
      {error && <small role="alert">{error}</small>}
      <div className="ss-revoke">
        {plan.query && <small>{t('subShareTermsLabel')} · {plan.query}</small>}
        {confirm?<><p>{t('subShareStop')}</p>
          <button disabled={busy} onClick={()=>setConfirm(false)}>{t('cancel')}</button>
          <button className="ss-danger" disabled={busy} onClick={disable}>{t('subShareStopYes')}</button>
        </>:<button className="link ss-danger" onClick={()=>setConfirm(true)}>{t('subShareEnd')}</button>}
      </div>
    </section>
  </div>
}

function ShareFeed({feed}) {
  const {t}=useI18n()
  const [info,setInfo]=useState(null)
  const [terms,setTerms]=useState(false)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [attempt,retry]=useState(0)
  const api='/api/subscriptions/'+feed.id+'/share'
  const plan=feed.config
  useEffect(()=>{
    let live=true
    setError('')
    get(api).then(async data=>{
      const content=data.active?await get(path(data.token)):null
      if(live)setInfo({...data,content})
    }).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[api,attempt])
  async function update(enabled){
    setBusy(true);setError('')
    try{
      if(enabled)await post(api,{confirm:true,includeQuery:terms})
      else await del(api)
      setInfo(null);setTerms(false);retry(v=>v+1)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <>
    {error && <div className="error-box" role="alert">{error} <button onClick={()=>retry(v=>v+1)}>{t('uxRetry')}</button></div>}
    {!info ? !error && <div className="ss-status">{t('uxLoading')}</div> : info.active ?
      <ShareOptions key={info.token} info={info} busy={busy} content={info.content} disable={()=>update(false)}/> :
      <section className="ss-consent">
        <h3>{t('subShareLive')}</h3>
        <div className="ss-sample"><Rss size={20}/><div><strong>{plan.name}</strong>
          <div>{timing(plan,t)} · {t('subShareUpTo').replace('{n}',plan.limit)}</div>
          <div>{sources(plan).join(' · ')}</div></div></div>
        <p>{t('subShareScope')}</p><small>{t('subSharePrivate')}</small>
        <label><input type="checkbox" checked={terms} onChange={e=>setTerms(e.target.checked)}/>{t('subShareTerms')}</label>
        {terms && <blockquote>{plan.query}</blockquote>}
        <button className="primary" disabled={busy} onClick={()=>update(true)}><Link2 size={16}/>{t('subShareCreate')}</button>
      </section>}
  </>
}

export function SubscriptionShare({feeds,initial,close}){
  const {t}=useI18n()
  const available=feeds.filter(f=>!f.following)
  const [chosen,choose]=useState(initial || available[0]?.id)
  const feed=available.find(f=>f.id===chosen)
  return <Modal label={t('subShareTitle')} onClose={close}>
    <div className="modal ss-dialog">
      <header><Share2 size={19}/><h2>{t('subShareTitle')}</h2>
        {available.length>1 && <select aria-label={t('subShareTopic')} value={chosen} onChange={e=>choose(e.target.value)}>
          {available.map(f=><option key={f.id} value={f.id}>{f.config.name}</option>)}
        </select>}
        <button className="ghost small" onClick={close} aria-label={t('uxClose')}><X size={19}/></button>
      </header>
      {feed?<ShareFeed key={chosen} feed={feed}/>:<p>{t('subShareMissing')}</p>}
    </div>
  </Modal>
}

export function SharedSubscription({token,join,me,visitor,config,onSignedIn,activity=false,initialData=null}) {
  const {lang,t}=useI18n()
  const otherLanguage = activity && token && !showActivity(lang)
  const [data,setData]=useState(initialData)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [gone,setGone]=useState(!token)
  const [signingIn,setSigningIn]=useState(false)
  const active=useRef(false)
  const pending=useRef(false)
  useEffect(()=>{
    active.current=true
    return ()=>{active.current=false}
  },[])
  useEffect(()=>{
    if(activity) document.title=config.siteName+' · '+t('subActivity')+(data?' · '+data.plan.name:'')
  },[activity,data,config.siteName,t])
  const [attempt,retry]=useState(0)
  useEffect(()=>{
    let live=true
    setError('')
    if(!token || otherLanguage)return
    get(path(token)+(activity?'?activity=1':'')).then(result=>{if(live)setData(result)}).catch(e=>{
      if(!live)return
      if(e.status===404)setGone(true)
      else setError(e.message)
    })
    return ()=>{live=false}
  },[token,attempt,activity,otherLanguage])
  async function subscribe(){
    setBusy(true);setError('')
    try{
      const {id}=await post(path(token)+'/follow',activity?{confirm:true,activity:true}:{confirm:true})
      if(active.current) navigate('/subscriptions?feed='+id)
    }catch(e){if(e.status===404)setGone(true);else setError(e.message)}
    finally{setBusy(false)}
  }
  function follow(){
    if(me)return subscribe()
    if(activity){pending.current=true;setSigningIn(true);return}
    navigate(localizedPath('/s/'+token+'/join',lang))
  }
  // 只有主动点击“登录并订阅”且在当前表单成功登录时才续办。刷新或直接打开页面不会订阅。
  if(signingIn && !me && !gone) return <Login visitor={visitor} config={config} onSignedIn={async()=>{
    await onSignedIn()
    if(active.current && pending.current && /^\/activities\/?$/.test(location.pathname)) await subscribe()
  }}>
    <div className="ss-intent">{t('subActivityIntent').replace('{name}',data.plan.name)}
      <button className="link" type="button" onClick={()=>{pending.current=false;setSigningIn(false)}}>{t('subActivityBack')}</button>
    </div>
  </Login>
  if(join && !me && !gone) return <Login visitor={visitor} config={config} onSignedIn={onSignedIn}/>
  const plan=data?.plan
  const name=(!activity && data?.officialTitle?.[lang]) || plan?.name
  const nameParts=activity && plan?.name.split(' · ')
  const callToAction=activity?(me?'subActivitySubscribe':'subActivityJoin'):(me?'subShareFollow':'subShareGuest')
  return <div className={activity?'ss-page ss-activity':'ss-page'}>
    <header><a className="brand-row" href={localizedPath('/',lang)}><span className="brand-mark"/><span className="brand-name serif">Miraleaf</span></a>
      <LanguageSwitch className={activity ? 'button ghost' : 'ghost'} href={activity ? localizedPath('/activities', lang==='zh'?'en':'zh') : undefined} />
      {me && <a href="/subscriptions">{t('subShareReturn')}</a>}</header>
    <main>
      {error && <p className="error-box" role="alert">{error} <button onClick={()=>retry(v=>v+1)}>{t('uxRetry')}</button></p>}
      {otherLanguage ? <div className="ss-status"><h1>{t('subActivity')}</h1><p>This activity is available in Chinese.</p><LanguageSwitch href="/activities?lang=zh" label="View in Chinese" /></div>
        : gone?<div className="ss-status">{t(activity?'subActivityClosed':'subShareMissing')}</div>: !plan? !error && <div className="ss-status">{t('uxLoading')}</div>:<>
        <section className="ss-cover">
          <strong><Rss size={16}/>{activity && t('subActivity')+'　/　'}{t('subShareTag')}</strong>
          <h1>{nameParts?.length===2?<>{nameParts[0]}<span>{nameParts[1]}</span></>:name}</h1>
          {activity?<p className="ss-schedule">
            {data.openingCount>0 && <><b>{t('subActivityOpening').replace('{n}',data.openingCount)}</b><br/></>}
            {timing(plan,t).replace(' · Asia/Shanghai',lang==='zh'?'（北京时间）':' · UTC+8')}
            <br/>{sources(plan).join(' / ')}　·　{t('subShareUpTo').replace('{n}',plan.limit)}
          </p>:<>
            <div>{sources(plan).join('　·　')}</div>
            <p>{t('subShareLocal')}　{timing(plan,t)}　·　{t('subShareUpTo').replace('{n}',plan.limit)}</p>
          </>}
          <button onClick={follow} disabled={busy}>{t(busy?'uxLoading':callToAction)}<ArrowRight size={17}/></button>
          <small>{t(activity?'subActivityReason':'subShareReason')}</small>
        </section>
        {plan.query && <div className="ss-plan"><span>{t('subShareTermsLabel')} · {plan.query}</span>
          {me && <button onClick={()=>navigate('/subscriptions?copy='+token)}>{t('subShareCloning')}</button>}</div>}
        <h2>{t('subShareRecent')}</h2>
        {!data.papers.length && <p>{t('subShareEmpty')}</p>}
        {data.papers.map((paper,i)=><article key={i}>
          <span>{'0'+(i+1)}</span>
          <div><small>{sourceNames[paper.source]||paper.source}　·　{paper.date||t('subDateUnknown')}</small>
            <h3>{paper.url?<a href={paper.url} target="_blank" rel="noreferrer">{paper.title} <ExternalLink size={14}/></a>:paper.title}</h3>
            {paper.institutions?.length>0 && <div className="ss-institutions" title={paper.institutions.join(' · ')}>
              {paper.institutions.slice(0,2).join(' · ')}{paper.institutions.length>2?' +'+(paper.institutions.length-2):''}
            </div>}
          </div>
          <strong>{paper.score}<small> / 100</small></strong>
        </article>)}
      </>}
    </main>
  </div>
}
