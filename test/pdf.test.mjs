import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import zlib from 'node:zlib'
import WebSocket from 'ws'
import { boot, client, desktopCompile, localCompiler, waitFor } from './helpers.mjs'
import { createLocalCompiler } from '../desktop/compiler.mjs'

const pdf = text => Buffer.from(`%PDF-1.5\n% ${text}\n%%EOF\n`)

let app
let alice
let bob
let carol
let projectId
const events = []
let socket

test.before(async () => {
  app = await boot()
  alice = client(app.base)
  bob = client(app.base)
  carol = client(app.base)
  await alice.register('alice@example.com', 'Alice')
  await bob.register('bob@example.com', 'Bob')
  await carol.register('carol@example.com', 'Carol')
  projectId = (await alice.post('/api/projects', { name: 'Shared PDF' })).data.id
  for (const [member, role] of [[bob, 'editor'], [carol, 'viewer']]) {
    const invite = await alice.post(`/api/projects/${projectId}/invites`, { role })
    await member.post(`/api/invites/${invite.data.token}/accept`)
  }
  // Bob has the project open in a plain browser: no desktop app, no TeX.
  socket = new WebSocket(`${app.base.replace('http', 'ws')}/events/${projectId}`, { headers: { cookie: bob.cookie } })
  socket.on('message', data => events.push(JSON.parse(data)))
  await new Promise(resolve => socket.on('open', resolve))
})
test.after(async () => { socket.close(); await app.stop() })

const upload = (user, bytes, fingerprint, pages = 3) =>
  user.call('PUT', `/api/projects/${projectId}/pdf?fingerprint=${fingerprint}&pages=${pages}`, bytes, { 'content-type': 'application/pdf' })
const manifest = async () => (await alice.get(`/api/projects/${projectId}/manifest`)).data
const pdfEvents = () => events.filter(event => event.type === 'pdf')

test('nothing is shared until a member compiles', async () => {
  assert.equal((await bob.get(`/api/projects/${projectId}/pdf`)).status, 404)
  const project = (await bob.get(`/api/projects/${projectId}`)).data
  assert.equal(project.pdf, null)
  assert.equal(project.sharePdf, true)
  const current = await manifest()
  assert.match(current.fingerprint, /^[0-9a-f]{64}$/)
  assert.equal(current.pdfCurrent, false)
})

test('a compiled PDF reaches the other members, with who built it and when', async () => {
  const current = await manifest()
  const shared = await upload(alice, pdf('first'), current.fingerprint)
  assert.equal(shared.status, 201)
  assert.deepEqual([shared.data.by.name, shared.data.pages, shared.data.stale, shared.data.originalSize], ['Alice', 3, false, null])
  await waitFor(() => pdfEvents().length === 1)
  assert.equal(pdfEvents()[0].pdf.hash, shared.data.hash)

  const seen = await bob.get(`/api/projects/${projectId}/pdf`)
  assert.equal(seen.status, 200)
  assert.equal(seen.headers.get('content-type'), 'application/pdf')
  assert.deepEqual(seen.data, pdf('first'))
  const again = await bob.call('GET', `/api/projects/${projectId}/pdf`, undefined, { 'if-none-match': seen.headers.get('etag') })
  assert.equal(again.status, 304)
  assert.equal((await carol.get(`/api/projects/${projectId}/pdf`)).status, 200)
  // The same source is already covered: the next desktop app does not need to upload.
  assert.equal((await manifest()).pdfCurrent, true)
})

test('editing the source marks the shared PDF as behind, once', async () => {
  const project = (await alice.get(`/api/projects/${projectId}`)).data
  const main = project.files.find(file => file.path === project.main)
  app.docs.replace(main.id, `${app.docs.text(main.id)}\n% more results\n`)
  await waitFor(() => pdfEvents().length === 2)
  assert.equal(pdfEvents()[1].pdf.stale, true)
  app.docs.replace(main.id, `${app.docs.text(main.id)}% and more\n`)
  assert.equal((await bob.get(`/api/projects/${projectId}`)).data.pdf.stale, true)
  assert.equal(pdfEvents().length, 2)
  assert.equal((await manifest()).pdfCurrent, false)
})

test('the next compile replaces it; the old bytes are collected', async () => {
  const before = (await bob.get(`/api/projects/${projectId}`)).data.pdf.hash
  const shared = await upload(bob, pdf('second'), (await manifest()).fingerprint, 4)
  assert.deepEqual([shared.data.by.name, shared.data.pages, shared.data.stale], ['Bob', 4, false])
  assert.deepEqual((await carol.get(`/api/projects/${projectId}/pdf`)).data, pdf('second'))
  assert.ok(app.blobs.has(before))
  app.blobs.collect()
  assert.ok(!app.blobs.has(before))
  assert.ok(app.blobs.has(shared.data.hash))
})

test('viewers cannot publish, and only PDFs are accepted', async () => {
  const { fingerprint } = await manifest()
  assert.equal((await upload(carol, pdf('vandal'), fingerprint)).status, 403)
  assert.equal((await upload(alice, Buffer.from('<html>not a pdf</html>'), fingerprint)).status, 400)
  assert.equal((await upload(alice, pdf('x'), 'nonsense')).status, 400)
  assert.deepEqual((await bob.get(`/api/projects/${projectId}/pdf`)).data, pdf('second'))
})

test('the owner can turn sharing off, which removes the shared PDF', async () => {
  assert.equal((await bob.patch(`/api/projects/${projectId}`, { sharePdf: false })).status, 403)
  assert.equal((await alice.patch(`/api/projects/${projectId}`, { sharePdf: false })).status, 200)
  await waitFor(() => pdfEvents().at(-1).pdf === null)
  assert.equal((await bob.get(`/api/projects/${projectId}/pdf`)).status, 404)
  const current = await manifest()
  assert.equal(current.sharePdf, false)
  assert.equal((await upload(alice, pdf('third'), current.fingerprint)).status, 409)
  app.blobs.collect()
  assert.equal(app.sql.get('SELECT COUNT(*) AS n FROM blobs b JOIN shared_pdfs s ON s.hash=b.hash').n, 0)
  assert.equal((await alice.patch(`/api/projects/${projectId}`, { sharePdf: true })).status, 200)
  assert.equal((await upload(alice, pdf('third'), current.fingerprint)).status, 201)
})

/** A truecolour PNG of random pixels: like a photo, it does not compress, so only resampling can shrink it. */
function noisePng(width, height) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) randomBytes(width * 3).copy(rows, y * (width * 3 + 1) + 1)
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(zlib.crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}

test('the shared copy is compressed before upload; the local PDF is left alone', async t => {
  const { compiler, tex, root } = await localCompiler()
  try {
    if (!tex.found || !tex.ghostscript) { t.skip('needs a local TeX distribution and Ghostscript'); return }
    if (typeof zlib.crc32 !== 'function') { t.skip('needs zlib.crc32 (Node 22.2+)'); return }
    const heavy = (await alice.post('/api/projects', { name: 'Figures' })).data.id
    await alice.call('POST', `/api/projects/${heavy}/files?path=photo.png`, noisePng(900, 600), { 'content-type': 'application/octet-stream' })
    await alice.post(`/api/projects/${heavy}/files`, { path: 'main.tex', content: '\\documentclass{article}\\usepackage{graphicx}\\begin{document}Figure:\\par\\includegraphics[width=2cm]{photo.png}\\end{document}\n' })
    const built = await desktopCompile(alice, compiler, heavy)
    assert.equal(built.result.status, 'success', built.result.log.slice(-400))

    const local = fs.readFileSync(compiler.pdfPath(heavy))
    const shared = await compiler.sharedPdf(heavy)
    assert.equal(shared.compressed, true)
    assert.equal(shared.originalBytes, local.length)
    // 900 px across 2 cm is over 1100 dpi; at 300 dpi the image is a fraction of the size.
    assert.ok(shared.bytes.length < local.length / 4, `${shared.bytes.length} vs ${local.length}`)
    assert.equal(shared.bytes.subarray(0, 5).toString(), '%PDF-')
    assert.deepEqual(fs.readFileSync(compiler.pdfPath(heavy)), local)
    assert.deepEqual(fs.readdirSync(`${compiler.buildDir(heavy)}/.miraleaf-out`).filter(name => name === 'shared.pdf'), [])

    // Turned off in the settings, or no Ghostscript on the machine: the original goes up unchanged.
    assert.deepEqual((await compiler.sharedPdf(heavy, { compress: false })).bytes, local)
    const bare = createLocalCompiler({ root: `${root}/builds`, toolchain: () => ({ ...tex, ghostscript: null }) })
    assert.deepEqual(await bare.sharedPdf(heavy), { bytes: local, originalBytes: local.length, compressed: false })

    const { fingerprint } = (await alice.get(`/api/projects/${heavy}/manifest`)).data
    const up = await alice.call('PUT', `/api/projects/${heavy}/pdf?fingerprint=${fingerprint}&pages=1&original=${shared.originalBytes}`, shared.bytes, { 'content-type': 'application/pdf' })
    assert.equal(up.status, 201)
    // The server remembers that this is a compressed copy, so the export reminder can say so.
    assert.deepEqual([up.data.size, up.data.originalSize], [shared.bytes.length, local.length])
    const seen = await alice.get(`/api/projects/${heavy}/pdf`)
    assert.equal(createHash('sha256').update(seen.data).digest('hex'), up.data.hash)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
