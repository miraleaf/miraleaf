import { reviewParts } from './hunks.js'

/**
 * Where the hunks of a file's open proposals stand in the file as it is now, and which of them are shown in place.
 *
 * Several open proposals may rewrite the same lines: asked twice to change a paragraph, an agent leaves two proposals
 * on it until one is settled. Drawn together in place, the paragraph shows what both add and reads longer with every
 * request, whatever each proposal says. So a passage shows one rewriting, the newest; an older hunk that rewrites
 * lines a newer one rewrites is `hidden` (it stays in the review panel). Insertions hide nothing and are never hidden:
 * two additions at one place are two additions.
 *
 * Used by the Visual page (web/src/visual/marks.js), the source editor's marks and the server, where an agent's new
 * proposal withdraws what the same agent proposed for those lines before (lib/proposals.mjs).
 */

/** Whether every hunk's removed lines (and the line before an insertion) stand in `text` on the lines the hunk names. */
export function hunksStandIn(text, hunks) {
  const lines = text.split('\n')
  return hunks.every(hunk => hunk.removed.every((line, index) => lines[hunk.oldStart + index] === line)
    && (hunk.removed.length > 0 || hunk.before.length === 0 || lines[hunk.oldStart - 1] === hunk.before[hunk.before.length - 1]))
}

/** Whether two placed hunks rewrite some of the same text. */
export const rewritesSame = (one, other) => Boolean(one.removed && other.removed) && one.at < other.end && other.at < one.end

/**
 * The hunks of the open proposals on `path`, newest proposal first, each with where it stands in `live`:
 * `{ proposal, hunk, key, at, end, removed, added, hidden }` — `at`–`end` is the text it removes (empty for an
 * insertion), `key` is `<proposal id>:<hunk index>`. A hunk whose text is no longer in the file is left out.
 */
export function placeProposals(proposals, live, path) {
  const out = []
  if (typeof live !== 'string') return out
  const open = proposals.filter(proposal => proposal.status === 'open' && proposal.path === path)
    .map((proposal, order) => ({ proposal, order }))
    .sort((a, b) => (a.proposal.created < b.proposal.created ? 1 : a.proposal.created > b.proposal.created ? -1 : a.order - b.order))
  for (const { proposal } of open) {
    // A long proposal is listed without its two texts (`texts: false`). Its hunks are then placed by the file as it is:
    // where every one of them stands on its lines there, as if the file were what it was written against; else by their text.
    const parts = proposal.hunks.flatMap(reviewParts)
    const base = proposal.texts === false ? (hunksStandIn(live, parts) ? live : '') : proposal.base
    const starts = [0]
    for (const line of base.split('\n')) starts.push(starts[starts.length - 1] + line.length + 1)
    for (const hunk of parts) {
      const removed = hunk.removed.join('\n')
      const added = hunk.added.join('\n')
      let at = Math.min(starts[hunk.oldStart] ?? base.length, base.length)
      if (live !== base) {
        // The file moved on since the proposal was made: find the hunk by its text.
        // An insertion is found by the lines before it (at the end of the file the last of them may be the empty one).
        const context = hunk.before.join('\n')
        const needle = removed ? [removed] : [`${context}\n`, context, context.trimEnd()].filter(text => text.trim())
        const where = needle.map(text => [text, live.indexOf(text)]).find(([text, found]) => found >= 0 && live.indexOf(text, found + 1) < 0)
        if (!where) continue
        at = removed ? where[1] : where[1] + where[0].length
      }
      const item = { proposal, hunk, key: `${proposal.id}:${hunk.index}`, at, end: at + removed.length, removed, added, hidden: false }
      item.hidden = out.some(other => other.proposal !== proposal && !other.hidden && rewritesSame(other, item))
      out.push(item)
    }
  }
  return out
}
