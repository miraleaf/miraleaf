import { isPreprint } from '../../shared/bibformat.js'
import { publicationFor } from '../published.mjs'

export async function citationVersion(library, item) {
  if (!isPreprint(item)) return { item }
  let lookup
  try { lookup = await library.lookupPublished(item) }
  catch { return { item, check: { status: 'unavailable' } } }
  const next = lookup.found && publicationFor(item, lookup.record)
  if (!next) return { item, check: { status: lookup.found ? 'ambiguous' : lookup.failures?.length ? 'unavailable' : 'not_found' } }
  return { item: next, check: { status: 'published', venue: next.venue, year: next.date.slice(0, 4), doi: next.ids.doi,
    via: lookup.record.published?.source ?? lookup.via, url: lookup.record.published?.url ?? next.url } }
}
