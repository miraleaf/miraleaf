import { wordChanges } from '../../../shared/align.js'

/**
 * One side of a hunk with the words that differ marked. Lines that were rewritten
 * beyond recognition are shown whole: marking nearly every word helps nobody.
 */
export function DiffSide({ text, other, className }) {
  if (!text) return null
  const changes = other && text.length + other.length <= 32_000 ? wordChanges(text, other).filter(change => change.end > change.start) : []
  const marked = changes.reduce((sum, change) => sum + change.end - change.start, 0)
  // Nothing of this side differs (the other only adds or only drops words): show it as it is.
  if (other && !changes.length) return <div className={className}>{text}</div>
  if (!changes.length || marked > text.length * 0.7) return <div className={`${className} whole`}>{text}</div>
  const parts = []
  let at = 0
  for (const [index, change] of changes.entries()) {
    if (change.start > at) parts.push(text.slice(at, change.start))
    parts.push(<span key={index} className="w">{text.slice(change.start, change.end)}</span>)
    at = change.end
  }
  if (at < text.length) parts.push(text.slice(at))
  return <div className={className}>{parts}</div>
}
