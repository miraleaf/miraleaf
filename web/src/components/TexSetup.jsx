import { useCallback, useEffect, useRef, useState } from 'react'
import { Feedback } from './Feedback.jsx'
import { usage } from '../usage.js'
import { bridge, hasDesktop, onTexProgress } from '../desktop.js'

const nativeSetup = Boolean(bridge?.prepareTex)
const readTex = async () => (await bridge.info().catch(() => null))?.tex

// 旧版桌面端只提供设置窗口和检测结果。用户明确选择安装后才等待，
// 即便设置窗口留在后台，也能在安装完成时继续这一次编译。
async function waitForSettings(signal) {
  await bridge.openSettings()
  if (signal.aborted) return 'cancelled'
  return new Promise(resolve => {
    let checking = false
    const finish = result => {
      clearInterval(timer)
      clearTimeout(timeout)
      window.removeEventListener('focus', check)
      signal.removeEventListener('abort', stop)
      resolve(result)
    }
    const stop = () => finish('cancelled')
    async function check() {
      if (checking) return
      checking = true
      const tex = await readTex()
      if (tex?.found) finish('ready')
      checking = false
    }
    const timer = setInterval(check, 3000)
    const timeout = setTimeout(stop, 90 * 60_000)
    window.addEventListener('focus', check)
    signal.addEventListener('abort', stop, { once: true })
    check()
  })
}

export function useTexSetup(projectId, missingTex, setIssuesOpen, firstBuild) {
  const [managed, setManaged] = useState(false)
  const [phase, setPhase] = useState(null)
  const [progress, setProgress] = useState(null)
  const [autoBuild, setAutoBuild] = useState(true)
  const pending = useRef(null)
  const stop = useCallback(() => pending.current?.abort(), [])
  useEffect(() => stop, [projectId, stop])
  function toggleBuild() {
    if (!pending.current) return
    pending.current.autoBuild = !pending.current.autoBuild
    if (!pending.current.autoBuild) usage('compile.auto','cancel')
    setAutoBuild(pending.current.autoBuild)
  }

  // 历史报告可能来自另一台电脑，只检查当前环境，不触发安装或编译。
  useEffect(() => {
    if (!bridge?.info || pending.current) return
    let active = true
    async function check() {
      const tex = await readTex()
      if (!active || !tex || pending.current) return
      setManaged(!!tex.managed)
      if (tex.found) { if (phase) setPhase('ready') }
      else if (!phase && (firstBuild || missingTex)) { setPhase('missing'); if (missingTex) setIssuesOpen(true) }
      else if (missingTex && phase === 'missing') setIssuesOpen(true)
      else if (phase === 'ready') setPhase('missing')
    }
    check()
    window.addEventListener('focus', check)
    return () => { active = false; window.removeEventListener('focus', check) }
  }, [firstBuild, missingTex, phase, setIssuesOpen])

  // AI 快捷操作和保存快捷键只做检测，保留原稿，不授权下载。
  const checkTex = useCallback(async () => {
    if (!hasDesktop || !bridge.info) return true
    if ((await readTex())?.found !== false) return true
    if (!pending.current) usage('compile.setup','missing')
    if (!pending.current) setPhase('missing')
    setIssuesOpen(true)
    return false
  }, [setIssuesOpen])

  const prepare = useCallback(async action => {
    if (action === 'retry') return true
    if (action === 'check' || (!nativeSetup && action !== 'settings')) return checkTex()
    const controller = new AbortController()
    pending.current = { abort: () => controller.abort(), autoBuild: true }
    const { signal } = controller
    const begin = performance.now()
    let started = false
    const unsubscribe = onTexProgress(next => {
      if (signal.aborted || next.projectId !== projectId || next.what !== 'setup') return
      if (!started) { usage('compile.setup','start'); started = true; setAutoBuild(true); setIssuesOpen(true) }
      setPhase('installing')
      setProgress(next)
    })
    try {
      const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve('cancelled'), { once: true }))
      if (!nativeSetup) { usage('compile.setup','start'); setPhase('waiting') }
      const task = nativeSetup ? bridge.prepareTex(projectId) : waitForSettings(signal)
      const result = await Promise.race([task, cancelled])
      if (result === 'ready' && !signal.aborted) {
        if (started) setManaged(true)
        if (started || !nativeSetup) usage('compile.setup','ok',performance.now()-begin)
        if (!pending.current.autoBuild) { setPhase('ready'); return false }
        if (started || !nativeSetup) { usage('compile.auto','start'); setIssuesOpen(false) }
        setPhase(null)
        return true
      }
      if (!signal.aborted || !nativeSetup) usage('compile.setup',result === 'failed' ? 'error' : 'cancel',performance.now()-begin)
      setPhase(result === 'failed' ? 'failed' : 'missing')
      if (!signal.aborted) setIssuesOpen(true)
      return false
    } catch {
      usage('compile.setup','error',performance.now()-begin)
      setPhase('failed')
      setIssuesOpen(true)
      return false
    } finally {
      unsubscribe()
      setProgress(null)
      pending.current = null
    }
  }, [projectId, checkTex, setIssuesOpen])
  return { phase, progress, managed, setPhase, prepare, stop, checkTex, autoBuild, toggleBuild }
}

export function TexSetup({ setup, compile, busy, openSettings, t }) {
  const { phase, progress, stop, autoBuild, toggleBuild } = setup
  const waiting = phase === 'waiting'
  const installing = phase === 'installing'
  const ready = phase === 'ready'
  const steps = { start: 'texStarting', extracting: 'texExtracting', packages: 'texPackages', ctan: 'texMirror', installer: 'texExtracted' }
  const message = progress?.message
  if (installing) return (
    <div className="issues-list tex-setup small">
      <div className="row gap">
        <progress aria-label={t('texPreparing')} max={1} value={!steps[message] && progress.fraction > 0 ? progress.fraction : undefined} />
        <span role="status">{steps[message] ? t(steps[message]) : t('texDownloaded').replace('{size}', message)}</span>
        <button className="small ghost" onClick={toggleBuild}>{t(autoBuild ? 'texStop' : 'texResume')}</button>
      </div>
      <span className="muted">{t(autoBuild ? 'texContinue' : 'texBackground')}</span>
    </div>
  )
  return (
    <div className="issues-list tex-setup small">
      {waiting && <p>{t('texWaiting')}</p>}
      {phase === 'failed' && <p role="alert">{t('texFailedHint')} <Feedback area="compile" diagnostic="missing_tex"/></p>}
      {phase === 'missing' && <p>{t(nativeSetup ? 'texSetup' : 'texSetupLegacy')} <Feedback area="compile" diagnostic="missing_tex"/></p>}
      <div className="row gap">
        {waiting ? <>
          <button className="small" onClick={openSettings}>{t('texSettings')}</button>
          <button className="small" onClick={stop}>{t('texStop')}</button>
        </> : <>
          {!ready && <button className="small primary" disabled={busy} onClick={() => compile(nativeSetup ? 'compile' : 'settings')}>
            {t(nativeSetup ? 'texInstallBuild' : 'texSettings')}
          </button>}
          {nativeSetup && !ready && <button className="small" onClick={openSettings}>{t('texSettings')}</button>}
          {(ready || !nativeSetup) && <button className={ready ? 'small primary' : 'small'} disabled={busy} onClick={() => compile('retry')}>{t('texRetry')}</button>}
        </>}
      </div>
    </div>
  )
}
