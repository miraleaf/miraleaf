// What a project's own text may become on the Visual page and in the editor: text, never HTML (web/src/visual/safe.js, web/src/peers.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import katex from 'katex'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { parseDocument } from '../shared/texdoc.js'
import { algorithmHead, captionHead, katexTrust } from '../web/src/visual/safe.js'
import { tidyPeers } from '../web/src/peers.js'

const payload = '<img src=x onerror=alert(document.domain)>'

test('a float named by the document is printed as text in front of its caption', () => {
  const tex = [
    '\\documentclass{article}',
    `\\renewcommand{\\figurename}{${payload}}`,
    '\\renewcommand{\\tablename}{<svg onload=alert(1)>}',
    '\\begin{document}',
    '\\begin{figure}\\centering\\includegraphics{plot.png}\\caption{Accuracy}\\end{figure}',
    '\\begin{table}\\caption{Results}\\begin{tabular}{c}x\\\\\\end{tabular}\\end{table}',
    '\\end{document}',
  ].join('\n')
  const doc = parseDocument({ 'main.tex': tex }, 'main.tex')
  // The document's names stay what it wrote (the Word export and the PDF use them as text).
  assert.equal(doc.layout.names.figure, payload)
  const figure = doc.blocks.find(block => block.type === 'figure')
  const table = doc.blocks.find(block => block.type === 'table')
  const figureHead = captionHead({ type: 'figure', label: doc.layout.names.figure, number: figure.number, short: false, named: true })
  assert.equal(figureHead, '&lt;img src=x onerror=alert(document.domain)&gt; 1: ')
  assert.doesNotMatch(captionHead({ type: 'table', label: doc.layout.names.table, number: table.number, short: false, named: false }), /</)
  // IEEEtran and LNCS write "Fig. 3." unless the document names its figures itself.
  assert.equal(captionHead({ type: 'figure', label: 'Figure', number: 3, short: true, named: false }), 'Fig. 3. ')
  assert.equal(captionHead({ type: 'figure', label: 'Abb.', number: '2.1', short: false, named: true }), 'Abb. 2.1: ')
  assert.equal(algorithmHead('<b>', true), '<b>Algorithm &lt;b&gt;:</b> ')
  assert.equal(algorithmHead(2, false), '<b>Algorithm 2</b> ')

  // The engine builds those heads with these functions, and no head interpolates a number raw.
  const engine = fs.readFileSync(new URL('../web/src/visual/engine.js', import.meta.url), 'utf8')
  assert.match(engine, /import \{ algorithmHead, captionHead, katexTrust \} from '\.\/safe\.js'/)
  assert.doesNotMatch(engine, /\$\{block\.number\}/)
  assert.doesNotMatch(engine, /trust: context =>/)
})

test('KaTeX runs no HTML extension of the document, only the small capitals of \\textsc', () => {
  const render = tex => katex.renderToString(tex, { throwOnError: false, output: 'html', strict: 'ignore', trust: katexTrust, macros: { '\\textsc': '\\htmlClass{sc}{\\text{#1}}' } })
  assert.match(render('\\textsc{Name}'), /class="enclosing sc"/)
  for (const tex of ['\\htmlClass{vx-modal}{\\text{Session expired}}', '\\htmlId{root}{x}', '\\htmlStyle{position:fixed}{x}', '\\htmlData{x=1}{y}', '\\href{javascript:alert(1)}{x}', '\\includegraphics{https://example.com/x.png}']) {
    const html = render(tex)
    assert.doesNotMatch(html, /vx-modal|id="root"|position:fixed|data-x|href=|<img/, tex)
  }
})

test('a collaborator\'s caret colour and name reach the editor as a colour and a short name', t => {
  const remote = new Awareness(new Y.Doc())
  remote.setLocalState({
    user: { id: 'u-2', name: 'Owner '.repeat(20), color: 'red; position:fixed; inset:0; z-index:99999; background:url(https://example.com/a.png)', colorLight: 'red;position:fixed' },
    cursor: null,
  })
  const local = new Awareness(new Y.Doc())
  t.after(() => { remote.destroy(); local.destroy() })
  const colorOf = id => (id === 'u-2' ? '#2f7d4f' : '#1f6f8b')
  local.on('change', () => tidyPeers(local, colorOf))
  // What y-codemirror's own listener, registered after, reads.
  const seen = []
  local.on('change', () => { for (const [client, state] of local.getStates()) if (client !== local.clientID) seen.push(state.user) })
  applyAwarenessUpdate(local, encodeAwarenessUpdate(remote, [remote.clientID]), 'test')
  assert.deepEqual(seen.at(-1), { id: 'u-2', name: 'Owner '.repeat(20).slice(0, 40), color: '#2f7d4f', colorLight: '#2f7d4f33' })

  // A well-formed colour is kept, and the next update of the same client is tidied again.
  remote.setLocalStateField('user', { id: 'u-2', name: 'Bob', color: '#c27c0e', colorLight: '#c27c0e33' })
  applyAwarenessUpdate(local, encodeAwarenessUpdate(remote, [remote.clientID]), 'test')
  assert.deepEqual(seen.at(-1), { id: 'u-2', name: 'Bob', color: '#c27c0e', colorLight: '#c27c0e33' })
  remote.setLocalStateField('user', { id: 'u-2', name: 'Bob', color: 'url(https://example.com/b.png)' })
  applyAwarenessUpdate(local, encodeAwarenessUpdate(remote, [remote.clientID]), 'test')
  assert.equal(seen.at(-1).color, '#2f7d4f')
  // This tab's own state is left as it is.
  local.setLocalStateField('user', { id: 'u-1', name: 'Me', color: '#1f6f8b' })
  assert.equal(local.getLocalState().user.name, 'Me')
})
