import { z } from 'zod'
import { HttpError } from '../model.mjs'
import { createRevisions } from '../revisions.mjs'
import { parseReviews } from '../../shared/revision.js'

/**
 * A revision round for an agent: the reviewers' points of a decision letter,
 * each discussed in a comment thread, and the response letter. Changing the
 * paper stays what it is everywhere else — propose_edit with the point's
 * comment_id, which a person accepts — and the letter then quotes what was
 * accepted. These tools read the round and write the answers.
 */

const revisionsOf = services => createRevisions({ sql: services.sql, comments: services.comments, blobs: services.blobs, bus: services.bus })

const brief = round => ({
  roundId: round.id, title: round.title, status: round.status, journal: round.journal || undefined, manuscript: round.manuscript || undefined,
  progress: `${round.answered} of ${round.total} points answered, ${round.changed} with accepted changes`,
  ...(round.letter ? { editorLetter: round.letter.slice(0, 4000) } : {}),
  reviewers: round.reviewers.map(reviewer => ({
    reviewer: reviewer.name,
    points: reviewer.points.map(point => ({
      point: point.label, text: point.text, comment_id: point.commentId, threadResolved: point.resolved, replies: point.replies, openProposals: point.proposals,
      response: point.response || null,
      acceptedChanges: point.changes.map(change => ({ path: change.path, ...(change.location ? { section: change.location } : {}), before: change.before.slice(0, 1200), after: change.after.slice(0, 1200) })),
    })),
  })),
})

export const revisionTools = [
  {
    name: 'revision_points',
    title: 'Read journal revision points',
    effect: 'read',
    mcpDescription: 'Read the reviewer points, their comment threads, draft author responses, and accepted changes in the selected revision round.',
    role: 'viewer',
    description: 'The revision round of this paper: what the journal\'s reviewers asked, point by point (labels such as "R1.3", "E.1" for the editor), each with its comment thread (comment_id), the authors\' response so far, and the changes already accepted for it. Without round_id, the open round. To act on a point: read the passage, propose_edit with comment_id set to the point\'s thread, then revision_respond.',
    input: z.object({ round_id: z.uuid().optional() }),
    async run({ projectId, services }, { round_id }) {
      const revisions = revisionsOf(services)
      return brief(round_id ? revisions.get(projectId, round_id) : revisions.latest(projectId))
    },
  },
  {
    name: 'revision_respond',
    title: 'Update response to reviewer',
    effect: 'change',
    mcpDescription: 'Replace the current draft response to a reviewer point. The draft appears in Miraleaf’s response letter and can be edited by the authors.',
    role: 'editor',
    description: 'Write the authors\' response to one reviewer point for the response letter (it replaces the response there; the authors can edit it). Say what was done and where, in the authors\' voice ("We have …"), in the language of the reviews. Write it as it will stand in the letter the journal receives, that is, as if the change you proposed for this point has been accepted: no "proposed", no "pending acceptance", nothing about proposals, threads or this tool. The authors see next to the point which proposals are still open or were rejected, and correct the response then; tell them in your reply, not in the response, what is still open. When the point needs a new experiment, data you do not have, or the authors\' decision, the response says what will be done, and you change nothing in the paper. Plain prose; $…$ is kept, \\ref{…} and \\eqref{…} print as the number of their target in the manuscript and \\cite{…} as author and year. The accepted changes are quoted in the letter automatically: do not paste them.',
    input: z.object({ point: z.string().min(1).max(60).describe('The point\'s label, e.g. "R1.3".'), response: z.string().trim().min(1).max(8000), round_id: z.uuid().optional() }),
    async run({ projectId, user, services }, { point, response, round_id }) {
      const revisions = revisionsOf(services)
      const found = revisions.findPoint(projectId, { revisionId: round_id, label: point })
      const round = revisions.setPoint(projectId, user, found.id, { response })
      return { point, saved: true, progress: `${round.answered} of ${round.total} points answered` }
    },
  },
  {
    name: 'revision_import',
    title: 'Import decision letter',
    effect: 'add',
    role: 'editor',
    description: 'Start a revision round from the text of a decision letter: it is split into reviewers and numbered points along the letter\'s own headings and numbering, and each point becomes a comment thread. Pass version_id for the saved version that was submitted (list_versions), so the marked-up manuscript can be compared against it. Check the answer: a letter with unusual formatting may need its points fixed by the authors in Miraleaf.',
    input: z.object({
      title: z.string().trim().min(1).max(160).describe('What the authors call this round, e.g. "R1" or "Major revision, March".'),
      text: z.string().min(20).max(200_000), version_id: z.uuid().optional(), journal: z.string().max(200).default(''), manuscript: z.string().max(200).default(''),
    }),
    async run({ projectId, user, services }, { title, text, version_id, journal, manuscript }) {
      const parsed = parseReviews(text)
      if (!parsed.reviewers.length) throw new HttpError(400, 'no reviewer points found in this text')
      return brief(revisionsOf(services).create(projectId, user, { title, versionId: version_id ?? null, journal, manuscript, letter: parsed.letter.slice(0, 40_000), reviewers: parsed.reviewers.map(reviewer => ({ ...reviewer, points: reviewer.points.map(point => ({ ...point, text: point.text.slice(0, 7000) })) })) }))
    },
  },
  {
    name: 'revision_letter',
    title: 'Read draft response letter',
    effect: 'read',
    role: 'viewer',
    description: 'The response letter of a revision round as it stands: every point, the authors\' response, and the accepted changes quoted. format: tex (compiles on its own), md, or txt.',
    input: z.object({ format: z.enum(['tex', 'md', 'txt']).default('md'), round_id: z.uuid().optional() }),
    async run({ projectId, services }, { format, round_id }) {
      const revisions = revisionsOf(services)
      const round = round_id ? revisions.get(projectId, round_id) : revisions.latest(projectId)
      return revisions.letter(projectId, round.id, { format })
    },
  },
]
