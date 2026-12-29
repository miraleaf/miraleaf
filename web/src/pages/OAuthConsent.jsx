import { useEffect, useState } from 'react'
import { Bot, Check, X } from 'lucide-react'
import { get, post } from '../api.js'
import { useI18n } from '../i18n.js'

/**
 * OAuth consent (lib/oauth.mjs): an agent that connected by address alone asks
 * for a token; the person chooses what it may do and where, or refuses. The
 * browser then goes back to the agent with a code (or the refusal).
 */
export function OAuthConsent() {
  const { t } = useI18n()
  const params = Object.fromEntries(new URLSearchParams(location.search))
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const [scope, setScope] = useState('agent')
  const [projectId, setProjectId] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    get(`/api/oauth/authorize?${new URLSearchParams(params)}`).then(setInfo).catch(problem => setError(problem.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const duplicate = info?.recentGrant || info?.existingGrant
  async function answer(approve) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { redirect, recentGrant } = await post('/api/oauth/authorize', {
        ...params, approve, chosen_scope: scope, project_id: projectId || null, check_recent: !duplicate,
      })
      if (recentGrant) {
        setInfo({ ...info, recentGrant: true })
        setBusy(false)
        return
      }
      setDone(approve)
      location.assign(redirect)
    } catch (problem) { setError(problem.message); setBusy(false) }
  }
  return (
    <div className="center-page">
      <div className="auth-card">
        <div className="brand-row"><span className="brand-mark" /><span className="brand-name serif">Miraleaf</span></div>
        {error && <div className="error-box">{error}</div>}
        {info && !done && (
          <>
            {/* A client on another site is that site, whatever it calls itself. */}
            <h2 className="serif"><Bot size={18} /> {info.local === false ? new URL(info.redirect).host : info.client.name}</h2>
            <p className="muted">{t('oauthAsks')}</p>
            {info.local === false && <div className="error-box">{t('oauthRemote')}</div>}
            <div className="muted small">{t('agentAccessNote')}</div>
            <label className="radio-row"><input type="radio" checked={scope === 'agent'} onChange={() => setScope('agent')} /> {t('oauthScope_agent')}</label>
            <label className="radio-row"><input type="radio" checked={scope === 'full'} onChange={() => setScope('full')} /> {t('oauthScope_full')}</label>
            {info.project ? <p className="small">{t('oauthProject')}: <strong>{info.project.name}</strong></p> : (
              <label className="small">{t('oauthProject')}{' '}
                <select value={projectId} onChange={event => setProjectId(event.target.value)}>
                  <option value="">{scope === 'full' ? t('oauthChooseProject') : t('oauthAnyProject')}</option>
                  {info.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
            )}
            {!info.project && !projectId && scope === 'agent' &&
              <p className="small">{t('oauthAccountStart')}</p>}
            <p className="small muted" title={info.redirect}>{t('oauthReturns')} {info.redirect}</p>
            {duplicate && <div role="alert" className="warn-box small">{t('oauthRecentGrant')}</div>}
            <div className="row gap">
              <button className={duplicate ? 'ghost' : 'primary'} disabled={busy || (scope === 'full' && !info.project && !projectId)} onClick={() => answer(true)}><Check size={14} />{t(duplicate ? 'oauthSeparateGrant' : 'oauthAllow')}</button>
              <button className={duplicate ? 'primary' : 'ghost'} disabled={busy} onClick={() => answer(false)}><X size={14} />{t('oauthDeny')}</button>
            </div>
          </>
        )}
        {done && <p className="muted">{t('oauthDone')}</p>}
      </div>
    </div>
  )
}
