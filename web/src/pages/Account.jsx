import { useEffect, useState } from 'react'
import { localizedPath } from '@shared/public-pages.js'
import { ChartNoAxesColumn, Check, Copy, CreditCard, LockKeyhole, LogOut, Settings2, Shield, Users, X, Globe, BookOpen, KeyRound, Languages, Plug, Puzzle, Trash2 } from 'lucide-react'
import { GithubAccount } from '../components/GithubRepositories.jsx'
import { AgentPlugins } from '../components/AgentPlugins.jsx'
import { del, get, kTokens, patch, post, relativeTime } from '../api.js'
import { Feedback } from '../components/Feedback.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { Header } from './Dashboard.jsx'
import { desktopSession } from '../desktop.js'
import { slot } from '../plugins.js'
import { Meter } from '../components/Meter.jsx'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { RevokeDetails, TokenCreated } from '../components/TokenDetails.jsx'
import './account.css'

export function Account({ me, config, onSignOut, onChange }) {
  const ExperienceChoice = slot('ExperienceChoice')
  const AccountPlan = slot('AccountPlan')
  const AdminOverview = slot('AdminOverview')
  const AdminDirectory = slot('AdminDirectory')
  const AdminUserPlan = slot('AdminUserPlan')
  const { t, lang, setLang } = useI18n()
  const [agentLang, setAgentLang] = useState(me.user.agentLanguage ?? 'en')
  const [langError, setLangError] = useState('')
  const [account, setAccount] = useState(me.account)
  const [github, setGithub] = useState(null)
  const [tokens, setTokens] = useState([])
  const [plugins, setPlugins] = useState(false)
  const [projects, setProjects] = useState([])
  const [tokenForm, setTokenForm] = useState({ name: '', projectId: '', scope: 'ontology' })
  const [fresh, setFresh] = useState(null)
  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' })
  const [message, setMessage] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [users, setUsers] = useState(null)

  const hasPlans = AccountPlan && account.mode !== 'selfhost'
  const sections = [
    ['uxProfile', Settings2, '/account'],
    ...(hasPlans ? [['plansBilling', CreditCard, '/account/billing']] : []),
    ['tokens', KeyRound, '/account/tokens'],
    ...(me.user.isAdmin ? [['admin', Shield, '/account/admin']] : []),
  ]
  const path = location.pathname.replace(/\/$/, '')
  const section = sections.find(([, , url]) => url === path)?.[0] ?? 'uxProfile'
  const adminLabel = AdminDirectory ? 'adminDirectory' : 'admin'
  const title = t(section === 'admin' && AdminDirectory ? adminLabel : section === 'plansBilling' ? section : 'account')
  const [search, setSearch] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState('')
  const [tokenError, setTokenError] = useState('')
  const [copied, setCopied] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const visible = users?.filter(user => `${user.name} ${user.email}`.toLowerCase().includes(search.trim().toLowerCase()))

  const load = () => {
    setLoadError('')
    Promise.all([
      get('/api/account').then(setAccount),
      section === 'tokens' && get('/api/github/account').then(setGithub),
      section === 'tokens' && get('/api/tokens').then(setTokens),
      section === 'tokens' && get('/api/projects').then(setProjects),
      section === 'admin' && !AdminDirectory && get('/api/admin/users').then(setUsers),
    ]).catch(problem => setLoadError(problem.message))
  }
  useEffect(load, [section])

  async function createToken(event) {
    event.preventDefault()
    if (busy) return
    setBusy('token')
    setTokenError('')
    try {
      const created = await post('/api/tokens', { name: tokenForm.name.trim() || 'token', scope: tokenForm.scope, ...(tokenForm.projectId ? { projectId: tokenForm.projectId } : {}) })
      const mcp = ['agent', 'full'].includes(tokenForm.scope)
        ? location.origin + (tokenForm.projectId ? `/api/sdk/projects/${tokenForm.projectId}/mcp` : '/api/sdk/mcp') : null
      setCopied(false)
      setFresh({ id: created.id, token: created.token, mcp })
      setTokenForm(form => ({ ...form, name: '' }))
      load()
    } catch (problem) { setTokenError(problem.message) }
    finally { setBusy('') }
  }

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(fresh.token)
      setCopied(true)
      setTokenError('')
    } catch { setTokenError(t('tokenOnce')) }
  }

  async function applyChange() {
    if (confirm.token) {
      await del(`/api/tokens/${confirm.token.id}`)
      setFresh(value => value?.id === confirm.token.id ? null : value)
    } else {
      const { user } = confirm
      await patch(`/api/admin/users/${user.id}`, { disabled: !user.disabled })
      if (confirm.reload) return confirm.reload()
    }
    load()
  }

  // Both kept with the account: the interface's follows it to other browsers and the desktop app, agents write in the other.
  async function choose(key, value) {
    setLangError('')
    setBusy('lang')
    const before = { uiLanguage: lang, agentLanguage: agentLang }
    if (key === 'uiLanguage') setLang(value)
    else setAgentLang(value)
    try { await patch('/api/account/preferences', { [key]: value }); onChange?.() } catch (problem) {
      if (key === 'uiLanguage') setLang(before.uiLanguage)
      else setAgentLang(before.agentLanguage)
      setLangError(problem.message)
    } finally { setBusy('') }
  }
  const languageChoice = (key, value) => (
    <select disabled={!!busy} value={value} onChange={event => choose(key, event.target.value)}>
      <option value="en">English</option>
      <option value="zh">中文</option>
    </select>
  )

  async function changePassword(event) {
    event.preventDefault()
    if (busy) return
    setMessage('')
    setPasswordError('')
    if (passwords.next !== passwords.confirm) return setPasswordError(t('passwordMismatch'))
    setBusy('password')
    try {
      await post('/api/auth/password', { current: passwords.current, next: passwords.next })
      desktopSession?.postMessage('password')
      setMessage(t('uxPasswordChanged'))
      setPasswords({ current: '', next: '', confirm: '' })
    } catch (problem) { setPasswordError(problem.message) } finally { setBusy('') }
  }

  return (
    <div className="page account-page">
      <Header me={me} config={config} title={title} busy={busy}
        draft={Object.values(passwords).some(Boolean) || tokenForm.name || (fresh && !copied)} />
      <main className="dashboard account-dashboard">
        <h1 className="serif">{title}</h1>
        {loadError && <p role="alert" className="error-box">{loadError} <button onClick={load}>{t('uxRetry')}</button></p>}
        <div className="account-layout">
          <aside className="account-nav">
            <div className="account-identity">
              <span className="user-monogram">{[...me.user.name][0]?.toUpperCase()}</span>
              <div className="grow"><div className="strong ellipsis">{me.user.name}</div><div className="small muted ellipsis" title={me.user.email}>{me.user.email}</div></div>
            </div>
            <nav aria-label={t('account')}>
              {sections.map(([key, Icon, url]) => (
                <button key={key} className="ghost" aria-current={section === key ? 'page' : undefined}
                  onClick={() => { if (section !== key) navigate(url) }}><Icon size={16} />{t(key === 'admin' ? adminLabel : key)}</button>
              ))}
            </nav>
            <button className="ghost sign-out" onClick={() => { setSignOutError(''); onSignOut().catch(problem => setSignOutError(problem.message)) }}><LogOut size={16} />{t('signOut')}</button>
            {signOutError && <div role="alert" className="error-box">{signOutError}</div>}
          </aside>
          <div className="account-content">
            {section === 'plansBilling' && (
              <section className="card usage-card" aria-label={t('plansBilling')}>
                <AccountPlan account={account} reload={() => { load(); onChange?.() }} />
              </section>
            )}
            <div hidden={section !== 'uxProfile'}>
              {!hasPlans && (
                <section className="card usage-card">
                  <div className="row between"><h3><ChartNoAxesColumn size={18} />{t('usageMonth')}</h3><span className="muted small">{t('selfhost')}</span></div>
                  <Meter label={t('aiTokens')} used={account.usage.aiTokens} limit={account.limits?.aiTokens} format={kTokens} />
                  <p className="muted small">{t('weightedTokens')}</p>
                </section>
              )}

              <section className="card">
                <h3><Languages size={16} /> {t('languages')}</h3>
                <div className="row gap wrap">
                  <label className="language-choice"><Globe size={15} aria-hidden="true" /> {t('interfaceLanguage')} {languageChoice('uiLanguage', lang)}</label>
                  <label className="language-choice"><Globe size={15} aria-hidden="true" /> {t('agentLanguage')} {languageChoice('agentLanguage', agentLang)}</label>
                </div>
                {langError && <div className="error-box">{langError}</div>}
              </section>

              {ExperienceChoice && !me.user.isAdmin && <ExperienceChoice />}
              <Feedback account/>
              <section className="card">
                <h3><LockKeyhole size={16} />{t('changePassword')}</h3>
                <form className="account-form" onSubmit={changePassword} onChange={() => { setMessage(''); setPasswordError('') }}>
                  <label>{t('currentPassword')}<input type="password" autoComplete="current-password" required maxLength={200} value={passwords.current} onChange={event => setPasswords({ ...passwords, current: event.target.value })} /></label>
                  <label>{t('newPassword')}<input type="password" autoComplete="new-password" required placeholder={t('uxPassword')} minLength={8} maxLength={200} value={passwords.next} onChange={event => setPasswords({ ...passwords, next: event.target.value })} /></label>
                  <label>{t('confirmPassword')}<input type="password" autoComplete="new-password" required maxLength={200} value={passwords.confirm} onChange={event => setPasswords({ ...passwords, confirm: event.target.value })} /></label>
                  <button className="primary" disabled={!!busy || !passwords.current || !passwords.next}>{t(busy === 'password' ? 'uxSaving' : 'changePassword')}</button>
                </form>
                {message && <p className="small" role="status">{message}</p>}
                {passwordError && <p role="alert" className="error-box">{passwordError}</p>}
              </section>

            </div>
            <section className="card token-card" hidden={section !== 'tokens'}>
              <div className="row between">
                <h3><KeyRound size={16} /> {t('tokens')}</h3>
                <span className="row gap-s">
                  <button className="ghost small" onClick={() => setPlugins(true)}><Puzzle size={13} /> {t('agentPlugins')}</button>
                  <a className="small" href={localizedPath('/help/agents', lang)} target="_blank" rel="noreferrer"><BookOpen size={13} /> {t('agentHelpTitle')}</a>
                </span>
              </div>
              <GithubAccount account={github} onDisconnect={() => setGithub(null)} />
              {plugins && <AgentPlugins onClose={() => setPlugins(false)} />}
              <p className="muted small">{t('logFromCode')}: <code>miraleaf log-run</code> / <a href="/sdk/miraleaf_logger.py" download><code>miraleaf_logger.py</code></a></p>
              <form className="account-form" onSubmit={createToken}>
                <label>{t('name')}<input maxLength={80} placeholder={t('name')} value={tokenForm.name} onChange={event => setTokenForm({ ...tokenForm, name: event.target.value })} />
                </label>
                <label>{t('projects')}<select disabled={tokenForm.scope === 'library'} value={tokenForm.projectId} onChange={event => setTokenForm({ ...tokenForm, projectId: event.target.value })}>
                  <option value="">{t(tokenForm.scope === 'library' ? 'uxNoProject' : 'uxAllProjects')}</option>
                  {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select></label>
                <label>{t('scope')}<select value={tokenForm.scope} onChange={event => {
                  const scope = event.target.value
                  setTokenForm({ ...tokenForm, scope, projectId: scope === 'library' ? '' : tokenForm.projectId })
                }}>
                  <option value="ontology">ontology</option>
                  <option value="library">library</option>
                  <option value="agent">agent</option>
                  <option value="full">full</option>
                </select></label>
                <button className="primary" disabled={!!busy}>{t(busy === 'token' ? 'uxCreating' : 'newToken')}</button>
              </form>
              {['agent', 'full'].includes(tokenForm.scope) && <p className="muted small">{t('agentAccessNote')}</p>}
              {tokenError && <div role="alert" className="error-box">{tokenError}</div>}
              {fresh && <div className="token-box">
                <span className="small grow">{t('tokenOnce')}</span>
                <button className="small" onClick={copyToken}>{copied ? <Check size={14} /> : <Copy size={14} />}{t(copied ? 'copied' : 'copy')}</button>
                <button className="ghost small" title={t('uxClose')} onClick={() => setFresh(null)}><X size={15} /></button>
                <code>{fresh.token}</code>
              </div>}
              {fresh?.mcp && (
                <div className="token-box agent-connect">
                  <span className="small"><Plug size={13} /> MCP</span><code>{fresh.mcp}</code>
                  <span className="small">Claude Code</span><code>{`claude mcp add --transport http miraleaf ${fresh.mcp} --header "Authorization: Bearer ${fresh.token}"`}</code>
                </div>
              )}
              {tokens.length === 0 ? <p className="account-empty muted">{t('uxNoTokens')}</p> :
                <div className="account-table">
                  <table className="mini-table">
                    <thead><tr><th>{t('name')}</th><th>{t('projects')}</th><th>{t('scope')}</th><th>{t('uxLastUsed')}</th><th /></tr></thead>
                    <tbody>
                      {tokens.map(token => (
                        <tr key={token.id}>
                          <td className="strong">{token.name}<div><TokenCreated token={token} /></div></td>
                          <td data-label={t('projects')} className="muted">{token.scope === 'library' ? '—' : token.projectName ?? t('uxAllProjects')}</td>
                          <td data-label={t('scope')}><span className="role-pill">{token.scope}</span></td>
                          <td data-label={t('uxLastUsed')} className="muted small">{token.lastUsed ? relativeTime(token.lastUsed, lang) : '—'}</td>
                          <td><button className="ghost small danger" title={t('inviteRevoke')} onClick={() => setConfirm({ token })}><Trash2 size={14} /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>}
            </section>

            <div hidden={section !== 'admin'}>
              {me.user.isAdmin && AdminOverview && <AdminOverview />}
              {section === 'admin' && me.user.isAdmin && AdminDirectory && (
                <AdminDirectory me={me} onToggle={(user, reload) => setConfirm({ user, reload })} />
              )}
              {!AdminDirectory && users && (
                <section className="card">
                  <div className="row between wrap gap">
                    <h3><Users size={17} />{t('users')} <span className="badge">{visible.length}</span></h3>
                    <input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label={t('uxUserSearch')} placeholder={t('uxUserSearch')} />
                  </div>
                  {!visible.length ? <p className="account-empty muted" role="status">{t('uxNoUsers')}</p> :
                    <div className="account-table">
                      <table className="mini-table">
                        <thead><tr><th>{t('name')}</th><th>{t('email')}</th><th>{t('projects')}</th>
                          {AdminUserPlan && config.mode !== 'selfhost' && <th />}<th /><th /></tr></thead>
                        <tbody>
                          {visible.map(user => (
                            <tr key={user.id}>
                              <td className="strong">{user.name}</td><td className="muted">{user.email}</td><td data-label={t('projects')}>{user.projects}</td>
                              {AdminUserPlan && config.mode !== 'selfhost' && <td><AdminUserPlan user={user} reload={load} /></td>}
                              <td>{!!user.isAdmin && <span className="role-pill owner">{t('admin')}</span>}{!!user.disabled && <span className="role-pill">{t('disabled')}</span>}</td>
                              <td>{user.id !== me.user.id && <button className="small" onClick={() => setConfirm({ user })}>{t(user.disabled ? 'uxEnable' : 'uxDisable')}</button>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>}
                </section>
              )}
            </div>
          </div>
        </div>
        {confirm && <ConfirmAction title={t(confirm.token ? 'uxCancelToken' : confirm.user.disabled ? 'uxConfirmEnable' : 'uxConfirmDisable')}
          detail={confirm.token ? <RevokeDetails token={confirm.token} /> : confirm.user?.email} action={t(confirm.token ? 'inviteRevoke' : confirm.user.disabled ? 'uxEnable' : 'uxDisable')}
          onClose={() => setConfirm(null)} onConfirm={applyChange} />}
      </main>
    </div>
  )
}
