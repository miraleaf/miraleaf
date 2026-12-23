import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'

const [executable, mode = 'startup'] = process.argv.slice(2)
assert.ok(executable, 'pass the packaged executable')
assert.ok(['startup', 'compile'].includes(mode))
const profile = await mkdtemp(path.join(tmpdir(), 'miraleaf-package-smoke-'))
const projectId = randomUUID()
const tex = [
  '\\documentclass{article}',
  '\\begin{document}',
  'Miraleaf packaged compiler smoke test.',
  '\\end{document}',
].join('\n')
const manifest = {
  main: 'main.tex',
  engine: 'pdflatex',
  files: [{ path: 'main.tex', type: 'text', hash: createHash('sha256').update(tex).digest('hex') }],
}

let accept
let reject
const result = new Promise((resolve, fail) => { accept = resolve; reject = fail })
const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Miraleaf package smoke</title>
<p>Checking the packaged Miraleaf desktop bridge.</p>
<script type="module">
try {
  const bridge = window.miraleafDesktop
  const info = await bridge.info()
  if (!info.version || info.platform !== ${JSON.stringify(process.platform)}) throw Error('unexpected application info')
  const projectId = ${JSON.stringify(projectId)}
  const manifest = ${JSON.stringify(manifest)}
  const contents = { 'main.tex': new TextEncoder().encode(${JSON.stringify(tex)}) }
  const before = await bridge.stale(projectId, manifest)
  if (before.join() !== 'main.tex') throw Error('missing initial file sync')
  await bridge.apply(projectId, manifest, contents)
  if ((await bridge.stale(projectId, manifest)).length !== 0) throw Error('file sync was not persisted')
  const result = { version: info.version, platform: info.platform, synced: true }
  if (${mode === 'compile'}) {
    if (!info.tex.found || !info.tex.latexmk) throw Error('local TeX toolchain unavailable')
    const build = await bridge.compile(projectId, { main: 'main.tex', engine: 'pdflatex', timeoutSeconds: 60 })
    if (build.status !== 'success' || build.pages !== 1 || !build.pdfUrl) throw Error('unexpected compile result: ' + JSON.stringify(build.issues))
    const response = await fetch(build.pdfUrl)
    const pdf = new Uint8Array(await response.arrayBuffer())
    if (!response.ok || new TextDecoder().decode(pdf.slice(0,5)) !== '%PDF-') throw Error('compiled PDF unavailable in desktop view')
    result.pages = build.pages
  }
  await fetch('/result', { method: 'POST', body: JSON.stringify(result) })
} catch (error) {
  await fetch('/result', { method: 'POST', body: JSON.stringify({ error: String(error) }) })
}
</script></html>`
const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
  } else if (req.method === 'POST' && req.url === '/result') {
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      res.writeHead(204).end()
      accept(JSON.parse(body))
    } catch (error) {
      reject(error)
    }
  } else {
    res.writeHead(404).end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const env = {
  ...process.env,
  MIRALEAF_DESKTOP_DATA: profile,
  MIRALEAF_SERVER: 'http://127.0.0.1:' + server.address().port,
}
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(executable, ['--enable-logging=stderr'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk.toString()).slice(-12_000) })
child.once('error', reject)
child.once('exit', (code, signal) => reject(new Error('app exited before reporting (' + code + ', ' + signal + ')')))
const timeout = setTimeout(() => reject(new Error('packaged app did not report startup within 100s')), 100_000)
try {
  const report = await result
  assert.ok(!report.error, report.error)
  assert.equal(report.platform, process.platform)
  assert.equal(report.synced, true)
  if (mode === 'compile') assert.equal(report.pages, 1)
  console.log('Packaged app smoke passed:', JSON.stringify(report))
} catch (error) {
  console.error(output)
  throw error
} finally {
  clearTimeout(timeout)
  server.closeAllConnections()
  server.close()
  if (child.exitCode === null && child.signalCode === null && child.pid) {
    const exit = once(child, 'exit').catch(() => {})
    child.kill()
    const force = setTimeout(() => child.kill('SIGKILL'), 3000)
    await exit
    clearTimeout(force)
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
