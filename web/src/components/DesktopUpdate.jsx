import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, CircleArrowUp, Download, Loader2, RefreshCw } from 'lucide-react'
import { desktopNotes } from '@shared/desktop-notes.js'
import { downloadLink } from '@shared/public-pages.js'
import { bridge } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { ConfirmAction } from './ConfirmAction.jsx'

// 文献草稿在页面之间共享，切到其他工作区后重启也会丢失。
export const UpdateDraftContext = createContext(false)

async function downloadManifest() {
  const response = await fetch('/download/manifest.json', { cache: 'no-cache', credentials: 'omit', redirect: 'error' })
  return response.ok ? response.json() : null
}

// 已发布的旧客户端没有安装接口。仅提示本机平台已发布的新版，
// 从当前站点打开下载页，不接受清单里的任意下载地址。
let legacyCheck
async function legacyRelease() {
  const { version, platform } = await bridge.info()
  const os = { darwin: 'mac', win32: 'win', linux: 'linux' }[platform]
  if (!os || !/^\d+\.\d+\.\d+$/.test(version)) return null
  const latest = await downloadManifest()
  if (!/^\d+\.\d+\.\d+$/.test(latest?.version) || !latest.files?.some(file => file.platform?.startsWith(os + '-'))) return null
  const current = version.split('.').map(Number)
  const difference = latest.version.split('.').map((part, i) => Number(part) - current[i]).find(n => n !== 0)
  return difference > 0 ? { phase: 'manual', version: latest.version, releaseNotes: latest.releaseNotes } : null
}

function UpdateDetails({ version, notes }) {
  const { t } = useI18n()
  const id = useId()
  const panel = useRef(null)
  const title = t('updateNotes').replace('{version}', version)
  return <>
    <button type="button" className="desktop-update-more" aria-label={title} title={title} popoverTarget={id}
      onClick={event => {
        const box = event.currentTarget.getBoundingClientRect()
        panel.current.style.setProperty('--update-right', `${innerWidth - box.right}px`)
        panel.current.style.setProperty('--update-top', `${box.bottom + 8}px`)
      }}>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    <section id={id} ref={panel} className="desktop-update-notes" aria-label={title} popover="auto" tabIndex={0}>
      <h3>{title}</h3>
      {notes.advice && <p>{notes.advice}</p>}
      <ul>{notes.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </section>
  </>
}

export function DesktopUpdate({ draft, busy, canRestart }) {
  const { t, lang } = useI18n()
  const sharedDraft = useContext(UpdateDraftContext)
  const [state, setState] = useState(null)
  const [fallback, setFallback] = useState(null)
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

  // 已安装的早期自动更新客户端只转发版本号。补读同版本说明，不延迟重启按钮。
  const missingVersion = state?.phase === 'ready' && !state.releaseNotes ? state.version : null
  useEffect(() => {
    if (!missingVersion) return
    let active = true
    downloadManifest().then(latest => {
      if (active && latest?.version === missingVersion) setFallback(desktopNotes(latest.releaseNotes, missingVersion))
    }).catch(() => {})
    return () => { active = false }
  }, [missingVersion])

  if (!state || state.phase === 'idle') return null
  const release = desktopNotes(state.releaseNotes ?? fallback, state.version)
  const notes = release?.[lang] ?? release?.en ?? release?.zh
  const manual = state.phase === 'manual'
  const failed = state.phase === 'failed'
  const working = state.phase === 'installing' || state.phase === 'retrying'
  const blocked = state.phase === 'ready' && (busy || waiting)
  const label = t(failed ? 'updateRetry' : state.phase === 'retrying' ? 'updateChecking' :
    working ? 'updateRestarting' : waiting ? 'updateWait' : 'updateRestart')
  const title = blocked ? t('updateBusy') : failed ? t('updateFailed') :
    [t(manual ? 'updateAvailable' : 'updateReady').replace('{version}', state.version), notes?.advice].filter(Boolean).join('\n')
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
    <div className="desktop-update-group">
      {manual ? <a className="button desktop-update" target="_blank" rel="noreferrer"
        href={downloadLink('/download/', lang)} aria-label={t('updateDownload')} title={title}>
        <Download size={16} aria-hidden="true"/><span>{t('updateDownload')}</span>
      </a> : <button type="button" className="desktop-update" disabled={working || blocked}
        aria-label={label} aria-live="polite" title={title}
        onClick={() => !failed && (draft || sharedDraft) ? setConfirm(true) : restart()}>
        <Icon size={16} aria-hidden="true" className={working ? 'spin' : undefined} />
        <span>{label}</span>
      </button>}
      {notes && <UpdateDetails key={state.version} version={state.version} notes={notes} />}
    </div>
    {confirm && <ConfirmAction title={t('updateDraft')} detail={t('updateDraftDetail')}
      action={t('updateRestart')} onConfirm={restart} onClose={() => setConfirm(false)} />}
  </>
}
