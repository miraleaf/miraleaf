import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { parseLatexLog } from '../shared/latex.js'
import { fragmentError, snippetPreamble, snippetSource, SNIPPET_VERSION } from '../shared/snippet-tex.js'
import { PROFILE_VERSION, STYLE_FILE, layoutPreamble, parseProbe, preambleHash, probeEngine, probeSource } from '../shared/layout-profile.js'
import { CJK_PREAMBLE, flattenTex, isCjk, spaceCjk, unspaceCjk } from './marked.mjs'

export { snippetPreamble }

/**
 * Local LaTeX compiler for the Miraleaf desktop app. It mirrors a project
 * into a per-project build directory on the user's disk (only changed files
 * are fetched from the server), runs latexmk there, and keeps the PDF,
 * SyncTeX data and Visual-view snippets locally. Nothing heavy goes back to
 * the server: only a build summary.
 *
 * Project files come from co-authors, so TeX's own sandbox stays on:
 * no \write18 and no reads or writes outside the build directory.
 */

const OUT = '.miraleaf-out'
const MANIFEST = '.miraleaf-manifest.json'
const SNIP = '_miraleaf_snippets' // not a dot-directory: TeX's paranoid mode refuses to read those
const isWindows = process.platform === 'win32'

/**
 * Ghostscript settings for the shared copy of a PDF. Text and line art stay
 * vector and fonts stay embedded (re-encoded as compact CFF); hyperlinks and
 * the outline are kept. Images above 450 dpi are resampled to 300 dpi, and
 * every image keeps a lossless codec, so nothing gains compression artefacts.
 */
const SHRINK_ARGS = [
  '-q', '-dNOPAUSE', '-dBATCH', '-dSAFER', '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', '-dPrinted=false', '-dAutoRotatePages=/None',
  '-dDetectDuplicateImages=true', '-dCompressFonts=true', '-dSubsetFonts=true', '-dEmbedAllFonts=true',
  '-dAutoFilterColorImages=false', '-dColorImageFilter=/FlateEncode', '-dAutoFilterGrayImages=false', '-dGrayImageFilter=/FlateEncode',
  '-dDownsampleColorImages=true', '-dColorImageDownsampleType=/Bicubic', '-dColorImageResolution=300', '-dColorImageDownsampleThreshold=1.5',
  '-dDownsampleGrayImages=true', '-dGrayImageDownsampleType=/Bicubic', '-dGrayImageResolution=300', '-dGrayImageDownsampleThreshold=1.5',
  '-dDownsampleMonoImages=true', '-dMonoImageDownsampleType=/Subsample', '-dMonoImageResolution=1200', '-dMonoImageDownsampleThreshold=1.5',
]
// The compressed copy is only used when it is at least this much smaller.
const SHRINK_MIN_GAIN = 0.1

function semaphore(limit) {
  let active = 0
  const queue = []
  return async action => {
    if (active >= limit) await new Promise(resolve => queue.push(resolve))
    active += 1
    try { return await action() } finally {
      active -= 1
      queue.shift()?.()
    }
  }
}

function kill(child) {
  if (isWindows) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    return
  }
  try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
}

/**
 * The command line for a .bat/.cmd file. Windows refuses to spawn those
 * directly (tlmgr.bat), so they go through cmd.exe, which parses its own
 * line: every word is quoted (a path with a space, `&`, `|`, `>` stay
 * literal), the whole line is quoted once more for `/s /c`, and words that
 * quoting cannot make safe (`"`, `%`, line breaks) are refused.
 */
export function batchCommandLine(command, args) {
  const words = [command, ...args].map(String)
  if (words.some(word => /["%\r\n]/.test(word))) return null
  return `/d /s /c "${words.map(word => `"${word}"`).join(' ')}"`
}

export function run(command, args, { cwd, timeoutMs, env, onOutput }) {
  let verbatim = false
  if (isWindows && /\.(bat|cmd)$/i.test(command)) {
    const line = batchCommandLine(command, args)
    if (line === null) return Promise.resolve({ code: 127, output: 'argument not allowed on a cmd.exe command line', timedOut: false })
    args = [line]; command = process.env.ComSpec || 'cmd.exe'; verbatim = true
  }
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd, env, detached: !isWindows, windowsHide: true, windowsVerbatimArguments: verbatim, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    // `onOutput`: what the program prints, as it prints it (tlmgr's progress lines).
    const collect = chunk => { output = (output + chunk).slice(-200_000); if (onOutput) { try { onOutput(String(chunk)) } catch { /* a listener's problem is not the program's */ } } }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; kill(child) }, timeoutMs)
    child.on('error', error => { clearTimeout(timer); resolve({ code: 127, output: String(error.message), timedOut }) })
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? 1, output, timedOut }) })
  })
}

/** Like `run`, for a program whose standard output is the result: it goes to `target`, whole; the answer's `output` is what it said on stderr. */
export async function runInto(target, command, args, { cwd, timeoutMs, env }) {
  const file = await fs.open(target, 'w')
  try {
    return await new Promise(resolve => {
      const child = spawn(command, args, { cwd, env, detached: !isWindows, windowsHide: true, stdio: ['ignore', file.fd, 'pipe'] })
      let output = ''
      child.stderr.on('data', chunk => { output = (output + chunk).slice(-20_000) })
      let timedOut = false
      const timer = setTimeout(() => { timedOut = true; kill(child) }, timeoutMs)
      child.on('error', error => { clearTimeout(timer); resolve({ code: 127, output: String(error.message), timedOut }) })
      child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? 1, output, timedOut }) })
    })
  } finally { await file.close() }
}

/**
 * How latexdiff is asked to mark changes, strongest first. Markup inside
 * formulas and around citations is where its output most often fails to
 * compile, so each step marks less: formulas as wholes, then colour and font
 * only with formulas left alone.
 */
export const MARK_MODES = [
  { mode: 'full', args: [] },
  { mode: 'formulas-whole', args: ['--math-markup=whole'] },
  { mode: 'text-only', args: ['--type=CFONT', '--math-markup=off', '--graphics-markup=none'] },
]
const MARKED = '-miraleaf-marked'

/** Resolve a project-relative path inside `dir`, or null if it escapes. */
function inside(dir, relative) {
  const target = path.resolve(dir, relative)
  return target.startsWith(dir + path.sep) ? target : null
}

/**
 * The rule the server holds project file names to (`projectPath` in lib/model.mjs), held here as well: the page
 * that hands the desktop app its files could be anyone's, and a name such as `.latexmkrc` (read by latexmk as
 * Perl) or `-pdflatex=…` (a latexmk option) must never reach a build directory or a command line.
 */
export function isProjectPath(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 240 && !/[\\:\x00-\x1f\x7f]/.test(name) &&
    name.split('/').every(segment => segment && !segment.startsWith('.') && !segment.startsWith('-') &&
      segment === segment.trim() && !/[<>|?*"]/.test(segment))
}
/** A main file: a project path of a .tex file, not starting with `&` (TeX reads `&name` on its command line as a format to load). */
export const isMainPath = name => isProjectPath(name) && /\.tex$/i.test(name) && !name.startsWith('&')

/** The engine a build runs: what the project names when it is one of the three, else pdfLaTeX. */
export const engineOf = engine => (engine === 'xelatex' || engine === 'lualatex' ? engine : 'pdflatex')
/**
 * LuaTeX runs Lua with its full `io` and `lfs` libraries: shell_escape=f and openin_any/openout_any=p do not
 * restrict them, so a document can read and write any file the user can. It is run only for a project the user
 * trusts on this computer (`lua: true`); `--safer` is not an option (luaotfload refuses to run with it).
 */
export const usesLua = engine => /lua/i.test(String(engine ?? ''))
export const LUA_REFUSED = 'LuaLaTeX 未获允许：这个项目没有在这台电脑上被信任。LuaLaTeX 让项目文件能读写本机上的任意文件，只应对作者可信的项目允许。 / LuaLaTeX was not allowed: this project is not trusted on this computer. LuaLaTeX lets a project\'s files read and change files on this computer; allow it only for projects whose authors you trust.'
const refusedBuild = (message, extra = {}) => ({ status: 'failure', durationMs: 0, pages: null, issues: [{ level: 'error', file: null, line: null, message }], log: '', ...extra })

/**
 * @param {object} options
 * @param {string} options.root   directory holding one build directory per project key
 * @param {() => {env: object, latexmk: boolean}} options.toolchain  current TeX environment
 * @param {number} [options.concurrency]
 */
export function createLocalCompiler({ root, toolchain, concurrency = 2 }) {
  const limit = semaphore(concurrency)
  const inflight = new Map()
  const snippets = new Map()
  const layouts = new Map()

  const buildDir = key => path.join(root, key.replace(/[^a-zA-Z0-9_-]/g, '_'))
  // 把预览与 TeX 自己的输出分开，主文件即使叫 output.tex，失败也不会删掉上一版。
  const previewPath = key => path.join(buildDir(key), OUT, '.preview.pdf')
  const previousPath = key => path.join(buildDir(key), OUT, '.previous.pdf')
  const pdfPath = key => existsSync(previewPath(key)) ? previewPath(key) : path.join(buildDir(key), OUT, 'output.pdf')
  const markedPath = key => path.join(buildDir(key), OUT, 'marked.pdf')
  const snippetPath = (key, hash) => path.join(buildDir(key), SNIP, `${String(hash).replace(/[^a-f0-9]/g, '')}.pdf`)

  async function readManifest(key) {
    try { return JSON.parse(await fs.readFile(path.join(buildDir(key), MANIFEST), 'utf8')) } catch { return { files: {} } }
  }

  /** Which files of the server manifest are missing or stale locally. */
  async function stale(key, manifest) {
    const dir = buildDir(key)
    const local = (await readManifest(key)).files
    // Only project paths, resolved inside the build directory: a page must not learn which files exist elsewhere.
    return manifest.files.filter(file => isProjectPath(file.path) && inside(dir, file.path))
      .filter(file => !Object.hasOwn(local, file.path) || local[file.path] !== file.hash || !existsSync(inside(dir, file.path))).map(file => file.path)
  }

  /** Write the fetched files, delete files that left the project, remember the manifest. */
  async function apply(key, manifest, contents) {
    const dir = buildDir(key)
    await fs.mkdir(path.join(dir, OUT), { recursive: true })
    const previous = (await readManifest(key)).files
    const next = {}
    for (const file of manifest.files) {
      const target = isProjectPath(file.path) ? inside(dir, file.path) : null
      if (!target) continue
      // \include{chapters/intro} writes chapters/intro.aux under the output directory, so that folder has to exist there too.
      if (/\.tex$/i.test(file.path) && file.path.includes('/')) await fs.mkdir(path.join(dir, OUT, path.dirname(file.path)), { recursive: true })
      if (contents[file.path]) {
        const bytes = Buffer.from(contents[file.path])
        if (createHash('sha256').update(bytes).digest('hex') !== file.hash) continue // changed again meanwhile; fetched next time
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.writeFile(target, bytes)
        next[file.path] = file.hash
      } else if (previous[file.path] === file.hash) next[file.path] = file.hash
    }
    for (const old of Object.keys(previous)) {
      if (!manifest.files.some(file => file.path === old)) { const target = inside(dir, old); if (target) await fs.rm(target, { force: true }) }
    }
    await fs.writeFile(path.join(dir, MANIFEST), JSON.stringify({ main: isMainPath(manifest.main) ? manifest.main : null, engine: engineOf(manifest.engine), files: next }))
    return dir
  }

  function texEnv(dir, { paranoid = true } = {}) {
    const { env } = toolchain()
    // TeX's own sandbox knobs: no \write18, no reading or writing outside the build tree.
    return { ...env, TMPDIR: dir, max_print_line: '10000', ...(paranoid ? { shell_escape: 'f', openin_any: 'p', openout_any: 'p' } : {}) }
  }

  /** Without latexmk (MiKTeX without Perl): engine, bibliography, engine ×2. */
  async function manualBuild(dir, engine, main, env, timeoutMs) {
    const deadline = Date.now() + timeoutMs
    const pass = () => run(engine, ['-interaction=nonstopmode', '-file-line-error', '-synctex=1', `-output-directory=${OUT}`, main], { cwd: dir, env, timeoutMs: Math.max(1000, deadline - Date.now()) })
    let result = await pass()
    const base = `${OUT}/${path.basename(main, '.tex')}` // forward slashes: a backslash on a TeX command line starts a control sequence
    if (existsSync(path.join(dir, `${base}.bcf`))) await run('biber', [`--input-directory=${OUT}`, `--output-directory=${OUT}`, path.basename(main, '.tex')], { cwd: dir, env, timeoutMs: 60_000 })
    else {
      const aux = await fs.readFile(path.join(dir, `${base}.aux`), 'utf8').catch(() => '')
      if (/\\bibdata/.test(aux)) await run('bibtex', [base], { cwd: dir, env: { ...env, BIBINPUTS: `${dir}${path.delimiter}`, BSTINPUTS: `${dir}${path.delimiter}` }, timeoutMs: 60_000 })
    }
    for (let i = 0; i < 2 && !result.timedOut; i += 1) result = await pass()
    return result
  }

  /** Run TeX on one file of a build directory until its PDF is done: `{ code, output, timedOut, log, pages, pdf }`, `pdf` null when none came out. */
  async function build(dir, { engine, main, timeoutSeconds, shellEscape, lua = false }) {
    // compile() and marked() answer these plainly first; this is the last line of defence.
    if (!isMainPath(main)) throw new Error(`not a main file: ${String(main).slice(0, 80)}`)
    const program = engineOf(engine)
    if (usesLua(program) && !lua) throw new Error(LUA_REFUSED)
    const timeoutMs = timeoutSeconds * 1000
    const env = texEnv(dir, { paranoid: !shellEscape })
    await fs.rm(path.join(dir, OUT, `${path.basename(main, '.tex')}.pdf`), { force: true })
    let result
    if (toolchain().latexmk) {
      const flag = program === 'xelatex' ? '-pdfxe' : program === 'lualatex' ? '-pdflua' : '-pdf'
      // -g: after a failed run latexmk otherwise answers "nothing to do" until a source file changes, even when the
      // cause is gone (a package installed meanwhile). The PDF was just removed, so a run happens either way.
      // -norc: no rc file is read — a `latexmkrc` in the build directory would be Perl run as the user.
      // (latexmk 4.77 refuses `--`; the main file is a project path, which never starts with `-`.)
      result = await run('latexmk', ['-norc', flag, '-f', '-g', '-interaction=nonstopmode', '-file-line-error', '-synctex=1', ...(shellEscape ? ['-shell-escape'] : []), `-outdir=${OUT}`, main], { cwd: dir, timeoutMs, env })
    } else result = await manualBuild(dir, program, main, env, timeoutMs)
    const base = path.join(dir, OUT, path.basename(main, '.tex'))
    let log = ''
    try { log = await fs.readFile(`${base}.log`, 'latin1') } catch { log = result.output }
    const pdf = existsSync(`${base}.pdf`) ? `${base}.pdf` : null
    const match = pdf && log.match(/Output written on .*?\((\d+) pages?/)
    return { ...result, log, pages: match ? Number(match[1]) : null, pdf }
  }

  async function execute(key, options) {
    const result = await build(buildDir(key), options)
    let previous = false
    if (result.pdf) {
      const current = pdfPath(key)
      if (current !== result.pdf && existsSync(current)) {
        await fs.copyFile(current, previousPath(key)).then(() => { previous = true }).catch(() => {})
      }
      const staged = previewPath(key) + '.tmp'
      await fs.copyFile(result.pdf, staged)
      await fs.rename(staged, previewPath(key))
    }
    return { ...result, previous, hasPdf: Boolean(result.pdf) }
  }

  /** Compile a synced project. Concurrent requests for the same project share one run. */
  function compile(key, { engine = 'pdflatex', main, timeoutSeconds = 180, shellEscape = false, lua = false }) {
    if (!isMainPath(main)) return Promise.resolve(refusedBuild(`主文件无效 / not a main file: ${String(main).slice(0, 80)}`))
    if (usesLua(engineOf(engine)) && !lua) return Promise.resolve(refusedBuild(LUA_REFUSED, { untrusted: 'lualatex' }))
    if (inflight.has(key)) return inflight.get(key)
    const job = (async () => {
      const started = Date.now()
      const result = await limit(() => execute(key, { engine, main, timeoutSeconds, shellEscape, lua }))
      const durationMs = Date.now() - started
      const issues = parseLatexLog(result.log)
      if (result.timedOut) issues.unshift({ level: 'error', file: null, line: null, message: `编译超时（${timeoutSeconds}s）/ compile timed out` })
      if (result.code === 127) issues.unshift({ level: 'error', file: null, line: null, message: `无法启动 LaTeX / cannot start LaTeX: ${result.output}` })
      const status = result.hasPdf ? (issues.some(issue => issue.level === 'error') ? 'partial' : 'success') : 'failure'
      return { status, durationMs, pages: result.pages, issues, log: result.log, previous: result.previous }
    })().finally(() => inflight.delete(key))
    inflight.set(key, job)
    return job
  }

  /**
   * The marked-up manuscript a journal asks for with a revision: what changed
   * from the tree synced under `oldKey` (the version that was submitted) to
   * the one under `key`, deletions struck out and additions underlined.
   * latexdiff writes the marked source next to the new main file, with
   * \input files folded in from each side, and it is compiled like the paper
   * itself; the project's own PDF and SyncTeX data are not touched.
   * Answers `{ status, mode, cjk, pages, issues, log, attempts, notFound }`;
   * `missing` names a program that is not installed, `notFound` holds the
   * log lines about files TeX did not find in any attempt.
   */
  function marked(key, oldKey, { engine = 'pdflatex', main, oldMain = main, timeoutSeconds = 300, shellEscape = false, modes = null, lua = false }) {
    if (!isMainPath(main) || !isMainPath(oldMain)) return Promise.resolve(refusedBuild('主文件无效 / not a main file', { mode: null, attempts: [] }))
    if (usesLua(engineOf(engine)) && !lua) return Promise.resolve(refusedBuild(LUA_REFUSED, { mode: null, attempts: [], untrusted: 'lualatex' }))
    const id = `${key}:marked`
    if (inflight.has(id)) return inflight.get(id)
    const job = limit(async () => {
      const started = Date.now()
      const dir = buildDir(key)
      const oldDir = buildDir(oldKey)
      let fresh = inside(dir, main)
      let old = inside(oldDir, oldMain)
      const failure = (message, extra = {}) => ({ status: 'failure', mode: null, pages: null, durationMs: Date.now() - started, issues: [{ level: 'error', file: null, line: null, message }], log: '', attempts: [], ...extra })
      if (!fresh || !old || !existsSync(fresh) || !existsSync(old)) return failure('主文件不存在 / main file not found in one of the two versions')
      const markedMain = `${main.replace(/\.tex$/i, '')}${MARKED}.tex`
      const target = inside(dir, markedMain)
      const work = path.join(dir, OUT, 'marked-src')
      await fs.mkdir(path.join(dir, OUT), { recursive: true })
      // Chinese, Japanese, Korean: compared word by word on copies of both sides in which the words are apart (desktop/marked.mjs).
      const sources = await texFiles(dir)
      const cjk = (await Promise.all(sources.slice(0, 200).map(file => fs.readFile(path.join(dir, file), 'utf8').catch(() => '')))).some(isCjk)
      let steps = modes ?? MARK_MODES
      const attempts = []
      // Lines of the logs that name a file TeX did not find (ulem.sty on a minimal TeX): the caller can install it and ask again.
      const notFound = new Set()
      let best = null
      try {
        // Each side folded into one file here (desktop/marked.mjs flattenTex: nothing outside its build directory is
        // read), so latexdiff runs without --flatten, which would follow `../` anywhere. CJK files get their words apart.
        await fs.rm(work, { recursive: true, force: true })
        await fs.mkdir(work, { recursive: true })
        const transform = cjk ? (text, file) => (/\.tex$/i.test(file) ? spaceCjk(text) : text) : undefined
        old = path.join(work, 'old.tex')
        fresh = path.join(work, 'new.tex')
        await fs.writeFile(old, flattenTex(oldDir, oldMain, { transform }))
        await fs.writeFile(fresh, flattenTex(dir, main, { transform }))
        if (cjk) {
          if (!modes) {
            // xeCJK's own underline and strike-out break lines inside CJK text; with another engine only colour and font mark a change.
            const preamble = path.join(work, 'preamble.tex')
            await fs.writeFile(preamble, CJK_PREAMBLE)
            const textOnly = MARK_MODES.filter(step => step.mode === 'text-only')
            steps = engine === 'xelatex' ? [{ mode: 'full', args: [`--preamble=${preamble}`] }, { mode: 'formulas-whole', args: [`--preamble=${preamble}`, '--math-markup=whole'] }, ...textOnly] : textOnly
          }
        }
        for (const { mode, args } of steps) {
          const diff = await runInto(target, 'latexdiff', ['--encoding=utf8', ...args, old, fresh], { cwd: dir, timeoutMs: 120_000, env: toolchain().env })
          if (diff.code === 127) return failure(`没有找到 latexdiff / latexdiff is not installed: ${diff.output}`, { missing: 'latexdiff' })
          if (diff.code !== 0 || diff.timedOut || !(await fs.stat(target)).size) {
            attempts.push({ mode, ok: false, error: (diff.timedOut ? 'latexdiff timed out' : diff.output.trim().split('\n').at(-1) || 'latexdiff failed').slice(0, 400) })
            continue
          }
          if (cjk) await fs.writeFile(target, unspaceCjk(await fs.readFile(target, 'utf8')))
          const result = await build(dir, { engine, main: markedMain, timeoutSeconds, shellEscape, lua })
          const issues = parseLatexLog(result.log)
          const errors = issues.filter(issue => issue.level === 'error').length
          for (const line of result.log.match(/^.*File [`'][^'`\n]+' not found.*$/gm) ?? []) notFound.add(line)
          attempts.push({ mode, ok: Boolean(result.pdf) && !errors, errors, pdf: Boolean(result.pdf) })
          if (result.pdf && (!best || errors < best.errors)) {
            await fs.copyFile(result.pdf, markedPath(key))
            best = { mode, errors, pages: result.pages, issues, log: result.log }
          }
          if (result.timedOut || (result.pdf && !errors)) break
        }
      } finally {
        await fs.rm(target, { force: true }).catch(() => {})
        await fs.rm(work, { recursive: true, force: true }).catch(() => {})
      }
      if (!best) {
        await fs.rm(markedPath(key), { force: true })
        return failure(attempts.at(-1)?.error ?? '标记稿编译失败 / the marked-up manuscript did not compile', { attempts, notFound: [...notFound].join('\n') })
      }
      return { status: best.errors ? 'partial' : 'success', mode: best.mode, cjk, pages: best.pages, durationMs: Date.now() - started, issues: best.issues, log: best.log, attempts, notFound: [...notFound].join('\n') }
    }).finally(() => inflight.delete(id))
    inflight.set(id, job)
    return job
  }

  /** The .tex files of a build directory, as paths relative to it. */
  async function texFiles(dir, under = '') {
    const out = []
    for (const entry of await fs.readdir(path.join(dir, under), { withFileTypes: true }).catch(() => [])) {
      if (entry.name.startsWith('.') || entry.name === SNIP) continue
      const relative = under ? `${under}/${entry.name}` : entry.name
      if (entry.isDirectory()) out.push(...await texFiles(dir, relative))
      else if (/\.tex$/i.test(entry.name) && !entry.name.endsWith(`${MARKED}.tex`)) out.push(relative)
    }
    return out
  }

  async function mainOf(key) {
    const main = (await readManifest(key)).main
    if (!main) throw new Error('project not synced yet')
    return main
  }

  /** SyncTeX forward search: source line → PDF boxes. */
  async function forward(key, file, line, column = 1) {
    const dir = buildDir(key)
    const target = inside(dir, file)
    if (!target) return []
    const pdf = path.join(OUT, `${path.basename(await mainOf(key), '.tex')}.pdf`)
    const result = await run('synctex', ['view', '-i', `${line}:${column}:${target}`, '-o', pdf, '-d', OUT], { cwd: dir, timeoutMs: 10_000, env: texEnv(dir) })
    const boxes = []
    let current = null
    for (const raw of result.output.split(/\r?\n/)) {
      const [name, ...rest] = raw.split(':')
      const value = rest.join(':')
      if (name === 'Page') { current = { page: Number(value) }; boxes.push(current) } else if (current && ['h', 'v', 'W', 'H'].includes(name)) current[name] = Number(value)
    }
    return boxes.filter(box => Number.isFinite(box.page) && Number.isFinite(box.h))
  }

  /** SyncTeX inverse search: PDF point → source file and line. */
  async function inverse(key, page, x, y) {
    const dir = buildDir(key)
    const pdf = path.join(OUT, `${path.basename(await mainOf(key), '.tex')}.pdf`)
    const result = await run('synctex', ['edit', '-o', `${page}:${x}:${y}:${pdf}`, '-d', OUT], { cwd: dir, timeoutMs: 10_000, env: texEnv(dir) })
    const input = result.output.match(/^Input:(.*?)\r?$/m)?.[1]
    const line = Number(result.output.match(/^Line:(-?\d+)/m)?.[1])
    if (!input || !Number.isFinite(line)) return null
    // TeX records project files as `<build dir>/./<file>`. Take the part after `/./` when it names a file of the build:
    // on Windows the directory part arrives in the system code page, so a non-ASCII build path cannot be compared.
    const slashed = input.replaceAll('\\', '/')
    const marker = slashed.lastIndexOf('/./')
    if (marker >= 0) {
      const tail = slashed.slice(marker + 3)
      const target = inside(dir, tail)
      if (target && existsSync(target)) return { file: tail, line: Math.max(1, line) }
    }
    // TeX reports real paths (/private/var/… for /var/… on macOS).
    const real = await fs.realpath(dir).catch(() => dir)
    const absolute = path.resolve(dir, input)
    const relative = path.relative(absolute.startsWith(real + path.sep) ? real : dir, absolute).split(path.sep).join('/')
    if (relative.startsWith('..')) return null
    return { file: relative.replace(/^\.\//, ''), line: Math.max(1, line) }
  }

  /**
   * Compile one LaTeX fragment (a TikZ picture, an algorithm, any
   * environment the Visual view cannot draw itself) as a tightly cropped
   * standalone PDF, using the project's own preamble. Cached by content hash.
   */
  async function snippet(key, { tex, width, font, textWidth = width, columnWidth = width }) {
    const dir = buildDir(key)
    const mainPath = inside(dir, await mainOf(key))
    const preamble = snippetPreamble(await fs.readFile(mainPath, 'utf8').catch(() => ''))
    const hash = createHash('sha1').update(JSON.stringify([preamble, tex, width, font, textWidth, columnWidth, SNIPPET_VERSION])).digest('hex').slice(0, 20)
    const cacheKey = `${key}:${hash}`
    if (snippets.has(cacheKey)) return snippets.get(cacheKey)
    const job = limit(async () => {
      await fs.mkdir(path.join(dir, SNIP), { recursive: true })
      const target = path.join(dir, SNIP, `${hash}.pdf`)
      if (existsSync(target)) return { id: hash, ok: true }
      const source = snippetSource({ preamble, tex, width, font, textWidth, columnWidth })
      await fs.writeFile(path.join(dir, SNIP, `${hash}.tex`), source)
      // `${SNIP}/…`, not path.join: on Windows pdflatex reads `\4…` in `_miraleaf_snippets\4….tex` as a control sequence.
      const result = await run('pdflatex', ['-interaction=nonstopmode', `-output-directory=${SNIP}`, `${SNIP}/${hash}.tex`], { cwd: dir, timeoutMs: 40_000, env: texEnv(dir) })
      // Errors in the preamble (commands of the paper's own class) are stepped over; an error in the fragment itself is a failure.
      const log = await fs.readFile(path.join(dir, SNIP, `${hash}.log`), 'latin1').catch(() => result.output)
      const broken = fragmentError(log)
      if (existsSync(target) && !broken) return { id: hash, ok: true }
      await fs.rm(target, { force: true })
      return { id: hash, ok: false, error: broken ?? (log.match(/^!.*(\n.*){0,2}/m)?.[0] ?? 'compile failed').slice(0, 400) }
    })
    snippets.set(cacheKey, job)
    job.then(result => { if (!result.ok) snippets.delete(cacheKey) })
    if (snippets.size > 2000) snippets.delete(snippets.keys().next().value)
    return job
  }

  /**
   * How TeX lays the project out: its preamble, class and style files compiled around an empty skeleton
   * (shared/layout-profile.js) — no paper text, no figures, a fraction of a second. `{ ok, preamble, profile }`, or
   * `{ ok: false, preamble, error }` with TeX's message when the preamble cannot be set up (a missing package).
   * Kept by what the answer depends on: the preamble, the engine and the style files.
   */
  async function layout(key, { lua = false } = {}) {
    const dir = buildDir(key)
    const manifest = await readManifest(key)
    if (!manifest.main) throw new Error('project not synced yet')
    const mainText = await fs.readFile(inside(dir, manifest.main), 'utf8').catch(() => '')
    const answer = result => ({ ...result, preamble: preambleHash(mainText) })
    const pre = layoutPreamble(mainText)
    if (!pre) return answer({ ok: false, error: 'the main file has no preamble' })
    const engine = probeEngine(mainText, manifest.engine)
    // Asked by the Visual view on its own, never with a question to the user: a LuaLaTeX preamble of a project not
    // trusted here is not measured (the page then lays out from presets).
    if (usesLua(engine) && !lua) return answer({ ok: false, measured: false, untrusted: 'lualatex', error: 'LuaLaTeX is not allowed for this project on this computer' })
    const read = new Set([...pre.matchAll(/\\(?:input|include|subfile)\s*\{([^}]+)\}/g)].map(match => match[1].trim().replace(/^\.\//, '')))
    const used = Object.entries(manifest.files ?? {}).filter(([file]) => STYLE_FILE.test(file) || read.has(file) || read.has(file.replace(/\.tex$/i, ''))).sort(([a], [b]) => (a < b ? -1 : 1))
    const hash = createHash('sha256').update(JSON.stringify([PROFILE_VERSION, engine, pre, used])).digest('hex').slice(0, 32)
    if (layouts.has(hash)) return answer(await layouts.get(hash))
    const job = limit(async () => {
      await fs.mkdir(path.join(dir, SNIP), { recursive: true })
      const stored = path.join(dir, SNIP, `layout-${hash}.json`)
      const kept = await fs.readFile(stored, 'utf8').then(JSON.parse).catch(() => null)
      if (kept?.profile?.v === PROFILE_VERSION) return { ok: true, profile: kept.profile }
      await fs.writeFile(path.join(dir, SNIP, `layout-${hash}.tex`), probeSource(mainText))
      // Files the preamble names relative to the main file are found when the main file is not at the top.
      const mainDir = path.posix.dirname(manifest.main)
      const env = { ...texEnv(dir), ...(mainDir === '.' ? {} : { TEXINPUTS: `.${path.delimiter}./${mainDir}${path.delimiter}` }) }
      const result = await run(engine, ['-interaction=nonstopmode', `-output-directory=${SNIP}`, `${SNIP}/layout-${hash}.tex`], { cwd: dir, timeoutMs: 60_000, env })
      const log = await fs.readFile(path.join(dir, SNIP, `layout-${hash}.log`), 'latin1').catch(() => result.output)
      for (const extension of ['tex', 'aux', 'log', 'pdf', 'out', 'toc', 'lof', 'lot']) await fs.rm(path.join(dir, SNIP, `layout-${hash}.${extension}`), { force: true })
      const measured = parseProbe(log)
      if (!measured.ok) return { ok: false, error: measured.error }
      const profile = { ...measured.profile, engine }
      await fs.writeFile(stored, JSON.stringify({ profile }))
      return { ok: true, profile }
    })
    layouts.set(hash, job)
    // A failure is not kept: installing the missing package is what the caller does next.
    job.then(result => { if (!result.ok) layouts.delete(hash) }, () => layouts.delete(hash))
    if (layouts.size > 200) layouts.delete(layouts.keys().next().value)
    return answer(await job)
  }

  /**
   * The bytes to share with the project: the built PDF, compressed when
   * Ghostscript is available and it pays off. The local output.pdf (and its
   * SyncTeX data) is never touched. Any failure falls back to the original.
   */
  async function sharedPdf(key, { compress = true } = {}) {
    const source = pdfPath(key)
    const original = await fs.readFile(source)
    const plain = { bytes: original, originalBytes: original.byteLength, compressed: false }
    const { ghostscript, env } = toolchain()
    if (!compress || !ghostscript) return plain
    const target = path.join(buildDir(key), OUT, 'shared.pdf')
    try {
      await fs.rm(target, { force: true })
      // `%` in -sOutputFile is a page-number template; escape it.
      const result = await limit(() => run(ghostscript, [...SHRINK_ARGS, `-sOutputFile=${target.replaceAll('%', '%%')}`, source], { cwd: buildDir(key), timeoutMs: 90_000, env }))
      if (result.code !== 0 || result.timedOut) return plain
      const shrunk = await fs.readFile(target)
      const valid = shrunk.byteLength > 64 && shrunk.subarray(0, 5).toString('latin1') === '%PDF-'
      return valid && shrunk.byteLength <= original.byteLength * (1 - SHRINK_MIN_GAIN) ? { bytes: shrunk, originalBytes: original.byteLength, compressed: true } : plain
    } catch {
      return plain
    } finally {
      await fs.rm(target, { force: true }).catch(() => {})
    }
  }

  return { stale, apply, compile, marked, forward, inverse, snippet, layout, sharedPdf, buildDir, pdfPath, previousPath, markedPath, snippetPath }
}
