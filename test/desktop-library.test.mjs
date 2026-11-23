import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createPdfStore, isPublicAddress, reusablePassword } from '../desktop/library.mjs'

const pdf = text => Buffer.from(`%PDF-1.4\n% ${text}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`)

/** A publisher (PDFs and a paywall page) and a minimal WebDAV server with Basic auth. */
async function servers() {
  const dav = new Map()
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/paper.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }).end(pdf('paper'))
    if (url.pathname === '/redirect') return res.writeHead(302, { location: '/paper.pdf' }).end()
    if (url.pathname === '/paywall') return res.writeHead(200, { 'content-type': 'text/html' }).end('<html>Sign in</html>')
    if (!url.pathname.startsWith('/dav/')) return res.writeHead(404).end()
    if (req.headers.authorization !== `Basic ${Buffer.from('me:secret').toString('base64')}`) return res.writeHead(401).end()
    const name = url.pathname.slice(5)
    if (req.method === 'MKCOL') { const had = dav.has(name); dav.set(name, null); return res.writeHead(had ? 405 : 201).end() }
    if (req.method === 'PUT') { dav.set(name, body); return res.writeHead(201).end() }
    if (req.method === 'GET') return dav.get(name) ? res.writeHead(200).end(dav.get(name)) : res.writeHead(404).end()
    if (req.method === 'PROPFIND') {
      if (!dav.has(name)) return res.writeHead(404).end()
      const children = [...dav.keys()].filter(key => key.startsWith(name) && key !== name && !key.slice(name.length).includes('/'))
      const xml = `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/${name}</D:href></D:response>${children.map(child => `<D:response><D:href>/dav/${encodeURI(child)}</D:href></D:response>`).join('')}</D:multistatus>`
      return res.writeHead(207, { 'content-type': 'application/xml' }).end(xml)
    }
    res.writeHead(405).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { base: `http://127.0.0.1:${server.address().port}`, dav, close: () => new Promise(resolve => server.close(resolve)) }
}

test('desktop library: local PDF store, imports, WebDAV sync between two computers', async () => {
  const { base, dav, close } = await servers()
  const roots = [fs.mkdtempSync(path.join(os.tmpdir(), 'sl-pdfs-a-')), fs.mkdtempSync(path.join(os.tmpdir(), 'sl-pdfs-b-'))]
  let webdav = null
  // The test's publisher runs on this computer, which a download may not reach by default (see the next test).
  const local = address => address === '127.0.0.1'
  const [a, b] = roots.map(root => createPdfStore({ root: () => root, webdav: () => webdav, allowAddress: local }))
  const server = 'https://miraleaf.example.org'
  try {
    // Download through a redirect; the same bytes for another item share one file.
    const entry = await a.download(server, 'arxiv:1706.03762', `${base}/redirect`)
    assert.equal(entry.size, pdf('paper').length)
    assert.equal(fs.readFileSync(a.pdfPath(entry.hash)).toString(), pdf('paper').toString())
    await a.download(server, 'doi:10.1/copy', `${base}/paper.pdf`)
    assert.equal(fs.readdirSync(path.join(roots[0], 'pdfs')).length, 1)
    assert.deepEqual(Object.keys(await a.status(server, ['arxiv:1706.03762', 'url:none'])), ['arxiv:1706.03762', 'url:none'])
    assert.equal((await a.status(server, ['url:none']))['url:none'], null)
    assert.equal((await a.status('https://other.example', ['arxiv:1706.03762']))['arxiv:1706.03762'], null, 'entries are per server')

    // An item whose identity changed takes its PDF along; an entry already under the new identity is kept; nothing to move is said so.
    await a.download(server, 'title:a draft title', `${base}/paper.pdf`)
    assert.equal(await a.rekey(server, 'title:a draft title', 'title:the final title'), true)
    assert.deepEqual(Object.entries(await a.status(server, ['title:a draft title', 'title:the final title'])).map(([key, value]) => [key, value?.hash ?? null]), [['title:a draft title', null], ['title:the final title', entry.hash]])
    assert.equal((await a.locate(server, 'title:the final title')).key, 'title:the final title')
    assert.equal(await a.rekey(server, 'title:a draft title', 'title:the final title'), false)
    assert.equal(await a.rekey(server, 'title:the final title', 'arxiv:1706.03762'), true, 'the other entry stays as it is')
    assert.equal((await a.status(server, ['title:the final title']))['title:the final title'], null)
    assert.equal(fs.readdirSync(path.join(roots[0], 'pdfs')).length, 1)

    // A paywall's HTML page is refused; an imported file is accepted.
    await assert.rejects(a.download(server, 'doi:10.1/paywalled', `${base}/paywall`), /did not return a PDF/)
    const local = path.join(roots[0], 'mine.pdf')
    fs.writeFileSync(local, pdf('mine'))
    assert.equal((await a.importFile(server, 'doi:10.1/paywalled', local)).source, 'file:mine.pdf')
    fs.writeFileSync(local, 'not a pdf')
    await assert.rejects(a.importFile(server, 'doi:10.1/x', local), /not a PDF/)

    // WebDAV: wrong password is reported; computer A pushes, computer B pulls on sync and on demand.
    webdav = { url: `${base}/dav/`, username: 'me', password: 'wrong' }
    await assert.rejects(a.testWebdav(), /sign-in refused/)
    webdav.password = 'secret'
    assert.equal(await a.testWebdav(), true)
    const pushed = await a.sync()
    assert.equal(pushed.pushed, 3)
    assert.equal([...dav.keys()].filter(key => key.startsWith('pdfs/') && key.endsWith('.pdf')).length, 2)
    assert.equal((await a.sync()).pushed, 0, 'nothing twice')

    const found = await b.locate(server, 'doi:10.1/paywalled')
    assert.ok(found && fs.existsSync(found.file), 'fetched on demand')
    const pulled = await b.sync()
    assert.equal(pulled.pulled, 2)
    assert.ok((await b.status(server, ['arxiv:1706.03762']))['arxiv:1706.03762'])

    // A tampered remote file is rejected.
    const [hashName] = [...dav.keys()].filter(key => key.startsWith('pdfs/') && key.endsWith('.pdf'))
    dav.set(hashName, pdf('tampered'))
    fs.rmSync(path.join(roots[1], 'pdfs'), { recursive: true })
    const third = createPdfStore({ root: () => roots[1], webdav: () => webdav })
    const victims = await Promise.all(['arxiv:1706.03762', 'doi:10.1/paywalled'].map(key => third.locate(server, key)))
    assert.equal(victims.filter(Boolean).length, 1, 'the tampered PDF is not accepted')

    await a.remove(server, 'doi:10.1/copy')
    assert.equal((await a.status(server, ['doi:10.1/copy']))['doi:10.1/copy'], null)
    assert.ok((await a.status(server, ['arxiv:1706.03762']))['arxiv:1706.03762'], 'the shared file stays for the other entry')
  } finally {
    await close()
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true })
  }
})

test('desktop library: a download reaches neither this computer nor its local network, before or after a redirect', async () => {
  const { base, close } = await servers()
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-pdfs-guard-'))
  const server = 'https://miraleaf.example.org'
  try {
    // The address ranges: loopback, private, shared, link-local, unique-local, mapped and NAT64 forms of them; public ones pass.
    for (const address of ['127.0.0.1', '10.0.0.8', '172.16.4.4', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1%en0', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', '2002:c0a8:101::1', 'localhost']) assert.equal(isPublicAddress(address), false, address)
    for (const address of ['8.8.8.8', '151.101.1.1', '198.18.0.5', '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPublicAddress(address), true, address)

    // The real store, the real lookup: the local publisher is refused by address and by name, and nothing is fetched.
    let fetched = 0
    const counting = (url, init) => { fetched += 1; return fetch(url, init) }
    const store = createPdfStore({ root: () => root, fetch: counting })
    await assert.rejects(store.download(server, 'k1', `${base}/paper.pdf`), /refused/)
    await assert.rejects(store.download(server, 'k2', `${base.replace('127.0.0.1', 'localhost')}/paper.pdf`), /refused/)
    await assert.rejects(store.download(server, 'k3', `http://[::ffff:127.0.0.1]:1/paper.pdf`), /refused/)
    await assert.rejects(store.download(server, 'k4', 'http://2130706433/paper.pdf'), /refused/, 'an address written as a number')
    assert.equal(fetched, 0)

    // A public name whose server redirects to this computer: the redirect is checked like the link, and not followed.
    const asked = []
    const publisher = async (url, init) => {
      asked.push([url, init.redirect])
      if (url.startsWith('https://publisher.example/')) return new Response(null, { status: 302, headers: { location: `${base}/paper.pdf` } })
      return fetch(url, init)
    }
    const lookup = async host => (host === 'publisher.example' ? [{ address: '93.184.216.34' }] : [{ address: '127.0.0.1' }])
    const guarded = createPdfStore({ root: () => root, fetch: publisher, lookup })
    await assert.rejects(guarded.download(server, 'k5', 'https://publisher.example/paper.pdf'), /refused/)
    assert.deepEqual(asked, [['https://publisher.example/paper.pdf', 'manual']])
    // A name that answers with a public and a private address is refused as well.
    const mixed = createPdfStore({ root: () => root, fetch: publisher, lookup: async () => [{ address: '93.184.216.34' }, { address: '192.168.0.2' }] })
    await assert.rejects(mixed.download(server, 'k6', 'https://publisher.example/paper.pdf'), /refused/)

    // Where the redirect is allowed, it is followed here (relative Location included), a few times at most.
    const allowed = createPdfStore({ root: () => root, allowAddress: address => address === '127.0.0.1' })
    assert.equal((await allowed.download(server, 'k7', `${base}/redirect`)).size, pdf('paper').length)
    const loop = createPdfStore({ root: () => root, fetch: async () => new Response(null, { status: 301, headers: { location: '/again' } }), lookup: async () => [{ address: '93.184.216.34' }] })
    await assert.rejects(loop.download(server, 'k8', 'https://publisher.example/x'), /too many redirects/)

    // A body larger than allowed is cut off while it is read, whether or not the server says how long it is.
    const endless = () => new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(64 * 1024).fill(37)) } })
    const big = createPdfStore({ root: () => root, maxDownload: 1024 * 1024, fetch: async () => new Response(endless()), lookup: async () => [{ address: '93.184.216.34' }] })
    await assert.rejects(big.download(server, 'k9', 'https://publisher.example/big.pdf'), /larger than/)
  } finally {
    await close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('desktop library: the saved WebDAV password stays with the server and account it was saved for', () => {
  const saved = { url: 'https://dav.example.net/dav/Miraleaf/', username: 'me' }
  assert.equal(reusablePassword(saved, 'secret', { url: 'https://dav.example.net/dav/Other/', username: 'me' }), 'secret', 'another folder on the same server')
  assert.equal(reusablePassword(saved, 'secret', { url: 'https://evil.example/', username: 'me' }), '', 'another server')
  assert.equal(reusablePassword(saved, 'secret', { url: 'https://dav.example.net.evil.example/dav/', username: 'me' }), '')
  assert.equal(reusablePassword(saved, 'secret', { url: 'https://dav.example.net:8443/dav/', username: 'me' }), '', 'another port')
  assert.equal(reusablePassword(saved, 'secret', { url: 'http://dav.example.net/dav/', username: 'me' }), '', 'plain http')
  assert.equal(reusablePassword(saved, 'secret', { url: 'https://dav.example.net/dav/', username: 'someone' }), '', 'another account')
  assert.equal(reusablePassword(null, 'secret', { url: 'https://dav.example.net/dav/', username: 'me' }), '')
  assert.equal(reusablePassword(saved, 'secret', { url: 'not a url', username: 'me' }), '')
})
