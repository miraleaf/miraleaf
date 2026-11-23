import { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, safeStorage, session, shell } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createLocalCompiler, engineOf, run as runProgram, usesLua } from './compiler.mjs'
import { createPdfStore, reusablePassword } from './library.mjs'
import { createZoteroReader, parseZoteroName } from './zotero.mjs'
import { createWebdavLimiter } from './webdav-limit.mjs'
import { findZotero, readZoteroLibrary } from './zotero-local.mjs'
import { detectTex, installBasics, installTinyTeX, tlmgrProgress, withMissingPackages } from './tex.mjs'

/**
 * Miraleaf desktop: the collaborative editor is served by a Miraleaf
 * server (miraleaf.lunemira.com or a self-hosted instance) and shown in this window;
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
// libraryDir: where library PDFs live (a cloud-synced folder works as sync); webdav: { url, username, password (encrypted with the OS keychain) }.
let settings = { serverUrl: '', texBin: '', shellEscape: false, compressSharedPdf: true, libraryDir: '', webdav: null }
let tex = { found: false, env: process.env, latexmk: false }
let compiler
let pdfStore
let davLimiter
let mainWindow
let settingsWindow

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
const refreshTex = () => { tex = detectTex(dataDir(), settings.texBin || undefined); return tex }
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
  contents.setWindowOpenHandler(({ url }) => {
    const origin = (() => { try { return new URL(url).origin } catch { return null } })()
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

function openMain() {
  if (!serverOrigin()) return openSettings()
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = new BrowserWindow({
      width: 1440, height: 900, minWidth: 900, minHeight: 560, title: 'Miraleaf', show: false,
      webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    })
    mainWindow.once('ready-to-show', () => mainWindow.show())
    lockDown(mainWindow, serverOrigin)
    mainWindow.webContents.on('did-fail-load', (event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== -3) openSettings(`${settings.serverUrl}: ${description}`)
    })
  }
  mainWindow.loadURL(settings.serverUrl)
}

function openSettings(error = '') {
  if (settingsWindow && !settingsWindow.isDestroyed()) { settingsWindow.focus(); settingsWindow.webContents.send('miraleaf:settings-error', error); return }
  settingsWindow = new BrowserWindow({
    // The size is the page's, not the frame's: with a title bar and menu inside 620 px, Windows cut off the Save button.
    width: 560, height: 680, useContentSize: true, resizable: false, title: 'Miraleaf', parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    webPreferences: { preload: path.join(here, 'settings-preload.cjs'), contextIsolation: true, sandbox: true },
  })
  if (process.platform !== 'darwin') settingsWindow.removeMenu()
  lockDown(settingsWindow, () => null)
  settingsWindow.loadFile(path.join(here, 'settings.html'), { query: { error } })
  settingsWindow.on('closed', () => { settingsWindow = null })
}

function buildMenu() {
  const zh = app.getLocale().startsWith('zh')
  const settingsItem = { label: zh ? '服务器与 TeX 设置…' : 'Server and TeX settings…', accelerator: 'CmdOrCtrl+,', click: () => openSettings() }
  const template = [
    ...(process.platform === 'darwin' ? [{ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, settingsItem, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: zh ? '文件' : 'File', submenu: [...(process.platform === 'darwin' ? [] : [settingsItem, { type: 'separator' }]), { label: zh ? '打开构建目录' : 'Open build folder', click: () => shell.openPath(path.join(dataDir(), 'builds')) }, { type: 'separator' }, process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu', label: zh ? '编辑' : 'Edit' },
    { label: zh ? '视图' : 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu', label: zh ? '窗口' : 'Window' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/* -------------------------------- IPC -------------------------------- */

/** Only the configured server's pages may drive the local compiler. */
function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    const origin = (() => { try { return new URL(event.senderFrame.url).origin } catch { return null } })()
    if (!origin || origin !== serverOrigin()) throw new Error('forbidden')
    return action(event, ...args)
  })
}
const projectIdOf = value => {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) throw new Error('bad project id')
  return value
}

function registerIpc() {
  handle('miraleaf:info', () => ({ version: app.getVersion(), platform: process.platform, tex: texInfo() }))

  handle('miraleaf:stale', (event, projectId, manifest) => compiler.stale(keyOf(projectIdOf(projectId)), manifest))
  handle('miraleaf:apply', async (event, projectId, manifest, contents) => { await compiler.apply(keyOf(projectIdOf(projectId)), manifest, contents); return true })

  /* What a first compile is waiting for: the window that asked hears which packages TinyTeX is fetching
     (a Chinese paper's first build downloads the Fandol fonts for minutes; "compiling" alone looks stuck). */
  const texProgress = (event, projectId, what) => info => {
    if (!event.sender.isDestroyed()) event.sender.send('miraleaf:tex-progress', { projectId: projectIdOf(projectId), what, ...info })
  }

  handle('miraleaf:compile', async (event, projectId, options) => {
    const key = keyOf(projectIdOf(projectId))
    if (!tex.found) refreshTex()
    if (!tex.found) return { status: 'failure', durationMs: 0, pages: null, log: '', issues: [{ level: 'error', file: null, line: null, message: 'No TeX distribution found. Install one, or let Miraleaf install TinyTeX (Settings). / 未找到 TeX 发行版' }], noTex: true }
    // LuaLaTeX only for a project the person trusts here: asked once per compile until it is allowed; refused, the compile fails saying why.
    const lua = usesLua(engineOf(options?.engine)) ? await askLuaTrust(event, projectId, options?.name) : false
    const compileOptions = { engine: options?.engine, main: options?.main, timeoutSeconds: Math.min(900, Number(options?.timeoutSeconds) || 180), shellEscape: settings.shellEscape, lua }
    const { result, installed } = await withMissingPackages(tex, () => compiler.compile(key, compileOptions), { failed: built => built.status === 'failure', logOf: built => built.log, notify: texProgress(event, projectId, 'compile') })
    if (installed.length) result.issues.unshift({ level: 'info', file: null, line: null, message: `TinyTeX: installed ${installed.join(', ')}` })
    return { ...result, pdfUrl: result.status === 'failure' ? null : `${buildUrl(key, 'output.pdf')}?v=${Date.now()}` }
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

  handle('miraleaf:open-settings', () => { openSettings(); return true })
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
  handle('miraleaf:library-attach', async (event, key, hash, source) => {
    try { return { ok: true, ...located(await pdfStore.attach(serverOrigin(), itemKeyOf(key), String(hash), String(source ?? '').slice(0, 300), { push: false })) } } catch (error) { return { ok: false, error: error.message } }
  })

  /*
   * Import from a Zotero WebDAV folder (read-only). The page lists the folder,
   * fetches each attachment here (unzipped into the local store), creates the
   * library item on the server from the PDF's file name, then attaches the PDF.
   * The password stays in this process.
   */
  let zotero = null // { url, reader, record, sizes, saving }
  const remember = (session, key, value) => {
    session.record[key] = { size: session.sizes.get(key), ...value }
    session.saving = session.saving.then(() => pdfStore.saveImportRecord(`zotero:${session.url}`, session.record)).catch(() => {})
    return session.saving
  }
  handle('miraleaf:zotero-open', async (event, input = {}) => {
    const url = String(input.url ?? '').trim().replace(/\/*$/, '/')
    if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) throw new Error('WebDAV needs an https:// address')
    const username = String(input.username ?? '')
    // The saved WebDAV password is reused for the same account on the same server.
    const saved = reusablePassword(settings.webdav, webdavPassword, { url, username })
    const reader = createZoteroReader({ fetch: davLimiter.wrap(net.fetch), config: { url, username, password: input.password || saved } })
    const attachments = await reader.list()
    const record = await pdfStore.importRecord(`zotero:${url}`)
    zotero = { url, reader, record, sizes: new Map(attachments.map(entry => [entry.key, entry.size])), saving: Promise.resolve() }
    const done = entry => record[entry.key]?.size === entry.size && Boolean(record[entry.key].hash || record[entry.key].skipped)
    return { url, attachments: attachments.map(entry => ({ ...entry, done: done(entry), skipped: done(entry) ? record[entry.key].skipped : undefined })) }
  })
  handle('miraleaf:zotero-fetch', async (event, key) => {
    if (!zotero) throw new Error('no Zotero folder open')
    const session = zotero
    key = String(key)
    try {
      const known = session.record[key]
      if (known?.hash && existsSync(pdfStore.pdfPath(known.hash))) return { ok: true, key, hash: known.hash, name: known.name, meta: parseZoteroName(known.name ?? ''), cached: true }
      const found = await session.reader.read(key)
      // A web snapshot: the page goes back for its metadata (an item without a PDF); recorded by zotero-done.
      if (found?.snapshot) return { ok: true, key, snapshot: found.snapshot }
      if (!found) {
        await remember(session, key, { skipped: 'not a PDF' })
        return { ok: true, key, skipped: 'not a PDF' }
      }
      const { hash } = await pdfStore.put(found.bytes)
      return { ok: true, key, hash, name: found.name, meta: parseZoteroName(found.name) }
    } catch (error) { return { ok: false, key, error: error.message, busy: Boolean(error.busy) } }
  })
  // Called after the item exists on the server, so a failed run is retried next time.
  handle('miraleaf:zotero-done', async (event, key, hash, name) => {
    if (!zotero || !zotero.sizes.has(String(key))) return false
    await remember(zotero, String(key), hash ? { hash: String(hash), name: String(name ?? '').slice(0, 500) } : { skipped: 'snapshot' })
    return true
  })
  /*
   * Import from Zotero's data folder on this computer: metadata from its
   * database (read from a copy), PDFs cloned from storage/ or linked files.
   * Nothing in the Zotero folder is written.
   */
  let zoteroLocal = null // { dataDir, entries: Map(key → entry), record, saving }
  /*
   * Which Zotero folder is read is the person's choice in this process, never the page's: a folder they pick, or the
   * one found on this computer once they confirm it. The page names no path, except to read the folder open now
   * again after an import (it was chosen in this run of the app).
   */
  handle('miraleaf:zotero-local-open', async (event, options = {}) => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    let found = zoteroLocal && !options?.pick && options?.dir === zoteroLocal.dataDir ? { dataDir: zoteroLocal.dataDir, basePath: zoteroLocal.basePath } : null
    if (!found && !options?.pick) {
      const detected = await findZotero()
      if (detected) {
        const zh = app.getLocale().startsWith('zh')
        const question = {
          type: 'question', buttons: zh ? ['导入', '选择其他文件夹…', '取消'] : ['Import', 'Choose another folder…', 'Cancel'], defaultId: 2, cancelId: 2, noLink: true, title: 'Miraleaf',
          message: zh ? '从这台电脑上的 Zotero 资料库导入？' : 'Import from the Zotero library on this computer?',
          detail: `${detected.dataDir}\n\n${zh ? 'Miraleaf 会读取其中条目的信息和 PDF（只读，不改动 Zotero 的文件夹）。' : "Miraleaf reads its items and PDFs (read-only; Zotero's folder is not changed)."}`,
        }
        const { response } = await (parent ? dialog.showMessageBox(parent, question) : dialog.showMessageBox(question))
        if (response === 2) return null
        if (response === 0) found = detected
      }
    }
    if (!found) {
      const { canceled, filePaths } = await dialog.showOpenDialog(parent, { properties: ['openDirectory'], defaultPath: path.join(app.getPath('home'), 'Zotero'), message: 'Zotero data folder (the one with zotero.sqlite) / Zotero 数据文件夹（含 zotero.sqlite）' })
      if (canceled || !filePaths[0]) return null
      if (!existsSync(path.join(filePaths[0], 'zotero.sqlite'))) throw new Error('no zotero.sqlite in this folder / 这个文件夹里没有 zotero.sqlite')
      found = { dataDir: filePaths[0], basePath: (await findZotero())?.basePath ?? null }
    }
    const entries = await readZoteroLibrary({ ...found, tmpDir: app.getPath('temp') })
    const source = `zotero-local:${found.dataDir}`
    const record = await pdfStore.importRecord(source)
    zoteroLocal = { ...found, source, entries: new Map(entries.map(entry => [entry.key, entry])), record, saving: Promise.resolve() }
    return {
      url: found.dataDir, missing: entries.filter(entry => entry.missing).length,
      attachments: entries.map(entry => ({ key: entry.key, size: entry.size, done: record[entry.key]?.modified === entry.modified })),
    }
  })
  handle('miraleaf:zotero-local-item', (event, key) => {
    const entry = zoteroLocal?.entries.get(String(key))
    return entry ? { ok: true, key: entry.key, item: entry.item, hasPdf: Boolean(entry.pdf), missing: entry.missing, loose: Boolean(entry.loose) } : { ok: false, key, error: 'not in this Zotero library' }
  })
  // A standalone PDF (no metadata in Zotero): into the store first, so the page can read its first page before the item is made.
  handle('miraleaf:zotero-local-put', async (event, key) => {
    const entry = zoteroLocal?.entries.get(String(key))
    if (!entry?.pdf) return { ok: false, error: 'no PDF' }
    try { return { ok: true, ...await pdfStore.putFile(entry.pdf) } } catch (error) { return { ok: false, error: error.message } }
  })
  // After the item exists on the server: its PDF into the store, and the import recorded (a failed one is retried next time).
  handle('miraleaf:zotero-local-attach', async (event, key, itemKey) => {
    const session = zoteroLocal
    const entry = session?.entries.get(String(key))
    if (!entry) return { ok: false, error: 'not in this Zotero library' }
    try {
      let hash = null
      if (entry.pdf) {
        ;({ hash } = await pdfStore.putFile(entry.pdf))
        await pdfStore.attach(serverOrigin(), itemKeyOf(itemKey), hash, `zotero:${entry.key}`, { push: false })
      }
      session.record[entry.key] = { modified: entry.modified, hash }
      session.saving = session.saving.then(() => pdfStore.saveImportRecord(session.source, session.record)).catch(() => {})
      await session.saving
      return { ok: true, attached: Boolean(hash) }
    } catch (error) { return { ok: false, error: error.message } }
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
    if (!event.senderFrame.url.startsWith('file:')) throw new Error('forbidden')
    return action(event, ...args)
  })
  local('settings:get', () => ({ settings, tex: texInfo(), version: app.getVersion(), defaultServer: DEFAULT_SERVER, platform: process.platform }))
  local('settings:save', async (event, next) => {
    let serverUrl = String(next.serverUrl ?? '').trim().replace(/\/+$/, '')
    if (serverUrl && !/^https?:\/\//.test(serverUrl)) serverUrl = `https://${serverUrl}`
    new URL(serverUrl) // throws on garbage
    if (serverUrl.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(serverUrl)) throw new Error('Use https:// (plain http only for localhost)')
    await saveSettings({ serverUrl, texBin: String(next.texBin ?? '').trim(), shellEscape: Boolean(next.shellEscape), compressSharedPdf: next.compressSharedPdf !== false })
    refreshTex()
    settingsWindow?.close()
    openMain()
    return true
  })
  local('settings:detect', (event, texBin) => texInfo(tex = detectTex(dataDir(), String(texBin || '').trim() || undefined)))
  local('settings:pick-tex', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(settingsWindow, { properties: ['openDirectory'], message: 'Folder containing pdflatex' })
    return canceled ? null : filePaths[0]
  })
  local('settings:install-tex', async event => {
    tex = await installTinyTeX(dataDir(), net.fetch, (fraction, message) => event.sender.send('settings:install-progress', { fraction, message }))
    await saveSettings({ texBin: '' })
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
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus() } })

app.whenReady().then(async () => {
  loadSettings()
  webdavPassword = settings.webdav ? await decrypt(settings.webdav.password) : ''
  if (process.env.MIRALEAF_SERVER) settings.serverUrl = process.env.MIRALEAF_SERVER.replace(/\/+$/, '')
  refreshTex()
  // A TinyTeX installed by an earlier version lacks synctex and preview.sty; fetch them in the background.
  if (tex.managed) installBasics(dataDir(), tex).then(next => { if (next.managed && tex.managed) tex = next }).catch(() => {})
  compiler = createLocalCompiler({ root: path.join(dataDir(), 'builds'), toolchain: () => tex })
  // One limiter for every WebDAV request (sync and Zotero import), kept across restarts.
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
      : url.pathname === '/marked.pdf' ? compiler.markedPath(key)
      : /^\/snippets\/[a-f0-9]+\.pdf$/.test(url.pathname) ? compiler.snippetPath(key, url.pathname.slice(10, -4)) : null
    const cors = { 'Access-Control-Allow-Origin': serverOrigin() ?? 'null', 'Access-Control-Allow-Credentials': 'true', 'Cache-Control': 'no-cache' }
    if (!file || !existsSync(file)) return new Response('not found', { status: 404, headers: cors })
    const response = await net.fetch(pathToFileURL(file).toString())
    return new Response(response.body, { headers: { ...cors, 'Content-Type': 'application/pdf' } })
  })

  registerIpc()
  buildMenu()
  openMain()
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) openMain() })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
