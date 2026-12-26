import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { CircleArrowUp, Download, Loader2, RefreshCw } from 'lucide-react'
import { downloadLink } from '@shared/public-pages.js'
import { bridge } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { ConfirmAction } from './ConfirmAction.jsx'

// 文献草稿在页面之间共享，切到其他工作区后重启也会丢失。
export const UpdateDraftContext = createContext(false)

// 已发布的旧客户端没有安装接口。仅提示本机平台已发布的新版，
// 从当前站点打开下载页，不接受清单里的任意下载地址。
let legacyCheck
async function legacyRelease() {
  const { version, platform } = await bridge.info()
  const os = { darwin: 'mac', win32: 'win', linux: 'linux' }[platform]
  if (!os || !/^\d+\.\d+\.\d+$/.test(version)) return null
  const response = await fetch('/download/manifest.json', { cache: 'no-cache', credentials: 'omit', redirect: 'error' })
  if (!response.ok) return null
  const latest = await response.json()
  if (!/^\d+\.\d+\.\d+$/.test(latest.version) || !latest.files?.some(file => file.platform?.startsWith(os + '-'))) return null
  const current = version.split('.').map(Number)
  const difference = latest.version.split('.').map((part, i) => Number(part) - current[i]).find(n => n !== 0)
  return difference > 0 ? { phase: 'manual', version: latest.version } : null
}

export function DesktopUpdate({ draft, busy, canRestart }) {
  const { t, lang } = useI18n()
  const sharedDraft = useContext(UpdateDraftContext)
  const [state, setState] = useState(null)
  const [confirm, setConfirm] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const pending = useRef(false)
  const updates = bridge?.updates
  useEffect(() => {
    if (!updates) {
      if (bridge?.info) {
        legacyCheck ??= legacyRelease().catch(() => null)
        legacyCheck.then(setState)
      }
      return
    }
    // 先监听再读快照，防止导航时过期的状态覆盖刚下载好的版本。
    let initial = true
    const stop = updates.onChange(next => { initial = false; setState(next) })
    updates.status().then(next => { if (initial) setState(next) }).catch(() => {})
    return () => { initial = false; stop() }
  }, [updates])
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setWaiting(false), 2500)
    return () => clearTimeout(timer)
  }, [waiting])

  if (!state || state.phase === 'idle') return null
  if (state.phase === 'manual') return <a className="button desktop-update" target="_blank" rel="noreferrer"
    href={downloadLink('/download/', lang)} aria-label={t('updateDownload')} title={t('updateAvailable').replace('{version}', state.version)}>
    <Download size={16} aria-hidden="true"/><span>{t('updateDownload')}</span>
  </a>
  const failed = state.phase === 'failed'
  const working = state.phase === 'installing' || state.phase === 'retrying'
  const blocked = state.phase === 'ready' && (busy || waiting)
  const label = t(failed ? 'updateRetry' : state.phase === 'retrying' ? 'updateChecking' :
    working ? 'updateRestarting' : waiting ? 'updateWait' : 'updateRestart')
  const title = blocked ? t('updateBusy') : failed ? t('updateFailed') :
    t('updateReady').replace('{version}', state.version)
  const Icon = working ? Loader2 : failed ? RefreshCw : CircleArrowUp

  async function restart() {
    if (pending.current || working || blocked) return
    if (!failed && canRestart && !canRestart()) { setWaiting(true); return }
    pending.current = true
    try {
      const next = await updates.restart()
      setState(current => current === state ? next : current)
    } catch {
      setState({ ...state, phase: 'failed' })
    } finally {
      pending.current = false
    }
  }

  return <>
    <button type="button" className="desktop-update" disabled={working || blocked}
      aria-label={label} aria-live="polite" title={title}
      onClick={() => !failed && (draft || sharedDraft) ? setConfirm(true) : restart()}>
      <Icon size={16} aria-hidden="true" className={working ? 'spin' : undefined} />
      <span>{label}</span>
    </button>
    {confirm && <ConfirmAction title={t('updateDraft')} detail={t('updateDraftDetail')}
      action={t('updateRestart')} onConfirm={restart} onClose={() => setConfirm(false)} />}
  </>
}
