import { usage } from '../usage.js'
import { AiReply } from '../components/AiReply.jsx'
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDownWideNarrow, Mail, MailOpen, BookOpen, BookmarkPlus, Check, ChevronDown, ChevronRight, Clock3, ExternalLink, History, Image, Loader2, MessageCircle, Pause, Play, Plus, RefreshCw, Rss, Search, Send, Share2, SlidersHorizontal, Star, Trash2, WifiOff, X, ZoomIn, ZoomOut } from 'lucide-react'
import { api, del, get, post, put, watchAccount } from '../api.js'
import { localizedPath, subscriptionDirectoryPath } from '@shared/public-pages.js'
import { Feedback } from '../components/Feedback.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { followIdentity } from '../desktop.js'
import { Header } from './Dashboard.jsx'
import { Modal } from '../components/Modal.jsx'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { inboxDefaults, inboxPath, inboxSearchLimit, inboxSorts, inboxViews, readBatches } from '@shared/subscription-inbox.js'
import { articleChange, articlePresentation, articleScore, canConfirm, planRequest, savePlanRequest } from '@shared/subscription-client.js'
import { arxivSchedule, nextRun, subscriptionDraft } from '@shared/discovery.js'
import { beforeBatch, deviceZone, stamp as zonedStamp, suggestedTime } from '@shared/subscription-time.js'
import { sourceNames, sourceSites } from '@shared/subscription-sources.js'
import { approxTokens, quotaShare, subscriptionCost, moduleEnabled, moduleKeys, checkKeys, publicSubscriptionCharge } from '@shared/subscription-cost.js'
import { SubscriptionShare } from './SubscriptionShare.jsx'
import { PaperCredits, DocumentPane, Editions, editions } from './SubscriptionDocument.jsx'
import './subscriptions.css'
import './subscription-flow.css'

const base = '/api/subscriptions'
const networkFailure = e => e instanceof TypeError && /failed to fetch|networkerror|load failed|network request failed/i.test(e.message)
const zones = Intl.supportedValuesOf?.('timeZone') ?? ['America/New_York','America/Los_Angeles','Asia/Shanghai','Asia/Tokyo','Europe/London','Europe/Paris']
const label = source => sourceNames[source] || source
const frequency = (config, t) => config.weekday === -2 ? t('subWorkLabel') : config.weekday === -1 ? t('subDaily') : t('subWeek').split(',')[config.weekday]
function SourceTiming({ form, apply, busy, now, localZone }) {
  const { t } = useI18n()
  const zone = form.timeZone
  const stamp = ms => zonedStamp(ms,zone)
  const next = form.time && nextRun(form,now)
  const { announcement,api } = arxivSchedule(now)
  const covered = next && arxivSchedule(next,true).api
  const suggested = suggestedTime(zone,now)
  return <section className="sub-timing">
    <strong><Clock3 size={15}/>{t('subTiming')} · {zone}</strong>
    {form.sources.includes('arxiv') && <div>
      <a href="https://info.arxiv.org/help/availability.html" target="_blank" rel="noreferrer">arXiv <ExternalLink size={12}/></a>
      <div className="row between">{t('subArxivTime')}<time>{stamp(announcement).slice(5)}</time></div>
      <div className="row between"><a href="https://info.arxiv.org/help/api/user-manual.html" target="_blank" rel="noreferrer">{t('subBatchEstimate')}</a><time>{stamp(api).slice(5)}</time></div>
      {covered && covered !== api && <div className="row between">{t('subBatchAtScan')}<time>{stamp(covered).slice(5)}</time></div>}
      <small>{t('subArxivHint')}</small>
      {next && beforeBatch(next,zone) && <div className="sub-warning">{t('subEarly')}</div>}
      {(form.weekday !== -2 || form.time !== suggested) && <button type="button" className="small" disabled={busy} onClick={() => apply(suggested)}>{t('subUseTime')} {suggested}</button>}
    </div>}
    {form.sources.filter(source => source !== 'arxiv').map(source => <div className="sub-source-note" key={source}>
      <a href={sourceSites[source]} target="_blank" rel="noreferrer">{label(source)} <ExternalLink size={12}/></a>
      <small>{t(source === 'crossref' ? 'subCrossrefHint' : 'subTiming_' + source)}</small>
    </div>)}
    {next && <div className="row between">{t('subNext')}<time>{stamp(next)}</time></div>}
    {next && zone !== localZone && <div className="row between sub-local">{t('subLocalTime')} · {localZone}<time>{zonedStamp(next,localZone)}</time></div>}
  </section>
}

function ResearchScope({research,focus}) {
  const {t} = useI18n()
  return <div className="sub-scope">
    {focus && <p>{focus}</p>}
    {research && <>
      <strong>{t('subResearch')}</strong>
      <p>{research.goal}</p>
      {research.topics.map((topic,index) => <div key={index}>
        <b>{topic.level}{index+1} · {topic.name}</b> {topic.test}
        <small>{topic.terms.join(' · ')}</small>
      </div>)}
      {research.topics.some(t => t.level === 'C') && <p>{t('subWeekly')} · {t('subWeek').split(',')[research.weekly]}</p>}
      {['milestones','priority','exclude','fields','watch','categories'].map((key,i) =>
        research[key]?.length > 0 && <div key={key}><b>{i===5 ? 'arXiv' : t(['subMilestone','subPriorities','subReject','subMetrics','subWatch'][i])}</b> {research[key].join(' · ')}</div>)}
      <small>{t('subDataNotice')}</small>
    </>}
  </div>
}

function Verification({data,zone}) {
  const {t} = useI18n()
  if (!data) return <><small>{t('subLeadGap')}</small><small>{t('subVenueGap')}</small></>
  const {companies,people,venue,checkedAt,failed,disabled=[]} = data
  const source = (url,text) => <a href={url} rel="noreferrer" target="_blank">{text} <ExternalLink size={12}/></a>
  return <div className="sub-checks">
    {companies.map(c=><div key={c.url}>{t('subCompany')} · {source(c.url,c.name)} · {source(c.source,t('subAffiliation'))}
      {!c.work && <small>{t('subBrandOnly')}</small>}</div>)}
    {!disabled.includes('company') && !companies.length && <small>{t('subCompany')} · {t('subUnknown')}</small>}
    {!disabled.includes('people') && !people.some(p=>p.role==='lead') && <small>{t('subProjectLead')} · {t('subUnknown')}</small>}
    {people.map(p=><div key={p.role+p.person}>{t(p.role==='lead' ? 'subProjectLead' : 'subCorresponding')} · {source(p.url,p.person+(p.marker || ''))}
      <small>{p.bio ? <>{t(p.bio.self ? 'subSelfBio' : 'subBio')} · {source(p.bio.url,p.bio.quote)} · {p.bio.name}</> : t('subBioMissing')}</small>
    </div>)}
    {!disabled.includes('venue') && <div>{venue ? <>{t(venue.status==='published' ? 'subProceedings' : 'subAccepted')} · {source(venue.url,venue.name)} {venue.via}</> : t('subVenueGap')}</div>}
    {disabled.length>0 && <small>{t('subOff')} · {disabled.map(k=>t('subCost_'+k)).join(' / ')}</small>}
    {!venue && data.venueSources?.length>0 && <small>{data.venueSources.map(s=><span key={s.url}>{source(s.url,s.name)} </span>)}</small>}
    <small>{data.skipped ? t('subCheckSkipped') : t('subCollected')+' '+zonedStamp(checkedAt,zone)+' '+zone}
      {failed.length>0 && ' · '+t('subCheckFailed')+' '+failed.join(', ')}</small>
  </div>
}

function Cost({config,now,weight,allowance,usage,changeChecks,existing=false,rate=1}) {
  const {lang,t} = useI18n()
  const [reference,setReference] = useState('')
  const [scenario,setScenario] = useState({})
  const unlimited = !Number.isFinite(allowance) || allowance<=0
  const base = unlimited ? Number(reference) : allowance
  const range = (values,format) => [...new Set(values.map(format))].join('–')
  const tokens = n => approxTokens(n,lang)
  const number = values => range(values,tokens)+' token'
  const share = values => base>0 && Number.isFinite(base) ? ' · '+t(unlimited ? 'subReference' : 'subMonthlyQuota')+' '+range(values,n=>quotaShare(n,base)) : ''
  const {first,delta,n,picks,cap,runs,monthly} = subscriptionCost(config,now,weight,scenario)
  const measured = usage && [usage.charged ?? usage.screening+usage.reading]
  const active = config.semantic && config.research
  const estimate = existing ? delta.total : first.total
  const title = usage ? t(usage.charged===undefined ? 'subUsed' : 'subBilled') : t(existing ? 'subDeltaEstimate' : 'subEstimate')
  const price = values => number(values)+share(values)
  const expectedPrice = values => price(rate < 1 ? values.map(cost => publicSubscriptionCharge(cost, rate)) : values)
  const budget = (key,values) => <span key={key}>{range(values,tokens)}</span>
  const row = key => {
    const on = moduleEnabled(config,key)
    const editable = changeChecks && active && checkKeys.includes(key)
    const label = t('subCost_'+key)
    const requests = usage?.checks?.[key]
    return <div className="sub-cost-row" key={key}>
      {editable ? <label><input type="checkbox" checked={on} onChange={e=>changeChecks({...config.checks,[key]:e.target.checked})}/>{label}</label> :
        <span>{label}{typeof requests==='number' && requests>0 && <small> · {requests} {t('subRequests')}</small>}</span>}
      {usage ? <span>{on ? tokens(usage.modules[key] ?? 0) : t('subOff')}</span> :
        on ? <>{budget('first',first.modules[key])}{budget('delta',delta.modules[key])}</> : <span className="sub-off">{t('subOff')}</span>}
    </div>
  }
  if (!usage && !first.total[1]) return <small>{t('subFreeScan')}</small>
  const keys = active ? moduleKeys : ['screening','reading','figure']
  return <details className="sub-cost">
    <summary>{usage?.incomplete ? t('subCostIncomplete') : title+' '+(usage ? price(measured) : expectedPrice(estimate))}
      {!usage && <span className="sub-projection">{t('subAssume').replace('{n}',n).replace('{p}',picks)} · {t('subMonthly')} {runs} {t('subRuns')} · {expectedPrice(monthly)}</span>}
    </summary>
    <div>
      {!usage && <div className="sub-scenario">
        <label>{t('subNewCount')}<input type="number" min="0" max={cap} value={n} onChange={e=>setScenario({...scenario,candidates:+e.target.value})}/></label>
        {config.ai && <label>{t('subPicks')}<input type="number" min="0" max={Math.min(n,config.limit)} value={picks} onChange={e=>setScenario({...scenario,picks:+e.target.value})}/></label>}
      </div>}
      {(rate < 1 || usage?.charged!==undefined) && <small>{t('subBeforeDiscount')}</small>}
      {(!usage || usage.modules) && !usage?.incomplete && <div className={'sub-modules'+(usage ? ' measured' : '')}>
        <div className="sub-cost-row"><span>{t('subBreakdown')}</span>
          {usage ? <span>{t('subMeasured')}</span> : <><span>{t('subInitial')}</span><span>{t('subDelta')}</span></>}</div>
        {keys.map(row)}
        {!usage && <div className="sub-cost-row"><span>{t('subTotal')}</span>{budget('first',first.total)}{budget('delta',delta.total)}</div>}
      </div>}
      {usage && !usage.modules && <div>{t('subScreen')} {tokens(usage.screening)} · {t('subReadingCost')} {tokens(usage.reading)} token</div>}
      {usage?.calls?.length>0 && <small>{usage.calls.map((c,i)=>t('subCost_'+c.phase)+' '+(i+1)+' · '+tokens(c.cost)).join(' / ')} token</small>}
      {!usage && <small>{t('subDeltaEstimate')} {expectedPrice(delta.total)} · {t('subCold')} {expectedPrice(first.total)}</small>}
      {unlimited && <label className="sub-reference">{t('subNoQuota')} <input type="number" min="1" step="any" placeholder="2000000" value={reference} onChange={e=>setReference(e.target.value)}/></label>}
      {active && <small>{t('subAtomicHint')}</small>}
      <small>{t(usage ? 'subMeterHint' : 'subEstimateHint')}</small>
    </div>
  </details>
}

function Audit({article,zone}) {
  const {t} = useI18n()
  const {level,topic,name,milestone,change,facts,repository} = article.audit
  const names = {method:'subMethod',advantage:'subAdvantage',limitation:'subLimits',training:'subTraining',inference:'subInference',release:'subRelease'}
  const fieldName = field => Object.hasOwn(names,field) ? t(names[field]) : field
  return <details className="sub-audit">
    <summary>{t('subReviewAudit')} · {level}{topic} {name}</summary>
    <Verification data={article.verification} zone={zone}/>
    <div>{t('subMilestone')} · {milestone}</div>
    {change && <div>{t('subChanges')} · {change}</div>}
    {facts.map(({field,quote},i) => <div key={i}><b>{fieldName(field)}</b> · {quote}</div>)}
    {article.audit.gaps?.length > 0 && <small>{t('subEvidenceGap')} · {article.audit.gaps.map(fieldName).join(' / ')}</small>}
    {repository && <div><a target="_blank" rel="noreferrer" href={repository.url}>GitHub <ExternalLink size={12}/></a>
      {repository.failed ? t('subUnknown') : ' · ★ '+(repository.stars ?? '—')+' · '+(repository.forks ?? '—')+' forks · '+(repository.license || t('subUnknown'))}
      <small>{t('subCollected')} {zonedStamp(repository.checkedAt,zone)} {zone}</small></div>}
  </details>
}

function ResearchLog({summary,zone}) {
  const {t} = useI18n()
  const stats = summary.screening
  const inc = summary.incremental
  return <div className="sub-audit">
    {summary.scanDate && <div>{t('subScanDate')} · {summary.scanDate} · {summary.config.timeZone}</div>}
    {summary.searches?.length>0 && <div>{t('subTopicGroups')} · {summary.searches.length} / {summary.groupCount}
      {summary.searches.map((terms,i)=><small key={i}>{terms.join(' · ')}</small>)}</div>}
    {summary.listings?.map(check => <div key={check.category}>
      <a target="_blank" rel="noreferrer" href={check.url}>{check.category}</a> · {t('subCheck_'+check.status)} {check.date}
      <small>{t('subExpectedDate')} {check.expected} · {t('subCollected')} {zonedStamp(check.checkedAt,zone)} {zone}</small>
    </div>)}
    {inc && <div className="sub-delta-log">{['added','updates','cacheHits','minor','baseline','queued'].map(k=><span key={k}>{t('subInc_'+k)} {inc[k]}</span>)}</div>}
    {stats && <>
      <div>{t('subPool')} {stats.unique} · {t('subSkipped')} {stats.rejected} · {Object.entries(stats.levels || {}).map(([level,n])=>level+' '+n).join(' / ')}</div>
      <small>{t('subWindowCount')} · {stats.windows.map(w=>w.from+' ('+w.count+')').join(' → ')}</small>
      {!inc?.active && stats.unique<(summary.config.candidateLimit ?? 60) && <small>{t('subTooFew')}</small>}
      {summary.reviewed>0 && stats.shortfall>0 && <small>{t('subQuotaGap')}</small>}
    </>}
  </div>
}

function Editor({ initial, hasAi, allowance, weight, publicTokenRate, onClose, onSave, localZone, now, inline = false, onDraft }) {
  const { t, lang } = useI18n()
  const [form,setForm] = useState({...initial.config,lang})
  const initialVisibility = initial.config.visibility==='public' ? 'public' : initial.publishing ? 'link' : 'private'
  const [visibility,setVisibility] = useState(initialVisibility)
  const visibilityId = useId()
  const rate = visibility==='public' ? publicTokenRate : 1
  const [message,setMessage] = useState(initial.message || '')
  const [turns,setTurns] = useState([])
  const [busy,setBusy] = useState('')
  const [error,setError] = useState('')
  const [advanced,setAdvanced] = useState(false)
  const pending = !!(message || turns.length || advanced)
  useLayoutEffect(() => { onDraft?.(pending) }, [pending,onDraft])
  const [filters,setFilters] = useState(!!(form.must || form.prefer))
  const prompt = useRef(null)
  const body = useRef(null)
  const last = turns.at(-1)
  const plan = !!(initial.shared || initial.id || turns.some(turn => !turn.question))
  const title = t(initial.id ? 'subEdit' : 'subNew')
  const valid = plan && !busy && canConfirm(form, { message, question:last?.question, hasAi, existingSemantic:initial.id && initial.config.semantic })
  const set = (key,value) => setForm(old => ({...old,[key]:value}))
  const action = async (name,run) => {
    setError('')
    setBusy(name)
    try { await run() } catch (e) { setError(networkFailure(e) ? t('subNetworkError') : e.message) } finally { setBusy('') }
  }
  const adjust = () => action('adjust',async () => {
    const {draft,mode,reply,question} = await post(base+'/adjust',planRequest(form,message,turns))
    setTurns(old => [...old,{message,mode,reply:question || reply || t(old.length ? 'subPlanRevised' : 'subPlanBuilt'),question,previous:form}])
    if (draft.must || draft.prefer) setFilters(true)
    setAdvanced(false)
    setForm(draft)
    setMessage('')
  })
  useLayoutEffect(() => {
    if (!body.current || busy) return
    const latest = body.current.querySelector('.sub-dialogue:last-of-type')
    body.current.scrollTop = latest ? latest.offsetTop : 0
    if (turns.length) prompt.current?.focus({preventScroll:true})
  },[turns,busy])
  const undo = () => {
    setForm(last.previous)
    setTurns(turns.slice(0,-1))
    setError('')
    setAdvanced(false)
  }
  const next = form.time && nextRun(form,now)
  const composer = <div className="sub-compose">
    <textarea ref={prompt} autoFocus={!inline} rows={plan ? 1 : 2} aria-label={t('subAsk')} maxLength={40000}
      placeholder={t(plan || last ? 'subReviseHint' : 'subOneLine')} value={message} disabled={!!busy} onChange={e => setMessage(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && message.trim() && !busy) { e.preventDefault(); adjust() } }} />
    <button className="primary" disabled={!message.trim() || !!busy} onClick={adjust}>
      {busy === 'adjust' ? <Loader2 size={15} className="spin"/> : <Send size={15}/>}{t(busy === 'adjust' ? 'subPlanning' : plan || last ? 'send' : 'subMakePlan')}
    </button>
  </div>
  const content = <div className={(inline ? '' : 'modal ') + 'sub-editor sub-planner' + (last || plan ? ' has-plan' : '')}>
    {!inline && <div className="row between"><h3 className="serif">{title}</h3>
      <button className="ghost tiny" disabled={!!busy} onClick={onClose} aria-label={t('uxClose')}><X size={18}/></button></div>}
    {initial.publishing && visibility!=='private' && <div className="notice-box" role="status">{t('subShareEdit')}</div>}
    {!last && !plan && <div className="sub-invite">
      <span><Rss size={22}/></span>
      <h1>{t('subPlanTitle')}</h1>
      <p>{t(hasAi ? 'subPlanIntro' : 'subPlanIntroLocal')}</p>
    </div>}
    {(last || plan) && <div ref={body} className="sub-editor-body">
      <div className="sub-turns" aria-live="polite">
        {turns.map((turn,i) => <section className="sub-dialogue" key={i}>
          <div>{turn.message}</div>
          <section className="sub-answer"><MessageCircle size={15}/><b>{turn.mode === 'ai' ? 'Agent' : t('subLocalLabel')}</b>
            {turn.mode === 'ai' ? <AiReply>{turn.reply}</AiReply> : turn.reply}
          </section>
        </section>)}
      </div>
      {last?.question && <button className="link small" onClick={undo} disabled={!!busy}>{t('subUndoDraft')}</button>}
      {plan && !last?.question && <section className="sub-plan-card">
        <header><span><Clock3 size={15}/>{t('subPlan')}</span><small>{t(form.external ? 'subExternal' : form.semantic ? 'subSemantic' : 'subLiteral')}</small></header>
        <h2>{form.name}</h2>
        <dl>
          <dt>{t('subSchedule')}</dt><dd><strong>{frequency(form,t)} {form.time}</strong> · {form.timeZone} · {t('subCap').replace('{n}',form.limit)}</dd>
          {form.mode==='auto' && form.firstLimit && <><dt>{t('subOpening')}</dt><dd>{t('subOpeningPlan').replace('{m}',form.months).replace('{n}',form.firstLimit)}</dd></>}
          {form.mode==='auto' && form.doubleWindow && <><dt>{t('subStrategy')}</dt><dd>{t('subWindows').replace('{d}',form.days).replace('{m}',form.months)}</dd></>}
          <dt>{t('subSources')}</dt><dd className="sub-connectors">{form.sources.map(id => <span key={id}>{label(id)}</span>)}</dd>
          <dt>{t('subNext')}</dt><dd>{next ? zonedStamp(next,form.timeZone) : t('subPaused')}</dd>
        </dl>
        <fieldset className="sub-visibility" disabled={!!busy}>
          <legend>{t('subVisibility')}</legend>
          <div>{[['private','subPrivate'],['public','subPublic'],...(initialVisibility==='link' ? [['link','subUnlisted']] : [])].map(([value,key])=>
            <label key={value}><input type="radio" name={visibilityId} checked={visibility===value} onChange={()=>setVisibility(value)}/>{t(key)}</label>)}</div>
          <small>{t(visibility==='public' ? 'subPublicScope' : visibility==='link' ? 'subShareScope' : 'subPrivateScope')}</small>
          {rate < 1 && <small className="sub-public-discount" role="status">{t('subPublicDiscount').replace('{percent}',Math.round((1-rate)*100))}</small>}
          {visibility==='private' && initial.publishing && <small>{t('subShareStop')}</small>}
        </fieldset>
        <Cost config={form} now={now} weight={weight} allowance={allowance} rate={rate} existing={!!initial.latest} changeChecks={checks=>set('checks',checks)}/>
        {form.semantic && <small>{t(hasAi ? 'subAgentNote' : 'subMissingModel')}</small>}
        {form.sources.includes('arxiv') && next && beforeBatch(next,form.timeZone) && <small className="sub-warning">{t('subEarly')}</small>}
        <details className="sub-adjust" open={advanced} onToggle={e => setAdvanced(e.currentTarget.open)}>
          <summary>{t('subPlanDetails')}</summary>
          <ResearchScope research={form.semantic && form.research} focus={form.focus}/>
        <form className="sub-columns" id="sub-settings" onKeyDown={e => {
          if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault()
        }} onSubmit={e => {
          e.preventDefault()
          if (valid) action('save', () => onSave({...form,visibility:initial.id && visibility===initialVisibility ? undefined : visibility}))
        }}>
          <fieldset disabled={!!busy}>
            <div className="sub-grid">
              <label>{t('subName')}<input required maxLength={80} value={form.name} onChange={e => set('name',e.target.value)} /></label>
              <label>{t('subExclude')}<input maxLength={300} value={form.exclude} onChange={e => set('exclude',e.target.value)} /></label>
            </div>
            <label>{t('subQuery')}<input required maxLength={300} value={form.query} placeholder="tactile sensing, visuotactile" onChange={e => set('query',e.target.value)} /></label>
            <small>{t('subTermsHint')}</small>
            <details className="sub-extra" open={filters} onToggle={e => setFilters(e.currentTarget.open)}>
              <summary>{t('subExtraFilters')} · {t('subMust')} / {t('subPrefer')}</summary>
              <div className="sub-grid">
                {['must','prefer'].map(k => <label key={k}>{t(k === 'must' ? 'subMust' : 'subPrefer')}
                  <input maxLength={300} value={form[k] || ''} onChange={e => set(k,e.target.value)}/>
                </label>)}
              </div>
              <small>{t('subFilterHelp')}</small>
            </details>
            <section className="sub-policy">
              <div className="sub-grid">
                <label className={form.mode === 'recent' ? 'sub-full' : ''}>{t('subStrategy')}<select value={form.mode} onChange={e => set('mode',e.target.value)}>
                  <option value="auto">{t('subAdaptive')}</option><option value="recent">{t('subFreshOnly')}</option>
                </select></label>
                {form.mode === 'auto' && <label>{t('subMonthCount')}<input type="number" min={1} max={12} required value={form.months || ''} onChange={e => set('months',+e.target.value)}/></label>}
                {form.mode === 'auto' && <label>{t('subOpening')}<input type="number" min={1} max={60} placeholder={String(form.limit)} value={form.firstLimit ?? ''} onChange={e=>set('firstLimit',e.target.value ? +e.target.value : undefined)}/></label>}
                {['days','limit'].map(k => <label key={k}>{t(k === 'limit' ? 'subLimit' : 'subDays')}<input type="number" required min={1} max={k === 'limit' ? 20 : 90} value={form[k] || ''} onChange={e => set(k,+e.target.value)} /></label>)}
              </div>
              {form.mode === 'auto' && form.months < 6 && <label className="sub-check"><input type="checkbox" checked={form.extend} onChange={e => set('extend',e.target.checked)}/>{t('subExtend')}</label>}
              {form.mode==='auto' && <label className="sub-check"><input type="checkbox" checked={!!form.doubleWindow} onChange={e=>set('doubleWindow',e.target.checked)}/>{t('subDouble')}</label>}
              <small>{form.mode==='auto' && form.doubleWindow ? t('subWindows').replace('{d}',form.days).replace('{m}',form.months) : t(form.mode === 'auto' ? 'subStrategyHint' : 'subStrictHint')}</small>
              <label className="sub-check"><input type="checkbox" checked={!!form.surveyFirst} onChange={e=>set('surveyFirst',e.target.checked)}/>{t('subSurveyFirst')}</label>
              <label className="sub-check"><input type="checkbox" checked={!!form.external} onChange={e=>setForm(f=>({...f,external:e.target.checked,semantic:false,ai:false}))}/>{t('subExternal')}</label>
              {form.external && <small>{t('subExternalHint')}</small>}
            </section>
            {!form.external && (hasAi || form.semantic) && <label className="sub-check"><input type="checkbox" checked={!!form.semantic} onChange={e => set('semantic',e.target.checked)}/>{t('subSemantic')}</label>}
            {form.semantic && form.research && <label>{t('subCandidateLimit')}<select value={form.candidateLimit ?? 60} onChange={e=>set('candidateLimit',+e.target.value)}>
              {[15,30,60].map(n=><option key={n} value={n}>{n}</option>)}
            </select></label>}
            {!form.external && (hasAi || initial.config.ai) && <label className="sub-check"><input type="checkbox" checked={form.ai} onChange={e => set('ai',e.target.checked)} />{t('subAi')}</label>}
            {!form.external && <small>{t(hasAi ? 'subAiCost' : 'subNoAI')}</small>}
            {hasAi && (form.ai || form.semantic) && <label>{t('subFocus')}<textarea rows={3} maxLength={2000} value={form.focus} onChange={e => set('focus',e.target.value)} /></label>}
          </fieldset>
          <fieldset disabled={!!busy}>
            <div className="sub-sources" role="group" aria-label={t('subSources')}>
              {Object.keys(sourceNames).map(source => <label className="sub-check" key={source}>
                <input type="checkbox" checked={form.sources.includes(source)} onChange={e => set('sources', e.target.checked ? [...form.sources, source] : form.sources.filter(s => s !== source))} />{label(source)}
              </label>)}
            </div>
            <div className="sub-zone">
              <label>{t('subZone')}<select value={form.timeZone} aria-label={t('subZone')} onChange={e => set('timeZone',e.target.value)}>
                {[...new Set([localZone,'UTC',...zones,form.timeZone])].map(zone =>
                  <option key={zone} value={zone}>{zone}{zone === localZone ? ' · ' + t('subLocalTime') : ''}</option>)}
              </select></label>
              {form.timeZone !== localZone && <button type="button" className="small" onClick={() => set('timeZone',localZone)}>{t('subUseLocal')}</button>}
              <small>{t('subZoneHint')}</small>
            </div>
            <div className="sub-grid">
              <label>{t('subSchedule')}<select value={form.weekday} onChange={e => set('weekday', +e.target.value)}>
                <option value={-2}>{t('subWeekdays')}</option>
                <option value={-1}>{t('subDaily')}</option>{t('subWeek').split(',').map((v,i) => <option key={i} value={i}>{v}</option>)}
              </select></label>
              <label>{t('subAt')}<input required type="time" value={form.time} onChange={e => set('time', e.target.value)} /></label>
            </div>
            <SourceTiming form={form} busy={!!busy} now={now} localZone={localZone} apply={time => setForm(old => ({...old,time,weekday:-2}))}/>
          </fieldset>
        </form>
        </details>
        <div className="row sub-actions">
          {last && <button className="link small" disabled={!!busy} onClick={undo}>{t('subUndoDraft')}</button>}
          <small>{t(initial.id ? 'subEditNotice' : 'subConfirmNotice')}</small>
          <button className="primary" form="sub-settings" disabled={!valid}>
            {t(busy === 'save' ? 'uxSaving' : initial.id ? 'subConfirmEdit' : 'subConfirm')}<Check size={15}/>
          </button>
        </div>
      </section>}
    </div>}
    {error && <div role="alert" className="error-box">{error}</div>}
    <div className="sub-chat">
      {composer}
      <div className="sub-chat-foot"><small>{t(hasAi ? 'subChatAI' : 'subLocal')}</small>
        {inline && turns.length > 0 ? <button className="link tiny" disabled={!!busy} onClick={onClose}>{t('subRestart')}</button> :
          <small><Clock3 size={12}/>{form.timeZone}</small>}
      </div>
    </div>
  </div>
  return inline ? <main className="sub-start">{content}</main> :
    <Modal label={title} onClose={() => !busy && onClose()}>{content}</Modal>
}

function PaperFigure({ article, feed, onFigure, openSource }) {
  const { t } = useI18n()
  const {figure,item} = article
  const [failed,setFailed] = useState(false)
  const [loading,setLoading] = useState(false)
  const [open,setOpen] = useState(false)
  const [zoom,setZoom] = useState(false)
  const {canFind} = articlePresentation(article)
  const path = base + '/' + feed + '/articles/' + article.id + '/figure'
  async function load() {
    setLoading(true)
    try {
      const next = await post(path)
      if (next || !figure) onFigure(next)
      setFailed(false)
    } catch { setFailed(true) }
    finally { setLoading(false) }
  }
  const placeholder=useRef(null)
  // 旧简报在首次打开时补图，不重跑订阅，也不改变已读状态。
  useEffect(()=>{
    if (!canFind || article.figureChecked || !placeholder.current) return
    const observer=new IntersectionObserver(([entry])=>{
      if (entry.isIntersecting) {observer.disconnect();load()}
    },{rootMargin:'320px'})
    observer.observe(placeholder.current)
    return ()=>observer.disconnect()
  },[path,canFind,article.figureChecked])
  if (!figure || failed) {
    const url = figure?.source || item.pdfUrl || item.url
    return <div ref={placeholder} className="sub-figure-note" role="status">
      {loading ? <><Loader2 size={14} className="spin"/>{t('subFigureLoading')}</> : <>
        <Image size={14}/>{t(failed ? 'subImageFail' : 'subFigureMissing')}
        {canFind && <button className="link small" onClick={load}>{t('uxRetry')}</button>}
        {url && <button className="link small" onClick={openSource}>{t('subOriginal')}</button>}
      </>}
    </div>
  }
  return <figure className="sub-figure">
    <button className="sub-figure-view" aria-label={t('subEnlarge')} aria-haspopup="dialog" onClick={()=>{usage('subscription.figure'); setOpen(true); setZoom(false)}}>
      <img loading="lazy" src={figure.image} alt={figure.caption} referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>
    </button>
    {open && <Modal label={t('subFigure')} onClose={()=>setOpen(false)}>
      <div className="modal sub-figure-modal">
        <div className="sub-figure-tools">
          <strong className="ellipsis">{item.title}</strong>
          {figure.source && <a href={figure.source} target="_blank" rel="noreferrer" aria-label={t('subFigureSource')}
            title={t('subFigureSource')}><ExternalLink size={16}/></a>}
          <button className="ghost small" aria-label={t(zoom?'subFit':'subActualSize')} title={t(zoom?'subFit':'subActualSize')} onClick={()=>setZoom(!zoom)}>
            {zoom ? <ZoomOut size={18}/> : <ZoomIn size={18}/>}</button>
          <button className="ghost small" aria-label={t('uxClose')} onClick={()=>setOpen(false)}><X size={18}/></button>
        </div>
        <div className={'sub-figure-scroll'+(zoom?' zoom':'')}>
          <img src={figure.image} referrerPolicy="no-referrer" alt={figure.caption} onClick={()=>setZoom(!zoom)}/>
        </div>
      </div>
    </Modal>}
  </figure>
}

function Published({ article }) {
  const { t } = useI18n()
  const date = article.item.date
  return date ? <time dateTime={date} title={t(article.version ? 'subFirst' : 'subDate')}>{date}</time> :
    <time>{t('subDateUnknown')}</time>
}

function Score({ article }) {
  const { t, lang } = useI18n()
  const { score } = article
  const { screened, profile, rules, metrics } = articleScore(article)
  return <div className="flow-score">
    <div className="flow-points"><strong>{score}</strong><span>/ 100</span><small>{t(screened?'subScreenScore':'subScore')}</small></div>
    {metrics.map(({name,value,limit}) => <div className="sub-metric" key={name.en}>
      {name[lang]}<div><span style={{width: 100 * (value ?? 0) / limit + '%'}} /></div><b>{value ?? '—'}/{limit}</b>
    </div>)}
    <details className="sub-rules"><summary title={t(profile)}>{t('subCriteria')}</summary><p>{t(rules)}</p></details>
  </div>
}

function Dates({article,zone}) {
  const {t}=useI18n()
  const {version,updated,updatedAt,indexedAt,source,recordDate}=article
  return <div className="sub-dates">
    {t(version ? 'subFirst' : 'subDate')} <Published article={article}/>{version && ' UTC'}
    {version>1 && ' · v'+version+' '+updated}
    {updatedAt && <> · {t('subArticleTime')} {zonedStamp(updatedAt,zone)} {zone}</>}
    {indexedAt && <> · {t(source==='datacite'?'subRegistered':'subIndexTime')} {zonedStamp(indexedAt,zone)} {zone}</>}
    {recordDate && !indexedAt && <> · {t('subRecord_'+source)} {recordDate}</>}
  </div>
}

function Actions({article, mark, busy, collections, dest, setDest}) {
  const {t}=useI18n()
  const {starred,saved,collection}=article
  const star=t(starred?'subPinned':'subStar')
  const readLabel = t(article.seen ? 'subMarkUnread' : 'subMarkRead')
  return <div className="flow-save">
    <button className="ghost small sub-read" title={readLabel} aria-label={readLabel} disabled={busy}
      onClick={()=>mark(article,{seen:!article.seen})}>{article.seen ? <MailOpen size={16}/> : <Mail size={16}/>}</button>
    <button className="ghost small sub-star" aria-pressed={starred} title={star} aria-label={star} disabled={busy}
      onClick={()=>mark(article,{starred:!starred})}><Star size={16} fill={starred?'currentColor':'none'}/></button>
    {saved ? <button className="small flow-saved" onClick={()=>navigate('/library?c='+collection+'&item='+saved)}>
      <Check size={15}/>{t('subSaved')}</button> : <>
      <button className="small flow-collect" disabled={busy||!dest} onClick={()=>mark(article,{collectionId:dest})}>
        <BookmarkPlus size={16}/>{t('subSave')}</button>
      {collections.length>1 && <label className="flow-target" title={collections.find(c=>c.id===dest)?.name}>
        <ChevronDown size={15}/>
        <select aria-label={t('subDestination')} value={dest} onChange={e=>setDest(e.target.value)}>
          {collections.map(c=><option key={c.id} value={c.id}>{c.personal?t('libPersonal'):c.name}</option>)}
        </select>
      </label>}
    </>}
  </div>
}

function ReadingField({label, children, className = ''}) {
  return <div className={'sub-reading-field ' + className}>
    <strong>{label}</strong> <AiReply>{children}</AiReply>
  </div>
}

function Notes({article,zone}) {
  const {t}=useI18n()
  const {reading,verification,links=[],item}=article
  const sources = [...links]
  if(item.ids?.arxiv && item.ids.doi) sources.push('https://doi.org/'+item.ids.doi)
  return <div className="flow-notes">
    {reading && ['method','results','resources'].map(k=>reading[k]&&<ReadingField key={k} label={t('sub'+k[0].toUpperCase()+k.slice(1))}>{reading[k]}</ReadingField>)}
    {reading?.evidence && <><small>{t('subQuote')}</small><blockquote>{reading.evidence}</blockquote></>}
    {article.preferred && <div>{t('subPrefer')} · {article.preferred}</div>}
    {article.signals?.length>0 && <div className="sub-signals">{t('subSignals')}
      {article.signals.map(s=><span key={s}>{t('subSignal_'+s)}{article.evidence && ['method','material'].includes(s) && ' · '+article.evidence[s==='method'?0:1]}</span>)}</div>}
    {verification && !article.audit && <Verification data={verification} zone={zone}/>}
    <div className="row wrap sub-links">
      {sources.map((url,i)=><a key={i} href={url} rel="noreferrer" target="_blank">{new URL(url).hostname}<ExternalLink size={12}/></a>)}
      {Number.isInteger(article.cited) && <small>{t('subCited')} {article.cited}</small>}
    </div>
  </div>
}

function Paper({article,topic,onFigure,open,zone,actions}) {
  const {t}=useI18n()
  const {item,reading,judgment,externalTopic}=article
  const [details,setDetails]=useState(false)
  const {reason,withImage,venue}=articlePresentation(article)
  return <article data-paper={article.id} className={'flow-paper sub-paper'+(withImage?'':' flow-no-image')}>
    {withImage && <PaperFigure article={article} feed={article.feed} openSource={()=>open(article,'source')} onFigure={value=>onFigure(article,value)}/>}
    <div className="flow-body">
      <div className="flow-story">
        <div className="flow-byline">
          <span>{externalTopic || topic}</span>
          <span>{venue}</span>
          {article.version>1 && <span>{t('subUpdate')} · v{article.version}</span>}
          <span>{t(article.version?'subFirst':'subDate')} <Published article={article}/></span>
        </div>
        <h2><button className="link" onClick={()=>open(article,'source')}>{item.title}</button></h2>
        {article.institutions?.length>0 && <button className="link flow-institutions" title={article.institutions.join(' · ')}
          aria-expanded={details} onClick={()=>setDetails(!details)}>
          <span>{article.institutions.slice(0,2).join(' · ')}</span>
          {article.institutions.length>2 && <small>+{article.institutions.length-2}</small>}
        </button>}
        <div className="sub-why">
          {reason ? <ReadingField label={t(judgment?'subAgentReason':'subReason')}>{reason}</ReadingField> :
            <p className="flow-excerpt">{item.abstract || t('subNoAbstract')}</p>}
          {reading?.limits && <ReadingField className="flow-limit" label={t('subLimits')}>{reading.limits}</ReadingField>}
          {judgment && <blockquote>{judgment.evidence}</blockquote>}
          {article.audit && <Audit article={article} zone={zone}/>}
        </div>
        <div className="flow-tools">
          <Editions article={article} select={mode=>open(article,mode)}/>
          <button className="ghost small flow-info" aria-expanded={details} onClick={()=>setDetails(!details)}>{t('subMoreInfo')}<ChevronDown size={14}/></button>
        </div>
        {details && <div className="flow-more">
          <Dates article={article} zone={zone}/>
          <PaperCredits article={article} select={mode=>open(article,mode)}/>
          {item.abstract && <div className="sub-abstract"><small>{t('subAbstract')}</small><p>{item.abstract}</p></div>}
          <Notes article={article} zone={zone}/>
        </div>}
      </div>
      <div className="flow-side"><Score article={article}/><Actions article={article} {...actions}/></div>
    </div>
  </article>
}


function Summary({ issue, onIssue, open, localZone, allowance }) {
  const { t } = useI18n()
  const stamp = ms => zonedStamp(ms,localZone)
  const { runs, run, articles, summary } = issue
  const current = runs.find(r => r.id === run)
  const previous = runs.find(r=>r.started<current.started && r.count>0)
  return (
    <section className="sub-summary">
      <div className="sub-issue-head">
        <div className="row sub-history">
          <History size={16}/>
          <select aria-label={t('subHistory')} value={run} onChange={e => onIssue(e.target.value)}>
            {runs.map(r => <option key={r.id} value={r.id}>{stamp(r.started)} · {r.count}</option>)}
          </select>
        </div>
        {summary.stage && <div className="sub-phase">
          <strong>{t(summary.incremental?.active ? 'subDelta' : 'subPhase_' + summary.stage)}</strong>
          {Object.entries(summary.counts || {}).map(([key,n]) => <span key={key}>{t('subKind_' + key)} {n}</span>)}
          {summary.curated && <span>{t('subExternal')}</span>}
          {summary.windowDays && <span>{t('subWindowUsed').replace('{n}',summary.windowDays)}</span>}
          {summary.extended && <span>{t('subExtended')}</span>}
        </div>}
        <div className="row sub-counts">
          {['matched','repeats','count'].map((key,i) => <span key={key}>{t(['subMatched','subRepeat','subSelected'][i])} <b>{summary[key] ?? '—'}</b></span>)}
        </div>
      </div>
      {summary.stage && <>
        <div className="sub-stamps">
          <Clock3 size={13}/>{t('subLocalTime')} · {localZone}
          {summary.sources.map(s => <span key={s.source}>{label(s.source)} {s.updatedAt || s.recordDate
            ? t(s.source === 'arxiv' ? (s.local ? 'subMirrorTime' : 'subBatchTime') : s.source === 'crossref' ? 'subIndexed' : 'subIndex_' + s.source) + ' · ' + (s.updatedAt ? stamp(s.updatedAt) : s.recordDate)
            : s.error || t('subNoIndex')}
            {s.stale && <em> · {t('subBehind')}</em>}</span>)}
        </div>
        {summary.blocked && summary.stage !== 'recent' && <small className="sub-warning">{t('subMissing')}</small>}
      </>}
      {Number.isInteger(summary.reviewed) && <small>{t('subReviewCount')} {summary.reviewed} · {t('subReviewLeft')} {summary.unreviewed}</small>}
      {summary.usage && <Cost key={run} config={summary.config} now={current.started} usage={summary.usage} allowance={allowance}/>}
      {!articles.length && previous && <button className="link small" onClick={()=>onIssue(previous.id)}>{t('subLastWithPapers')} · {previous.count}<ChevronRight size={14}/></button>}
      {summary.retryFor && articles.length > 0 && <small>{t('subRecoveredIssue')} · {stamp(summary.retryFor)}</small>}
      {summary.verificationFailed && <small>{t('subCheckFailed')}</small>}
      {summary.screening?.partial && <small className="sub-warning">{t('subAgentPartial')}</small>}
      {summary.overview && <AiReply>{summary.overview}</AiReply>}
      {articles.length > 0 && <details className="sub-overview">
        <summary>{t('subOverview')} · {articles.length}</summary>
        {articles.map(a => <button key={a.id} onClick={() => open(a)}>
          <b>#{a.rank}</b><span>{a.item.title}<small>{a.judgment?.reason || a.reading?.reason || a.matches.join(' · ')}</small></span>
          <span>{a.item.venue || label(a.source)}<small><Published article={a}/></small></span><b title={t(a.rubric==='screen-v1' ? 'subScreenScore' : 'subScore')}>{a.score}</b>
        </button>)}
      </details>}
      <details open={summary.sources.some(s => s.error)}>
        <summary>{t('subScanLog')} · {summary.sources.map(s => label(s.source) + ' ' + (s.error === 'partial' ? t('subPartialSource') :
          s.error === 'timeout' ? t('subTimeout') : s.error === 'invalid_response' ? t('subBadResponse') :
          ['unavailable','network','cooldown'].includes(s.error) ? t('subUnavailable') : s.error || s.count) +
          (s.truncated ? ' (' + t('subBounded') + ')' : '') + (s.split ? ' · ' + t('subSplit') : '')).join(' · ')}</summary>
        <div>{summary.config.query}
          {['must','prefer','exclude'].map((k,j) => summary.config[k] && <span key={k}> · {t(['subMust','subPrefer','subExclude'][j])} {summary.config[k]}</span>)}
        </div>
        {(summary.searches || summary.incremental) && <ResearchLog summary={summary} zone={localZone}/>}
        {summary.sources.map(s => s.incompleteDates > 0 && <div key={s.source}>{label(s.source)} · {t('subMissingDates')} {s.incompleteDates}</div>)}
        {summary.from && <div>{t('subPeriod')} {summary.from} – {summary.until}</div>}
        {summary.stage && <>
          {summary.sources.map(s => s.latestVersionAt && <div key={s.source}>{label(s.source)} · {t('subNewestVersion')} {stamp(s.latestVersionAt)}</div>)}
          <div>{t('subFreshPeriod')} {summary.recentFrom} · {t('subPrimaryPeriod')} {summary.primaryFrom}</div>
          <div>{t('subProgress')} {summary.issues} / {summary.seen} · {t('subFiltered')} {summary.filtered ?? '—'}</div>
        </>}
        <div>{localZone} · {stamp(current.started)} – {stamp(current.finished)}</div>
      </details>
      {summary.config.ai && summary.analyzed < articles.length && <small>{t('subPartial')}</small>}
    </section>
  )
}

function usePapers(url) {
  const [data, setData] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const retry = () => setAttempt(n => n + 1)
  useEffect(() => {
    let live = true
    get(url).then(result => { if (live) setData({ ...result, url, attempt }) })
      .catch(e => { if (live) setData({ url, attempt, error: e.message }) })
    return () => { live = false }
  }, [url, attempt])
  return [data?.url === url && data.attempt === attempt ? data : null, setData, retry]
}

function NextPage({enabled, loading, error, load}) {
  const {t}=useI18n()
  const end=useRef(null)
  useEffect(()=>{
    if (!enabled || loading || error) return
    const observer=new IntersectionObserver(([entry])=>{
      if (entry.isIntersecting) load()
    },{root:end.current.parentElement, rootMargin:'480px 0px'})
    observer.observe(end.current)
    return ()=>observer.disconnect()
  },[enabled,loading,error,load])
  return <div ref={end} className="flow-end">
    {error && <p role="alert">{error}</p>}
    <button className="ghost small" disabled={loading} onClick={load}>
      {t(error?'uxRetry':loading?'uxLoading':'subLoadMore')}
    </button>
  </div>
}

function Timeline({rows,render}) {
  const {lang}=useI18n()
  const format=new Intl.DateTimeFormat(lang==='zh'?'zh-CN':'en-US',{dateStyle:'long',timeZone:'UTC'})
  return rows.map((a,i)=><Fragment key={a.id}>
    {a.day && rows[i-1]?.day!==a.day && <div className="flow-day">
      <time dateTime={a.day}>{format.format(new Date(a.day))}</time>
    </div>}
    {render(a)}
  </Fragment>)
}

// 完整列表和缩略列表各自保留滚动位置。只切换布局，不缩放文字或重载已经读过的页。
function Flow({url,run,scope,initial,view,query,feeds,zone,act,busy,collections,dest,setDest,clear,create,versions,reload,sync,onBatch}) {
  const {t}=useI18n()
  const [rows,setRows]=useState([])
  const [undo,setUndo]=useState([])
  const [cursor,setCursor]=useState('')
  const [attempt,retry]=useState(0)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  const [more,setMore]=useState(false)
  const [selection,select]=useState(null)
  const [reading,setReading]=useState(false)
  const [loaded,setLoaded]=useState(versions)
  const synced=useRef(sync)
  const depth=useRef(0)
  const list=useRef(null)
  const rail=useRef(null)
  const origin=useRef()
  const opened=useRef(false)
  const index=rows.findIndex(a=>a.id===selection?.id)
  const active=rows[index]
  const actions={mark,busy,collections,dest,setDest}
  useEffect(()=>{
    let live=true
    setLoading(true)
    setError('')
    // 保留已翻过的页和当前阅读位置。若正在翻页，同步请求取代旧游标请求。
    const refreshing = synced.current !== sync
    const started = performance.now()
    const appendPage = cursor && !refreshing
    async function fetchPages() {
      let result = await get(url+(appendPage?'&after='+cursor:''))
      while(live && refreshing && result.more && result.articles.length && result.articles.length < depth.current) {
        const next = await get(url+'&after='+result.articles.at(-1).id)
        if (!next.articles.length) return {...result,more:false}
        result = {...next,articles:[...result.articles,...next.articles]}
      }
      return result
    }
    fetchPages().then(result=>{
      if (!live) return
      let next=result.articles
      if (!cursor && !refreshing) usage(query?'subscription.search':'subscription.inbox',next.length?'ok':'empty',performance.now()-started)
      if (run) {
        const issue=result.runs.find(r=>r.id===result.run)
        const day=zonedStamp(issue.finished,zone).slice(0,10)
        next=next.map(a=>({...a,feed:scope,day,run}))
      }
      depth.current = appendPage ? depth.current + next.length : next.length
      synced.current = sync
      if (refreshing) setLoaded(versions)
      setRows(old=>{
        if(appendPage) return [...old,...next]
        // 标为已读或取消星标后，保留正在阅读的论文，返回时再从筛选结果中移除。
        const previous = old.find(a=>a.id===selection?.id)
        if (reading && previous && !next.some(a=>a.id===previous.id) && (view==='later'||view==='unread'))
          return [...next,view==='later'?{...previous,starred:false}:{...previous,seen:true}]
        return next
      })
      setMore(!!result.more && next.length>0)
    }).catch(e=>{
      if (!live) return
      if (!cursor && !refreshing) usage(query?'subscription.search':'subscription.inbox','error',performance.now()-started)
      setError(networkFailure(e) ? t('subNetworkError') : e.message)
    }).finally(()=>{ if(live) setLoading(false) })
    return ()=>{live=false}
  },[url,run,scope,zone,cursor,attempt,sync])
  const lastId=rows.at(-1)?.id
  useEffect(()=>{ if(reading && !active && !loading) setReading(false) },[reading,active,loading])
  const load=useCallback(()=>{
    if (loading) return
    if (error) retry(v=>v+1)
    else if (more) setCursor(lastId)
  },[loading,error,more,lastId])
  const patch=(a,values)=>setRows(old=>old.map(row=>row.id===a.id?{...row,...values}:row))
  function mark(a,change) {
    act(async()=>{
      const result=await post(base+'/'+a.feed+'/articles/'+a.id,change)
      if (result.item) await followIdentity(result)
      patch(a,articleChange(result))
    })
  }
  function markLoaded(seen) {
    const ids = seen ? rows.filter(a=>!a.seen).map(a=>a.id) : undo
    act(async()=>{
      const changed=[]
      try {
        for (const body of readBatches(ids,seen)) {
          const result=await post(base+'/seen',body)
          changed.push(...result.changed)
        }
      } finally {
        setUndo(seen ? changed : undo.filter(id=>!changed.includes(id)))
        onBatch()
      }
    })
  }
  function open(a,mode='source') {
    if (!reading || selection?.id !== a.id) usage('subscription.article','view')
    if (reading && selection?.id !== a.id) usage('reading.next')
    if (!reading) origin.current=a.id
    select({id:a.id,mode:editions(a)[mode]?mode:'source'})
    setReading(true)
    if (!a.seen) post(base+'/'+a.feed+'/articles/'+a.id,{seen:true}).then(()=>patch(a,{seen:true})).catch(()=>{})
  }
  function back() {
    setReading(false)
  }
  useLayoutEffect(()=>{
    if (!initial || opened.current || !rows.length || error) return
    const target=rows.find(a=>a.id===initial)
    if (target) { opened.current=true; open(target); origin.current=null }
    else if(more) load()
  },[initial,rows,more,load,error])
  useLayoutEffect(()=>{
    if (!active) return
    if (reading) {
      const item=rail.current.querySelector('[aria-current=true]')
      if (item) {
        const viewport=rail.current
        if (item.offsetTop < viewport.scrollTop+20 || item.offsetTop+item.offsetHeight>viewport.scrollTop+viewport.clientHeight-20) {
          viewport.scrollTop=item.offsetTop-(viewport.clientHeight-item.offsetHeight)/2
        }
      }
    } else {
      const paper=list.current.querySelector('[data-paper="'+active.id+'"]')
      if (origin.current!==active.id) paper?.scrollIntoView({block:'center'})
      paper?.querySelector('h2 button')?.focus({preventScroll:true})
      const timer=setTimeout(()=>select(null),280)
      return ()=>clearTimeout(timer)
    }
  },[reading,active?.id])
  useEffect(()=>{
    if (!reading) return
    list.current.parentElement.querySelector('.flow-back')?.focus({preventScroll:true})
    const escape=e=>{
      if(e.key==='Escape' && !document.querySelector('dialog[open]')) back()
    }
    document.addEventListener('keydown',escape)
    return ()=>document.removeEventListener('keydown',escape)
  },[reading])
  useEffect(()=>{
    if (reading && more && index>=rows.length-2 && !error) load()
  },[reading,index,more,rows.length,error,load])
  const topics=new Map(feeds.map(f=>[f.id,f.config.name]))
  const page={error,loading,load}
  const append=more || loading || error
  const visible=rows.filter(a=>(reading && a.id===active?.id) || (view==='later'?a.starred:view==='unread'?!a.seen:true))
  const pending=loaded!==versions && !run
  useEffect(()=>{
    if(pending && !reading && !list.current.scrollTop) reload()
  },[pending,reading,versions])
  return <main className={'flow-stage'+(reading?' is-reading':'')}>
    <div className="flow-scroll" ref={list} inert={reading} aria-hidden={reading}>
      {view==='unread' && (visible.length>0 || undo.length>0) && <div className="flow-batch">
        {undo.length>0 && <button className="link small sub-undo" disabled={busy} onClick={()=>markLoaded(false)}>{t('subUndoRead')}</button>}
        {visible.length>0 && <button className="ghost small sub-read-page" disabled={busy || loading} onClick={()=>markLoaded(true)}>
          <MailOpen size={15}/>{t('subMarkLoaded')}</button>}
      </div>}
      {pending && <button className="flow-refresh" onClick={reload}><RefreshCw size={15}/>{t('subNewPapers')}</button>}
      {error && <Feedback area="subscription" diagnostic="failed"/>}
      <Timeline rows={visible} render={a=><Paper article={a} topic={topics.get(a.feed)} zone={zone} actions={actions} open={open}
        onFigure={(a,figure)=>patch(a,{figure,figureChecked:true})}/>}/>
      {!visible.length && !append && <div className="flow-message">
        <p>{t(query?'subNoHits':view==='later'?'subLaterEmpty':view==='saved'?'subSavedEmpty':view==='unread'?'subCaughtUp':'subEmpty')}</p>
        {(query||view!=='all'||run) && <button onClick={clear}>{t('subClear')}</button>}
        {query && <button onClick={()=>create({query})}>{t('subFollow')}</button>}
        {(query || run || view==='all') && <Feedback area="subscription" diagnostic="empty"/>}
      </div>}
      {append && <NextPage {...page} enabled={!reading}/>}
    </div>
    <aside className="flow-rail" ref={rail} inert={!reading} aria-hidden={!reading} aria-label={t('subscriptions')}>
      {active && <Timeline rows={rows} render={a=><button className="flow-mini" aria-current={a.id===active.id} onClick={()=>open(a,selection.mode)}>
        {a.figure?.thumbnail && <img className="sub-thumb" src={a.figure.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
        <span><strong>{a.item.title}</strong><small><b>{a.score} / 100</b><Published article={a}/>{a.starred && <Star size={13}/>}</small></span>
      </button>}/>}
      {active && append && <NextPage {...page} enabled={reading}/>}
    </aside>
    {active && <div className="flow-panel" inert={!reading} aria-hidden={!reading}>
      <DocumentPane article={active} mode={selection.mode} select={mode=>open(active,mode)} back={back}
        move={step=>open(rows[index+step],selection.mode)} first={index===0} last={index===rows.length-1}
        actions={<Actions article={active} {...actions}/>} dates={<Dates article={active} zone={zone}/>}
        details={<>
          {active.figure && <PaperFigure key={active.id} article={active} feed={active.feed} openSource={()=>select({...selection,mode:'source'})}
            onFigure={figure=>patch(active,{figure,figureChecked:true})}/>}
          {(active.judgment?.reason || active.reading?.reason) && <ReadingField label={t('subReason')}>{active.judgment?.reason || active.reading.reason}</ReadingField>}
          {active.reading?.limits && <ReadingField label={t('subLimits')}>{active.reading.limits}</ReadingField>}
          {active.audit && <Audit article={active} zone={zone}/>}
          <Notes article={active} zone={zone}/>
        </>}/>
    </div>}
  </main>
}

function Reports({feed,localZone,allowance,initial,choose,close}) {
  const {t}=useI18n()
  const [chosen,setRun]=useState(initial)
  const run=chosen || feed.latest
  const [issue,,retry]=usePapers(base+'/'+feed.id+(run?'?run='+encodeURIComponent(run):''))
  return <Modal label={t('subHistory')} onClose={close}>
    <section className="modal flow-history">
      <div className="row between"><h2>{feed.config.name}</h2>
        <button className="ghost" aria-label={t('uxClose')} onClick={close}><X size={18}/></button></div>
      <div className="sub-next"><Clock3 size={14}/>{feed.next?<>
        <span>{frequency(feed.config,t)} {feed.config.time} · {feed.config.timeZone} · {t('subCap').replace('{n}',feed.config.limit)}</span>
        {feed.config.external && <span>{t('subExternal')}</span>}
        <span>{t(feed.retrying?'subRetryAt':'subNext')} {zonedStamp(feed.next,localZone)} {localZone===feed.config.timeZone?'':localZone}</span>
      </>:t('subPaused')}</div>
      {!issue?t('uxLoading'):issue.error?<button onClick={retry}>{t('uxRetry')}</button>:!issue.run?t('subEmpty'):
        <><Summary issue={issue} onIssue={setRun} open={a=>choose({feed:feed.id,run:issue.run,article:a.id})} localZone={localZone} allowance={allowance}/>
        {!issue.articles.length && <Feedback area="subscription" diagnostic="empty"/>}
        <button disabled={!issue.articles.length} onClick={()=>choose({feed:feed.id,run:issue.run})}>{t('subFromIssue')}</button></>}
    </section>
  </Modal>
}

function initialLocation() {
  const params=new URLSearchParams(location.search)
  const feed=params.get('feed') || params.get('topic')
  const view=params.get('view')
  return {feed,view:inboxViews.includes(view)?view:inboxDefaults.view,run:feed && params.get('run'),article:params.get('article')}
}


export function Subscriptions({ me, config }) {
  const { t, lang } = useI18n()
  const localZone = deviceZone()
  const [anchor,setAnchor] = useState(null)
  // 预览沿用服务端的时刻，设备仅提供时区。单调计时避免设备时钟调整造成跳动。
  const now = anchor ? anchor.ms + Math.trunc(performance.now() - anchor.at) : Date.now()
  const [feeds,setFeeds] = useState(null)
  const [ai,setAi] = useState(false)
  const [weight,setWeight] = useState(4)
  const [publicTokenRate,setPublicTokenRate] = useState(1)
  const allowance = me.account?.limits?.aiTokens
  const [current,setCurrent] = useState(initialLocation)
  const [sort,setSort] = useState(inboxDefaults.sort)
  const [collections,setCollections] = useState([])
  const [dest,setDest] = useState('')
  const [editor,setEditor] = useState(null)
  const [researchMessage] = useState(() => {
    const draft = history.state?.researchDraft
    return draft?.user === me.user.id && typeof draft.message === 'string' ? draft.message.slice(0, 500) : ''
  })
  const createOnLoad = useRef(new URLSearchParams(location.search).get('new')==='1')
  const [remove,setRemove] = useState(false)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [disconnected,setDisconnected] = useState(!navigator.onLine)
  const [sync,setSync] = useState(0)
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const id = ++seq.current
    let data
    try {
      data = await get(base)
    } catch (e) {
      if (id !== seq.current) return
      if (!networkFailure(e)) throw e
      setDisconnected(true)
      return
    }
    if (id === seq.current) {
      setDisconnected(false)
      if (Number.isFinite(data.serverTime)) setAnchor({ms:data.serverTime,at:performance.now()})
      setFeeds(data.feeds)
      setAi(data.ai)
      setWeight(data.outputWeight ?? 4)
      setPublicTokenRate(data.publicTokenRate ?? 1)
    }
  }, [])
  const report = useCallback(e => {
    if (networkFailure(e)) setDisconnected(true)
    else setError(e.message)
  }, [])
  const syncAll = useCallback(() => {
    if (!navigator.onLine) return setDisconnected(true)
    refresh().catch(report)
    get('/api/library').then(data => {
      const writable = data.collections.filter(c => c.role !== 'viewer')
      setCollections(writable)
      setDest(old => writable.some(c => c.id === old) ? old : data.personal)
    }).catch(report)
    setSync(v => v+1)
  }, [refresh,report])
  useEffect(() => {
    const offline = () => {
      // 忽略断网前尚未返回的刷新结果。
      seq.current++
      setDisconnected(true)
    }
    if (navigator.onLine) syncAll()
    window.addEventListener('offline',offline)
    window.addEventListener('online',syncAll)
    const stop = watchAccount(['subscriptions','library'],syncAll)
    return () => {
      stop()
      window.removeEventListener('offline',offline)
      window.removeEventListener('online',syncAll)
    }
  }, [syncAll])
  const running = feeds?.some(f => f.running)
  useEffect(() => {
    const update = () => {
      if (document.hidden || !navigator.onLine) return
      if (disconnected) syncAll()
      else refresh().catch(report)
    }
    const timer = setInterval(update, running ? 1800 : 30000)
    document.addEventListener('visibilitychange',update)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange',update) }
  }, [running,refresh,report,disconnected,syncAll])
  const [sharing,setSharing]=useState(false)
  const [copy]=useState(()=>new URLSearchParams(location.search).get('copy'))
  useEffect(()=>{
    if(!copy || !/^[\w-]{32}$/.test(copy))return
    let live=true
    get('/api/shared/subscriptions/'+copy).then(({plan})=>{
      if(!live)return
      if(!plan.query)return setError(t('subShareMissing'))
      setEditor({shared:true,config:{...subscriptionDraft(lang,localZone,now),...plan,timeZone:localZone}})
    }).catch(e=>{if(live)setError(networkFailure(e) ? t('subNetworkError') : e.message)})
    return ()=>{live=false}
  },[copy])
  const [reports,setReports]=useState(false)
  const [text,setText]=useState('')
  const [query,setQuery]=useState('')
  const [revision,setRevision]=useState(0)
  useEffect(()=>{
    const timer=setTimeout(()=>setQuery(text.trim()),220)
    return ()=>clearTimeout(timer)
  },[text])
  const scope=feeds?.find(f=>f.id===current.feed)?.id
  const feed=feeds?.find(f=>f.id===scope) || (feeds?.length===1?feeds[0]:null)
  const view=current.view || inboxDefaults.view
  const issue=scope && current.run
  useEffect(()=>{
    if(!feeds) return
    const params=new URLSearchParams()
    if(scope) params.set('feed',scope)
    if(issue) params.set('run',issue)
    if(current.article) params.set('article',current.article)
    if(view!=='all') params.set('view',view)
    history.replaceState(null,'','/subscriptions'+(params.size?'?'+params:''))
  },[scope,view,current,issue,!!feeds])
  useEffect(()=>{
    if (!feeds || !createOnLoad.current) return
    createOnLoad.current = false
    if (feeds.length) setEditor({config:subscriptionDraft(lang,localZone,now),message:researchMessage})
  },[feeds,lang,localZone,now])
  function choose(next) {
    setError('')
    setReports(false)
    setText('')
    setQuery('')
    setCurrent(next)
    setRevision(v=>v+1)
  }

  const act = async task => {
    setBusy(true)
    setError('')
    try { await task() } catch (e) { setError(networkFailure(e) ? t('subNetworkError') : e.message) } finally { setBusy(false) }
  }
  const run = async id => {
    await post(base + '/' + id + '/run')
    choose({ feed:id })
    await refresh()
  }
  const [restart,setRestart] = useState(0)
  const [composing,setComposing] = useState(false)
  const create = values => {
    usage('subscription.draft','start')
    setEditor({config:subscriptionDraft(lang,localZone,now),message:values?.query || ''})
  }
  const save = async form => {
    const request = savePlanRequest(editor?.id,form,editor?.updated)
    const { id } = await api(request.method,request.path,request.body)
    setEditor(null)
    setComposing(false)
    choose({ feed:id })
    await refresh()
    if (request.runNow) await act(() => run(id))
  }
  const path = base + '/' + feed?.id
  const locked = busy || feed?.running
  const reader = {collections,dest,setDest,busy,act,feeds,zone:localZone}
  const versions=feeds?.filter(f=>!scope||scope===f.id).map(f=>f.latest).sort().join(',')
  const url=issue?path+'?run='+encodeURIComponent(issue):inboxPath({sort,timeZone:localZone,view,feed:scope,query})
  return <div className="page subscriptions">
    <Header me={me} config={config} draft={composing} busy={busy}>
      <a className="button ghost small sub-explore" href={localizedPath(subscriptionDirectoryPath,lang)} aria-label={t('subExplore')} title={t('subExplore')}>
        <Rss size={15} aria-hidden="true"/><span>{t('subExplore')}</span>
      </a>
    </Header>
    {error && <div role="alert" className="error-box">{error} <Feedback area="subscription" diagnostic="failed"/> <button onClick={() => act(refresh)}>{t('uxRetry')}</button></div>}
    {disconnected && <div className="sub-offline" role="status">
      <WifiOff size={15} aria-hidden="true"/>{t('subOffline')}
      <button className="ghost small" onClick={syncAll} aria-label={t('uxRetry')} title={t('uxRetry')}><RefreshCw size={14}/></button>
    </div>}
    {!feeds ? !disconnected && <div className="sub-status">{t('uxLoading')}</div> : !feeds.length || composing ? <Editor key={restart} inline onDraft={setComposing} initial={{config:subscriptionDraft(lang,localZone,now),message:restart ? '' : researchMessage}} hasAi={ai} allowance={allowance} weight={weight} publicTokenRate={publicTokenRate} localZone={localZone} now={now} onClose={() => {setComposing(false); setRestart(v => v+1)}} onSave={save}/> :
      <>
        <div className="flow-bar">
          <select className="flow-topic" aria-label={t('subMine')} value={scope||''} onChange={e=>choose({feed:e.target.value})}>
            <option value="">{t('subAllFeeds')}</option>
            {feeds.map(f=><option key={f.id} value={f.id}>{f.config.name}{f.publishing?' · '+t('subSharePublishing'):f.following?' · '+t(f.following==='active'?'subShareActive':'subShareEnded'):''}</option>)}
          </select>
          <label className="flow-search"><Search size={16}/><input type="search" maxLength={inboxSearchLimit} placeholder={t('subSearch')} aria-label={t('subSearch')}
            value={text} onChange={e=>{setText(e.target.value);if(issue)setCurrent({feed:scope})}}/></label>
          {issue && <button className="small" onClick={()=>choose({feed:scope})}>{t('subClear')}<X size={14}/></button>}
          {!issue && <label className="flow-sort" title={t('subSort')}>
            <ArrowDownWideNarrow size={17}/>
            <select value={sort} aria-label={t('subSort')} onChange={e=>setSort(e.target.value)}>
              {inboxSorts.map(key=><option key={key} value={key}>{t({daily:'subByDay',latest:'subLatest',score:'subBest'}[key])}</option>)}
            </select>
          </label>}
          {[[Mail,'unread','subUnread'],[Star,'later','subPinned'],[BookOpen,'saved','subInLibrary']].map(([Icon,key,name])=>
            <button key={key} className="ghost small" aria-label={t(name)} title={t(name)} aria-pressed={view===key}
              onClick={()=>{usage('subscription.filter');setCurrent({view:view===key?'all':key,feed:scope})}}><Icon size={17}/></button>)}
          <div className="grow"/>
          {!feed?.following && feeds.some(f=>!f.following) && <button className="ghost small flow-share" data-sharing={feed?.publishing} title={t('subShareTitle')} aria-label={t('subShareTitle')} onClick={()=>setSharing(true)}>
            <Share2 size={16}/><span>{t(feed?.publishing?'subSharePublishing':'subShareTitle')}</span>
          </button>}
          {feed?.following && <>
            <small>{t(feed.following==='active'?'subShareActive':'subShareEnded')}</small>
            <button className="ghost small" disabled={locked} onClick={()=>setRemove(true)}>{t('subShareUnfollow')}</button>
          </>}
          {feed && !feed.following && <>
            <button className="ghost small" title={t('subHistory')} aria-label={t('subHistory')} onClick={()=>{usage('subscription.history','view');setReports(true)}}><History size={17}/><span>{t('subHistory')}</span></button>
            <button className="ghost small" disabled={locked} aria-label={t('subEdit')} title={t('subEdit')} onClick={()=>setEditor(feed)}><SlidersHorizontal size={16}/><span>{t('subEdit')}</span></button>
            <button className="ghost small" disabled={locked} aria-label={t(feed.running?'subBusy':'subRun')} title={t(feed.running?'subBusy':'subRun')} onClick={()=>act(()=>run(feed.id))}>
              <RefreshCw size={16} className={feed.running?'spin':''}/><span>{t(feed.running?'subBusy':'subRun')}</span></button>
            <button className="ghost small" disabled={locked} onClick={()=>act(async()=>{await put(path,savePlanRequest(feed.id,{...feed.config,enabled:!feed.next},feed.updated).body);await refresh()})} title={t(feed.next?'subPause':'subResume')} aria-label={t(feed.next?'subPause':'subResume')}>
              {feed.next?<Pause size={15}/>:<Play size={15}/>}</button>
            <button className="ghost small" disabled={locked} onClick={()=>setRemove(true)} title={t('delete')} aria-label={t('delete')}><Trash2 size={15}/></button>
          </>}
          <button className="primary small" title={t('subNew')} aria-label={t('subNew')} onClick={()=>create()}><Plus size={16}/><span>{t('subNew')}</span></button>
        </div>
        {sharing && <SubscriptionShare feeds={feeds} initial={feed?.id} close={()=>{setSharing(false);refresh().catch(report)}}/>}
        {feed?.following==='ended' && <div className="notice-box" role="status">{t('subShareUnavailable')}</div>}
        {feed?.running && <div className="notice-box" role="status">{t('subWait')}</div>}
        {feed?.retrying && !feed.running && <div className="notice-box" role="status">
          {t('subRetryAt')} {zonedStamp(feed.next,localZone)} · {localZone}
        </div>}
        <Flow key={url+revision} sync={sync} onBatch={()=>setSync(v=>v+1)} {...reader} url={url} query={query} run={issue} scope={scope} initial={current.article}
          create={create} clear={()=>choose({feed:scope})} versions={versions} view={view} reload={()=>setRevision(v=>v+1)}/>
        {reports && feed && <Reports feed={feed} initial={issue} localZone={localZone} allowance={allowance} choose={choose} close={()=>setReports(false)}/>}
      </>}

    {editor?.config && <Editor initial={editor} hasAi={ai} allowance={allowance} weight={weight} publicTokenRate={publicTokenRate} localZone={localZone} now={now} onClose={() => setEditor(null)} onSave={save}/>}
    {remove && <ConfirmAction title={t(feed?.following?'subShareRemove':'subRemove')} detail={t('subKeep')} action={t(feed?.following?'subShareUnfollow':'delete')} onClose={() => setRemove(false)} onConfirm={async () => { await del(path); await refresh(); choose({view:'all'}) }}/>}
  </div>
}
