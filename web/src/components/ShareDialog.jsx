import { useEffect, useState } from 'react'
import { Link2, X } from 'lucide-react'
import { del, get, patch, post } from '../api.js'
import { useI18n } from '../i18n.js'

import { slot } from '../plugins.js'

// Who pays for the project's AI, where a deployment decides that (web/src/plugins.js).
const ProjectAiFunding = slot('ProjectAiFunding')

export function ShareDialog({ project, me, onClose }) {
  const { t, lang } = useI18n()
  const [link, setLink] = useState(null)
  const [role, setRole] = useState('editor')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [sharePdf, setSharePdf] = useState(project.sharePdf !== false)
  const isOwner = project.role === 'owner'
  const [invites, setInvites] = useState([])
  const loadInvites = () => { if (isOwner) get(`/api/projects/${project.id}/invites`).then(setInvites).catch(() => {}) }
  // Removing someone ends the links made before (they may hold one), so the list follows the members.
  useEffect(loadInvites, [project.id, isOwner, project.members.length])

  async function invite() {
    try { setLink(await post(`/api/projects/${project.id}/invites`, { role })); setCopied(false); loadInvites() } catch (problem) { setError(problem.message) }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal share-dialog" onClick={event => event.stopPropagation()}>
        <div className="row between"><h3 className="serif" title={project.name}>{t('share')} · {project.name}</h3><button className="ghost tiny" onClick={onClose}><X size={14} /></button></div>
        {isOwner && (
          <div className="row gap-s">
            <select value={role} onChange={event => setRole(event.target.value)}>
              <option value="editor">{t('editor')}</option>
              <option value="viewer">{t('viewer')}</option>
            </select>
            <button className="primary" onClick={invite}><Link2 size={14} />{t('createInvite')}</button>
          </div>
        )}
        {link && (
          <div className="token-box">
            <code>{link.url}</code>
            <button className="small" onClick={() => { navigator.clipboard?.writeText(link.url); setCopied(true) }}>{copied ? t('copied') : t('copy')}</button>
          </div>
        )}
        {isOwner && invites.length > 0 && (
          <>
            <h4 className="section-label">{t('inviteLinks')}</h4>
            <table className="mini-table">
              <tbody>
                {invites.map(open => (
                  <tr key={open.id}>
                    <td><span className={`role-pill ${open.role}`}>{t(open.role)}</span></td>
                    <td className="muted">{t('inviteUntil')} {new Date(open.expires).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</td>
                    <td className="muted">{open.createdBy}</td>
                    <td><button className="ghost tiny danger" title={t('inviteRevoke')} onClick={() => del(`/api/projects/${project.id}/invites/${open.id}`).then(loadInvites, problem => setError(problem.message))}><X size={12} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {error && <div className="error-box">{error}</div>}
        <label className="row gap-s small share-pdf-option" title={t('sharePdfHint')}>
          <input type="checkbox" checked={sharePdf} disabled={!isOwner} onChange={event => {
            const next = event.target.checked
            setSharePdf(next)
            patch(`/api/projects/${project.id}`, { sharePdf: next }).catch(problem => { setSharePdf(!next); setError(problem.message) })
          }} />
          <span><span className="strong">{t('sharePdf')}</span><br /><span className="muted">{t('sharePdfShort')}</span></span>
        </label>
        {ProjectAiFunding && <ProjectAiFunding project={project} me={me} />}
        <h4 className="section-label">{t('members')}</h4>
        <table className="mini-table share-members">
          <tbody>
            {project.members.map(member => (
              <tr key={member.id}>
                <td><div className="strong">{member.name}</div><div className="muted small" title={member.email}>{member.email}</div></td>
                <td>
                  {isOwner && member.role !== 'owner' ? (
                    <select value={member.role} onChange={event => patch(`/api/projects/${project.id}/members/${member.id}`, { role: event.target.value })}>
                      <option value="editor">{t('editor')}</option>
                      <option value="viewer">{t('viewer')}</option>
                    </select>
                  ) : <span className={`role-pill ${member.role}`}>{t(member.role)}</span>}
                </td>
                <td>{member.role !== 'owner' && (isOwner || member.id === me.user.id) && <button className="ghost tiny danger" onClick={() => del(`/api/projects/${project.id}/members/${member.id}`)}><X size={12} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
