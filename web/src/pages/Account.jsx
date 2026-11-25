import { useEffect, useState } from 'react'
import { BookOpen, KeyRound, Plug, Puzzle, Trash2 } from 'lucide-react'
import { AgentPlugins } from '../components/AgentPlugins.jsx'
import { del, get, kTokens, patch, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'
import { Header } from './Dashboard.jsx'
import { slot } from '../plugins.js'
import { Meter } from '../components/Meter.jsx'

// A deployment's plans, if it sells any (web/src/plugins.js); they apply when the instance is not run as a self-hosted one.
const AccountPlan = slot('AccountPlan')
const AdminUserPlan = slot('AdminUserPlan')


export function Account({ me, config, onSignOut }) {
  const { t, lang } = useI18n()
  const [account, setAccount] = useState(me.account)
  const [tokens, setTokens] = useState([])
  const [plugins, setPlugins] = useState(false)
  const [projects, setProjects] = useState([])
  const [tokenForm, setTokenForm] = useState({ name: '', projectId: '', scope: 'ontology' })
  const [fresh, setFresh] = useState(null)
  const [passwords, setPasswords] = useState({ current: '', next: '' })
  const [message, setMessage] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [users, setUsers] = useState(null)

  const load = () => {
    get('/api/account').then(setAccount)
    get('/api/tokens').then(setTokens)
    get('/api/projects').then(setProjects)
    if (me.user.isAdmin) get('/api/admin/users').then(setUsers)
  }
  useEffect(load, [])

  async function createToken(event) {
    event.preventDefault()
    const created = await post('/api/tokens', { name: tokenForm.name || 'token', scope: tokenForm.scope, ...(tokenForm.projectId ? { projectId: tokenForm.projectId } : {}) })
    // A token an outside agent can use on one project comes with where to point the agent (docs/SDK.md).
    const mcp = tokenForm.projectId && ['agent', 'full'].includes(tokenForm.scope) ? `${location.origin}/api/sdk/projects/${tokenForm.projectId}/mcp` : null
    setFresh({ token: created.token, mcp })
    load()
  }

  async function changePassword(event) {
    event.preventDefault()
    try {
      await post('/api/auth/password', passwords)
      setMessage('✓')
      setPasswords({ current: '', next: '' })
    } catch (problem) { setMessage(problem.message) }
  }

  return (
    <div className="page">
      <Header me={me} config={config} />
      <main className="dashboard narrow">
        <h1 className="serif">{t('account')}</h1>
        <section className="card">
          {AccountPlan && account.mode !== 'selfhost' ? <AccountPlan account={account} reload={load} /> : (
            <>
              <div className="row between"><h3>{t('usageMonth')}</h3><span className="muted small">{t('selfhost')}</span></div>
              <Meter label={t('aiTokens')} used={account.usage.aiTokens} limit={account.limits?.aiTokens} format={kTokens} />
              <p className="muted small">{t('weightedTokens')}</p>
            </>
          )}
        </section>

        <section className="card">
          <div className="row between"><h3><KeyRound size={16} /> {t('tokens')}</h3><span className="row gap-s"><button className="ghost small" onClick={() => setPlugins(true)}><Puzzle size={13} /> {t('agentPlugins')}</button><a className="small" href="/help/agents" target="_blank" rel="noreferrer"><BookOpen size={13} /> {t('agentHelpTitle')}</a></span></div>
          {plugins && <AgentPlugins onClose={() => setPlugins(false)} />}
          <p className="muted small">{t('logFromCode')}: <code>miraleaf log-run</code> / <a href="/sdk/miraleaf_logger.py" download><code>miraleaf_logger.py</code></a></p>
          <form className="row gap wrap" onSubmit={createToken}>
            <input placeholder={t('name')} value={tokenForm.name} onChange={event => setTokenForm({ ...tokenForm, name: event.target.value })} />
            <select value={tokenForm.projectId} onChange={event => setTokenForm({ ...tokenForm, projectId: event.target.value })}>
              <option value="">— {t('projects')} —</option>
              {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
            <select value={tokenForm.scope} onChange={event => setTokenForm({ ...tokenForm, scope: event.target.value })}>
              <option value="ontology">ontology</option>
              <option value="library">library</option>
              <option value="agent">agent</option>
              <option value="full">full</option>
            </select>
            <button className="primary">{t('newToken')}</button>
          </form>
          {fresh && <div className="token-box"><span className="small">{t('tokenOnce')}</span><code>{fresh.token}</code></div>}
          {fresh?.mcp && (
            <div className="token-box agent-connect">
              <span className="small"><Plug size={13} /> MCP</span><code>{fresh.mcp}</code>
              <span className="small">Claude Code</span><code>{`claude mcp add --transport http miraleaf ${fresh.mcp} --header "Authorization: Bearer ${fresh.token}"`}</code>
            </div>
          )}
          <table className="mini-table">
            <tbody>
              {tokens.map(token => (
                <tr key={token.id}>
                  <td>{token.name}</td><td className="muted">{token.projectName ?? '*'}</td><td><span className="role-pill">{token.scope}</span></td>
                  <td className="muted small">{token.lastUsed ? relativeTime(token.lastUsed, lang) : '—'}</td>
                  <td><button className="ghost small danger" onClick={async () => { await del(`/api/tokens/${token.id}`); load() }}><Trash2 size={14} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card">
          <h3>{t('changePassword')}</h3>
          <form className="row gap wrap" onSubmit={changePassword}>
            <input type="password" placeholder={t('currentPassword')} value={passwords.current} onChange={event => setPasswords({ ...passwords, current: event.target.value })} />
            <input type="password" placeholder={t('newPassword')} minLength={8} value={passwords.next} onChange={event => setPasswords({ ...passwords, next: event.target.value })} />
            <button>{t('changePassword')}</button>
            <span className="small muted">{message}</span>
          </form>
        </section>

        {users && (
          <section className="card">
            <h3>{t('admin')} · {t('users')}</h3>
            <table className="mini-table">
              <tbody>
                {users.map(user => (
                  <tr key={user.id}>
                    <td>{user.name}</td><td className="muted">{user.email}</td><td>{user.projects}</td>
                    {AdminUserPlan && config.mode !== 'selfhost' && <td><AdminUserPlan user={user} reload={load} /></td>}
                    <td>{user.isAdmin ? <span className="role-pill owner">admin</span> : null}{user.disabled ? <span className="role-pill">{t('disabled')}</span> : null}</td>
                    <td>{user.id !== me.user.id && <button className="ghost small" onClick={async () => { await patch(`/api/admin/users/${user.id}`, { disabled: !user.disabled }); load() }}>{user.disabled ? 'enable' : 'disable'}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <p><button className="ghost" onClick={() => { setSignOutError(''); onSignOut().catch(problem => setSignOutError(problem.message)) }}>{t('signOut')}</button></p>
        {signOutError && <div className="error-box">{signOutError}</div>}
      </main>
    </div>
  )
}
