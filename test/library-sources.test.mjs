import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { boot, client } from './helpers.mjs'
import { bypassed, outboundFetch, proxyFor } from '../lib/net.mjs'
import { createLibrary } from '../lib/library.mjs'
import { openStore } from '../lib/store.mjs'
import { citeKey, toBibtex } from '../shared/capture.js'
import { chineseFamilyName } from '../shared/surnames.js'
import { parseCitations, untex } from '../shared/ris.js'

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
const close = server => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve) })

test('outbound lookups: which requests go through the proxy the environment names', () => {
  const env = { HTTPS_PROXY: 'http://user:p%40ss@proxy.example:8080', http_proxy: 'proxy.example:3128', NO_PROXY: 'internal.example, .corp.example,*.lab.example' }
  assert.equal(proxyFor('https://openlibrary.org/isbn/1.json', env).host, 'proxy.example:8080')
  assert.equal(proxyFor('http://export.arxiv.org/api/query', env).href, 'http://proxy.example:3128/', 'a proxy given without a scheme is an http proxy')
  for (const exempt of ['https://internal.example/x', 'https://a.corp.example/x', 'https://deep.a.lab.example/x', 'http://localhost:3000/', 'http://127.0.0.1:9/', 'http://[::1]:9/']) assert.equal(proxyFor(exempt, env), null, exempt)
  assert.notEqual(proxyFor('https://notinternal.example/x', env), null, 'a suffix rule needs its dot')
  assert.equal(proxyFor('https://openlibrary.org/', { HTTP_PROXY: 'http://proxy.example:3128' }), null, 'an http proxy alone does not carry https')
  assert.equal(proxyFor('https://openlibrary.org/', { HTTPS_PROXY: 'socks5://127.0.0.1:1080' }), null, 'a SOCKS proxy is not used')
  assert.equal(bypassed('anything.example', '*'), true)
  // Nothing set: the lookups use Node's own fetch.
  assert.equal(outboundFetch({}), globalThis.fetch)
  assert.equal(outboundFetch({ ALL_PROXY: 'socks5h://127.0.0.1:1080' }), globalThis.fetch)
})

test('outbound lookups: a request really goes through the proxy, with its headers, body, redirects and timeout', async () => {
  // The service being looked up, reachable only by name: without the proxy the name does not resolve.
  const service = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.url === '/moved') { res.writeHead(302, { location: '/record?id=7' }).end(); return }
    if (req.url === '/slow') return // never answers
    res.writeHead(200, { 'content-type': 'application/json', 'x-seen-agent': req.headers['user-agent'] ?? '' })
    res.end(JSON.stringify({ url: req.url, method: req.method, body, host: req.headers.host }))
  })
  const servicePort = await listen(service)
  const seen = []
  const proxy = http.createServer((req, res) => {
    // What a forwarding proxy is sent: the whole URL on the request line.
    seen.push({ url: req.url, auth: req.headers['proxy-authorization'] ?? null })
    const target = new URL(req.url)
    const onward = http.request({ host: '127.0.0.1', port: servicePort, path: target.pathname + target.search, method: req.method, headers: { ...req.headers, host: target.host } }, answer => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res) })
    // The request that is abandoned mid-way (the timeout below) ends this side too.
    onward.on('error', () => res.destroy())
    req.pipe(onward)
  })
  const proxyPort = await listen(proxy)
  try {
    const get = outboundFetch({ HTTP_PROXY: `http://reader:secret@127.0.0.1:${proxyPort}` })
    const answer = await get('http://catalogue.invalid/record?id=7', { headers: { 'user-agent': 'Miraleaf library' } })
    assert.equal(answer.status, 200)
    assert.equal(answer.headers.get('x-seen-agent'), 'Miraleaf library')
    assert.deepEqual(await answer.json(), { url: '/record?id=7', method: 'GET', body: '', host: 'catalogue.invalid' })
    assert.deepEqual(seen[0], { url: 'http://catalogue.invalid/record?id=7', auth: `Basic ${Buffer.from('reader:secret').toString('base64')}` })
    // A redirect is followed, through the proxy again.
    assert.equal((await (await get('http://catalogue.invalid/moved')).json()).url, '/record?id=7')
    assert.deepEqual(seen.slice(1).map(entry => entry.url), ['http://catalogue.invalid/moved', 'http://catalogue.invalid/record?id=7'])
    const posted = await (await get('http://catalogue.invalid/find', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'isbn=9787000040700' })).json()
    assert.deepEqual([posted.method, posted.body], ['POST', 'isbn=9787000040700'])
    // A lookup's timeout still ends the request.
    await assert.rejects(get('http://catalogue.invalid/slow', { signal: AbortSignal.timeout(150) }), error => error.name === 'TimeoutError' || error.name === 'AbortError')
    // A host the environment exempts is asked directly.
    const direct = outboundFetch({ HTTP_PROXY: `http://127.0.0.1:${proxyPort}`, NO_PROXY: 'catalogue.invalid' })
    await assert.rejects(direct('http://catalogue.invalid/record'), 'the name does not resolve without the proxy')
  } finally { await close(proxy); await close(service) }
})

test('ISBN: a book the open catalogues hold only romanised is completed from Google Books when the server has a key', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-books-'))
  const sql = openStore(dir)
  const calls = []
  // A made-up book as Open Library holds Chinese ones (romanised title, author and publisher); the Google Books answer is written to its documented shape.
  const openLibrary = { 'ISBN:9787000040700': { title: 'Shi li suan fa jiao cheng', authors: [{ name: 'Wen Ke' }], publishers: [{ name: 'Ji xie gong ye chu ban she' }], publish_places: [{ name: 'Beijing' }], publish_date: '2013' } }
  const details = { 'ISBN:9787000040700': { details: { title: 'Shi li suan fa jiao cheng', edition_name: 'Di 1 ban', languages: [{ key: '/languages/chi' }] } } }
  const english = { 'ISBN:9780000035615': { title: 'Layered Inference', authors: [{ name: 'Iris Goodwin' }], publishers: [{ name: 'MIT Press' }], publish_date: '2016' } }
  const fetch = async url => {
    calls.push(url)
    const { host, searchParams } = new URL(url)
    if (host === 'openlibrary.org') {
      const record = searchParams.get('bibkeys') === 'ISBN:9787000040700' ? (searchParams.get('jscmd') === 'data' ? openLibrary : details) : searchParams.get('bibkeys') === 'ISBN:9780000035615' && searchParams.get('jscmd') === 'data' ? english : {}
      return Response.json(record)
    }
    if (host === 'api.crossref.org') return Response.json({ message: { items: [] } })
    if (host === 'www.googleapis.com') {
      if (searchParams.get('q') === 'isbn:9787000039667') return Response.json({ totalItems: 0 })
      return Response.json({ totalItems: 1, items: [{ volumeInfo: { title: '示例算法教程', subtitle: '原书第3版', authors: ['Tobias H. Corman', '尹建文'], publisher: '机械工业出版社', publishedDate: '2013-01', language: 'zh-CN', industryIdentifiers: [{ type: 'ISBN_13', identifier: '9787000040700' }] } }] })
    }
    return new Response('', { status: 404 })
  }
  const quota = { checkLibraryItems() {}, checkLibrarySharing() {} }
  try {
    // No key: the romanised record is all there is, and Google is not asked.
    const plain = await createLibrary(sql, quota, { fetch }).resolve({ isbn: '978-7-0000-4070-0' })
    assert.deepEqual([plain.title, plain.authors, plain.publisher], ['Shi li suan fa jiao cheng', ['Wen Ke'], 'Ji xie gong ye chu ban she'])
    assert.ok(!calls.some(url => url.includes('googleapis')))
    sql.run('DELETE FROM web_cache')
    // With a key: title, authors and publisher in Chinese; what only Open Library knew is kept.
    const keyed = createLibrary(sql, quota, { fetch, googleBooksKey: 'k/e y' })
    const book = await keyed.resolve({ isbn: '9787000040700' })
    assert.deepEqual([book.type, book.title, book.authors, book.publisher, book.date, book.place, book.edition, book.language, book.ids.isbn],
      ['book', '示例算法教程: 原书第3版', ['Tobias H. Corman', '尹建文'], '机械工业出版社', '2013-01', 'Beijing', 'Di 1 ban', 'zh', '9787000040700'])
    assert.ok(calls.includes('https://www.googleapis.com/books/v1/volumes?q=isbn:9787000040700&maxResults=1&key=k%2Fe%20y'))
    // A book the catalogues know well, in a script they print: Google is not asked.
    const before = calls.length
    assert.equal((await keyed.resolve({ isbn: '9780000035615' })).title, 'Layered Inference')
    assert.ok(!calls.slice(before).some(url => url.includes('googleapis')))
    // A book nobody has: asked, and still not found.
    await assert.rejects(keyed.resolve({ isbn: '9787000039667' }), /no such book/)
    assert.ok(calls.some(url => url.includes('isbn:9787000039667')))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('ISBN: when both catalogues know a book, the publisher\'s record is kept and the other fills what it leaves out', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-books-'))
  const sql = openStore(dir)
  const fixture = name => fs.readFileSync(new URL(`./fixtures/library-import/${name}`, import.meta.url), 'utf8')
  // Both answers are made up, in the shape of the two services' answers for one book.
  const fetch = async url => {
    const { host, searchParams } = new URL(url)
    if (host === 'openlibrary.org') return searchParams.get('jscmd') === 'data' ? new Response(fixture('openlibrary-data-9780000024275.json'), { headers: { 'content-type': 'application/json' } }) : Response.json({ 'ISBN:9780000024275': { details: { edition_name: '2nd ed. 2016', languages: [{ key: '/languages/eng' }] } } })
    if (host === 'api.crossref.org') return new Response(fixture('crossref-isbn-9780000024275.json'), { headers: { 'content-type': 'application/json' } })
    return new Response('', { status: 404 })
  }
  try {
    const book = await createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { fetch }).resolve({ isbn: '9780000024275' })
    // Open Library's record reads "Chartloom2: Layered Graphics for Field Data", "Springer London, Limited": another capital, a subtitle, another publisher's name.
    assert.match(fixture('openlibrary-data-9780000024275.json'), /Chartloom2/)
    assert.deepEqual([book.type, book.title, book.authors, book.publisher, book.place, book.ids], ['book', 'chartloom2', ['Halvard Winther'], 'Springer International Publishing', 'Cham', { isbn: '9780000024275', doi: '10.5555/978-0-0000-2427-5' }])
    assert.deepEqual([book.edition, book.language], ['2nd ed. 2016', 'en'], 'what only Open Library says is added')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('citation keys: a first author written in Chinese characters gives a pinyin family name', () => {
  for (const [name, family] of [['张三', 'zhang'], ['陳大文', 'chen'], ['欧阳文博', 'ouyang'], ['歐陽文博', 'ouyang'], ['欧阳', 'ou'], ['诸葛青', 'zhuge'], ['司马文清', 'sima'], ['曾立安', 'zeng'], ['单晓芳', 'shan'], ['解宁', 'xie'],
    ['仇然', 'qiu'], ['区嘉明', 'ou'], ['查文远', 'zha'], ['朴森', 'piao'], ['覃越', 'qin'], ['翟志远', 'zhai'], ['万俟安', 'moqi'], ['尉迟宁', 'yuchi'], ['长孙文景', 'zhangsun'], ['吕凡', 'lyu'], ['张 三', 'zhang'], ['阿·买买提', 'a']]) {
    assert.equal(chineseFamilyName(name), family, name)
  }
  for (const name of ['Yara Lecomte', 'Zhang San', '', null, '김철수', 'やまだ たろう', '龘某']) assert.equal(chineseFamilyName(name), null, String(name))
  const taken = new Set()
  assert.equal(citeKey({ authors: ['张三', '李四'], date: '2014', title: '基于深度学习的图像识别研究' }, taken), 'zhang2014')
  assert.equal(citeKey({ authors: ['张伟'], date: '2014-05', title: '另一篇论文' }, taken), 'zhang2014b', 'the second of that name and year')
  assert.equal(citeKey({ authors: ['欧阳明'], date: '2020', title: 'Transformer 在中文分词中的应用' }, taken), 'ouyang2020transformer', 'a Latin word in the title is still used')
  assert.equal(citeKey({ editors: ['王芳'], date: '2001', title: '文集' }, taken), 'wang2001')
  // Names in Latin letters are as before; a name the table does not have falls back.
  assert.equal(citeKey({ authors: ['Mateus Brandão'], date: '2017', title: 'Translation Without Recurrence' }, new Set()), 'brandao2017translation')
  assert.equal(citeKey({ authors: ['龘某'], date: '2014', title: '题目' }, new Set()), 'anon2014')
})

/*
 * Synthetic exports in the layouts other tools write: invented records that reproduce what Taylor & Francis's and Scopus's
 * RIS, a RIS file mixing A1 and AU, Refer without a type line and ERIC's MEDLINE export do to a reader.
 */
const exported = name => fs.readFileSync(new URL(`./fixtures/library-import/${name}`, import.meta.url), 'utf8')

test('import: exports in the layouts other tools write', () => {
  // Taylor & Francis puts a line separator (U+2028) inside a title: it must not cut the title off its tag.
  const journal = parseCitations(exported('taylor-francis-style.ris'))
  assert.ok(exported('taylor-francis-style.ris').includes('\u2028'))
  assert.deepEqual([journal.format, journal.items.length, journal.skipped.length], ['ris', 1, 0])
  assert.match(journal.items[0].title, /^From Placeholder to Example Methods for Invented Readers[^]*Synthetic Records: Possible Contributions of Made-Up Research Designs$/)
  assert.deepEqual([journal.items[0].authors, journal.items[0].venue, journal.items[0].volume, journal.items[0].pages, journal.items[0].ids.doi],
    [['Ada Example', 'Bruno Sample'], 'Journal of Example Communication', '30', '99-105', '10.5555/example.2014.000001'])
  // A1 and AU in one record are one list of authors, in the order of the file.
  assert.deepEqual(parseCitations(exported('mixed-author-tags.ris')).items[0].authors, ['Ada Example', 'Bruno Sample', 'Carla Specimen', 'Dmitri Placeholder'])
  // Scopus: \r\n line ends; its second record has no title of its own and is reported, not invented.
  const scopus = parseCitations(exported('scopus-style.ris'))
  assert.ok(exported('scopus-style.ris').includes('\r\n'))
  assert.deepEqual([scopus.items.length, scopus.skipped.map(entry => entry.reason), scopus.items[0].authors.length, scopus.items[0].date], [1, ['untitled'], 6, '2008'])
  // Refer without a type line (%0), as tools older than EndNote wrote it.
  const refer = parseCitations(exported('refer-untyped.txt'))
  assert.deepEqual([refer.format, refer.items.map(item => [item.title, item.authors, item.date])], ['endnote', [['Example crop trials', ['A. B. Example'], '1891']]])
  // The MEDLINE layout from ERIC: no PMID, full names, a dissertation and a book.
  const eric = parseCitations(exported('eric-style.nbib'))
  assert.deepEqual([eric.format, eric.items.map(item => [item.type, item.title.slice(0, 34), item.authors[0]])],
    ['medline', [['thesis', 'Synthetic Checks of Robustness in ', 'Ada Example'], ['book', 'Invented Teaching Strategies for E', 'Bruno Q. Sample']]])
  assert.equal(eric.items[0].publisher, 'ProQuest LLC')
  // Letters BibTeX files spell as commands.
  assert.equal(untex(String.raw`T{\'\i}u pr{\'o}fd{\ae}mi me{\dh} {\th}{\'a}ttum`), 'Tíu prófdæmi með þáttum')
})

test('BibTeX: what the GB/T 7714 styles read — the entry\'s language, and the day an online source was read', () => {
  // Checked against gbt7714-numerical in TeX Live 2022: langid = {chinese} prints "等" where an entry without it prints "et al.",
  // and urldate is printed as the access date of an [EB/OL] entry.
  const bib = toBibtex([
    { kind: 'paper', type: 'article', citeKey: 'zhang2020', title: '基于深度学习的图像识别', authors: ['张三', '李四'], venue: '计算机学报', date: '2020', language: 'zh' },
    { kind: 'paper', type: 'article', citeKey: 'lecomte2015layered', title: 'Layered inference', authors: ['Yara Lecomte'], venue: 'Nature', date: '2015', language: 'en-US' },
    { kind: 'paper', type: 'article', citeKey: 'nolang', title: 'No language known', authors: ['A. Author'], venue: 'J', date: '2001', url: 'https://example.org/p', capturedAt: '2026-11-22T10:00:00.000Z' },
    { kind: 'page', citeKey: 'page', title: 'A web page', url: 'https://example.org/page', capturedAt: '2026-11-22T10:00:00.000Z', language: 'en' },
  ])
  assert.match(bib, /@article\{zhang2020,[^@]*langid = \{chinese\}/)
  assert.match(bib, /@article\{lecomte2015layered,[^@]*langid = \{english\}/)
  assert.doesNotMatch(bib.split('@article{nolang')[1].split('@misc')[0], /langid|urldate/, 'no language known, and a paper is not an online source')
  assert.match(bib, /@misc\{page,[^@]*url = \{https:\/\/example\.org\/page\},\n {2}urldate = \{2026-11-22\},\n {2}langid = \{english\}/)
})

test('library: two works with one title stay two entries; the same work saved twice stays one', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    await alice.register('alice-titles@example.com', 'Alice')
    const collection = (await alice.get('/api/library')).data.personal
    const save = async item => { const result = await alice.post(`/api/library/collections/${collection}/items`, { kind: 'paper', ...item }); assert.ok(result.status < 300, JSON.stringify(result.data)); return result.data }
    const titles = async () => { const { data } = await alice.get(`/api/library/collections/${collection}/items`); return (data.items ?? data).filter(item => item.title === 'Preface').length }

    const first = await save({ title: 'Preface', authors: ['Ada Lowell'], date: '2019', venue: 'A Handbook' })
    assert.equal(first.created, true)
    // Another author: another work.
    const second = await save({ title: 'Preface', authors: ['Greta Hooper'], date: '2021', venue: 'Another Handbook' })
    assert.equal(second.created, true)
    assert.notEqual(second.item.id, first.item.id)
    assert.equal(await titles(), 2)
    assert.notEqual(second.item.citeKey, first.item.citeKey)
    // Either saved again, however the name is written, is the entry it already is.
    assert.deepEqual([(await save({ title: 'Preface', authors: ['Hooper, G.'], date: '2021' })).item.id, (await save({ title: 'preface', authors: ['A. Lowell'], note: 'seen again' })).item.id], [second.item.id, first.item.id])
    // A record that names nobody is taken for the first of that title, as before.
    const bare = await save({ title: 'Preface' })
    assert.deepEqual([bare.created, bare.item.id], [false, first.item.id])
    // A third author: a third entry.
    const third = await save({ title: 'Preface', authors: ['Katrin Johansen'], date: '2021' })
    assert.equal(third.created, true)
    assert.equal(await titles(), 3)
    // Editing the second one does not collide with the first.
    const edited = await alice.patch(`/api/library/items/${second.item.id}`, { note: 'the one from 2021' })
    assert.equal(edited.status, 200, JSON.stringify(edited.data))
    assert.equal((await save({ title: 'Preface', authors: ['Greta Hooper'], date: '2021' })).item.id, second.item.id, 'and it is still found')
    // An identity that changes is told with the answer (a PDF kept on a computer is filed under it): a title edited on an
    // item that has nothing else to go by, and a DOI learned by saving the work again. An edit that keeps it says nothing.
    const draft = await save({ title: 'A working title', authors: ['Mara Jacobs'] })
    const renamed = await alice.patch(`/api/library/items/${draft.item.id}`, { title: 'The final title' })
    assert.deepEqual([renamed.status, renamed.data.previousKey, renamed.data.key], [200, draft.item.key, 'title:the final title'])
    assert.equal((await alice.patch(`/api/library/items/${draft.item.id}`, { note: 'unchanged identity' })).data.previousKey, undefined)
    const preprint = await save({ title: 'A preprint', authors: ['Mara Jacobs'], ids: { arxiv: '9901.00001' } })
    const learned = await save({ title: 'A preprint', authors: ['Mara Jacobs'], ids: { arxiv: '9901.00001', doi: '10.5555/final' } })
    assert.deepEqual([learned.created, learned.item.id, learned.previousKey, learned.item.key], [false, preprint.item.id, 'arxiv:9901.00001', 'doi:10.5555/final'])
    assert.equal((await save({ title: 'A preprint', ids: { doi: '10.5555/final' } })).previousKey, undefined)
    // No author on either side: years far apart are two works, a preprint and its publication a year later are one.
    const report = await save({ title: 'Annual report', date: '2010' })
    assert.equal((await save({ title: 'Annual report', date: '2011' })).item.id, report.item.id)
    assert.equal((await save({ title: 'Annual report', date: '2020' })).created, true)
    // Chinese names: two people, two entries; the same person, one.
    const zh = await save({ title: '前言', authors: ['张三'], date: '2015' })
    assert.equal((await save({ title: '前言', authors: ['李四'], date: '2015' })).created, true)
    assert.equal((await save({ title: '前言', authors: ['张三'], date: '2015' })).item.id, zh.item.id)
    // The same person once in characters and once in pinyin (a CNKI export and a Crossref record of one paper) is one entry,
    // whichever came first and however the pinyin name is ordered; a different family name is still another work.
    assert.deepEqual([(await save({ title: '前言', authors: ['Zhang San'], date: '2015' })).item.id, (await save({ title: '前言', authors: ['Zhang, S.'], date: '2015' })).item.id], [zh.item.id, zh.item.id])
    const pinyin = await save({ title: '后记', authors: ['Ouyang Wenbo'], date: '2016' })
    assert.equal((await save({ title: '后记', authors: ['欧阳文博'], date: '2016' })).item.id, pinyin.item.id)
    assert.equal((await save({ title: '后记', authors: ['欧阳清'], date: '2016' })).item.id, pinyin.item.id, 'one family name is one person here, as with Latin names')
    assert.equal((await save({ title: '后记', authors: ['欧 阳'], date: '2016' })).created, true, '欧 is another family name than 欧阳')
  } finally { await app.stop() }
})
