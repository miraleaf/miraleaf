import { existsSync, readdirSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { run } from './compiler.mjs'

/**
 * Find a TeX distribution on this machine. Apps started from Finder or the
 * Start menu do not inherit the shell's PATH, so the usual install locations
 * of MacTeX, TeX Live, MiKTeX and TinyTeX are searched explicitly, plus the
 * TinyTeX that Miraleaf can install into its own data directory.
 */

const isWindows = process.platform === 'win32'
const exe = name => isWindows ? `${name}.exe` : name

function globDirs(base, depth) {
  // Expand `base/*/.../*` `depth` levels deep (only directories).
  let level = [base]
  for (let i = 0; i < depth; i += 1) {
    level = level.flatMap(dir => {
      try { return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => path.join(dir, entry.name)) } catch { return [] }
    })
  }
  return level.sort().reverse() // newest TeX Live year first
}

/**
 * Where Miraleaf's own TinyTeX lives: the app's data directory, except on
 * Windows when that path has non-ASCII characters (a Chinese user name in
 * %APPDATA%). TeX Live cannot run from such a path — its programs fail to
 * find their own files — so it goes to %ProgramData%\Miraleaf instead,
 * which every user may create.
 */
export function managedTexRoot(dataDir) {
  if (!isWindows || !/[^\x20-\x7e]/.test(dataDir)) return dataDir
  const base = process.env.ProgramData || 'C:\\ProgramData'
  // Installed before the app was renamed Miraleaf: that TinyTeX is kept.
  return existsSync(path.join(base, 'Superleaf')) && !existsSync(path.join(base, 'Miraleaf')) ? path.join(base, 'Superleaf') : path.join(base, 'Miraleaf')
}

function candidates(managedRoot) {
  const home = os.homedir()
  const list = [...globDirs(path.join(managedRoot, 'TinyTeX', 'bin'), 1)]
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) if (dir) list.push(dir)
  if (process.platform === 'darwin') {
    list.push('/Library/TeX/texbin', ...globDirs('/usr/local/texlive', 2).filter(dir => dir.includes(`${path.sep}bin${path.sep}`)),
      ...globDirs(path.join(home, 'Library', 'TinyTeX', 'bin'), 1), '/opt/homebrew/bin', '/usr/local/bin')
  } else if (isWindows) {
    const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming')
    const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local')
    const programs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
    list.push(...globDirs(path.join(appData, 'TinyTeX', 'bin'), 1),
      ...['C:\\texlive', ...programs.map(dir => path.join(dir, 'texlive'))].flatMap(base => globDirs(base, 2).filter(dir => /[\\/]bin[\\/]win/i.test(dir))),
      path.join(local, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'),
      ...programs.map(dir => path.join(dir, 'MiKTeX', 'miktex', 'bin', 'x64')))
  } else {
    list.push(...globDirs(path.join(home, '.TinyTeX', 'bin'), 1), ...globDirs('/usr/local/texlive', 2).filter(dir => dir.includes(`${path.sep}bin${path.sep}`)), '/usr/bin', '/usr/local/bin')
  }
  return [...new Set(list)]
}

/**
 * Ghostscript, used to shrink the PDF that is shared with the project. It
 * ships with MacTeX, TeX Live on Windows (`rungs`) and MiKTeX (`mgs`), and
 * is a common standalone install; TinyTeX does not have it.
 */
export function findGhostscript(dirs) {
  const names = isWindows ? ['gswin64c.exe', 'gswin32c.exe', 'rungs.exe', 'mgs.exe'] : ['gs']
  const search = [...dirs]
  if (isWindows) for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) search.push(...globDirs(path.join(base, 'gs'), 1).map(dir => path.join(dir, 'bin')))
  else search.push('/usr/local/bin', '/opt/homebrew/bin', '/opt/local/bin', '/usr/bin')
  for (const dir of search) for (const name of names) if (existsSync(path.join(dir, name))) return path.join(dir, name)
  return null
}

/**
 * @param {string} dataDir      the app's data directory; its own TinyTeX is looked for under managedTexRoot(dataDir)
 * @param {string} [override]   a bin directory chosen by the user
 */
export function detectTex(dataDir, override) {
  const managedRoot = managedTexRoot(dataDir)
  const dirs = override ? [override] : candidates(managedRoot)
  const binDir = dirs.find(dir => existsSync(path.join(dir, exe('pdflatex'))))
  if (!binDir) return { found: false, env: { ...process.env }, latexmk: false, ghostscript: null }
  const has = name => existsSync(path.join(binDir, exe(name))) || existsSync(path.join(binDir, `${name}.bat`))
  const managed = binDir.startsWith(path.join(managedRoot, 'TinyTeX'))
  const kind = managed ? 'TinyTeX (Miraleaf)' : /miktex/i.test(binDir) ? 'MiKTeX' : /tinytex/i.test(binDir) ? 'TinyTeX' : 'TeX Live'
  // MiKTeX's latexmk is a Perl script; without Perl it cannot run.
  const latexmk = has('latexmk') && (kind !== 'MiKTeX' || dirs.some(dir => existsSync(path.join(dir, exe('perl')))))
  return {
    found: true, binDir, kind, managed, latexmk, synctex: has('synctex'), tlmgr: has('tlmgr'),
    ghostscript: findGhostscript([binDir, ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean)]),
    env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}` },
  }
}

const TINYTEX = {
  darwin: 'https://github.com/rstudio/tinytex-releases/releases/download/daily/TinyTeX-1-darwin.tar.xz',
  win32: 'https://github.com/rstudio/tinytex-releases/releases/download/daily/TinyTeX-1-windows.exe',
  linux: `https://github.com/rstudio/tinytex-releases/releases/download/daily/TinyTeX-1-linux-${process.arch === 'arm64' ? 'arm64' : 'x86_64'}.tar.xz`,
}

// Where TeX Live itself is distributed. mirror.ctan.org answers with a redirect to a mirror near the user,
// which is what makes it reachable where github.com is not (mainland China without a proxy).
const CTAN = 'https://mirror.ctan.org/systems/texlive/tlnet'
// The packages of TinyTeX-1 (tools/pkgs-custom.txt in rstudio/tinytex): what the bundle above contains.
const TINYTEX_PACKAGES = 'amscls amsfonts amsmath atbegshi atveryend auxhook babel bibtex bigintcalc bitset bookmark booktabs cm dehyph dvipdfmx dvips ec epstopdf epstopdf-pkg etex etexcmds etoolbox euenc extractbb fancyvrb filehook firstaid float fontspec framed geometry gettitlestring glyphlist graphics graphics-cfg graphics-def helvetic hycolor hyperref hyph-utf8 iftex inconsolata infwarerr intcalc knuth-lib kvdefinekeys kvoptions kvsetkeys l3kernel l3packages latex latex-bin latex-fonts latexconfig latexmk letltxmacro lm lm-math ltxcmds lua-alt-getopt lua-uni-algos luahbtex lualatex-math lualibs luaotfload luatex mdwtools metafont mfware nameref natbib pdfescape pdftex pdftexcmds plain psnfss refcount rerunfilecheck stringenc tex tex-ini-files texlive-scripts-extra times tipa tools unicode-data unicode-math uniquecounter url xcolor xetex xetexconfig xkeyval xunicode zapfding'.split(' ')

/**
 * Fetch `url` into `file`. Gives up when, over any `windowMs`, fewer than
 * `minRate` bytes per second arrive — nothing at all by default — instead
 * of waiting for ever: a blocked host often does not refuse the connection,
 * it lets a few bytes through every now and then. Returns the address the
 * bytes finally came from (after redirects).
 */
async function download(url, file, fetchImpl, progress, { windowMs, minRate = 0 }) {
  const abort = new AbortController()
  const host = new URL(url).host
  let received = 0
  let mark = 0
  let slow = null
  const timer = setInterval(() => {
    const rate = (received - mark) / (windowMs / 1000)
    mark = received
    if (rate > minRate) return
    slow = rate === 0 ? `no data from ${host} for ${Math.round(windowMs / 1000)} s` : `only ${Math.round(rate / 1000)} kB/s from ${host}`
    abort.abort()
  }, windowMs)
  let handle
  try {
    const response = await fetchImpl(url, { signal: abort.signal })
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status} from ${host}`)
    const total = Number(response.headers.get('content-length')) || 0
    handle = await fs.open(file, 'w')
    for await (const chunk of response.body) {
      await handle.write(chunk)
      received += chunk.byteLength
      progress(total ? received / total : 0, `${Math.round(received / 1e6)} MB`)
    }
    return response.url || url
  } catch (error) {
    throw new Error(slow ? `${slow} (${Math.round(received / 1e6)} MB received)` : `${host}: ${error.message}`)
  } finally {
    clearInterval(timer)
    await handle?.close().catch(() => {}) // also so that Windows can delete the file
  }
}

/** The ready-made TinyTeX bundle from GitHub: one download, one extraction. */
async function installBundle(staging, target, fetchImpl, progress, limits) {
  const url = TINYTEX[process.platform]
  if (!url) throw new Error(`no TinyTeX build for ${process.platform}`)
  const archive = path.join(staging, path.basename(url))
  await download(url, archive, fetchImpl, progress, limits)
  progress(1, 'extracting')
  const extracted = path.join(staging, 'out')
  await fs.mkdir(extracted)
  // Windows: a 7-Zip self-extracting archive. macOS/Linux: tar.xz (bsdtar/GNU tar both handle xz).
  const result = isWindows
    ? await run(archive, ['-y', `-o${extracted}`], { cwd: staging, timeoutMs: 20 * 60_000, env: process.env })
    : await run('tar', ['-xJf', archive, '-C', extracted], { cwd: staging, timeoutMs: 20 * 60_000, env: process.env })
  if (result.code !== 0) throw new Error(`extract failed: ${result.output.slice(-400)}`)
  // The archive holds one top-level folder (TinyTeX or .TinyTeX); find the one with bin/.
  const top = (await fs.readdir(extracted)).map(name => path.join(extracted, name)).find(dir => existsSync(path.join(dir, 'bin')))
  if (!top) throw new Error('unexpected TinyTeX archive layout')
  await fs.rm(target, { recursive: true, force: true })
  await fs.rename(top, target)
}

/**
 * The same set of packages, built on the spot with TeX Live's own installer
 * from a CTAN mirror — what TinyTeX's install script does. Slower than the
 * bundle (a hundred small downloads), but it needs nothing from github.com.
 * The install is portable: no PATH change, no registry entries, no shortcuts.
 */
async function installFromCtan(staging, target, fetchImpl, progress, limits) {
  const name = isWindows ? 'install-tl.zip' : 'install-tl-unx.tar.gz'
  const archive = path.join(staging, name)
  const from = await download(`${CTAN}/${name}`, archive, fetchImpl, progress, limits)
  // Install from the mirror that answered, so that the installer and its packages are of the same day.
  const repository = /^https?:/.test(from) && from.endsWith(`/${name}`) ? from.slice(0, -name.length - 1) : CTAN
  const unpacked = path.join(staging, 'installer')
  await fs.mkdir(unpacked)
  const untar = await run('tar', ['-xf', archive, '-C', unpacked], { cwd: staging, timeoutMs: 10 * 60_000, env: process.env }) // bsdtar on Windows reads zip
  const installer = (await fs.readdir(unpacked).catch(() => [])).map(entry => path.join(unpacked, entry)).find(dir => existsSync(path.join(dir, 'install-tl')))
  if (untar.code !== 0 || !installer) throw new Error(`could not unpack ${name}: ${untar.output.slice(-300)}`)
  const slashed = target.split(path.sep).join('/')
  const profile = path.join(staging, 'miraleaf.profile')
  await fs.writeFile(profile, ['selected_scheme scheme-infraonly', `TEXDIR ${slashed}`, `TEXMFSYSCONFIG ${slashed}/texmf-config`, `TEXMFLOCAL ${slashed}/texmf-local`, `TEXMFSYSVAR ${slashed}/texmf-var`,
    'option_doc 0', 'option_src 0', 'option_autobackup 0', 'portable 1', ''].join('\n'))
  progress(1, 'installer')
  await fs.rm(target, { recursive: true, force: true })
  let binDir, tlmgr, tlEnv
  try {
    const options = ['-no-gui', '-profile', profile, '-repository', repository]
    const env = { ...process.env, TEXLIVE_INSTALL_ENV_NOCHECK: '1', TEXLIVE_INSTALL_NO_WELCOME: '1' }
    // Windows: the Perl that comes inside the installer, started directly. install-tl-windows.bat would do the same,
    // but it does not recognise a quoted "-no-gui" and then opens the graphical installer, which waits for a click.
    const tlperl = path.join(installer, 'tlpkg', 'tlperl')
    const setup = isWindows
      ? await run(path.join(tlperl, 'bin', 'perl.exe'), [path.join(installer, 'install-tl'), ...options], { cwd: installer, timeoutMs: 30 * 60_000, env: { ...env, PERL5LIB: path.join(tlperl, 'lib'), PATH: `${path.join(tlperl, 'bin')}${path.delimiter}${env.PATH ?? env.Path ?? ''}` } })
      : await run('perl', [path.join(installer, 'install-tl'), ...options], { cwd: installer, timeoutMs: 30 * 60_000, env })
    binDir = globDirs(path.join(target, 'bin'), 1).find(dir => existsSync(path.join(dir, isWindows ? 'tlmgr.bat' : 'tlmgr')))
    if (!binDir) throw new Error(`the TeX Live installer failed: ${setup.output.slice(-400)}`)
    progress(1, 'packages')
    tlmgr = path.join(binDir, isWindows ? 'tlmgr.bat' : 'tlmgr')
    tlEnv = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}` }
    const added = await run(tlmgr, ['install', ...TINYTEX_PACKAGES], { cwd: binDir, timeoutMs: 40 * 60_000, env: tlEnv })
    if (!existsSync(path.join(binDir, exe('pdflatex')))) throw new Error(`installing the LaTeX packages failed: ${added.output.slice(-400)}`)
  } catch (error) {
    await fs.rm(target, { recursive: true, force: true }).catch(() => {}) // half an install is worse than none
    throw error
  }
  // Later installs (missing packages) should go to whichever mirror is near then, not to today's.
  await run(tlmgr, ['option', 'repository', CTAN], { cwd: binDir, timeoutMs: 60_000, env: tlEnv })
}

/**
 * Install TinyTeX (TeX Live's minimal profile, ~100 packages incl. latexmk)
 * for Miraleaf alone. First the ready-made bundle from GitHub; when that
 * cannot be had (github.com is unreachable on some networks), the same
 * thing from a CTAN mirror. Further packages are installed on demand by
 * `installMissing`. `progress(fraction, message)`: `message` is a size
 * while downloading, otherwise the name of a step.
 */
export async function installTinyTeX(dataDir, fetchImpl, progress = () => {}, { stallMs = 45_000, bundleWindowMs = Math.min(stallMs, 20_000), bundleMinRate = 50_000 } = {}) {
  const managedRoot = managedTexRoot(dataDir)
  const staging = path.join(managedRoot, 'tinytex-download')
  const target = path.join(managedRoot, 'TinyTeX')
  // An existing TinyTeX is only replaced once its successor has been downloaded.
  const fresh = async () => {
    await fs.rm(staging, { recursive: true, force: true })
    await fs.mkdir(staging, { recursive: true })
  }
  try {
    await fresh()
    // The bundle is 70–100 MB: below 50 kB/s over 20 seconds it is not worth waiting for when a mirror is at hand.
    try { await installBundle(staging, target, fetchImpl, progress, { windowMs: bundleWindowMs, minRate: bundleMinRate }) } catch (bundleError) {
      progress(0, 'ctan')
      await fresh()
      try { await installFromCtan(staging, target, fetchImpl, progress, { windowMs: stallMs }) } catch (ctanError) {
        throw new Error(`TinyTeX 安装失败，两个来源都不可用。请检查网络或代理后重试，或自行安装 TeX Live / MiKTeX。 / TinyTeX could not be installed from either source. Check the network or proxy and retry, or install TeX Live / MiKTeX yourself. [GitHub: ${bundleError.message}] [CTAN: ${ctanError.message}]`)
      }
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
  }
  const tex = detectTex(managedRoot)
  if (!tex.managed) throw new Error('TinyTeX installed but pdflatex was not found in it')
  // No `tlmgr path add`: it writes outside the app (symlinks in /usr/local/bin, the user's PATH in the Windows
  // registry). The app passes its own PATH to the TeX programs it starts, and TeX Live finds its files from there.
  progress(1, 'packages')
  return installBasics(managedRoot, tex)
}

// What TinyTeX lacks and Miraleaf always needs: the `synctex` program (PDF ↔ source jumps) and
// preview.sty and grfext.sty (the template every Visual-view fragment is compiled in, shared/snippet-tex.js).
const BASICS = ['synctex', 'preview', 'grfext']

/**
 * Add those to the TinyTeX that Miraleaf manages, once (a marker file
 * records it). Returns the toolchain as it is afterwards — unchanged when
 * there is nothing to do or no network; the next start tries again.
 */
export async function installBasics(dataDir, tex) {
  if (!tex.managed || !tex.tlmgr) return tex
  const marker = path.join(path.dirname(path.dirname(tex.binDir)), '.miraleaf-basics')
  if ((await fs.readFile(marker, 'utf8').catch(() => '')).trim() === BASICS.join(' ')) return tex
  const result = await run(path.join(tex.binDir, isWindows ? 'tlmgr.bat' : 'tlmgr'), ['install', ...BASICS], { cwd: tex.binDir, timeoutMs: 5 * 60_000, env: tex.env })
  if (result.code === 0) await fs.writeFile(marker, BASICS.join(' '))
  return detectTex(dataDir)
}

/**
 * Missing .sty/.cls/.bst files in a log → `tlmgr install` the packages that
 * provide them. Only for the TinyTeX that Miraleaf manages (user-writable).
 * Returns the installed package names.
 */
/**
 * Packages that only work as a set. LaTeX names one missing file per run, and a
 * font or the biber program is never named as a missing .sty at all: a Chinese
 * document would need a run for ctex, one for xeCJK, one for zhnumber and then
 * stop at the Fandol fonts; a biblatex document would compile and then fail to
 * find biber. So what one of these asks for is installed together with it.
 */
const COMPANIONS = {
  ctex: ['xecjk', 'zhnumber', 'cjk', 'fandol'],
  xecjk: ['fandol'],
  biblatex: ['biber', 'logreq'],
  'biblatex-chicago': ['biblatex', 'biber', 'logreq'],
  'biblatex-gb7714-2015': ['biblatex', 'biber', 'logreq'],
  'biblatex-apa': ['biblatex', 'biber', 'logreq'],
  gbt7714: ['natbib', 'bibtex'],
}

/** `packages` and what they cannot do without. */
export function withCompanions(packages) {
  const all = new Set(packages)
  for (const name of packages) for (const companion of COMPANIONS[name] ?? []) all.add(companion)
  return [...all]
}

/** Fonts that XeLaTeX / LuaLaTeX (fontspec) could not find, by the file name TeX Live ships them under. */
function missingFonts(log) {
  const names = [...log.matchAll(/The font "([A-Za-z0-9][A-Za-z0-9 _-]*)" cannot be\s+found/g)].map(match => match[1].trim().replace(/\s+/g, ''))
  return [...new Set(names)].filter(name => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)).flatMap(name => [`${name}.otf`, `${name}.ttf`])
}

/**
 * What tlmgr says while it installs: `[2/5, 00:02/00:13] install: fandol [15354k]`
 * (also `reinstall:`, and a `@repository` tag after the name). The function
 * returned takes its output as it comes and calls `each({ name, index, total })` per line.
 */
export function tlmgrProgress(each) {
  let rest = ''
  return text => {
    const lines = (rest + text).split(/\r?\n/)
    rest = lines.pop()
    for (const line of lines) {
      const match = line.match(/^\[\s*(\d+)\s*\/\s*(\d+)\s*,[^\]]*\]\s*(?:re)?install:\s*([A-Za-z0-9_.-]+)/)
      if (match) each({ name: match[3], index: Number(match[1]), total: Number(match[2]) })
    }
  }
}

/**
 * `notify` hears what is going on, for the window to show while a first
 * compile takes minutes: `{ stage: 'find', files }` while tlmgr is asked
 * which packages hold the missing files, `{ stage: 'install', packages }`
 * when the download starts, then the same with `name`, `index`, `total` for
 * each package tlmgr starts on.
 */
export async function installMissing(tex, log, notify = () => {}) {
  if (!tex.managed || !tex.tlmgr) return []
  // The names come from a log that the project's text controls, and end up on tlmgr's command line: plain file names only.
  const files = [...new Set([...[...log.matchAll(/File [`']([^'`]+\.(?:sty|cls|bst|def|cfg|fd|clo|tex))' not found/g), ...log.matchAll(/! LaTeX Error: File `([^']+)' not found/g)].map(match => match[1]), ...missingFonts(log)])]
    .filter(file => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file))
  if (!files.length) return []
  notify({ stage: 'find', files: files.slice(0, 10) })
  const tlmgr = path.join(tex.binDir, isWindows ? 'tlmgr.bat' : 'tlmgr')
  const packages = new Set()
  for (const file of files.slice(0, 10)) {
    const search = await run(tlmgr, ['search', '--global', '--file', `/${file}`], { cwd: tex.binDir, timeoutMs: 120_000, env: tex.env })
    const name = search.output.match(/^([a-zA-Z0-9_.-]+):\s*$/m)?.[1]
    if (name) packages.add(name)
  }
  if (!packages.size) return []
  const wanted = withCompanions([...packages])
  notify({ stage: 'install', packages: wanted })
  const onOutput = tlmgrProgress(step => notify({ stage: 'install', packages: wanted, ...step }))
  const result = await run(tlmgr, ['install', ...wanted], { cwd: tex.binDir, timeoutMs: 15 * 60_000, env: tex.env, onOutput })
  return result.code === 0 ? wanted : []
}

/**
 * LaTeX stops at the first file it cannot find, so one run names one missing
 * package. Run `attempt`; while `logOf(result)` names a file that tlmgr can
 * provide, install it and run again (a few times at most). Returns the last
 * result and the packages installed on the way. `notify`: see `installMissing`;
 * it also hears `{ stage: 'run' }` when the attempt starts again after an install.
 */
export async function withMissingPackages(tex, attempt, { failed, logOf, rounds = 5, notify = () => {} }) {
  let result = await attempt()
  const installed = []
  for (let round = 0; round < rounds && failed(result) && tex.managed; round += 1) {
    const added = (await installMissing(tex, logOf(result), notify)).filter(name => !installed.includes(name))
    if (!added.length) break
    installed.push(...added)
    notify({ stage: 'run' })
    result = await attempt()
  }
  return { result, installed }
}
