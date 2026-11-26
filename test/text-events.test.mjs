import test from 'node:test'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { boot, client, waitFor } from './helpers.mjs'

// A file's text changing is told to everyone who shows the project (the `text` event), whoever changed it and how:
// a client that is not on the file's collaboration socket (the Visual page of another tab, the iOS app) reads it again.
// And a block written with the text around it lands where that text stands now, however the file moved meanwhile.

function listen(base, projectId, cookie) {
  const events = []
  const socket = new WebSocket(`${base.replace('http', 'ws')}/events/${projectId}`, { headers: { cookie } })
  socket.on('message', data => events.push(JSON.parse(String(data))))
  return { events, opened: new Promise((resolve, reject) => { socket.on('open', resolve); socket.on('error', reject) }), close: () => socket.close() }
}

test('text changes are announced to the project, and a block is written where it stands now', async () => {
  const app = await boot()
  try {
    const ada = client(app.base)
    const adaUser = await ada.register('ada-text@example.com', 'Ada')
    const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Sync', template: 'paper' })
    const file = (await ada.get(`/api/projects/${projectId}`)).data.files.find(item => item.path === 'sections/method.tex')
    const read = async () => (await ada.get(`/api/projects/${projectId}/files/${file.id}/raw`)).data.toString()
    const splice = body => ada.post(`/api/projects/${projectId}/files/${file.id}/splice`, body)

    // Another device of the same account, showing the project.
    const phone = listen(app.base, projectId, ada.cookie)
    await phone.opened
    const texts = () => phone.events.filter(event => event.type === 'text')

    const before = await read()
    const block = 'We use a masking ratio of $\\rho = 0.75$ as in~\\cite{ito2022mpr}. After\npretraining, the decoder is discarded and a prototype classifier is fitted on\nthe support set.'
    const at = before.indexOf(block)
    assert.ok(at > 0)

    // A block saved (the Visual page, the phone): announced with the file and who did it.
    assert.equal((await splice({ start: at, end: at + block.length, expected: block, text: block.replace('We use', 'We adopt') })).status, 200)
    await waitFor(() => texts().length === 1)
    assert.deepEqual(texts()[0], { type: 'text', fileId: file.id, by: adaUser.id })

    // The file grows above the block on another device. A client that read the file before then saves an insertion at
    // the end of the block, with the offsets it knows and the block as it read it: it lands at the end of the block.
    const known = await read()
    const knownBlock = block.replace('We use', 'We adopt')
    const knownAt = known.indexOf(knownBlock)
    const head = '\\section{Method}'
    assert.equal((await splice({ start: 0, end: head.length, expected: head, text: '\\section{Method and its long new name}' })).status, 200)
    const late = await splice({ start: knownAt, end: knownAt + knownBlock.length, expected: knownBlock, text: `${knownBlock} Added on the phone.` })
    assert.equal(late.status, 200)
    const now = await read()
    assert.ok(now.includes('the support set. Added on the phone.'))
    assert.ok(now.startsWith('\\section{Method and its long new name}'))
    assert.equal(now.length, known.length + ' and its long new name'.length + ' Added on the phone.'.length)
    // What the same insertion does when sent bare, at the offset of the older text: it is written there, inside another word.
    // (The server cannot tell: nothing to compare with. This is why a client sends the text around a change.)
    const stale = now.indexOf('the support set.') + 'the support set.'.length - ' and its long new name'.length
    assert.equal((await splice({ start: stale, end: stale, expected: '', text: '[HERE]' })).status, 200)
    assert.ok(!(await read()).includes('the support set.[HERE]'))

    // The block itself changed elsewhere meanwhile: refused, nothing written.
    const conflicted = await splice({ start: knownAt, end: knownAt + knownBlock.length, expected: knownBlock, text: 'replaced' })
    assert.equal(conflicted.status, 409)
    assert.ok(!(await read()).includes('replaced'))

    // Every one of those writes was announced.
    await waitFor(() => texts().length === 4)
    phone.close()
  } finally {
    await app.stop()
  }
})
