import { useEffect, useState } from 'react'
import { get, post } from '../api.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'

export function Invite({ token }) {
  const { t } = useI18n()
  const [invite, setInvite] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { get(`/api/invites/${token}`).then(setInvite).catch(problem => setError(problem.message)) }, [token])
  async function join() {
    try {
      const { projectId } = await post(`/api/invites/${token}/accept`)
      navigate(`/project/${projectId}`)
    } catch (problem) { setError(problem.message) }
  }
  return (
    <div className="center-page">
      <div className="auth-card">
        <div className="brand-row"><span className="brand-mark" /><span className="brand-name serif">Miraleaf</span></div>
        {error && <div className="error-box">{error}</div>}
        {invite && (
          <>
            <h2 className="serif">{invite.name}</h2>
            <p className="muted">{t('invitedBy')}: {invite.inviter} · {t(invite.role)}</p>
            <button className="primary wide" onClick={join}>{t('joinProject')}</button>
          </>
        )}
      </div>
    </div>
  )
}
