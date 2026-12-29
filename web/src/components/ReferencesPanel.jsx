import { linkName } from './ProjectLibrary.jsx'
import { readerPath } from './CitationHover.jsx'
import { ResearchTopics } from './ResearchTopics.jsx'
import { usage } from '../usage.js'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BookMarked, Check, FileDown, Library as LibraryIcon, Link2, Loader2, Quote, RefreshCw, Search, Settings2, ShieldCheck, X } from 'lucide-react'
import { get, post, put, watchAccount } from '../api.js'
import { DesktopWindowButton } from './DesktopWindowButton.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { bridge } from '../desktop.js'
import { citeCommand, entryIssues, paperIdentity, samePaper, targetName } from '@shared/bibformat.js'
import { venueLabel } from '@shared/venues.js'
import './references.css'

/**
 * A project's references, next to the paper: the library on one side — search
 * it, import a paper into the project's .bib as an entry written for the
 * submission target, cite it at the caret with a page when the source is a
 * book — and on the other what the .bib holds: what is cited, what is still a
 * preprint, what lacks a field, what the paper cites that no file defines.
 */

const stored = (key, initial) => { try { return localStorage.getItem(key) ?? initial } catch { return initial } }
const remember = (key, value) => { try { localStorage.setItem(key, value) } catch { /* private mode */ } }
const COMMANDS = { natbib: ['cite', 'citep', 'citet'], biblatex: ['cite', 'parencite', 'textcite'] }

const people = (names, count = names?.length ?? 0) => !names?.length ? '' : count > 2 ? `${names[0].split(/\s+/).pop()} et al.` : names.map(name => name.split(/\s+/).pop()).join(' & ')

export function ReferencesPanel({ libraryRevision, search, manuscript, userId, onPlaced, projectId, project, canEdit, refreshKey, onCite, citationPosition, onJump, onMount }) {
  const { t, lang } = useI18n()
  const [bib, setBib] = useState(null)
  const [tab, setTab] = useState(() => stored('miraleaf.refs.tab', 'library'))
  const [collections, setCollections] = useState([])
  const [sourceError, setSourceError] = useState('')
  const [reload, setReload] = useState(0)
  const [collection, setCollection] = useState('')
  const preferred = useRef(stored(`miraleaf.refs.source.${userId}.${projectId}`, ''))
  const [items, setItems] = useState(null)
  const searchBox = useRef(null)
  const processed = useRef(null)
  const [picked, setPicked] = useState(null)
  useEffect(() => {
    if (!search || !collections.length || search === processed.current) return
    processed.current = search
    const target = collections.find(c => c.id === search.collectionId) ?? collections.find(c => c.project) ?? collections.find(c => c.personal)
    if (target) { preferred.current = target.id; setCollection(target.id) }
    setTab('library')
    setQuery(search.query ?? '')
    setFilter('all')
    setPicked(search.itemId ?? null)
    if (!search.itemId) searchBox.current?.focus()
  }, [search, collections])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [pages, setPages] = useState({})
  const [busy, setBusy] = useState({})
  const [notes, setNotes] = useState({}) // item id or entry key → { tone, text }
  const [checks, setChecks] = useState({}) // entry key → the answer of a lookup
  const [command, setCommand] = useState(() => stored('miraleaf.refs.command', 'cite'))
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const statusTimer = useRef(null)
  const position = useRef(null)
  useLayoutEffect(() => {
    position.current = citationPosition
    return () => { position.current = null }
  }, [citationPosition])

  const loadBib = useCallback(() => get(`/api/projects/${projectId}/bibliography`).then(setBib).catch(problem => setError(problem.message)), [projectId])
  useEffect(() => { loadBib() }, [loadBib, refreshKey])
  // The audit of every entry against where its paper is recorded (lib/bibaudit.mjs): asked again while it runs.
  const [audit, setAudit] = useState(null)
  const loadAudit = useCallback(() => get(`/api/projects/${projectId}/bibliography/audit`).then(setAudit).catch(() => setAudit(null)), [projectId])
  useEffect(() => { loadAudit() }, [loadAudit, refreshKey])
  useEffect(() => {
    if (!audit?.running) return
    const timer = setTimeout(loadAudit, 2000)
    return () => clearTimeout(timer)
  }, [audit, loadAudit])
  const audited = useMemo(() => new Map((audit?.entries ?? []).map(entry => [`${entry.file}:${entry.key}`, entry])), [audit])
  const auditCall = async (path, body) => { try { setAudit(await post(`/api/projects/${projectId}/bibliography/audit${path}`, body)) } catch (problem) { setError(problem.message) } }
  useEffect(() => {
    let request = 0
    const load = async () => {
      const ticket = ++request
      const [data, context] = await Promise.all([get('/api/library'), canEdit && get(`/api/projects/${projectId}/library/context`)])
      if (ticket !== request) return
      const linked = !context || context.hidden ? [] : [
        ...context.collections.map(entry => ({ ...entry, name: linkName(entry, t) })),
        ...new Map(context.feeds.map(feed => [feed.id, { ...feed, name: t('subscriptions') + ' · ' + feed.name }])).values(),
      ].map(entry => ({ ...entry, id: 'project:' + entry.id, project: true, personal: false }))
      const all = [...linked, ...data.collections]
      setSourceError('')
      setCollections(all)
      setCollection(all.find(entry => entry.id === preferred.current)?.id ?? linked[0]?.id ?? data.personal)
    }
    let alive = true
    const refresh = () => load().catch(problem => {
      if (alive) { setItems(null); setSourceError(problem.message) }
    })
    refresh()
    const stop = bridge?.multiWindow && watchAccount(['library'], refresh)
    return () => { alive = false; request++; if (stop) stop() }
  }, [projectId, canEdit, libraryRevision, reload, lang])
  useEffect(() => {
    if (!collection || !collections.some(entry => entry.id === collection)) return
    let active = true
    const source = collection.startsWith('project:')
      ? `/api/projects/${projectId}/library/sources/${collection.slice(8)}`
      : `/api/library/collections/${collection}/items`
    get(source).then(list => {
      if (active) { setSourceError(''); setItems(list.filter(item => item.kind !== 'concept')) }
    }).catch(problem => { if (active) { setItems(null); setSourceError(problem.message) } })
    return () => { active = false }
  }, [collection, collections, projectId])
  useEffect(() => setItems(null), [collection])
  useEffect(() => remember('miraleaf.refs.tab', tab), [tab])
  useEffect(() => remember('miraleaf.refs.command', command), [command])

  const say = text => { setStatus(text); clearTimeout(statusTimer.current); statusTimer.current = setTimeout(() => setStatus(''), 6000) }
  const note = (id, tone, text) => setNotes(old => ({ ...old, [id]: text ? { tone, text } : undefined }))
  const working = (id, on) => setBusy(old => ({ ...old, [id]: on }))

  /** The .bib entry of a library item, if the project has one: by DOI, arXiv id or title. */
  const entryOf = useCallback(item => {
    const identity = paperIdentity(item)
    return bib?.entries.find(entry => samePaper(entry, item, identity)) ?? null
  }, [bib])

  const shown = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (picked) return (items ?? []).filter(item => item.id === picked)
    return (items ?? []).filter(item => terms.every(term => `${item.title} ${(item.authors ?? []).join(' ')} ${item.citeKey ?? ''} ${item.venue ?? ''} ${item.date ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase().includes(term)))
  }, [items, query, picked])

  const counts = useMemo(() => ({
    all: bib?.entries.length ?? 0,
    uncited: bib?.nociteAll ? 0 : bib?.entries.filter(entry => !entry.cited).length ?? 0,
    preprint: bib?.entries.filter(entry => entry.preprint).length ?? 0,
    issues: bib?.entries.filter(entry => entry.missing.length).length ?? 0,
    undefined: bib?.undefined.length ?? 0,
  }), [bib])
  const entries = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (bib?.entries ?? []).filter(entry => (filter === 'all' || (filter === 'uncited' && !entry.cited) || (filter === 'preprint' && entry.preprint) || (filter === 'issues' && entry.missing.length))
      && terms.every(term => `${entry.key} ${entry.title} ${entry.authors.join(' ')} ${entry.venue} ${entry.year}`.toLowerCase().includes(term)))
  }, [bib, filter, query])

  async function importItem(item) {
    working(item.id, true)
    note(item.id)
    try {
      const answer = await post(`/api/projects/${projectId}/bibliography/import`, item.linked || item.article ? { projectItemId: item.id } : { itemIds: [item.id] })
      const result = answer.results[0]
      // The item became its published version on the way: a PDF this computer keeps under its old identity follows it.
      if (result.previousKey && bridge?.library?.rekey) await bridge.library.rekey(result.previousKey, result.itemKey).catch(() => {})
      if (result.status === 'added') {
        const unreachable = result.looked && !result.published && result.failures?.length
        note(item.id, result.preprint ? 'warn' : 'ok', [`${t('refsImported')} ${result.preprint ? t('refsAsPreprint') : result.looked ? t('refsAsPublished') : ''}`.trim(), unreachable ? t('refsUnreachable') : '',
          result.missing?.length ? `${t('libLacks')} ${result.missing.map(field => t(`refsField_${field}`)).join(lang === 'zh' ? '、' : ', ')}` : ''].filter(Boolean).join(' · '))
        if (result.published) setItems(await get(`/api/library/collections/${collection}/items`).then(list => list.filter(entry => entry.kind !== 'concept')))
      }
      await loadBib()
      return result
    } catch (problem) { note(item.id, 'error', problem.message); return null } finally { working(item.id, false) }
  }

  async function cite(item, entry) {
    if (busy[item.id]) return
    const place = key => {
      const state = onCite(citeCommand(key, { command, pages: pages[item.id] ?? '', target: bib?.target }), { save: !entry })
      if (state === 'inserted') usage('writing.cite')
      onPlaced?.(state)
      say(t(state === 'armed' ? 'refsArmed' : state === 'copied' ? 'refsCopied' : 'refsInserted'))
    }
    if (entry) return place(entry.key)
    // Only the project knows the final key. A failed import must leave the manuscript untouched.
    // A lookup can take seconds. Never insert into a different selection when it finishes.
    const start = citationPosition()
    const result = await importItem(item)
    if (!result || !position.current) { usage('writing.cite','error'); return }
    if (position.current() !== start) return note(item.id, 'warn', t('refsCaretMoved'))
    place(result.key)
  }

  async function check(key, apply = false) {
    working(key, true)
    try {
      const answer = await post(`/api/projects/${projectId}/bibliography/check`, { key, apply })
      setChecks(old => ({ ...old, [key]: answer }))
      if (answer.applied) await loadBib()
      return answer
    } catch (problem) { setChecks(old => ({ ...old, [key]: { found: false, failures: [problem.message] } })); return null } finally { working(key, false) }
  }
  async function checkAll() {
    for (const entry of bib.entries.filter(candidate => candidate.preprint && !checks[candidate.key])) await check(entry.key)
  }
  const replaceable = Object.entries(checks).filter(([key, answer]) => answer?.found && answer.changed && !answer.applied && bib?.entries.some(entry => entry.key === key))

  async function configure(change) {
    try { setBib(await put(`/api/projects/${projectId}/bibliography/settings`, change)) } catch (problem) { setError(problem.message) }
  }

  const target = bib?.targets.find(entry => entry.id === bib.target)
  const commands = COMMANDS[bib?.target === 'biblatex' ? 'biblatex' : 'natbib']
  const name = entry => (typeof entry.name === 'string' ? entry.name : entry.name[lang] ?? entry.name.en)
  return (
    <div className="panel refs">
      <div className="panel-head">
        <BookMarked size={15} /><span className="strong">{t('refs')}</span>
        {bib && (
          <select className="tiny refs-target" value={bib.chosen ?? ''} disabled={!canEdit} title={t('refsTarget')} onChange={event => configure({ target: event.target.value || null })}>
            <option value="">{t('refsAuto')} · {name(bib.targets.find(entry => entry.id === (bib.detected ?? 'plain')))}</option>
            {bib.targets.map(entry => <option key={entry.id} value={entry.id}>{name(entry)}</option>)}
          </select>
        )}
        <span className="grow" />
        {canEdit && <button className="ghost tiny refs-project-button" title={t('refsMount')} aria-label={t('refsMount')} onClick={onMount}><Link2 size={15} /></button>}
        <button className={`ghost tiny ${settings ? 'on' : ''}`} title={t('settings')} onClick={() => setSettings(value => !value)}><Settings2 size={14} /></button>
      </div>
      {settings && bib && (
        <div className="refs-settings">
          <label>{t('refsVenueForm')}
            <select className="tiny" value={bib.venue} disabled={!canEdit} onChange={event => configure({ venue: event.target.value === bibDefaultVenue(bib) ? null : event.target.value })}>
              {['official', 'abbr', 'short'].map(form => <option key={form} value={form}>{t(`refsVenue_${form}`)}</option>)}
            </select>
          </label>
          {bib.files.filter(file => file !== 'library.bib').length > 1 && (
            <label>{t('refsFile')}
              <select className="tiny" value={bib.own ?? ''} disabled={!canEdit} onChange={event => configure({ file: event.target.value })}>
                {bib.files.filter(file => file !== 'library.bib').map(file => <option key={file}>{file}</option>)}
              </select>
            </label>
          )}
          <label>{t('refsCommand')}
            <select className="tiny" value={commands.includes(command) ? command : 'cite'} onChange={event => setCommand(event.target.value)}>
              {commands.map(value => <option key={value} value={value}>\{value}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="refs-bar">
        <div className="segmented">
          <button className={tab === 'library' ? 'on' : ''} onClick={() => setTab('library')}><LibraryIcon size={12} />{t('refsLibrary')}</button>
          <button className={tab === 'paper' ? 'on' : ''} onClick={() => setTab('paper')}>{t('refsPaper')}{bib ? <span className="refs-count">{bib.entries.length}</span> : null}</button>
        </div>
        {tab === 'library' && collections.length > 1 && (
          <select className="tiny grow refs-collection" aria-label={t('refsLibrary')} value={collection} onChange={event => {
            setPicked(null)
            setCollection(event.target.value)
            preferred.current = event.target.value
            remember(`miraleaf.refs.source.${userId}.${projectId}`, event.target.value)
          }}>
            {[true, false].map(project => collections.some(c => !!c.project === project) && <optgroup key={String(project)} label={project ? t('refsMount') : t('refsLibrary')}>
              {collections.filter(c => !!c.project === project).map(entry => <option key={entry.id} value={entry.id}>{project ? (lang === 'zh' ? '项目 · ' : 'Project · ') : ''}{entry.personal ? t('libPersonal') : entry.name} ({entry.items})</option>)}
            </optgroup>)}
          </select>
        )}
        {tab === 'paper' && bib && <span className="small muted ellipsis grow" title={bib.own ?? ''}>{bib.own ?? t('refsNoBib')}</span>}
      </div>
      <div className="refs-search"><Search size={13} className="muted" /><input ref={searchBox} className="small" aria-label={t('refsSearch')} value={query} placeholder={t('refsSearch')} onChange={event => { setPicked(null); setQuery(event.target.value) }} />{query && <button className="ghost tiny" onClick={() => setQuery('')}><X size={11} /></button>}</div>
      {userId && <div className="refs-follow">
        <ResearchTopics manuscript={manuscript} entries={bib?.entries} user={userId}/>
        {tab === 'library' && picked && <button className="link small" onClick={() => setPicked(null)}>{lang === 'zh' ? '显示全部文献' : 'Show all papers'}</button>}
      </div>}
      {bib && bib.own && !bib.linked && <div className="refs-warn small" title={`\\bibliography{${bib.own.replace(/\.bib$/, '')}}`}><AlertTriangle size={12} />{t('refsNotLinked')} · <code>\bibliography{'{'}{bib.own.replace(/\.bib$/, '')}{'}'}</code></div>}
      {status && <div className="refs-status small">{status}</div>}
      {error && <div className="error-box small" onClick={() => setError('')}>{error}</div>}

      {tab === 'library' ? (
        <div className="panel-scroll refs-list">
          {sourceError && <div className="error-box small" role="alert">{sourceError} <button className="tiny" onClick={() => setReload(n => n + 1)}>{t('uxRetry')}</button></div>}
          {!sourceError && items === null && <div className="muted small refs-empty"><Loader2 size={13} className="spin" /></div>}
          {items?.length === 0 && <div className="muted small refs-empty">{t('refsEmpty')} · {bridge?.multiWindow
            ? <a className="link small" href="/library" target="_blank" rel="noopener noreferrer">{t('desktopLibraryWindow')}</a>
            : <button className="link small" onClick={() => navigate('/library')}>{t('refsOpenLibrary')}</button>}</div>}
          {items?.length > 0 && shown.length === 0 && <div className="muted small refs-empty">{t('refsNoMatch')}</div>}
          {shown.slice(0, 200).map(item => {
            const entry = entryOf(item)
            const issues = entryIssues(item, { target: bib?.target })
            const year = (item.date ?? '').slice(0, 4)
            const book = item.type === 'book' || item.type === 'chapter'
            return (
              <div key={item.id} className={`refs-item ${entry ? 'in' : ''}`}>
                <div className="refs-title" title={item.title}>{item.title}</div>
                <div className="refs-meta small muted">
                  <span className="ellipsis">{[people(item.authors?.length ? item.authors : item.editors), item.venue ? venueLabel(item.venue, year) : item.publisher ?? year, item.venue && !venueLabel(item.venue, year).endsWith(year) ? year : ''].filter(Boolean).join(' · ')}</span>
                  {issues.preprint && <span className="refs-tag warn">{t('refsPreprint')}</span>}
                  {entry && <span className="refs-tag ok" title={entry.file}><Check size={10} />{entry.key}{entry.cited ? ` ×${entry.cited}` : ''}</span>}
                  <span className="grow" />
                  {busy[item.id] && <Loader2 size={13} className="spin muted" />}
                  {!bridge?.multiWindow && <button className="ghost tiny" onClick={() => navigate(readerPath(item, projectId), { fromProject: projectId, user: userId })}>{t('libRead')}</button>}
                  <DesktopWindowButton href={readerPath(item, projectId)} label="desktopReadWindow" name={item.title} className="tiny">{t('libRead')}</DesktopWindowButton>
                  {/* A page for the citation: always at hand for a book, on the way for anything else. */}
                  {canEdit && <input className={`tiny refs-pages ${book || pages[item.id] ? 'shown' : ''}`} value={pages[item.id] ?? ''} placeholder={book ? '33-35' : 'p.'} title={t('refsPages')} aria-label={t('refsPages')} onChange={event => setPages(old => ({ ...old, [item.id]: event.target.value }))}
                    onKeyDown={event => { if (event.key === 'Enter') cite(item, entry) }} />}
                  {canEdit && !entry && <button className="tiny" disabled={busy[item.id]} title={t('refsImport')} onClick={() => importItem(item)}><FileDown size={12} />{t('refsImport')}</button>}
                  {/* The caret stays where it is in the paper while this is pressed. */}
                  {canEdit && <button className="tiny primary" disabled={busy[item.id]} onMouseDown={event => event.preventDefault()} onClick={() => cite(item, entry)}><Quote size={12} />{t('refsCite')}</button>}
                </div>
                {notes[item.id] && <div role={notes[item.id].tone === 'error' ? 'alert' : 'status'} className={`refs-note small ${notes[item.id].tone}`}>{notes[item.id].text}</div>}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="panel-scroll refs-list">
          {bib && (
            <div className="refs-filters">
              {[['all', 'refsAllEntries'], ['uncited', 'refsUncited'], ['preprint', 'refsPreprint'], ['issues', 'refsIssues']].filter(([value]) => value === 'all' || counts[value]).map(([value, label]) => (
                <button key={value} className={`chip-button ${filter === value ? 'active' : ''}`} onClick={() => setFilter(value)}>{t(label)} {counts[value]}</button>
              ))}
              <span className="grow" />
              {canEdit && counts.preprint > 0 && <button className="tiny" disabled={Object.values(busy).some(Boolean)} onClick={checkAll}><RefreshCw size={11} />{t('refsCheckAll')}</button>}
              {canEdit && replaceable.length > 1 && <button className="tiny primary" onClick={async () => { for (const [key] of replaceable) await check(key, true) }}>{t('refsReplaceAll')} {replaceable.length}</button>}
              {canEdit && bib.entries.length > 0 && (
                <button className="tiny" data-audit="run" disabled={audit?.running} title={audit?.lastRun ? `${Object.entries(audit.counts ?? {}).map(([status, count]) => `${t(`audit_${status}`)} ${count}`).join(' · ')}` : ''}
                  onClick={() => auditCall('', { again: false })}>{audit?.running ? <Loader2 size={11} className="spin" /> : <ShieldCheck size={11} />}{audit?.running ? t('auditRunning') : t('auditRun')}</button>
              )}
            </div>
          )}
          {bib?.undefined.length > 0 && filter === 'all' && (
            <div className="refs-undefined small">
              <AlertTriangle size={12} />{t('refsUndefined')}
              {bib.undefined.map(entry => <button key={entry.key} className="refs-tag error" title={t('refsLibrary')} onClick={() => { setTab('library'); setQuery(entry.key.replace(/\d{4}.*/, '')) }}>{entry.key}{entry.count > 1 ? ` ×${entry.count}` : ''}</button>)}
            </div>
          )}
          {(bib?.more > 0 || audit?.more > 0) && filter === 'all' && (
            <div className="muted small" data-refs="more" style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '2px 8px 4px' }}>
              <AlertTriangle size={12} />{[bib?.more > 0 && t('refsMore').replace('{n}', bib.more.toLocaleString()), audit?.more > 0 && t('refsAuditMore').replace('{n}', audit.more.toLocaleString())].filter(Boolean).join(' · ')}
            </div>
          )}
          {bib && bib.entries.length === 0 && <div className="muted small refs-empty">{t('refsNoEntries')}</div>}
          {entries.map(entry => {
            const answer = checks[entry.key]
            return (
              <div key={`${entry.file}:${entry.key}`} className={`refs-item ${entry.cited || bib.nociteAll ? '' : 'uncited'}`}>
                <div className="refs-keyline">
                  <button className="link refs-key" title={`${entry.file}:${entry.line}`} onClick={() => onJump(entry.file, entry.line)}>{entry.key}</button>
                  <span className="grow" />
                  {entry.cited > 0 ? <span className="refs-tag">×{entry.cited}</span> : !bib.nociteAll && <span className="refs-tag muted">{t('refsUncited')}</span>}
                  {canEdit && <button className="ghost tiny" title={`\\${command}{${entry.key}}`} onMouseDown={event => event.preventDefault()} onClick={() => say(t(({ armed: 'refsArmed', copied: 'refsCopied' })[onCite(citeCommand(entry.key, { command, target: bib.target }))] ?? 'refsInserted'))}><Quote size={12} /></button>}
                </div>
                <div className="refs-title" title={entry.title}>{entry.title || '—'}</div>
                {(() => {
                  const result = audited.get(`${entry.file}:${entry.key}`)
                  if (!result || result.status === 'unchecked') return null
                  const why = result.reason ?? result.fields?.map(field => `${field.field}: ${field.entry} → ${field.record}`).join('\n') ?? ''
                  return (
                    <div className="refs-actions" data-audit-status={result.status}>
                      <span className={`audit-badge ${result.status}`} title={why}>{t(`audit_${result.status}`)}</span>
                      {result.fields?.length > 0 && <span className="small muted ellipsis" title={why}>{result.fields.map(field => field.field).join(', ')}</span>}
                      <span className="grow" />
                      {canEdit && result.fix && <button className="tiny primary" onClick={() => auditCall('/fix', { key: entry.key })}>{t('auditFix')}</button>}
                      {canEdit && ['not-found', 'unverifiable', 'mismatch'].includes(result.status) && <button className="tiny ghost" onClick={() => auditCall('/confirm', { key: entry.key })}><Check size={11} />{t('auditConfirm')}</button>}
                      {canEdit && result.status === 'confirmed' && <button className="tiny ghost" onClick={() => auditCall('/confirm', { key: entry.key, confirmed: false })}>{t('auditUnconfirm')}</button>}
                    </div>
                  )
                })()}
                <div className="refs-meta small muted">
                  <span className="ellipsis">{[people(entry.authors, entry.authorCount), entry.venue, entry.venue.endsWith(entry.year) ? '' : entry.year].filter(Boolean).join(' · ')}</span>
                  {entry.missing.map(field => <span key={field} className="refs-tag error">{t('libLacks')} {t(`refsField_${field}`)}</span>)}
                  {entry.preprint && !answer?.applied && <span className="refs-tag warn">{t('refsPreprint')}</span>}
                </div>
                {(entry.preprint || entry.missing.length > 0 || answer) && (
                  <div className="refs-actions">
                    {answer?.found && answer.changed && !answer.applied && <span className="small refs-found ellipsis" title={answer.entry}>{t('refsFound')} · {answer.venue}</span>}
                    {answer && !answer.found && <span className="small muted ellipsis" title={(answer.failures ?? []).join('\n')}>{answer.failures?.length ? t('refsUnreachable') : t('refsNotFound')}</span>}
                    {answer?.applied && <span className="small refs-found"><Check size={11} /> {t('refsApplied')} · {answer.venue}</span>}
                    <span className="grow" />
                    {busy[entry.key] && <Loader2 size={13} className="spin muted" />}
                    {canEdit && !answer && <button className="tiny" disabled={busy[entry.key]} onClick={() => check(entry.key)}><RefreshCw size={11} />{t('refsFindPublished')}</button>}
                    {canEdit && answer?.found && answer.changed && !answer.applied && <button className="tiny primary" disabled={busy[entry.key]} onClick={() => check(entry.key, true)}>{t('refsReplace')}</button>}
                  </div>
                )}
                {answer?.found && answer.changed && !answer.applied && <pre className="refs-entry">{answer.entry}</pre>}
              </div>
            )
          })}
        </div>
      )}
      {target && <div className="refs-foot small muted ellipsis" title={bib.bst ?? ''}>{name(target)}{bib.bst ? ` · ${bib.bst}.bst` : ''} · {t(`refsVenue_${bib.venue}`)}</div>}
    </div>
  )
}

// The venue form a target uses when nothing was chosen: choosing it again clears the choice.
const TARGET_VENUE = { cvpr: 'short', ieee: 'abbr', nature: 'abbr' }
const bibDefaultVenue = bib => TARGET_VENUE[bib.target] ?? 'official'
