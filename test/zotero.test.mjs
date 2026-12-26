import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createPdfStore } from '../desktop/library.mjs'
import { createZoteroReader, parseZoteroName, unzip } from '../desktop/zotero.mjs'
import { RULES, createWebdavLimiter } from '../desktop/webdav-limit.mjs'
import { fromPage, metaTags, paperIdsInText, snapshotPaper, titleOverlap } from '../shared/capture.js'
import { boot, client } from './helpers.mjs'

const pdf = text => Buffer.from(`%PDF-1.4\n% ${text}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`)

/** A zip archive as Zotero writes it (deflated unless `stored`), with a data descriptor flag like most writers. */
function zip(files, { stored = false } = {}) {
  const locals = []
  const central = []
  let offset = 0
  for (const { name, bytes } of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const data = stored ? bytes : deflateRawSync(bytes)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x0800, 6); header.writeUInt16LE(stored ? 0 : 8, 8)
    header.writeUInt32LE(crc32(bytes), 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(bytes.length, 22); header.writeUInt16LE(nameBytes.length, 26)
    locals.push(header, nameBytes, data)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8); entry.writeUInt16LE(stored ? 0 : 8, 10)
    entry.writeUInt32LE(crc32(bytes), 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(bytes.length, 24); entry.writeUInt16LE(nameBytes.length, 28); entry.writeUInt32LE(offset, 42)
    central.push(entry, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const prop = '<properties version="1"><mtime>1767000000123</mtime><hash>0f1e2d3c4b5a69788796a5b4c3d2e1f0</hash></properties>'

/** A WebDAV server holding a Zotero folder (/dav/zotero/) and an empty one (/dav/other/); every method is logged. */
async function davServer(zoteroFiles) {
  const methods = []
  const folders = { 'zotero/': new Map(Object.entries(zoteroFiles)), 'other/': new Map() }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    methods.push(`${req.method} ${url.pathname}`)
    if (req.headers.authorization !== `Basic ${Buffer.from('me:secret').toString('base64')}`) return res.writeHead(401).end()
    const [, folder, name = ''] = url.pathname.match(/^\/dav\/([^/]+\/)(.*)$/) ?? []
    const files = folders[folder]
    if (!files) return res.writeHead(404).end()
    if (req.method === 'PROPFIND' && !name) {
      const xml = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/${folder}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>${[...files].map(([file, bytes]) => `<d:response><d:href>/dav/${folder}${encodeURIComponent(file)}</d:href><d:propstat><d:prop><d:getcontentlength>${Buffer.byteLength(bytes)}</d:getcontentlength></d:prop></d:propstat></d:response>`).join('')}</d:multistatus>`
      return res.writeHead(207, { 'content-type': 'application/xml' }).end(xml)
    }
    if (req.method === 'GET' && files.has(name)) return res.writeHead(200).end(files.get(name))
    res.writeHead(req.method === 'GET' ? 404 : 403).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { base: `http://127.0.0.1:${server.address().port}/dav`, methods, close: () => new Promise(resolve => server.close(resolve)) }
}

test('zotero: file names → title, authors, year', () => {
  assert.deepEqual(parseZoteroName('Tan et al. - 2025 - GS-V2 Graph Sketching as Verification.pdf'), { title: 'GS-V2 Graph Sketching as Verification', authors: ['Tan'], date: '2025', partialAuthors: true })
  assert.deepEqual(parseZoteroName('Brandão and Solheim - 2017 - Translation Without Recurrence.pdf'), { title: 'Translation Without Recurrence', authors: ['Brandão', 'Solheim'], date: '2017', partialAuthors: false })
  assert.equal(parseZoteroName('Lund - 2018 - Tide Tables - Can mills run on their own forecasts.pdf').title, 'Tide Tables - Can mills run on their own forecasts')
  assert.deepEqual(parseZoteroName('张三 等 - 2024 - 大语言模型综述.pdf').authors, ['张三'])
  assert.deepEqual(parseZoteroName('Full Text PDF.pdf'), { title: 'Full Text PDF', authors: [] })
  assert.deepEqual(parseZoteroName('Some Title - with a dash.pdf'), { title: 'Some Title - with a dash', authors: [] })
  assert.deepEqual(parseZoteroName('Iwata et al. - A wearable posture tracking dataset for work-.pdf'), { title: 'A wearable posture tracking dataset for work-', authors: ['Iwata'], partialAuthors: true })
  assert.deepEqual(parseZoteroName('9904.08821.pdf'), { title: '9904.08821', authors: [] })
})

test('Zotero WebDAV through stdio MCP reads attachments and checkpoints a completed import', async t => {
  const fixture = pdf('synthetic webdav test')
  const { base, methods, close } = await davServer({
    'AAAA1111.zip': zip([{ name: 'Cedar - 2024 - Synthetic coastal maps.pdf', bytes: fixture }]),
    'AAAA1111.prop': prop,
    'BBBB2222.zip': zip([{ name: 'draft.html', bytes: Buffer.from('<meta name="citation_title" content="Synthetic drift model"><meta name="og:url" content="https://example.test/drift">') }]),
    'BBBB2222.prop': prop,
    'CCCC3333.zip': zip([{ name: 'notes.txt', bytes: Buffer.from('Synthetic note') }]),
    'CCCC3333.prop': prop,
  })
  t.after(close)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-dav-mcp-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('webdav-mcp@example.test', 'WebDAV importer')
  const { data: { token } } = await user.post('/api/tokens', { name: 'WebDAV MCP', scope: 'agent' })
  const mcp = new Client({ name: 'test-webdav-import', version: '0' })
  t.after(() => mcp.close())
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL('../bin/miraleaf-library-mcp.mjs', import.meta.url))],
    env: { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: token, MIRALEAF_LIBRARY_DIR: root,
      MIRALEAF_ZOTERO_WEBDAV_URL: `${base}/zotero/`, MIRALEAF_ZOTERO_WEBDAV_USER: 'me', MIRALEAF_ZOTERO_WEBDAV_PASSWORD: 'secret' },
  }))
  async function run(args) {
    const response = await mcp.callTool({ name: 'library_import_zotero', arguments: { source: 'webdav', ...args } })
    assert.equal(response.isError, false, response.content[0].text)
    return JSON.parse(response.content[0].text)
  }
  assert.equal((await run({ preview: true })).pending, 3)
  assert.ok(methods.every(line => line.startsWith('PROPFIND')))
  const result = await run({})
  assert.deepEqual([result.imported.length, result.skipped, result.remaining, result.failed.length], [2, 1, 0, 0])
  assert.deepEqual(result.imported.map(entry => entry.pdf), [true, false])
  const { data: items } = await user.get(`/api/library/collections/${result.collectionId}/items`)
  assert.deepEqual(items.map(item => item.title).sort(), ['Synthetic coastal maps', 'Synthetic drift model'])
  assert.equal((await run({})).pending, 0)
  assert.equal(methods.filter(line => line.startsWith('GET')).length, 3)
  assert.ok(methods.every(line => /^(PROPFIND|GET) /.test(line)))
})

test('zotero: unzip stored and deflated entries', () => {
  for (const stored of [false, true]) {
    const files = unzip(zip([{ name: 'a 论文.pdf', bytes: pdf('one') }, { name: 'dir/', bytes: Buffer.alloc(0) }, { name: 'b.txt', bytes: Buffer.from('hello') }], { stored }))
    assert.deepEqual(files.map(file => file.name), ['a 论文.pdf', 'b.txt'])
    assert.equal(files[0].bytes.toString(), pdf('one').toString())
  }
  assert.throws(() => unzip(Buffer.from('not a zip')), /not a zip/)
})

test('zotero: reading a WebDAV folder only reads, and its PDFs land in the local store', async () => {
  const one = pdf('gs-v2')
  const { base, methods, close } = await davServer({
    'lastsync.txt': '1767000000',
    'AAAA1111.zip': zip([{ name: 'Tan et al. - 2025 - GS-V2 Graph Sketching as Verification.pdf', bytes: one }]),
    'AAAA1111.prop': prop,
    'BBBB2222.zip': zip([{ name: '2505.html', bytes: Buffer.from('<html><meta name="citation_title" content="A Paper"></html>') }]),
    'BBBB2222.prop': prop,
    'DDDD4444.zip': zip([{ name: 'notes.docx', bytes: Buffer.from('PK word') }]),
    'DDDD4444.prop': prop,
    'CCCC3333.zip': zip([{ name: 'orphan.pdf', bytes: pdf('no prop') }]),
  })
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-zotero-'))
  try {
    await assert.rejects(createZoteroReader({ config: { url: `${base}/zotero/`, username: 'me', password: 'wrong' } }).list(), /sign-in refused \(401\)/)
    await assert.rejects(createZoteroReader({ config: { url: `${base}/other/`, username: 'me', password: 'secret' } }).list(), /does not look like a Zotero/)

    const reader = createZoteroReader({ config: { url: `${base}/zotero`, username: 'me', password: 'secret' } })
    const list = await reader.list()
    assert.deepEqual(list.map(entry => entry.key), ['AAAA1111', 'BBBB2222', 'DDDD4444'], 'a zip without its .prop is not an attachment')
    const found = await reader.read('AAAA1111')
    assert.equal(found.name, 'Tan et al. - 2025 - GS-V2 Graph Sketching as Verification.pdf')
    assert.deepEqual(await reader.read('BBBB2222'), { snapshot: '<html><meta name="citation_title" content="A Paper"></html>' }, 'a web snapshot comes back as its page')
    assert.equal(await reader.read('DDDD4444'), null, 'neither a PDF nor a page')
    await assert.rejects(reader.read('../x'), /bad Zotero key/)
    assert.ok(methods.every(line => /^(PROPFIND|GET) /.test(line)), `only reads: ${methods.join(', ')}`)

    // Into the store: bytes first, then the entry once the item exists; a record makes a second run skip it.
    const store = createPdfStore({ root: () => root, webdav: () => null })
    const { hash, size } = await store.put(found.bytes)
    assert.equal(size, one.length)
    await assert.rejects(store.put(Buffer.from('<html>')), /not a PDF/)
    await assert.rejects(store.attach('https://s.example', 'title:x', 'f'.repeat(64), 'zotero:X'), /no such PDF/)
    const entry = await store.attach('https://s.example', 'title:gs v2', hash, 'zotero:AAAA1111')
    assert.equal(entry.size, one.length)
    assert.equal((await store.locate('https://s.example', 'title:gs v2')).hash, hash)
    const source = `zotero:${base}/zotero/`
    assert.deepEqual(await store.importRecord(source), {})
    await store.saveImportRecord(source, { AAAA1111: { size: list[0].size, hash, name: found.name } })
    assert.equal((await store.importRecord(source)).AAAA1111.hash, hash)
    assert.deepEqual(await store.importRecord('zotero:elsewhere'), {})
  } finally {
    await close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('zotero: a busy server (503) is retried through the limiter, then reported as busy', async () => {
  let refusals = 2
  const server = http.createServer((req, res) => {
    if (refusals > 0) { refusals -= 1; return res.writeHead(503).end() }
    res.writeHead(200).end(zip([{ name: 'a.pdf', bytes: pdf('a') }]))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/dav/zotero/`
  const limiter = createWebdavLimiter({ rules: () => ({ ...RULES.default, backoff: 10, retries: 3 }) })
  try {
    assert.equal((await createZoteroReader({ fetch: limiter.wrap(globalThis.fetch), config: { url } }).read('AAAA1111')).name, 'a.pdf')
    refusals = 10
    await assert.rejects(createZoteroReader({ fetch: limiter.wrap(globalThis.fetch), config: { url } }).read('AAAA1111'), error => error.busy === true && /limiting requests/.test(error.message))
  } finally { await new Promise(resolve => server.close(resolve)) }
})

test('zotero: Miraleaf sync refuses a Zotero folder as its own WebDAV folder', async () => {
  const { base, methods, close } = await davServer({ 'AAAA1111.zip': zip([{ name: 'x.pdf', bytes: pdf('x') }]), 'AAAA1111.prop': prop })
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-zotero-'))
  try {
    const store = createPdfStore({ root: () => root, webdav: () => ({ url: `${base}/zotero/`, username: 'me', password: 'secret' }) })
    await assert.rejects(store.testWebdav(), /library_import_zotero/)
    assert.ok(!methods.some(line => line.startsWith('MKCOL')), 'nothing created in the Zotero folder')
  } finally {
    await close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('zotero: an arXiv abstract snapshot gives the paper', () => {
  const html = '<html><head><meta name="citation_title" content="GS-V2: Graph Sketching as Verification"><meta name="citation_author" content="Tan, Weiling"><meta name="citation_author" content="Zhou, Minghui"><meta name="citation_date" content="2025/05/12"><meta name="citation_arxiv_id" content="9905.02387"><meta property="og:url" content="https://arxiv.org/abs/9905.02387v1"></head></html>'
  const page = fromPage({ url: 'https://arxiv.org/abs/9905.02387v1', metas: metaTags(html) })
  assert.equal(page.kind, 'paper')
  assert.equal(page.title, 'GS-V2: Graph Sketching as Verification')
  assert.equal(page.authors.length, 2)
  assert.equal(page.ids.arxiv, '9905.02387')
})

test('zotero: SingleFile snapshots (no meta tags) still name their paper', () => {
  const abs = '<!DOCTYPE html> <html style lang=en><!-- Page saved with SingleFile url: https://arxiv.org/abs/9905.22617 saved date: Thu Jun 05 2025 --><meta charset=utf-8> <title>[9905.22617] The Plateau Mechanism of Curriculum Learning for Planning Language Models</title><link rel=canonical href=https://arxiv.org/abs/9905.22617>'
  assert.deepEqual((({ metas, ...rest }) => rest)(snapshotPaper(abs)), { url: 'https://arxiv.org/abs/9905.22617', arxiv: '9905.22617', doi: null, title: 'The Plateau Mechanism of Curriculum Learning for Planning Language Models' })
  const viewer = '<html><!-- Page saved with SingleFile url: https://arxiv.org/pdf/9909.16197v1 saved date: Sun Oct 05 2025 --><meta charset=utf-8><link rel=canonical href=https://arxiv.org/pdf/9909.16197v1>'
  assert.equal(snapshotPaper(viewer).arxiv, '9909.16197')
  assert.equal(snapshotPaper('<html><!-- Page saved with SingleFile url: https://dl.acm.org/doi/10.5555/9992500.9930701 --><title>Paper</title>').doi, '10.5555/9992500.9930701')
  assert.deepEqual([snapshotPaper('<html><title>Some blog</title></html>').arxiv, snapshotPaper('<html><title>Some blog</title></html>').doi], [null, null])
})

test('zotero: arXiv id and DOI on a first page; title agreement', () => {
  assert.deepEqual(paperIdsInText('GS-V2: Graph Sketching as Verification\narXiv:9905.02387v1 [cs.CL] 12 May 2025'), { arxiv: '9905.02387', doi: null })
  assert.deepEqual(paperIdsInText('Proc. KDD. https://doi.org/10.5555/9992500.9930701.'), { arxiv: null, doi: '10.5555/9992500.9930701' })
  assert.deepEqual(paperIdsInText('no identifiers here'), { arxiv: null, doi: null })
  assert.equal(titleOverlap('GS-V2 Graph Sketching as Verification', 'GS-V2: Graph Sketching as Verification'), 1)
  assert.ok(titleOverlap('Translation Without Recurrence', 'Deep Shortcut Networks for Image Recognition') < 0.3)
})
