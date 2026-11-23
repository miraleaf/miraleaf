import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from './model.mjs'
import { SNIPPET_VERSION, fragmentError, snippetPreamble, snippetSource } from '../shared/snippet-tex.js'
import { PROFILE_VERSION, STYLE_FILE, layoutPreamble, parseProbe, preambleHash, probeEngine, probeSource } from '../shared/layout-profile.js'

/**
 * Fragment rendering for people in a plain browser.
 *
 * Whole papers are compiled by the desktop app, never here. But some pieces of
 * a page — a pgfplots chart, a TikZ picture whose layout depends on TeX's own
 * metrics — cannot be drawn faithfully by the browser, so the Visual view asks
 * the server for exactly those pieces, one at a time: `pdflatex` on a small
 * standalone document, cached by content hash. Everything the browser draws
 * faithfully by itself never reaches this module.
 *
 * The fragment and the project's files come from users, so:
 *  - TeX's sandbox is on (no \write18, no reads or writes outside the job's directory);
 *  - the project's files are mirrored read-only, and finished PDFs are kept outside the directory TeX can write to;
 *  - a job has a time limit, a size limit, and the server runs few at once;
 *  - each user has a budget of new renders per window (cached results are free).
 * It is optional: without a TeX installation the feature reports itself off.
 *
 * The same sandbox answers one more question for the Visual view: how TeX lays the project out. `layout` compiles the
 * project's preamble around an empty skeleton (shared/layout-profile.js) and returns the numbers TeX used. The answer
 * depends only on the preamble and the style files, so it is kept by their hash — for every project that has them.
 */

const MAX_TEX = 60_000
const TIME_LIMIT = 25_000
const WINDOW_MS = 10 * 60_000
const KEEP_PER_PROJECT = 400

// The engines the server runs on what its users write. LuaTeX is not one of them: a document's \directlua has Lua's
// io and lfs, which neither shell_escape nor openin_any/openout_any restrict, and `--safer` (which would) stops
// luaotfload and so every LuaLaTeX document. XeTeX and pdfTeX have no such interpreter.
const SERVER_ENGINES = new Set(['pdflatex', 'xelatex'])

function run(command, args, { cwd, env, timeoutMs }) {
  if (!SERVER_ENGINES.has(command)) return Promise.resolve({ code: 126, output: `${command} is not run on this server` })
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd, env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const collect = chunk => { output = (output + chunk).slice(-60_000) }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') } }, timeoutMs)
    child.on('error', error => { clearTimeout(timer); resolve({ code: 127, output: String(error.message) }) })
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? 1, output }) })
  })
}

/**
 * @param {object} options
 * @param {object} options.config    `snippets`: { mode: 'auto'|'on'|'off', perUser, concurrency }, `dataDir`
 * @param {object} options.projects  project store (current files)
 * @param {object} options.docs      live documents (current text)
 * @param {object} options.blobs     binary files by hash
 * @param {object} options.builds    build manifest (main file, hashes)
 */
export async function createSnippets({ config, projects, docs, blobs, builds }) {
  const settings = config.snippets ?? { mode: 'auto' }
  const root = path.join(config.dataDir, 'snippets')
  const workRoot = path.join(root, 'work')      // per-project mirror of the source files: TeX's working directory
  const cacheRoot = path.join(root, 'cache')    // finished PDFs: outside anything TeX may write
  const perUser = settings.perUser ?? 80
  const concurrency = settings.concurrency ?? 2
  const env = { PATH: process.env.PATH ?? '', HOME: root, TEXMFVAR: path.join(root, 'texmf-var'), max_print_line: '10000', shell_escape: 'f', openin_any: 'p', openout_any: 'p' }

  let enabled = false
  if (settings.mode !== 'off') {
    await fs.mkdir(env.TEXMFVAR, { recursive: true })
    const probe = await run('pdflatex', ['--version'], { cwd: root, env, timeoutMs: 15_000 })
    enabled = probe.code === 0 && /TeX/i.test(probe.output)
    if (!enabled && settings.mode === 'on') console.warn('[snippets] MIRALEAF_SNIPPETS=on but pdflatex was not found; fragment rendering is off')
  }

  let active = 0
  const waiting = []
  const inflight = new Map()
  const failed = new Map()  // project:hash → { time, error }
  const spent = new Map()   // user id → timestamps of new renders in the window
  const synced = new Map()  // project id → { fingerprint, job }

  const projectKey = id => String(id).replace(/[^a-zA-Z0-9_-]/g, '')
  const pdfPath = (projectId, hash) => path.join(cacheRoot, projectKey(projectId), `${String(hash).replace(/[^a-f0-9]/g, '')}.pdf`)

  /** Bring the project's mirror up to date: only files whose hash changed are rewritten. */
  async function sync(projectId) {
    const manifest = builds.manifest(projectId)
    const last = synced.get(projectId)
    if (last?.fingerprint === manifest.fingerprint) return last.job
    const job = (async () => {
      const dir = path.join(workRoot, projectKey(projectId))
      await fs.mkdir(dir, { recursive: true })
      const recordPath = path.join(dir, '.miraleaf-files.json')
      const previous = await fs.readFile(recordPath, 'utf8').then(JSON.parse).catch(() => ({}))
      const next = {}
      for (const file of manifest.files) {
        const target = path.resolve(dir, file.path)
        if (!target.startsWith(dir + path.sep) || path.basename(target).startsWith('.miraleaf')) continue
        next[file.path] = file.hash
        if (previous[file.path] === file.hash && existsSync(target)) continue
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.rm(target, { force: true })
        // Read-only: a fragment cannot overwrite the sources that later fragments are rendered with.
        await fs.writeFile(target, file.type === 'text' ? docs.text(file.id) : blobs.get(file.hash), { mode: 0o444 })
      }
      for (const stale of Object.keys(previous)) {
        if (next[stale]) continue
        const target = path.resolve(dir, stale)
        if (target.startsWith(dir + path.sep)) await fs.rm(target, { force: true })
      }
      await fs.writeFile(recordPath, JSON.stringify(next))
      return { dir, main: manifest.main }
    })()
    synced.set(projectId, { fingerprint: manifest.fingerprint, job })
    job.catch(() => synced.delete(projectId))
    if (synced.size > 500) synced.delete(synced.keys().next().value)
    return job
  }

  function charge(userId) {
    const now = Date.now()
    const recent = (spent.get(userId) ?? []).filter(time => now - time < WINDOW_MS)
    if (recent.length >= perUser) throw new HttpError(429, '片段渲染过于频繁，请稍后再试 / too many fragment renders, try again in a few minutes')
    recent.push(now)
    spent.set(userId, recent)
    if (spent.size > 5000) spent.delete(spent.keys().next().value)
  }

  async function slot(action) {
    if (active >= concurrency) {
      if (waiting.length >= 40) throw new HttpError(503, '渲染队列已满 / the render queue is full')
      await new Promise(resolve => waiting.push(resolve))
    }
    active += 1
    try { return await action() } finally {
      active -= 1
      waiting.shift()?.()
    }
  }

  /** Keep the newest PDFs of a project; older ones are simply rendered again when asked for. */
  async function prune(projectId) {
    const dir = path.dirname(pdfPath(projectId, '0'))
    const names = await fs.readdir(dir).catch(() => [])
    if (names.length <= KEEP_PER_PROJECT) return
    const dated = await Promise.all(names.map(async name => ({ name, time: (await fs.stat(path.join(dir, name)).catch(() => null))?.mtimeMs ?? 0 })))
    dated.sort((a, b) => b.time - a.time)
    for (const old of dated.slice(KEEP_PER_PROJECT)) await fs.rm(path.join(dir, old.name), { force: true })
  }

  /**
   * Render one fragment of a project. Returns { ok, id } — the PDF is then at
   * `pdfPath(projectId, id)` — or { ok: false, error } with TeX's first error.
   */
  async function render(projectId, user, { tex, width, font = 'cm', textWidth = width, columnWidth = width }) {
    if (!enabled) throw new HttpError(501, '此服务器未启用片段渲染 / fragment rendering is not available on this server')
    if (typeof tex !== 'string' || !tex.trim() || tex.length > MAX_TEX) throw new HttpError(400, '片段过大或为空 / fragment is empty or too large')
    const { dir, main } = await sync(projectId)
    const mainText = main ? await fs.readFile(path.join(dir, main), 'utf8').catch(() => '') : ''
    const preamble = snippetPreamble(mainText)
    // The result depends on the fragment, the preamble and the project files the fragment names (images, data) —
    // not on the rest of the paper, so editing text elsewhere re-renders nothing.
    const used = builds.manifest(projectId).files.filter(file => tex.includes(file.path.replace(/\.[a-zA-Z0-9]+$/, ''))).map(file => file.hash)
    const hash = createHash('sha256').update(JSON.stringify([preamble, tex, width, font, textWidth, columnWidth, SNIPPET_VERSION, used])).digest('hex').slice(0, 24)
    const target = pdfPath(projectId, hash)
    if (existsSync(target)) return { ok: true, id: hash, cached: true }
    const key = `${projectId}:${hash}`
    if (inflight.has(key)) return inflight.get(key)
    const known = failed.get(key)
    if (known && Date.now() - known.time < WINDOW_MS) return { ok: false, id: hash, error: known.error }
    charge(user.id)
    const job = slot(async () => {
      // Each job gets its own directory inside the mirror: its .tex, .aux and .log never meet another job's.
      const jobName = `_miraleaf_job_${hash}`
      const jobDir = path.join(dir, jobName)
      await fs.mkdir(jobDir, { recursive: true })
      try {
        await fs.writeFile(path.join(jobDir, 'fragment.tex'), snippetSource({ preamble, tex, width, font, textWidth, columnWidth }))
        const result = await run('pdflatex', ['-no-shell-escape', '-interaction=nonstopmode', `-output-directory=${jobName}`, path.join(jobName, 'fragment.tex')], { cwd: dir, env: { ...env, TMPDIR: jobDir }, timeoutMs: TIME_LIMIT })
        const built = path.join(jobDir, 'fragment.pdf')
        const size = (await fs.stat(built).catch(() => null))?.size ?? 0
        const log = await fs.readFile(path.join(jobDir, 'fragment.log'), 'latin1').catch(() => result.output)
        const broken = fragmentError(log)
        if (!size || size > 8 * 1024 * 1024 || broken) {
          const error = broken ?? (log.match(/^!.*(\n.*){0,2}/m)?.[0] ?? (size ? 'output too large' : 'compile failed or timed out')).slice(0, 400)
          // The same fragment fails the same way: remember it instead of compiling it again on every page load.
          failed.set(key, { time: Date.now(), error })
          if (failed.size > 2000) failed.delete(failed.keys().next().value)
          return { ok: false, id: hash, error }
        }
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.copyFile(built, target)
        prune(projectId).catch(() => {})
        return { ok: true, id: hash }
      } finally {
        await fs.rm(jobDir, { recursive: true, force: true })
      }
    }).finally(() => inflight.delete(key))
    inflight.set(key, job)
    return job
  }

  const layouts = new Map()  // key → the running or finished measurement
  const engines = new Map([['pdflatex', Promise.resolve(true)]])
  const hasEngine = name => {
    if (!engines.has(name)) engines.set(name, run(name, ['--version'], { cwd: root, env, timeoutMs: 15_000 }).then(result => result.code === 0))
    return engines.get(name)
  }

  /**
   * The layout TeX gives a project: `{ ok, preamble, profile }`, or `{ ok: false, preamble, error }` when this TeX
   * cannot set the preamble up (a class or package it does not have). `preamble` is the hash of the preamble that was
   * measured, so that the browser can tell whether the answer is about the text it is showing.
   */
  async function layout(projectId, user) {
    if (!enabled) throw new HttpError(501, '此服务器未启用片段渲染 / fragment rendering is not available on this server')
    const { dir, main } = await sync(projectId)
    const mainText = main ? await fs.readFile(path.join(dir, main), 'utf8').catch(() => '') : ''
    const answer = result => ({ ...result, preamble: preambleHash(mainText) })
    const pre = layoutPreamble(mainText)
    if (!pre) return answer({ ok: false, error: 'the main file has no preamble' })
    const manifest = builds.manifest(projectId)
    const engine = probeEngine(mainText, manifest.engine)
    // The page then lays out from the presets and the class rule (shared/layout-profile.js), as on a server without TeX.
    if (!SERVER_ENGINES.has(engine)) return answer({ ok: false, error: `${engine} preambles are not measured on the server: their Lua code could read and write its files` })
    if (!await hasEngine(engine)) return answer({ ok: false, error: `${engine} is not installed on this server` })
    // What the page set-up can depend on: the preamble, the engine, the style files, and the .tex files the preamble reads.
    const read = new Set([...pre.matchAll(/\\(?:input|include|subfile)\s*\{([^}]+)\}/g)].map(match => match[1].trim().replace(/^\.\//, '')))
    const used = manifest.files.filter(file => STYLE_FILE.test(file.path) || read.has(file.path) || read.has(file.path.replace(/\.tex$/i, ''))).map(file => [file.path, file.hash]).sort()
    const key = createHash('sha256').update(JSON.stringify([PROFILE_VERSION, engine, pre, used])).digest('hex').slice(0, 32)
    const stored = path.join(cacheRoot, '_layouts', `${key}.json`)
    if (!layouts.has(key) && existsSync(stored)) {
      const kept = await fs.readFile(stored, 'utf8').then(JSON.parse).catch(() => null)
      if (kept?.profile?.v === PROFILE_VERSION) layouts.set(key, Promise.resolve({ ok: true, profile: kept.profile, cached: true }))
    }
    if (layouts.has(key)) return answer(await layouts.get(key))
    charge(user.id)
    const job = slot(async () => {
      const jobName = `_miraleaf_job_layout_${key}`
      const jobDir = path.join(dir, jobName)
      await fs.mkdir(jobDir, { recursive: true })
      try {
        await fs.writeFile(path.join(jobDir, 'probe.tex'), probeSource(mainText))
        // Files the preamble names relative to the main file are found when the main file is not at the top.
        const mainDir = path.posix.dirname(main.split(path.sep).join('/'))
        const inputs = mainDir === '.' ? {} : { TEXINPUTS: `.${path.delimiter}./${mainDir}${path.delimiter}` }
        const result = await run(engine, ['-no-shell-escape', '-interaction=nonstopmode', `-output-directory=${jobName}`, path.join(jobName, 'probe.tex')], { cwd: dir, env: { ...env, ...inputs, TMPDIR: jobDir }, timeoutMs: TIME_LIMIT })
        const log = await fs.readFile(path.join(jobDir, 'probe.log'), 'latin1').catch(() => result.output)
        const measured = parseProbe(log)
        if (!measured.ok) return { ok: false, error: measured.error }
        const profile = { ...measured.profile, engine }
        await fs.mkdir(path.dirname(stored), { recursive: true })
        await fs.writeFile(stored, JSON.stringify({ profile }))
        return { ok: true, profile }
      } finally {
        await fs.rm(jobDir, { recursive: true, force: true })
      }
    })
    layouts.set(key, job)
    // A failure is remembered for a while (the same preamble fails the same way), a crash is not.
    job.then(result => { if (!result.ok) setTimeout(() => layouts.delete(key), WINDOW_MS).unref?.() }, () => layouts.delete(key))
    if (layouts.size > 2000) layouts.delete(layouts.keys().next().value)
    return answer(await job)
  }

  return { get enabled() { return enabled }, render, pdfPath, layout }
}
