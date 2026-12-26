import { z } from 'zod'
import { HttpError, id, now } from '../model.mjs'
import { toolMap } from './tools.mjs'
import { PERSONAS, VENUES, chairSystem, ensureRoundVenue, filedReview, isJournal, panelist, personaOf, reviewerSystem, reviewInput, venueForRound } from './reviewer.mjs'
import { setFor } from './agent-plugins.mjs'

/**
 * A simulated review round played by an agent outside Miraleaf, with its own
 * model: the same reviewers, venue forms and methodology as the built-in round
 * (lib/agent/index.mjs runs those with DeepSeek), and the same record, so the
 * Reviewer panel shows either kind. review_start hands out each role's
 * instructions; review_comment and submit_review file what the role produced.
 *
 * A round can also be asked for in the Reviewer panel while the server has no
 * model (queueRound): it is opened at once, so the panel shows it, and waits
 * as a request (lib/agent/requests.mjs) for an outside agent to carry it out.
 */

const REVIEWERS = ['rigor', 'novelty', 'clarity']
const DAY = 24 * 3600_000
// The methodology is long and the same for every role: it is served once by reviewer_methodology.
const brief = text => text.replace(/\n*<reviewer-methodology>[\s\S]*<\/reviewer-methodology>\s*$/, '\n\nThe reviewing methodology is the answer of the reviewer_methodology tool: read it once before you start.')

function load({ sql }, projectId, roundId) {
  const row = roundId
    ? sql.get('SELECT * FROM review_rounds WHERE id=? AND project_id=?', roundId, projectId)
    : sql.get('SELECT * FROM review_rounds WHERE project_id=? ORDER BY created DESC LIMIT 1', projectId)
  if (!row) throw new HttpError(404, roundId ? '审稿轮次不存在 / review round not found' : 'no review round yet: start one with review_start')
  const data = JSON.parse(row.data)
  ensureRoundVenue(row.venue, data)
  return { id: row.id, projectId: row.project_id, userId: row.user_id, venue: row.venue, status: row.status, created: row.created, updated: row.updated, data }
}

function save({ sql, bus }, round) {
  sql.run(`INSERT INTO review_rounds (id,project_id,user_id,venue,status,data,created,updated) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data, updated=excluded.updated`,
  round.id, round.projectId, round.userId, round.venue, round.status, JSON.stringify(round.data), round.created, now())
  bus.emit(round.projectId, { type: 'reviews' })
}

/** The round an outside agent is filing into: one it started, still open. */
function open(services, projectId, roundId) {
  const round = load(services, projectId, roundId)
  if (!round.data.external) throw new HttpError(409, 'this round is run by the built-in agent')
  if (round.status !== 'running') throw new HttpError(409, `this round is closed (${round.status}): start another with review_start`)
  return round
}

function view(round, { instructions = false } = {}) {
  const { data } = round
  const venue = (VENUES[round.venue] ?? VENUES.generic).name
  const attention = data.note?.trim() ? ` The authors ask the panel to pay particular attention to: ${data.note.trim()}` : ''
  const waiting = [...data.reviewers.filter(slot => slot.status !== 'done').map(slot => slot.key), ...(round.status === 'running' ? ['chair'] : [])]
  return {
    roundId: round.id, venue, status: round.status, language: data.language, created: round.created, ...(data.note ? { note: data.note } : {}),
    // Asked for in the Reviewer panel: closing the round closes that request.
    ...(data.request ? { requestId: data.request } : {}),
    by: data.external ? 'an outside agent' : 'the built-in agent',
    reviewers: data.reviewers.map(slot => ({
      reviewer: slot.key, label: slot.label, name: slot.name, status: slot.status, comments: slot.comments.length,
      ...(slot.review ? { review: slot.review } : {}), ...(slot.error ? { error: slot.error } : {}),
      ...(instructions && slot.status !== 'done' ? { instructions: brief(reviewerSystem(personaOf(data, slot.key), round.venue, data.language)) } : {}),
    })),
    chair: { status: data.meta.status, ...(data.meta.review ? { review: data.meta.review } : {}), ...(instructions && round.status === 'running' ? { instructions: brief(chairSystem(round.venue, data.language)) } : {}) },
    ...(round.status === 'running' ? { waitingFor: waiting } : {}),
    ...(instructions ? {
      task: `Review the paper in this project as a submission to ${venue}.${attention}`,
      how: 'Play the reviewers one after another, each with a fresh mind: in a sub-agent or session of its own if you can, so that one reading does not colour the next. As a reviewer, follow that role\'s instructions: read the whole paper, leave comments with review_comment and file the review with submit_review, both with this round_id and the reviewer\'s name. When all have filed, be the fourth role (the area chair; in a journal round the handling editor): get_review returns the filed reviews, and submit_review with reviewer "chair" files the meta-review or decision letter and closes the round. The Reviewer panel in Miraleaf shows the round as it fills.',
    } : {}),
  }
}

function createRound(services, projectId, user, { venue, language, reviewers, note, request = null }) {
  // The venue as the person's plugins have it (their own forms and reviewers: lib/agent/playbooks.mjs); the round keeps them.
  const { key, venueDef, personas } = venueForRound(venue, setFor(services.sql, user.id, projectId))
  const round = {
    id: id(), projectId, userId: user.id, venue: key, status: 'running', created: now(),
    data: {
      external: true, language, note, ...(request ? { request } : {}), ...(venueDef ? { venueDef } : {}), ...(personas ? { personas } : {}),
      reviewers: [...new Set(reviewers)].filter(seat => REVIEWERS.includes(seat)).map(seat => ({ key: seat, ...panelist(seat, key, language, personas), status: 'pending', comments: [], review: null, activity: '' })),
      meta: { ...panelist('chair', key, language), status: 'pending', review: null },
    },
  }
  save(services, round)
  return round
}

/** The round's instructions for whoever carries it out; a round asked for in the app is marked as being worked on. */
function carry(services, round, by) {
  if (round.data.request) services.requests?.adopt(round.data.request, by)
  return view(round, { instructions: true })
}

/**
 * A review asked for in the app while the server has no model: the round is
 * opened, empty, and a request for it waits in the asker's queue.
 */
export function queueRound(services, projectId, user, { venue = 'generic', language = 'en', reviewers = REVIEWERS, note = '' } = {}) {
  const { sql, requests } = services
  const running = sql.get("SELECT id, data, updated FROM review_rounds WHERE project_id=? AND status='running' ORDER BY created DESC LIMIT 1", projectId)
  if (running) {
    const data = JSON.parse(running.data)
    const age = Date.now() - Date.parse(running.updated)
    if (data.external) {
      if (data.request && requests.get(data.request)?.status === 'waiting') throw new HttpError(409, '已有一轮审稿在等待外部 Agent / a review round is already waiting for an outside agent')
      if (age < DAY) throw new HttpError(409, '这篇论文正在审稿中 / a review of this paper is already running')
      // Left by an agent that stopped filing: closed, so that the new round is the one an agent finds.
      abandonRound(services, projectId, running.id, 'the outside agent stopped filing')
      if (data.request) requests.settleRound(data.request, null, { failed: true, text: 'the outside agent stopped filing' })
    } else if (age < 20 * 60_000) throw new HttpError(409, '这篇论文正在审稿中 / a review of this paper is already running')
  }
  const panel = [...new Set(reviewers)].filter(key => REVIEWERS.includes(key))
  if (!panel.length) throw new HttpError(400, 'no reviewers selected')
  // Checked before the request is made: a venue no plugin of theirs has is refused here, not after.
  venueForRound(venue, setFor(sql, user.id, projectId))
  return sql.transaction(() => {
    const request = requests.add(projectId, user, { kind: 'review', text: note, options: { venue, language, reviewers: panel } })
    const round = createRound(services, projectId, user, { venue, language, reviewers: panel, note, request: request.id })
    sql.run('UPDATE agent_requests SET options=? WHERE id=?', JSON.stringify({ ...request.options, roundId: round.id }), request.id)
    return { id: round.id, requestId: request.id }
  })
}

/** What an agent that took a review request from the queue needs to carry it out. */
export function requestedRound(services, projectId, request, by) {
  return carry(services, load(services, projectId, request.options?.roundId), by)
}

/** Close a round that will not be finished, with the reason shown in the Reviewer panel. */
export function abandonRound(services, projectId, roundId, reason, withdrawn = false) {
  const row = roundId && services.sql.get("SELECT id FROM review_rounds WHERE id=? AND project_id=? AND status='running'", roundId, projectId)
  if (!row) return
  const round = load(services, projectId, roundId)
  round.status = 'error'
  services.sql.experience?.(round.userId, 'review.run', withdrawn ? 'cancel' : 'error', withdrawn ? '' : 'unavailable')
  round.data.error = reason
  for (const slot of round.data.reviewers) if (slot.status !== 'done') { slot.status = 'error'; slot.activity = '' }
  save(services, round)
}

/** The asker took the request back: a round nothing was filed in goes with it, one already begun is closed. */
export function withdrawRound(services, projectId, roundId) {
  const row = roundId && services.sql.get("SELECT user_id, data FROM review_rounds WHERE id=? AND project_id=? AND status='running'", roundId, projectId)
  if (!row) return
  if (JSON.parse(row.data).reviewers.some(slot => slot.review || slot.comments.length)) return abandonRound(services, projectId, roundId, '已撤回 / withdrawn', true)
  services.sql.experience?.(row.user_id, 'review.run', 'cancel')
  services.sql.run('DELETE FROM review_rounds WHERE id=?', roundId)
  services.bus.emit(projectId, { type: 'reviews' })
}

export const reviewTools = [
  {
    name: 'review_start',
    title: 'Start or resume simulated peer review',
    effect: 'change',
    mcpDescription: 'Start a simulated peer review for a chosen venue or resume an open review round. A round requested in Miraleaf can be marked as in progress.',
    role: 'editor',
    outside: true,
    description: 'Start a simulated peer review of the paper that you carry out yourself: three reviewers (rigor, novelty, clarity) and an area chair, for a venue\'s form: a conference (generic, iclr, neurips, aaai) or a journal by field (journal, journal-biomed, journal-lifesci, journal-econ, journal-math, journal-humanities, journal-chem, journal-engineering). In a journal round the three are referees, the fourth role (still filed as "chair") is the handling editor, and each files a "decision" (accept, minor_revision, major_revision, reject) in place of scores.rating. The answer holds each role\'s instructions and how to proceed; comments and reviews are filed with review_comment and submit_review and appear in Miraleaf\'s Reviewer panel. A round you left open is continued instead of starting another.',
    input: z.object({
      venue: z.string().trim().min(1).max(60).default('generic').describe('A venue key: generic, iclr, neurips, aaai, a journal or reader form, or a venue of the user\'s own plugins (guide without a topic lists none; the Reviewer panel shows them).'), language: z.enum(['zh', 'en']).optional().describe('The language of the round; by default the agent language the user chose.'),
      reviewers: z.array(z.enum(REVIEWERS)).min(1).max(3).default(REVIEWERS), note: z.string().max(2000).default('').describe('What the authors want the panel to look at in particular.'),
    }),
    async run({ projectId, user, services, by }, { venue, language, reviewers, note }) {
      language ??= user.agentLanguage === 'zh' ? 'zh' : 'en'
      const running = services.sql.get("SELECT id, data, updated FROM review_rounds WHERE project_id=? AND status='running' ORDER BY created DESC LIMIT 1", projectId)
      if (running) {
        // Also the round somebody asked for in the Reviewer panel, with the venue and the note they chose.
        if (JSON.parse(running.data).external) return { resumed: true, ...carry(services, load(services, projectId, running.id), by) }
        // A built-in round that is still moving; one whose server stopped is shown as interrupted and does not block.
        if (Date.now() - Date.parse(running.updated) < 20 * 60_000) throw new HttpError(409, '这篇论文正在审稿中 / a review of this paper by the built-in agent is running')
      }
      return view(createRound(services, projectId, user, { venue, language, reviewers, note }), { instructions: true })
    },
  },
  {
    name: 'review_comment',
    title: 'Add simulated review comment',
    effect: 'change',
    mcpDescription: 'Post an anchored comment in a simulated review round and update the reviewer’s progress.',
    role: 'editor',
    outside: true,
    description: 'As a reviewer of a round you started: leave one comment anchored on a short verbatim quote from a file. It appears in the paper marked with the reviewer, the severity and the category.',
    input: toolMap.get('review_comment').input.extend({ round_id: z.uuid(), reviewer: z.enum(REVIEWERS) }),
    async run(ctx, { round_id, reviewer, ...comment }) {
      const round = open(ctx.services, ctx.projectId, round_id)
      const slot = round.data.reviewers.find(entry => entry.key === reviewer)
      if (!slot) throw new HttpError(400, `reviewer ${reviewer} is not on this round's panel (${round.data.reviewers.map(entry => entry.key).join(', ')})`)
      if (slot.status === 'done') throw new HttpError(409, `reviewer ${reviewer} has filed its review: its comments are closed`)
      const state = { round: round.id, venue: round.venue, reviewer, language: round.data.language, comments: slot.comments, submitted: null, personas: round.data.personas }
      const result = await toolMap.get('review_comment').run({ ...ctx, review: state }, comment)
      if (round.data.request) ctx.services.requests?.adopt(round.data.request, ctx.by)
      slot.status = 'running'
      slot.activity = `read ${comment.path}`
      save(ctx.services, round)
      return result
    },
  },
  {
    name: 'submit_review',
    title: 'File simulated review',
    effect: 'change',
    role: 'editor',
    outside: true,
    description: 'File a role\'s structured review in a round you started: a reviewer\'s review once its comments are left, or — with reviewer "chair", after the reviewers — the meta-review with the ordered revision plan in "actions", which closes the round.',
    input: reviewInput.extend({ round_id: z.uuid(), reviewer: z.enum([...REVIEWERS, 'chair']) }),
    async run({ projectId, user, services, by }, { round_id, reviewer, ...review }) {
      const round = open(services, projectId, round_id)
      // The venue's form: a rating at a conference, a decision at a journal.
      const filed = filedReview(round.venue, review)
      if (round.data.request) services.requests?.adopt(round.data.request, by)
      if (reviewer === 'chair') {
        if (!round.data.reviewers.some(slot => slot.review)) throw new HttpError(409, `no reviewer has filed a review yet: the ${isJournal(round.venue) ? 'handling editor' : 'area chair'} writes from their reviews`)
        round.data.meta = { ...round.data.meta, status: 'done', review: filed, comments: [] }
        // A reviewer that never filed is shown as such, not as still reading.
        for (const slot of round.data.reviewers) if (slot.status !== 'done') { slot.status = 'error'; slot.error = 'did not file a review'; slot.activity = '' }
        round.status = 'done'
        services.sql.experience?.(round.userId, 'review.run')
        services.sql.event(projectId, user.id, 'review.round', { venue: round.venue, status: 'done', external: true })
      } else {
        const slot = round.data.reviewers.find(entry => entry.key === reviewer)
        if (!slot) throw new HttpError(400, `reviewer ${reviewer} is not on this round's panel (${round.data.reviewers.map(entry => entry.key).join(', ')})`)
        slot.review = filed
        slot.status = 'done'
        slot.activity = ''
        delete slot.error
      }
      save(services, round)
      if (round.status === 'done' && round.data.request) services.requests?.settleRound(round.data.request, by)
      const waiting = round.status === 'running' ? [...round.data.reviewers.filter(slot => slot.status !== 'done').map(slot => slot.key), 'chair'] : []
      return {
        ok: true, round: round.status, waitingFor: waiting,
        ...(waiting.length === 1 ? { next: isJournal(round.venue) ? 'Every referee has filed. Now be the handling editor: get_review returns their reports; file the decision letter with submit_review, reviewer "chair".' : 'Every reviewer has filed. Now be the area chair: get_review returns their reviews; file the meta-review with submit_review, reviewer "chair".' } : {}),
      }
    },
  },
  {
    name: 'get_review',
    title: 'Read simulated review round',
    effect: 'read',
    role: 'viewer',
    description: 'A simulated review round of this paper (the latest, or one by id), whoever ran it: each reviewer\'s review and scores, the area chair\'s meta-review and revision plan. For a round you are carrying out, also what is still to do and the instructions of the roles not yet filed. The reviewers\' comments in the text are in list_comments.',
    input: z.object({ round_id: z.uuid().optional() }),
    async run({ projectId, services }, { round_id }) {
      const round = load(services, projectId, round_id)
      return view(round, { instructions: Boolean(round.data.external) && round.status === 'running' })
    },
  },
]
