import { filePatch } from '../gitdiff.mjs'

export const proposalAuthor = (proposal, user) => proposal.source === 'agent' ? `Agent (for ${proposal.authorName})` : `${proposal.authorName}${proposal.userId === user.id ? ' (you)' : ''}`

/** A proposal as an outside reader needs it: who, why, the hunks a reviewer decides on, and the change as a git diff. */
export function describeProposal(proposal, user) {
  const patch = filePatch(proposal.path, proposal.base, proposal.proposed)
  return {
    proposalId: proposal.id, path: proposal.path, status: proposal.status, by: proposalAuthor(proposal, user), ...(proposal.agentLabel && { agentLabel: proposal.agentLabel }), created: proposal.created,
    rationale: proposal.rationale, ...(proposal.commentId ? { answersComment: proposal.commentId } : {}),
    // Reviewers accept or reject these, by index; a diff hunk may hold several of them.
    hunks: proposal.hunks.map(hunk => ({ index: hunk.index, lines: `${hunk.oldStart + 1}-${Math.max(hunk.oldEnd, hunk.oldStart + 1)}` })),
    added: patch.added, removed: patch.removed,
    preservationChecks: proposal.checks.ok ? 'ok' : proposal.checks.groups,
    diff: patch.diff,
  }
}
