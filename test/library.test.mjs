import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { openStore } from '../lib/store.mjs'
import { createLibrary } from '../lib/library.mjs'
import { fromArxivAtom, fromCrossref, fromPage, fromText, itemKey, normalizeUrl, paperText, parseReferences, quoteMatch, toBibtex } from '../shared/capture.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const metas = pairs => {
  const out = {}
  for (const [name, content] of pairs) (out[name.toLowerCase()] ??= []).push(content)
  return out
}

test('capture: page snapshots become items', () => {
  const arxiv = fromPage({
    url: 'https://arxiv.org/abs/1706.90417v7', title: '[1706.90417] Translation Without Recurrence',
    metas: metas([['citation_title', 'Translation Without Recurrence'], ['citation_author', 'Brandão, Mateus'], ['citation_author', 'Solheim, Ingrid'],
      ['citation_date', '2017/06/12'], ['citation_pdf_url', 'http://arxiv.org/pdf/1706.90417v7'], ['citation_arxiv_id', '1706.90417'], ['citation_abstract', 'Recurrent translation models are slow to train…']]),
    selection: 'Without recurrence every position is read at once…',
  })
  assert.equal(arxiv.kind, 'paper')
  assert.deepEqual(arxiv.authors, ['Mateus Brandão', 'Ingrid Solheim'])
  assert.equal(arxiv.ids.arxiv, '1706.90417')
  assert.equal(arxiv.date, '2017-06-12')
  assert.equal(arxiv.url, 'https://arxiv.org/abs/1706.90417')
  assert.equal(arxiv.quote, 'Without recurrence every position is read at once…')
  assert.equal(itemKey(arxiv), 'arxiv:1706.90417')

  const publisher = fromPage({ url: 'https://dl.acm.org/doi/10.5555/9992500.9930701', metas: metas([['dc.Title', 'Some KDD paper'], ['dc.Identifier', '10.5555/9992500.9930701'], ['dc.Creator', 'Jane Doe']]) })
  assert.equal(publisher.kind, 'paper')
  assert.equal(itemKey(publisher), 'doi:10.5555/9992500.9930701')

  const blog = fromPage({
    url: 'https://blog.example.org/posts/2023-09-14-toolbox/?utm_source=feed', title: 'Small Toolboxes for Agents',
    metas: metas([['og:type', 'article'], ['og:title', 'Small Toolboxes for Working Agents'], ['og:site_name', "Petra's Notes"]]),
    jsonld: [{ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: 'Small Toolboxes for Working Agents', author: { '@type': 'Person', name: 'Petra Vance' }, datePublished: '2023-09-14T00:00:00Z' }],
    text: 'Giving an agent a small toolbox as its core loop is a tidy idea.',
  })
  assert.equal(blog.kind, 'blog')
  assert.deepEqual(blog.authors, ['Petra Vance'])
  assert.equal(blog.date, '2023-09-14')
  assert.equal(blog.url, 'https://blog.example.org/posts/2023-09-14-toolbox')
  assert.match(blog.excerpt, /core loop/)

  const post = fromPage({
    url: 'https://x.com/example_reader/status/9900000000000000417?s=20', title: 'X',
    x: { text: 'Read the figures first, then the abstract', author: 'Example Reader', handle: '@example_reader', time: '2023-02-03T10:15:00.000Z', images: [] },
  })
  assert.equal(post.kind, 'post')
  assert.equal(post.url, 'https://x.com/example_reader/status/9900000000000000417')
  assert.deepEqual(post.authors, ['Example Reader'])
  assert.equal(itemKey(post), 'x:9900000000000000417')

  const note = fromPage({
    url: 'https://www.xiaohongshu.com/explore/65a1b2c3d4e5f60718293a4b?xsec_token=AB12&xsec_source=pc_feed', title: '读论文的方法 - 小红书',
    metas: metas([['og:title', '读论文的方法 - 小红书'], ['description', '三遍读法：先看摘要和图'], ['keywords', '读论文, 科研']]),
    xhs: { author: '某研究生', date: '2024-03-07', tags: ['#科研'] },
  })
  assert.equal(note.kind, 'post')
  assert.equal(note.title, '读论文的方法')
  assert.equal(note.excerpt, '三遍读法：先看摘要和图')
  assert.deepEqual(note.tags, ['科研', '读论文'])
  assert.equal(itemKey(note), 'xhs:65a1b2c3d4e5f60718293a4b')
  assert.match(note.url, /xsec_token=AB12/, 'the token XHS needs to reopen a note is kept')

  assert.equal(normalizeUrl('https://twitter.com/a/status/1?t=x'), 'https://x.com/a/status/1')
})

test('capture: pasted identifiers and share texts', () => {
  assert.deepEqual(fromText('arXiv:1706.90417v5').ids, { arxiv: '1706.90417' })
  assert.equal(fromText('https://arxiv.org/pdf/9901.01234v2').ids.arxiv, '9901.01234')
  assert.equal(fromText('doi:10.5555/NATURE99539').ids.doi, '10.5555/nature99539')
  const xhs = fromText('64 某研究生发布了一篇小红书笔记，快来看吧！ 😆 Ab12Cd 😆 http://xhslink.com/a/AbCdEf，复制本条信息，打开【小红书】App查看精彩内容！')
  assert.equal(xhs.kind, 'post')
  assert.equal(xhs.site, 'xiaohongshu')
  assert.equal(xhs.url, 'http://xhslink.com/a/AbCdEf')
  assert.deepEqual(xhs.authors, ['某研究生'])
  assert.equal(xhs.title, '某研究生的小红书笔记', 'not 【小红书】, the app name')
  assert.equal(fromText('arxiv 1706.90417').ids.arxiv, '1706.90417')
  const titled = fromText('【三遍读论文法】 http://xhslink.com/a/Zz9，复制本条信息，打开【小红书】App查看精彩内容！')
  assert.equal(titled.title, '三遍读论文法')
  assert.equal(fromText('https://x.com/a/status/42 worth reading').kind, 'post')
  assert.equal(fromText('just a thought').kind, 'note')
})

test('capture: arXiv and Crossref answers, BibTeX', () => {
  const atom = `<feed><entry><id>http://arxiv.org/abs/1706.90417v7</id><published>2017-06-12T09:30:00Z</published>
    <title>Translation Without
      Recurrence</title><summary>  Recurrent models &amp; more. </summary>
    <author><name>Mateus Brandão</name></author><author><name>Ingrid Solheim</name></author>
    <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.48550/arXiv.1706.90417</arxiv:doi></entry></feed>`
  const paper = fromArxivAtom(atom, '1706.90417')
  assert.equal(paper.title, 'Translation Without Recurrence')
  assert.equal(paper.abstract, 'Recurrent models & more.')
  assert.deepEqual(paper.authors, ['Mateus Brandão', 'Ingrid Solheim'])
  assert.equal(paper.ids.doi, '10.48550/arxiv.1706.90417')
  assert.equal(fromArxivAtom('<feed><entry><title>Error</title></entry></feed>', 'x'), null)

  const work = fromCrossref({ title: ['Layered inference'], author: [{ given: 'Yara', family: 'Lecomte' }], 'container-title': ['Nature'], issued: { 'date-parts': [[2015, 5, 28]] } }, '10.5555/nature99539')
  assert.equal(work.venue, 'Nature')
  assert.equal(work.date, '2015-05-28')

  const bib = toBibtex([{ ...paper, venue: undefined }, work, { kind: 'blog', title: 'A_post & more', authors: ['Petra Vance'], date: '2023-09-14', url: 'https://x.y/z' }])
  assert.match(bib, /@misc\{brandao2017translation,/)
  assert.match(bib, /eprint = \{1706\.90417\}/)
  assert.match(bib, /@article\{lecomte2015layered,\n {2}title = \{Layered inference\}/)
  assert.match(bib, /title = \{A\\_post \\& more\}/)
})

test('capture: evidence quotes are checked against the text', () => {
  const text = paperText([
    'Intro\nCompression follows. Encoder is built on the 12B Tern3.1 K12B diffusion trans-\nformer and keeps its coarse-step and fine-step heads chosen by timestep.',
    'Edges are stable as pseudo labels. We therefore run a single-view edge detection teacher network to mark dense edges per frame and use them as targets.\nReferences\n[1] A. Author. Tern: shared video models. 2025.',
  ])
  assert.match(text, /^--- p\. 1 ---/)
  assert.doesNotMatch(text, /A\. Author/, 'the reference list is dropped')
  assert.equal(quoteMatch(text, 'Encoder is built on the 12B Tern3.1 K12B diffusion transformer'), 'exact', 'hyphenation and line breaks do not matter')
  assert.equal(quoteMatch(text, 'The Encoder is built on the 12B Tern3.1 K12B diffusion transformer and keeps its coarse-step heads'), 'close')
  assert.equal(quoteMatch(text, 'we run a single-view edge detection teacher network to mark dense edges per frame'), 'close', 'a dropped word')
  assert.equal(quoteMatch(text, 'The Encoder is built on the 5B Brindle backbone and keeps its heads chosen by a learned gate'), null, 'a changed fact')
  assert.equal(quoteMatch(text, 'the teacher network to mark dense edges is built on the 12B Tern3.1 K12B diffusion'), null, 'pieces from two passages')
  assert.equal(quoteMatch(text, 'Tern: shared video models'), null, 'a quote from the dropped references')
})

test('library: resolve uses only arXiv and Crossref, and caches', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-lib-'))
  const sql = openStore(dir)
  const calls = []
  const fetch = async url => {
    calls.push(url)
    if (url.startsWith('https://export.arxiv.org/')) return new Response('<feed><entry><title>T</title><published>2020-01-01T00:00:00Z</published><author><name>A B</name></author></entry></feed>')
    if (url.startsWith('https://api.crossref.org/')) return Response.json({ message: { title: ['C'], author: [] } })
    return new Response('', { status: 404 })
  }
  const library = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { fetch })
  try {
    assert.equal((await library.resolve({ arxiv: 'https://arxiv.org/abs/9901.00001v3' })).title, 'T')
    assert.equal((await library.resolve({ arxiv: '9901.00001' })).title, 'T')
    assert.equal(calls.length, 1, 'the second answer comes from the cache')
    assert.equal((await library.resolve({ doi: 'https://doi.org/10.5555/ABC' })).title, 'C')
    assert.equal(calls[1], 'https://api.crossref.org/works/10.5555%2Fabc')
    await assert.rejects(library.resolve({}), /arXiv id or a DOI/)

    // arXiv's API failing: the abstract page's citation tags are used instead.
    const slow = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { fetch: async url => {
      if (url.startsWith('https://export.arxiv.org/')) throw new Error('The operation was aborted due to timeout')
      if (url === 'https://arxiv.org/abs/1706.90417') return new Response(`<html><head><meta name="citation_title" content="Translation Without Recurrence" />
        <meta name="citation_author" content="Brandão, Mateus" /><meta name="citation_date" content="2017/06/12" /><meta name="citation_abstract" content="Recurrent &amp; slow models." /></head></html>`)
      return new Response('', { status: 404 })
    } })
    const fallback = await slow.resolve({ arxiv: '1706.90417' })
    assert.deepEqual([fallback.title, fallback.authors[0], fallback.date, fallback.abstract, fallback.pdfUrl], ['Translation Without Recurrence', 'Mateus Brandão', '2017-06-12', 'Recurrent & slow models.', 'https://arxiv.org/pdf/1706.90417'])
    await assert.rejects(slow.resolve({ arxiv: '9901.99999' }), /no such paper/)
  } finally {
    sql.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('library: save, dedupe, share metadata, scopes', async () => {
  const app = await boot()
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com', 'Owner')
    const friend = client(app.base)
    await friend.register('friend@example.com', 'Friend')

    const { data: lib } = await owner.get('/api/library')
    assert.equal(lib.collections.length, 1)
    assert.equal(lib.collections[0].personal, true)
    const personal = lib.personal

    // The clipper's token can save and list, nothing else.
    const { data: { token } } = await owner.post('/api/tokens', { name: 'clipper', scope: 'library' })
    const bearer = { authorization: `Bearer ${token}` }
    const capture = body => fetch(`${app.base}/api/library/capture`, { method: 'POST', headers: { ...bearer, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    let response = await capture({ item: { kind: 'paper', title: 'Translation Without Recurrence', authors: ['Mateus Brandão'], date: '2017-06-12', ids: { arxiv: '1706.90417v7' }, url: 'https://arxiv.org/abs/1706.90417', tags: ['transformers'] } })
    assert.equal(response.status, 201)
    const first = (await response.json()).item
    assert.equal(first.ids.arxiv, '1706.90417')
    assert.equal(first.collectionId, personal)

    // The same paper again (from its pdf page, with a note) updates the entry instead of duplicating it.
    response = await capture({ item: { kind: 'paper', title: 'Translation Without Recurrence', ids: { arxiv: '1706.90417' }, venue: 'NeurIPS', note: 'read §3', tags: ['attention'] } })
    assert.equal(response.status, 200)
    const merged = (await response.json()).item
    assert.equal(merged.id, first.id)
    assert.equal(merged.venue, 'NeurIPS')
    assert.deepEqual(merged.tags, ['transformers', 'attention'])
    assert.deepEqual(merged.authors, ['Mateus Brandão'], 'what was saved before is kept')

    // The same paper from the publisher's page (DOI and arXiv id): one entry, now known by its DOI.
    response = await capture({ item: { kind: 'paper', title: 'Translation Without Recurrence', ids: { doi: '10.5555/9995222.9995349', arxiv: '1706.90417' } } })
    assert.equal(response.status, 200)
    const byDoi = (await response.json()).item
    assert.equal(byDoi.id, first.id)
    assert.equal(byDoi.key, 'doi:10.5555/9995222.9995349')
    assert.equal((await capture({ item: { kind: 'paper', title: 'x', ids: { arxiv: '1706.90417v2' } } })).status, 200, 'and still found by its arXiv id')

    for (const url of ['/api/projects', '/api/tokens', '/api/account']) {
      assert.equal((await fetch(app.base + url, { headers: bearer })).status, 403, url)
    }
    assert.equal((await fetch(`${app.base}/api/library/collections`, { method: 'POST', headers: { ...bearer, 'content-type': 'application/json' }, body: '{"name":"x"}' })).status, 403)
    const { data: project } = await owner.post('/api/projects', { name: 'P', template: 'blank' })
    assert.equal((await fetch(`${app.base}/api/projects/${project.id}/ontology`, { headers: bearer })).status, 403, 'a library token cannot read the ontology')
    const { data: { token: ontologyToken } } = await owner.post('/api/tokens', { name: 'logger', scope: 'ontology' })
    assert.equal((await fetch(`${app.base}/api/projects/${project.id}/ontology`, { headers: { authorization: `Bearer ${ontologyToken}` } })).status, 200)
    assert.equal((await fetch(`${app.base}/api/library`, { headers: { authorization: `Bearer ${ontologyToken}` } })).status, 403, 'an ontology token cannot read the library')

    // The personal library is never shared.
    assert.equal((await owner.post(`/api/library/collections/${personal}/members`, { email: 'friend@example.com' })).status, 400)

    // A shared collection: members see the metadata; viewers cannot change it.
    const { data: { id: shared } } = await owner.post('/api/library/collections', { name: 'Reading group' })
    assert.equal((await owner.post(`/api/library/items/${first.id}/copy`, { collectionId: shared })).status, 201)
    const copied = (await owner.get(`/api/library/collections/${shared}/items`)).data
    assert.equal(copied.length, 1)
    assert.equal(copied[0].note, undefined, 'a personal note is not copied into a shared collection')
    assert.equal((await friend.get(`/api/library/collections/${shared}/items`)).status, 404)
    const denied = await friend.get(`/api/library/collections/${shared}/export.jsonld`)
    assert.equal(denied.status, 404)
    assert.equal(denied.headers.has('content-disposition'), false)
    assert.equal((await owner.post(`/api/library/collections/${shared}/members`, { email: 'nobody@example.com' })).status, 404)
    const asked = await owner.post(`/api/library/collections/${shared}/members`, { email: 'friend@example.com', role: 'viewer' })
    assert.deepEqual([asked.status, asked.data.pending], [201, true])
    // Asked, not yet in: the collection stays closed to them until they accept, and the owner sees the invitation.
    assert.equal((await friend.get(`/api/library/collections/${shared}/items`)).status, 404)
    assert.deepEqual((await friend.get('/api/library')).data.invitations.map(entry => [entry.name, entry.ownerName, entry.role]), [['Reading group', 'Owner', 'viewer']])
    assert.deepEqual((await owner.get(`/api/library/collections/${shared}/members`)).data.map(member => [member.email, member.pending ?? false]), [['owner@example.com', false], ['friend@example.com', true]])
    assert.equal((await friend.post(`/api/library/invitations/${shared}/accept`)).status, 200)
    assert.deepEqual((await friend.get('/api/library')).data.invitations, [])
    const seen = (await friend.get(`/api/library/collections/${shared}/items`)).data
    assert.equal(seen[0].title, 'Translation Without Recurrence')
    assert.equal(seen[0].addedByName, 'Owner')
    assert.equal((await friend.post(`/api/library/collections/${shared}/items`, { title: 'x', url: 'https://example.com' })).status, 403)
    assert.equal((await owner.post(`/api/library/collections/${shared}/members`, { email: 'friend@example.com', role: 'editor' })).status, 201)
    const { data: added } = await friend.post(`/api/library/collections/${shared}/items`, {
      kind: 'post', title: 'Read the figures first, then the abstract', url: 'https://twitter.com/example_reader/status/9900000000000000417?s=20', authors: ['Example Reader'],
    })
    assert.equal(added.item.key, 'x:9900000000000000417')
    assert.equal((await friend.get('/api/library')).data.collections.length, 2)

    // Links between items, search, BibTeX.
    assert.equal((await friend.post(`/api/library/collections/${shared}/links`, { kind: 'discusses', from: added.item.id, to: copied[0].id })).status, 201)
    assert.equal((await friend.post(`/api/library/collections/${shared}/links`, { kind: 'cites', from: added.item.id, to: first.id })).status, 400, 'both ends must be in the collection')
    assert.equal((await owner.get(`/api/library/collections/${shared}/links`)).data.length, 1)
    assert.equal((await owner.get(`/api/library/collections/${shared}/items?q=figures`)).data.length, 1)
    assert.equal((await owner.get(`/api/library/collections/${shared}/items?kind=paper`)).data.length, 1)
    const bib = await owner.get(`/api/library/collections/${shared}/export.bib`)
    assert.equal(bib.status, 200)
    assert.match(bib.data.toString(), /@inproceedings\{brandao2017translation,[\s\S]*booktitle = \{NeurIPS\}/)
    assert.match(bib.data.toString(), /url = \{https:\/\/x\.com\/example_reader\/status\/9900000000000000417\}/)
    assert.match(bib.headers.get('content-disposition'), /filename\*=UTF-8''Reading%20group\.bib/)

    // Editing: a changed source must not collide with another item; the owner can remove members; a member can leave.
    const { data: edited } = await owner.patch(`/api/library/items/${copied[0].id}`, { note: 'shared note', tags: ['nlp'] })
    assert.equal(edited.note, 'shared note')
    assert.equal((await owner.patch(`/api/library/items/${copied[0].id}`, { url: 'https://x.com/example_reader/status/9900000000000000417', ids: {} })).status, 409)
    assert.equal((await friend.del(`/api/library/collections/${shared}/members/${(await owner.get('/api/me')).data.user.id}`)).status, 403)
    const friendId = (await friend.get('/api/me')).data.user.id
    assert.equal((await friend.del(`/api/library/collections/${shared}/members/${friendId}`)).status, 200)
    assert.equal((await friend.get(`/api/library/collections/${shared}/items`)).status, 404)
    assert.equal((await owner.del(`/api/library/collections/${personal}`)).status, 400)
    assert.equal((await owner.del(`/api/library/collections/${shared}`)).status, 200)
  } finally {
    await app.stop()
  }
})

test('store: tokens table gains the library scope in place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-migrate-'))
  try {
    const db = new DatabaseSync(path.join(dir, 'miraleaf.sqlite'))
    db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, password TEXT, created TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id), main TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'pdflatex', created TEXT NOT NULL, updated TEXT NOT NULL);
      CREATE TABLE tokens (hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('ontology','full')), created TEXT NOT NULL, last_used TEXT);
      INSERT INTO users (id,name,created) VALUES ('u','U','2026');
      INSERT INTO tokens VALUES ('h','t','u',NULL,'old','full','2026',NULL);`)
    db.close()
    const sql = openStore(dir)
    assert.equal(sql.get('SELECT name FROM tokens WHERE id=?', 't').name, 'old')
    sql.run("INSERT INTO tokens VALUES ('h2','t2','u',NULL,'clip','library','2026',NULL)")
    sql.run("DELETE FROM users WHERE id='u'")
    assert.equal(sql.get('SELECT COUNT(*) AS n FROM tokens').n, 0, 'the foreign key still cascades')
    sql.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('library: reading with AI, annotations, concept extraction, projects cite from collections', async () => {
  const { startMockLlm } = await import('./mock-llm.mjs')
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const owner = client(app.base)
    await owner.register('reader@example.com', 'Reader')
    const viewer = client(app.base)
    const member = await viewer.register('viewer@example.com', 'Viewer')
    const { data: { id: shared } } = await owner.post('/api/library/collections', { name: 'Group' })
    await owner.post(`/api/library/collections/${shared}/members`, { email: 'viewer@example.com', role: 'viewer' })
    await viewer.post(`/api/library/invitations/${shared}/accept`)
    const save = body => owner.post(`/api/library/collections/${shared}/items`, body).then(result => result.data.item)
    const paper = await save({ kind: 'paper', title: 'Translation Without Recurrence', authors: ['Mateus Brandão'], date: '2017', ids: { arxiv: '1706.90417' }, abstract: 'We translate without recurrence.' })
    const larch = await save({ kind: 'paper', title: 'LARCH', authors: ['Jared Devine'], date: '2019' })
    assert.equal(paper.citeKey, 'brandao2017translation')
    // A placeholder key (no year yet) settles once the year is known; a real key never changes.
    const bare = await save({ kind: 'paper', title: 'Deep Shortcut Networks', authors: ['Keira Hale'] })
    assert.equal(bare.citeKey, 'halenddeep')
    assert.equal((await owner.patch(`/api/library/items/${bare.id}`, { date: '2016' })).data.citeKey, 'hale2016deep')
    assert.equal((await owner.patch(`/api/library/items/${bare.id}`, { date: '2015' })).data.citeKey, 'hale2016deep')
    await owner.del(`/api/library/items/${bare.id}`)

    // Ask about a passage: the passage, the page text and the metadata go to the model; usage is metered.
    llm.queue({ final: 'The step size is divided by $\\sqrt{n_s}$ (p. 4).' })
    const before = (await owner.get('/api/account')).data.usage.aiTokens
    const { data: answer } = await owner.post(`/api/library/items/${paper.id}/ask`, { question: 'Why divide by sqrt(n_s)?', passage: 'We scale the step size by 1/sqrt(n_s).', context: '--- p. 4 ---\nScaled Step Sizes', page: 4, language: 'en' })
    assert.match(answer.answer, /sqrt\{n_s\}/)
    const request = llm.requests.at(-1).body
    assert.match(request.messages[0].content, /selected-passage page="4"/)
    assert.match(request.messages[0].content, /Translation Without Recurrence/)
    assert.match(request.system, /English/)
    assert.match(request.system, /#page=3/)
    const chat = `/api/library/items/${paper.id}/chat`
    assert.deepEqual((await viewer.get(chat)).data, [])
    assert.deepEqual((await owner.get(`/api/library/items/${larch.id}/chat`)).data, [])
    assert.deepEqual((await owner.get(chat)).data, [{ ...answer, question: 'Why divide by sqrt(n_s)?', page: 4, passage: 'We scale the step size by 1/sqrt(n_s).' }])
    assert.ok((await owner.get('/api/account')).data.usage.aiTokens > before)
    llm.queue({ final: '一个回答' })
    assert.equal((await viewer.post(`/api/library/items/${paper.id}/ask`, { question: '讲了什么？' })).status, 200, 'viewers can ask on their own allowance')
    assert.deepEqual((await viewer.get(chat)).data.map(t => t.answer), ['一个回答'])
    assert.equal((await owner.get(chat)).data.length, 1)

    // Annotations are shared with the collection; only their authors change them.
    const { data: highlight } = await owner.post(`/api/library/items/${paper.id}/annotations`, { page: 4, rects: [[72, 300, 200, 12]], text: 'We scale the step size', note: 'key trick', color: 'green' })
    assert.equal(highlight.authorName, 'Reader')
    assert.equal((await viewer.post(`/api/library/items/${paper.id}/annotations`, { text: 'x' })).status, 403)
    assert.equal((await viewer.get(`/api/library/items/${paper.id}/annotations`)).data[0].note, 'key trick')
    assert.equal((await viewer.patch(`/api/library/annotations/${highlight.id}`, { note: 'mine' })).status, 403)
    assert.equal((await owner.patch(`/api/library/annotations/${highlight.id}`, { note: 'the key trick' })).data.note, 'the key trick')

    // Extraction answers the collection's aspects from the full text, with page-cited evidence checked against it.
    await save({ kind: 'concept', title: 'Self-attention', conceptType: 'method' })
    const { data: aspects } = await owner.call('PUT', `/api/library/collections/${shared}/aspects`, { aspects: [
      { label: '基座模型', question: 'Which pretrained model it builds on', relation: 'builds_on', type: 'model', key: 'base' },
      { label: '镜头运动输入的表示', question: 'How camera motion is represented', relation: 'uses', type: 'representation' },
      { label: 'Training data', question: 'What it trains on', relation: 'trained_on', type: 'dataset', key: 'data' },
    ] })
    assert.deepEqual(aspects.map(aspect => aspect.key), ['base', 'aspect_2', 'data'])
    assert.equal((await viewer.call('PUT', `/api/library/collections/${shared}/aspects`, { aspects })).status, 403)
    const fullText = '--- p. 3 ---\nOur encoder is built on the 12B Tern3.1 K12B diffusion transformer and keeps its coarse-step head.\n--- p. 4 ---\nFor camera control, we write each camera pose as Plücker coordinates, which give the viewing ray of every pixel.'
    llm.queue({ final: 'Here you go:\n```json\n' + JSON.stringify({
      aspects: {
        base: { stated: true, summary: '编码器基于 Tern3.1 K12B。', concepts: [{ name: 'Tern3.1 K12B', type: 'model' }], evidence: [{ page: 3, quote: 'Our encoder is built on the 12B Tern3.1 K12B diffusion transformer' }] },
        aspect_2: { stated: true, summary: '用 Plücker 坐标表示相机位姿。', concepts: [{ name: 'Plücker coordinates', type: 'representation' }, { name: 'self attention', type: 'method' }], evidence: [{ page: 4, quote: 'we write each camera pose as Plücker coordinates, which give the viewing ray' }, { page: 4, quote: 'cameras are written as quaternions with a learned linear head' }] },
        data: { stated: false, summary: '正文未说明训练数据。', concepts: [{ name: 'should be dropped', type: 'dataset' }], evidence: [] },
      },
      concepts: [{ name: 'Transformer', type: 'method', relation: 'proposes' }, { name: '', type: 'x' }],
      links: [{ target: 0, kind: 'related' }, { target: 99, kind: 'cites' }, { target: 1, kind: 'bogus' }],
    }) + '\n```' })
    const { data: proposal } = await owner.post(`/api/library/items/${paper.id}/extract`, { context: fullText })
    assert.equal(proposal.source, 'fulltext')
    const prompt = llm.requests.at(-1).body
    assert.match(prompt.messages[0].content, /镜头运动输入的表示/)
    assert.match(prompt.messages[0].content, /--- p\. 4 ---/)
    assert.match(prompt.system, /THIS source itself/)
    const [base, camera, data] = proposal.facets
    assert.deepEqual(base.concepts.map(concept => [concept.name, concept.relation, concept.type]), [['Tern3.1 K12B', 'builds_on', 'model']])
    assert.equal(base.evidence[0].verified, true)
    assert.deepEqual(camera.evidence.map(quote => quote.verified), [true, false], 'a quote that is not in the text is caught')
    assert.equal(camera.concepts[1].existingId !== null, true, 'an existing concept is reused')
    assert.equal(data.stated, false)
    assert.deepEqual(data.concepts, [], 'nothing is linked for an aspect the text does not state')
    assert.deepEqual(proposal.concepts.map(concept => concept.name), ['Transformer'])
    assert.ok(proposal.links.every(link => link.to !== paper.id))
    assert.equal((await viewer.post(`/api/library/items/${paper.id}/extract`, {})).status, 403)
    const { data: applied } = await owner.post(`/api/library/items/${paper.id}/extract/apply`, { facets: proposal.facets, concepts: proposal.concepts, links: proposal.links.filter(link => link.to === larch.id) })
    assert.equal(applied.created, 3)
    const all = (await owner.get(`/api/library/collections/${shared}/items`)).data
    assert.equal(all.filter(entry => entry.kind === 'concept').length, 4)
    const stored = all.find(entry => entry.id === paper.id).facets
    assert.equal(stored.base.summary, '编码器基于 Tern3.1 K12B。')
    assert.equal(stored.aspect_2.evidence[1].verified, false)
    assert.equal(stored.data.stated, false)
    const edges = (await owner.get(`/api/library/collections/${shared}/links`)).data
    const tern = all.find(entry => entry.title === 'Tern3.1 K12B')
    assert.ok(edges.some(edge => edge.kind === 'builds_on' && edge.from === paper.id && edge.to === tern.id && edge.aspect === 'base'))
    assert.equal(tern.conceptType, 'model')
    // Without full text only the abstract is read, and the answer says so.
    llm.queue({ final: '{"aspects":{}}' })
    assert.equal((await owner.post(`/api/library/items/${larch.id}/extract`, {})).data.source, 'abstract')
    // An answer that is not the expected JSON is retried once, then reported as an error — never as "not stated".
    const calls = llm.requests.length
    llm.queue({ final: '{"aspects": {"base": {"summary": "cut off' })
    const broken = await owner.post(`/api/library/items/${larch.id}/extract`, {})
    assert.equal(broken.status, 502)
    assert.match(broken.data.error, /cut off|不完整/)
    assert.equal(llm.requests.length - calls, 2)
    assert.match(llm.requests.at(-1).body.messages[0].content, /previous answer was cut off/)
    const { data: ld, headers } = await owner.get(`/api/library/collections/${shared}/export.jsonld`)
    assert.match(headers.get('content-type'), /^application\/ld\+json\b/)
    assert.match(headers.get('content-disposition'), /^attachment; filename=("?)library\.jsonld\1$/)
    const node = ld['@graph'].find(entry => entry.name === 'Translation Without Recurrence')
    assert.equal(node['@type'], 'ScholarlyArticle')
    assert.equal(node['sl:proposes'].length, 1)
    assert.equal(node['sl:builds_on'].length, 1)
    assert.match((await owner.get(`/api/library/collections/${shared}/export.bib`)).data.toString(), /^(?![\s\S]*Transformer\})/, 'concepts are not BibTeX entries')

    // A project cites from the collection: library.bib with fixed keys; \cite completion sees them.
    const { data: { id: projectId } } = await owner.post('/api/projects', { name: 'P', template: 'blank' })
    assert.equal((await viewer.post(`/api/projects/${projectId}/library`, { collectionId: shared })).status, 404)
    const { data: mountedBib } = await owner.post(`/api/projects/${projectId}/library`, { collectionId: shared })
    assert.equal(mountedBib.entries, 2)
    const files = (await owner.get(`/api/projects/${projectId}`)).data.files
    const bibFile = files.find(file => file.path === 'library.bib')
    const bib = (await owner.get(`/api/projects/${projectId}/files/${bibFile.id}/raw`)).data.toString()
    // In the conventions of the project's target (plain BibTeX here): a preprint as "arXiv preprint arXiv:…".
    assert.match(bib, /@article\{brandao2017translation,\n {2}title {3}= \{Translation Without Recurrence\},[\s\S]*?journal = \{arXiv preprint arXiv:1706\.90417\}/)
    assert.match(bib, /devine2019larch/)
    const symbols = (await owner.get(`/api/projects/${projectId}/symbols`)).data
    assert.ok(symbols.citations.some(entry => entry.key === 'brandao2017translation'))
    await owner.patch(`/api/library/items/${paper.id}`, { venue: 'NeurIPS' })
    await owner.post(`/api/projects/${projectId}/library/sync`)
    assert.match((await owner.get(`/api/projects/${projectId}/files/${bibFile.id}/raw`)).data.toString(), /@inproceedings\{brandao2017translation,[\s\S]*booktitle = \{Advances in Neural Information Processing Systems\},\n {2}year {6}= \{2017\},\n {2}volume {4}= \{30\}/, 'the key stays when the entry changes; a venue typed as its acronym is written as its proceedings are titled')
    assert.equal((await owner.get(`/api/projects/${projectId}/library`)).data[0].items, 2)
    await owner.del(`/api/projects/${projectId}/library/${shared}`)
    assert.doesNotMatch((await owner.get(`/api/projects/${projectId}/files/${bibFile.id}/raw`)).data.toString(), /@/)
    await owner.del(`/api/library/collections/${shared}/members/${member.id}`)
    assert.equal((await viewer.get(chat)).status, 404)
    await owner.post(`/api/library/collections/${shared}/members`, { email: 'viewer@example.com', role: 'viewer' })
    await viewer.post(`/api/library/invitations/${shared}/accept`)
    assert.deepEqual((await viewer.get(chat)).data, [])
    assert.equal((await owner.get(chat)).data.length, 1)
  } finally {
    await app.stop()
    await llm.close()
  }
})

test('library: full-paper extraction on any paper, its cost counted in the AI usage', async () => {
  const { startMockLlm } = await import('./mock-llm.mjs')
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'k', DEEPSEEK_BASE_URL: llm.url })
  try {
    const user = client(app.base)
    await user.register('reader@example.com', 'Reader')
    const personal = (await user.get('/api/library')).data.personal
    const add = title => user.post(`/api/library/collections/${personal}/items`, { kind: 'paper', title, url: `https://example.org/${encodeURIComponent(title)}` }).then(result => result.data.item)
    const [first, second] = [await add('First paper'), await add('Second paper')]
    const library = (await user.get('/api/library')).data
    assert.deepEqual([library.features.extractions.limit, library.aiRemaining], [null, null], 'no limits on a self-hosted instance')

    // A cut-off answer is an error, never an empty result.
    llm.queue({ final: 'not json' })
    assert.equal((await user.post(`/api/library/items/${first.id}/extract`, {})).status, 502)
    for (const item of [first, second]) {
      llm.queue({ final: '{"aspects":{}}' })
      const before = (await user.get('/api/account')).data.usage.aiTokens
      const read = await user.post(`/api/library/items/${item.id}/extract`, { context: 'x'.repeat(30000) })
      assert.equal(read.status, 200)
      assert.ok(read.data.cost > 0 && read.data.estimate > 10000)
      assert.equal((await user.get('/api/account')).data.usage.aiTokens - before, read.data.cost, 'the reported cost is what was counted')
    }
  } finally {
    await app.stop()
    await llm.close()
  }
})

test('library: a project cites from a collection only while whoever mounted it can read it and is on the project', async () => {
  const app = await boot()
  try {
    const [alice, bob, carol, mallory] = [client(app.base), client(app.base), client(app.base), client(app.base)]
    const ids = {}
    for (const [who, name] of [[alice, 'alice'], [bob, 'bob'], [carol, 'carol'], [mallory, 'mallory']]) ids[name] = (await who.register(`${name}@example.com`)).id
    const shared = (await alice.post('/api/library/collections', { name: 'Lab reading list' })).data.id
    const add = title => alice.post(`/api/library/collections/${shared}/items`, { kind: 'paper', title, authors: ['Ann Author'], date: '2020' })
    await add('Old shared paper')
    for (const [who, email] of [[mallory, 'mallory@example.com'], [carol, 'carol@example.com']]) {
      await alice.post(`/api/library/collections/${shared}/members`, { email, role: 'viewer' })
      await who.post(`/api/library/invitations/${shared}/accept`)
    }
    const bibOf = async (who, projectId) => {
      const file = (await who.get(`/api/projects/${projectId}`)).data.files.find(entry => entry.path === 'library.bib')
      return (await who.get(`/api/projects/${projectId}/files/${file.id}/raw`)).data.toString()
    }

    // Removed from the collection, its mounter's project gets nothing added since: the mount went with the access.
    const own = (await mallory.post('/api/projects', { name: 'Mine', template: 'blank' })).data.id
    assert.equal((await mallory.post(`/api/projects/${own}/library`, { collectionId: shared })).status, 201)
    assert.match(await bibOf(mallory, own), /Old shared paper/)
    await alice.del(`/api/library/collections/${shared}/members/${ids.mallory}`)
    assert.deepEqual((await mallory.get(`/api/projects/${own}/library`)).data, [])
    await add('Idea added after Mallory left')
    assert.equal((await mallory.post(`/api/projects/${own}/library/sync`)).status, 200)
    assert.doesNotMatch(await bibOf(mallory, own), /Idea added after Mallory left|Old shared paper/)

    // An editor who cannot read the collection refreshes what another editor mounted.
    const paper = (await bob.post('/api/projects', { name: 'Paper', template: 'blank' })).data.id
    for (const who of [alice, carol]) {
      const invite = (await bob.post(`/api/projects/${paper}/invites`, { role: 'editor' })).data
      await who.post(`/api/invites/${invite.token}/accept`)
    }
    assert.equal((await alice.post(`/api/projects/${paper}/library`, { collectionId: shared })).status, 201)
    await add('Second idea')
    assert.equal((await bob.post(`/api/projects/${paper}/library/sync`)).status, 200)
    assert.match(await bibOf(bob, paper), /Second idea/)
    // Its mounter leaves the project: an editor who reads the collection and refreshes takes the mount over…
    await bob.del(`/api/projects/${paper}/members/${ids.alice}`)
    await carol.post(`/api/projects/${paper}/library/sync`)
    assert.equal((await bob.get(`/api/projects/${paper}/library`)).data[0].addedBy, ids.carol)
    await add('Third idea')
    await bob.post(`/api/projects/${paper}/library/sync`)
    assert.match(await bibOf(bob, paper), /Third idea/)
    // …and when that one leaves too, a refresh by someone who cannot read it drops it.
    await bob.del(`/api/projects/${paper}/members/${ids.carol}`)
    await add('Fourth idea')
    await bob.post(`/api/projects/${paper}/library/sync`)
    assert.deepEqual((await bob.get(`/api/projects/${paper}/library`)).data, [])
    assert.doesNotMatch(await bibOf(bob, paper), /Fourth idea|Third idea/)
  } finally {
    await app.stop()
  }
})

test('capture: reference lists, numbered and author-year', () => {
  const numbered = parseReferences(['Body text.\nReferences\n[1] Nils Brandt, Marta D. Dvorak, and Aoife Ennis. Lantern: Learned interactive playgrounds. In ICML,\n2024.\n[2] Ruolan Wei, Xinyi Hou, et al. Endless-Rooms: Stretching playable scene models to 1000-frame rollouts. arXiv preprint\narXiv:9902.02393, 2026.\n[3] Emilio Aranda, Josie Wren, Vik-\ntor Petrescu. Chart-free harbor localization: Metric heading relative to a single beacon. In ECCV, 2022.\nA More Ablations\nWe also tried ...'])
  assert.deepEqual(numbered.map(reference => reference.title), ['Lantern: Learned interactive playgrounds', 'Endless-Rooms: Stretching playable scene models to 1000-frame rollouts', 'Chart-free harbor localization: Metric heading relative to a single beacon'])
  assert.equal(numbered[1].arxiv, '9902.02393')
  assert.equal(numbered[2].year, '2022')
  const authorYear = parseReferences(['References\nPhoebe J. Baird, Jonas Becker, Franco Bellini, et al. Lantern 3: A new baseline for scene models, 2025. https:\n//labs.example.org/blog/lantern-3/.\nAnouk Barr, Guoliang Zhu, Dana Trent, Tobias Darnell, and Yves LeClair. Wayfinding scene models. In CVPR,\n2025.\nKexin Zhao et al. arXiv preprint arXiv:9906.26740, 2026a.'])
  assert.deepEqual(authorYear.map(reference => reference.title), ['Lantern 3: A new baseline for scene models', 'Wayfinding scene models', ''])
  assert.equal(authorYear[2].arxiv, '9906.26740', 'an entry with only an identifier is kept by its identifier')
})

test('library: latent relations between papers — citations, shared references, shared concept families', async () => {
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('map@example.com', 'Map')
    const { data: { id: collection } } = await user.post('/api/library/collections', { name: 'World models' })
    const add = body => user.post(`/api/library/collections/${collection}/items`, { kind: 'paper', ...body }).then(result => result.data.item)
    const rooms = await add({ title: 'Endless Rooms with Flexible Controls', ids: { arxiv: '9907.07534' } })
    const harbor = await add({ title: 'HarborWM: Shared Data and Staged Training', ids: { arxiv: '9909.02886' } })
    const marlin = await add({ title: 'Marlin-ROAM: From Sparse-Frame Supervision to Unbounded Scenes', ids: { arxiv: '9908.13546' } })
    const refs = (id, references) => user.call('PUT', `/api/library/items/${id}/references`, { references })
    assert.equal((await refs(harbor.id, [
      { title: 'Lantern 3: A new baseline for scene models', year: '2025' },
      { title: 'Step replay: Closing the train-test gap in autoregressive video models', arxiv: '9906.08009' },
      { title: 'arXiv preprint arXiv:9907.07534', arxiv: '9907.07534' },
      { title: '', year: '2020' },
    ])).data.count, 3, 'an entry with neither title nor identifier is dropped')
    await refs(marlin.id, [
      { title: 'Lantern 3: A new baseline for scene models' },
      // Cited by title here, by arXiv id in HarborWM's list: one work.
      { title: 'Step Replay: Closing the Train-Test Gap in Autoregressive Video Models' },
      { title: 'Endless rooms with flexible controls', year: '2026' },
      { title: 'Something only Marlin cites', arxiv: '9905.00001' },
    ])
    await refs(rooms.id, [{ title: 'Step replay: Closing the train-test gap in autoregressive video models', arxiv: '9906.08009' }])
    // Concepts of one family on both sides, and one exact concept.
    const concept = body => user.post(`/api/library/collections/${collection}/items`, { kind: 'concept', ...body }).then(result => result.data.item)
    const tern4 = await concept({ title: 'Tern3.1-4B', conceptType: 'model', family: 'Tern3.1' })
    const tern12 = await concept({ title: 'Tern 3.1 I2V-K12B', conceptType: 'model', family: 'Tern 3.1' })
    const tidepool = await concept({ title: 'Tidepool', conceptType: 'dataset' })
    const link = (kind, from, to, aspect) => user.post(`/api/library/collections/${collection}/links`, { kind, from, to, aspect })
    await link('builds_on', harbor.id, tern4.id, 'base_model')
    await link('builds_on', marlin.id, tern12.id, 'base_model')
    await link('trained_on', harbor.id, tidepool.id, 'training_data')
    await link('trained_on', marlin.id, tidepool.id, 'training_data')
    // Both "use internal video data": not a shared dependency.
    const internal = await concept({ title: 'internal video data', conceptType: 'dataset' })
    await link('trained_on', marlin.id, internal.id, 'training_data')
    await link('trained_on', rooms.id, internal.id, 'training_data')

    const { data: map } = await user.get(`/api/library/collections/${collection}/relations`)
    assert.equal(map.papers.length, 3)
    const between = (a, b) => map.pairs.find(entry => [entry.a, entry.b].sort().join() === [a, b].sort().join())
    const hm = between(harbor.id, marlin.id)
    assert.deepEqual(hm.shared.map(work => work.title.toLowerCase()).sort(), ['lantern 3: a new baseline for scene models', 'step replay: closing the train-test gap in autoregressive video models'])
    assert.equal(hm.shared.find(work => /step/i.test(work.title)).arxiv, '9906.08009', 'the title-only entry gets the identifier of the other')
    assert.equal(hm.concepts.length, 2)
    const tern = hm.concepts.find(entry => entry.type === 'model')
    assert.equal(tern.same, false, 'Tern3.1-4B and Tern 3.1 I2V-K12B are one family, not one concept')
    assert.deepEqual([...tern.a.names, ...tern.b.names].sort(), ['Tern 3.1 I2V-K12B', 'Tern3.1-4B'])
    assert.deepEqual(tern.a.kinds, ['builds_on'])
    assert.equal(hm.concepts.find(entry => entry.type === 'dataset').same, true)
    assert.deepEqual(between(harbor.id, rooms.id).cites, [{ from: harbor.id, to: rooms.id }], 'cited by arXiv id')
    assert.deepEqual(between(marlin.id, rooms.id).concepts, [], 'generic descriptions link nothing')
    assert.deepEqual(between(marlin.id, rooms.id).cites, [{ from: marlin.id, to: rooms.id }], 'cited by title')
    assert.equal(between(harbor.id, rooms.id).shared.length, 1, 'Step replay, cited by both')
    assert.ok(!map.topWorks.some(work => /Endless rooms/i.test(work.title)), 'library papers are citations, not shared references')
    assert.deepEqual(map.topWorks.find(work => /Step/.test(work.title)).citedBy.length, 3)
    assert.equal(map.papers.find(paper => paper.id === rooms.id).citedInCollection, 2)
    assert.equal((await user.get(`/api/library/collections/${collection}/items`)).data.find(entry => entry.id === harbor.id).referenceCount, 3)
    assert.equal((await user.get(`/api/library/items/${marlin.id}/references`)).data.length, 4)
  } finally {
    await app.stop()
  }
})
