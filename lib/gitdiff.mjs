import { createHash } from 'node:crypto'
import { structuredPatch } from 'diff'

/**
 * Changes as `git diff` prints them, so that an external agent (or `git apply`)
 * reads an edit the way it reads any other change. Paths are written as git
 * does with core.quotePath=false: UTF-8 as it is, a tab after a name with a space.
 */

const ZERO = '0000000'
/** The abbreviated id git gives this content as a blob. */
const blobId = text => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex').slice(0, 7)

function header(path, { created, deleted, before, after }) {
  const lines = [`diff --git a/${path} b/${path}`]
  if (created) lines.push('new file mode 100644')
  if (deleted) lines.push('deleted file mode 100644')
  lines.push(`index ${before}..${after}${created || deleted ? '' : ' 100644'}`)
  return lines
}

/**
 * One text file's change. `before` null: the file is new; `after` null: it was deleted.
 * Returns the diff ('' when nothing changed) with its line counts.
 */
export function filePatch(path, before, after, { context = 3 } = {}) {
  const created = before == null
  const deleted = after == null
  const a = before ?? ''
  const b = after ?? ''
  if (!created && !deleted && a === b) return { diff: '', added: 0, removed: 0, hunks: 0 }
  const { hunks } = structuredPatch(path, path, a, b, '', '', { context })
  const lines = header(path, { created, deleted, before: created ? ZERO : blobId(a), after: deleted ? ZERO : blobId(b) })
  let added = 0
  let removed = 0
  if (hunks.length) {
    const tab = path.includes(' ') ? '\t' : ''
    lines.push(created ? '--- /dev/null' : `--- a/${path}${tab}`, deleted ? '+++ /dev/null' : `+++ b/${path}${tab}`)
    for (const hunk of hunks) {
      // An empty range is written with the line before it (unified format).
      lines.push(`@@ -${hunk.oldLines ? hunk.oldStart : hunk.oldStart - 1},${hunk.oldLines} +${hunk.newLines ? hunk.newStart : hunk.newStart - 1},${hunk.newLines} @@`)
      for (const line of hunk.lines) {
        if (line[0] === '+') added += 1
        else if (line[0] === '-') removed += 1
        lines.push(line)
      }
    }
  }
  return { diff: `${lines.join('\n')}\n`, added, removed, hunks: hunks.length }
}

/** A binary file's change: named, not shown (as `git diff` without --binary). Hashes are content hashes, null when absent. */
export function binaryPatch(path, before, after) {
  const lines = header(path, { created: !before, deleted: !after, before: before ? before.slice(0, 7) : ZERO, after: after ? after.slice(0, 7) : ZERO })
  lines.push(`Binary files ${before ? `a/${path}` : '/dev/null'} and ${after ? `b/${path}` : '/dev/null'} differ`)
  return `${lines.join('\n')}\n`
}

export const gitDiff = (path, before, after, options) => filePatch(path, before, after, options).diff
