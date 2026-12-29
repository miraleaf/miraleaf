import { reviewed } from '../reviewActions.js'
import { AiReply } from './AiReply.jsx'
import { useEffect, useState } from 'react'
import { Check, FileImage, FileText, X } from 'lucide-react'
import { get, post } from '../api.js'
import { useI18n } from '../i18n.js'

const IMAGE = /^image\/(png|jpeg|gif)$/

/**
 * A whole file an agent offered (lib/generated.mjs): a figure its code made is
 * shown next to the one it would replace, a text file as it would be; a person
 * accepts or rejects it.
 */
export function FileOfferCard({ projectId, offer, canEdit }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState(null)
  const offered = `/api/projects/${projectId}/file-proposals/${offer.id}/file`
  useEffect(() => { if (offer.type === 'text') get(offered).then(setText).catch(() => setText('')) }, [offered, offer.type])
  async function decide(action) {
    setBusy(true)
    setError('')
    try {
      await post(`/api/projects/${projectId}/file-proposals/${offer.id}/${action}`)
      if (action === 'accept') reviewed(projectId, { applied: 1, path: offer.path })
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }
  const Icon = offer.type === 'text' ? FileText : FileImage
  return (
    <div className="review-card file-offer" data-offer={offer.id}>
      <div className="review-head">
        <span className="strong"><Icon size={14} /> {offer.path}</span>
        <span className="muted small" title={offer.authorName}>{offer.agentLabel}</span>
        <span className="role-pill">{offer.replaces ? t('fileReplaces') : t('fileNew')}</span>
        {offer.run && <span className="muted small">{t('fileRun')} {offer.run}</span>}
        <span className="grow" />
        {canEdit && (
          <>
            <button className="small accept" disabled={busy} onClick={() => decide('accept')}><Check size={13} />{t('fileAccept')}</button>
            <button className="small ghost" disabled={busy} onClick={() => decide('reject')}><X size={13} />{t('fileReject')}</button>
          </>
        )}
      </div>
      {offer.rationale && <AiReply className="review-rationale small">{offer.rationale}</AiReply>}
      {error && <div className="error-box small">{error}</div>}
      {IMAGE.test(offer.type) ? (
        <div className="file-sides">
          {offer.currentFileId && <figure><img alt="" src={`/api/projects/${projectId}/files/${offer.currentFileId}/raw`} /><figcaption>{t('fileCurrent')}</figcaption></figure>}
          <figure><img alt="" src={offered} /><figcaption>{t('fileOffered')}</figcaption></figure>
        </div>
      ) : offer.type === 'text' ? (
        <pre className="hunk-body"><div className="add">{text ?? ''}</div></pre>
      ) : (
        <p className="small pad"><a href={offered} target="_blank" rel="noreferrer">{offer.path.split('/').pop()}</a> · {Math.max(1, Math.round(offer.size / 1024))} KB</p>
      )}
    </div>
  )
}
