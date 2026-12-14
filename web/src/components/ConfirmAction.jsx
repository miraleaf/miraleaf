import { useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { Modal } from './Modal.jsx'

/** Keep destructive operations in context and surface failures without dismissing the dialog. */
export function ConfirmAction({ title, detail, action, onConfirm, onClose }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit() {
    setError('')
    setBusy(true)
    try {
      await onConfirm()
      onClose()
    } catch (problem) {
      setError(problem.message)
      setBusy(false)
    }
  }
  return <Modal label={title} onClose={() => !busy && onClose()}>
    <div className="modal confirm-action">
      <CircleAlert size={24} className="danger" />
      <h3>{title}</h3>
      {detail && <p>{detail}</p>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="row gap">
        <button disabled={busy} onClick={onClose}>{t('cancel')}</button>
        <button className="destructive" disabled={busy} onClick={submit}>{busy ? t('uxLoading') : action}</button>
      </div>
    </div>
  </Modal>
}
