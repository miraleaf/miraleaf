import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { diffChars, diffLines } from 'diff'
import { contentHash, HttpError, lru, maxText, now } from './model.mjs'
import { rebaseVersion, versionTextBase } from './versions.mjs'

const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
// Edits are appended to an update log shortly after typing pauses, at the latest every FLUSH_MAX_WAIT_MS.
const FLUSH_DELAY_MS = 2000
const FLUSH_MAX_WAIT_MS = 10_000
// The log is folded back into files.state once it grows past either bound.
const COMPACT_AFTER_UPDATES = 200
const COMPACT_AFTER_BYTES = 512 * 1024
const EVICT_AFTER_MS = 60_000
const TEXT_CACHE_BYTES = 48 * 1024 * 1024

/** Encode a whole file's text as a fresh Yjs state (used when files are created or imported). */
export function encodeText(text) {
  const doc = new Y.Doc()
  doc.getText('content').insert(0, text)
  const state = Y.encodeStateAsUpdate(doc)
  doc.destroy()
  return Buffer.from(state)
}

export function decodeText(state, updates = []) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, new Uint8Array(state))
  for (const update of updates) Y.applyUpdate(doc, update.data)
  const text = doc.getText('content').toString()
  doc.destroy()
  return text
}

// A large insertion around existing lines (or its undo) can take seconds in
// Myers' diff. If every line of the shorter version survives in order, the
// following scan already gives a shortest edit script. Keep line endings on
// the tokens so offsets still count both characters of CRLF.
function insertionParts(shorter, longer, adding) {
  const lines = longer.split(/(?<=\n)/)
  const parts = []
  let start = 0
  let at = 0
  const gap = end => parts.push({ value: lines.slice(at, end).join(''), added: adding, removed: !adding })
  for (const line of shorter.split(/(?<=\n)/)) {
    const match = lines.indexOf(line, at)
    if (match < 0) return null
    if (match > at) {
      if (start < at) parts.push({ value: lines.slice(start, at).join('') })
      gap(match)
      start = match
    }
    at = match + 1
  }
  if (start < at) parts.push({ value: lines.slice(start, at).join('') })
  if (at < lines.length) gap(lines.length)
  return parts
}

/**
 * Apply `next` onto a Y.Text with minimal edits: line diff first, then a
 * character diff inside each replaced block, so collaborators' cursors and
 * anchored comments/claims survive server-side edits.
 */
export function applyTextChange(ytext, next) {
  const current = ytext.toString()
  if (current === next) return false
  const growth = next.length - current.length
  const simple = growth > 4096 ? insertionParts(current, next, true)
    : growth < -4096 ? insertionParts(next, current, false) : null
  const parts = simple ?? diffLines(current, next)
  let index = 0
  ytext.doc.transact(() => {
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]
      const following = parts[i + 1]
      if (part.removed && following?.added && part.value.length + following.value.length < 40_000) {
        for (const piece of diffChars(part.value, following.value)) {
          if (piece.added) { ytext.insert(index, piece.value); index += piece.value.length }
          else if (piece.removed) ytext.delete(index, piece.value.length)
          else index += piece.value.length
        }
        i += 1
      } else if (part.added) {
        ytext.insert(index, part.value)
        index += part.value.length
      } else if (part.removed) {
        ytext.delete(index, part.value.length)
      } else {
        index += part.value.length
      }
    }
  }, 'server')
  return true
}

/**
 * One update for many (what was typed since the last flush): merged a few dozen at a time, and their results again.
 * Yjs merges a list in time that grows with the square of its length — the 20,000 one-character updates a client can
 * send between two flushes held the server for five seconds.
 */
export function mergedUpdate(updates) {
  let list = updates
  while (list.length > 1) {
    const next = []
    for (let at = 0; at < list.length; at += 64) next.push(at + 1 === list.length ? list[at] : Y.mergeUpdates(list.slice(at, at + 64)))
    list = next
  }
  return list[0]
}

/**
 * Owns the live Y.Doc of every open text file: loading from SQLite,
 * persistence, the y-websocket sync/awareness protocol, and server-side
 * edits (AI proposals, restores) that must reach every client.
 *
 * Persistence is a write-ahead log. A file is `files.state` (a compacted Yjs
 * state) plus the rows of `file_updates` after it:
 *   flush   — append the merged pending updates; cost is the size of the edit, not of the file
 *   settle  — flush, then bring files.hash / files.size up to date (needed by manifests and versions)
 *   compact — settle, then fold the log into files.state and empty it
 * A file that is not live always has an empty log and an accurate hash; the
 * constructor restores that invariant after a crash.
 *
 * Reads of files nobody is editing never build a retained Y.Doc: `text()`
 * serves them from a content-hash keyed cache.
 */
export class DocManager {
  constructor(sql, { onSaved } = {}) {
    this.sql = sql
    this.onSaved = onSaved
    this.entries = new Map()
    this.texts = lru(TEXT_CACHE_BYTES, text => text.length * 2 + 64)
    for (const { fileId } of sql.all('SELECT DISTINCT file_id AS fileId FROM file_updates')) {
      this.compact(this.entry(fileId))
      this.evict(fileId)
    }
    this.sweeper = setInterval(() => this.sweep(), 60_000)
    this.sweeper.unref()
  }

  entry(fileId) {
    let entry = this.entries.get(fileId)
    if (entry) {
      entry.touched = Date.now()
      return entry
    }
    const file = this.sql.get('SELECT id, project_id AS projectId, path, type, state FROM files WHERE id=?', fileId)
    if (!file) throw new HttpError(404, '文件不存在 / file not found')
    if (file.type !== 'text') throw new HttpError(400, '只有文本文件支持协同编辑 / only text files are collaborative')
    const doc = new Y.Doc({ gc: true })
    Y.applyUpdate(doc, new Uint8Array(file.state))
    const log = this.sql.all('SELECT data FROM file_updates WHERE file_id=? ORDER BY seq', fileId)
    for (const row of log) Y.applyUpdate(doc, new Uint8Array(row.data))
    const awareness = new awarenessProtocol.Awareness(doc)
    awareness.setLocalState(null)
    entry = { fileId, projectId: file.projectId, doc, awareness, conns: new Map(), timer: null, touched: Date.now(),
      pending: [], pendingSince: 0, logCount: log.length, logBytes: log.reduce((sum, row) => sum + row.data.byteLength, 0), metaStale: log.length > 0 }
    doc.on('update', (update, origin) => {
      // The text kept for resolving anchors (see `view`) is of the document as it was.
      entry.view = null
      entry.pending.push(update)
      entry.touched = Date.now()
      this.scheduleFlush(entry, origin)
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      syncProtocol.writeUpdate(encoder, update)
      const message = encoding.toUint8Array(encoder)
      for (const conn of entry.conns.keys()) if (conn !== origin) send(conn, message)
    })
    awareness.on('update', ({ added, updated, removed }, origin) => {
      const changed = added.concat(updated, removed)
      const controlled = entry.conns.get(origin)
      if (controlled) {
        for (const clientId of added) controlled.add(clientId)
        for (const clientId of removed) controlled.delete(clientId)
      }
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, changed))
      const message = encoding.toUint8Array(encoder)
      for (const conn of entry.conns.keys()) send(conn, message)
    })
    this.entries.set(fileId, entry)
    return entry
  }

  /** Current text of a file. Live docs answer directly; cold files come from the hash-keyed cache. */
  text(fileId) {
    const live = this.entries.get(fileId)
    if (live) return live.doc.getText('content').toString()
    const file = this.sql.get('SELECT type, hash FROM files WHERE id=?', fileId)
    if (!file) throw new HttpError(404, '文件不存在 / file not found')
    if (file.type !== 'text') throw new HttpError(400, '只有文本文件支持协同编辑 / only text files are collaborative')
    let text = file.hash ? this.texts.get(file.hash) : undefined
    if (text === undefined) {
      text = decodeText(this.sql.get('SELECT state FROM files WHERE id=?', fileId).state)
      if (file.hash) this.texts.set(file.hash, text)
    }
    return text
  }

  /** Replace a file's text from the server side; connected editors receive the delta live. */
  replace(fileId, next, actor = null) {
    const entry = this.entry(fileId)
    const ytext = entry.doc.getText('content')
    // The size an upload of the file may have; an edit that grows a file past it (a Visual-view splice, an accepted proposal) is refused.
    if (next.length > ytext.length && Buffer.byteLength(next) > maxText) throw new HttpError(413, '文件超过大小上限 / file too large')
    const changed = applyTextChange(ytext, next)
    if (changed) this.flush(entry, actor)
    return changed
  }

  scheduleFlush(entry, origin) {
    clearTimeout(entry.timer)
    entry.lastOrigin = origin
    if (!entry.pendingSince) entry.pendingSince = Date.now()
    const wait = Math.max(0, Math.min(FLUSH_DELAY_MS, entry.pendingSince + FLUSH_MAX_WAIT_MS - Date.now()))
    entry.timer = setTimeout(() => this.flush(entry), wait)
  }

  /** Append what was typed since the last flush to the update log. */
  flush(entry, actor = null) {
    clearTimeout(entry.timer)
    entry.timer = null
    entry.pendingSince = 0
    if (!entry.pending.length) return
    const update = mergedUpdate(entry.pending)
    entry.pending = []
    this.sql.run('INSERT INTO file_updates (file_id,data) VALUES (?,?)', entry.fileId, update)
    this.sql.run('UPDATE projects SET updated=? WHERE id=?', now(), entry.projectId)
    entry.logCount += 1
    entry.logBytes += update.byteLength
    entry.metaStale = true
    if (entry.logCount >= COMPACT_AFTER_UPDATES || entry.logBytes >= COMPACT_AFTER_BYTES) this.compact(entry)
    if (!actor && entry.lastOrigin?.userId && !entry.lastOrigin.skipExperience) this.sql.experience?.(entry.lastOrigin.userId, 'writing.edit')
    this.onSaved?.(entry.projectId, entry.fileId, actor ?? entry.lastOrigin?.userId ?? null)
  }

  /** Flush, then make files.hash and files.size describe the current text. */
  settle(entry) {
    this.flush(entry)
    if (!entry.metaStale) return
    const text = entry.doc.getText('content').toString()
    const bytes = Buffer.from(text)
    const hash = contentHash(bytes)
    this.sql.run('UPDATE files SET size=?, hash=?, updated=? WHERE id=?', bytes.byteLength, hash, now(), entry.fileId)
    this.texts.set(hash, text)
    entry.metaStale = false
  }

  /** Settle, then fold the update log into files.state. */
  compact(entry) {
    this.settle(entry)
    if (!entry.logCount) return
    const state = Buffer.from(Y.encodeStateAsUpdate(entry.doc))
    this.sql.transaction(() => {
      rebaseVersion(this.sql, entry.fileId,
        seq => versionTextBase(this.sql, entry.fileId, seq, decodeText),
        () => Buffer.from(entry.doc.getText('content').toString()))
      this.sql.run('UPDATE files SET state=? WHERE id=?', state, entry.fileId)
      this.sql.run('DELETE FROM file_updates WHERE file_id=?', entry.fileId)
    })
    entry.logCount = 0
    entry.logBytes = 0
  }

  settleFile(fileId) {
    const entry = this.entries.get(fileId)
    if (entry) this.settle(entry)
  }

  /** Make hashes and sizes of every live file of a project current. */
  flushProject(projectId, { compact = false } = {}) {
    for (const entry of this.entries.values()) {
      if (entry.projectId !== projectId) continue
      if (compact) this.compact(entry)
      else this.settle(entry)
    }
  }

  flushAll() {
    for (const entry of this.entries.values()) this.compact(entry)
  }

  evict(fileId) {
    const entry = this.entries.get(fileId)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.awareness.destroy()
    entry.doc.destroy()
    this.entries.delete(fileId)
  }

  /** Drop a doc from memory (file deleted or replaced wholesale) and disconnect its editors. */
  close(fileId) {
    const entry = this.entries.get(fileId)
    if (!entry) return
    clearTimeout(entry.timer)
    for (const conn of entry.conns.keys()) conn.close(4404, 'file removed')
    this.evict(fileId)
  }

  sweep() {
    for (const [fileId, entry] of this.entries) {
      if (entry.conns.size === 0 && Date.now() - entry.touched > EVICT_AFTER_MS) {
        this.compact(entry)
        this.evict(fileId)
      }
    }
  }

  /**
   * Serve one y-websocket connection. `role()` says what the connection's owner may do right now ('viewer', 'editor',
   * 'owner', or nothing once they lost access): it is asked again before every change they send, so a member removed,
   * made a viewer, signed out or whose token was revoked cannot write through a socket opened before. Viewers receive
   * updates but cannot send them.
   */
  connect(ws, fileId, { userId, role, allowFrame }) {
    const entry = this.entry(fileId)
    ws.binaryType = 'arraybuffer'
    ws.userId = userId
    entry.conns.set(ws, new Set())
    ws.on('message', data => {
      if (allowFrame && !allowFrame(data.byteLength)) return ws.close(1008, 'visitor limit')
      const now = role()
      if (!now) return ws.close(4403, 'access revoked')
      const writable = now !== 'viewer'
      try {
        const decoder = decoding.createDecoder(new Uint8Array(data))
        const encoder = encoding.createEncoder()
        const type = decoding.readVarUint(decoder)
        if (type === MESSAGE_SYNC) {
          encoding.writeVarUint(encoder, MESSAGE_SYNC)
          const syncType = decoding.readVarUint(decoder)
          if (syncType === syncProtocol.messageYjsSyncStep1) {
            syncProtocol.readSyncStep1(decoder, encoder, entry.doc)
          } else if (writable && syncType === syncProtocol.messageYjsSyncStep2) {
            syncProtocol.readSyncStep2(decoder, entry.doc, ws)
          } else if (writable && syncType === syncProtocol.messageYjsUpdate) {
            syncProtocol.readUpdate(decoder, entry.doc, ws)
          }
          if (encoding.length(encoder) > 1) send(ws, encoding.toUint8Array(encoder))
        } else if (type === MESSAGE_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(entry.awareness, decoding.readVarUint8Array(decoder), ws)
        }
      } catch (error) {
        console.error('[collab] bad message', error.message)
        ws.close(4400, 'bad message')
      }
    })
    ws.on('close', () => {
      const controlled = entry.conns.get(ws)
      entry.conns.delete(ws)
      // 清理过期访客或删除文件后，异步 close 不得把旧编辑写回已删除的文件。
      if (this.entries.get(fileId) !== entry) return
      if (controlled?.size) awarenessProtocol.removeAwarenessStates(entry.awareness, [...controlled], null)
      if (entry.conns.size === 0) this.compact(entry)
    })
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeSyncStep1(encoder, entry.doc)
    send(ws, encoding.toUint8Array(encoder))
    const states = entry.awareness.getStates()
    if (states.size > 0) {
      const awarenessEncoder = encoding.createEncoder()
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS)
      encoding.writeVarUint8Array(awarenessEncoder, awarenessProtocol.encodeAwarenessUpdate(entry.awareness, [...states.keys()]))
      send(ws, encoding.toUint8Array(awarenessEncoder))
    }
  }

  /** Who is in which file right now (for the project presence list). */
  presence(projectId) {
    const people = []
    for (const entry of this.entries.values()) {
      if (entry.projectId !== projectId) continue
      for (const state of entry.awareness.getStates().values()) {
        if (state?.user) people.push({ ...state.user, fileId: entry.fileId })
      }
    }
    return people
  }

  /** Anchor a [start,end) range with Yjs relative positions so it survives concurrent edits. */
  anchor(fileId, start, end) {
    const ytext = this.entry(fileId).doc.getText('content')
    const length = ytext.length
    const from = Math.max(0, Math.min(start, length))
    const to = Math.max(from, Math.min(end, length))
    return JSON.stringify({
      start: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, from)),
      end: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, to, -1)),
    })
  }

  /**
   * A live document's text and where its lines break, read once per state of the document: the many anchors of one
   * file (the claims of a graph, the comments of a list) were each resolved against a fresh copy of the text, with
   * the lines before them split again — 2,000 claims on a megabyte took seconds.
   */
  view(entry) {
    if (!entry.view) {
      const text = entry.doc.getText('content').toString()
      const breaks = []
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) breaks.push(at)
      entry.view = { text, breaks }
    }
    return entry.view
  }

  /** Resolve an anchor to current offsets and 1-based line numbers; null if the text was deleted. */
  resolve(fileId, anchor) {
    if (!anchor) return null
    let entry
    try { entry = this.entry(fileId) } catch { return null }
    const parsed = typeof anchor === 'string' ? JSON.parse(anchor) : anchor
    const start = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(parsed.start), entry.doc)
    const end = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(parsed.end), entry.doc)
    if (!start || !end) return null
    const { text, breaks } = this.view(entry)
    // The line of the start: one more than the line breaks before it.
    let low = 0
    let high = breaks.length
    while (low < high) { const middle = (low + high) >> 1; if (breaks[middle] < start.index) low = middle + 1; else high = middle }
    return { start: start.index, end: Math.max(start.index, end.index), line: low + 1, current: text.slice(start.index, end.index) }
  }

  destroy() {
    clearInterval(this.sweeper)
    this.flushAll()
    for (const fileId of [...this.entries.keys()]) this.close(fileId)
  }
}

function send(ws, message) {
  if (ws.readyState !== 1) return
  try { ws.send(message) } catch { ws.close() }
}
