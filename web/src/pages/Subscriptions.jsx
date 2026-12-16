import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, BookmarkPlus, Check, ChevronRight, Clock3, ExternalLink, History, Image, Maximize2, ZoomIn, ZoomOut, Loader2, MailOpen, MessageCircle, Pause, Play, Plus, RefreshCw, Rss, Send, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { BookOpen, CheckCheck, ChevronLeft, Inbox, Keyboard, List, Mail, Search, Star, Undo2 } from 'lucide-react'
import { del, get, post, put } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { followIdentity } from '../desktop.js'
import { Header } from './Dashboard.jsx'
import { Modal } from '../components/Modal.jsx'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { arxivSchedule, nextRun, subscriptionDraft } from '@shared/discovery.js'
import { beforeBatch, deviceZone, stamp as zonedStamp, suggestedTime } from '@shared/subscription-time.js'
import { sourceNames, sourceSites } from '@shared/subscription-sources.js'
import { approxTokens, quotaShare, subscriptionCost, moduleEnabled, moduleKeys, checkKeys } from '@shared/subscription-cost.js'
import './subscriptions.css'

const base = '/api/subscriptions'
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

function Cost({config,now,weight,allowance,usage,changeChecks,existing=false}) {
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
  const measured = usage && [usage.screening+usage.reading]
  const active = config.semantic && config.research
  const estimate = existing ? delta.total : first.total
  const title = usage ? t('subUsed') : t(existing ? 'subDeltaEstimate' : 'subEstimate')
  const price = values => number(values)+share(values)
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
    <summary>{usage?.incomplete ? t('subCostIncomplete') : title+' '+price(measured || estimate)}
      {!usage && <span className="sub-projection">{t('subAssume').replace('{n}',n).replace('{p}',picks)} · {t('subMonthly')} {runs} {t('subRuns')} · {price(monthly)}</span>}
    </summary>
    <div>
      {!usage && <div className="sub-scenario">
        <label>{t('subNewCount')}<input type="number" min="0" max={cap} value={n} onChange={e=>setScenario({...scenario,candidates:+e.target.value})}/></label>
        {config.ai && <label>{t('subPicks')}<input type="number" min="0" max={Math.min(n,config.limit)} value={picks} onChange={e=>setScenario({...scenario,picks:+e.target.value})}/></label>}
      </div>}
      {(!usage || usage.modules) && !usage?.incomplete && <div className={'sub-modules'+(usage ? ' measured' : '')}>
        <div className="sub-cost-row"><span>{t('subBreakdown')}</span>
          {usage ? <span>{t('subMeasured')}</span> : <><span>{t('subInitial')}</span><span>{t('subDelta')}</span></>}</div>
        {keys.map(row)}
        {!usage && <div className="sub-cost-row"><span>{t('subTotal')}</span>{budget('first',first.total)}{budget('delta',delta.total)}</div>}
      </div>}
      {usage && !usage.modules && <div>{t('subScreen')} {tokens(usage.screening)} · {t('subReadingCost')} {tokens(usage.reading)} token</div>}
      {usage?.calls?.length>0 && <small>{usage.calls.map((c,i)=>t('subCost_'+c.phase)+' '+(i+1)+' · '+tokens(c.cost)).join(' / ')} token</small>}
      {!usage && <small>{t('subDeltaEstimate')} {price(delta.total)} · {t('subCold')} {price(first.total)}</small>}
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

function Editor({ initial, hasAi, allowance, weight, onClose, onSave, localZone, now, inline = false }) {
  const { t } = useI18n()
  const [form,setForm] = useState(initial.config)
  const [message,setMessage] = useState(initial.message || '')
  const [turns,setTurns] = useState([])
  const [busy,setBusy] = useState('')
  const [error,setError] = useState('')
  const [advanced,setAdvanced] = useState(false)
  const [filters,setFilters] = useState(!!(form.must || form.prefer))
  const prompt = useRef(null)
  const body = useRef(null)
  const last = turns.at(-1)
  const plan = !!(initial.id || turns.some(turn => !turn.question))
  const title = t(initial.id ? 'subEdit' : 'subNew')
  const valid = plan && !busy && !last?.question && !message.trim() && form.name.trim() && form.query.trim() &&
    form.sources.length && (hasAi || !form.semantic || (initial.id && initial.config.semantic))
  const set = (key,value) => setForm(old => ({...old,[key]:value}))
  const action = async (name,run) => {
    setError('')
    setBusy(name)
    try { await run() } catch (e) { setError(e.message) } finally { setBusy('') }
  }
  const adjust = () => action('adjust',async () => {
    const history = turns.slice(-6).map(turn => ({message:turn.message.slice(0,2000),reply:turn.reply}))
    const {draft,mode,reply,question} = await post(base+'/adjust',{conversation:true,message,current:form,history})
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
    {!last && !plan && <div className="sub-invite">
      <span><Rss size={22}/></span>
      <h1>{t('subPlanTitle')}</h1>
      <p>{t(hasAi ? 'subPlanIntro' : 'subPlanIntroLocal')}</p>
    </div>}
    {(last || plan) && <div ref={body} className="sub-editor-body">
      <div className="sub-turns" aria-live="polite">
        {turns.map((turn,i) => <section className="sub-dialogue" key={i}>
          <div>{turn.message}</div>
          <p><MessageCircle size={15}/><b>{turn.mode === 'ai' ? 'Agent' : t('subLocalLabel')}</b>{turn.reply}</p>
        </section>)}
      </div>
      {last?.question && <button className="link small" onClick={undo} disabled={!!busy}>{t('subUndoDraft')}</button>}
      {plan && !last?.question && <section className="sub-plan-card">
        <header><span><Clock3 size={15}/>{t('subPlan')}</span><small>{t(form.semantic ? 'subSemantic' : 'subLiteral')}</small></header>
        <h2>{form.name}</h2>
        <dl>
          <dt>{t('subSchedule')}</dt><dd><strong>{frequency(form,t)} {form.time}</strong> · {form.timeZone} · {t('subCap').replace('{n}',form.limit)}</dd>
          <dt>{t('subSources')}</dt><dd className="sub-connectors">{form.sources.map(id => <span key={id}>{label(id)}</span>)}</dd>
          <dt>{t('subNext')}</dt><dd>{next ? zonedStamp(next,form.timeZone) : t('subPaused')}</dd>
        </dl>
        <Cost config={form} now={now} weight={weight} allowance={allowance} existing={!!initial.latest} changeChecks={checks=>set('checks',checks)}/>
        {form.semantic && <small>{t(hasAi ? 'subAgentNote' : 'subMissingModel')}</small>}
        {form.sources.includes('arxiv') && next && beforeBatch(next,form.timeZone) && <small className="sub-warning">{t('subEarly')}</small>}
        <details className="sub-adjust" open={advanced} onToggle={e => setAdvanced(e.currentTarget.open)}>
          <summary>{t('subPlanDetails')}</summary>
          <ResearchScope research={form.semantic && form.research} focus={form.focus}/>
        <form className="sub-columns" id="sub-settings" onKeyDown={e => {
          if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault()
        }} onSubmit={e => { e.preventDefault(); if (valid) action('save', () => onSave(form)) }}>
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
                {form.mode === 'auto' && <label>{t('subMonthCount')}<input type="number" min={1} max={6} required value={form.months || ''} onChange={e => set('months',+e.target.value)}/></label>}
                {['days','limit'].map(k => <label key={k}>{t(k === 'limit' ? 'subLimit' : 'subDays')}<input type="number" required min={1} max={k === 'limit' ? 20 : 90} value={form[k] || ''} onChange={e => set(k,+e.target.value)} /></label>)}
              </div>
              {form.mode === 'auto' && form.months < 6 && <label className="sub-check"><input type="checkbox" checked={form.extend} onChange={e => set('extend',e.target.checked)}/>{t('subExtend')}</label>}
              <small>{t(form.mode === 'auto' ? 'subStrategyHint' : 'subStrictHint')}</small>
            </section>
            {(hasAi || form.semantic) && <label className="sub-check"><input type="checkbox" checked={!!form.semantic} onChange={e => set('semantic',e.target.checked)}/>{t('subSemantic')}</label>}
            {form.semantic && form.research && <label>{t('subCandidateLimit')}<select value={form.candidateLimit ?? 60} onChange={e=>set('candidateLimit',+e.target.value)}>
              {[15,30,60].map(n=><option key={n} value={n}>{n}</option>)}
            </select></label>}
            {(hasAi || initial.config.ai) && <label className="sub-check"><input type="checkbox" checked={form.ai} onChange={e => set('ai',e.target.checked)} />{t('subAi')}</label>}
            <small>{t(hasAi ? 'subAiCost' : 'subNoAI')}</small>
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

function PaperFigure({ article, feed, onFigure }) {
  const { t } = useI18n()
  const {figure,item} = article
  const [failed,setFailed] = useState(false)
  const [loading,setLoading] = useState(false)
  const [open,setOpen] = useState(false)
  const [zoom,setZoom] = useState(false)
  const [expanded,setExpanded] = useState(false)
  const canFind = !!(item.ids?.arxiv && article.version || item.ids?.pmcid || item.ids?.pmid ||
    item.ids?.doi && !['dataset','book','chapter','dissertation'].includes(article.material))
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
  // 旧简报在首次打开时补图，不重跑订阅，也不改变已读状态。
  useEffect(()=>{
    if (canFind && !article.figureChecked) load()
  },[path,canFind,article.figureChecked])
  if (!figure || failed) {
    const url = figure?.source || item.pdfUrl || item.url
    return <div className="sub-figure-note" role="status">
      {loading ? <><Loader2 size={14} className="spin"/>{t('subFigureLoading')}</> : <>
        <Image size={14}/>{t(failed ? 'subImageFail' : 'subFigureMissing')}
        {canFind && <button className="link small" onClick={load}>{t('uxRetry')}</button>}
        {url && <a href={url} target="_blank" rel="noreferrer">{t('subOriginal')}<ExternalLink size={12}/></a>}
      </>}
    </div>
  }
  const source = <a href={figure.source} target="_blank" rel="noreferrer">{t('subFigureSource')}<ExternalLink size={12}/></a>
  const long = figure.caption.length > 120
  return <figure className="sub-figure">
    <button className="sub-figure-view" aria-label={t('subEnlarge')} aria-haspopup="dialog" onClick={()=>{setOpen(true); setZoom(false)}}>
      <img src={figure.image} alt={figure.caption} referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>
      <Maximize2 size={16}/>
    </button>
    <figcaption>
      <div className="sub-figure-tools"><strong><Image size={14}/>{t('subFigure')}</strong>
        {long && <button className="link small" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
          {t(expanded ? 'subCaptionLess' : 'subCaptionMore')}</button>}
        {source}
      </div>
      <div className={long && !expanded ? 'sub-brief-caption' : ''}>{figure.caption}</div>
    </figcaption>
    {open && <Modal label={t('subFigure')} onClose={()=>setOpen(false)}>
      <div className="modal sub-figure-modal">
        <div className="sub-figure-tools">
          <strong className="ellipsis">{item.title}</strong>
          {source}
          <button className="ghost small" aria-label={t(zoom?'subFit':'subActualSize')} title={t(zoom?'subFit':'subActualSize')} onClick={()=>setZoom(!zoom)}>
            {zoom ? <ZoomOut size={18}/> : <ZoomIn size={18}/>}</button>
          <button className="ghost small" aria-label={t('uxClose')} onClick={()=>setOpen(false)}><X size={18}/></button>
        </div>
        <div className={'sub-figure-scroll'+(zoom?' zoom':'')}>
          <img src={figure.image} referrerPolicy="no-referrer" alt={figure.caption} onClick={()=>setZoom(!zoom)}/>
        </div>
        <div className="sub-figure-caption">{figure.caption}</div>
      </div>
    </Modal>}
  </figure>
}

function Article({ article, feed, onFigure, collections, dest, setDest, mark, busy, localZone }) {
  const { t } = useI18n()
  const [expanded,setExpanded] = useState(false)
  const { item, rank, score, scores, version, reading, saved, updated, institutions, matches, links } = article
  const excerpt = Array.from(item.abstract || '').slice(0,350).join('').trimEnd()
  const long = item.abstract?.length > excerpt.length + 10
  const max = article.audit ? [25,20,20,15,10,10] : article.signals ? [25,15,10,15,25,10] : [25,20,20,15,10,10]
  const html = item.ids?.arxiv && 'https://arxiv.org/html/' + item.ids.arxiv + 'v' + version
  const sources = [[item.url, t('subOriginal')], [item.pdfUrl, 'PDF'], [html,'HTML'], ...links.map(url => [url, new URL(url).hostname])]
  if (item.ids?.arxiv && item.ids.doi) sources.push(['https://doi.org/' + item.ids.doi,'DOI'])
  return <article className="sub-paper">
    <div className="sub-byline"><span>#{String(rank).padStart(2,'0')}</span>
      {label(article.source)}{item.venue && item.venue !== label(article.source) ? ' · ' + item.venue : ''} {version && ' · v' + version}
      {article.material && <span>{t('subType_' + article.material)}</span>}
      {article.category ? <b className={'sub-kind-' + article.category}>{t('subKind_' + article.category)}</b> : version > 1 && <b>{t('subUpdate')}</b>}
      <button className="ghost tiny" onClick={() => mark({ seen: !article.seen })} disabled={busy} aria-keyshortcuts="m">
        {article.seen ? <Mail size={14}/> : <MailOpen size={14}/>}{t(article.seen ? 'subUnread' : 'subRead')}</button>
    </div>
    <h2>{item.title}</h2>
    <div className="sub-paper-head">
      <div className="sub-dates">{t(version ? 'subFirst' : 'subDate')} {item.date}{version > 1 && ' · v' + version + ' ' + updated}{version && ' UTC'}
        {article.updatedAt && <> · {t('subArticleTime')} {zonedStamp(article.updatedAt,localZone)} {localZone}</>}
        {article.indexedAt && <> · {t(article.source === 'datacite' ? 'subRegistered' : 'subIndexTime')} {zonedStamp(article.indexedAt,localZone)} {localZone}</>}
        {article.recordDate && !article.indexedAt && <>{' · '}{t('subRecord_' + article.source)} {article.recordDate}</>}
      </div>
      <div className="row wrap sub-save">
        <button className="sub-star" aria-pressed={article.starred} disabled={busy} title={t('subStarTip') + ' (S)'}
          onClick={() => mark({ starred: !article.starred })} aria-keyshortcuts="s">
          <Star size={15} fill={article.starred ? 'currentColor' : 'none'}/>{t(article.starred ? 'subPinned' : 'subLater')}
        </button>
        {saved ? <button className="primary" onClick={() => navigate('/library?c=' + article.collection + '&item=' + saved)}><Check size={15} />{t('subSaved')}<ChevronRight size={14}/></button>
          : <><button className="primary" onClick={() => mark({ collectionId: dest })} disabled={!dest || busy}><BookmarkPlus size={15}/>{t('subSave')}</button>
            <select aria-label={t('subDestination')} value={dest} onChange={e => setDest(e.target.value)}>{collections.map(c => <option key={c.id} value={c.id}>{c.personal ? t('libPersonal') : c.name}</option>)}</select></>}
      </div>
    </div>
    <PaperFigure article={article} feed={feed} onFigure={onFigure}/>
    <div className="sub-assessment">
      <div className="sub-why"><strong>{t(article.judgment ? 'subAgentReason' : reading?.reason ? 'subReason' : 'subMatch')}</strong>
        {article.judgment?.reason || reading?.reason || matches.join(' · ')}
        {article.judgment && <blockquote>{article.judgment.evidence}</blockquote>}
        {article.audit && <Audit article={article} zone={localZone}/>}
        {article.signals?.length > 0 && <div className="sub-signals">
          {t('subSignals')}{article.signals.map(s => <span key={s}>{t('subSignal_' + s)}{article.evidence && ['method','material'].includes(s) && ' · ' + article.evidence[s === 'method' ? 0 : 1]}</span>)}
        </div>}
        {article.preferred && <div className="sub-signals">{t('subPrefer')}<span>{article.preferred}</span></div>}
        {item.abstract && <div className="sub-abstract">
          <small>{t('subAbstract')}</small>
          <p>{long && !expanded ? excerpt + '…' : item.abstract}</p>
          {long && <button className="link tiny" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {t(expanded ? 'subCollapse' : 'subExpand')}</button>}
        </div>}
      </div>
      <div>
        <div className="sub-scoring">
          <div><strong>{score}</strong> / 100<small>{t('subScore')}</small></div>
          <div>{t(article.audit ? 'subScores' : article.judgment ? 'subSemanticScores' : article.evidence ? 'subFieldScores' : article.signals ? 'subValueScores' : 'subScores').split(',').map((name,i) => <div className="sub-metric" key={name}>
            {name}<div><span style={{width: 100 * (scores[i] ?? 0) / max[i] + '%'}} /></div><b>{scores[i] ?? '—'}/{max[i]}</b>
          </div>)}</div>
        </div>
        <details className="sub-rules"><summary>{t(article.signals ? 'subValueProfile' : 'subProfile')}</summary>{t(article.audit ? 'subScoreAudit' : article.judgment ? 'subSemanticRules' : article.evidence ? 'subFieldRules' : article.signals ? 'subValueRules' : 'subRules')}</details>
      </div>
    </div>
    <h4>{t('subAuthor')}</h4>
    <p>{item.authors.join(', ') || '—'}</p>{institutions.length > 0 && <p className="muted">{institutions.join(' · ')}</p>}
    {reading && <section className="sub-analysis"><small>{t('subAnalyze')}</small>
      {['method','results','limits','resources'].map(k => reading[k] && <div key={k}><h4>{t('sub' + k[0].toUpperCase() + k.slice(1))}</h4><p>{reading[k]}</p></div>)}
      <h4>{t('subQuote')}</h4><blockquote>{reading.evidence}</blockquote>
    </section>}
    <h4>{t('subEvidence')}</h4>
    <div className="row wrap sub-links">{sources.map(([url,name],i) => url && <a key={i} href={url} target="_blank" rel="noreferrer">{name}<ExternalLink size={12} /></a>)}
      {Number.isInteger(article.cited) && <small>{t('subCited')} {article.cited}</small>}
    </div>
    {!item.abstract && <p>{t('subNoAbstract')}</p>}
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
            ? t(s.source === 'arxiv' ? 'subBatchTime' : s.source === 'crossref' ? 'subIndexed' : 'subIndex_' + s.source) + ' · ' + (s.updatedAt ? stamp(s.updatedAt) : s.recordDate)
            : s.error || t('subNoIndex')}
            {s.stale && <em> · {t('subBehind')}</em>}</span>)}
        </div>
        {summary.blocked && summary.stage !== 'recent' && <small className="sub-warning">{t('subMissing')}</small>}
      </>}
      {Number.isInteger(summary.reviewed) && <small>{t('subReviewCount')} {summary.reviewed} · {t('subReviewLeft')} {summary.unreviewed}</small>}
      {summary.usage && <Cost key={run} config={summary.config} now={current.started} usage={summary.usage} allowance={allowance}/>}
      {!articles.length && previous && <button className="link small" onClick={()=>onIssue(previous.id)}>{t('subLastWithPapers')} · {previous.count}<ChevronRight size={14}/></button>}
      {summary.verificationFailed && <small>{t('subCheckFailed')}</small>}
      {summary.screening?.partial && <small className="sub-warning">{t('subAgentPartial')}</small>}
      {summary.overview && <p>{summary.overview}</p>}
      {articles.length > 0 && <details className="sub-overview">
        <summary>{t('subOverview')} · {articles.length}</summary>
        {articles.map(a => <button key={a.id} onClick={() => open(a)}>
          <b>#{a.rank}</b><span>{a.item.title}<small>{a.judgment?.reason || a.reading?.reason || a.matches.join(' · ')}</small></span>
          <span>{a.item.venue || label(a.source)}<small>{a.updated}</small></span><b>{a.score}</b>
        </button>)}
      </details>}
      <details open={summary.sources.some(s => s.error)}>
        <summary>{t('subScanLog')} · {summary.sources.map(s => label(s.source) + ' ' + (s.error === 'partial' ? t('subPartialSource') : s.error || s.count) +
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

const views = {
  all: [Inbox,'subInbox','subInboxHint','subInboxEmpty'],
  unread: [Mail,'subNotRead','subUnreadHint','subDone'],
  later: [Star,'subLater','subLaterHint','subLaterEmpty'],
  saved: [BookOpen,'subInLibrary','subLibraryHint','subSavedEmpty'],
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

function Shortcuts({ onClose, search }) {
  const { t } = useI18n()
  const bindings = [['J','subNextPaper'],['K','subPrev'],['S','subToggleStar'],['M','subToggleRead'],['?','subShortcuts']]
  if (search) bindings.push(['/','subSearch'])
  return <Modal label={t('subShortcuts')} onClose={onClose}>
    <div className="modal sub-shortcuts">
      <div className="row between"><h3>{t('subShortcuts')}</h3><button className="ghost small" aria-label={t('uxClose')} onClick={onClose}><X size={16}/></button></div>
      {bindings.map(([key,name]) => <div className="row between" key={key}><span>{t(name)}</span><kbd>{key}</kbd></div>)}
    </div>
  </Modal>
}

function Reader({ data, setData, topic, initial, onIssue, feeds, jump, act, busy, refresh, search, paging, ...props }) {
  const { t } = useI18n()
  const stamp = ms => zonedStamp(ms,props.localZone)
  const [selected, setSelected] = useState(initial)
  const [filter, setFilter] = useState('all')
  const [unread, setUnread] = useState([])
  const [undo, setUndo] = useState([])
  const [help, setHelp] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const paper = useRef(null)
  const list = useRef(null)
  const { articles } = data
  // 未读列表保持本次打开时的顺序，避免标为已读后当前文章和滚动位置跳走。
  const visible = articles.filter(a => filter === 'top' ? a.rank <= 5 : filter === 'unread' ? unread.includes(a.id) : true)
  const index = Math.max(0,visible.findIndex(a => a.id === selected))
  const active = visible[index]
  const names = new Map(feeds.map(f => [f.id,f.config.name]))
  const changeFilter = key => {
    setFilter(key)
    if (key === 'unread') setUnread(articles.filter(a => !a.seen).map(a => a.id))
    setSelected(null)
    setUndo([])
  }
  const patch = transform => setData(old => old && old.url === data.url ? { ...old, articles: old.articles.map(transform) } : old)
  function mark(a,change) {
    act(async () => {
      const result = await post(base + '/' + (topic || a.feed) + '/articles/' + a.id,change)
      if (result.item) await followIdentity(result)
      const values = result.item ? { saved: result.item.id, collection: result.item.collectionId, seen: true } : result
      patch(row => row.id === a.id ? { ...row, ...values } : row)
      if ('seen' in values) setUndo(old => old.filter(id => id !== a.id))
      await refresh()
    })
  }
  function markPage() {
    const seen = !undo.length
    const ids = seen ? visible.filter(a => !a.seen).map(a => a.id) : undo
    act(async () => {
      const { changed } = await post(base + '/seen',{ ids, seen })
      patch(a => changed.includes(a.id) ? { ...a, seen } : a)
      setUndo(seen ? changed : [])
      await refresh()
    })
  }
  function toggleList() {
    if (!listOpen && paper.current.getBoundingClientRect().top < 0) paper.current.scrollIntoView({ block: 'start' })
    setListOpen(!listOpen)
  }
  function open(a) {
    if (!a || busy) return
    setListOpen(false)
    setSelected(a.id)
    if (!a.seen) mark(a,{ seen: true })
    if (paper.current && (matchMedia('(max-width: 740px)').matches || paper.current.getBoundingClientRect().top < 0)) {
      paper.current.scrollIntoView({ block: 'start' })
    }
  }
  useEffect(() => {
    const pane = list.current
    const button = pane?.querySelector('.active')
    if (!button) return
    const box = pane.getBoundingClientRect(), item = button.getBoundingClientRect()
    if (item.bottom > box.bottom) pane.scrollTop += item.bottom - box.bottom
    if (item.top < box.top) pane.scrollTop += item.top - box.top
    if (item.right > box.right) pane.scrollLeft += item.right - box.right
    if (item.left < box.left) pane.scrollLeft += item.left - box.left
  },[active?.id,listOpen,filter])
  // 列表刚切换时就接收快捷键，避免首次按键落在旧列表或监听器挂载前。
  useLayoutEffect(() => {
    const keydown = e => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.repeat || busy ||
        e.target.closest?.('input,textarea,select,[contenteditable=true]') || document.querySelector('dialog[open]')) return
      const keys = {
        j: () => open(visible[index+1]), k: () => open(visible[index-1]),
        m: () => active && mark(active,{ seen: !active.seen }),
        s: () => active && mark(active,{ starred: !active.starred }),
        '?': () => setHelp(true),
      }
      if (Object.hasOwn(keys,e.key)) { e.preventDefault(); keys[e.key]() }
    }
    window.addEventListener('keydown',keydown)
    return () => window.removeEventListener('keydown',keydown)
  })
  return <>
    {topic && <Summary issue={data} allowance={props.allowance} localZone={props.localZone} onIssue={onIssue} open={a => { changeFilter('all'); open(a) }}/>}
    {articles.length === 0 ? <div className="sub-status">{t(data.summary.matchFailed ? 'subMatchFailed' : data.summary.failed ? 'subFailed' : data.summary.incremental?.active && data.summary.reviewed===0 && !data.summary.sources.some(source=>source.error || source.stale) ? 'subNoDelta' : 'subNone')}</div> :
      <div className="sub-reader" ref={paper}>
        {active && <div className="row sub-navigate">
          <button className="tiny sub-toggle" aria-expanded={listOpen} aria-controls="sub-toc" onClick={toggleList}>
            <List size={15}/>{t('subList')}
          </button>
          {!topic && <button className="ghost tiny sub-origin" onClick={() => jump(active)} title={t('subFromIssue')} aria-label={t('subFromIssue')}>
            <History size={14}/><span className="ellipsis">{names.get(active.feed)}</span><time>{stamp(active.started).slice(0,10)}</time><ChevronRight size={13}/>
          </button>}
          <div className="grow"/>
          <button className="ghost tiny sub-keys" aria-label={t('subShortcuts')} title={t('subShortcuts') + ' (?)'} onClick={() => setHelp(true)}><Keyboard size={16}/></button>
          <button className="ghost tiny" disabled={index === 0 || busy} onClick={() => open(visible[index-1])} title={t('subPrev') + ' (K)'} aria-label={t('subPrev')}><ChevronLeft size={16}/></button>
          <small>{index+1} / {visible.length}</small>
          <button className="ghost tiny" disabled={index+1 >= visible.length || busy} onClick={() => open(visible[index+1])} title={t('subNextPaper') + ' (J)'} aria-label={t('subNextPaper')}><ChevronRight size={16}/></button>
        </div>}
        <div id="sub-toc" className={'sub-toc' + (listOpen || !active ? ' open' : '')}>
          {topic && <div className="segmented">{[['all',t('libAll')],['top','Top 5'],['unread',t('subNotRead')]].map(([key,name]) =>
            <button key={key} className={filter === key ? 'on' : ''} onClick={() => changeFilter(key)}>{name}</button>)}</div>}
          <div className="row between sub-list-head">
            <button className="ghost tiny" onClick={markPage} disabled={busy || (!undo.length && !visible.some(a => !a.seen))}>
              {undo.length ? <Undo2 size={14}/> : <CheckCheck size={15}/>}{t(undo.length ? 'subUndoRead' : 'subReadPage')}
            </button>
            {paging || <small>{visible.filter(a => !a.seen).length} {t('subNotRead')}</small>}
          </div>
          <div className="sub-list" ref={list}>
            {visible.map(a => <button key={a.id} className={active?.id === a.id ? 'active' : ''} aria-current={active?.id === a.id}
              onClick={() => open(a)}>
              <div>{!a.seen && <i title={t('subNotRead')}/>}
                <em className="ellipsis">{topic ? '#' + String(a.rank).padStart(2,'0') + ' · ' + label(a.source) : names.get(a.feed)}</em>
                {a.category && a.category !== 'new' && <small className={'sub-kind-' + a.category}>{t('subKind_' + a.category)}</small>}
                {!topic && <time>{stamp(a.started).slice(5,10)}</time>}
                {a.starred && <Star size={13} fill="currentColor" className="sub-gold" aria-label={t('subPinned')}/>}
                {a.saved && <Check size={14} aria-label={t('subInLibrary')}/>}<b>{a.score}</b>
              </div>
              {a.figure?.thumbnail && <img className="sub-thumb" src={a.figure.thumbnail} alt="" loading="lazy"
                onError={e=>{e.currentTarget.hidden=true}}/>}
              <strong className={a.seen ? 'read' : ''}>{a.item.title}</strong>
              <span>{a.reading?.reason || [a.item.venue || label(a.source), ...a.item.authors.slice(0,2)].join(' · ')}</span>
            </button>)}
          </div>
        </div>
        <div className="sub-detail">
          {active ? <Article key={active.id} {...props} busy={busy} feed={topic || active.feed} article={active}
            onFigure={figure=>patch(a=>a.id===active.id ? {...a,figure,figureChecked:true} : a)} mark={change => mark(active,change)}/>
            : <div className="sub-status">{t('subDone')}</div>}
        </div>
      </div>}
    {help && <Shortcuts search={search} onClose={() => setHelp(false)}/>}
  </>
}

function LoadState({ data, retry }) {
  const { t } = useI18n()
  return data?.error ? <div role="alert" className="error-box">{data.error} <button onClick={retry}>{t('uxRetry')}</button></div>
    : <div className="sub-status" role="status">{t('uxLoading')}</div>
}

function TopicIssue({ feed, run, initial, ...props }) {
  const { t } = useI18n()
  const current = run || feed.latest
  const [data,setData,retry] = usePapers(base + '/' + feed.id + (current ? '?run=' + encodeURIComponent(current) : ''))
  if (!data || data.error) return <LoadState data={data} retry={retry}/>
  if (!data.run) return feed.running ? null : <div className="sub-status">{t('subEmpty')}</div>
  return <Reader key={data.run} data={data} setData={setData} topic={feed.id} initial={initial} {...props}/>
}

function InboxView({ view, scope, create, ...props }) {
  const { t } = useI18n()
  const { feeds, busy } = props
  const [text,setText] = useState('')
  const [query,setQuery] = useState('')
  const [sort,setSort] = useState('latest')
  const [topic,setTopic] = useState(scope || '')
  const [pages,setPages] = useState([])
  const search = useRef(null)
  const versions = feeds.map(f => f.latest).sort().join(',')
  const [loaded,setLoaded] = useState(versions)
  const [, title, hint, empty] = views[view]
  const params = new URLSearchParams({ view, sort })
  if (query) params.set('q',query)
  if (topic) params.set('feed',topic)
  if (pages.length) params.set('after',pages.at(-1))
  const [data,setData,retry] = usePapers(base + '/inbox?' + params)
  useEffect(() => {
    if (query === text.trim()) return
    const timer = setTimeout(() => { setQuery(text.trim()); setPages([]) },220)
    return () => clearTimeout(timer)
  },[text,query])
  useEffect(() => {
    const find = e => {
      if (e.key !== '/' || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey ||
        e.target.closest?.('input,textarea,select,[contenteditable=true]') || document.querySelector('dialog[open]')) return
      e.preventDefault()
      search.current?.focus()
    }
    window.addEventListener('keydown',find)
    return () => window.removeEventListener('keydown',find)
  },[])
  function reload() {
    setPages([])
    setLoaded(versions)
    retry()
  }
  const articles = view === 'later' ? data?.articles?.filter(a => a.starred) : data?.articles
  const paging = (data?.more || pages.length > 0) && <div className="row sub-paging">
    <button className="ghost tiny" aria-label={t('subPrevPage')} disabled={!pages.length || busy} onClick={() => setPages(pages.slice(0,-1))}><ChevronLeft size={14}/></button>
    <small>{pages.length+1}</small>
    <button className="ghost tiny" aria-label={t('subNextPage')} disabled={!data?.more || busy} onClick={() => setPages([...pages,data.articles.at(-1).id])}><ChevronRight size={14}/></button>
  </div>
  const filtered = !!(topic || query)
  return <>
    <div className="sub-head sub-inbox-head">
      <div className="grow"><h1>{t(title)}</h1><div>{t(hint)}</div></div>
      <button onClick={reload} disabled={busy} className={loaded === versions ? 'ghost small' : 'small'}>
        <RefreshCw size={14}/>{t(loaded === versions ? 'subRefresh' : 'subNewPapers')}
      </button>
      <button className="primary" onClick={() => create()}><Plus size={15}/>{t('subNew')}</button>
    </div>
    <div className="sub-filters">
      <label><Search size={16}/><input ref={search} type="search" maxLength={160} aria-label={t('subSearch')} placeholder={t('subSearch')}
        value={text} onChange={e => setText(e.target.value)} onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); setText(''); e.target.blur() }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { setQuery(text.trim()); setPages([]); e.target.blur() }
        }}/><kbd>/</kbd></label>
      {text.trim() && <button onClick={() => create({name:text.trim().slice(0,80),query:text.trim()})}><Plus size={14}/>{t('subFollow')}</button>}
      <select value={topic} aria-label={t('subAllFeeds')} onChange={e => { setTopic(e.target.value); setPages([]) }}>
        <option value="">{t('subAllFeeds')}</option>
        {feeds.map(f => <option key={f.id} value={f.id}>{f.config.name}</option>)}
      </select>
      <select value={sort} aria-label={t('subSort')} onChange={e => { setSort(e.target.value); setPages([]) }}>
        <option value="latest">{t('subLatest')}</option><option value="score">{t('subBest')}</option>
      </select>
    </div>
    {!articles ? <LoadState data={data} retry={retry}/> : !articles.length ?
      <div className="sub-status" role="status"><p>{t(filtered ? 'subNoHits' : empty)}</p>
        {filtered && <button onClick={() => { setTopic(''); setText(''); setQuery(''); setPages([]) }}>{t('subClear')}</button>}
        {paging}
      </div> :
      <Reader key={data.url + data.attempt} data={{ ...data, articles }} setData={setData} search={search} paging={paging} {...props}/>}
  </>
}

function initialLocation() {
  const params = new URLSearchParams(location.search)
  const feed = params.get('feed')
  const view = params.get('view')
  return feed ? { feed, run:params.get('run'), article:params.get('article') } :
    { view: Object.hasOwn(views,view) ? view : 'all', scope:params.get('topic') }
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
  const allowance = me.account?.limits?.aiTokens
  const [current,setCurrent] = useState(initialLocation)
  const [collections,setCollections] = useState([])
  const [dest,setDest] = useState('')
  const [editor,setEditor] = useState(null)
  const [remove,setRemove] = useState(false)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const feed = feeds?.find(f => f.id === current.feed)
  const view = current.view || 'all'
  const scope = feeds?.find(f => f.id === current.scope)?.id
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const id = ++seq.current
    const data = await get(base)
    if (id === seq.current) {
      if (Number.isFinite(data.serverTime)) setAnchor({ms:data.serverTime,at:performance.now()})
      setFeeds(data.feeds)
      setAi(data.ai)
      setWeight(data.outputWeight ?? 4)
    }
  }, [])
  useEffect(() => {
    refresh().catch(e => setError(e.message))
    get('/api/library').then(data => { setDest(data.personal); setCollections(data.collections.filter(c => c.role !== 'viewer')) }).catch(e => setError(e.message))
  }, [refresh])
  const running = feeds?.some(f => f.running)
  useEffect(() => {
    const update = () => { if (!document.hidden) refresh().catch(e => setError(e.message)) }
    const timer = setInterval(update, running ? 1800 : 30000)
    document.addEventListener('visibilitychange',update)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange',update) }
  }, [running,refresh])
  useEffect(() => {
    if (!feeds) return
    const params = new URLSearchParams()
    if (feed) {
      params.set('feed',feed.id)
      if (current.run) params.set('run',current.run)
      if (current.article) params.set('article',current.article)
    } else {
      if (view !== 'all') params.set('view',view)
      if (scope) params.set('topic',scope)
    }
    history.replaceState(null, '', '/subscriptions' + (params.size ? '?' + params : ''))
  }, [feed?.id,view,scope,current,!!feeds])
  const choose = location => { setError(''); setCurrent(location) }
  const act = async task => {
    setBusy(true)
    setError('')
    try { await task() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const run = async id => {
    await post(base + '/' + id + '/run')
    choose({ feed:id })
    await refresh()
  }
  const [restart,setRestart] = useState(0)
  const create = values => setEditor({config:subscriptionDraft(lang,localZone,now),message:values?.query || ''})
  const save = async form => {
    const { id } = editor?.id ? await put(base + '/' + editor.id,form) : await post(base,form)
    setEditor(null)
    choose({ feed:id })
    await refresh()
    if (!editor?.id) await act(() => run(id))
  }
  const path = base + '/' + feed?.id
  const locked = busy || feed?.running
  const reader = { collections, dest, setDest, busy, act, refresh, feeds, localZone, allowance }
  return <div className="page subscriptions">
    <Header me={me} config={config}/>
    {error && <div role="alert" className="error-box">{error} <button onClick={() => act(refresh)}>{t('uxRetry')}</button></div>}
    {!feeds ? <div className="sub-status">{t('uxLoading')}</div> : !feeds.length ? <Editor key={restart} inline initial={{config:subscriptionDraft(lang,localZone,now)}} hasAi={ai} allowance={allowance} weight={weight} localZone={localZone} now={now} onClose={() => setRestart(v => v+1)} onSave={save}/> :
      <div className="sub-shell">
        <aside>
          <nav className="sub-views" aria-label={t('subscriptions')}>
            {Object.entries(views).map(([key,[Icon,name]]) => {
              const count = feeds.reduce((n,f) => n + f[key === 'all' ? 'total' : key], 0)
              return <button key={key} aria-label={t(name)} className={!feed && view === key ? 'active' : ''} disabled={busy} onClick={() => choose({ view:key })}>
                <Icon size={16}/>{t(name)}<b>{count}</b>
              </button>
            })}
          </nav>
          <div className="row between sub-topics"><h3>{t('subMine')}</h3>{feed && <button className="ghost small" aria-label={t('subNew')} onClick={() => create()}><Plus size={17}/></button>}</div>
          <div className="sub-feeds">{feeds.map(f => <div key={f.id} className={f.id === feed?.id ? 'active' : ''}>
            <button disabled={busy} onClick={() => choose({feed:f.id})}>
              {f.running ? <Loader2 size={16} className="spin"/> : f.next ? <Rss size={15}/> : <Pause size={15}/>}
              <span className="ellipsis">{f.config.name}</span>
            </button>
            {f.unread > 0 && <button className="sub-count" disabled={busy} title={t('subTopicUnread')} aria-label={f.config.name + ' · ' + t('subTopicUnread')}
              onClick={() => choose({view:'unread',scope:f.id})}>{f.unread}</button>}
          </div>)}</div>
        </aside>
        <main>
          {!feed ? <InboxView key={view + (scope || '')} {...reader} view={view} scope={scope} create={create}
            jump={a => choose({feed:a.feed,run:a.run,article:a.id})}/> : <>
            <div className="sub-head">
              <div className="grow"><h1>{feed.config.name}</h1>
                <div className="sub-next"><Clock3 size={13}/>{feed.next ? <>
                  <span>{frequency(feed.config,t)} {feed.config.time} · {feed.config.timeZone}</span>
                  <span>{t('subNext')} {zonedStamp(feed.next,localZone)} {localZone === feed.config.timeZone ? '' : localZone}</span>
                </> : t('subPaused')}</div>
              </div>
              <div className="row gap-s wrap">
                <button disabled={locked} onClick={() => setEditor(feed)}><SlidersHorizontal size={14}/>{t('subEdit')}</button>
                <button className="primary" disabled={locked} onClick={() => act(() => run(feed.id))}><RefreshCw size={14} className={feed.running ? 'spin' : ''}/>{t(feed.running ? 'subBusy' : 'subRun')}</button>
                <button className="ghost small" disabled={locked} onClick={() => act(async () => { await put(path,{ ...feed.config, enabled: !feed.next }); await refresh() })} title={t(feed.next ? 'subPause' : 'subResume')}>{feed.next ? <Pause size={15}/> : <Play size={15}/>}</button>
                <button className="ghost small" disabled={locked} onClick={() => setRemove(true)} title={t('delete')}><Trash2 size={15}/></button>
              </div>
            </div>
            {feed.running && <div className="notice-box" role="status">{t('subWait')}</div>}
            <TopicIssue {...reader} feed={feed} run={current.run} initial={current.article} onIssue={run => choose({feed:feed.id,run})}/>
          </>}
        </main>
      </div>}
    {editor?.config && <Editor initial={editor} hasAi={ai} allowance={allowance} weight={weight} localZone={localZone} now={now} onClose={() => setEditor(null)} onSave={save}/>}
    {remove && <ConfirmAction title={t('subRemove')} detail={t('subKeep')} action={t('delete')} onClose={() => setRemove(false)} onConfirm={async () => { await del(path); await refresh(); choose({view:'all'}) }}/>}
  </div>
}
