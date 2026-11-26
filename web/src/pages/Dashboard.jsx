import { useEffect, useRef, useState } from 'react'
import { BookOpen, Briefcase, Copy, FileUp, FlaskConical, GraduationCap, LogOut, Plus, Trash2, Trophy, UserRound } from 'lucide-react'
import { api, connectPersonEvents, del, get, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import './templates.css'

/** Template groups of the gallery (lib/templates.mjs), in the order the server lists them. */
const GROUPS = {
  paper: { zh: '论文', en: 'Paper', icon: FlaskConical },
  application: { zh: '申请', en: 'Application', icon: GraduationCap },
  thesis: { zh: '学位论文', en: 'Thesis', icon: BookOpen },
  contest: { zh: '竞赛', en: 'Contest', icon: Trophy },
  career: { zh: '求职', en: 'Career', icon: Briefcase },
}

export function Header({ me, config, children }) {
  const { t, lang, setLang } = useI18n()
  return (
    <header className="topbar">
      <a className="brand-row" href="/" onClick={event => { event.preventDefault(); navigate('/') }}>
        <span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span>
      </a>
      <nav className="topnav">
        <button className={`ghost small ${location.pathname === '/' ? 'active' : ''}`} onClick={() => navigate('/')}>{t('projects')}</button>
        <button className={`ghost small ${location.pathname.startsWith('/library') ? 'active' : ''}`} onClick={() => navigate('/library')}>{t('library')}</button>
      </nav>
      <div className="grow">{children}</div>
      <button className="ghost small" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t('language')}</button>
      <button className="ghost small" onClick={() => navigate('/account')}><UserRound size={15} />{me.user.name}</button>
    </header>
  )
}

export function Dashboard({ me, config, onSignOut }) {
  const { t, lang } = useI18n()
  const [projects, setProjects] = useState(null)
  const [templates, setTemplates] = useState([])
  const [creating, setCreating] = useState(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const fileInput = useRef(null)

  const load = () => get('/api/projects').then(setProjects).catch(problem => setError(problem.message))
  useEffect(() => { load(); get('/api/templates').then(setTemplates).catch(() => {}) }, [])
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
  const pick = key => { setCreating(current => current === key && key !== 'blank' ? null : key); setName('') }

  async function create(event) {
    event.preventDefault()
    try {
      const fallback = templates.find(template => template.key === creating && template.key !== 'blank')?.name[lang] ?? 'Untitled'
      const { id } = await post('/api/projects', { name: name.trim() || fallback, template: creating })
      // The Reviewer panel of this project starts with the panel that reads such a document (ReviewerPanel.jsx).
      const reader = templates.find(template => template.key === creating)?.reader
      if (reader && reader !== 'paper') localStorage.setItem(`miraleaf.venue.${id}`, reader)
      navigate(`/project/${id}`)
    } catch (problem) { setError(problem.message) }
  }

  async function upload(event) {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const { id } = await api('POST', `/api/projects/import?name=${encodeURIComponent(file.name.replace(/\.zip$/i, ''))}`, file, { headers: { 'content-type': 'application/zip' } })
      navigate(`/project/${id}`)
    } catch (problem) { setError(problem.message) } finally { event.target.value = '' }
  }

  async function signOut() {
    try { await onSignOut() } catch (problem) { setError(problem.message) }
  }

  return (
    <div className="page">
      <Header me={me} config={config}>
        <span />
      </Header>
      <main className="dashboard">
        <div className="dashboard-head">
          <h1 className="serif">{t('projects')}</h1>
          <div className="row gap">
            <button className="primary" onClick={() => pick('blank')}><Plus size={16} />{t('blank')}</button>
            <button onClick={() => fileInput.current?.click()}><FileUp size={16} />{t('upload')}</button>
            <input ref={fileInput} type="file" accept=".zip,application/zip" hidden onChange={upload} />
            <button className="ghost" onClick={signOut} title={t('signOut')}><LogOut size={16} /></button>
          </div>
        </div>
        {groups.length > 0 && (
          <div className="template-row">
            {groups.map(([group, items]) => {
              const Icon = GROUPS[group].icon
              return (
                <div key={group} className="template-group">
                  <span className="template-label"><Icon size={13} />{GROUPS[group][lang] ?? GROUPS[group].en}</span>
                  {items.map(item => (
                    <button key={item.key} className={`small ${creating === item.key ? 'picked' : ''}`} aria-pressed={creating === item.key} title={item.about?.[lang] ?? ''} onClick={() => pick(item.key)}>{item.name[lang] ?? item.name.en}</button>
                  ))}
                </div>
              )
            })}
          </div>
        )}
        {creating === 'blank' && (
          <form className="inline-form card" onSubmit={create}>
            <input autoFocus placeholder={t('projectName')} value={name} onChange={event => setName(event.target.value)} />
            <button className="primary">{t('create')}</button>
            <button type="button" className="ghost" onClick={() => setCreating(null)}>{t('cancel')}</button>
          </form>
        )}
        {picked && (
          // A picked template: its pages as TeX sets them (bin/template-previews.mjs), what it is for, and its project's name.
          <form key={picked.key} className={`template-pick card ${picked.preview?.length ? '' : 'bare'}`} onSubmit={create} onKeyDown={event => { if (event.key === 'Escape') setCreating(null) }}>
            {picked.preview?.length > 0 && (
              <div className="template-pages">
                {picked.preview.map(page => <img key={`${picked.key}-${page}`} src={`/api/templates/${picked.key}/preview/${page}.webp`} alt={`${picked.name[lang] ?? picked.name.en} · ${page}`} draggable={false} />)}
              </div>
            )}
            <div className="template-pick-side">
              <h3 className="serif">{picked.name[lang] ?? picked.name.en}</h3>
              {picked.about && <p className="muted">{picked.about[lang] ?? picked.about.en}</p>}
              <input autoFocus placeholder={t('projectName')} value={name} onChange={event => setName(event.target.value)} />
              <div className="row gap">
                <button className="primary">{t('create')}</button>
                <button type="button" className="ghost" onClick={() => setCreating(null)}>{t('cancel')}</button>
              </div>
            </div>
          </form>
        )}
        {error && <div className="error-box">{error}</div>}
        {projects && projects.length === 0 && <div className="empty card"><p className="serif big">✦</p><p>{t('tagline')}</p></div>}
        {projects && projects.length > 0 && (
          <table className="project-table">
            <thead><tr><th>{t('projectName')}</th><th>{t('owner')}</th><th>{t('members')}</th><th>{t('updated')}</th><th /></tr></thead>
            <tbody>
              {projects.map(project => (
                <tr key={project.id} onClick={() => navigate(`/project/${project.id}`)}>
                  <td className="strong">{project.name}<span className={`role-pill ${project.role}`}>{t(project.role)}</span></td>
                  <td>{project.ownerName}</td>
                  <td>{project.members}</td>
                  <td className="muted">{relativeTime(project.updated, lang)}</td>
                  <td className="actions" onClick={event => event.stopPropagation()}>
                    <button className="ghost small" title={t('clone')} onClick={async () => { const { id } = await post(`/api/projects/${project.id}/clone`); navigate(`/project/${id}`) }}><Copy size={14} /></button>
                    {project.role === 'owner' && (
                      <button className="ghost small danger" title={t('delete')} onClick={async () => { if (confirm(`${t('delete')} “${project.name}”?`)) { await del(`/api/projects/${project.id}`); load() } }}><Trash2 size={14} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <footer className="foot muted small">
          Miraleaf {config.version} · {config.mode === 'selfhost' ? 'self-hosted · ' : config.siteName !== 'Miraleaf' ? `${config.siteName} · ` : ''}AGPL-3.0 · <a href={config.source} target="_blank" rel="noreferrer">{t('sourceCode')}</a> · <a href="/third-party-notices.txt" target="_blank" rel="noreferrer">{t('thirdPartyNotices')}</a>
        </footer>
      </main>
    </div>
  )
}
