import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createPdfStore } from '../desktop/library.mjs'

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
  const [a, b] = roots.map(root => createPdfStore({ root: () => root, webdav: () => webdav }))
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
