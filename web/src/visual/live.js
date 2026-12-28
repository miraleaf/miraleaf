import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { wsUrl } from '../api.js'
import { attachDocument } from '../document-connections.js'
import { tidyPeers } from '../peers.js'

/**
 * The Visual page as one more editor on each source file's collaboration socket (`/collab/<fileId>`), as the source
 * editor and the iOS app are: the same Yjs document per file, so what others type reaches the page letter by letter,
 * and what is typed on the page reaches them the same way instead of when the block is left.
 *
 * `texts()` is what the documents hold now (once every one of them has synced; null before). `onRemote(changes)` is
 * told after each change that came from elsewhere, with the files and the places in them that changed. A block being
 * edited is held by `anchor` — two places in the document, not offsets — so it stays that block while letters come and
 * go before it and inside it.
 */
const LOCAL = 'visual'
const palette = ['#1f6f8b', '#b5523b', '#6a4c93', '#2f7d4f', '#c27c0e', '#a23a72', '#3d5a80', '#7a6c1f']
const colorFor = id => palette[[...String(id)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % palette.length]

export function createLive({ projectId, user = null, onRemote, onStatus, localFiles, onLocalChange } = {}) {
  const docs = new Map() // path → { id, doc, text, provider, synced }
  let destroyed = false

  // The public sample uses the same anchors, input and undo as a project, without a provider or persistence.
  for (const [path, source] of Object.entries(localFiles ?? {})) {
    const doc = new Y.Doc()
    const text = doc.getText('content')
    text.insert(0, source)
    text.observe(() => onLocalChange?.(path, text.toString()))
    docs.set(path, { path, doc, text, synced: true })
  }

  function open(path, id) {
    const doc = new Y.Doc()
    const provider = new WebsocketProvider(wsUrl('/collab'), id, doc, { disableBc: true, connect: false })
    attachDocument(projectId, provider, doc)
    const entry = { id, path, doc, text: doc.getText('content'), provider, synced: false }
    provider.awareness.on('change', () => tidyPeers(provider.awareness, colorFor))
    // `synced` once the document has been filled from the server: from then on it is edited here whether or not the socket
    // is up at the moment (what is typed meanwhile goes out when it is up again, as in the source editor).
    let connected = false
    provider.on('sync', synced => {
      if (!synced || destroyed || connected) return
      connected = true
      const first = !entry.synced
      entry.synced = true
      // The first sync fills the document: the page is drawn from it (as from a fresh read of the files). After a lost
      // connection the sync brings what was typed elsewhere meanwhile, which is drawn like any change from elsewhere.
      if (first) onStatus?.({ path: entry.path, synced: true })
      else onRemote?.({ path: entry.path, changes: [] })
    })
    provider.on('status', event => { if (event.status !== 'connected') connected = false; onStatus?.({ path: entry.path, status: event.status }) })
    entry.text.observe(event => {
      if (destroyed || event.transaction.origin === LOCAL || !entry.synced) return
      const changes = []
      let at = 0
      for (const part of event.delta) {
        if (part.retain) at += part.retain
        else if (part.insert) { changes.push({ start: at, inserted: part.insert.length, removed: 0 }); at += part.insert.length }
        else if (part.delete) changes.push({ start: at, inserted: 0, removed: part.delete })
      }
      onRemote?.({ path: entry.path, changes })
    })
    docs.set(path, entry)
    return entry
  }

  return {
    /** The files to follow: text files by path and id. Others are left; a file renamed keeps its socket. */
    follow(files) {
      if (destroyed || localFiles) return
      const wanted = new Map(files.map(file => [file.path, file.id]))
      for (const [path, entry] of docs) {
        if (wanted.get(path) === entry.id) continue
        const moved = [...wanted].find(([, id]) => id === entry.id)
        if (moved) { docs.delete(path); entry.path = moved[0]; docs.set(moved[0], entry); continue }
        entry.provider.destroy(); entry.doc.destroy(); docs.delete(path)
      }
      for (const [path, id] of wanted) if (!docs.has(path)) open(path, id)
    },
    /** Every followed file as its document holds it now, or null while one of them has not synced. */
    texts() {
      if (!docs.size) return null
      const out = {}
      for (const [path, entry] of docs) {
        if (!entry.synced) return null
        out[path] = entry.text.toString()
      }
      return out
    },
    hasPendingEdits: () => [...docs.values()].some(({ provider }) =>
      provider && (!provider.synced || provider.ws?.bufferedAmount)),
    has: path => Boolean(docs.get(path)?.synced),
    text: path => docs.get(path)?.text.toString() ?? null,

    /** Replace `[start, end)` of a file's document by `text`, as small an edit as the two differ by. Returns where it now stands. */
    replace(path, start, end, text) {
      const entry = docs.get(path)
      if (!entry?.synced) return null
      const current = entry.text.toString().slice(start, end)
      if (current === text) return { start, end: start + text.length }
      let head = 0
      const most = Math.min(current.length, text.length)
      while (head < most && current.charCodeAt(head) === text.charCodeAt(head)) head += 1
      // Not into the middle of a surrogate pair.
      if (head > 0 && /[\ud800-\udbff]/.test(current[head - 1] ?? '')) head -= 1
      let tail = 0
      while (tail < most - head && current.charCodeAt(current.length - 1 - tail) === text.charCodeAt(text.length - 1 - tail)) tail += 1
      if (tail > 0 && /[\udc00-\udfff]/.test(current[current.length - tail] ?? '')) tail -= 1
      entry.doc.transact(() => {
        const removed = current.length - head - tail
        if (removed > 0) entry.text.delete(start + head, removed)
        const inserted = text.slice(head, text.length - tail)
        if (inserted) entry.text.insert(start + head, inserted)
      }, LOCAL)
      return { start, end: start + text.length }
    },

    /** A stretch of a file held as two places in its document: what is typed at either end belongs to it. */
    anchor(path, start, end) {
      const entry = docs.get(path)
      if (!entry?.synced) return null
      return { path, start: Y.createRelativePositionFromTypeIndex(entry.text, start, -1), end: Y.createRelativePositionFromTypeIndex(entry.text, end, 0) }
    },
    /** A single place in a file, as an anchor of no length that stays before what is typed at it by others (`assoc` -1) or after it. */
    point(path, index, assoc = 0) {
      const entry = docs.get(path)
      if (!entry?.synced) return null
      return { path, at: Y.createRelativePositionFromTypeIndex(entry.text, index, assoc) }
    },
    where(anchor) {
      const entry = anchor && docs.get(anchor.path)
      if (!entry) return null
      const index = position => Y.createAbsolutePositionFromRelativePosition(position, entry.doc)?.index ?? null
      if (anchor.at) return index(anchor.at)
      const start = index(anchor.start)
      const end = index(anchor.end)
      return start == null || end == null || end < start ? null : { start, end }
    },

    /** Who is editing where, for the others' source editors: the caret in a file, or nothing. */
    cursor(path, anchor, head) {
      if (localFiles) return
      for (const [name, entry] of docs) {
        const awareness = entry.provider.awareness
        if (name !== path || anchor == null) {
          if (awareness.getLocalState()?.cursor) awareness.setLocalStateField('cursor', null)
          continue
        }
        if (user && !awareness.getLocalState()?.user) awareness.setLocalStateField('user', { name: user.name, id: user.id, color: colorFor(user.id), colorLight: `${colorFor(user.id)}33` })
        const at = index => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(entry.text, Math.max(0, Math.min(index, entry.text.length))))
        awareness.setLocalStateField('cursor', { anchor: at(anchor), head: at(head ?? anchor) })
      }
    },

    destroy() {
      destroyed = true
      for (const entry of docs.values()) { entry.provider?.awareness.destroy(); entry.provider?.destroy(); entry.doc.destroy() }
      docs.clear()
    },
  }
}
