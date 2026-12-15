import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { boot, client } from './helpers.mjs'
import { archiveProjects, importArchive } from '../lib/archive.mjs'

// Archives as editors and repositories export them (lib/archive.mjs): a project inside a folder, several projects in
// one archive, files a project does not hold.

const paper = (title, body = 'Text.') => `\\documentclass{article}\n\\title{${title}}\n\\begin{document}\n\\maketitle\n${body}\n\\end{document}\n`
const text = (path, content) => ({ path, type: 'text', text: content })
const asset = path => ({ path, type: 'image/png', data: Buffer.from([1, 2, 3]) })
const pack = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, typeof content === 'string' ? strToU8(content) : content]))))
const shape = result => result.projects.map(project => [project.name, project.files.map(file => file.path).sort()])

test('where the projects of an archive are', () => {
  // Files at the top: one project, as it stands.
  assert.deepEqual(shape(archiveProjects([text('main.tex', paper('A')), text('sections/intro.tex', 'x'), asset('figures/a.png')])),
    [[null, ['figures/a.png', 'main.tex', 'sections/intro.tex']]])
  // A second \documentclass file below the first (a supplement, a standalone figure) stays in the project.
  assert.deepEqual(shape(archiveProjects([text('main.tex', paper('A')), text('supplement/supp.tex', paper('S'))])),
    [[null, ['main.tex', 'supplement/supp.tex']]])
  // One project inside a folder, inside another: the folders around it go.
  assert.deepEqual(shape(archiveProjects([text('export/My paper/main.tex', paper('A')), asset('export/My paper/figures/a.png')])),
    [[null, ['figures/a.png', 'main.tex']]])
  // Loose files beside the folder are no part of the project.
  const withNotes = archiveProjects([text('My paper/main.tex', paper('A')), text('history.json', '{}')])
  assert.deepEqual(shape(withNotes), [[null, ['main.tex']]])
  assert.deepEqual(withNotes.beside, ['history.json'])
  // Several folders with a \documentclass file each: that many projects.
  const several = archiveProjects([text('Alpha/main.tex', paper('A')), asset('Alpha/a.png'), text('Beta/paper.tex', paper('B')), text('chats.json', '{}')])
  assert.deepEqual(shape(several), [['Alpha', ['a.png', 'main.tex']], ['Beta', ['paper.tex']]])
  assert.deepEqual(several.beside, ['chats.json'])

  // One project that is compiled from above its folders stays whole:
  // a folder of shared sources without a \documentclass file,
  assert.deepEqual(shape(archiveProjects([text('paper/main.tex', paper('A')), text('supp/supp.tex', paper('S')), text('shared/macros.tex', '\\newcommand{\\x}{x}')])),
    [[null, ['paper/main.tex', 'shared/macros.tex', 'supp/supp.tex']]])
  // sources beside the folders,
  assert.deepEqual(shape(archiveProjects([text('paper/main.tex', paper('A')), text('supp/supp.tex', paper('S')), text('refs.bib', '')])),
    [[null, ['paper/main.tex', 'refs.bib', 'supp/supp.tex']]])
  // a repository whose paper sits in a folder next to its figures,
  assert.deepEqual(shape(archiveProjects([text('repo-main/paper/main.tex', paper('A')), asset('repo-main/figures/a.png'), text('repo-main/README.md', 'x')])),
    [[null, ['README.md', 'figures/a.png', 'paper/main.tex']]])
  // and a source that names one of the folders in a path.
  assert.deepEqual(shape(archiveProjects([text('paper/main.tex', paper('A', '\\input{paper/intro}')), text('paper/intro.tex', 'x'), text('supp/supp.tex', paper('S'))])),
    [[null, ['paper/intro.tex', 'paper/main.tex', 'supp/supp.tex']]])
  // No \documentclass anywhere: one project, and the main file is looked for by name.
  assert.deepEqual(shape(archiveProjects([text('a/part.tex', 'x'), text('b/part.tex', 'y')])), [[null, ['a/part.tex', 'b/part.tex']]])
})

test('what an archive leaves out, and what it says about it', async () => {
  const one = await importArchive(pack({
    'Draft/main.tex': paper('A'), 'Draft/refs.bib': '', 'Draft/main.bbl': '\\begin{thebibliography}{1}\\end{thebibliography}',
    // What a TeX run and a file manager leave behind is dropped without a word.
    'Draft/main.aux': '\\relax', 'Draft/main.log': 'x', 'Draft/main.synctex.gz': new Uint8Array([1]), 'Draft/main.fdb_latexmk': 'x', 'Draft/.gitignore': 'x', '__MACOSX/Draft/._main.tex': 'x',
    // Files a project does not hold are left out and named.
    'Draft/notes.docx': new Uint8Array([80, 75]), 'Draft/latexmkrc': '$pdf_mode = 1;', 'Draft/figures/Figure 1: overview.png': new Uint8Array([1]), 'Draft/-scratch.txt': 'x',
  }))
  // The .bbl of an earlier run would be read before the one BibTeX makes from the .bib: it goes too.
  assert.deepEqual(shape(one), [[null, ['main.tex', 'refs.bib']]])
  assert.equal(one.projects[0].main, 'main.tex')
  assert.deepEqual([...one.skipped].sort(), ['Draft/-scratch.txt', 'Draft/figures/Figure 1: overview.png', 'Draft/latexmkrc', 'Draft/notes.docx'])
  // Without a .bib the .bbl is the bibliography.
  assert.deepEqual(shape(await importArchive(pack({ 'main.tex': paper('A'), 'main.bbl': '\\begin{thebibliography}{1}\\end{thebibliography}' }))), [[null, ['main.bbl', 'main.tex']]])
  // A path that leaves the archive still refuses all of it, and so does an archive without a .tex file.
  await assert.rejects(importArchive(pack({ '../escape.tex': 'x', 'main.tex': paper('A') })), error => error.status === 400)
  await assert.rejects(importArchive(pack({ 'notes.txt': 'x' })), error => error.status === 400 && /\.tex/.test(error.message))
  await assert.rejects(importArchive(Buffer.from('not a zip')), error => error.status === 400)
})

test('archive imports require nonempty bytes and at most one project name', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const author = client(app.base)
  await author.register('archive-review@example.com', 'Author')
  const endpoint = '/api/projects/import'
  const headers = { 'content-type': 'application/zip' }
  const zip = pack({ 'main.tex': paper('Sample') })
  const before = (await author.get('/api/projects')).data.map(p => p.id)
  assert.equal((await author.post(endpoint, {}, { 'content-type': 'application/json' })).status, 400)
  assert.equal((await author.post(endpoint, Buffer.alloc(0), headers)).status, 400)
  assert.equal((await author.post(endpoint + '?name=Draft&name=Final', zip, headers)).status, 400)
  assert.deepEqual((await author.get('/api/projects')).data.map(p => p.id), before)

  const imported = await author.post(endpoint, zip, headers)
  assert.equal(imported.status, 201)
  assert.equal(imported.data.projects[0].name, 'Imported project')
})

test('uploading an archive: a wrapped project, several projects, their engines', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    await alice.register('alice-archive@example.com', 'Alice')
    const upload = (name, files) => alice.call('POST', `/api/projects/import?name=${encodeURIComponent(name)}`, pack(files), { 'content-type': 'application/zip' })
    const read = async id => (await alice.get(`/api/projects/${id}`)).data

    const wrapped = await upload('My upload', { 'Tidal draft/main.tex': paper('Tidal', '\\input{sections/intro}'), 'Tidal draft/sections/intro.tex': 'Intro.', 'Tidal draft/notes.docx': new Uint8Array([80, 75]) })
    assert.equal(wrapped.status, 201, JSON.stringify(wrapped.data))
    assert.deepEqual(wrapped.data.projects, [{ id: wrapped.data.id, name: 'My upload' }])
    assert.deepEqual(wrapped.data.skipped, ['Tidal draft/notes.docx'])
    assert.equal(wrapped.data.skippedCount, 1)
    const project = await read(wrapped.data.id)
    assert.equal(project.main, 'main.tex')
    assert.deepEqual(project.files.map(file => file.path).sort(), ['main.tex', 'sections/intro.tex'])

    const all = await upload('everything', {
      'Tidal draft/main.tex': paper('Tidal'), 'Tidal draft/refs.bib': '',
      '潮汐混合/main.tex': '\\documentclass{ctexart}\n\\begin{document}\n你好\n\\end{document}\n',
      'Benchmark note/note.tex': '% !TEX program = lualatex\n' + paper('Note'),
      'conversations.json': '{}',
    })
    assert.equal(all.status, 201, JSON.stringify(all.data))
    assert.deepEqual(all.data.projects.map(item => item.name), ['Tidal draft', '潮汐混合', 'Benchmark note'])
    assert.equal(all.data.id, all.data.projects[0].id)
    assert.deepEqual(all.data.skipped, ['conversations.json'])
    assert.deepEqual(all.data.refused, [])
    const made = await Promise.all(all.data.projects.map(item => read(item.id)))
    assert.deepEqual(made.map(item => [item.name, item.main, item.engine]), [['Tidal draft', 'main.tex', 'pdflatex'], ['潮汐混合', 'main.tex', 'xelatex'], ['Benchmark note', 'note.tex', 'lualatex']])
    assert.deepEqual(made[0].files.map(file => file.path).sort(), ['main.tex', 'refs.bib'])
    // Every one of them is on the list.
    const listed = (await alice.get('/api/projects')).data.map(item => item.name)
    for (const name of ['My upload', 'Tidal draft', '潮汐混合', 'Benchmark note']) assert.ok(listed.includes(name), name)
  } finally { await app.stop() }
})
