import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { batchCommandLine, createLocalCompiler } from '../desktop/compiler.mjs'
import { detectTex, installMissing, installTinyTeX, managedTexRoot, tlmgrProgress, withMissingPackages } from '../desktop/tex.mjs'

// Found on a Windows machine (TinyTeX, code page 936); the parts that do not need Windows are pinned here.

test('a .bat command line keeps every word an argument', () => {
  assert.equal(batchCommandLine('C:\\Users\\Jo Smith\\TinyTeX\\bin\\windows\\tlmgr.bat', ['search', '--file', '/a&calc.sty']),
    '/d /s /c ""C:\\Users\\Jo Smith\\TinyTeX\\bin\\windows\\tlmgr.bat" "search" "--file" "/a&calc.sty""')
  // What quoting cannot make literal for cmd.exe is refused.
  for (const word of ['%PATH%', 'a"b', 'a\nb']) assert.equal(batchCommandLine('tlmgr.bat', ['install', word]), null)
})

test('file names taken from a log are looked up only when they are plain names', async () => {
  const tex = { managed: true, tlmgr: true, binDir: path.join(os.tmpdir(), 'no-such-tinytex'), env: process.env }
  // No tlmgr there: a lookup would fail to start. Odd names must not even get that far.
  const log = "! LaTeX Error: File `a&calc.sty' not found.\n! LaTeX Error: File `../x.sty' not found.\n! LaTeX Error: File `-rf.sty' not found.\n"
  const started = Date.now()
  assert.deepEqual(await installMissing(tex, log), [])
  assert.ok(Date.now() - started < 500)
})

test('TinyTeX stays in the data directory unless Windows cannot run it from there', () => {
  assert.equal(managedTexRoot('/Users/张三/Library/Application Support/Miraleaf'), process.platform === 'win32' ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'Miraleaf') : '/Users/张三/Library/Application Support/Miraleaf')
  assert.equal(managedTexRoot('C:\\Users\\Jo Smith\\AppData\\Roaming\\Miraleaf'), 'C:\\Users\\Jo Smith\\AppData\\Roaming\\Miraleaf')
})

test('TinyTeX: when GitHub sends nothing the CTAN mirror is tried; when both stall it is given up, with nothing left behind', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-tinytex-'))
  try {
    // An earlier install must survive a failed attempt to replace it.
    fs.mkdirSync(path.join(managedTexRoot(root), 'TinyTeX'), { recursive: true })
    fs.writeFileSync(path.join(managedTexRoot(root), 'TinyTeX', 'keep'), 'earlier install')
    const asked = []
    const steps = []
    const trickle = async (url, { signal }) => {
      asked.push(new URL(url).host)
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2e6)); signal.addEventListener('abort', () => controller.error(new Error('aborted'))) } }), { headers: { 'content-length': '70000000' } })
    }
    await assert.rejects(installTinyTeX(root, trickle, (fraction, message) => { if (!/MB$/.test(message)) steps.push(message) }, { stallMs: 300 }),
      /could not be installed from either source.*\[GitHub: no data from github\.com for 0 s \(2 MB received\)\] \[CTAN: no data from mirror\.ctan\.org for 0 s/)
    assert.deepEqual(asked, ['github.com', 'mirror.ctan.org'])
    assert.deepEqual(steps, ['ctan'])
    // A host that lets a little through all the time is given up as well, by its speed.
    const drip = async (url, { signal }) => new Response(new ReadableStream({ start(controller) { const timer = setInterval(() => { if (url.includes('github.com')) controller.enqueue(new Uint8Array(1000)) }, 20); signal.addEventListener('abort', () => { clearInterval(timer); controller.error(new Error('aborted')) }) } }), { headers: { 'content-length': '70000000' } })
    await assert.rejects(installTinyTeX(root, drip, () => {}, { stallMs: 300 }), /\[GitHub: only \d+ kB\/s from github\.com/)
    assert.deepEqual(fs.readdirSync(managedTexRoot(root)), ['TinyTeX'])
    assert.equal(fs.readFileSync(path.join(managedTexRoot(root), 'TinyTeX', 'keep'), 'utf8'), 'earlier install')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a build that failed for a missing package is run again once the package is there', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-desktop-'))
  const tex = detectTex(root)
  if (!tex.found || !tex.latexmk) { t.skip('needs a local TeX distribution with latexmk'); return }
  try {
    const compiler = createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => tex })
    const source = '\\documentclass{article}\\usepackage{miraleaflater}\\begin{document}\\later\\end{document}\n'
    const manifest = { main: 'main.tex', engine: 'pdflatex', files: [{ path: 'main.tex', hash: createHash('sha256').update(source).digest('hex') }] }
    await compiler.apply('p', manifest, { 'main.tex': Buffer.from(source) })
    assert.equal((await compiler.compile('p', { main: 'main.tex' })).status, 'failure')
    // The package arrives in the TeX tree, not in the project: no source file of the build changes.
    const tree = path.join(root, 'texmf', 'tex', 'latex', 'miraleaflater')
    fs.mkdirSync(tree, { recursive: true })
    fs.writeFileSync(path.join(tree, 'miraleaflater.sty'), '\\ProvidesPackage{miraleaflater}\\newcommand\\later{Later.}\n')
    const withTree = createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => ({ ...tex, env: { ...tex.env, TEXMFHOME: path.join(root, 'texmf') } }) })
    const again = await withTree.compile('p', { main: 'main.tex' })
    assert.equal(again.status, 'success', again.log.slice(-400))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test("tlmgr's progress lines are read as they come, whole lines only", () => {
  const steps = []
  const feed = tlmgrProgress(step => steps.push(step))
  // As tlmgr prints them (tlmgr.pl: "[$currnr/$totalnr, $estrem/$esttot] ${re}install: $pkg$tagstr [${kb}k]"), cut at odd places by the pipe.
  for (const chunk of ['tlmgr: package repository https://mirror.ctan.org/systems/texlive/tlnet (verified)\n[1/3, ??:??/??:??] inst', 'all: ctex [169k]\r\n[2/3, 00:01/00:', '14] install: fandol [15354k]\n[3/3, 00:13/00:13] reinstall: zhnumber @tlcontrib [28k]\nrunning mktexlsr ...\n', 'install: not a progress line\n']) feed(chunk)
  assert.deepEqual(steps, [{ name: 'ctex', index: 1, total: 3 }, { name: 'fandol', index: 2, total: 3 }, { name: 'zhnumber', index: 3, total: 3 }])
})

test('a first build says which packages it is waiting for', async t => {
  if (process.platform === 'win32') { t.skip('the stand-in tlmgr is a shell script'); return }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-desktop-'))
  const found = detectTex(root)
  if (!found.found || !found.latexmk) { fs.rmSync(root, { recursive: true, force: true }); t.skip('needs a local TeX distribution with latexmk'); return }
  try {
    // A stand-in for the managed TinyTeX's tlmgr: it answers the file search and "installs" into a TeX tree of the test, saying what tlmgr says.
    const bin = path.join(root, 'bin')
    const tree = path.join(root, 'texmf')
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, 'tlmgr'), `#!/bin/sh
if [ "$1" = search ]; then echo "miraleafwait:"; echo "	texmf-dist/tex/latex/miraleafwait/miraleafwait.sty"; exit 0; fi
if [ "$1" = install ]; then
  shift
  echo "tlmgr: package repository https://mirror.ctan.org/systems/texlive/tlnet (verified)"
  n=0; for name in "$@"; do n=$((n + 1)); echo "[$n/$#, ??:??/??:??] install: $name [12k]"
    mkdir -p "${tree}/tex/latex/$name"; printf '%s\\n' "\\\\ProvidesPackage{$name}\\\\providecommand\\\\waited{Waited.}" > "${tree}/tex/latex/$name/$name.sty"; done
  echo "running mktexlsr ..."; exit 0
fi
exit 1
`, { mode: 0o755 })
    const tex = { ...found, managed: true, tlmgr: true, binDir: bin, env: { ...found.env, TEXMFHOME: tree } }
    const compiler = createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => tex })
    const source = '\\documentclass{article}\\usepackage{miraleafwait}\\begin{document}\\waited\\end{document}\n'
    const manifest = { main: 'main.tex', engine: 'pdflatex', files: [{ path: 'main.tex', hash: createHash('sha256').update(source).digest('hex') }] }
    await compiler.apply('p', manifest, { 'main.tex': Buffer.from(source) })
    const heard = []
    const { result, installed } = await withMissingPackages(tex, () => compiler.compile('p', { main: 'main.tex' }), { failed: built => built.status === 'failure', logOf: built => built.log, notify: info => heard.push(info) })
    assert.equal(result.status, 'success', result.log.slice(-400))
    assert.deepEqual(installed, ['miraleafwait'])
    assert.deepEqual(heard, [
      { stage: 'find', files: ['miraleafwait.sty'] },
      { stage: 'install', packages: ['miraleafwait'] },
      { stage: 'install', packages: ['miraleafwait'], name: 'miraleafwait', index: 1, total: 1 },
      { stage: 'run' },
    ])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
