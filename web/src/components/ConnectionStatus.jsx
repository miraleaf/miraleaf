import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Wifi, WifiOff } from 'lucide-react'
import { serverOffline } from '../api.js'
import { accountStatus, documentStatus, watchLinks } from '../document-connections.js'
import { useI18n } from '../i18n.js'
import './connection-status.css'

function watchNetwork(notify) {
  window.addEventListener('offline', notify)
  window.addEventListener('online', notify)
  return () => {
    window.removeEventListener('offline', notify)
    window.removeEventListener('online', notify)
  }
}

export function useProjectLink(projectId, connection, access) {
  const docs = useSyncExternalStore(watchLinks, () => documentStatus(projectId), () => 'none')
  const offline = useSyncExternalStore(watchNetwork, serverOffline, () => false)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (connection !== null) return
    const timer = setTimeout(() => setSlow(true), 10000)
    return () => clearTimeout(timer)
  }, [connection])
  let note = null
  if (access) note = 'uxSync_' + access.access
  else if (offline) note = 'uxNetworkDown'
  else if (connection === 'restart') note = 'uxRestarting'
  else if (docs === 'lost') note = 'uxDocumentDown'
  else if (connection === 'disconnected' || (connection === null && slow)) note = docs === 'ready' ? 'uxEventsOnlyDown' : 'uxEventsDown'
  const connected = note ? false : connection === 'connected' && docs !== 'opening' ? true : null
  return { connected, note, docs }
}

// 仅在出现过中断后短暂确认恢复，首次进入页面或正常切换文件不提示。
function useRecovery(lost, ready, retired = false) {
  const pending = useRef(false)
  const [visible, show] = useState(false)
  useEffect(() => {
    if (retired) pending.current = false
    else if (lost) pending.current = true
    if (!ready) { show(false); return }
    if (!pending.current) return
    pending.current = false
    show(true)
    const timer = setTimeout(() => show(false), 3500)
    return () => clearTimeout(timer)
  }, [lost, ready, retired])
  return ready && visible
}

export function ProjectConnectionNote({ note, connected, access, docs }) {
  const { t } = useI18n()
  const documentInterrupted = useRef(false)
  useEffect(() => {
    if (note) documentInterrupted.current = note !== 'uxEventsOnlyDown' && note !== 'uxEventsDown'
  }, [note])
  const restored = useRecovery(Boolean(note), connected === true)
  if (!note && !restored) return null
  if (restored) return <div className="link-state link-restored" role="status">
    <Wifi size={16} aria-hidden="true" />{t(docs === 'ready' && documentInterrupted.current ? 'uxDocumentBack' : 'uxEventsBack')}
  </div>
  return <div className="link-state connection-note" role="alert" aria-atomic="true">
    <WifiOff size={16} aria-hidden="true" /><span>{t(note)}</span>
    {access && <span className="link-actions">
      {['login','changed'].includes(access.access) && <a className="link" href="/login" target="_blank" rel="noreferrer">{t('signIn')}</a>}
      <button type="button" className="tiny" onClick={access.resume}>{t('uxResumeSync')}</button>
    </span>}
  </div>
}

export function AccountConnectionNote() {
  const { t } = useI18n()
  const status = useSyncExternalStore(watchLinks, accountStatus, () => 'none')
  const lost = status === 'lost'
  const restored = useRecovery(lost, status === 'ready', status === 'none')
  if (!lost && !restored) return null
  return <div className={'link-state account-link-state' + (lost ? '' : ' link-restored')} role="status" aria-atomic="true">
    {lost ? <WifiOff size={16} aria-hidden="true" /> : <Wifi size={16} aria-hidden="true" />}
    <span>{t(lost ? 'uxAccountDown' : 'uxAccountBack')}</span>
  </div>
}
