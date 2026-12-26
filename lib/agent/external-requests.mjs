import { z } from 'zod'
import { HttpError, tongueOf } from '../model.mjs'
import { abandonRound, requestedRound } from './external-review.mjs'
import { diagnoseCompile } from '../compile-diagnostics.mjs'

/**
 * The queue of what people asked "the agent" in the app while the server has
 * no model (lib/agent/requests.mjs), as an outside agent works through it:
 * see what waits, take one, say what it is doing, close it with an answer.
 * The work itself is done with the ordinary tools (propose_edit,
 * reply_comment, review_start …). A request belongs to the person who made
 * it, and only an agent holding that person's access token sees it.
 */

const clip = (text, length) => text.length > length ? `${text.slice(0, length)}…` : text
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const who = (entry, user) => entry.byAgent ? entry.agentLabel || `Agent (for ${entry.authorName})` : entry.author === user.id ? `${entry.authorName} (you)` : entry.authorName

/** One line on what a request is about, for the list. */
function about(services, projectId, request) {
  if (request.kind === 'comment') {
    const thread = services.comments.get(projectId, request.commentId)
    if (!thread) return 'a comment thread that was deleted since'
    return `comment on ${thread.path ?? 'the project'}${thread.line ? `:${thread.line}` : ''}: “${clip(thread.content, 160)}”${request.text ? ` — ${clip(request.text, 160)}` : ''}`
  }
  if (request.kind === 'review') return `a simulated review round (${request.options?.venue ?? 'generic'})${request.text ? `: ${clip(request.text, 160)}` : ''}`
  return clip(request.text, 300)
}

const NEXT = 'Call take_request before you work on any of these (it hands out the oldest, with what the user had selected): until you do, the user sees the request as waiting, and nothing you read, find or write reaches them — only reply_request and finish_request write into their agent panel, your own output does not. Close each one with finish_request, then take the next.'

const HOW = {
  message: 'This is what the user typed to the agent in Miraleaf; `context` is what they had open and selected when they asked ("this paragraph", "here" mean that selection). Do it with the tools: read the files first; changes are proposals (propose_edit, create_file) that show on the user\'s page for them to accept. When useful, share a brief public note about the question you want to check and why it matters with reply_request (progress: true). Close with finish_request: its text is your answer in the user\'s agent panel — in two or three plain sentences, what you proposed and what they should look at (the app shows each change in place and links it there: no diff, no before/after, no tables). Write to the user in `language`.',
  comment: 'The user handed you this comment thread. Read the file around the commented text. If the text should change, propose the smallest edit that settles it with propose_edit, comment_id set to the thread, and say in the thread with reply_comment what you proposed; if no edit is needed, answer the question there. Do not resolve the thread: accepting your proposal resolves it. Answer in `language`. Then close with finish_request.',
  review: 'The user started a simulated peer review in Miraleaf\'s Reviewer panel. `review` holds the round and each role\'s instructions: carry it out with review_comment and submit_review (its round_id is `review.roundId`). Filing the area chair\'s meta-review closes the round and this request; the Reviewer panel shows the round as it fills.',
}

// Re-read at take time. A coauthor may have replied or edited the passage since the handoff.
function threadView(thread, user, preview = false) {
  const entries = [thread, ...thread.replies]
  const messages = preview && entries.length > 3 ? [thread, ...entries.slice(-2)] : entries
  const limit = preview ? 360 : 1200
  return {
    commentId: thread.id, path: thread.path, line: thread.line,
    quote: clip(thread.current ?? thread.quote ?? '', limit),
    ...(thread.current === null ? { note: 'the commented text is gone from the file: find the passage it refers to' } : {}),
    ...(thread.current != null && thread.quote && thread.current !== thread.quote ? { originalQuote: clip(thread.quote, limit) } : {}),
    resolved: thread.resolved, openProposals: thread.proposals.filter(proposal => proposal.status === 'open').length,
    ...(preview ? { messageCount: entries.length } : {}),
    messages: messages.map(entry => `${who(entry, user)}: ${preview ? clip(entry.content, limit) : entry.content}`),
  }
}

/** A request as the agent that took it needs it: what was asked, what the user was looking at, the thread or the round it is about. */
function handOver(ctx, request) {
  const { projectId, user, services, by } = ctx
  // `language`: what the user chose for agents to write in (answers, replies, comments; the paper keeps its own).
  const out = { requestId: request.id, kind: request.kind, status: request.status, asked: request.created, askedBy: user.name, language: tongueOf(user) }
  if (request.kind === 'message') {
    out.request = request.text
    if (request.options?.subject) out.subject = request.options.subject
    if (request.options?.handoff) {
      const prior = services.requests.find(projectId, user.id, request.options.handoff)
      out.previous = { by: prior.takenBy, subject: prior.options?.subject, question: prior.text, answer: prior.result, links: prior.options?.links }
      const ids = new Set([prior.commentId, ...(prior.options?.links ?? []).filter(link => link.kind === 'comment').map(link => link.id)].filter(Boolean))
      if (ids.size) {
        const threads = services.comments.list(projectId).filter(thread => ids.has(thread.id))
        out.discussion = threads.sort((a, b) => Number(a.resolved) - Number(b.resolved)).slice(0, 3).map(thread => threadView(thread, user, true))
      }
    }
    if (request.context?.file || request.context?.selection) out.context = { file: request.context.file ?? null, line: request.context.line ?? null, ...(request.context.selection ? { selection: request.context.selection } : {}) }
    const build = services.builds.latest(projectId, user.id)
    if (request.context?.buildId) {
      const diagnosis = request.context.buildId === build?.id && diagnoseCompile(ctx, build)
      if (!diagnosis || diagnosis.stale) {
        return { ...out, note: 'The manuscript or build changed. Do not propose edits. Close with finish_request (failed: true) and ask for a fresh build.' }
      }
      return { ...out, diagnosis, how: 'Follow diagnosis.next. Explain the cause and suggested fix in the requested language with finish_request.' }
    }
    if (build) out.lastCompile = { status: build.status, pages: build.pages, errors: build.issues.filter(issue => issue.level === 'error').slice(0, 5) }
  } else if (request.kind === 'comment') {
    const thread = services.comments.get(projectId, request.commentId)
    if (!thread) return { ...out, note: 'The comment thread was deleted since: close the request with finish_request (failed: true).' }
    out.thread = threadView(thread, user)
    if (request.text) out.request = request.text
    else if (thread.replies.length) out.request = 'The last message in the thread is what is asked of you.'
  } else {
    if (request.text) out.request = request.text
    out.review = requestedRound(services, projectId, request, by)
  }
  return { ...out, how: HOW[request.kind] }
}

export const requestTools = [
  {
    name: 'list_requests',
    title: 'List agent requests',
    effect: 'read',
    role: 'editor',
    outside: true,
    description: 'What the user asked "the agent" in Miraleaf that waits for you (a server without a model of its own hands such requests to the user\'s own agent): messages typed in the agent panel, selections to rework, comment threads, review rounds — oldest first, with those you took and have not closed. `wait` (seconds, up to 25) holds the call until one arrives: call it again and again to stay listening. Take one with take_request before working on it: your answer reaches the user only through finish_request.',
    input: z.object({ wait: z.number().min(0).max(25).optional().describe('Seconds to wait for a request when none is waiting.') }),
    async run({ projectId, user, services, by }, { wait = 0 }) {
      const { requests } = services
      const until = Date.now() + wait * 1000
      requests.touch(projectId, user.id)
      for (;;) {
        const open = requests.open(projectId, user.id).filter(request => requests.routable(request) && (request.status === 'waiting' || request.takenBy === by))
        if (open.length || Date.now() >= until) {
          return {
            requests: open.map(request => ({ requestId: request.id, kind: request.kind, status: request.status === 'taken' ? 'taken by you' : 'waiting', asked: request.created, about: about(services, projectId, request) })),
            // Said in the answer itself: a model that reads the list tends to start on the work at once, and then the user never hears of it.
            ...(open.length ? { next: NEXT } : { note: 'Nothing is waiting.' }),
          }
        }
        await sleep(Math.min(400, Math.max(0, until - Date.now())))
      }
    },
  },
  {
    name: 'take_request',
    title: 'Take agent request',
    effect: 'change',
    role: 'editor',
    outside: true,
    description: 'Take a request from list_requests (the oldest waiting one when no id is given): the user sees in Miraleaf that you are working on it. The answer holds what was asked, what the user had open and selected then, the comment thread or the review round it is about, and how to proceed. Close it with finish_request.',
    input: z.object({ request_id: z.uuid().optional() }),
    async run(ctx, { request_id }) {
      return handOver(ctx, ctx.services.requests.take(ctx.projectId, ctx.user, request_id, ctx.by))
    },
  },
  {
    name: 'reply_request',
    title: 'Reply to agent request',
    effect: 'add',
    role: 'editor',
    outside: true,
    description: 'Write into the user\'s agent panel while you work on a request you took: a message to them, or with progress: true a short note on what you are doing ("reading sections/method.tex"). The closing answer goes with finish_request.',
    input: z.object({ request_id: z.uuid(), text: z.string().trim().min(1).max(20000), progress: z.boolean().optional() }),
    async run({ projectId, user, services, by }, { request_id, text, progress }) {
      const result = services.requests.reply(projectId, user, request_id, by, progress ? clip(text, 300) : text, { progress })
      services.requests.touch(projectId, user.id)
      return result
    },
  },
  {
    name: 'finish_request',
    title: 'Close agent request',
    effect: 'change',
    role: 'editor',
    outside: true,
    description: 'Close a request you took. `text` is your answer in the user\'s agent panel: what you did, what you proposed and what they should review. With failed: true the request is closed as not done and `text` says why. A review round is closed by filing the area chair\'s meta-review (submit_review), not here.',
    input: z.object({ request_id: z.uuid(), text: z.string().trim().max(20000).default(''), failed: z.boolean().optional() }),
    async run({ projectId, user, services, by }, { request_id, text, failed }) {
      const { requests } = services
      const request = requests.find(projectId, user.id, request_id)
      if (request.kind === 'review' && request.status === 'taken') {
        if (!failed) throw new HttpError(409, 'a review round is closed by filing the area chair\'s meta-review: submit_review with reviewer "chair"')
        abandonRound(services, projectId, request.options?.roundId, text || 'the outside agent gave the round up')
      }
      const closed = requests.finish(projectId, user, request_id, by, { failed, text })
      requests.touch(projectId, user.id)
      const waiting = requests.open(projectId, user.id).filter(entry => entry.status === 'waiting' && requests.routable(entry)).length
      return { ok: true, requestId: closed.id, status: closed.status, waiting, ...(waiting ? { next: `${waiting} more ${waiting === 1 ? 'request is' : 'requests are'} waiting: take_request hands you the next one.` } : {}) }
    },
  },
]
