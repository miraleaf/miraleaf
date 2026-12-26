import { HttpError, id, now } from '../model.mjs'
import { acting } from './identity.mjs'
import { createAiUse } from '../aiuse.mjs'

/**
 * Requests addressed to an outside agent, or queued while the server has no
 * model of its own: a message typed in the agent panel, a request about a selection, a
 * comment thread handed over, a review round. Each waits here, in a queue per
 * project and user, until an agent outside the server (Claude Code, Codex, a
 * script: docs/SDK.md) takes it with that user's access token, does the work
 * with the ordinary tools and answers.
 *
 * The conversation is the record the built-in agent writes (agent_messages),
 * and open tabs follow it through the same `agent` events on the project bus.
 */

const OPEN = "status IN ('waiting','taken')"
/** Requests one person may have waiting on a project; more would only mean nobody is listening. */
const MAX_WAITING = 20
const ONLINE_MS = 90_000

export function createRequests({ sql, bus }) {
  // Polling one project only makes that connection available on that project.
  const listeners = new Map()
  const keyOf = (projectId, userId) => `${projectId}:${userId}`

  const parse = value => value ? JSON.parse(value) : null
  function view(row) {
    return {
      id: row.id, userId: row.user_id, kind: row.kind, text: row.text, status: row.status, takenBy: row.taken_by ?? null, result: row.result ?? null,
      context: parse(row.context), commentId: row.comment_id ?? null, options: parse(row.options), messageId: row.message_id ?? null,
      created: row.created, updated: row.updated,
    }
  }
  /** What a tab needs to draw a request's state. */
  const brief = request => ({ id: request.id, kind: request.kind, status: request.status, takenBy: request.takenBy, messageId: request.messageId, commentId: request.commentId, roundId: request.options?.roundId ?? null, created: request.created,
    ...(request.options?.assignee ? { assignee: request.options.assignee } : {}),
  })

  const emit = (projectId, userId, event) => projectId === null
    ? bus.changed('library-agent', [userId])
    : bus.emitTo(projectId, userId, { type: 'agent', event })
  function announce(projectId, userId, request, extra = {}) {
    emit(projectId, userId, { type: 'request', request: brief(request), ...extra })
    // A round's request is shown with the round, to everyone on the project.
    if (request.kind === 'review') bus.emit(projectId, { type: 'reviews' })
  }

  const aiUse = createAiUse(sql)
  function record(projectId, userId, role, content, messageId = id()) {
    const message = { id: messageId, role, content, created: now() }
    sql.run('INSERT INTO agent_messages (id,project_id,user_id,role,content,created) VALUES (?,?,?,?,?,?)', message.id, projectId, userId, role, JSON.stringify(content), message.created)
    // The record of AI use keeps what was asked and what the outside agent answered (lib/aiuse.mjs); who will answer is not known when a question is put.
    if ((role === 'user' || role === 'assistant') && String(content?.text ?? '').trim()) {
      const agent = role === 'assistant' ? acting()?.agent ?? { kind: 'outside', name: content.by || 'outside agent' } : { kind: 'outside', name: 'outside agent' }
      const selection = content.context?.selection?.text ? { file: content.context.selection.file ?? null, text: String(content.context.selection.text) } : undefined
      aiUse.log(projectId, userId, agent, role === 'user' ? 'asked' : 'answered', { target: message.id, purpose: 'asking', detail: { text: String(content.text), selection } })
    }
    emit(projectId, userId, { type: 'message', message })
    return message
  }

  const rowOf = (projectId, userId, requestId) => sql.get('SELECT * FROM agent_requests WHERE id=? AND project_id=? AND user_id=?', requestId, projectId, userId)
  function find(projectId, userId, requestId) {
    const row = rowOf(projectId, userId, requestId)
    if (!row) throw new HttpError(404, '请求不存在或已撤回 / no such request (it may have been withdrawn)')
    return view(row)
  }

  /**
   * Queue a request. `shown` is what the conversation displays when the text was not typed as it stands (a comment
   * handed over); a review round is asked for and shown in the Reviewer panel, so it leaves no line in the conversation.
   */
  function add(projectId, user, { kind, text = '', shown = text, context = null, commentId = null, options = null }) {
    if (sql.get("SELECT COUNT(*) AS n FROM agent_requests WHERE project_id=? AND user_id=? AND status='waiting'", projectId, user.id).n >= MAX_WAITING) {
      throw new HttpError(429, `已有 ${MAX_WAITING} 条请求在等待外部 Agent / ${MAX_WAITING} requests are already waiting for an outside agent`)
    }
    const requestId = id()
    const messageId = kind === 'review' ? null : id()
    sql.run('INSERT INTO agent_requests (id,project_id,user_id,kind,text,context,comment_id,options,message_id,status,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      requestId, projectId, user.id, kind, text, context ? JSON.stringify(context) : null, commentId, options ? JSON.stringify(options) : null, messageId, 'waiting', now(), now())
    if (messageId) record(projectId, user.id, 'user', { text: shown, context: kind === 'comment' ? null : context, request: requestId,
      subject: options?.subject, recipient: options?.recipient, handoff: options?.handoff, commentId: commentId || undefined }, messageId)
    sql.experience?.(user.id, 'agent.queue', 'accepted')
    sql.event(projectId, user.id, 'agent.request', { kind, requestId })
    const request = find(projectId, user.id, requestId)
    announce(projectId, user.id, request)
    return request
  }

  /** A person's requests that are not settled yet, oldest first. */
  function open(projectId, userId, { kind, commentId } = {}) {
    return sql.all(`SELECT * FROM agent_requests WHERE project_id=? AND user_id=? AND ${OPEN} ORDER BY created, rowid`, projectId, userId).map(view)
      .filter(request => (!kind || request.kind === kind) && (!commentId || request.commentId === commentId))
  }

  /** Any request by id, whoever asked (the Reviewer panel shows a round's request to the whole project). */
  function get(requestId) {
    const row = sql.get('SELECT * FROM agent_requests WHERE id=?', requestId)
    return row ? view(row) : null
  }

  // Authorization, discovery and ordinary tool calls are not signs of listening.
  // Recheck the grant and deadline here for both the dropdown and delivery.
  function presence(projectId, userId) {
    const group = listeners.get(keyOf(projectId, userId))
    if (!group) return { seen: null, participants: [] }
    const cutoff = Date.now() - ONLINE_MS
    let latest = 0
    for (const entry of group.values()) latest = Math.max(latest, entry.at)
    const participants = (projectId === null
      ? sql.all("SELECT id,name,project_id AS projectId FROM tokens WHERE user_id=? AND scope IN ('agent','full') ORDER BY name,created", userId)
      : sql.all("SELECT id,name FROM tokens WHERE user_id=? AND scope='agent' AND (project_id IS NULL OR project_id=?) ORDER BY name,created", userId, projectId))
      .filter(row => group.get(row.id)?.at > cutoff)
    return { seen: latest > cutoff ? new Date(latest).toISOString() : null, participants }
  }

  /** An outside agent checked the queue or worked on a request. */
  function touch(projectId, userId) {
    const key = keyOf(projectId, userId)
    const token = acting()?.agent?.token
    let group = listeners.get(key)
    if (!group) listeners.set(key, group = new Map())
    const notify = () => emit(projectId, userId, { type: 'outside', ...presence(projectId, userId) })
    const current = group.get(token)
    const at = Date.now()
    if (current) {
      current.at = at
      current.timer.refresh()
      if (at - current.notified >= 30_000) {
        current.notified = at
        notify()
      }
      return
    }
    const leave = () => {
      clearTimeout(timer)
      group.delete(token)
      if (!group.size) listeners.delete(key)
      notify()
    }
    const timer = setTimeout(leave, ONLINE_MS).unref()
    sql.experience?.(userId, 'agent.listen')
    group.set(token, { at, notified: at, timer, leave, userId })
    notify()
  }

  function revoke(userId, token) {
    for (const group of listeners.values()) {
      const entry = group.get(token)
      if (entry?.userId === userId) entry.leave()
    }
  }

  function dispose() {
    for (const group of listeners.values()) for (const entry of group.values()) clearTimeout(entry.timer)
    listeners.clear()
  }

  // Names are display labels. Two connections with the same name must never share an assignment.
  function routable(request, token = acting()?.agent?.token) {
    const owner = request.options?.assignee ?? request.options?.holder
    return !owner || owner === token
  }

  // Bind a change only when the connection holds one unambiguous task. No guessing by timestamps.
  function attach(projectId, userId, token, link) {
    if (!token || !link.id) return
    const held = open(projectId, userId).filter(r => r.status === 'taken' && r.options?.holder === token && r.kind !== 'review')
    if (held.length !== 1) return
    const { id, options } = held[0]
    const links = options.links ?? []
    if (links.some(item => item.id === link.id) || links.length >= 30) return
    sql.run('UPDATE agent_requests SET options=? WHERE id=?', JSON.stringify({ ...options, links: [...links, link] }), id)
  }

  /** Take a waiting request (the oldest when none is named). One the same agent already holds is handed back, so a restarted agent can go on. */
  function take(projectId, user, requestId, by) {
    if (!requestId) touch(projectId, user.id)
    const taken = sql.transaction(() => {
      const next = requestId || open(projectId, user.id).find(r => r.status === 'waiting' && routable(r))?.id
      const row = next && rowOf(projectId, user.id, next)
      if (!row || (row.status === 'waiting' && !routable(view(row)))) throw new HttpError(404, requestId ? '请求不存在或已撤回 / no such request (it may have been withdrawn)' : 'no request is waiting')
      if (row.status === 'taken' && row.taken_by === by && routable(view(row))) return view(row)
      if (row.status !== 'waiting') throw new HttpError(409, row.status === 'taken' ? `this request was taken by ${row.taken_by}` : `this request is closed (${row.status})`)
      sql.run("UPDATE agent_requests SET status='taken', taken_by=?, options=?, updated=? WHERE id=?", by,
        JSON.stringify({ ...parse(row.options), holder: acting()?.agent?.token }), now(), row.id)
      sql.experience?.(user.id, 'agent.claim', 'ok', '', Date.now()-Date.parse(row.created))
      const request = find(projectId, user.id, row.id)
      announce(projectId, user.id, request)
      return request
    })
    if (requestId) touch(projectId, user.id)
    return taken
  }

  /** The request an agent is working on: taken, and not by somebody else. */
  function held(projectId, user, requestId, by) {
    const request = find(projectId, user.id, requestId)
    if (request.status === 'waiting') throw new HttpError(409, 'take this request first (take_request)')
    if (request.status !== 'taken') throw new HttpError(409, `this request is closed (${request.status})`)
    if (request.takenBy !== by || !routable(request)) throw new HttpError(409, `this request was taken by ${request.takenBy}`)
    return request
  }

  /** A line in the conversation from the agent that holds the request: a reply, or a note on what it is doing. */
  function reply(projectId, user, requestId, by, text, { progress = false } = {}) {
    const request = held(projectId, user, requestId, by)
    const message = record(projectId, user.id, progress ? 'tool' : 'assistant', { request: request.id, by, ...(progress ? { name: text, note: true } : { text }) })
    sql.run('UPDATE agent_requests SET updated=? WHERE id=?', now(), request.id)
    return { messageId: message.id }
  }

  function close(projectId, userId, request, { failed = false, text = '', by = request.takenBy } = {}) {
    // A review round is asked for and shown in the Reviewer panel: how it ended is told there, not in the conversation.
    if (request.kind !== 'review') {
      const links = request.options?.links
      const answer = text || (failed ? '外部 Agent 未能完成 / the outside agent could not do this' : '')
      record(projectId, userId, failed ? 'error' : 'assistant', { text: answer, by, request: request.id, final: true, links })
    }
    sql.run('UPDATE agent_requests SET status=?, taken_by=?, result=?, updated=? WHERE id=?', failed ? 'failed' : 'done', by, text || null, now(), request.id)
    sql.experience?.(userId, 'agent.finish', failed ? 'error' : 'ok', failed ? 'unavailable' : '', Date.now()-Date.parse(request.created))
    const closed = find(projectId, userId, request.id)
    announce(projectId, userId, closed)
    sql.event(projectId, userId, 'agent.request.closed', { kind: request.kind, requestId: request.id, status: closed.status })
    return closed
  }

  /** Close a request the agent holds: done with its answer, or failed with the reason. */
  function finish(projectId, user, requestId, by, { failed = false, text = '' } = {}) {
    return close(projectId, user.id, held(projectId, user, requestId, by), { failed, text })
  }

  /**
   * An agent answered a comment thread directly (a thread that mentions @agent is visible to every agent on the
   * project): the requests its own user had waiting for exactly that are settled. Another member's agent answering
   * the thread leaves them waiting: closing them would write into a conversation that is not theirs.
   */
  function settleThread(projectId, userId, commentId, by, text) {
    for (const row of sql.all("SELECT * FROM agent_requests WHERE project_id=? AND user_id=? AND comment_id=? AND kind='comment' AND status='waiting'", projectId, userId, commentId)) {
      close(projectId, row.user_id, view(row), { text, by })
    }
  }

  /** A review round was closed (or given up): so is the request that asked for it. */
  function settleRound(requestId, by, { failed = false, text = '' } = {}) {
    const row = sql.get(`SELECT * FROM agent_requests WHERE id=? AND ${OPEN}`, requestId)
    if (row) close(row.project_id, row.user_id, view(row), { failed, text, by: by ?? row.taken_by })
  }

  /** A review request is being worked on: its round was opened by an agent that did not take it from the queue first. */
  function adopt(requestId, by) {
    const row = sql.get("SELECT * FROM agent_requests WHERE id=? AND status='waiting'", requestId)
    if (!row) return
    sql.run("UPDATE agent_requests SET status='taken', taken_by=?, updated=? WHERE id=?", by, now(), requestId)
    sql.experience?.(row.user_id, 'agent.claim', 'ok', '', Date.now()-Date.parse(row.created))
    announce(row.project_id, row.user_id, find(row.project_id, row.user_id, requestId))
  }

  /** The asker takes a request back: it leaves the queue and the conversation. */
  function withdraw(projectId, user, requestId) {
    const request = find(projectId, user.id, requestId)
    if (request.status !== 'waiting' && request.status !== 'taken') throw new HttpError(409, `this request is closed (${request.status})`)
    sql.run('DELETE FROM agent_requests WHERE id=?', request.id)
    if (request.messageId) sql.run('DELETE FROM agent_messages WHERE id=? AND project_id=? AND user_id=?', request.messageId, projectId, user.id)
    // Taken back before any agent had it: nothing was asked of an AI.
    if (request.messageId && request.status === 'waiting') sql.run("DELETE FROM ai_use WHERE project_id=? AND action='asked' AND target=?", projectId, request.messageId)
    announce(projectId, user.id, { ...request, status: 'withdrawn' }, request.messageId ? { drop: request.messageId } : {})
    return request
  }

  /** The conversation was cleared: what was asked in it is no longer waiting. */
  function clear(projectId, userId) {
    sql.run("DELETE FROM agent_requests WHERE project_id=? AND user_id=? AND kind!='review'", projectId, userId)
  }

  return { add, open, get, find, routable, attach, take, reply, finish, settleThread, settleRound, adopt, withdraw, clear, touch, presence, revoke, dispose, brief }
}
