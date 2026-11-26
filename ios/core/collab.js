import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'

/**
 * The iOS app's side of a file's collaboration socket (`/collab/<fileId>`): the same Yjs document and the same
 * messages as the web app's editor (y-websocket), so the phone sees every letter another editor types as it is
 * typed, and what is typed on the phone merges with it instead of being written over it. Swift owns the socket;
 * this owns the document. Bytes cross as base64 strings.
 */
const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
const REMOTE = 'remote'
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const LOOKUP = new Uint8Array(128)
for (let i = 0; i < ALPHABET.length; i += 1) LOOKUP[ALPHABET.charCodeAt(i)] = i

export function toBase64(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    out += ALPHABET[a >> 2] + ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)] + (b === undefined ? '=' : ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)]) + (c === undefined ? '=' : ALPHABET[c & 63])
  }
  return out
}

export function fromBase64(text) {
  const clean = text.replace(/=+$/, '')
  const bytes = new Uint8Array(Math.floor(clean.length * 3 / 4))
  let at = 0
  for (let i = 0; i < clean.length; i += 4) {
    const n = (LOOKUP[clean.charCodeAt(i)] << 18) | (LOOKUP[clean.charCodeAt(i + 1)] << 12) | ((LOOKUP[clean.charCodeAt(i + 2)] ?? 0) << 6) | (LOOKUP[clean.charCodeAt(i + 3)] ?? 0)
    bytes[at++] = n >> 16
    if (i + 2 < clean.length) bytes[at++] = (n >> 8) & 255
    if (i + 3 < clean.length) bytes[at++] = n & 255
  }
  return bytes
}

/** The colours the web app gives collaborators, by user id (web/src/components/Editor.jsx). */
const PALETTE = ['#1f6f8b', '#b5523b', '#6a4c93', '#2f7d4f', '#c27c0e', '#a23a72', '#3d5a80', '#7a6c1f']
export const colorFor = id => PALETTE[[...String(id)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % PALETTE.length]
const HEX = /^#[0-9a-f]{3,8}$/i

export function createCollab() {
  const files = new Map()
  const of = fileId => { const file = files.get(fileId); if (!file) throw new Error(`no document for ${fileId}`); return file }
  const message = (type, write) => { const encoder = encoding.createEncoder(); encoding.writeVarUint(encoder, type); write(encoder); return toBase64(encoding.toUint8Array(encoder)) }
  const presence = (file, clients = [file.doc.clientID]) => message(MESSAGE_AWARENESS, encoder => encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(file.awareness, clients)))
  /** What was made here since the last call, to send. */
  const drain = file => file.out.splice(0)

  return {
    /**
     * A file's socket has opened: what to send first (the state asked for, and who this is). The first time the
     * document is made; when the socket comes back after a drop the document is the one kept (as the web's editor
     * keeps its own), and what was typed meanwhile goes out in the exchange of states that follows.
     */
    open(fileId, user) {
      const known = files.get(fileId)
      if (known) {
        known.out.length = 0
        known.synced = false
        return [message(MESSAGE_SYNC, encoder => syncProtocol.writeSyncStep1(encoder, known.doc)), presence(known)]
      }
      const doc = new Y.Doc()
      const file = { doc, text: doc.getText('content'), awareness: new awarenessProtocol.Awareness(doc), out: [], synced: false }
      // Whatever changes the document here (typing) is to be sent; what arrived from the server is not sent back.
      doc.on('update', (update, origin) => { if (origin !== REMOTE) file.out.push(message(MESSAGE_SYNC, encoder => syncProtocol.writeUpdate(encoder, update))) })
      file.awareness.setLocalStateField('user', { name: user.name, id: user.id, color: colorFor(user.id), colorLight: `${colorFor(user.id)}33` })
      files.set(fileId, file)
      return [message(MESSAGE_SYNC, encoder => syncProtocol.writeSyncStep1(encoder, doc)), presence(file)]
    },

    /** A message from the socket. Returns what to send back, whether the text changed, and the text. */
    receive(fileId, base64) {
      const file = of(fileId)
      const before = file.text.toString()
      const decoder = decoding.createDecoder(fromBase64(base64))
      const type = decoding.readVarUint(decoder)
      const send = []
      let peers = false
      if (type === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder()
        encoding.writeVarUint(encoder, MESSAGE_SYNC)
        const kind = syncProtocol.readSyncMessage(decoder, encoder, file.doc, REMOTE)
        if (kind === syncProtocol.messageYjsSyncStep2) file.synced = true
        if (encoding.length(encoder) > 1) send.push(toBase64(encoding.toUint8Array(encoder)))
      } else if (type === MESSAGE_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(file.awareness, decoding.readVarUint8Array(decoder), REMOTE)
        peers = true
      }
      const text = file.text.toString()
      return { send: [...send, ...drain(file)], changed: text !== before, text, synced: file.synced, peers }
    },

    /** Typing: `remove` units deleted at `start`, `insert` put there. Returns what to send. */
    edit(fileId, start, remove, insert) {
      const file = of(fileId)
      file.doc.transact(() => {
        if (remove > 0) file.text.delete(start, remove)
        if (insert) file.text.insert(start, insert)
      })
      return drain(file)
    },

    /** Where this user's caret or selection is, for the others to draw (as the web's editor says it). */
    cursor(fileId, anchor, head) {
      const file = of(fileId)
      const at = index => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(file.text, Math.max(0, Math.min(index, file.text.length))))
      file.awareness.setLocalStateField('cursor', anchor == null ? null : { anchor: at(anchor), head: at(head) })
      return [presence(file)]
    },

    /** Said again now and then, or the others take this client for gone after half a minute. */
    renew(fileId) {
      const file = of(fileId)
      file.awareness.setLocalState(file.awareness.getLocalState())
      return [presence(file)]
    },

    /** The others in this file: who they are and where their carets stand now. */
    peers(fileId) {
      const file = of(fileId)
      const out = []
      for (const [client, state] of file.awareness.getStates()) {
        if (client === file.doc.clientID || !state?.user) continue
        const where = position => { try { return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(position), file.doc)?.index ?? null } catch { return null } }
        const color = HEX.test(String(state.user.color ?? '')) ? state.user.color : colorFor(state.user.id ?? '')
        out.push({ client, id: String(state.user.id ?? ''), name: String(state.user.name ?? '').slice(0, 40), color, anchor: state.cursor ? where(state.cursor.anchor) : null, head: state.cursor ? where(state.cursor.head) : null })
      }
      return out
    },

    /**
     * A stretch of the file that is being edited as a block (a paragraph of the Visual page): kept as two places in
     * the document, not two offsets, so it stays that paragraph while letters come and go before it and inside it.
     * What is typed at either end belongs to it.
     */
    anchor(fileId, start, end) {
      const file = of(fileId)
      file.anchors ??= new Map()
      const id = (file.nextAnchor = (file.nextAnchor ?? 0) + 1)
      file.anchors.set(id, { start: Y.createRelativePositionFromTypeIndex(file.text, start, -1), end: Y.createRelativePositionFromTypeIndex(file.text, end, 0) })
      return id
    },
    /** Where that stretch is now. */
    range(fileId, id) {
      const file = of(fileId)
      const anchor = file.anchors?.get(id)
      if (!anchor) return null
      const start = Y.createAbsolutePositionFromRelativePosition(anchor.start, file.doc)?.index
      const end = Y.createAbsolutePositionFromRelativePosition(anchor.end, file.doc)?.index
      return start == null || end == null || end < start ? null : { start, end }
    },
    release(fileId, id) { files.get(fileId)?.anchors?.delete(id); return null },

    text: fileId => of(fileId).text.toString(),
    synced: fileId => files.get(fileId)?.synced ?? false,

    /** The socket dropped: the document stays (typing goes on in it), the others are no longer seen. */
    offline(fileId) {
      const file = files.get(fileId)
      if (!file) return null
      file.synced = false
      file.out.length = 0
      awarenessProtocol.removeAwarenessStates(file.awareness, [...file.awareness.getStates().keys()].filter(client => client !== file.doc.clientID), REMOTE)
      return null
    },

    /** The file was left: what to say first (that this client is gone), and the document is dropped. */
    close(fileId) {
      const file = files.get(fileId)
      if (!file) return []
      awarenessProtocol.removeAwarenessStates(file.awareness, [file.doc.clientID], 'local')
      const bye = presence(file)
      file.awareness.destroy()
      file.doc.destroy()
      files.delete(fileId)
      return [bye]
    },
  }
}
