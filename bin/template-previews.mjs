#!/usr/bin/env node
// Page images of the templates, for the gallery of the project list: each template compiled with the local TeX
// (latexmk with the engine of its manifest) and the pages its manifest names in `preview` (the first three when it
// names none) written to templates/<key>/preview/<page>.webp, which a project made from the template does not get.
// Needs latexmk, pdftoppm (poppler) and cwebp. Run it again after changing a template.
//
//   node bin/template-previews.mjs                 every template
//   node bin/template-previews.mjs resume cumcm    only these
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { listTemplates, loadTemplate, PREVIEW_DIR } from '../lib/templates.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const templatesDir = path.join(here, '..', 'templates')
// Twice the width the gallery shows a page at (web/src/pages/templates.css), for sharp pages on high-density screens.
const WIDTH = 600
const QUALITY = 78

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...options })
  if (result.error) throw new Error(`${command}: ${result.error.message}`)
  return result
}
for (const tool of ['latexmk', 'pdftoppm', 'cwebp']) {
  if (run('which', [tool]).status !== 0) { console.error(`${tool} is not on the PATH`); process.exit(1) }
}

const only = process.argv.slice(2)
const templates = listTemplates().filter(template => !only.length || only.includes(template.key))
for (const key of only) if (!templates.some(template => template.key === key)) { console.error(`no template ${key}`); process.exit(1) }

for (const template of templates) {
  const target = path.join(templatesDir, template.key, PREVIEW_DIR)
  // The pages the manifest names (the listing's `preview` says which have an image already).
  const wanted = JSON.parse(fs.readFileSync(path.join(templatesDir, template.key, 'template.json'), 'utf8')).preview ?? [1, 2, 3]
  if (!wanted.length) { fs.rmSync(target, { recursive: true, force: true }); continue }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `miraleaf-preview-${template.key}-`))
  try {
    for (const file of loadTemplate(template.key).files) {
      fs.mkdirSync(path.dirname(path.join(dir, file.path)), { recursive: true })
      fs.writeFileSync(path.join(dir, file.path), file.type === 'text' ? file.text : file.data)
    }
    const flag = { xelatex: '-pdfxe', lualatex: '-pdflua' }[template.engine] ?? '-pdf'
    const built = run('latexmk', ['-norc', flag, '-interaction=nonstopmode', '-halt-on-error', '-outdir=out', 'main.tex'], { cwd: dir })
    const pdf = path.join(dir, 'out', 'main.pdf')
    if (built.status !== 0 || !fs.existsSync(pdf)) throw new Error(`${template.key} did not compile:\n${built.stdout.split('\n').filter(line => line.startsWith('!')).slice(0, 5).join('\n')}`)
    const count = Number(run('pdfinfo', [pdf]).stdout.match(/^Pages:\s+(\d+)/m)?.[1] ?? 0)
    const pages = wanted.filter(page => page >= 1 && page <= count)
    fs.rmSync(target, { recursive: true, force: true })
    fs.mkdirSync(target, { recursive: true })
    let bytes = 0
    for (const page of pages) {
      const png = path.join(dir, `page-${page}`)
      const drawn = run('pdftoppm', ['-png', '-singlefile', '-f', String(page), '-l', String(page), '-scale-to-x', String(WIDTH), '-scale-to-y', '-1', pdf, png])
      if (drawn.status !== 0) throw new Error(`pdftoppm ${template.key} page ${page}: ${drawn.stderr}`)
      const out = path.join(target, `${page}.webp`)
      const encoded = run('cwebp', ['-quiet', '-q', String(QUALITY), '-m', '6', '-metadata', 'none', `${png}.png`, '-o', out])
      if (encoded.status !== 0) throw new Error(`cwebp ${template.key} page ${page}: ${encoded.stderr}`)
      bytes += fs.statSync(out).size
    }
    console.log(`${template.key}: pages ${pages.join(', ')} of ${count}, ${Math.round(bytes / 1024)} KB`)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
