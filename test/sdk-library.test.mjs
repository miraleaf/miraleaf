import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { boot, client, gitApply, run, textPdf, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { builtinSchemas, callBuiltin, schemasFor } from '../lib/agent/external.mjs'
import { bibEntries } from '../lib/agent/external-library.mjs'
import { createPdfStore } from '../desktop/library.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const sdkFile = path.join(root, 'sdk/miraleaf.mjs')

/* arXiv, as the server sees it in these tests: three papers, nothing else. Everything local goes to the real fetch. */
const ARXIV = {
  '1706.90417': { title: 'Translation Without Recurrence', authors: ['Mateus Brandão', 'Ingrid Solheim'], date: '2017-06-12' },
  '9901.00001': { title: 'Prototype Recentring for Few-Shot Learning', authors: ['Odile Lachance', 'Tobias Renner'], date: '2024-01-01' },
  '9902.00002': { title: 'Margin Calibration in Masked Pretraining', authors: ['Greta Hallberg'], date: '2024-02-02' },
}
function fakeArxiv() {
  const real = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    const address = String(url)
    if (address.startsWith('https://export.arxiv.org/api/query?id_list=')) {
      const id = decodeURIComponent(address.split('id_list=')[1])
      const paper = ARXIV[id]
      return new Response(paper ? `<feed><entry><id>http://arxiv.org/abs/${id}v1</id><published>${paper.date}T00:00:00Z</published><title>${paper.title}</title><summary>About ${paper.title.toLowerCase()}.</summary>${paper.authors.map(name => `<author><name>${name}</name></author>`).join('')}</entry></feed>` : '<feed></feed>')
    }
    if (/^https:\/\/(export\.arxiv\.org|arxiv\.org|api\.crossref\.org)\//.test(address)) return new Response('', { status: 404 })
    return real(url, options)
  }
  return () => { globalThis.fetch = real }
}

async function setup(env) {
  const restore = fakeArxiv()
  const app = await boot(env)
  app.services.library.lookupPublished = async () => ({ found: false, failures: [] })
  const alice = client(app.base)
  await alice.register('alice-lib@example.com', 'Alice')
  const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
  const token = async (who, body) => (await who.post('/api/tokens', body)).data.token
  const agentToken = await token(alice, { name: 'claude', projectId, scope: 'agent' })
  const fullToken = await token(alice, { name: 'script', projectId, scope: 'full' })
  const text = async (file, id = projectId) => (await alice.get(`/api/projects/${id}/files/${(await alice.get(`/api/projects/${id}`)).data.files.find(entry => entry.path === file).id}/raw`)).data.toString()
  return { app, alice, projectId, agentToken, fullToken, token, text, stop: async () => { await app.stop(); restore() } }
}

test('one tool layer: what an outside agent, a full token and the built-in agent each get', () => {
  const names = who => schemasFor(who).map(tool => tool.name)
  const outside = names({ projectId: 'p', role: 'editor', scope: 'agent' })
  for (const name of ['propose_edit', 'cite', 'library_search', 'library_add', 'library_network', 'library_apply_extraction', 'review_start', 'submit_review']) assert.ok(outside.includes(name), name)
  assert.deepEqual(names({ projectId: 'p', role: 'editor', scope: 'full' }).filter(name => !outside.includes(name)), ['library_remove', 'subscription_share', 'subscription_delete', 'project_create', 'project_join'])
  // The built-in agent: the same tools, less those that need the caller's own computer, play a review the server runs itself,
  // work through what was asked in the app while the server has no model (test/sdk-requests.test.mjs), or change the library
  // (it reads it only: what it reads may be written to steer it; test/security.test.mjs).
  // GitHub 读取只对已授权的内置助手对话开放，不能从审稿、编译或评论触发。
  const github = ['github_repositories', 'github_list_directory', 'github_read_file']
  const builtin = builtinSchemas({ projectId: 'p', user: {} }).map(tool => tool.name)
  assert.deepEqual(builtinSchemas({ projectId: 'p', user: {}, githubTurn: true }).map(tool => tool.name).filter(name => !builtin.includes(name)), github)
  assert.deepEqual(outside.filter(name => !builtin.includes(name)), ['guide', 'record_ai_message', 'review_start', 'review_comment', 'submit_review', 'list_requests', 'take_request', 'reply_request', 'finish_request', 'library_zotero_begin', 'library_zotero_write', 'library_import_folder_tree', 'library_import_references', 'library_import_records', 'library_add', 'library_update', 'library_create_collection', 'library_copy', 'library_link', 'library_set_references', 'library_annotate', 'library_aspects', 'library_apply_extraction',
    'library_compare', 'library_list_requests', 'library_take_request', 'library_reply_request', 'library_finish_request',
    'subscription_plan', 'subscription_confirm', 'subscription_list', 'subscription_run', 'subscription_issue', 'subscription_inbox',
    'subscription_article', 'subscription_figure', 'subscription_seen', 'subscription_star', 'subscription_save', 'subscription_follow', 'build_status', 'export_project', ...github])
  // Only the built-in chat can inspect a rendered page from the active editor.
  assert.deepEqual(builtin.filter(name => !outside.includes(name)), ['inspect_page'])
  // A simulated reviewer keeps its own set.
  assert.ok(builtinSchemas({ review: {} }).some(tool => tool.name === 'review_comment'))
  // Without a project: the library, and nothing that writes into a paper.
  const alone = names({ projectId: null, role: 'viewer', scope: 'agent' })
  assert.ok(alone.every(name => name.startsWith('library_') || name.startsWith('subscription_') || name === 'guide' || name === 'identify_agent') && alone.includes('library_search') && !alone.includes('cite'))
  // A viewer of the project still manages their own library.
  const viewer = names({ projectId: 'p', role: 'viewer', scope: 'agent' })
  assert.ok(viewer.includes('library_add') && !viewer.includes('cite') && !viewer.includes('review_start') && !viewer.includes('record_ai_message'))
})

test('BibTeX entries are recognised by DOI, arXiv id and title', () => {
  const entries = bibEntries(`@comment{ignored}
@inproceedings{ito2022mpr,
  title     = {Masked Patch Recovery {Scales} Visual Pretraining},
  author    = {Ito, Hanae},
  year      = {2022}
}

@article{b17, title = "Translation Without Recurrence", journal = {arXiv preprint arXiv:1706.90417}, year = 2017}
@misc{d1,
  doi = {10.5555/ABC.1},
  eprint = {9901.00001}
}`, 'refs.bib')
  assert.deepEqual(entries.map(entry => [entry.key, entry.doi, entry.arxiv, entry.title]), [
    ['ito2022mpr', null, null, 'maskedpatchrecoveryscalesvisualpretraining'],
    ['b17', null, '1706.90417', 'translationwithoutrecurrence'],
    ['d1', '10.5555/abc.1', '9901.00001', ''],
  ])
})

test('SDK library: search, classify, link and cite in one place', { timeout: 60_000 }, async () => {
  const { app, alice, projectId, agentToken, fullToken, token, text, stop } = await setup()
  try {
    const miraleaf = new Miraleaf({ url: app.base, token: agentToken })
    const library = miraleaf.library
    const paper = miraleaf.project()

    // Adding: from arXiv (metadata looked up), by hand, and the same source twice is one entry.
    const [personal] = await library.collections()
    assert.deepEqual([personal.personal, personal.role, personal.items], [true, 'owner', 0])
    const brandao = (await library.add({ arxiv: 'arXiv:1706.90417v5', tags: ['transformers'] })).item
    assert.deepEqual([brandao.title, brandao.citeKey, brandao.year, brandao.key, brandao.authors], ['Translation Without Recurrence', 'brandao2017translation', '2017', 'arxiv:1706.90417', ['Mateus Brandão', 'Ingrid Solheim']])
    assert.equal((await library.add({ url: 'https://arxiv.org/abs/1706.90417' })).created, false)
    const mpr = (await library.add({ title: 'Masked Patch Recovery Scales Visual Pretraining', authors: ['Hanae Ito'], date: '2022', kind: 'paper', note: 'The masking ratio of 0.75 comes from here.' })).item
    assert.equal(mpr.citeKey, 'ito2022masked')
    await assert.rejects(library.add({ arxiv: '2499.99999' }), error => error.status === 404)
    // A file named the way Zotero names them says who, when and what.
    const named = (await library.add({ fileName: 'Wang et al. - 2022 - Calibrated Prototypes.pdf', collectionId: (await library.createCollection('Scratch')).id })).item
    assert.deepEqual([named.title, named.authors, named.year, named.citeKey, named.kind], ['Calibrated Prototypes', ['Wang'], '2022', 'wang2022calibrated', 'paper'])
    await assert.rejects(library.add({ arxiv: 'not an id' }), error => error.status === 400)

    // Classifying: tags, notes, collections.
    const tagged = (await library.update(mpr.id, { addTags: ['pretraining', 'to-read'], appendNote: 'Compare with self-distillation.' })).item
    assert.deepEqual(tagged.tags, ['pretraining', 'to-read'])
    assert.deepEqual((await library.update(mpr.id, { removeTags: ['to-read'], citeKey: 'ito2022mpr_lib' })).item.tags, ['pretraining'])
    const fewshot = await library.createCollection('Few-shot')
    const copied = (await library.copy(mpr.id, fewshot.id)).item
    assert.equal(copied.collectionId, fewshot.id)
    assert.deepEqual((await library.collections()).map(collection => [collection.name, collection.items]), [['My library', 2], ['Few-shot', 1], ['Scratch', 1]])

    // Searching: every term, across fields; where it matched; by tag; in one collection.
    const byNote = await library.search('masking ratio', { fulltext: false })
    assert.deepEqual([byNote.total, byNote.items[0].id, byNote.items[0].matched, byNote.items[0].collection], [1, mpr.id, ['note'], 'My library'])
    assert.match(byNote.items[0].snippet, /masking ratio of 0\.75/)
    assert.deepEqual((await library.search('brandao translation', { fulltext: false })).items.map(item => item.citeKey), ['brandao2017translation'])
    assert.equal((await library.search('translation recovery', { fulltext: false })).total, 0)
    assert.deepEqual((await library.search('', { tag: 'Pretraining' })).items.map(item => item.id), [copied.id, mpr.id], 'a copy keeps its tags')
    assert.deepEqual((await library.search('masked', { collectionId: fewshot.id, fulltext: false })).items.map(item => item.id), [copied.id])
    assert.equal((await library.search('')).total, 4)
    // No PDFs on this computer: the answer says so and still holds what the server found.
    const noPdfs = await new Miraleaf({ url: app.base, token: agentToken, libraryDir: path.join(os.tmpdir(), 'miraleaf-none') }).library.search('translation')
    assert.equal(noPdfs.items.length, 1)
    assert.match(noPdfs.fulltext.unavailable, /no PDFs of/)

    // Linking: between sources, and to a concept that is made on the way.
    await library.link(mpr.id, brandao.id, 'extends')
    await library.link(brandao.id, { concept: 'Self-attention', type: 'method' }, 'proposes')
    await library.link(mpr.id, { concept: 'self attention', type: 'method' }, 'uses')
    const shown = await library.item(brandao.id)
    assert.deepEqual(shown.links.map(link => [link.kind, link.direction, link.title]).sort(), [['extends', 'in', 'Masked Patch Recovery Scales Visual Pretraining'], ['proposes', 'out', 'Self-attention']])
    assert.match(shown.bibtex, /^@misc\{brandao2017translation,\n  title = \{Translation Without Recurrence\}/)
    assert.deepEqual((await library.search('', { kind: 'concept' })).items.map(item => [item.title, item.conceptType]), [['Self-attention', 'method']])
    await library.link(mpr.id, brandao.id, 'extends', { remove: true })
    assert.equal((await library.item(brandao.id)).links.length, 1)

    // A note kept while reading shows on the item and is found by search.
    await library.annotate(brandao.id, { page: 3, text: 'Position-wise score scaling', note: 'The softmax temperature is the square root of the key dimension.' })
    assert.deepEqual((await library.item(brandao.id)).annotations.map(note => [note.page, note.kind, note.by]), [[3, 'ai', 'Alice']])
    assert.deepEqual((await library.search('softmax temperature', { fulltext: false })).items.map(item => [item.id, item.matched]), [[brandao.id, ['annotations']]])

    // Deleting is not for an agent token.
    await assert.rejects(library.remove(copied.id), error => error.status === 403 && /scope "full"/.test(error.message))
    // Nor for a full token that is bound to one project: the library is the person's, not the project's.
    await assert.rejects(new Miraleaf({ url: app.base, token: fullToken }).library.remove(copied.id), error => error.status === 403 && /not bound to a project/.test(error.message))
    await new Miraleaf({ url: app.base, token: await token(alice, { name: 'me', scope: 'full' }) }).library.remove(copied.id)
    await assert.rejects(library.item(copied.id), error => error.status === 404)
    // The library answers without a project; citing needs one.
    assert.equal((await fetch(`${app.base}/api/sdk/tools/cite`, { method: 'POST', headers: { authorization: `Bearer ${agentToken}`, 'content-type': 'application/json' }, body: '{}' })).status, 400)
    assert.ok((await (await fetch(`${app.base}/api/sdk/tools`, { headers: { authorization: `Bearer ${agentToken}` } })).json()).every(tool => tool.name.startsWith('library_') || tool.name === 'guide' || tool.name === 'identify_agent' || tool.name.startsWith('subscription_')))

    /* Citing. The paper already cites one of them under its own key: that key is used, nothing is proposed. */
    const refs = await text('refs.bib')
    const method = await text('sections/method.tex')
    const known = await paper.cite([mpr.id])
    assert.deepEqual(known.citations, [{ itemId: mpr.id, title: mpr.title, key: 'ito2022mpr', bibliography: 'refs.bib', status: 'in the bibliography' }])
    assert.deepEqual([known.command, known.proposals, known.diff], ['\\cite{ito2022mpr}', undefined, undefined])

    // A paper the bibliography does not have: its entry is proposed in refs.bib, and the \cite where asked — one answer, one diff.
    const cited = await paper.cite([brandao.id], { path: 'sections/method.tex', after: 'An image is split into $N$ patches' })
    assert.deepEqual(cited.citations, [{ itemId: brandao.id, title: 'Translation Without Recurrence', key: 'brandao2017translation', status: 'proposed', bibliography: 'refs.bib' }])
    assert.deepEqual(cited.proposals.map(proposal => proposal.path), ['refs.bib', 'sections/method.tex'])
    assert.equal(await text('refs.bib'), refs, 'nothing is written until a person accepts')
    const applied = gitApply({ 'refs.bib': refs, 'sections/method.tex': method }, cited.diff)
    assert.equal(applied['sections/method.tex'], method.replace('An image is split into $N$ patches', 'An image is split into $N$ patches~\\cite{brandao2017translation}'))
    assert.match(applied['refs.bib'], /\n\n@article\{brandao2017translation,\n  title   = \{Translation Without Recurrence\},\n  author  = \{Mateus Brand\{\\~a\}o and Ingrid Solheim\},\n  journal = \{arXiv preprint arXiv:1706\.90417\},\n  year    = \{2017\}\n\}\n$/)
    assert.ok(applied['refs.bib'].startsWith(refs))

    // Cited again before anyone accepted: the entry waiting is used, and a citation already at that place takes the key in.
    const again = await paper.cite([brandao.id, mpr.id], { path: 'sections/introduction.tex', after: 'visual features', command: 'citep' })
    assert.deepEqual(again.citations.map(citation => [citation.key, citation.status]), [['brandao2017translation', 'proposed, waiting to be accepted'], ['ito2022mpr', 'in the bibliography']])
    assert.deepEqual(again.proposals.map(proposal => proposal.path), ['sections/introduction.tex'])
    assert.match(again.diff, /^\+visual features~\\cite\{ito2022mpr,carrow2021emergent,brandao2017translation\}\. Few-shot recognition is a$/m)
    // A second new paper joins the bibliography proposal that is still open: one proposal to accept, not two that collide.
    const feld = (await library.add({ title: 'Class-Mean Embeddings for Few-shot Learning', authors: ['Nora Feld'], date: '2017', venue: 'NeurIPS', kind: 'paper' })).item
    const second = await paper.cite([feld.id])
    assert.match(second.note, /propose_edit/)
    const pendingBib = await paper.proposals({ path: 'refs.bib' })
    assert.equal(pendingBib.length, 1)
    assert.deepEqual(pendingBib[0].diff.match(/^\+@\w+\{[^,]+/gm), ['+@article{brandao2017translation', '+@inproceedings{feld2017class'])
    // Words copied with the period that ends them: the citation still stands before the period.
    const closing = await paper.cite([feld.id], { path: 'sections/experiments.tex', after: 'reports the main result.' })
    assert.match(closing.diff, /^\+Table~\\ref\{tab:main\} reports the main result~\\cite\{feld2017class\}\. Masked pretraining improves$/m)
    // What cannot be placed says why.
    await assert.rejects(paper.cite([brandao.id], { path: 'sections/method.tex', after: 'words that are not there' }), error => error.status === 400 && /not in sections\/method\.tex/.test(error.message))
    await assert.rejects(paper.cite([brandao.id], { path: 'sections/method.tex' }), error => error.status === 400)
    await assert.rejects(paper.cite([crypto.randomUUID()]), error => error.status === 404)

    // Only a signed-in author may accept.
    const full = new Miraleaf({ url: app.base, token: fullToken }).project()
    for (const proposal of await paper.proposals()) {
      await assert.rejects(full.accept(proposal.proposalId), e => e.status === 403)
      assert.equal((await alice.post(`/api/projects/${projectId}/proposals/${proposal.proposalId}/accept`, {})).status, 200)
    }
    assert.match(await text('sections/method.tex'), /patches~\\cite\{brandao2017translation\}/)
    assert.match(await text('refs.bib'), /@inproceedings\{feld2017class,/)
    assert.deepEqual((await paper.cite([brandao.id])).citations[0].status, 'in the bibliography')

    /* Linking and proposing a citation both leave project files untouched. */
    const { data: { id: mountedId } } = await alice.post('/api/projects', { name: 'Mounted', template: 'paper' })
    assert.equal((await alice.post(`/api/projects/${mountedId}/library`, { collectionId: personal.id })).status, 201)
    const hallberg = (await library.add({ arxiv: '9902.00002' })).item
    assert.ok(!app.projects.fileByPath(mountedId, 'library.bib'))
    const original = await text('refs.bib', mountedId)
    const mounted = await new Miraleaf({ url: app.base, token: await token(alice, { name: 'second', projectId: mountedId, scope: 'agent' }) }).project().cite([hallberg.id], { path: 'sections/introduction.tex', after: 'the quality of the\nrepresentation dominates the result' })
    assert.deepEqual(mounted.citations, [{ itemId: hallberg.id, title: 'Margin Calibration in Masked Pretraining', key: 'hallberg2024margin', bibliography: 'refs.bib', status: 'proposed' }])
    assert.deepEqual([mounted.refreshed, mounted.proposals.map(proposal => proposal.path)], [undefined, ['refs.bib', 'sections/introduction.tex']])
    assert.equal(await text('refs.bib', mountedId), original)
    assert.ok(!app.projects.fileByPath(mountedId, 'library.bib'))
    assert.deepEqual((await library.collections()).find(collection => collection.personal).citedByThisProject, undefined)

    // A project without any .bib file gets an offer, with no empty file created.
    const { data: { id: bareId } } = await alice.post('/api/projects', { name: 'Bare', template: 'blank' })
    const bare = await new Miraleaf({ url: app.base, token: await token(alice, { name: 'third', projectId: bareId, scope: 'agent' }) }).project().cite([brandao.id])
    assert.match(bare.note, /references\.bib is proposed/)
    assert.ok(!(await alice.get(`/api/projects/${bareId}`)).data.files.some(f => f.path === 'references.bib'))
    assert.deepEqual(gitApply({}, bare.diff)['references.bib'].match(/@\w+\{[^,]+/g), ['@article{brandao2017translation'])
  } finally {
    await stop()
  }
})

const PAPER_A = [
  ['arXiv:9901.00001v1 [cs.LG] 1 Jan 2024', 'Prototype Recentring for Few-Shot Learning', 'Odile Lachance, Tobias Renner', '', 'Abstract', 'We recentre class prototypes with a cosine margin and show that the bias', 'of a prototype shrinks with the number of unlabelled queries.'],
  ['4 Experiments', 'The gain is largest on miniImageNet with one shot (Table 2).', '', 'References', '[1] M. Brandao, I. Solheim, and K. Antwi. Translation without recurrence. In Advances in Neural', 'Information Processing Systems, 2017.', '[2] H. Ito, C. Albers, and S. Dahl. Masked patch recovery scales visual pretraining. In CVPR, 2022.', '[3] N. Feld, K. Sarpong, and R. Zeller. Class-mean embeddings for few-shot learning. arXiv preprint', 'arXiv:9903.05175, 2017.'],
]
const PAPER_B = [
  ['arXiv:9902.00002v2 [cs.LG] 2 Feb 2024', 'Margin Calibration in Masked Pretraining', 'Greta Hallberg', '', 'We calibrate the temperature of the contrastive head and', 'build on prototype recentring for the few-shot evaluation.'],
  ['References', '[1] O. Lachance and T. Renner. Prototype recentring for few-shot learning. arXiv preprint', 'arXiv:9901.00001, 2024.', '[2] M. Brandao, I. Solheim, and K. Antwi. Translation without recurrence. In Advances in Neural', 'Information Processing Systems, 2017.', '[3] N. Feld, K. Sarpong, and R. Zeller. Class-mean embeddings for few-shot learning. arXiv preprint', 'arXiv:9903.05175, 2017.', '[4] T. Chua, S. Kornfeld, and G. Hilbrand. A plain recipe for contrastive pretraining. In ICML, 2020.'],
]
const PAPER_C = [
  ['Contrastive Decoding Without Labels', 'Wei Chen', '', 'A decoder-only variant: the ablation in Section 5 removes the cosine margin entirely.'],
  ['5 Ablations', 'Removing the margin costs two points.', '', 'References', '[1] O. Lachance and T. Renner. Prototype recentring for few-shot learning. In ICLR, 2024.', '[2] T. Chua, S. Kornfeld, and G. Hilbrand. A plain recipe for contrastive pretraining. In ICML, 2020.', '[3] H. Ito, C. Albers, and S. Dahl. Masked patch recovery scales visual pretraining. In CVPR, 2022.'],
]

test('SDK library: the PDFs on this computer — import, read, search inside, network, cite', { timeout: 120_000 }, async () => {
  const { app, projectId, agentToken, text, stop } = await setup()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-pdfs-'))
  try {
    const incoming = path.join(dir, 'incoming')
    const store = path.join(dir, 'library')
    fs.mkdirSync(path.join(incoming, 'more'), { recursive: true })
    fs.writeFileSync(path.join(incoming, '9901.00001.pdf'), textPdf(PAPER_A))
    fs.writeFileSync(path.join(incoming, 'hallberg-margin.pdf'), textPdf(PAPER_B))
    fs.writeFileSync(path.join(incoming, 'more', 'chen_contrastive_draft.pdf'), textPdf(PAPER_C))
    fs.writeFileSync(path.join(incoming, 'notes.txt'), 'not a paper')
    const env = { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: agentToken, MIRALEAF_LIBRARY_DIR: store }
    const cli = (args, options) => run([sdkFile, ...args], { env, ...options })
    const miraleaf = new Miraleaf({ url: app.base, token: agentToken, libraryDir: store })
    const library = miraleaf.library

    // Import a folder: each PDF is kept here, identified where it can be, and becomes an item on the server (metadata only).
    const imported = await cli(['library', 'import', incoming, '--tag', 'fewshot'])
    assert.equal(imported.code, 0, imported.stderr)
    const report = JSON.parse(imported.stdout)
    assert.deepEqual([report.found, report.skipped, report.failed, report.remaining], [3, 0, [], 0])
    assert.deepEqual(report.imported.map(item => [item.file, item.title, item.citeKey, item.identifiedBy, item.references]), [
      ['9901.00001.pdf', 'Prototype Recentring for Few-Shot Learning', 'lachance2024prototype', 'file name', 3],
      ['hallberg-margin.pdf', 'Margin Calibration in Masked Pretraining', 'hallberg2024margin', 'arXiv stamp', 4],
      ['chen_contrastive_draft.pdf', 'chen contrastive draft', report.imported[2].citeKey, undefined, 3],
    ])
    const [a, b, c] = report.imported
    assert.deepEqual((await library.item(a.id)).tags, ['fewshot'])
    // Nothing but metadata reached the server: no PDF bytes, no page text.
    assert.equal(app.sql.get("SELECT COUNT(*) AS n FROM blobs").n, app.sql.get("SELECT COUNT(DISTINCT hash) AS n FROM files WHERE type!='text'").n)
    assert.doesNotMatch(JSON.stringify(app.sql.all('SELECT data FROM library_items')), /cosine margin/)
    // The desktop app finds the same PDFs: the store is the one it keeps.
    const desktop = createPdfStore({ root: () => store })
    const keys = (await library.search('', { fulltext: false })).items.map(item => item.key)
    const status = await desktop.status(app.base, keys)
    assert.equal(Object.values(status).filter(Boolean).length, 3)
    assert.equal((await desktop.locate(app.base, 'arxiv:9901.00001')).file, (await library.local.pdf(a.id)).file)
    assert.deepEqual(fs.readdirSync(store).sort(), ['index', 'pdfs', 'text'])
    // A second run brings nothing twice; a PDF for another server is not this library's.
    assert.deepEqual(JSON.parse((await cli(['library', 'import', incoming])).stdout).skipped, 3)
    fs.writeFileSync(path.join(store, 'index', 'other.json'), JSON.stringify({ server: 'https://elsewhere.example', key: 'arxiv:1', hash: fs.readdirSync(path.join(store, 'pdfs'))[0].slice(0, 64) }))
    assert.equal((await library.local.entries()).length, 3)

    // The item named after its file is completed by the agent that read it.
    assert.match((await library.local.text(c.id)).pages[0], /^Contrastive Decoding Without Labels\nWei Chen/)
    const completed = await library.update(c.id, { title: 'Contrastive Decoding Without Labels', authors: ['Wei Chen'], date: '2023' })
    assert.deepEqual([completed.item.citeKey, completed.previousKey, completed.item.key], ['chen2023contrastive', 'title:chen contrastive draft', 'title:contrastive decoding without labels'])
    // Its identity was its title: the PDF here is filed under the new one, and the desktop app finds it there.
    assert.ok(await library.local.pdf(c.id))
    assert.ok(await desktop.locate(app.base, completed.item.key))
    assert.equal(await desktop.locate(app.base, completed.previousKey), null)

    // Search: the server's metadata and the text inside the PDFs, in one answer.
    const found = await library.search('cosine margin')
    assert.equal(found.total, 0, 'no title, tag or note says it')
    // The paper that says more about it comes first; each with its pages, best first.
    assert.deepEqual(found.fulltext.papers.map(paper => [paper.item.citeKey, paper.pages.map(page => page.page)]), [['chen2023contrastive', [1, 2]], ['lachance2024prototype', [1]]])
    assert.match(found.fulltext.papers[1].pages[0].snippet, /recentre class prototypes with a cosine margin and show/)
    assert.equal(found.fulltext.papers[1].item.id, a.id)
    assert.deepEqual([found.fulltext.matched, found.fulltext.searched], [2, 3])
    // A term that a paper only has in its reference list counts for little and is marked.
    const cites = await library.local.search('kornfeld hilbrand')
    assert.deepEqual(cites.papers.map(paper => paper.pages.map(page => Boolean(page.inReferences))), [[true], [true]])
    await assert.rejects(library.local.search('   '), /a query is required/)
    const shown = await cli(['library', 'search', 'prototype', 'recentring'])
    assert.match(shown.stdout, /^\[lachance2024prototype\] Prototype Recentring for Few-Shot Learning — Odile Lachance, Tobias Renner \(2024\)\n {4}[0-9a-f-]{36} {2}My library {2}#fewshot {2}\(in: title, citeKey, abstract\)\n {4}About prototype recentring/)
    assert.match(shown.stdout, /\nInside the PDFs on this computer:\n[^]*\[hallberg2024margin\][^]*p\. 1: [^\n]*build on prototype recentring for the few-shot evaluation/)
    assert.equal((await cli(['library', 'pdf', a.id])).stdout.trim(), (await library.local.pdf(a.id)).file)
    assert.match((await cli(['library', 'text', a.id, '--pages', '2'])).stdout, /^--- p\. 2 ---\n4 Experiments\nThe gain is largest on miniImageNet/)

    // The network the reference lists make: who cites whom, what two papers both cite, what the collection lacks.
    const network = await library.network()
    assert.deepEqual(network.citations.map(citation => `${citation.from} → ${citation.to}`).sort(), ['Contrastive Decoding Without Labels → Prototype Recentring for Few-Shot Learning', 'Margin Calibration in Masked Pretraining → Prototype Recentring for Few-Shot Learning'])
    assert.deepEqual(network.papers.map(paper => [paper.citeKey, paper.references, paper.citedInCollection]).sort(), [['chen2023contrastive', 3, undefined], ['hallberg2024margin', 4, undefined], ['lachance2024prototype', 3, 2]])
    assert.deepEqual(network.mostCitedOutside.map(work => [work.title, work.citedBy]).sort(), [['A plain recipe for contrastive pretraining', 2], ['Class-mean embeddings for few-shot learning', 2], ['Masked patch recovery scales visual pretraining', 2], ['Translation without recurrence', 2]])
    const pair = network.related.find(entry => [entry.a, entry.b].sort().join('|') === 'Margin Calibration in Masked Pretraining|Prototype Recentring for Few-Shot Learning')
    assert.deepEqual([pair.cites.length, pair.sharedReferences], [1, 2])
    assert.deepEqual(network.withoutReferences, [])
    // A paper whose list was never read is named, and `index` reads it.
    const late = (await library.add({ arxiv: '1706.90417' })).item
    assert.deepEqual((await library.network()).withoutReferences.map(entry => entry.id), [late.id])
    const indexed = await library.local.index()
    assert.deepEqual([indexed.pdfs, indexed.read, indexed.remaining, indexed.referenceLists], [3, 0, 0, 0])

    // What the reader's AI did, the calling agent does: it reads the pages here and files answers, with quotes that are checked.
    const aspects = await library.aspects({ itemId: a.id })
    assert.deepEqual(aspects.aspects.map(aspect => aspect.key), ['base_model', 'training_data', 'data_processing', 'conditioning', 'evaluation'])
    assert.match(aspects.rules, /verbatim/)
    const benchmark = await library.aspects({ itemId: a.id, researchType: 'benchmark' })
    assert.ok(benchmark.aspects.some(aspect => aspect.key === 'benchmark_protocol'))
    assert.match(benchmark.rules, /evaluated systems/)
    const pages = (await library.local.text(a.id)).pages
    const filed = await library.applyExtraction(a.id, {
      researchType: 'model', pages,
      answers: [
        { key: 'evaluation', summary: 'One-shot miniImageNet shows the largest gain.', concepts: [{ name: 'miniImageNet', type: 'dataset' }, { name: 'internal video data', type: 'dataset' }], evidence: [{ page: 2, quote: 'The gain is largest on miniImageNet with one shot' }, { page: 1, quote: 'We recentre the class prototypes with a cosine margin and show that the bias of a prototype shrinks with the number of unlabelled queries' }, { page: 2, quote: 'The method wins on every benchmark by ten points' }] },
        { key: 'base_model', stated: false, summary: 'Not stated.' },
        { key: 'no_such_aspect', summary: 'x' },
      ],
      concepts: [{ name: 'Prototype recentring', type: 'method', relation: 'proposes' }],
      links: [{ kind: 'related', to: b.id }],
    })
    assert.deepEqual([filed.answers, filed.conceptsCreated, filed.linked, filed.ignoredAspects, filed.droppedConcepts], [2, 2, 3, ['no_such_aspect'], ['internal video data']])
    assert.deepEqual([filed.quotes.checked, filed.quotes.exact, filed.quotes.close, filed.quotes.notFound], [3, 1, 1, ['The method wins on every benchmark by ten points']])
    const answered = await library.item(a.id)
    assert.equal(answered.researchType, 'model')
    assert.equal((await library.aspects({ itemId: a.id })).researchType, 'model')
    // Stored as the reader shows them: found, found with a word different, not found.
    assert.deepEqual(answered.answers.evaluation.evidence.map(quote => [quote.verified, quote.match]), [[true, undefined], [true, 'close'], [false, undefined]])
    assert.equal(answered.answers.base_model.stated, false)
    assert.deepEqual(answered.links.map(link => `${link.kind} ${link.title}`).sort(), ['evaluated_on miniImageNet', 'proposes Prototype recentring', 'related Margin Calibration in Masked Pretraining'])

    // Found in a PDF, cited in the paper: one step, answered as a git diff.
    const method = await text('sections/method.tex')
    const refs = await text('refs.bib')
    const cited = await cli(['cite', found.fulltext.papers[1].item.id, '--in', 'sections/method.tex', '--after', 'a prototype classifier is fitted on\nthe support set', '--project', projectId])
    assert.equal(cited.code, 0, cited.stderr)
    const result = gitApply({ 'refs.bib': refs, 'sections/method.tex': method }, cited.stdout)
    assert.match(result['sections/method.tex'], /the support set~\\cite\{lachance2024prototype\}\.\n$/)
    assert.match(result['refs.bib'], /@article\{lachance2024prototype,\n  title   = \{Prototype Recentring for Few-Shot Learning\}/)

    // The stdio MCP server adds the tools that work on this computer's PDFs to the server's.
    const mcp = new Client({ name: 'test', version: '0' })
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [sdkFile, 'mcp'], env: { ...process.env, ...env } }))
    const tools = (await mcp.listTools()).tools.map(tool => tool.name)
    for (const name of ['library_search', 'cite', 'library_fulltext_search', 'library_pdf_text', 'library_index', 'library_import']) assert.ok(tools.includes(name), name)
    const inside = JSON.parse((await mcp.callTool({ name: 'library_fulltext_search', arguments: { query: 'temperature contrastive head' } })).content[0].text)
    assert.deepEqual(inside.papers.map(paper => [paper.item.citeKey, paper.pages[0].page]), [['hallberg2024margin', 1]])
    const read = JSON.parse((await mcp.callTool({ name: 'library_pdf_text', arguments: { item_id: b.id, pages: '2' } })).content[0].text)
    assert.deepEqual([read.pages, read.shown], [2, '2-2'])
    assert.match(read.text, /^--- p\. 2 ---\nReferences\n\[1\] O\. Lachance/)
    assert.match((await mcp.callTool({ name: 'library_pdf_text', arguments: { item_id: late.id } })).content[0].text, /not on this computer/)
    assert.deepEqual(JSON.parse((await mcp.callTool({ name: 'library_index', arguments: {} })).content[0].text).remaining, 0)
    assert.deepEqual(JSON.parse((await mcp.callTool({ name: 'library_search', arguments: { query: 'lachance' } })).content[0].text).items.map(item => item.citeKey), ['lachance2024prototype'])
    await mcp.close()

    // Read with pdftotext where it is installed: the same pages, the same references.
    let poppler = true
    try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }) } catch (error) { poppler = error.code !== 'ENOENT' }
    if (poppler) {
      const other = path.join(dir, 'library-poppler')
      fs.cpSync(path.join(store, 'pdfs'), path.join(other, 'pdfs'), { recursive: true })
      fs.cpSync(path.join(store, 'index'), path.join(other, 'index'), { recursive: true })
      const plain = await run([sdkFile, 'library', 'search', 'cosine', 'margin', '--json'], { env: { ...env, MIRALEAF_LIBRARY_DIR: other, MIRALEAF_PDF_TEXT: 'pdftotext' } })
      const unread = JSON.parse(plain.stdout).fulltext
      assert.deepEqual([unread.papers.length, unread.unread], [0, 3], 'search does not read PDFs by itself; index does')
      assert.equal(JSON.parse((await run([sdkFile, 'library', 'index'], { env: { ...env, MIRALEAF_LIBRARY_DIR: other, MIRALEAF_PDF_TEXT: 'pdftotext' } })).stdout).read, 3)
      assert.equal(JSON.parse(fs.readFileSync(path.join(other, 'text', fs.readdirSync(path.join(other, 'text'))[0]), 'utf8')).extractor, 'pdftotext')
      const again = JSON.parse((await run([sdkFile, 'library', 'search', 'cosine', 'margin', '--json'], { env: { ...env, MIRALEAF_LIBRARY_DIR: other, MIRALEAF_PDF_TEXT: 'pdftotext' } })).stdout).fulltext
      assert.deepEqual(again.papers.map(paper => paper.item.citeKey), ['chen2023contrastive', 'lachance2024prototype'])
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    await stop()
  }
})

const REVIEW = { summary: 'A small, careful study.', strengths: ['Reproducible on one GPU.'], weaknesses: [{ severity: 'major', category: 'evaluation', text: 'One dataset only.', needs_experiment: true }], questions: ['How large is the variance over seeds?'], scores: { soundness: 3, presentation: 3, contribution: 2, rating: 5, confidence: 4 }, recommendation: 'Marginally below the threshold.' }

test('without a model on the server: a review round and comment threads are carried by the outside agent', { timeout: 60_000 }, async () => {
  const { app, alice, projectId, agentToken, token, stop } = await setup()
  try {
    assert.equal((await alice.get('/api/config')).data.ai.ready, false)
    const miraleaf = new Miraleaf({ url: app.base, token: agentToken })
    const paper = miraleaf.project()
    const who = await miraleaf.whoami()
    assert.match(who.instructions, /propose_edit and create_file make proposals/)

    /* The simulated review: the roles' instructions come from the server, the reading and writing is the caller's. */
    const round = await paper.startReview({ venue: 'iclr', language: 'en', note: 'Is the evaluation enough?' })
    assert.deepEqual([round.venue, round.status, round.reviewers.map(slot => [slot.reviewer, slot.label, slot.status]), round.waitingFor], ['ICLR', 'running', [['rigor', 'R1', 'pending'], ['novelty', 'R2', 'pending'], ['clarity', 'R3', 'pending']], ['rigor', 'novelty', 'clarity', 'chair']])
    assert.match(round.reviewers[0].instructions, /^You are a simulated peer reviewer inside Miraleaf[^]*You are Reviewer 1, an experimentalist[^]*one of 1, 3, 5, 6, 8, 10[^]*reviewer_methodology tool/)
    assert.doesNotMatch(round.reviewers[0].instructions, /<reviewer-methodology>/)
    assert.match(round.chair.instructions, /You are the area chair/)
    assert.match(round.task, /submission to ICLR\. The authors ask the panel to pay particular attention to: Is the evaluation enough\?/)
    assert.match((await paper.call('reviewer_methodology')).slice(0, 4000), /review/i)
    // Asked again while it is open, the same round comes back.
    assert.deepEqual([(await paper.startReview()).roundId, (await paper.startReview()).resumed], [round.roundId, true])

    const left = await paper.reviewComment(round.roundId, 'rigor', { path: 'sections/experiments.tex', quote: 'Masked pretraining improves', severity: 'major', category: 'claims-evidence', text: 'Which rows of the table back this?', suggestion: 'Name them.', needs_experiment: false })
    assert.equal(left.comments, 1)
    await assert.rejects(paper.submitReview(round.roundId, 'chair', REVIEW), error => error.status === 409 && /no reviewer has filed/.test(error.message))
    assert.deepEqual((await paper.submitReview(round.roundId, 'rigor', REVIEW)).waitingFor, ['novelty', 'clarity', 'chair'])
    await assert.rejects(paper.reviewComment(round.roundId, 'rigor', { path: 'main.tex', quote: 'documentclass', severity: 'minor', category: 'clarity', text: 'x' }), error => error.status === 409)
    await paper.submitReview(round.roundId, 'novelty', { ...REVIEW, summary: 'The idea is incremental.' })
    const last = await paper.submitReview(round.roundId, 'clarity', { ...REVIEW, summary: 'Readable.' })
    assert.deepEqual(last.waitingFor, ['chair'])
    assert.match(last.next, /area chair/)
    // The chair reads what was filed, then closes the round.
    const filed = await paper.review()
    assert.deepEqual(filed.reviewers.map(slot => [slot.status, slot.review.summary, slot.comments]), [['done', 'A small, careful study.', 1], ['done', 'The idea is incremental.', 0], ['done', 'Readable.', 0]])
    assert.ok(filed.chair.instructions && !filed.reviewers[0].instructions)
    const closed = await paper.submitReview(round.roundId, 'chair', { ...REVIEW, summary: 'The panel agrees on the evaluation.', actions: [{ priority: 'must', text: 'Add a second dataset (R1, R2).', needs_experiment: true }, { priority: 'could', text: 'Tighten the abstract.' }] })
    assert.deepEqual([closed.round, closed.waitingFor], ['done', []])
    await assert.rejects(paper.submitReview(round.roundId, 'chair', REVIEW), error => error.status === 409 && /closed/.test(error.message))

    // The Reviewer panel reads the round like one the built-in agent ran.
    const { data: panel } = await alice.get(`/api/projects/${projectId}/reviews`)
    const shown = panel.rounds[0]
    assert.deepEqual([panel.status.ready, shown.status, shown.venueName, shown.external, shown.error], [false, 'done', 'ICLR', true, undefined])
    assert.deepEqual(shown.reviewers.map(slot => [slot.key, slot.label, slot.name, slot.status, slot.comments.length, slot.review.scores.rating]), [['rigor', 'R1', 'Rigor', 'done', 1, 5], ['novelty', 'R2', 'Novelty', 'done', 0, 5], ['clarity', 'R3', 'Clarity', 'done', 0, 5]])
    assert.deepEqual(shown.meta.review.actions.map(action => action.priority), ['must', 'could'])
    const [comment] = (await alice.get(`/api/projects/${projectId}/comments`)).data
    assert.deepEqual([comment.byAgent, comment.quote, comment.content], [true, 'Masked pretraining improves', '【R1 Rigor · major · claims-evidence】\nWhich rows of the table back this?\n→ Name them.'])
    // A round that was left is shown as still running, not as broken, and a new call picks it up.
    const second = await paper.startReview({ venue: 'generic', language: 'zh', reviewers: ['clarity'] })
    assert.notEqual(second.roundId, round.roundId)
    assert.deepEqual(second.reviewers.map(slot => slot.name), ['表达派'])
    assert.deepEqual((await alice.get(`/api/projects/${projectId}/reviews`)).data.rounds.map(entry => [entry.status, entry.error]), [['running', undefined], ['done', undefined]])
    await paper.submitReview(second.roundId, 'clarity', REVIEW)
    await paper.submitReview(second.roundId, 'chair', REVIEW)

    /* A thread handed to "the agent" when the server has none waits for the outside agent: marked on the thread for every agent on the project, and queued for the asker's own. */
    const bob = client(app.base)
    await bob.register('bob-lib@example.com', 'Bob')
    const { data: invite } = await alice.post(`/api/projects/${projectId}/invites`, { role: 'editor' })
    await bob.post(`/api/invites/${invite.token}/accept`)
    const method = (await alice.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'sections/method.tex')
    const methodText = (await alice.get(`/api/projects/${projectId}/files/${method.id}/raw`)).data.toString()
    const at = methodText.indexOf('a light decoder')
    const { data: thread } = await bob.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: at, end: at + 15, quote: 'a light decoder', content: 'How light?' })
    const asked = await bob.post(`/api/projects/${projectId}/comments/${thread.id}/replies`, { content: '@agent please say it in the text' })
    assert.equal(asked.data.agent, 'queued')
    const waiting = (await paper.comments()).find(entry => entry.id === thread.id)
    assert.equal(waiting.asksAgent, true)
    assert.equal((await paper.comments()).find(entry => entry.id === comment.id).asksAgent, undefined)
    await paper.reply(thread.id, 'I proposed naming its depth.')
    const answer = await paper.edit('sections/method.tex', { edits: [{ oldText: 'a light decoder', newText: 'a two-layer decoder' }], rationale: 'Say how light.', commentId: thread.id })
    assert.equal(answer.answersComment, thread.id)
    assert.equal((await paper.comments()).find(entry => entry.id === thread.id).asksAgent, undefined)
    // A viewer of the project does not start a review.
    await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' }).then(async ({ data }) => {
      const carol = client(app.base)
      await carol.register('carol-lib@example.com', 'Carol')
      await carol.post(`/api/invites/${data.token}/accept`)
      const viewer = new Miraleaf({ url: app.base, token: await token(carol, { name: 'viewer', projectId, scope: 'agent' }) }).project()
      await assert.rejects(viewer.startReview(), error => error.status === 403)
      assert.equal((await viewer.review(round.roundId)).status, 'done')
    })
  } finally {
    await stop()
  }
})

test('the built-in agent calls the same tools: it searches the library and cites, and cannot accept', { timeout: 120_000 }, async () => {
  const llm = await startMockLlm()
  const { app, alice, projectId, agentToken, text, stop } = await setup({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const brandao = (await new Miraleaf({ url: app.base, token: agentToken }).library.add({ arxiv: '1706.90417' })).item
    const refs = await text('refs.bib')
    const script = {
      steps: [
        { tool: 'library_search', input: { query: 'translation' } },
        { tool: 'cite', input: { item_ids: [brandao.id], path: 'sections/method.tex', after: 'An image is split into $N$ patches' } },
        { tool: 'get_diff' },
      ],
      final: 'I proposed the citation.',
    }
    assert.equal((await alice.post(`/api/projects/${projectId}/agent/messages`, { text: `Cite the translation paper. MOCK:${JSON.stringify(script)}` })).status, 202)
    const done = await waitFor(async () => {
      const state = await alice.get(`/api/projects/${projectId}/agent`)
      const last = state.data.messages.at(-1)
      return !state.data.busy && (last?.role === 'error' || last?.content?.text === script.final) ? state.data : null
    }, 60_000, 100)
    assert.deepEqual(done.messages.filter(message => message.role === 'error'), [])
    // What the model was offered, and what came back from each call.
    const offered = llm.requests[0].body.tools.map(tool => tool.name)
    assert.ok(offered.includes('cite') && offered.includes('library_search') && offered.includes('get_diff'))
    assert.ok(!offered.includes('accept_proposal') && !offered.includes('review_start') && !offered.includes('library_set_references'))
    const results = llm.requests.at(-1).body.messages.flatMap(message => Array.isArray(message.content) ? message.content.filter(block => block.type === 'tool_result') : [])
    assert.match(results[0].content, /"citeKey": "brandao2017translation"/)
    assert.match(results[1].content, /"status": "proposed"[^]*\n\ndiff --git a\/refs\.bib b\/refs\.bib[^]*\ndiff --git a\/sections\/method\.tex b\/sections\/method\.tex/)
    assert.match(results[2].content, /"of": "open proposals"[^]*\n\ndiff --git a\/refs\.bib/)
    // A tool it is not offered is refused if it is called all the same.
    const ctx = { projectId, user: (await alice.get('/api/me')).data.user, services: app.services, context: () => null, thread: () => null }
    const refused = await callBuiltin('accept_proposal', { proposal_id: crypto.randomUUID() }, ctx)
    assert.deepEqual([refused.isError, /scope "full"/.test(refused.text)], [true, true])
    assert.match((await callBuiltin('library_set_references', { item_id: brandao.id, references: [] }, ctx)).text, /agents outside the server/)
    // Proposed, not written.
    assert.deepEqual((await alice.get(`/api/projects/${projectId}/proposals?status=open`)).data.map(proposal => [proposal.path, proposal.source]).sort(), [['refs.bib', 'agent'], ['sections/method.tex', 'agent']])
    assert.equal(await text('refs.bib'), refs)

    // The Harness backend reaches the tools over the loopback MCP endpoint with a grant: the same list, the same answers.
    const grant = app.mcp.grant({ projectId, user: ctx.user, context: () => null })
    const harness = new Client({ name: 'test', version: '0' })
    await harness.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${grant}` } } }))
    assert.deepEqual((await harness.listTools()).tools.map(tool => tool.name), offered)
    const viaMcp = await harness.callTool({ name: 'cite', arguments: { item_ids: [brandao.id] } })
    assert.match(viaMcp.content[0].text, /"key": "brandao2017translation"[^]*"status": "proposed, waiting to be accepted"/)
    assert.equal((await harness.callTool({ name: 'accept_proposal', arguments: { proposal_id: crypto.randomUUID() } })).isError, true)
    await harness.close()
    app.mcp.revoke(grant)
    // A simulated reviewer's grant: its own set, with the reviewer's tools and without the library.
    const reviewerGrant = app.mcp.grant({ projectId, user: ctx.user, context: () => null, review: { reviewer: 'rigor', language: 'en', comments: [], submitted: null } })
    const reviewer = new Client({ name: 'test', version: '0' })
    await reviewer.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${reviewerGrant}` } } }))
    const reviewerTools = (await reviewer.listTools()).tools.map(tool => tool.name)
    assert.ok(reviewerTools.includes('review_comment') && reviewerTools.includes('submit_review') && !reviewerTools.includes('cite'))
    assert.match((await reviewer.callTool({ name: 'propose_edit', arguments: { path: 'main.tex', rationale: 'x', content: 'x' } })).content[0].text, /not available to reviewers/)
    await reviewer.close()
    app.mcp.revoke(reviewerGrant)
  } finally {
    await stop()
    await llm.close()
  }
})
