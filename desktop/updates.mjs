import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { desktopNotes } from '../shared/desktop-notes.js'

// Only reopen a workspace on the same server, once, on the expected version.
// Never save a token, query string, fragment or path supplied by the renderer.
const workspace = /^\/(?:project\/[0-9a-f-]{36}|library(?:\/read\/[0-9a-f-]{36})?|subscriptions|account)$/

export function rememberWorkspace(file, url, version) {
  const { origin, pathname } = new URL(url)
  if (workspace.test(pathname)) {
    try { writeFileSync(file, JSON.stringify({ origin, pathname, version }), { mode: 0o600 }) } catch {}
  }
}

export function resumeWorkspace(file, server, version) {
  try {
    const data = readFileSync(file, 'utf8')
    unlinkSync(file)
    const saved = JSON.parse(data)
    if (saved.version === version && saved.origin === new URL(server).origin && workspace.test(saved.pathname)) {
      return saved.origin + saved.pathname
    }
  } catch {}
  return server
}

// Only a verified, fully downloaded release has an install action. Background
// checks (including failures while offline) never open a window or interrupt work.
export function createDesktopUpdates(autoUpdater, notify) {
  autoUpdater.autoInstallEvent = 'manual'
  autoUpdater.autoDownload = true
  autoUpdater.allowDowngrade = false
  autoUpdater.allowPrerelease = false
  autoUpdater.crossOriginHeaders = () => []
  // The download mirror serves complete, signed releases without blockmaps.
  autoUpdater.disableDifferentialDownload = true

  let state = { phase: 'idle' }
  let checking = false
  const set = (phase, release = state) => {
    const { version, releaseNotes } = release
    state = phase === 'idle' ? { phase } : { phase, version, ...(releaseNotes && { releaseNotes }) }
    notify(state)
  }
  function failed() {
    if (state.phase !== 'idle' && state.phase !== 'failed') set('failed')
  }
  autoUpdater.on('error', failed)
  autoUpdater.on('update-downloaded', ({ version, releaseNotes }) => {
    set('ready', { version, releaseNotes: desktopNotes(releaseNotes, version) })
  })

  async function check() {
    if (checking || !['idle', 'failed'].includes(state.phase)) return
    checking = true
    if (state.phase === 'failed') set('retrying')
    try {
      const result = await autoUpdater.checkForUpdates()
      await result?.downloadPromise
      if (state.phase === 'retrying') set('idle')
    } catch {
      failed()
    } finally {
      checking = false
    }
  }

  function restart() {
    if (state.phase === 'failed') {
      void check()
    } else if (state.phase === 'ready') {
      set('installing')
      try {
        autoUpdater.quitAndInstall({ isSilent: true, isForceRunAfter: true })
      } catch {
        failed()
      }
    }
    return state
  }

  return { check, restart, status: () => state }
}
