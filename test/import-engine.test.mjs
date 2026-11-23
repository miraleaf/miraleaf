import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { boot, client } from './helpers.mjs'

test('an uploaded project starts on the engine its source needs', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    await alice.register('alice-engine@example.com', 'Alice')
    const upload = async (name, files) => {
      const zip = Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]))))
      const made = await alice.call('POST', `/api/projects/import?name=${name}`, zip, { 'content-type': 'application/zip' })
      assert.equal(made.status, 201, JSON.stringify(made.data))
      return (await alice.get(`/api/projects/${made.data.id}`)).data.engine
    }
    // ctex only runs under XeLaTeX (or LuaLaTeX): compiling a Chinese paper with pdfLaTeX fails before the first page.
    assert.equal(await upload('zh', { 'main.tex': '\\documentclass{ctexart}\n\\begin{document}\n你好\n\\end{document}\n' }), 'xelatex')
    assert.equal(await upload('magic', { 'paper.tex': '% !TEX program = lualatex\n\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n' }), 'lualatex')
    assert.equal(await upload('plain', { 'main.tex': '\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n', 'refs.bib': '' }), 'pdflatex')
  } finally { await app.stop() }
})
