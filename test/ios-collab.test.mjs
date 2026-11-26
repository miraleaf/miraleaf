import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { boot, client, waitFor } from './helpers.mjs'

// The iOS app's collaboration code (ios/core/collab.js) as the app runs it — the bundle in a bare JavaScript context,
// with nothing of a browser or of Node but what ios/core/prelude.js gives — against a real server: it is one more
// editor of a file, letter by letter both ways.

const root = fileURLToPath(new URL('..', import.meta.url))
const built = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-ios-core-'))
execFileSync(process.execPath, [path.join(root, 'ios/build-core.mjs'), built], { cwd: root, stdio: 'ignore' })

/** One phone: its own JavaScript context (as JavaScriptCore gives the app) and a socket per file. */
function phone(base, cookie, user) {
  const context = vm.createContext({ __random: n => [...crypto.randomBytes(n)] })
  vm.runInContext(fs.readFileSync(path.join(built, 'prelude.js'), 'utf8'), context)
  vm.runInContext(fs.readFileSync(path.join(built, 'core.js'), 'utf8'), context)
  const call = (name, ...args) => JSON.parse(context.MiraleafCollab.call(name, JSON.stringify(args)))
  const sockets = new Map()
  const seen = new Map()
  return {
    call,
    seen: fileId => seen.get(fileId) ?? [],
    async open(fileId) {
      // The document first: the server speaks as soon as the socket opens.
      const hello = call('open', fileId, user)
      const socket = new WebSocket(`${base.replace('http', 'ws')}/collab/${fileId}`, { headers: { cookie } })
      socket.binaryType = 'arraybuffer'
      sockets.set(fileId, socket)
      seen.set(fileId, [])
      const send = messages => { for (const message of messages) socket.send(Buffer.from(message, 'base64')) }
      socket.on('message', data => {
        const result = call('receive', fileId, Buffer.from(data).toString('base64'))
        send(result.send)
        if (result.changed) seen.get(fileId).push(result.text)
      })
      await new Promise((resolve, reject) => { socket.on('open', resolve); socket.on('error', reject) })
      send(hello)
      await waitFor(() => call('synced', fileId))
      // What is counted from here on is what others do, not the file arriving.
      seen.set(fileId, [])
    },
    /** Typed on the phone: sent at once (while the socket is down it stays in the document). */
    type(fileId, start, remove, insert) {
      const messages = call('edit', fileId, start, remove, insert)
      const socket = sockets.get(fileId)
      if (socket?.readyState === WebSocket.OPEN) for (const message of messages) socket.send(Buffer.from(message, 'base64'))
    },
    /** The network goes: the socket is closed under the app, which keeps the document. */
    async drop(fileId) {
      const socket = sockets.get(fileId)
      sockets.delete(fileId)
      socket.removeAllListeners('message')
      socket.terminate()
      call('offline', fileId)
    },
    cursor(fileId, anchor, head) { for (const message of call('cursor', fileId, anchor, head)) sockets.get(fileId).send(Buffer.from(message, 'base64')) },
    close() { for (const socket of sockets.values()) socket.close() },
  }
}

test('the phone is one more editor of a file: every letter, both ways, merged', async () => {
  const app = await boot()
  try {
    const ada = client(app.base)
    const adaUser = await ada.register('ada-collab@example.com', 'Ada')
    const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Collab', template: 'paper' })
    const file = (await ada.get(`/api/projects/${projectId}`)).data.files.find(item => item.path === 'sections/method.tex')
    const raw = async () => (await ada.get(`/api/projects/${projectId}/files/${file.id}/raw`)).data.toString()
    const start = await raw()

    // Two devices of the account (two phones, or a phone beside the web's editor: the protocol is the same).
    const one = phone(app.base, ada.cookie, { id: adaUser.id, name: 'Ada' })
    const two = phone(app.base, ada.cookie, { id: adaUser.id, name: 'Ada' })
    await one.open(file.id)
    await two.open(file.id)
    assert.equal(one.call('text', file.id), start)
    assert.equal(two.call('text', file.id), start)

    // Typed on one, letter by letter: the other has each letter as it comes, and the server has the word.
    const at = start.indexOf('An image')
    for (const [index, letter] of [...'Typed '].entries()) one.type(file.id, at + index, 0, letter)
    await waitFor(() => two.call('text', file.id).includes('Typed An image'))
    const steps = two.seen(file.id).map(text => text.slice(at, text.indexOf('An image')))
    assert.deepEqual(steps, ['T', 'Ty', 'Typ', 'Type', 'Typed', 'Typed '])
    await waitFor(async () => (await raw()).includes('Typed An image'))

    // Both type at once in different places: neither is lost, and both end with the same text.
    const text = one.call('text', file.id)
    one.type(file.id, 0, 0, '% one\n')
    two.type(file.id, text.length, 0, '\n% two')
    await waitFor(() => one.call('text', file.id) === two.call('text', file.id) && one.call('text', file.id).includes('% two'))
    assert.ok(one.call('text', file.id).startsWith('% one\n'))
    assert.ok(one.call('text', file.id).endsWith('\n% two'))

    // A deletion; and a block saved elsewhere through the API (a Visual page) arrives on the socket too, without a reload.
    one.type(file.id, 0, '% one\n'.length, '')
    await waitFor(() => !two.call('text', file.id).includes('% one'))
    const now = await raw()
    const word = 'masking ratio'
    assert.equal((await ada.post(`/api/projects/${projectId}/files/${file.id}/splice`, { start: now.indexOf(word), end: now.indexOf(word) + word.length, expected: word, text: 'MASKING RATIO' })).status, 200)
    await waitFor(() => one.call('text', file.id).includes('MASKING RATIO') && two.call('text', file.id).includes('MASKING RATIO'))
    assert.equal(one.call('text', file.id), await raw())

    // Where one's caret is, the other knows, by name and in the colour the web gives that user.
    one.cursor(file.id, 5, 9)
    await waitFor(() => two.call('peers', file.id).some(peer => peer.anchor === 5 && peer.head === 9))
    const [peer] = two.call('peers', file.id)
    assert.equal(peer.name, 'Ada')
    assert.match(peer.color, /^#[0-9a-f]{6}$/)
    // It moves with the text: something typed before it pushes it on.
    two.type(file.id, 0, 0, 'xx')
    await waitFor(() => two.call('peers', file.id)[0]?.anchor === 7)

    // A paragraph edited as a block (the Visual page): it stays that paragraph while the other types before it and in it,
    // and what is typed at its ends is part of it.
    const whole = one.call('text', file.id)
    const sentence = 'pretraining, the decoder is discarded and a prototype classifier is fitted on'
    const from = whole.indexOf(sentence)
    const block = one.call('anchor', file.id, from, from + sentence.length)
    two.type(file.id, 0, 0, '% a line added above by someone else\n')
    await waitFor(() => one.call('text', file.id).startsWith('% a line added above'))
    let range = one.call('range', file.id, block)
    assert.equal(one.call('text', file.id).slice(range.start, range.end), sentence)
    one.type(file.id, range.end, 0, ' END')
    one.type(file.id, range.start, 0, 'START ')
    range = one.call('range', file.id, block)
    assert.equal(one.call('text', file.id).slice(range.start, range.end), `START ${sentence} END`)
    await waitFor(() => two.call('text', file.id).includes(`START ${sentence} END`))
    // The other changes a word inside the paragraph (the file has the word elsewhere too: this is the one in it).
    two.type(file.id, two.call('text', file.id).indexOf('the decoder is discarded') + 4, 'decoder'.length, 'DECODER')
    await waitFor(() => one.call('text', file.id).includes('DECODER'))
    range = one.call('range', file.id, block)
    assert.equal(one.call('text', file.id).slice(range.start, range.end), `START ${sentence.replace('decoder', 'DECODER')} END`)

    // The socket drops, as a phone's does: the document stays and typing goes on in it, while the other types too. When
    // the socket is back each has what the other typed, once, and the block is still that paragraph.
    await one.drop(file.id)
    range = one.call('range', file.id, block)
    one.type(file.id, range.end, 0, ' OFFLINE')
    two.type(file.id, 0, 0, '% typed while the phone was away\n')
    await waitFor(async () => (await raw()).startsWith('% typed while the phone was away'))
    assert.ok(!(await raw()).includes('OFFLINE'))
    assert.ok(!one.call('text', file.id).includes('% typed while'))
    await one.open(file.id)
    await waitFor(async () => (await raw()).includes(' END OFFLINE'))
    await waitFor(() => one.call('text', file.id) === two.call('text', file.id))
    const merged = one.call('text', file.id)
    assert.ok(merged.startsWith('% typed while the phone was away\n'))
    assert.equal(merged.split('OFFLINE').length, 2)
    assert.equal(merged.split('a prototype classifier is fitted on').length, 2)
    range = one.call('range', file.id, block)
    assert.ok(merged.slice(range.start, range.end).startsWith('START ') && merged.slice(range.start, range.end).endsWith(' END OFFLINE'))

    one.close()
    two.close()
  } finally {
    await app.stop()
    fs.rmSync(built, { recursive: true, force: true })
  }
})
