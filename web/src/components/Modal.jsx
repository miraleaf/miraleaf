import { useI18n } from '../i18n.js'
import { useLayoutEffect, useRef, useState } from 'react'

// A native modal keeps the editor inert while open and restores focus to the trigger on close.
export function Modal({ label, onClose, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} aria-label={label} className="modal-backdrop"
      onCancel={event => { event.stopPropagation(); event.preventDefault(); onClose() }}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      {children}
    </dialog>
  )
}

export function NameDialog({ label, initial = '', placeholder, action, onSave, onClose }) {
  const { t } = useI18n()
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      await onSave(name.trim())
      onClose()
    } catch (problem) {
      setError(problem.message)
      setBusy(false)
    }
  }
  return <Modal label={label} onClose={() => !busy && onClose()}>
    <form className="modal name-dialog" onSubmit={submit}>
      <h3 className="serif">{label}</h3>
      <input value={name} aria-label={label} placeholder={placeholder} onFocus={event => event.target.select()}
        onChange={event => setName(event.target.value)} disabled={busy} />
      {error && <div role="alert" className="error-box">{error}</div>}
      <div className="row gap">
        <button type="button" onClick={onClose} disabled={busy}>{t('cancel')}</button>
        <button className="primary" disabled={busy || !name.trim() || name.trim() === initial}>{busy ? t('uxSaving') : action}</button>
      </div>
    </form>
  </Modal>
}
