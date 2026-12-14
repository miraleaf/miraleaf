import { Modal } from './Modal.jsx'
import { useEffect, useState } from 'react'
import { Check, Link2, Mail, X } from 'lucide-react'
import { del, get, patch, post } from '../api.js'
import { useI18n } from '../i18n.js'

import { slot } from '../plugins.js'

export function ShareDialog({ project, me, config, onClose }) {
  const ProjectAiFunding = slot('ProjectAiFunding')
  const { t, lang } = useI18n()
  const [link, setLink] = useState(null)
  // Where the server sends mail, an invitation can go to an address; the link is always there to pass on by hand.
  const mails = Boolean(config?.mail)
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [sending, setSending] = useState(false)
  const [role, setRole] = useState('editor')
  const [creating, setCreating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [sharePdf, setSharePdf] = useState(project.sharePdf !== false)
  const isOwner = project.role === 'owner'
  const [invites, setInvites] = useState([])
  const loadInvites = () => { if (isOwner) get(`/api/projects/${project.id}/invites`).then(setInvites).catch(() => {}) }
  // Removing someone ends the links made before (they may hold one), so the list follows the members.
  useEffect(loadInvites, [project.id, isOwner, project.members.length])

  async function invite() {
    setError('')
    if (creating) return
    setCreating(true)
    try { setLink(await post(`/api/projects/${project.id}/invites`, { role })); setSentTo(''); setCopied(false); loadInvites() } catch (problem) { setError(problem.message) }
    finally { setCreating(false) }
  }

  async function copyLink() {
    setError('')
    try { await navigator.clipboard.writeText(link.url); setCopied(true) }
    catch { setCopied(false); setError(t('uxCopyFailed')) }
  }

  async function mailInvite(event) {
    event.preventDefault()
    setError('')
    if (sending || creating) return
    setSending(true)
    try {
      const sent = await post(`/api/projects/${project.id}/invites`, { role, email: email.trim(), language: lang })
      setSentTo(sent.email)
      setEmail('')
      setLink(null)
      loadInvites()
    } catch (problem) { setError(problem.message) } finally { setSending(false) }
  }

  return (
    <Modal label={t('share')} onClose={onClose}>
      <div className="modal share-dialog" onClick={event => event.stopPropagation()}>
        <div className="row between"><h3 className="serif" title={project.name}>{t('share')} · {project.name}</h3><button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button></div>
        {isOwner && mails && (
          <form className="row gap-s share-invite" onSubmit={mailInvite}>
            <input type="email" placeholder={t('inviteEmail')} value={email} onChange={event => setEmail(event.target.value)} required />
            <select aria-label={t('uxRole')} disabled={creating || sending} value={role} onChange={event => { setRole(event.target.value); setLink(null); setSentTo('') }}>
              <option value="editor">{t('editor')}</option>
              <option value="viewer">{t('viewer')}</option>
            </select>
            <button className="primary" disabled={sending || creating}><Mail size={14} />{t('sendInvite')}</button>
          </form>
        )}
        {isOwner && (
          <div className="row gap-s">
            {!mails && (
              <select aria-label={t('uxRole')} disabled={creating || sending} value={role} onChange={event => { setRole(event.target.value); setLink(null); setSentTo('') }}>
                <option value="editor">{t('editor')}</option>
                <option value="viewer">{t('viewer')}</option>
              </select>
            )}
            <button className={mails ? 'ghost small' : 'primary'} disabled={creating || sending} onClick={invite}><Link2 size={14} />{t(creating ? 'uxCreating' : 'createInvite')}</button>
            {sentTo && <span className="small share-sent"><Check size={13} />{t('inviteSentTo').replace('{email}', sentTo)}</span>}
          </div>
        )}
        {link && (
          <div className="token-box">
            <code>{link.url}</code>
            <button className="small" onClick={copyLink}>{copied ? t('copied') : t('copy')}</button>
          </div>
        )}
        {isOwner && invites.length > 0 && (
          <>
            <h4 className="section-label">{t('inviteLinks')}</h4>
            <table className="mini-table share-invites">
              <tbody>
                {invites.map(open => (
                  <tr key={open.id} title={open.createdBy}>
                    <td><span className={`role-pill ${open.role}`}>{t(open.role)}</span></td>
                    <td className="invite-to">{open.email ? <><Mail size={12} /><span title={open.email}>{open.email}</span></> : <><Link2 size={12} /><span>{t('inviteLink')}</span></>}</td>
                    <td className="muted">{t('inviteUntil')} {new Date(open.expires).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</td>
                    <td><button className="ghost tiny danger" title={t('inviteRevoke')} onClick={() => del(`/api/projects/${project.id}/invites/${open.id}`).then(loadInvites, problem => setError(problem.message))}><X size={12} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {error && <div className="error-box" role="alert">{error}</div>}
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
                <td>{member.role !== 'owner' && (isOwner || member.id === me.user.id) && <button className="ghost tiny danger" aria-label={`${t('delete')} · ${member.name}`} onClick={() => del(`/api/projects/${project.id}/members/${member.id}`)}><X size={12} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
