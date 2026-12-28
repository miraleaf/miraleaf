import test from 'node:test'
import assert from 'node:assert/strict'

test('不完整的桌面编译只供本机排错，下次成功后才能替换协作者看到的 PDF', async t => {
  const existing = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => {
    if (existing) Object.defineProperty(globalThis, 'window', existing)
    else delete globalThis.window
  })
  let status = 'partial'
  let published = 0
  const attempted = []
  const bridge = {
    stale: async () => [], apply: async () => {},
    compile: async () => ({ status, durationMs: 5, pages: 2, pdfUrl: 'local:test', issues: [], log: '' }),
    sharedPdf: async () => {
      attempted.push(status)
      return { bytes: new Uint8Array([1, 2, 3]) }
    },
  }
  globalThis.window = { miraleafDesktop: bridge }
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path.endsWith('/manifest')) return Response.json({ files: [], sharePdf: true, pdfCurrent: false, fingerprint: 'demo' })
    if (path.endsWith('/builds')) return Response.json({ status: JSON.parse(options.body).status })
    if (options.method === 'PUT' && path.includes('/pdf?')) published++
    return Response.json({})
  })
  const { compileProject } = await import('../web/src/desktop.js')
  const partial = await compileProject('demo', { share: true })
  assert.equal(partial.status, 'partial')
  assert.equal(partial.pdfUrl, 'local:test')
  assert.deepEqual(attempted, [])
  status = 'success'
  await compileProject('demo', { share: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(attempted, ['success'])
  assert.equal(published, 1)
})
