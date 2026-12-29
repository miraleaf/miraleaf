import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readConfig } from '../lib/config.mjs'
import { startServer } from '../lib/server.mjs'

/** Boot an isolated Miraleaf on a random port with a throwaway data dir. */
export async function boot(env = {}, options) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-test-'))
  const config = readConfig({ PORT: '0', HOST: '127.0.0.1', MIRALEAF_DATA_DIR: dataDir, MIRALEAF_AI_BACKEND: 'off', MIRALEAF_ARXIV_SYNC:'off', ...env })
  const instance = await startServer(config, options)
  config.publicUrl = `http://127.0.0.1:${config.port}`
  const base = config.publicUrl
  return {
    ...instance, base, dataDir,
    async stop() {
      await instance.close()
      fs.rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

/** A tiny API client that keeps the session cookie and CSRF token like a browser tab. */
export function client(base) {
  let cookie = ''
  let csrf = ''
  async function call(method, url, body, headers = {}) {
    const isBuffer = Buffer.isBuffer(body)
    const response = await fetch(base + url, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(body !== undefined && !isBuffer ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : isBuffer ? body : JSON.stringify(body),
    })
    const setCookie = response.headers.get('set-cookie')
    if (setCookie) cookie = setCookie.split(';')[0]
    const type = response.headers.get('content-type') ?? ''
    const data = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer())
    if (data?.csrf) csrf = data.csrf
    return { status: response.status, data, headers: response.headers }
  }
  return {
    call,
    get: url => call('GET', url),
    post: (url, body, headers) => call('POST', url, body ?? {}, headers),
    patch: (url, body) => call('PATCH', url, body),
    put: (url, body) => call('PUT', url, body),
    del: (url, body) => call('DELETE', url, body),
    get cookie() { return cookie },
    get csrf() { return csrf },
    async register(email, name = email.split('@')[0], password = 'correct horse battery') {
      const result = await call('POST', '/api/auth/register', { email, name, password })
      if (result.status !== 201) throw new Error(`register failed: ${JSON.stringify(result.data)}`)
      return result.data.user
    },
  }
}

export async function waitFor(predicate, timeoutMs = 5000, stepMs = 25) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await predicate()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, stepMs))
  }
  throw new Error('timed out waiting for condition')
}

/**
 * Do what the desktop app does (web/src/desktop.js + desktop/main.mjs),
 * without Electron: fetch the manifest, download changed files, compile
 * with the local compiler, report the summary to the server.
 */
export async function desktopCompile(user, compiler, projectId, { requestId } = {}) {
  const { data: manifest } = await user.get(`/api/projects/${projectId}/manifest`)
  const stale = new Set(await compiler.stale(projectId, manifest))
  const contents = {}
  for (const file of manifest.files.filter(entry => stale.has(entry.path))) contents[file.path] = new Uint8Array((await user.get(`/api/projects/${projectId}/files/${file.id}/raw`)).data)
  await compiler.apply(projectId, manifest, contents)
  const result = await compiler.compile(projectId, { engine: manifest.engine, main: manifest.main })
  const report = await user.post(`/api/projects/${projectId}/builds`, { status: result.status, durationMs: result.durationMs, pages: result.pages, issues: result.issues, log: result.log, fingerprint: manifest.fingerprint, ...(requestId ? { requestId } : {}) })
  return { result, report, fetched: Object.keys(contents) }
}

export async function localCompiler() {
  const { createLocalCompiler } = await import('../desktop/compiler.mjs')
  const { detectTex } = await import('../desktop/tex.mjs')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-desktop-'))
  const tex = detectTex(root)
  return { compiler: createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => tex }), tex, root }
}

/**
 * A small PDF with real text: one array of lines per page (ASCII), set in
 * Helvetica. Enough for pdf.js and pdftotext to read back line by line.
 */
export function textPdf(pages, drawings = []) {
  const objects = []
  const add = body => { objects.push(body); return objects.length }
  const catalog = add('')
  const tree = add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  const kids = []
  for (const lines of pages) {
    const text = lines.map(line => `(${String(line).replace(/([\\()])/g, '\\$1')}) Tj T*`).join('\n')
    const stream = `BT\n/F1 10 Tf\n12 TL\n72 730 Td\n${text}\nET` + (drawings[kids.length] ? '\n' + drawings[kids.length] : '')
    const content = add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`))
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map(kid => `${kid} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, index) => { const at = Buffer.byteLength(out); out += `${index + 1} 0 obj\n${body}\nendobj\n`; return at })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

/** Apply a diff with git itself to `files` ({ path: text }) and return the directory's files afterwards. */
export function gitApply(files, diff) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-diff-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
      fs.writeFileSync(path.join(dir, name), text)
    }
    execFileSync('git', ['apply', '--whitespace=nowarn', '-'], { cwd: dir, input: diff, stdio: ['pipe', 'pipe', 'pipe'] })
    const out = {}
    const walk = (current, prefix) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (entry.name === '.git') continue
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(path.join(current, entry.name), rel)
        else out[rel] = fs.readFileSync(path.join(current, entry.name), 'utf8')
      }
    }
    walk(dir, '')
    return out
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Run a command without blocking the event loop (the server under test lives in this process). */
export function run(args, { env = {}, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.end(input ?? '')
  })
}
