import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { boot, client } from './helpers.mjs'
import { createLibrary } from '../lib/library.mjs'
import { createBibliography } from '../lib/bibliography.mjs'
import { appendBib, bibEntries, bibSpans, citedKeys, replaceBibEntry } from '../lib/bibfile.mjs'

/**
 * A project's bibliography and the library: the target read from the paper,
 * what its .bib holds, items imported as entries in the target's conventions,
 * and a preprint replaced by its published version. The lookups answer from
 * test/fixtures/published (see published.test.mjs).
 */
const fixture = name => fs.readFileSync(new URL(`./fixtures/published/${name}`, import.meta.url), 'utf8')
const upload = (user, projectId, path, text) => user.post(`/api/projects/${projectId}/files?path=${encodeURIComponent(path)}`, Buffer.from(text))
const fileText = async (user, projectId, path) => {
  const { data: project } = await user.get(`/api/projects/${projectId}`)
  return (await user.get(`/api/projects/${projectId}/files/${project.files.find(file => file.path === path).id}/raw`)).data.toString()
}

const ATTENTION = { kind: 'paper', title: 'Attention Is All You Need', authors: ['Ashish Vaswani', 'Noam Shazeer', 'Łukasz Kaiser'], date: '2017-06-12', url: 'https://arxiv.org/abs/1706.03762', ids: { arxiv: '1706.03762' } }
const BERT = { kind: 'paper', title: 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding', authors: ['Jacob Devlin', 'Ming-Wei Chang'], date: '2018-10-11', ids: { arxiv: '1810.04805' } }
const RESNET = { kind: 'paper', type: 'conference', title: 'Deep Residual Learning for Image Recognition', authors: ['Kaiming He', 'Xiangyu Zhang', 'Shaoqing Ren', 'Jian Sun'], date: '2016-06', venue: '2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)', pages: '770-778', ids: { doi: '10.1109/cvpr.2016.90' } }
const BOOK = { kind: 'paper', type: 'book', title: 'Pattern Recognition and Machine Learning', authors: ['Christopher M. Bishop'], date: '2006', publisher: 'Springer', place: 'New York', edition: '1st ed.', ids: { isbn: '9780387310732' } }
const MAE = { kind: 'paper', title: 'Masked Autoencoders Are Scalable Vision Learners', authors: ['Kaiming He', 'Xinlei Chen'], date: '2021-11-11', ids: { arxiv: '2111.06377' } }

test('.bib text: entries, spans, citations, the two edits', () => {
  const text = `% a comment\n@string{nips = "Advances in Neural Information Processing Systems"}\n\n@inproceedings{DBLP:conf/nips/VaswaniSPUJGKP17,\n  title = {Attention is All you Need},\n  author = {Vaswani, Ashish},\n  booktitle = nips,\n  year = 2017\n}\n\n% @article{old2001, title = {Commented out}}\n@article(paren2020, title = {In {P}arentheses}, journal = {J}, year = 2020)\n\n@misc{kingma2014adam,\n  title = {Adam: A Method for Stochastic Optimization},\n  eprint = {1412.6980}\n}\n`
  assert.deepEqual(bibSpans(text).map(span => [span.type, span.key]), [['inproceedings', 'DBLP:conf/nips/VaswaniSPUJGKP17'], ['article', 'paren2020'], ['misc', 'kingma2014adam']])
  assert.deepEqual(bibEntries(text, 'refs.bib').map(entry => [entry.key, entry.arxiv, entry.title]), [['DBLP:conf/nips/VaswaniSPUJGKP17', null, 'attentionisallyouneed'], ['paren2020', null, 'inparentheses'], ['kingma2014adam', '1412.6980', 'adamamethodforstochasticoptimization']])
  const replaced = replaceBibEntry(text, 'paren2020', '@article{paren2020,\n  title = {New}\n}')
  assert.match(replaced, /% @article\{old2001[^\n]*\n@article\{paren2020,\n {2}title = \{New\}\n\}\n\n@misc\{kingma2014adam,/)
  assert.equal(replaceBibEntry(text, 'absent', 'x'), null)
  assert.equal(appendBib('', '@misc{a,\n}'), '@misc{a,\n}\n')
  assert.equal(appendBib('@misc{a,\n}', '@misc{b,\n}\n'), '@misc{a,\n}\n\n@misc{b,\n}\n')
  const { counts, all } = citedKeys('As shown~\\cite{a,b} and \\citep[p.~3]{a}; \\textcite[see][42]{c}.\n% \\cite{commented}\n\\nocite{*}')
  assert.deepEqual([[...counts], all], [[['a', 2], ['b', 1], ['c', 1]], true])
})

test('a project\'s bibliography: target, entries, import from the library', { timeout: 60_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const alice = client(app.base)
  await alice.register('alice-bib@example.com', 'Alice')
  const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Masked pretraining', template: 'paper' })
  const { data: { personal } } = await alice.get('/api/library')
  const save = async item => (await alice.post(`/api/library/collections/${personal}/items`, item)).data.item

  await t.test('what the paper says about itself', async () => {
    const { data: bib } = await alice.get(`/api/projects/${projectId}/bibliography`)
    assert.deepEqual({ target: bib.target, detected: bib.detected, chosen: bib.chosen, venue: bib.venue, bst: bib.bst, own: bib.own, linked: bib.linked, files: bib.files }, { target: 'plain', detected: 'plain', chosen: null, venue: 'official', bst: 'plain', own: 'refs.bib', linked: true, files: ['refs.bib'] })
    const mae = bib.entries.find(entry => entry.key === 'he2022mae')
    // Cited twice; the template's entry has no pages.
    assert.deepEqual({ title: mae.title, year: mae.year, venue: mae.venue, cited: mae.cited, weak: mae.weak, preprint: mae.preprint, authorCount: mae.authorCount }, { title: 'Masked Autoencoders Are Scalable Vision Learners', year: '2022', venue: 'CVPR 2022', cited: 2, weak: ['pages'], preprint: false, authorCount: 6 })
    assert.deepEqual(bib.undefined, [])
    // A key the paper cites and no .bib defines.
    await upload(alice, projectId, 'sections/extra.tex', 'As in~\\cite{nowhere2020,he2022mae}.\n')
    assert.deepEqual((await alice.get(`/api/projects/${projectId}/bibliography`)).data.undefined, [{ key: 'nowhere2020', count: 1 }])
  })

  await t.test('items become entries; what is already there is not added twice', async () => {
    const [resnet, book, attention] = [await save(RESNET), await save(BOOK), await save(ATTENTION)]
    const { data: first } = await alice.post(`/api/projects/${projectId}/bibliography/import`, { itemIds: [resnet.id, book.id, attention.id], lookup: false })
    assert.deepEqual(first.results.map(result => [result.key, result.status, result.file]), [['he2016deep', 'added', 'refs.bib'], ['bishop2006pattern', 'added', 'refs.bib'], ['vaswani2017attention', 'added', 'refs.bib']])
    assert.equal(first.results[2].preprint, true)
    const refs = await fileText(alice, projectId, 'refs.bib')
    assert.match(refs, /year {6}= \{2021\}\n\}\n\n@inproceedings\{he2016deep,\n {2}title {5}= \{Deep Residual Learning for Image Recognition\},\n {2}author {4}= \{Kaiming He and Xiangyu Zhang and Shaoqing Ren and Jian Sun\},\n {2}booktitle = \{Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition \(CVPR\)\},\n {2}year {6}= \{2016\},\n {2}pages {5}= \{770--778\},\n {2}doi {7}= \{10\.1109\/cvpr\.2016\.90\}\n\}\n\n@book\{bishop2006pattern,/)
    assert.match(refs, /@book\{bishop2006pattern,[\s\S]*edition {3}= \{First\},[\s\S]*@article\{vaswani2017attention,[\s\S]*author {2}= \{Ashish Vaswani and Noam Shazeer and \{\\L\}ukasz Kaiser\},\n {2}journal = \{arXiv preprint arXiv:1706\.03762\},\n {2}year {4}= \{2017\}\n\}\n$/)
    // Again, and a paper the template's own .bib already cites under another key (matched by title).
    const mae = await save(MAE)
    const { data: again } = await alice.post(`/api/projects/${projectId}/bibliography/import`, { itemIds: [resnet.id, mae.id], lookup: false })
    assert.deepEqual(again.results.map(result => [result.key, result.status]), [['he2016deep', 'existing'], ['he2022mae', 'existing']])
    assert.equal(await fileText(alice, projectId, 'refs.bib'), refs)
    const { data: bib } = await alice.get(`/api/projects/${projectId}/bibliography`)
    assert.deepEqual(bib.entries.map(entry => entry.key), ['he2022mae', 'caron2021dino', 'snell2017prototypical', 'he2016deep', 'bishop2006pattern', 'vaswani2017attention'].filter(key => bib.entries.some(entry => entry.key === key)))
    // Where each entry starts in its file, so that a click can go there.
    assert.deepEqual(bib.entries.slice(0, 2).map(entry => entry.line), [1, 8])
    assert.deepEqual(bib.entries.find(entry => entry.key === 'vaswani2017attention'), { key: 'vaswani2017attention', file: 'refs.bib', line: bib.entries.find(entry => entry.key === 'vaswani2017attention').line, type: 'article', title: 'Attention Is All You Need', authors: ['Ashish Vaswani', 'Noam Shazeer', 'Łukasz Kaiser'], authorCount: 3, year: '2017', venue: 'arXiv preprint arXiv:1706.03762', cited: 0, preprint: true, missing: [], weak: [], doi: null, arxiv: '1706.03762', titleKey: 'attentionisallyouneed' })
  })

  await t.test('the target: chosen by hand, or read from the kit the paper loads', async () => {
    const { data: chosen } = await alice.call('PUT', `/api/projects/${projectId}/bibliography/settings`, { target: 'ieee' })
    assert.deepEqual([chosen.target, chosen.detected, chosen.chosen, chosen.venue], ['ieee', 'plain', 'ieee', 'abbr'])
    // An entry the IEEE way: abbreviated venue; pages are a must there, and the template's entry has none.
    assert.deepEqual(chosen.entries.find(entry => entry.key === 'he2022mae').missing, ['pages'])
    const tpami = (await alice.post(`/api/library/collections/${personal}/items`, { kind: 'paper', type: 'article', title: 'Faster R-CNN: Towards Real-Time Object Detection with Region Proposal Networks', authors: ['Shaoqing Ren', 'Kaiming He'], date: '2017-06', venue: 'IEEE Transactions on Pattern Analysis and Machine Intelligence', volume: '39', issue: '6', pages: '1137-1149', ids: { doi: '10.1109/TPAMI.2016.2577031' } })).data.item
    const { data: imported } = await alice.post(`/api/projects/${projectId}/bibliography/import`, { itemIds: [tpami.id], lookup: false })
    assert.equal(imported.results[0].entry, '@article{ren2017faster,\n  title   = {Faster {R-CNN}: Towards Real-Time Object Detection with Region Proposal Networks},\n  author  = {Shaoqing Ren and Kaiming He},\n  journal = {IEEE Trans. Pattern Anal. Mach. Intell.},\n  year    = {2017},\n  month   = jun,\n  volume  = {39},\n  number  = {6},\n  pages   = {1137--1149},\n  doi     = {10.1109/tpami.2016.2577031}\n}')
    // Back to what the paper says; then the paper changes its kit.
    await alice.call('PUT', `/api/projects/${projectId}/bibliography/settings`, { target: null, venue: 'short' })
    const main = await fileText(alice, projectId, 'main.tex')
    await upload(alice, projectId, 'main.tex', main.replace('\\usepackage{graphicx}', '\\usepackage{graphicx}\n\\usepackage[final]{neurips_2026}').replace('\\bibliographystyle{plain}', '\\bibliographystyle{plainnat}'))
    const { data: detected } = await alice.get(`/api/projects/${projectId}/bibliography`)
    assert.deepEqual([detected.target, detected.detected, detected.chosen, detected.venue, detected.venueChosen, detected.bst], ['neurips', 'neurips', null, 'short', 'short', 'plainnat'])
    assert.equal((await alice.call('PUT', `/api/projects/${projectId}/bibliography/settings`, { target: 'nonsense' })).status, 400)
    assert.equal((await alice.call('PUT', `/api/projects/${projectId}/bibliography/settings`, { file: 'missing.bib' })).status, 404)
    await alice.call('PUT', `/api/projects/${projectId}/bibliography/settings`, { venue: null })
  })

  await t.test('an agent cites to the page, with entries in the project\'s target', async () => {
    const { data: { token } } = await alice.post('/api/tokens', { name: 'agent', projectId, scope: 'agent' })
    const call = async (tool, body) => { const response = await fetch(`${app.base}/api/sdk/projects/${projectId}/tools/${tool}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, data: await response.json() } }
    const items = (await alice.get(`/api/library/collections/${personal}/items`)).data
    const book = items.find(item => item.citeKey === 'bishop2006pattern')
    // A book, to the page: the entry is already in refs.bib, the citation carries the pages.
    const cited = (await call('cite', { item_ids: [book.id], path: 'sections/method.tex', after: 'An image is split into $N$ patches', pages: '33-35' })).data
    assert.deepEqual([cited.command, cited.target, cited.citations[0].status], ['\\cite[pp.~33--35]{bishop2006pattern}', 'neurips', 'in the bibliography'])
    assert.match(cited.diff, /^\+An image is split into \$N\$ patches~\\cite\[pp\.~33--35\]\{bishop2006pattern\}/m)
    // A page belongs to one source.
    assert.equal((await call('cite', { item_ids: [book.id, items.find(item => item.citeKey === 'he2016deep').id], pages: '3' })).status, 400)
    // A new entry is proposed the way the target writes it: a preprint for NeurIPS, and the answer says it is one.
    const draft = await save({ kind: 'paper', title: 'World Models at Scale', authors: ['Ada Example'], date: '2026-03-01', ids: { arxiv: '2603.01234' } })
    const proposed = (await call('cite', { item_ids: [draft.id] })).data
    assert.match(proposed.diff, /^\+@article\{example2026world,\n\+ {2}title {3}= \{World Models at Scale\},\n\+ {2}author {2}= \{Ada Example\},\n\+ {2}journal = \{arXiv preprint arXiv:2603\.01234\},/m)
    assert.match(proposed.note, /Cited as a preprint: example2026world\. If published since, library_published finds the version to cite\./)
  })

  await t.test('who may: a viewer reads the bibliography and imports nothing; a project without a .bib gets one', async () => {
    const bob = client(app.base)
    await bob.register('bob-bib@example.com', 'Bob')
    const { data: invite } = await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' })
    await bob.post(`/api/invites/${invite.token}/accept`)
    assert.equal((await bob.get(`/api/projects/${projectId}/bibliography`)).status, 200)
    const { data: { personal: bobs } } = await bob.get('/api/library')
    const own = (await bob.post(`/api/library/collections/${bobs}/items`, RESNET)).data.item
    assert.equal((await bob.post(`/api/projects/${projectId}/bibliography/import`, { itemIds: [own.id], lookup: false })).status, 403)
    assert.equal((await bob.call('PUT', `/api/projects/${projectId}/bibliography/settings`, { target: 'acl' })).status, 403)
    // Someone else's library item is not one's to import.
    const { data: { id: blank } } = await alice.post('/api/projects', { name: 'Blank', template: 'blank' })
    assert.equal((await alice.post(`/api/projects/${blank}/bibliography/import`, { itemIds: [own.id], lookup: false })).status, 404)
    const mine = (await alice.get(`/api/library/collections/${personal}/items`)).data.find(item => item.citeKey === 'bishop2006pattern')
    const { data: made } = await alice.post(`/api/projects/${blank}/bibliography/import`, { itemIds: [mine.id], lookup: false })
    assert.deepEqual([made.file, made.created, made.results[0].status], ['references.bib', 'references.bib', 'added'])
    const { data: bib } = await alice.get(`/api/projects/${blank}/bibliography`)
    // The file exists, but the paper does not read it yet.
    assert.deepEqual([bib.own, bib.linked, bib.entries.length], ['references.bib', false, 1])
  })

  await t.test('a preprint is looked up, imported as published, and the library item follows', async () => {
    const calls = []
    const fetch = async address => {
      const url = String(address)
      calls.push(url)
      if (/api\.openalex\.org\/works\/doi:10\.48550\/arXiv\.1706\.03762/.test(url)) return new Response(fixture('openalex-1706.03762.json'))
      if (/3f5ee243547dee91fbd053c1c4a845aa-Bibtex\.bib$/.test(url)) return new Response(fixture('neurips-2017-attention.bib'))
      if (/api\.crossref\.org\/works\?query\.title=BERT/.test(url)) return new Response(fixture('crossref-search-bert.json'))
      if (/aclanthology\.org\/N19-1423\.bib$/.test(url)) return new Response(fixture('acl-N19-1423.bib'))
      if (/sparql\.dblp\.org/.test(url)) return Response.json({ results: { bindings: [] } })
      if (/openreview\.net/.test(url)) return Response.json({ notes: [] })
      return new Response('not found', { status: 404 })
    }
    const library = createLibrary(app.sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { fetch, projects: app.projects, lookupGap: 0 })
    const bibliography = createBibliography({ sql: app.sql, docs: app.docs, projects: app.projects, library, bus: app.bus })
    const user = app.sql.get('SELECT * FROM users WHERE email=?', 'alice-bib@example.com')
    const { data: { id: fresh } } = await alice.post('/api/projects', { name: 'ACL paper', template: 'paper' })
    await upload(alice, fresh, 'main.tex', (await fileText(alice, fresh, 'main.tex')).replace('\\usepackage{graphicx}', '\\usepackage{graphicx}\n\\usepackage[review]{acl}').replace('\\bibliographystyle{plain}', '\\bibliographystyle{acl_natbib}'))
    const items = (await alice.get(`/api/library/collections/${personal}/items`)).data
    const attention = items.find(item => item.citeKey === 'vaswani2017attention')
    const bert = await save(BERT)
    const draft = await save({ kind: 'paper', title: 'An Unpublished Study of Nothing in Particular', authors: ['Ada Example'], date: '2026-05-02', ids: { arxiv: '2605.01234' } })

    const imported = await bibliography.importItems(user, fresh, { itemIds: [attention.id, bert.id, draft.id] })
    assert.equal(imported.target, 'acl')
    assert.deepEqual(imported.results.map(result => [result.key, result.status, result.published, result.via, result.preprint]), [['vaswani2017attention', 'added', true, 'neurips', false], ['devlin2018bert', 'added', true, 'acl', false], ['example2026unpublished', 'added', false, null, true]])
    // BERT's identity is now its DOI: the PDF a desktop keeps under the arXiv id is told to follow.
    assert.deepEqual([imported.results[1].previousKey, imported.results[1].itemKey], ['arxiv:1810.04805', 'doi:10.18653/v1/n19-1423'])
    const refs = await fileText(alice, fresh, 'refs.bib')
    assert.match(refs, /@inproceedings\{vaswani2017attention,\n {2}title {5}= \{Attention Is All You Need\},\n {2}author {4}= \{Ashish Vaswani and Noam Shazeer and \{\\L\}ukasz Kaiser\},\n {2}booktitle = \{Advances in Neural Information Processing Systems\},\n {2}year {6}= \{2017\},\n {2}volume {4}= \{30\},\n {2}pages {5}= \{5998--6008\},\n {2}publisher = \{Curran Associates, Inc\.\},\n {2}url {7}= \{https:\/\/proceedings\.neurips\.cc\/paper_files\/paper\/2017\/hash\/3f5ee243547dee91fbd053c1c4a845aa-Abstract\.html\}\n\}/)
    // No editors, for any target: seven names a reader never looks up.
    assert.doesNotMatch(refs, /editor/)
    assert.match(refs, /@inproceedings\{devlin2018bert,[\s\S]*month {5}= jun,\n {2}pages {5}= \{4171--4186\},\n {2}publisher = \{Association for Computational Linguistics\},\n {2}address {3}= \{Minneapolis, Minnesota\},\n {2}doi {7}= \{10\.18653\/v1\/n19-1423\},\n {2}url {7}= \{https:\/\/aclanthology\.org\/N19-1423\/\}\n\}/)
    // The one nobody published is cited as ACL's sample .bib cites arXiv.
    assert.match(refs, /@misc\{example2026unpublished,[\s\S]*journal = \{Computing Research Repository\},\n {2}volume {2}= \{arXiv:2605\.01234\}/)
    // The library items are the published papers now: venue, year, pages — with their keys, their arXiv ids and their titles as saved.
    const after = (await alice.get(`/api/library/items/${attention.id}`)).data
    assert.deepEqual({ type: after.type, venue: after.venue, date: after.date, volume: after.volume, pages: after.pages, citeKey: after.citeKey, title: after.title, arxiv: after.ids.arxiv, source: after.published.source },
      { type: 'conference', venue: 'Advances in Neural Information Processing Systems', date: '2017', volume: '30', pages: '5998-6008', citeKey: 'vaswani2017attention', title: 'Attention Is All You Need', arxiv: '1706.03762', source: 'neurips' })
    // Looked up once: importing into another project asks nobody.
    const asked = calls.length
    const { data: { id: other } } = await alice.post('/api/projects', { name: 'Another', template: 'paper' })
    const second = await bibliography.importItems(user, other, { itemIds: [attention.id] })
    assert.deepEqual([second.results[0].status, second.results[0].preprint, second.results[0].looked], ['added', false, undefined])
    assert.equal(calls.length, asked)

    // An entry already in a .bib as a preprint: looked up, shown, then replaced in place with its key kept.
    const stale = '@article{vaswani2017,\n  title={Attention Is All You Need},\n  author={Vaswani, Ashish and Shazeer, Noam},\n  journal={arXiv preprint arXiv:1706.03762},\n  year={2017}\n}\n'
    await upload(alice, other, 'refs.bib', `${stale}\n@misc{keep2020,\n  title = {Kept As It Is}\n}\n`)
    const shown = await bibliography.checkEntry(user, other, 'vaswani2017')
    assert.deepEqual([shown.found, shown.changed, shown.applied, shown.via, shown.venue], [true, true, false, 'neurips', 'NeurIPS 2017'])
    assert.equal(shown.current, stale.trim())
    assert.equal(await fileText(alice, other, 'refs.bib'), `${stale}\n@misc{keep2020,\n  title = {Kept As It Is}\n}\n`)
    const applied = await bibliography.checkEntry(user, other, 'vaswani2017', { apply: true })
    assert.equal(applied.applied, true)
    assert.equal(await fileText(alice, other, 'refs.bib'), '@inproceedings{vaswani2017,\n  title     = {Attention Is All You Need},\n  author    = {Ashish Vaswani and Noam Shazeer},\n  booktitle = {Advances in Neural Information Processing Systems},\n  year      = {2017},\n  volume    = {30},\n  pages     = {5998--6008},\n  publisher = {Curran Associates, Inc.},\n  doi       = {}\n}\n\n@misc{keep2020,\n  title = {Kept As It Is}\n}\n'.replace('  doi       = {}\n', '').replace('publisher = {Curran Associates, Inc.},\n', 'publisher = {Curran Associates, Inc.}\n'))
    await assert.rejects(bibliography.checkEntry(user, other, 'absent'), error => error.status === 404)
    assert.equal((await bibliography.checkEntry(user, other, 'keep2020')).found, false)
  })
})
