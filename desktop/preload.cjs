// Bridge between the Miraleaf web UI (served by the configured server) and
// the local compiler. Main re-checks the caller's origin on every call.
const { contextBridge, ipcRenderer } = require('electron')

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args)

const desktop = {
  // 当前版本能将工作区链接打开为独立的桌面窗口。
  multiWindow: true,
  updates: {
    status: () => call('miraleaf:update-status'),
    onChange: listener => {
      const heard = (_event, state) => listener(state)
      ipcRenderer.on('miraleaf:update-state', heard)
      return () => ipcRenderer.removeListener('miraleaf:update-state', heard)
    },
    restart: () => {
      if (!navigator.userActivation.isActive) throw new Error('user action required')
      return call('miraleaf:restart-update')
    },
  },
  writing: {
    nativeChat: true,
    assistantSettings: true,
    request: (project, user, action, data) => {
      if (action==='configure' && !navigator.userActivation.isActive) throw new Error('user action required')
      return call('miraleaf:writing', project, user, action, data)
    },
    onEvent: listener => {
      const heard = (_event, update) => listener(update)
      ipcRenderer.on('miraleaf:writing-event', heard)
      return () => ipcRenderer.removeListener('miraleaf:writing-event', heard)
    },
  },
  checkCaptures: () => call('miraleaf:captures'),
  info: () => call('miraleaf:info'),
  prepareTex: projectId => {
    if (!navigator.userActivation.isActive) throw new Error('user action required')
    return call('miraleaf:prepare-tex', projectId)
  },
  stale: (projectId, manifest) => call('miraleaf:stale', projectId, manifest),
  apply: (projectId, manifest, contents) => call('miraleaf:apply', projectId, manifest, contents),
  compile: (projectId, options) => call('miraleaf:compile', projectId, options),
  // While a compile or a marked build waits for TinyTeX to fetch packages: `listener({ projectId, what, stage, packages, name, index, total })`. Returns the way to stop listening.
  onTexProgress: listener => {
    const heard = (event, info) => listener(info)
    ipcRenderer.on('miraleaf:tex-progress', heard)
    return () => ipcRenderer.removeListener('miraleaf:tex-progress', heard)
  },
  forward: (projectId, file, line, column) => call('miraleaf:forward', projectId, file, line, column),
  inverse: (projectId, page, x, y) => call('miraleaf:inverse', projectId, page, x, y),
  snippet: (projectId, options) => call('miraleaf:snippet', projectId, options),
  layout: projectId => call('miraleaf:layout', projectId),
  pdfUrl: projectId => call('miraleaf:pdf-url', projectId),
  sharedPdf: projectId => call('miraleaf:shared-pdf', projectId),
  savePdf: (projectId, name) => call('miraleaf:save-pdf', projectId, name),
  // The marked-up manuscript of a revision: a saved version is synced like the project, then compared with it.
  versionStale: (projectId, versionId, manifest) => call('miraleaf:version-stale', projectId, versionId, manifest),
  versionApply: (projectId, versionId, manifest, contents) => call('miraleaf:version-apply', projectId, versionId, manifest, contents),
  marked: (projectId, options) => call('miraleaf:marked', projectId, options),
  markedPdf: (projectId, to) => call('miraleaf:marked-pdf', projectId, to),
  saveMarked: (projectId, to, name) => call('miraleaf:save-marked', projectId, to, name),
  openSettings: () => call('miraleaf:open-settings'),
  // LuaLaTeX runs only for a project trusted on this computer: this puts the question to the person (the app's own dialog) and answers whether it is allowed.
  trustLua: (projectId, name) => call('miraleaf:trust-lua', projectId, name),
  // Library PDFs: a local store (optionally a cloud-synced folder or WebDAV); nothing goes to the Miraleaf server.
  library: {
    status: keys => call('miraleaf:library-status', keys),
    open: key => call('miraleaf:library-open', key),
    fetch: (key, url) => call('miraleaf:library-fetch', key, url),
    import: key => call('miraleaf:library-import', key),
    reveal: key => call('miraleaf:library-reveal', key),
    remove: key => call('miraleaf:library-remove', key),
    rekey: (from, to) => call('miraleaf:library-rekey', from, to),
    sync: () => call('miraleaf:library-sync'),
    settings: () => call('miraleaf:library-settings'),
    configure: next => call('miraleaf:library-configure', next),
  },
}

contextBridge.exposeInMainWorld('miraleafDesktop', desktop)
// The name it had before the project was renamed Miraleaf, for a server still running a web app from then.
contextBridge.exposeInMainWorld('superleafDesktop', desktop)
