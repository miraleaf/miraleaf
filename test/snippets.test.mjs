import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { boot, client } from './helpers.mjs'
import { fragmentError, snippetPreamble, snippetSource } from '../shared/snippet-tex.js'

const hasTex = spawnSync('pdflatex', ['--version']).status === 0

test('the fragment document survives a preamble written for another class', () => {
  const preamble = snippetPreamble('\\documentclass{article}\n\\usepackage{nips15submit_e,tikz}\n\\usepackage{subcaption}\n\\nipsfinalcopy\n\\title{T}\n\\newcommand{\\x}{y}\n\\begin{document}body')
  assert.match(preamble, /\\usepackage\{tikz\}/)
  assert.match(preamble, /\\usepackage\{subcaption\}/)      // sub-figures inside a fragment need it
  assert.doesNotMatch(preamble, /nips15submit_e|\\title|documentclass/)
  const source = snippetSource({ preamble, tex: '\\x', width: 200, font: 'times' })
  assert.match(source, /\\begin\{minipage\}\{200pt\}/)
  assert.match(source, /\\IfFileExists\{newtxtext\.sty\}/)   // falls back to PSNFSS when newtx is not installed
  // Errors before the fragment are stepped over; an error in the fragment is the fragment's.
  assert.equal(fragmentError('! Undefined control sequence.\nl.4 \\nipsfinalcopy\nMIRALEAF-FRAGMENT-BEGINS\n[1]'), null)
  assert.match(fragmentError('! Undefined control sequence.\nl.4 \\nipsfinalcopy\nMIRALEAF-FRAGMENT-BEGINS\n! Undefined control sequence.\nl.9 \\nosuchthing\n'), /nosuchthing/)
})

test('a Unicode font setup does not prevent a pdfLaTeX figure preview', () => {
  const preamble = snippetPreamble(String.raw`\documentclass{article}
\usepackage{fontspec,tikz}
\usepackage[math-style=ISO]{unicode-math}
\defaultfontfeatures{Ligatures=TeX}
\setmainfont[Extension=.otf]{Example}
\setsansfont{Example Sans}[Scale=0.9]
\setmonofont{Example Mono}
\setmathfont{Example Math}
\definecolor{ink}{HTML}{333333}
\begin{document}`)
  assert.equal(preamble.replace(/\n+/g, '\n'), '\\usepackage{tikz}\n\\definecolor{ink}{HTML}{333333}')
})

test('the server renders single fragments, sandboxed and cached, and only for project members', { skip: !hasTex && 'needs pdflatex' }, async () => {
  const app = await boot({ MIRALEAF_SNIPPETS_PER_USER: '5' })
  try {
    const alice = client(app.base)
    const mallory = client(app.base)
    await alice.register('alice@example.com', 'Alice')
    await mallory.register('mallory@example.com', 'Mallory')
    assert.equal((await alice.get('/api/config')).data.snippets, true)
    const projectId = (await alice.post('/api/projects', { name: 'Fragments', template: 'paper' })).data.id
    const render = (user, tex, extra = {}) => user.post(`/api/projects/${projectId}/snippets`, { tex, width: 300, font: 'cm', ...extra })

    // A TikZ picture and a plot — what the browser cannot draw faithfully — come back as PDFs.
    const picture = await render(alice, '\\begin{tikzpicture}\\draw (0,0) circle (1); \\draw (0,0) arc (0:90:1);\\end{tikzpicture}')
    assert.equal(picture.status, 200)
    assert.equal(picture.data.ok, true, JSON.stringify(picture.data))
    const pdf = await alice.get(`/api/projects/${projectId}/snippets/${picture.data.id}.pdf`)
    assert.equal(pdf.status, 200)
    assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF')
    assert.match(pdf.headers.get('cache-control'), /immutable/)

    // The same fragment again is the cached file: no second TeX run, no charge against the user's budget.
    const again = await render(alice, '\\begin{tikzpicture}\\draw (0,0) circle (1); \\draw (0,0) arc (0:90:1);\\end{tikzpicture}')
    assert.equal(again.data.id, picture.data.id)

    // Not a member: no render, no file.
    assert.equal((await render(mallory, 'x')).status, 404)
    assert.equal((await mallory.get(`/api/projects/${projectId}/snippets/${picture.data.id}.pdf`)).status, 404)

    // TeX's sandbox: no shell, no reading outside the job, no writing over the project's mirrored files.
    const marker = path.join(app.dataDir, 'pwned')
    const shell = await render(alice, `\\immediate\\write18{touch ${marker}}ok`)
    assert.equal(fs.existsSync(marker), false)
    assert.equal(shell.status, 200)
    const secret = await render(alice, '\\input{/etc/hosts}')
    assert.equal(secret.data.ok, false)
    const up = await render(alice, '\\input{../../../miraleaf.sqlite}')
    assert.equal(up.data.ok, false)

    // A broken fragment reports TeX's error instead of a picture.
    // (This is the fifth new render: the budget of 5 per window is now used up.)
    const broken = await render(alice, '\\begin{tikzpicture}\\nosuchcommand\\end{tikzpicture}')
    assert.equal(broken.data.ok, false)
    assert.match(broken.data.error, /Undefined control sequence/)
    const limited = await render(alice, '\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}')
    assert.equal(limited.status, 429)
    // …while cached results stay free.
    assert.equal((await render(alice, '\\begin{tikzpicture}\\draw (0,0) circle (1); \\draw (0,0) arc (0:90:1);\\end{tikzpicture}')).data.ok, true)

    assert.equal((await render(alice, 'x'.repeat(70_000))).status, 400)
  } finally { await app.stop() }
})

test('fragment rendering can be switched off', async () => {
  const app = await boot({ MIRALEAF_SNIPPETS: 'off' })
  try {
    const alice = client(app.base)
    await alice.register('alice@example.com', 'Alice')
    assert.equal((await alice.get('/api/config')).data.snippets, false)
    const projectId = (await alice.post('/api/projects', { name: 'Off' })).data.id
    assert.equal((await alice.post(`/api/projects/${projectId}/snippets`, { tex: 'x', width: 300 })).status, 501)
  } finally { await app.stop() }
})
