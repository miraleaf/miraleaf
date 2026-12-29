import { app, autoUpdater as nativeUpdater, BrowserWindow, Menu, dialog, ipcMain, net, protocol, safeStorage, screen, session, shell } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { receiveCapture, captureRuntime } from './captures.mjs'
import { assistantKeys } from './assistant-keys.mjs'
import { openAssistantDialog, registerAssistantDialog } from './assistant-dialog.mjs'
import { createWritingBridge } from './writing-bridge.mjs'
import { createLocalCompiler, engineOf, run as runProgram, usesLua } from './compiler.mjs'
import { createPdfStore, reusablePassword } from './library.mjs'
import { createWebdavLimiter } from './webdav-limit.mjs'
import { createDesktopUpdates, rememberWorkspace, resumeWorkspace } from './updates.mjs'
import { detectTex, installBasics, installTinyTeX, tlmgrProgress, withMissingPackages } from './tex.mjs'
import { createTexSetup } from './tex-setup.mjs'

/**
 * Miraleaf desktop: the collaborative editor is served by a Miraleaf
 * server (miraleaf.lunemira.com or a self-hosted instance) and shown in independent windows;
 * everything heavy — LaTeX compilation, PDFs, SyncTeX, Visual-view snippets
 * — runs and stays on this machine. The page reaches it only through the
 * narrow `window.miraleafDesktop` bridge in preload.cjs, and only when the
 * page comes from the configured server.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const SCHEME = 'miraleaf-build'
const LIBRARY_SCHEME = 'miraleaf-library'
const DEFAULT_SERVER = 'https://miraleaf.lunemira.com'
// Addresses the app once opened that no longer serve Miraleaf: up to 0.1.1 the company home page, in 0.1.2 the address from
// before the rename (it now only forwards here). Installs that saved one are moved over.
const RETIRED_DEFAULTS = new Set(['https://lunemira.com', 'https://www.lunemira.com', 'https://superleaf.lunemira.com'])

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: LIBRARY_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
])

const dataDir = () => app.getPath('userData')
const settingsFile = () => path.join(dataDir(), 'settings.json')
const updateReturnFile = () => path.join(dataDir(), 'update-return.json')
// libraryDir: where library PDFs live (a cloud-synced folder works as sync); webdav: { url, username, password (encrypted with the OS keychain) }.
let settings = { serverUrl: '', texBin: '', shellEscape: false, compressSharedPdf: true, libraryDir: '', webdav: null }
let tex = { found: false, env: process.env, latexmk: false }
let compiler
let pdfStore
let davLimiter
// 同一份配置只运行一个进程。按 WebContents 区分工作窗口，设置页和普通弹窗不加入。
const workspaces = new Map()
let settingsWindow
let updates
let updateWorkspace

async function startUpdates() {
  // Only official builds with a bundled trust key can update. The configured
  // Miraleaf server (including a self-hosted one) cannot supply installers.
  if (!app.isPackaged || !existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return
  if (process.platform === 'linux' && !process.env.APPIMAGE) return
  const { autoUpdater } = await import('electron-updater')
  const controller = createDesktopUpdates(autoUpdater, state => {
    for (const contents of workspaces.keys()) {
      const frame = contents.mainFrame
      if (frame.origin === serverOrigin()) frame.send('miraleaf:update-state', state)
    }
  })
  const config = await autoUpdater.configOnDisk.value
  if (!config.updateManifestPublicKey) return
  updates = controller
  nativeUpdater.on('before-quit-for-update', () => {
    if (updateWorkspace && updates.status().phase === 'installing') {
      rememberWorkspace(updateReturnFile(), updateWorkspace, updates.status().version)
    }
  })
  void updates.check()
  setInterval(() => {
    if (updates.status().phase === 'idle') void updates.check()
  }, 4 * 60 * 60 * 1000).unref()
}

function loadSettings() {
  try { settings = { ...settings, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) } } catch {}
  if (RETIRED_DEFAULTS.has(String(settings.serverUrl).replace(/\/+$/, ''))) settings.serverUrl = DEFAULT_SERVER
}
async function saveSettings(next) {
  settings = { ...settings, ...next }
  await fs.mkdir(dataDir(), { recursive: true })
  await fs.writeFile(settingsFile(), JSON.stringify(settings, null, 2))
}
const serverOrigin = () => { try { return new URL(settings.serverUrl).origin } catch { return null } }
const texSetup = createTexSetup({
  detect: () => tex.found ? tex : refreshTex(),
  async install(progress) {
    const installed = await installTinyTeX(dataDir(), net.fetch, progress)
    await saveSettings({ texBin: '' })
    tex = installed
  },
})
// CTAN 安装过程中 pdflatex 可能先于基础宏包出现，等安装器完成再使用。
function refreshTex(bin = settings.texBin) {
  if (!texSetup.busy) tex = detectTex(dataDir(), bin || undefined)
  return tex
}
const texInfo = () => ({ ghostscript: Boolean(tex.ghostscript), found: tex.found, kind: tex.kind ?? null, binDir: tex.binDir ?? null, latexmk: tex.latexmk, synctex: Boolean(tex.synctex), managed: Boolean(tex.managed) })

/** One build directory per (server, project): the same project id on two servers never collides. */
const keyOf = projectId => createHash('sha1').update(`${serverOrigin()}\n${projectId}`).digest('hex').slice(0, 32)
const buildUrl = (key, file) => `${SCHEME}://${key}/${file}`

/* ------------------------------ windows ------------------------------ */

function lockDown(window, allowed) {
  const contents = window.webContents
  contents.on('will-navigate', (event, url) => {
    const origin = (() => { try { return new URL(url).origin } catch { return null } })()
    if ((origin && origin === allowed()) || url.startsWith('file:')) return
    event.preventDefault()
    if (/^https?:/.test(url)) shell.openExternal(url)
  })
  contents.setWindowOpenHandler(({ url, postBody }) => {
    const origin = (() => { try { return new URL(url).origin } catch { return null } })()
    // 仅将工作窗口发起的同站工作区链接提升为独立窗口。不继承 opener、窗口参数或 POST 数据。
    if (!postBody && origin && origin === allowed() && workspaces.has(contents) && contents.mainFrame.origin === origin) {
      const { pathname } = new URL(url)
      if (url === origin + pathname && /^\/(?:project\/[0-9a-f-]{36}|library(?:\/read\/[0-9a-f-]{36}(?:\/project\/[0-9a-f-]{36})?)?|subscriptions)?$/.test(pathname)) {
        openMain(url)
        return { action: 'deny' }
      }
    }
    // Same-site popups (a raw figure, a log) open without the bridge; everything else in the browser.
    if (origin && origin === allowed()) return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { sandbox: true, contextIsolation: true, preload: undefined } } }
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  // Frames inside a page load web documents only: any other scheme would go to the program registered for it
  // (ms-msdt:, search-ms:, smb:, a custom scheme…). The main frame is will-navigate's.
  contents.on('will-frame-navigate', details => {
    if (!details.isMainFrame && !/^(https?|about|blob|data):/i.test(details.url)) details.preventDefault()
  })
  // A popup allowed above (a raw figure, a log) is held to the same rules as the window that opened it.
  contents.on('did-create-window', child => lockDown(child, allowed))
}

function openMain(url = settings.serverUrl) {
  if (!serverOrigin()) return openSettings()
  const current = BrowserWindow.getFocusedWindow()
  const bounds = current && workspaces.has(current.webContents) ? current.getBounds() : null
  let placement = { width: 1440, height: 900 }
  if (bounds) {
    // 在当前屏幕错开新窗口，原窗口的大小和位置保持不变。
    const area = screen.getDisplayMatching(bounds).workArea
    const width = Math.min(bounds.width, area.width - 32)
    const height = Math.min(bounds.height, area.height - 32)
    const x = bounds.x + 28, y = bounds.y + 28
    placement = {
      width, height,
      x: x + width > area.x + area.width ? area.x : Math.max(area.x, x),
      y: y + height > area.y + area.height ? area.y : Math.max(area.y, y),
    }
  }
  const window = new BrowserWindow({
    ...placement, minWidth: 520, minHeight: 500, title: 'Miraleaf', show: false,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  })
  const contents = window.webContents
  const writing = writingFor(window)
  const workspace = { writing, failed: false }
  workspaces.set(contents, workspace)
  window.once('ready-to-show', () => window.show())
  lockDown(window, serverOrigin)
  // 电脑刚启动时，网络或本机服务可能还没有就绪。只重试工作窗口的初始地址。
  let starting = true, attempts = 0, retry
  const retryStart = target => {
    if (!starting || attempts >= 4 || !target || new URL(url).origin !== serverOrigin()) return false
    if (new URL(target).href !== new URL(url).href) return false
    clearTimeout(retry)
    retry = setTimeout(() => {
      if (!contents.isDestroyed() && starting && workspace.failed && new URL(url).origin === serverOrigin()) {
        void window.loadURL(url).catch(() => {})
      }
    }, 1000 * 2 ** attempts++)
    return true
  }
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument, url }) => {
    if (!isMainFrame) return
    clearTimeout(retry)
    if (!isSameDocument) { workspace.failed = false; writing.clear() }
    else writing.navigate(new URL(url).pathname.match(/^\/project\/([^/]+)/)?.[1])
  })
  contents.on('render-process-gone', writing.clear)
  contents.once('destroyed', () => { clearTimeout(retry); workspaces.delete(contents); writing.clear() })
  contents.on('did-navigate', (_event, target, status) => {
    if (starting && [502,503,504].includes(status)) {
      workspace.failed = true
      if (retryStart(target)) return
      openSettings(settings.serverUrl + ': HTTP ' + status, window)
    }
    starting = false
  })
  contents.on('did-fail-load', (event, code, description, target, isMainFrame) => {
    if (!isMainFrame || code === -3) return
    workspace.failed = true
    if ([-7,-21,-100,-101,-102,-105,-106,-109,-118].includes(code) && retryStart(target)) return
    openSettings(settings.serverUrl + ': ' + description, window)
  })
  void window.loadURL(url).catch(() => {}) // did-fail-load 提供修改地址和重试入口
}

function openSettings(error = '', parent = BrowserWindow.getFocusedWindow()) {
  if (settingsWindow && !settingsWindow.isDestroyed()) { settingsWindow.focus(); settingsWindow.webContents.send('miraleaf:settings-error', error); return }
  settingsWindow = new BrowserWindow({
    // The size is the page's, not the frame's: with a title bar and menu inside 620 px, Windows cut off the Save button.
    width: 560, height: 680, useContentSize: true, resizable: false, title: 'Miraleaf', parent: parent && workspaces.has(parent.webContents) ? parent : undefined,
    webPreferences: { preload: path.join(here, 'settings-preload.cjs'), contextIsolation: true, sandbox: true },
  })
  if (process.platform !== 'darwin') settingsWindow.removeMenu()
  lockDown(settingsWindow, () => null)
  settingsWindow.loadFile(path.join(here, 'settings.html'), { query: { error } })
  settingsWindow.on('closed', () => { settingsWindow = null })
}

function buildMenu() {
  const zh = app.getLocale().startsWith('zh')
  const windows = [
    { id: 'new-window', label: zh ? '新建窗口' : 'New Window', accelerator: 'CmdOrCtrl+N', click: () => openMain() },
    { id: 'library-window', label: zh ? '在新窗口打开文献库' : 'Open Library in New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => openMain(serverOrigin() + '/library') },
  ]
  const settingsItem = { label: zh ? '服务器与 TeX 设置…' : 'Server and TeX settings…', accelerator: 'CmdOrCtrl+,', click: () => openSettings() }
  const template = [
    ...(process.platform === 'darwin' ? [{ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, settingsItem, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: zh ? '文件' : 'File', submenu: [
      ...windows, { type: 'separator' },
      ...(process.platform === 'darwin' ? [] : [settingsItem]),
      { label: zh ? '打开构建目录' : 'Open build folder', click: () => shell.openPath(path.join(dataDir(), 'builds')) },
      { type: 'separator' }, { role: 'close', accelerator: 'CmdOrCtrl+W' },
      ...(process.platform === 'darwin' ? [] : [{ role: 'quit' }]),
    ] },
    { role: 'editMenu', label: zh ? '编辑' : 'Edit' },
    { label: zh ? '视图' : 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu', label: zh ? '窗口' : 'Window' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  if (process.platform === 'darwin') app.dock.setMenu(Menu.buildFromTemplate(windows))
}

// 升级和更换服务器影响所有窗口，发起操作的页面看不到其他窗口的草稿。
async function confirmAllWindows(parent, restart) {
  if (workspaces.size < 2) return true
  const zh = app.getLocale().startsWith('zh')
  const action = restart ? (zh ? '重启升级' : 'Restart to update') : (zh ? '切换服务器' : 'Switch server')
  const { response } = await dialog.showMessageBox(parent, {
    type: 'warning', defaultId: 0, cancelId: 0, noLink: true,
    buttons: [zh ? '取消' : 'Cancel', action],
    message: restart
      ? (zh ? '重启升级会关闭所有窗口，是否继续？' : 'Close all windows and restart to update?')
      : (zh ? '切换服务器会重新加载所有窗口，是否继续？' : 'Switch server and reload all windows?'),
    detail: zh ? '请先保存所有窗口的草稿，等待编译和同步完成。' : 'Save drafts in every window and wait for builds and sync to finish first.',
  })
  return response === 1 && !parent.isDestroyed()
}

/* -------------------------------- IPC -------------------------------- */

/** Only the configured server's pages may drive the local compiler. */
function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    const origin = (() => { try { return new URL(event.senderFrame.url).origin } catch { return null } })()
    if (!origin || origin !== serverOrigin() || !workspaces.has(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error('forbidden')
    return action(event, ...args)
  })
}
const projectIdOf = value => {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) throw new Error('bad project id')
  return value
}

const processingTools = () => captureRuntime(dataDir(), process.env,
  app.isPackaged ? path.join(process.resourcesPath,'speech') : path.join(here,'build','speech'))
// 授权只对当前服务器上的当前登录账号生效。切换账号不继承上一个人的选择。
const minutesKey = (origin,user) => createHash('sha256').update(origin+'\n'+user).digest('hex')
async function minutesAccount() {
  const origin=serverOrigin()
  if (!origin) return null
  try {
    const response=await session.defaultSession.fetch(origin+'/api/me',{credentials:'include',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)})
    const {user}=await response.json()
    return user?.id && origin===serverOrigin() ? minutesKey(origin,user.id) : null
  } catch { return null }
}
let receiving = false
async function checkCaptures() {
  const origin = serverOrigin()
  if (receiving || !origin || settings.captureSync === false || !workspaces.size) return
  receiving = true
  try {
    const active = () => serverOrigin() === origin && settings.captureSync !== false
    const more = await receiveCapture({origin, dataDir:dataDir(), active, runtime:processingTools(),
      minutesEnabled:user=>settings.minutesAccount===minutesKey(origin,user),
      fetch:(url,init)=>session.defaultSession.fetch(url,init)})
    if (more) setTimeout(checkCaptures, 300).unref()
  } catch (error) {
    // 离线或服务器尚未升级时保持待处理，下一次检查自动重试。
    if (error.message !== 'offline') console.warn('[capture] local processor unavailable',error.code || 'unavailable')
  } finally { receiving = false }
}

let keys
const writingFor = window => createWritingBridge({
  keys,
  configure({origin,user,name,signal,language}) {
    return openAssistantDialog(window,{origin,user,name,keys,zh:language ? language==='zh' : app.getLocale().startsWith('zh'),
      valid:async()=>!signal.aborted && await minutesAccount()===minutesKey(origin,user) && !signal.aborted,
      changed:()=>{
        for (const [contents,workspace] of workspaces) {
          workspace.writing.invalidate(origin,user,name)
          if (!contents.isDestroyed()) contents.send('miraleaf:writing-event',{type:'configured',name})
        }
      },
    })
  },
  fetch: (url, options) => session.defaultSession.fetch(url, options),
  async pick() {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openDirectory', 'multiSelections'],
      message: app.getLocale().startsWith('zh') ? '选择允许写作助手读取的实验文件夹' : 'Choose experiment folders for read-only access',
    })
    return canceled ? [] : filePaths
  },
  async confirm({ origin, project, client, provider, input, language }) {
    const zh = language ? language==='zh' : app.getLocale().startsWith('zh')
    const folders = input.folders.map(f => f.root).join('\n')
    const text = input.text.slice(0, 300) + (input.text.length > 300 ? '…' : '')
    const { response, checkboxChecked } = await dialog.showMessageBox(window, {
      type: 'question', defaultId: 0, cancelId: 0, noLink: true,
      buttons: zh ? ['取消', '允许本次请求'] : ['Cancel', 'Allow this request'],
      checkboxLabel: zh ? '允许本次对话继续访问此项目和所列文件夹（空闲 15 分钟后失效）' :
        'Allow follow-ups in this chat for this project and listed folders until idle for 15 minutes',
      checkboxChecked: false,
      message: zh ? `使用 ${provider} 处理“${project.name}”？` : `Use ${provider} for “${project.name}”?`,
      detail: [
        origin + '\n' + (client.host ? client.host+' · '+client.model : [client.command, ...client.args].join(' ')),
        client.host ? (zh ? '对话、论文和读取的实验数据可能发给模型服务商，费用由你的 API 账户承担。改稿需经作者确认。' :
          'Your API provider may receive the chat, manuscript and shared data. API charges apply. Authors review proposals.') :
        zh ? '此程序将以你的身份运行。对话、论文和读取的实验数据可能发给模型服务商。MCP 可提出改稿，正文由协作者确认。' :
          'This program runs as you. The model provider may receive the conversation, manuscript and data read by the CLI. Collaborators review MCP edits before applying them.',
        folders && (zh ? '只读文件夹\n' : 'Read-only folders\n') + folders,
        text,
      ].filter(Boolean).join('\n\n'),
    })
    return response === 1 && (checkboxChecked ? 'session' : true)
  },
})
function clearWriting() {
  for (const { writing } of workspaces.values()) writing.clear()
}
app.on('before-quit', clearWriting)

function registerIpc() {
  registerAssistantDialog()
  handle('miraleaf:update-status', () => updates?.status() ?? { phase: 'idle' })
  handle('miraleaf:restart-update', async event => {
    if (updates?.status().phase === 'ready') {
      const frame = event.senderFrame
      if (!await confirmAllWindows(BrowserWindow.fromWebContents(event.sender), true) ||
          event.sender.isDestroyed() || event.sender.mainFrame !== frame || frame.origin !== serverOrigin()) return updates.status()
      updateWorkspace = event.sender.getURL()
    }
    return updates?.restart() ?? { phase: 'idle' }
  })
  handle('miraleaf:writing', (event, projectId, userId, action, data) => {
    const frame = event.senderFrame
    if (new URL(frame.url).pathname.match(/^\/project\/([^/]+)/)?.[1] !== projectIdOf(projectId)) throw new Error('forbidden')
    const { writing } = workspaces.get(event.sender)
    return writing.request({ origin: serverOrigin(), projectId, userId, action, data,
      report: update => {
        if (!event.sender.isDestroyed() && event.sender.mainFrame === frame) {
          frame.send('miraleaf:writing-event', { projectId, userId, turn: data.turn, ...update })
        }
      },
    })
  })
  handle('miraleaf:captures', () => { void checkCaptures() })
  handle('miraleaf:info', () => ({ version: app.getVersion(), platform: process.platform, tex: texInfo() }))

  handle('miraleaf:stale', (event, projectId, manifest) => compiler.stale(keyOf(projectIdOf(projectId)), manifest))
  handle('miraleaf:apply', async (event, projectId, manifest, contents) => { await compiler.apply(keyOf(projectIdOf(projectId)), manifest, contents); return true })

  /* What a first compile is waiting for: the window that asked hears which packages TinyTeX is fetching
     (a Chinese paper's first build downloads the Fandol fonts for minutes; "compiling" alone looks stuck). */
  const texProgress = (event, projectId, what) => info => {
    if (!event.sender.isDestroyed()) event.sender.send('miraleaf:tex-progress', { projectId: projectIdOf(projectId), what, ...info })
  }

  // 项目页面只能请求本机确认，不能指定安装源、目录或绕过确认。
  handle('miraleaf:prepare-tex', async (event, projectId) => {
    const frame = event.senderFrame
    const parent = BrowserWindow.fromWebContents(event.sender)
    const route = '/project/' + projectIdOf(projectId)
    const current = () => !event.sender.isDestroyed() && event.sender.mainFrame === frame &&
      frame.origin === serverOrigin() && new URL(frame.url).pathname.split('/').slice(0, 3).join('/') === route
    if (!current()) throw new Error('forbidden')
    const notify = texProgress(event, projectId, 'setup')
    const zh = app.getLocale().startsWith('zh')
    try {
      return await texSetup.prepare(async () => {
        const { response } = await dialog.showMessageBox(parent, {
          type: 'question', defaultId: 0, cancelId: 0, noLink: true,
          buttons: zh ? ['稍后', '安装并编译'] : ['Later', 'Install and compile'],
          message: zh ? '首次生成 PDF 需要安装编译工具' : 'Set up PDF compilation on this computer?',
          detail: zh
            ? 'Miraleaf 将在本机安装 TinyTeX（下载约 100 MB），并按需补装宏包。你可以继续写作，安装完成后会自动编译当前项目。'
            : 'Miraleaf will install TinyTeX on this computer (about 100 MB to download) and add packages as needed. Keep writing while it installs. Your project will compile automatically when ready.',
        })
        return response === 1 && current()
      }, info => { if (current()) notify(info) })
    } catch {
      // 安装器的诊断可能包含本地路径。详细信息留在本机设置窗口。
      return 'failed'
    }
  })

  handle('miraleaf:compile', async (event, projectId, options) => {
    const key = keyOf(projectIdOf(projectId))
    if (!tex.found) refreshTex()
    if (!tex.found) return { status: 'failure', durationMs: 0, pages: null, log: '', issues: [{ level: 'error', file: null, line: null, message: 'No TeX distribution found. Install one, or let Miraleaf install TinyTeX (Settings). / 未找到 TeX 发行版' }], noTex: true }
    // LuaLaTeX only for a project the person trusts here: asked once per compile until it is allowed; refused, the compile fails saying why.
    const lua = usesLua(engineOf(options?.engine)) ? await askLuaTrust(event, projectId, options?.name) : false
    const compileOptions = { engine: options?.engine, main: options?.main, timeoutSeconds: Math.min(900, Number(options?.timeoutSeconds) || 180), shellEscape: settings.shellEscape, lua }
    const { result, installed } = await withMissingPackages(tex, () => compiler.compile(key, compileOptions), { failed: built => built.status === 'failure', logOf: built => built.log, notify: texProgress(event, projectId, 'compile') })
    if (installed.length) result.issues.unshift({ level: 'info', file: null, line: null, message: `TinyTeX: installed ${installed.join(', ')}` })
    return { ...result, pdfUrl: result.status === 'failure' ? null : `${buildUrl(key, 'output.pdf')}?v=${Date.now()}`,
      previousUrl: result.previous ? `${buildUrl(key, 'previous.pdf')}?v=${Date.now()}` : null }
  })

  /* The marked-up manuscript of a revision: what changed since a saved version (compiler.marked). The old side is synced
     into a build directory of its own, the same way the project is; so is the new side when it is a saved version too. */
  const versionKey = (projectId, versionId) => createHash('sha1').update(`${serverOrigin()}\n${projectIdOf(projectId)}\n${projectIdOf(versionId)}`).digest('hex').slice(0, 32)
  const VERSION_MARK = '.miraleaf-version'
  /** Version trees are only caches: those not used for a week are removed. */
  async function pruneVersions() {
    const root = path.join(dataDir(), 'builds')
    for (const name of await fs.readdir(root).catch(() => [])) {
      const mark = await fs.stat(path.join(root, name, VERSION_MARK)).catch(() => null)
      if (mark && Date.now() - mark.mtimeMs > 7 * 24 * 3600_000) await fs.rm(path.join(root, name), { recursive: true, force: true }).catch(() => {})
    }
  }
  handle('miraleaf:version-stale', (event, projectId, versionId, manifest) => compiler.stale(versionKey(projectId, versionId), manifest))
  handle('miraleaf:version-apply', async (event, projectId, versionId, manifest, contents) => {
    const dir = await compiler.apply(versionKey(projectId, versionId), manifest, contents)
    await fs.writeFile(path.join(dir, VERSION_MARK), new Date().toISOString())
    return true
  })
  const markedKey = (projectId, to) => to ? versionKey(projectId, to) : keyOf(projectIdOf(projectId))
  handle('miraleaf:marked', async (event, projectId, options) => {
    const key = markedKey(projectId, options?.to)
    const from = versionKey(projectId, options?.from)
    if (!tex.found) refreshTex()
    if (!tex.found) return { status: 'failure', noTex: true, mode: null, pages: null, durationMs: 0, log: '', attempts: [], issues: [{ level: 'error', file: null, line: null, message: 'No TeX distribution found. Install one, or let Miraleaf install TinyTeX (Settings). / 未找到 TeX 发行版。' }] }
    const lua = usesLua(engineOf(options?.engine)) ? await askLuaTrust(event, projectId, options?.name) : false
    const build = () => compiler.marked(key, from, { engine: options?.engine, main: String(options?.main), oldMain: String(options?.oldMain ?? options?.main), timeoutSeconds: Math.min(900, Number(options?.timeoutSeconds) || 300), shellEscape: settings.shellEscape, lua })
    // A minimal TeX lacks what the marks are drawn with (ulem) the first time: installed like any other missing package.
    const notify = texProgress(event, projectId, 'marked')
    const attempt = () => withMissingPackages(tex, build, { failed: built => Boolean(built.notFound), logOf: built => built.notFound ?? '', notify })
    let { result, installed } = await attempt()
    if (result.missing === 'latexdiff' && tex.managed && tex.tlmgr) {
      notify({ stage: 'install', packages: ['latexdiff'] })
      const added = await runProgram(path.join(tex.binDir, process.platform === 'win32' ? 'tlmgr.bat' : 'tlmgr'), ['install', 'latexdiff'], {
        cwd: tex.binDir, timeoutMs: 10 * 60_000, env: tex.env, onOutput: tlmgrProgress(step => notify({ stage: 'install', packages: ['latexdiff'], ...step })),
      })
      notify({ stage: 'run' })
      if (added.code === 0) {
        const again = await attempt()
        result = again.result
        installed = [...installed, 'latexdiff', ...again.installed]
      }
    }
    pruneVersions().catch(() => {})
    if (installed.length) result.issues.unshift({ level: 'info', file: null, line: null, message: `TinyTeX: installed ${installed.join(', ')}` })
    return { ...result, log: result.log.slice(-200_000), pdfUrl: result.status === 'failure' ? null : `${buildUrl(key, 'marked.pdf')}?v=${Date.now()}` }
  })
  handle('miraleaf:marked-pdf', async (event, projectId, to) => {
    const file = compiler.markedPath(markedKey(projectId, to))
    return existsSync(file) ? new Uint8Array(await fs.readFile(file)) : null
  })
  handle('miraleaf:save-marked', async (event, projectId, to, name) => {
    const source = compiler.markedPath(markedKey(projectId, to))
    if (!existsSync(source)) return false
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      defaultPath: path.join(app.getPath('documents'), `${String(name || 'marked').replace(/[\\/:*?"<>|]/g, '_')}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (canceled || !filePath) return false
    await fs.copyFile(source, filePath)
    return true
  })

  handle('miraleaf:forward', (event, projectId, file, line, column) => compiler.forward(keyOf(projectIdOf(projectId)), String(file), Number(line), Number(column) || 1))
  handle('miraleaf:inverse', (event, projectId, page, x, y) => compiler.inverse(keyOf(projectIdOf(projectId)), Number(page), Number(x), Number(y)))

  handle('miraleaf:snippet', async (event, projectId, options) => {
    const key = keyOf(projectIdOf(projectId))
    if (!tex.found) return { ok: false, error: 'no TeX distribution' }
    const fragment = {
      tex: String(options.tex).slice(0, 60_000), width: Number(options.width), font: String(options.font ?? 'cm').slice(0, 20),
      textWidth: Number(options.textWidth) || undefined, columnWidth: Number(options.columnWidth) || undefined,
    }
    // A fragment can need a package the paper itself never loads (the fragment template's own), so it gets the same treatment as a compile.
    const { result } = await withMissingPackages(tex, () => compiler.snippet(key, fragment), { failed: drawn => !drawn.ok, logOf: drawn => drawn.error ?? '' })
    return { ...result, url: result.ok ? buildUrl(key, `snippets/${result.id}.pdf`) : null }
  })

  // How TeX lays the project out (compiler.layout): asked by the Visual view once per preamble.
  handle('miraleaf:layout', async (event, projectId) => {
    const key = keyOf(projectIdOf(projectId))
    if (!tex.found) return { ok: false, error: 'no TeX distribution' }
    // Asked by the page on its own: never a question to the person. A LuaLaTeX preamble of a project not trusted here is not measured.
    const lua = isLuaTrusted(projectId)
    // The preamble may load a package this TeX does not have yet: the same treatment as a compile.
    const { result } = await withMissingPackages(tex, () => compiler.layout(key, { lua }), { failed: measured => !measured.ok && !measured.untrusted, logOf: measured => measured.error ?? '' })
    return result
  })

  handle('miraleaf:pdf-url', (event, projectId) => {
    const key = keyOf(projectIdOf(projectId))
    return existsSync(compiler.pdfPath(key)) ? `${buildUrl(key, 'output.pdf')}?v=${Date.now()}` : null
  })

  // The copy of the PDF that goes to the project (browser members preview it): compressed when that pays off.
  handle('miraleaf:shared-pdf', async (event, projectId) => {
    const key = keyOf(projectIdOf(projectId))
    if (!existsSync(compiler.pdfPath(key))) return null
    const { bytes, originalBytes, compressed } = await compiler.sharedPdf(key, { compress: settings.compressSharedPdf !== false })
    return { bytes: new Uint8Array(bytes), originalBytes, compressed }
  })

  handle('miraleaf:save-pdf', async (event, projectId, name) => {
    const source = compiler.pdfPath(keyOf(projectIdOf(projectId)))
    if (!existsSync(source)) return false
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      defaultPath: path.join(app.getPath('documents'), `${String(name || 'paper').replace(/[\\/:*?"<>|]/g, '_')}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (canceled || !filePath) return false
    await fs.copyFile(source, filePath)
    return true
  })

  handle('miraleaf:open-settings', event => { openSettings('', BrowserWindow.fromWebContents(event.sender)); return true })
  // The page may ask for the question to be put; only the person's answer in this process's dialog records trust.
  handle('miraleaf:trust-lua', (event, projectId, name) => askLuaTrust(event, projectId, name))

  /* library PDFs: local, never uploaded to the Miraleaf server */
  const itemKeyOf = value => {
    if (typeof value !== 'string' || !value || value.length > 600 || /[\u0000-\u001f]/.test(value)) throw new Error('bad item key')
    return value
  }
  const libraryUrl = hash => `${LIBRARY_SCHEME}://pdf/${hash}.pdf`
  const located = entry => entry ? { url: libraryUrl(entry.hash), size: entry.size, source: entry.source } : null
  handle('miraleaf:library-status', async (event, keys) => pdfStore.status(serverOrigin(), (Array.isArray(keys) ? keys : []).map(itemKeyOf)))
  handle('miraleaf:library-open', async (event, key) => located(await pdfStore.locate(serverOrigin(), itemKeyOf(key))))
  handle('miraleaf:library-fetch', async (event, key, url) => {
    try { return { ok: true, ...located(await pdfStore.download(serverOrigin(), itemKeyOf(key), String(url))) } } catch (error) { return { ok: false, error: error.message } }
  })
  handle('miraleaf:library-import', async (event, key) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (canceled || !filePaths[0]) return null
    try { return { ok: true, ...located(await pdfStore.importFile(serverOrigin(), itemKeyOf(key), filePaths[0])) } } catch (error) { return { ok: false, error: error.message } }
  })
  handle('miraleaf:library-reveal', async (event, key) => {
    const entry = await pdfStore.locate(serverOrigin(), itemKeyOf(key))
    if (entry) shell.showItemInFolder(entry.file)
    return Boolean(entry)
  })
  handle('miraleaf:library-remove', async (event, key) => { await pdfStore.remove(serverOrigin(), itemKeyOf(key)); return true })
  // An item whose identity changed (title edited, DOI learned) takes its PDF along.
  handle('miraleaf:library-rekey', async (event, from, to) => pdfStore.rekey(serverOrigin(), itemKeyOf(from), itemKeyOf(to)))
  handle('miraleaf:library-sync', async () => {
    try { return { ok: true, ...await pdfStore.sync() } } catch (error) { return { ok: false, error: error.message } }
  })
  handle('miraleaf:library-settings', () => libraryInfo())
  handle('miraleaf:library-configure', async (event, next = {}) => {
    if (next.pickDir) {
      const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory', 'createDirectory'], message: 'Folder for library PDFs (a folder synced by iCloud Drive, Dropbox, OneDrive… syncs them between your computers)' })
      if (canceled || !filePaths[0]) return libraryInfo()
      await saveSettings({ libraryDir: filePaths[0] })
    }
    if (next.resetDir) await saveSettings({ libraryDir: '' })
    if ('webdav' in next) {
      if (!next.webdav?.url) { await saveSettings({ webdav: null }); webdavPassword = '' }
      else {
        const url = String(next.webdav.url).trim()
        if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) throw new Error('WebDAV needs an https:// address')
        // The saved password stays only with the server and account it was saved for: a new address needs it typed again.
        const password = next.webdav.password ?? reusablePassword(settings.webdav, webdavPassword, { url, username: String(next.webdav.username ?? '') })
        const candidate = { url, username: String(next.webdav.username ?? ''), password }
        const previous = [settings.webdav, webdavPassword]
        settings.webdav = { ...candidate, password: await encrypt(password) }
        webdavPassword = password
        try { await pdfStore.testWebdav() } catch (error) { [settings.webdav, webdavPassword] = previous; throw error }
        await saveSettings({ webdav: settings.webdav })
      }
    }
    return libraryInfo()
  })

  // Settings window (a local file page): its own small channel set.
  const local = (channel, action) => ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== settingsWindow?.webContents || event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith('file:')) throw new Error('forbidden')
    return action(event, ...args)
  })
  local('settings:get', async () => {
    const {kinds,whisperModel,localSpeech} = processingTools()
    return { settings, captureKinds:kinds, tex: texInfo(), version: app.getVersion(), defaultServer: DEFAULT_SERVER, platform: process.platform,
      speechModel:localSpeech ? 'SenseVoice Small (ZH)' : whisperModel && path.basename(whisperModel),
      account:await minutesAccount() }
  })
  local('settings:save', async (event, next) => {
    let serverUrl = String(next.serverUrl ?? '').trim().replace(/\/+$/, '')
    if (serverUrl && !/^https?:\/\//.test(serverUrl)) serverUrl = `https://${serverUrl}`
    new URL(serverUrl) // throws on garbage
    if (serverUrl.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(serverUrl)) throw new Error('Use https:// (plain http only for localhost)')
    const sameServer = new URL(serverUrl).origin === serverOrigin()
    const reconnect = serverUrl !== settings.serverUrl
    if (reconnect && !await confirmAllWindows(settingsWindow, false)) return false
    const minutesAccountKey = !sameServer || !next.minutesAccount ? null :
      next.minutesAccount===settings.minutesAccount || next.minutesAccount===await minutesAccount() ? next.minutesAccount : null
    if (reconnect) { keys.clear(); clearWriting() }
    await saveSettings({ serverUrl, minutesAccount:minutesAccountKey, captureSync: next.captureSync !== false, texBin: String(next.texBin ?? '').trim(), shellEscape: Boolean(next.shellEscape), compressSharedPdf: next.compressSharedPdf !== false })
    refreshTex()
    // 只改本机设置时保留所有页面及未提交内容。连接失败的窗口仍然可以重试。
    if (!workspaces.size) openMain()
    else for (const [contents, workspace] of workspaces) {
      if (reconnect || workspace.failed) void contents.loadURL(serverUrl).catch(() => {})
    }
    settingsWindow?.close()
    return true
  })
  local('settings:detect', (event, texBin) => { refreshTex(String(texBin || '').trim()); return texInfo() })
  local('settings:pick-tex', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(settingsWindow, { properties: ['openDirectory'], message: 'Folder containing pdflatex' })
    return canceled ? null : filePaths[0]
  })
  local('settings:install-tex', async event => {
    await texSetup.fromSettings(info => {
      if (!event.sender.isDestroyed() && info.message !== 'start') event.sender.send('settings:install-progress', info)
    })
    return texInfo()
  })
}

/* ------------------------------ library ------------------------------ */

const defaultLibraryDir = () => path.join(dataDir(), 'library')
const libraryDir = () => settings.libraryDir || defaultLibraryDir()
// The WebDAV password is kept encrypted with the OS keychain (Keychain / DPAPI) when it is available. The keychain is
// asked asynchronously, so the password is read once at start and when it changes, and kept in memory while the app runs.
let webdavPassword = ''
const encrypt = async value => (await safeStorage.isAsyncEncryptionAvailable()) ? `enc:${Buffer.from(await safeStorage.encryptStringAsync(String(value ?? ''))).toString('base64')}` : String(value ?? '')
// A secret this system can no longer read (stored by the app under its name before the rename to Miraleaf: macOS
// keys the store by the app's name) counts as not set: the person enters it again instead of the app failing.
// What the synchronous safeStorage of earlier versions wrote is read the same way.
const decrypt = async value => {
  if (!String(value ?? '').startsWith('enc:')) return String(value ?? '')
  try { return (await safeStorage.decryptStringAsync(Buffer.from(String(value).slice(4), 'base64'))).result } catch { return '' }
}
const libraryInfo = () => ({
  dir: libraryDir(), custom: Boolean(settings.libraryDir), defaultDir: defaultLibraryDir(),
  webdav: settings.webdav ? { url: settings.webdav.url, username: settings.webdav.username, hasPassword: Boolean(settings.webdav.password) } : null,
})

/*
 * Downloads of library PDFs go through Chromium's network stack (the system's proxy applies) with each redirect handed
 * back, so that the store checks where it leads before following it (library.mjs). net.request names the target of a
 * redirect in its 'redirect' event (net.fetch has no such event); a redirect not followed there ends the request, which
 * is answered here as the 3xx response with its Location.
 */
function fetchManual(url, { method = 'GET', headers = {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method, redirect: 'manual', useSessionCookies: false })
    for (const [name, value] of Object.entries(headers)) request.setHeader(name, value)
    let redirect = null
    let incoming = null
    const abort = () => {
      const reason = signal.reason ?? new Error('aborted')
      if (incoming) incoming.destroy(reason)
      request.abort()
      reject(reason)
    }
    if (signal?.aborted) { abort(); return }
    signal?.addEventListener('abort', abort, { once: true })
    request.on('redirect', (status, method, location) => { redirect = { status, location } })
    request.on('response', response => {
      incoming = response
      response.on('end', () => signal?.removeEventListener('abort', abort))
      const head = new Headers()
      for (const [name, value] of Object.entries(response.headers)) head.set(name, Array.isArray(value) ? value.join(', ') : String(value))
      resolve(new Response([101, 204, 205, 304].includes(response.statusCode) ? null : Readable.toWeb(response), { status: response.statusCode, headers: head }))
    })
    request.on('error', error => {
      signal?.removeEventListener('abort', abort)
      if (redirect) resolve(new Response(null, { status: redirect.status, headers: { location: redirect.location } }))
      else reject(error)
    })
    request.end()
  })
}

/*
 * LuaLaTeX trust. LuaTeX gives a document Lua with full access to the files of this computer (compiler.mjs `usesLua`),
 * so it runs only for a project the person allowed here, recorded by server and project. Only the answer to this
 * process's dialog records it; the page can ask for the question, never set the answer.
 */
const trustFile = () => path.join(dataDir(), 'trusted-projects.json')
let luaTrust = null
const trustedProjects = () => {
  if (!luaTrust) { try { luaTrust = JSON.parse(readFileSync(trustFile(), 'utf8')) } catch { luaTrust = {} } }
  return luaTrust
}
const trustKey = projectId => `${serverOrigin()} ${projectIdOf(projectId)}`
const isLuaTrusted = projectId => Object.hasOwn(trustedProjects(), trustKey(projectId))
const askingTrust = new Map()
function askLuaTrust(event, projectId, name) {
  if (isLuaTrusted(projectId)) return Promise.resolve(true)
  const key = trustKey(projectId)
  if (askingTrust.has(key)) return askingTrust.get(key)
  const zh = app.getLocale().startsWith('zh')
  const title = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) || String(projectId)
  const host = new URL(serverOrigin()).host
  const question = {
    type: 'warning', buttons: zh ? ['取消', '允许 LuaLaTeX'] : ['Cancel', 'Allow LuaLaTeX'], defaultId: 0, cancelId: 0, noLink: true, title: 'Miraleaf',
    message: zh ? `允许项目“${title}”用 LuaLaTeX 编译吗？` : `Allow LuaLaTeX for the project “${title}”?`,
    detail: zh
      ? `服务器：${host}\n\nLuaLaTeX 让这个项目的文件能以你的身份读取和修改这台电脑上的文件。只对作者可信的项目允许。\n\n允许后，这台电脑会记住这个项目。`
      : `Server: ${host}\n\nLuaLaTeX lets this project's files read and change files on this computer, as you. Allow it only for projects whose authors you trust.\n\nOnce allowed, this computer remembers the project.`,
  }
  const parent = BrowserWindow.fromWebContents(event.sender)
  const answer = (parent ? dialog.showMessageBox(parent, question) : dialog.showMessageBox(question)).then(async ({ response }) => {
    if (response !== 1) return false
    trustedProjects()[key] = { name: title, allowed: new Date().toISOString() }
    await fs.mkdir(dataDir(), { recursive: true })
    await fs.writeFile(trustFile(), JSON.stringify(luaTrust, null, 2))
    return true
  }).finally(() => askingTrust.delete(key))
  askingTrust.set(key, answer)
  return answer
}

/* ------------------------------ startup ------------------------------ */

app.setName('Miraleaf')
// Settings were named SUPERLEAF_* before the rename to Miraleaf; an old name still counts.
for (const [name, value] of Object.entries(process.env)) if (name.startsWith('SUPERLEAF_')) process.env[`MIRALEAF_${name.slice(10)}`] ??= value
// The app was called Superleaf before: an install that has its data (settings, TinyTeX, the PDF library) there keeps using it.
const legacyData = path.join(app.getPath('appData'), 'Superleaf')
if (!process.env.MIRALEAF_DESKTOP_DATA && !existsSync(app.getPath('userData')) && existsSync(legacyData)) app.setPath('userData', legacyData)
// For tests and side-by-side profiles: MIRALEAF_DESKTOP_DATA=<dir> MIRALEAF_SERVER=<url>.
if (process.env.MIRALEAF_DESKTOP_DATA) app.setPath('userData', path.resolve(process.env.MIRALEAF_DESKTOP_DATA))

async function startDesktop() {
  loadSettings()
  keys=assistantKeys({directory:path.join(dataDir(),'assistant-keys'),storage:safeStorage})
  const cookies = session.defaultSession.cookies
  cookies.on('changed', (_event, cookie, cause) => {
    if (!['miraleaf_session', 'superleaf_session'].includes(cookie.name)) return
    // 覆盖时先收到旧值移除，再收到新值写入。只延长期限时保留写作会话。
    if (cause === 'overwrite') return
    if (!['inserted-no-change-overwrite', 'inserted-no-value-change-overwrite'].includes(cause)) {
      keys.clear()
      clearWriting()
    }
    // 尽快持久化登录和退出，避免用户刚刚操作便关闭应用导致状态滞后。
    void cookies.flushStore().catch(() => console.warn('[session] could not flush cookies'))
  })
  webdavPassword = settings.webdav ? await decrypt(settings.webdav.password) : ''
  if (process.env.MIRALEAF_SERVER) settings.serverUrl = process.env.MIRALEAF_SERVER.replace(/\/+$/, '')
  refreshTex()
  // A TinyTeX installed by an earlier version lacks synctex and preview.sty; fetch them in the background.
  if (tex.managed) installBasics(dataDir(), tex).then(next => { if (next.managed && tex.managed) tex = next }).catch(() => {})
  compiler = createLocalCompiler({ root: path.join(dataDir(), 'builds'), toolchain: () => tex })
  // The WebDAV sync limiter keeps its state across restarts.
  davLimiter = createWebdavLimiter({ file: path.join(dataDir(), 'webdav-limits.json') })
  pdfStore = createPdfStore({ root: libraryDir, fetch: fetchManual, davFetch: davLimiter.wrap(net.fetch), webdav: () => settings.webdav ? { ...settings.webdav, password: webdavPassword } : null })

  /* Permissions: what the app uses, for the configured server's pages only — writing to the clipboard (copy buttons),
     a folder the person picks (the local project scan), full screen. Everything else Electron would grant without
     asking (camera, microphone, location, notifications, reading the clipboard, a link opening another program…) is refused. */
  const PERMITTED = new Set(['clipboard-sanitized-write', 'fileSystem', 'fullscreen'])
  const fromServer = url => { try { return Boolean(serverOrigin()) && new URL(url).origin === serverOrigin() } catch { return false } }
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(PERMITTED.has(permission) && fromServer(details?.requestingUrl ?? contents?.getURL())))
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => PERMITTED.has(permission) && fromServer(requestingOrigin))

  // miraleaf-library://pdf/<sha256>.pdf — a library PDF from the local store.
  protocol.handle(LIBRARY_SCHEME, async request => {
    const url = new URL(request.url)
    const hash = url.pathname.match(/^\/([a-f0-9]{64})\.pdf$/)?.[1]
    const cors = { 'Access-Control-Allow-Origin': serverOrigin() ?? 'null', 'Access-Control-Allow-Credentials': 'true' }
    const file = url.hostname === 'pdf' && hash ? pdfStore.pdfPath(hash) : null
    if (!file || !existsSync(file)) return new Response('not found', { status: 404, headers: cors })
    const response = await net.fetch(pathToFileURL(file).toString())
    return new Response(response.body, { headers: { ...cors, 'Content-Type': 'application/pdf' } })
  })

  // miraleaf-build://<key>/output.pdf, …/marked.pdf and miraleaf-build://<key>/snippets/<hash>.pdf
  protocol.handle(SCHEME, async request => {
    const url = new URL(request.url)
    const key = url.hostname.replace(/[^a-f0-9]/g, '')
    const file = url.pathname === '/output.pdf' ? compiler.pdfPath(key)
      : url.pathname === '/previous.pdf' ? compiler.previousPath(key)
      : url.pathname === '/marked.pdf' ? compiler.markedPath(key)
      : /^\/snippets\/[a-f0-9]+\.pdf$/.test(url.pathname) ? compiler.snippetPath(key, url.pathname.slice(10, -4)) : null
    const cors = { 'Access-Control-Allow-Origin': serverOrigin() ?? 'null', 'Access-Control-Allow-Credentials': 'true', 'Cache-Control': 'no-cache' }
    if (!file || !existsSync(file)) return new Response('not found', { status: 404, headers: cors })
    const response = await net.fetch(pathToFileURL(file).toString())
    return new Response(response.body, { headers: { ...cors, 'Content-Type': 'application/pdf' } })
  })

  registerIpc()
  buildMenu()
  openMain(serverOrigin() ? resumeWorkspace(updateReturnFile(), settings.serverUrl, app.getVersion()) : undefined)
  startUpdates().catch(error => console.warn('[desktop update]', error.code || 'unavailable'))
  setInterval(checkCaptures,30000).unref()
  app.on('activate', () => { if (!workspaces.size) openMain() })
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  const started = app.whenReady().then(startDesktop)
  app.on('second-instance', () => { void started.then(() => openMain()) })
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
