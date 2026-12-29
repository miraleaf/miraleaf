import { useEffect, useMemo, useRef, useState } from 'react'
import { Rss } from 'lucide-react'
import { zipSync } from 'fflate'
import { FolderKanban, Library, Settings2, Star, Users, LayoutTemplate, FileText, Search, X, ChevronDown, ChevronUp, ArrowRight, BookOpen, Briefcase, Copy, FileUp, FlaskConical, GraduationCap, LogOut, Plus, Trash2, Trophy } from 'lucide-react'
import { api, connectPersonEvents, del, get, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { bridge, opensNewWindow } from '../desktop.js'
import { slot } from '../plugins.js'
import { useVisitorLogin } from '../components/VisitorSession.jsx'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { DesktopUpdate } from '../components/DesktopUpdate.jsx'
import { DesktopWindowButton } from '../components/DesktopWindowButton.jsx'
import { LibraryPicker } from '../components/ProjectLibrary.jsx'
import { TemplateShelf } from '../components/TemplateShelf.jsx'
import { changeSummary, difference, lastProgress, recentProject, reminder } from '../writingReturn.js'
import './templates.css'

/** Template groups of the gallery (lib/templates.mjs), in the order the server lists them. */
const GROUPS = {
  paper: { zh: '论文', en: 'Paper', icon: FlaskConical },
  thesis: { zh: '学位论文', en: 'Thesis', icon: BookOpen },
  application: { zh: '申请', en: 'Application', icon: GraduationCap },
  contest: { zh: '竞赛', en: 'Contest', icon: Trophy },
  career: { zh: '求职', en: 'Career', icon: Briefcase },
}

export function Header({ me, config, children, title, draft, busy }) {
  const { t } = useI18n()
  const visitorLogin = useVisitorLogin()
  const section = location.pathname.startsWith('/account') ? 'account' : location.pathname.startsWith('/library') ? 'library'
    : location.pathname.startsWith('/subscriptions') ? 'subscriptions' : 'projects'
  const pageTitle = title || t(section)
  useEffect(() => {
    document.title = `${pageTitle} · ${config.siteName}`
    return () => { document.title = config.siteName }
  }, [pageTitle, config.siteName])
  return (
    <header className="topbar app-header" data-updates={bridge?.updates || bridge?.info ? '' : undefined}>
      <a className="brand-row" href="/" onClick={event => { event.preventDefault(); navigate('/') }}>
        <span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span>
      </a>
      <nav className="topnav">
        {[['subscriptions', '/subscriptions', Rss, 'subscriptions'], ['library', '/library', Library, 'navLibrary'], ['projects', '/', FolderKanban, 'navWrite']].map(([key, path, Icon, label]) =>
          <button key={key} aria-current={section === key ? 'page' : undefined} className={`ghost small ${section === key ? 'active' : ''}`}
            onClick={event => {
              if (opensNewWindow(event)) window.open(path, '_blank', 'noopener')
              else navigate(path)
            }}><Icon size={16} />{t(label)}</button>)}
      </nav>
      <div className="grow">{children}</div>
      <DesktopUpdate draft={draft} busy={busy} />
      <DesktopWindowButton href="/" label="desktopNewWindow" />
      <button className="ghost small account-trigger" aria-current={location.pathname.startsWith('/account') ? 'page' : undefined} title={t('account')} aria-label={t('account')} onClick={visitorLogin || (() => navigate('/account'))}>
        <span className="user-monogram">{[...me.user.name][0]?.toUpperCase()}</span><span className="ellipsis">{me.user.name}</span><Settings2 size={15} />
      </button>
    </header>
  )
}

// Parameterised curves keep the paper motif sharp at every width.
function PaperLines() {
  return <svg className="paper-lines" viewBox="0 0 720 220" preserveAspectRatio="none" aria-hidden="true" fill="none">
    {Array.from({ length: 38 }, (_, i) => <path key={i} stroke="currentColor" strokeWidth=".8"
      d={`M0 ${260 - i * 3.8} C180 ${210 + i * 4},220 ${-126 + i * 7},420 ${100 + i * 3} S630 ${250 - i * 9},760 ${20 - i * 3}`} />)}
  </svg>
}

export function Dashboard({ me, config, onSignOut, draft, onDismissVisitorHint }) {
  const ProjectListTools = !me.user.visitor && slot('ProjectListTools')
  const [ending, setEnding] = useState(false)
  const { t, lang } = useI18n()
  const [projects, setProjects] = useState(null)
  const [templates, setTemplates] = useState([])
  const [showTemplates, setShowTemplates] = useState(false)
  const [creating, setCreating] = useState(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [imported, setImported] = useState(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState('')
  const [dragging, setDragging] = useState(false)
  const [hasDraft, setHasDraft] = useState(draft.current !== null)
  const fileInput = useRef(null)
  const search = useRef(null)
  const trigger = useRef(null)
  const [templateError, setTemplateError] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [removing, setRemoving] = useState(null)
  const [filter, setFilter] = useState('uxAllProjects')
  const [sort, setSort] = useState('updated')
  const starKey = `miraleaf.starred.${me.user.id}`
  const [stars, setStars] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem(starKey))) } catch { return new Set() }
  })
  function star(id) {
    const next = new Set(stars)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setStars(next)
    try { localStorage.setItem(starKey, JSON.stringify([...next])) } catch { /* Session only. */ }
  }
  const results = (projects ?? []).filter(item => {
    if (filter === 'uxStarred' && !stars.has(item.id)) return false
    if (filter === 'uxShared' && item.role === 'owner') return false
    return `${item.name} ${item.ownerName}`.toLowerCase().includes(query.trim().toLowerCase())
  }).sort((a, b) => sort === 'updated' ? Date.parse(b.updated) - Date.parse(a.updated) : a[sort].localeCompare(b[sort], lang, { numeric: true }))
  const recent = useMemo(() => recentProject(me.user.id, projects), [me.user.id, projects])
  const [activity, setActivity] = useState(null)
  useEffect(() => {
    const before = recent && lastProgress(me.user.id, recent.id)
    if (!before) return
    let live = true
    get(`/api/projects/${recent.id}/progress?after=${before.head}`).then(next => {
      if (live) setActivity({ id: recent.id, changes: difference(before, next) })
    }).catch(() => {})
    return () => { live = false }
  }, [recent, me.user.id])
  const activityText = useMemo(() => new Map((projects ?? []).map(project => [
    project.id, reminder(me.user.id, project, lang === 'zh',
      activity?.id === project.id ? changeSummary(activity.changes, lang === 'zh') : undefined),
  ])), [me.user.id, lang, projects, activity])
  const [libraries, setLibraries] = useState([])
  const [collection, setCollection] = useState(null)
  const [loadedCollection, setLoadedCollection] = useState(null)
  const waitingForScope = !!collection && collection.collectionId !== loadedCollection
  useEffect(() => {
    setCollection(null)
    if (!creating || me.user.visitor) return
    let live = true
    get('/api/library').then(data => { if (live) setLibraries(data.collections.filter(item => item.role === 'owner')) }).catch(() => {})
    return () => { live = false }
  }, [creating, me.user.id])
  const libraryPicker = libraries.length > 0 && <div className="create-library">
    <LibraryPicker libraries={libraries} value={collection} change={setCollection} busy={!!busy} onLoaded={setLoadedCollection} />
  </div>
  const loadTemplates = () => get('/api/templates').then(items => { setTemplates(items); setTemplateError(false) }).catch(() => setTemplateError(true))

  const load = () => get('/api/projects').then(items => { setProjects(items); setLoadError('') }).catch(problem => setLoadError(problem.message))
  useEffect(() => { load(); loadTemplates() }, [])
  useEffect(() => {
    const onKey = event => {
      if (event.defaultPrevented || event.isComposing || !search.current || document.querySelector('dialog[open]')) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        search.current.focus()
        search.current.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Projects joined, left, renamed or deleted elsewhere (an invitation accepted in a browser while the desktop app shows
  // this list, another tab, another member): the server says so on one's own socket, and the list is read again. Also
  // each time the socket opens (a change between the first read and the socket would be missed otherwise, and so would
  // one while the computer slept) and when the window comes back.
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => connectPersonEvents(event => {
    if (event.type === 'projects' || event.type === 'connected') loadRef.current()
  }), [])
  useEffect(() => {
    let last = Date.now()
    const again = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 1000) return
      last = Date.now()
      loadRef.current()
    }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again) }
  }, [])
  // The blank project has its own button; the rest are offered by group, those written in one language (a Chinese
  // thesis) only in that interface language.
  const offered = templates.filter(template => template.key !== 'blank' && (!template.lang || template.lang === lang))
  const groups = Object.keys(GROUPS).map(group => [group, offered.filter(template => template.group === group)]).filter(([, items]) => items.length)
  const picked = offered.find(template => template.key === creating)
  // A template the interface no longer offers after a change of language is put down.
  useEffect(() => { if (creating && creating !== 'blank' && templates.length && !picked) setCreating(null) }, [creating, picked, templates.length])
  function cancel() {
    setCreating(null)
    trigger.current?.focus()
  }

  function pick(event, key) {
    trigger.current = event.currentTarget
    if (creating === key) return cancel()
    setCreating(key)
    setError('')
  }

  function escape(event) {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && !busy) cancel()
  }

  async function run(label, action) {
    if (busy) return
    setError('')
    setBusy(label)
    try { await action() }
    catch (problem) { setError(problem.message) }
    finally { setBusy('') }
  }

  function create(key, title) {
    if (key === creating && waitingForScope) return
    run('uxCreating', async () => {
      const template = templates.find(template => template.key === key)
      const fallback = key === 'blank' ? t('uxBlank') : template.name[lang] ?? template.name.en
      const { id } = await post('/api/projects', { name: title.trim() || fallback, template: key })
      if (template?.reader && template.reader !== 'paper') localStorage.setItem(`miraleaf.venue.${id}`, template.reader)
      if (collection && key === creating) {
        try {
          await post(`/api/projects/${id}/library`, collection)
        } catch {
          // 项目创建已成功，进入该项目修复关联，避免再次创建。
          return navigate(`/project/${id}`, { writingProject: id, user: me.user.id, linkFailed: true })
        }
      }
      navigate(`/project/${id}`)
    })
  }

  // Single documents use the same validation, main-file detection and engine choice as an archive.
  function upload(files, fromDemo = false) {
    if (!files?.length) return
    const file = files[0]
    run(fromDemo ? 'uxSaving' : 'uxUploading', async () => {
      setImported(null)
      if (files.length !== 1 || !/\.(tex|zip)$/i.test(file.name)) throw new Error(t('uxFormat'))
      const tex = /\.tex$/i.test(file.name)
      if (file.size > 80 * 1024 * 1024) throw new Error(t('uxLimit'))
      if (tex && file.size > 1024 * 1024) throw new Error(t('uxTexLimit'))
      const data = tex ? zipSync({ [file.name]: new Uint8Array(await file.arrayBuffer()) }, { level: 0 }) : file
      const title = fromDemo ? t('uxSampleName') : file.name.replace(/\.(tex|zip)$/i, '').trim().slice(0, 160)
      const result = await api('POST', `/api/projects/import?name=${encodeURIComponent(title)}`, data, { headers: { 'content-type': 'application/zip' } })
      if (fromDemo) { draft.current = null; setHasDraft(false) }
      if ((result.projects?.length ?? 1) === 1 && !result.skippedCount && !result.refused?.length) return navigate(`/project/${result.id}`)
      setFilter('uxAllProjects')
      setImported(result)
      setQuery('')
      load()
    })
  }

  function drop(event) {
    event.preventDefault()
    setDragging(false)
    upload(event.dataTransfer.files)
  }

  async function signOut() {
    try { await onSignOut() } catch (problem) { setError(problem.message) }
  }

  return (
    <div className="page project-list" onDrop={drop}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}>
      {dragging && <div className="drop-project">{t('uxDrop')}</div>}
      <Header me={me} config={config} draft={!!creating && !!name} busy={busy} />
      <main className="dashboard">
        <div className="dashboard-head">
          <h1 className="serif">{t('projects')}</h1>
          <div className="row gap">
            {groups.length > 0 && (
              <button disabled={!!busy} aria-expanded={showTemplates} onClick={() => {
                setCreating(null)
                setShowTemplates(!showTemplates)
              }}>
                <LayoutTemplate size={16} />{t('uxTemplates')}{showTemplates ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
            <button disabled={!!busy} title={t('uxFormat')} onClick={() => fileInput.current?.click()}><FileUp size={16} />{t('uxUpload')}</button>
            <input ref={fileInput} type="file" accept=".tex,.zip,application/zip" hidden onChange={event => { upload(Array.from(event.target.files)); event.target.value = '' }} />
            <button className="primary" disabled={!!busy} onClick={event => pick(event, 'blank')}><Plus size={16} />{t('blank')}</button>
          </div>
        </div>
        {onDismissVisitorHint && <div className="visitor-hint">
          <span role="status">{t('visitorHint')}</span>
          <button className="ghost small" type="button" aria-label={t('uxClose')} onClick={onDismissVisitorHint}><X size={16} /></button>
        </div>}
        {busy && <p className="muted" role="status">{t(busy)}</p>}
        {error && <div className="error-box" role="alert">{error}</div>}
        {(loadError || templateError) && <p className="error-box" role="alert">{loadError || t('uxStartup')} <button onClick={() => { load(); loadTemplates() }}>{t('uxRetry')}</button></p>}
        {hasDraft && (
          <section className="card draft-banner">
            <h2>{t('uxResume')}</h2>
            <p>{t('uxResumeHint')}</p>
            <div className="row gap wrap">
              <button className="primary" disabled={!!busy} onClick={() => upload([new File([draft.current], 'planes.tex')], true)}>{t('uxSaveProject')}<ArrowRight size={14} /></button>
              <button disabled={!!busy} onClick={() => navigate('/demo')}>{t('uxDraft')}</button>
            </div>
          </section>
        )}
        {projects?.length === 0 && creating !== 'blank' && !hasDraft && !showTemplates && (
          <section className="card first-paper">
            <PaperLines />
            <div>
              <h2 className="serif">{t('uxStart')}</h2>
              <p>{t('uxStartHint')}</p>
              {offered.some(item => item.key === 'paper') && <button className="primary" disabled={!!busy} onClick={() => create('paper', '')}>{t('uxOpenSample')}<ArrowRight size={16} /></button>}
            </div>
            {offered.find(item => item.key === 'paper')?.preview?.length > 0 && <img alt="" src="/api/templates/paper/preview/1.webp" />}
          </section>
        )}
        {recent && !showTemplates && !creating && !hasDraft && (
          <section className="resume-paper">
            <PaperLines />
            <div>
              <div className="resume-byline"><FileText size={15} />{t('updated')} · {relativeTime(recent.updated, lang)}</div>
              <h2 className="ellipsis" title={recent.name}>{recent.name}</h2>
              <div className="resume-activity small">{activityText.get(recent.id)}</div>
            </div>
            <button onClick={() => navigate(`/project/${recent.id}`, { continueWriting: recent.id })}>{t(recent.role === 'viewer' ? 'open' : 'uxContinue')}<ArrowRight size={16} /></button>
          </section>
        )}
        {groups.length > 0 && showTemplates && creating !== 'blank' &&
          <TemplateShelf groups={groups} labels={GROUPS} creating={creating} busy={!!busy} pick={pick} />}
        {creating === 'blank' && (
          <form className="inline-form card" onSubmit={event => { event.preventDefault(); create(creating, name) }} onKeyDown={escape}>
            <input autoFocus maxLength={160} aria-label={t('projectName')} placeholder={t('projectName')} value={name} onChange={event => setName(event.target.value)} />
            <button className="primary" disabled={!!busy || waitingForScope}>{t('create')}</button>
            <button type="button" className="ghost" disabled={!!busy} onClick={cancel}>{t('cancel')}</button>
            {libraryPicker}
          </form>
        )}
        {picked && (
          // A picked template: its pages as TeX sets them (bin/template-previews.mjs), what it is for, and its project's name.
          <form key={picked.key} className={`template-pick card ${picked.preview?.length ? '' : 'bare'}`} onSubmit={event => { event.preventDefault(); create(creating, name) }} onKeyDown={escape}>
            {picked.preview?.length > 0 && (
              <div className="template-pages">
                {picked.preview.map(page => <img key={`${picked.key}-${page}`} src={`/api/templates/${picked.key}/preview/${page}.webp`} alt={`${picked.name[lang] ?? picked.name.en} · ${page}`} draggable={false} />)}
              </div>
            )}
            <div className="template-pick-side">
              <h3 className="serif">{picked.name[lang] ?? picked.name.en}</h3>
              {picked.about && <p className="muted">{picked.about[lang] ?? picked.about.en}</p>}
              <input autoFocus maxLength={160} aria-label={t('projectName')} placeholder={t('projectName')} value={name} onChange={event => setName(event.target.value)} />
              {libraryPicker}
              <div className="row gap">
                <button className="primary" disabled={!!busy || waitingForScope}>{t('create')}</button>
                <button type="button" className="ghost" disabled={!!busy} onClick={cancel}>{t('cancel')}</button>
              </div>
            </div>
          </form>
        )}
        {imported && (
          <div className="notice-box import-note" role="status" title={imported.skipped?.join('\n')}>
            {[
              imported.projects.length > 1 && t('importedProjects').replace('{n}', imported.projects.length),
              imported.skippedCount > 0 && t('importSkipped').replace('{n}', imported.skippedCount).replace('{names}', `${imported.skipped.slice(0, 4).join(', ')}${imported.skippedCount > 4 ? '…' : ''}`),
              imported.refused?.length > 0 && t('importRefused').replace('{n}', imported.refused.length),
            ].filter(Boolean).join(' · ')}
          </div>
        )}
        {!projects && !loadError && <p role="status">{t('uxLoading')}</p>}
        {projects?.length > 0 && (
          <div className="project-tools">
            <div className="project-filters">
              {['uxAllProjects', 'uxStarred', 'uxShared'].map(key =>
                <button key={key} className="ghost" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {key === 'uxStarred' ? <Star size={15} /> : key === 'uxShared' ? <Users size={15} /> : null}{t(key)}
                </button>)}
            </div>
            <div className="project-search">
            <Search size={16} />
            <input ref={search} type="search" aria-label={t('uxProjects')} placeholder={t('uxProjects')} aria-keyshortcuts="Meta+k Control+k"
              value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape') { event.preventDefault(); setQuery('') }
                if (event.key === 'Enter' && results.length) navigate(`/project/${results[0].id}`)
              }} />
            {query ? <button className="ghost tiny" aria-label={t('uxClear')} onClick={() => { setQuery(''); search.current.focus() }}><X size={15} /></button>
              : <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>}
            </div>
            <select value={sort} onChange={event => setSort(event.target.value)} aria-label={t('uxSort')}>
              <option value="updated">{t('updated')}</option>
              <option value="name">{t('projectName')}</option>
              <option value="ownerName">{t('owner')}</option>
            </select>
          </div>
        )}
        {projects?.length > 0 && !results.length && <div className="project-empty card" role="status">
          <Search size={22} /><p>{t(query.trim() ? 'uxNone' : filter === 'uxStarred' ? 'uxNoStars' : 'uxNoShared')}</p>
          <button onClick={() => { setQuery(''); setFilter('uxAllProjects') }}>{t('uxReset')}</button>
        </div>}
        {results.length > 0 && (
          <table className="project-table">
            <thead><tr><th>{t('projectName')}</th><th>{t('owner')}</th><th>{t('members')}</th><th>{t('updated')}</th><th /></tr></thead>
            <tbody>
              {results.map(project => (
                <tr key={project.id} onClick={() => navigate(`/project/${project.id}`)}>
                  <td className="strong"><div className="project-link">
                    <button className="ghost star-project" aria-pressed={stars.has(project.id)} title={t(stars.has(project.id) ? 'uxUnstar' : 'uxStar')}
                      onClick={event => { event.stopPropagation(); star(project.id) }}><Star size={16} fill={stars.has(project.id) ? 'currentColor' : 'none'} /></button>
                    <span className="document-icon"><FileText size={17} /></span>
                    <a href={`/project/${project.id}`} onClick={event => {
                    event.stopPropagation()
                    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); navigate(event.currentTarget.pathname) }
                  }}>{project.name}</a><span className={`role-pill ${project.role}`}>{t(project.role)}</span></div>
                    <div className="project-activity small">{activityText.get(project.id)}</div></td>
                  <td>{project.ownerName}</td>
                  <td><span className="row gap-s"><Users size={14} className="muted" />{project.members}</span></td>
                  <td className="muted">{relativeTime(project.updated, lang)}</td>
                  <td className="actions" onClick={event => event.stopPropagation()}>
                    <DesktopWindowButton href={`/project/${project.id}`} label="desktopProjectWindow" name={project.name} />
                    <button className="ghost small" title={t('clone')} disabled={!!busy} onClick={() => run('uxCreating', async () => { const { id } = await post(`/api/projects/${project.id}/clone`); navigate(`/project/${id}`) })}><Copy size={14} /></button>
                    {project.role === 'owner' && (
                      <button className="ghost small danger" title={t('delete')} disabled={!!busy} onClick={() => setRemoving(project)}><Trash2 size={14} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {ProjectListTools && <ProjectListTools me={me} projects={projects} />}
        {removing && <ConfirmAction title={t('uxDeleteProject')} detail={removing.name} action={t('delete')}
          onConfirm={async () => { await del(`/api/projects/${removing.id}`); await load() }} onClose={() => setRemoving(null)} />}
        <footer className="foot muted small">
          <button className="ghost small" onClick={me.user.visitor ? () => setEnding(true) : signOut}><LogOut size={14} />{t(me.user.visitor ? 'visitorExit' : 'signOut')}</button>
          {ending && <ConfirmAction title={t('visitorExitTitle')} detail={t('visitorExitHint')}
            action={t('visitorExit')} onConfirm={onSignOut} onClose={() => setEnding(false)} />}
          Miraleaf {config.version} · {config.mode === 'selfhost' ? 'self-hosted · ' : config.siteName !== 'Miraleaf' ? `${config.siteName} · ` : ''}AGPL-3.0 · <a href={config.source} target="_blank" rel="noreferrer">{t('sourceCode')}</a> · <a href="/third-party-notices.txt" target="_blank" rel="noreferrer">{t('thirdPartyNotices')}</a>
        </footer>
      </main>
    </div>
  )
}
