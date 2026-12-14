import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronRight, CircleAlert, ExternalLink, Info, RefreshCw, Settings2 } from 'lucide-react'
import { get, put } from '../../api.js'
import { localize, useI18n } from '../../i18n.js'
import { FIGURE_FORMATS, LIMITS, STATEMENT_KEYS } from '../../../../shared/submission.js'
import { STATEMENTS } from '../../../../shared/wordcount.js'
import { useSubmissionDraft } from './useSubmissionDraft.js'
import './checks.css'

const POLL = 6000
const LEVELS = [['error', CircleAlert, 'checksErrors'], ['warn', AlertTriangle, 'checksWarnings'], ['info', Info, 'checksInfo'], ['ok', Check, 'checksPassed']]
const FORMAT_LABEL = { pdf: 'PDF', eps: 'EPS', tiff: 'TIFF', png: 'PNG', jpg: 'JPEG', svg: 'SVG' }
const number = value => Number(value ?? 0).toLocaleString('en-US')

/** The headings a structured abstract must have, typed as a list; saved when the field is left. */
function HeadsInput({ value, onCommit }) {
  const shown = Array.isArray(value) ? value.join(', ') : String(value ?? '')
  const [text, setText] = useState(shown)
  const focused = useRef(false)
  useEffect(() => { if (!focused.current) setText(shown) }, [shown])
  const commit = () => { focused.current = false; if (text.trim() !== shown) onCommit(text) }
  return <input className="small" placeholder="Background, Methods, Results" data-field="structuredAbstract" value={text} onFocus={() => { focused.current = true }} onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') event.target.blur() }} />
}

/**
 * Word counts and submission checks: what the paper holds, the journal's
 * rules it is measured against, and what does not meet them. The server
 * computes all of it (GET …/submission); this tab asks again while it is
 * open and gets "unchanged" until the text or the rules change.
 */
export function ChecksTab({ submissionDrafts, projectId, files = [], canEdit, onJump }) {
  const { t, lang } = useI18n()
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState({ sections: true, ok: false })
  const fingerprint = useRef(null)
  const busy = useRef(false)
  const savedVersion = useRef(0)
  const saveTimer = useRef(null)
  const pick = value => typeof value === 'string' ? value : value?.[lang] ?? value?.en ?? ''

  const accept = useCallback(data => {
    if (data.unchanged) return
    fingerprint.current = data.fingerprint
    setReport(data)
  }, [])

  const saved = useCallback(data => {
    ++savedVersion.current
    accept(data)
    setError('')
  }, [accept])
  const draft = useSubmissionDraft(submissionDrafts.queues, 'profile',
    (_, profile) => put(`/api/projects/${projectId}/submission/profile`, profile), saved)

  const load = useCallback(async (force = false) => {
    if (busy.current) return
    const version = savedVersion.current
    busy.current = true
    if (force) setLoading(true)
    try {
      const data = await get(`/api/projects/${projectId}/submission${!force && fingerprint.current ? `?have=${fingerprint.current}` : ''}`)
      if (version !== savedVersion.current) return
      accept(data)
      setError('')
    } catch (failure) { setError(localize(failure.message, lang)) } finally { busy.current = false; setLoading(false) }
  }, [projectId, accept, lang])

  // Text edits reach the server without an event of their own: ask again while the tab is in view.
  useEffect(() => {
    fingerprint.current = null
    load(true)
    const tick = () => { if (document.visibilityState === 'visible') load() }
    const timer = setInterval(tick, POLL)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [load])

  const fileKey = files.map(file => `${file.path}:${file.hash ?? file.size}`).join('|')
  useEffect(() => { if (fingerprint.current) load() }, [fileKey, load])

  useEffect(() => () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
      draft.save()
    }
  }, [draft])

  function change(next, now = false) {
    draft.change('profile', next)
    clearTimeout(saveTimer.current)
    const flush = () => { saveTimer.current = null; draft.save() }
    if (now) flush()
    else saveTimer.current = setTimeout(flush, 500)
  }
  const jump = finding => { if (finding.path && onJump) onJump(finding.path, finding.line ?? 1) }

  if (!report) return <div className="panel-scroll muted small">{error || '…'}</div>
  const { counts, findings, presets } = report
  const profile = draft.fields.get('profile') ?? report.profile
  const preset = presets.find(item => item.id === profile.preset)
  const limitOf = key => report.profile.limits[key]
  const over = (value, key) => limitOf(key) !== undefined && value > limitOf(key)
  const stat = (label, value, key, where) => (
    <button className={`ck-stat ${over(value, key) ? 'over' : ''}`} disabled={!where?.path} onClick={() => jump(where)} data-stat={key ?? label}>
      <span className="ck-stat-label">{label}</span>
      <span className="ck-stat-value">{number(value)}{limitOf(key) !== undefined && <span className="ck-stat-limit"> / {number(limitOf(key))}</span>}</span>
    </button>
  )
  const most = Math.max(1, ...counts.sections.map(section => section.words), counts.lead?.words ?? 0)
  const others = [['checksCaptions', counts.captions.words], ['checksFootnotes', counts.footnotes.words], ['checksCells', counts.tableCells.words], ['checksHeadings', counts.headings.words], ['checksStatements', counts.statements.words], ['checksAppendix', counts.appendix.words]].filter(([, words]) => words)
  const toggle = (list, key) => list.includes(key) ? list.filter(item => item !== key) : [...list, key]

  return (
    <div className="panel-scroll ck">
      <div className="row gap-s ck-profile">
        <select className="small grow" aria-label={t('checksProfile')} value={profile.preset} disabled={!canEdit}
          onChange={event => change(event.target.value === 'custom' ? { ...profile, preset: 'custom' } : presets.find(item => item.id === event.target.value).profile, true)}>
          <option value="custom">{t('checksCustom')}</option>
          {presets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {preset && preset.source.map(url => (
          <a key={url} className="button ghost tiny" href={url} target="_blank" rel="noreferrer" title={`${t('checksSource')} · ${t('checksChecked').replace('{date}', preset.checked)}\n${pick(preset.note)}`}><ExternalLink size={13} /></a>
        ))}
        {canEdit && <button className={`ghost tiny ${editing ? 'on' : ''}`} title={t('checksEdit')} aria-label={t('checksEdit')} onClick={() => setEditing(!editing)}><Settings2 size={14} /></button>}
        <button className="ghost tiny" title={t('checksRefresh')} aria-label={t('checksRefresh')} onClick={() => load(true)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
      </div>
      {error && <div className="error-box small">{error}</div>}

      {draft.error && <div role="alert" className="error-box small">{t('uxUnsaved')} · {localize(draft.error, lang)}
        <button className="tiny" onClick={draft.save}>{t('uxRetry')}</button>
        <button className="tiny" onClick={() => draft.discard('profile')}>{t('uxDiscard')}</button>
      </div>}
      {!draft.error && (draft.fields.size || draft.pending || draft.saved) ? <div className="muted small" role="status">{t(draft.fields.size || draft.pending ? 'uxSaving' : 'uxSaved')}</div> : null}
      {editing && canEdit && (
        <div className="ck-editor">
          <div className="ck-grid">
            {LIMITS.map(limit => (
              <label key={limit.key} className="ck-field">
                <span title={limit[lang] ?? limit.en}>{limit[lang] ?? limit.en}</span>
                <input className="small" type="number" min="1" inputMode="numeric" data-limit={limit.key} value={profile.limits[limit.key] ?? ''}
                  onChange={event => { const limits = { ...profile.limits }; if (event.target.value === '') delete limits[limit.key]; else limits[limit.key] = Number(event.target.value); change({ ...profile, limits }) }} />
              </label>
            ))}
          </div>
          <h4 className="section-label">{t('checksRequired')}</h4>
          <div className="ck-chips">
            {STATEMENT_KEYS.map(key => (
              <button key={key} className={`tiny ${profile.statements.includes(key) ? 'on' : ''}`} data-statement={key} onClick={() => change({ ...profile, statements: toggle(profile.statements, key) }, true)}>{STATEMENTS[key][lang] ?? STATEMENTS[key].en}</button>
            ))}
          </div>
          <h4 className="section-label">{t('checksFigureRules')}</h4>
          <div className="ck-chips">
            {FIGURE_FORMATS.map(format => (
              <button key={format} className={`tiny ${profile.figures.formats.includes(format) ? 'on' : ''}`} onClick={() => change({ ...profile, figures: { ...profile.figures, formats: toggle(profile.figures.formats, format) } }, true)}>{FORMAT_LABEL[format]}</button>
            ))}
          </div>
          <div className="ck-grid">
            <label className="ck-field"><span>{t('checksMinDpi')}</span>
              <input className="small" type="number" min="1" data-figure="minDpi" value={profile.figures.minDpi ?? ''} onChange={event => change({ ...profile, figures: { ...profile.figures, minDpi: event.target.value === '' ? null : Number(event.target.value) } })} /></label>
            <label className="ck-field"><span>{t('checksMaxMb')}</span>
              <input className="small" type="number" min="0" step="0.5" data-figure="maxMb" value={profile.figures.maxMb ?? ''} onChange={event => change({ ...profile, figures: { ...profile.figures, maxMb: event.target.value === '' ? null : Number(event.target.value) } })} /></label>
          </div>
          <label className="ck-field wide"><span>{t('checksStructured')}</span>
            <HeadsInput value={profile.structuredAbstract} onCommit={heads => change({ ...profile, structuredAbstract: heads }, true)} /></label>
          <label className="row gap-s small ck-check"><input type="checkbox" checked={profile.anonymous} onChange={event => change({ ...profile, anonymous: event.target.checked }, true)} />{t('checksAnonymous')}</label>
        </div>
      )}

      <div className="ck-stats">
        {stat(t('checksAbstract'), counts.abstract?.words ?? 0, 'abstractWords', counts.abstract)}
        {stat(t('checksBody'), counts.body.words, 'mainWords')}
        {stat(t('checksTitle'), counts.title?.chars ?? 0, 'titleChars', counts.title)}
        {stat(t('checksFigures'), counts.figures, 'figures')}
        {stat(t('checksTables'), counts.tables, 'tables')}
        {stat(t('checksEquations'), counts.equations)}
        {stat(t('checksRefs'), counts.references, 'references')}
        {stat(t('checksKeywords'), counts.keywords?.count ?? 0, 'keywordsMax', counts.keywords)}
        {(counts.pages || limitOf('pages') !== undefined) && (
          <button className={`ck-stat ${counts.pages && over(counts.pages.count, 'pages') ? 'over' : ''}`} disabled data-stat="pages" title={!counts.pages ? t('checksPagesNone') : counts.pages.stale ? t('checksPagesStale') : t('checksPagesBuilt')}>
            <span className="ck-stat-label">{t('checksPages')}</span>
            <span className="ck-stat-value">{counts.pages ? `${number(counts.pages.count)}${counts.pages.stale ? '*' : ''}` : '–'}{limitOf('pages') !== undefined && <span className="ck-stat-limit"> / {number(limitOf('pages'))}</span>}</span>
          </button>
        )}
      </div>
      {counts.total.cjk > 0 && <div className="muted small ck-mix" data-mix>{t('checksCjk')} {number(counts.total.cjk)}{counts.total.punct > 0 && ` (${t('checksPunct')} ${number(counts.total.punct)})`} · {t('checksLatin')} {number(counts.total.latin)}</div>}
      {others.length > 0 && <div className="muted small ck-mix">{others.map(([key, words]) => `${t(key)} ${number(words)}`).join(' · ')}</div>}

      {(counts.sections.length > 0 || counts.lead) && (
        <>
          <button className="ghost ck-fold section-label" onClick={() => setOpen({ ...open, sections: !open.sections })}>{open.sections ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{t('checksSections')}</button>
          {open.sections && (
            <div className="ck-sections">
              {counts.lead && <div className="ck-section"><span className="grow ellipsis muted">{t('checksBefore')}</span><span className="ck-words">{number(counts.lead.words)}</span><span className="ck-bar"><i style={{ width: `${counts.lead.words / most * 100}%` }} /></span></div>}
              {counts.sections.map((section, index) => (
                <button key={index} className={`ck-section ghost ${section.kind}`} disabled={!section.path} onClick={() => jump(section)}>
                  <span className="grow ellipsis">{section.title || t('checksAppendix')}</span>
                  <span className="ck-words">{number(section.words)}</span>
                  <span className="ck-bar"><i style={{ width: `${section.words / most * 100}%` }} /></span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {LEVELS.map(([level, Icon, title]) => {
        const items = findings.filter(finding => finding.level === level)
        if (!items.length) return null
        const folded = level === 'ok' && !open.ok
        return (
          <div key={level} className={`ck-group ${level}`} data-level={level}>
            <button className="ghost ck-fold section-label" disabled={level !== 'ok'} onClick={() => setOpen({ ...open, ok: !open.ok })}>
              {level === 'ok' ? (folded ? <ChevronRight size={12} /> : <ChevronDown size={12} />) : <Icon size={12} />}{t(title)} <span className="ck-count">{items.length}</span>
            </button>
            {!folded && items.map(finding => (
              <button key={finding.id} className="ck-finding ghost" data-finding={finding.id} disabled={!finding.path} onClick={() => jump(finding)} title={finding.path ? `${finding.path}:${finding.line}` : undefined}>
                <Icon size={13} className="ck-icon" />
                <span className="grow"><span className="strong">{pick(finding.label)}</span>{finding.detail && <span className="ck-detail"> {pick(finding.detail)}</span>}</span>
                {finding.path && <span className="ck-where muted">{finding.path.split('/').pop()}:{finding.line}</span>}
              </button>
            ))}
          </div>
        )
      })}
      {!findings.some(finding => finding.level !== 'ok') && <div className="ck-clear small"><Check size={13} />{t('checksNone')}</div>}
    </div>
  )
}
