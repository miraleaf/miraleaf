#!/usr/bin/env node
// The icons of the web and desktop client (lucide) as template images of the iOS app's asset catalog,
// so a panel wears the same icon on every device:   node ios/build-icons.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const icons = path.join(here, '../node_modules/lucide-react/dist/esm/icons')
const assets = path.join(here, 'Miraleaf/Assets.xcassets/Icons')
// name in the app ← lucide's file
const wanted = {
  agent: 'bot', review: 'git-pull-request-arrow', comments: 'message-square-text', refs: 'book-marked', graph: 'network', reviewer: 'graduation-cap',
  submit: 'send', history: 'history', share: 'users', outline: 'list-tree', projects: 'files', library: 'library', account: 'circle-user-round',
  visual: 'eye', source: 'code-xml', pdf: 'file-text', zoom: 'maximize-2', wrench: 'wrench',
}
fs.mkdirSync(assets, { recursive: true })
fs.writeFileSync(path.join(assets, 'Contents.json'), JSON.stringify({ info: { author: 'xcode', version: 1 }, properties: { 'provides-namespace': true } }, null, 2))
for (const [name, file] of Object.entries(wanted)) {
  const { __iconNode: nodes } = await import(pathToFileURL(path.join(icons, `${file}.js`)).href)
  const body = nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([key]) => key !== 'key').map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('')
  const dir = path.join(assets, `${name}.imageset`)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${body}</svg>\n`)
  fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({ images: [{ filename: `${name}.svg`, idiom: 'universal' }], info: { author: 'xcode', version: 1 }, properties: { 'preserves-vector-representation': true, 'template-rendering-intent': 'template' } }, null, 2))
}
console.log(`${Object.keys(wanted).length} icons written to ios/Miraleaf/Assets.xcassets/Icons`)
