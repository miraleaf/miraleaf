import { entryIssues } from '@shared/bibformat.js'
import { venueLabel } from '@shared/venues.js'

/** How an item stands as something to cite: a preprint, what it lacks, and how its venue reads in a list ("NeurIPS 2017"). */
export function citeStatus(item, target = 'plain') {
  if (item.kind === 'concept') return { preprint: false, missing: [], weak: [], venue: '', year: '' }
  const issues = entryIssues(item, { target })
  const year = (item.date ?? '').slice(0, 4)
  const named = item.venue ? venueLabel(item.venue, year) : ''
  // The label carries the year only for a venue it knows; the year has a column of its own.
  const venue = named && named.endsWith(` ${year}`) && named !== item.venue ? named.slice(0, -year.length - 1) : named
  return { ...issues, venue: issues.preprint ? (item.ids?.arxiv ? 'arXiv' : venue || 'preprint') : venue || item.publisher || '', year }
}

export const addedDate = item => item.originalAdded || item.folderImport?.sourceAdded || item.created || ''

export const SORTS = {
  added: (a, b) => addedDate(b).localeCompare(addedDate(a)),
  date: (a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title),
  year: (a, b) => (b.date ?? '').slice(0, 4).localeCompare((a.date ?? '').slice(0, 4)) || a.title.localeCompare(b.title),
  title: (a, b) => a.title.localeCompare(b.title),
  author: (a, b) => family(a).localeCompare(family(b)) || (a.date ?? '').localeCompare(b.date ?? ''),
}
const family = item => ((item.authors?.[0] ?? item.editors?.[0] ?? '￿').trim().split(/\s+/).pop() ?? '').toLowerCase()

/** The sidebar's ready-made filters: which items each keeps. `local` maps item keys to PDFs on this computer (desktop app). */
export const SMART = {
  recent: item => Date.now() - Date.parse(item.created) < 14 * 86400_000,
  preprint: item => item.kind === 'paper' && citeStatus(item).preprint,
  incomplete: item => item.kind !== 'concept' && citeStatus(item).missing.length > 0,
  untagged: item => item.kind !== 'concept' && !(item.tags?.length),
}

/** Search the visible bibliography and reading notes, excluding database keys and sync timestamps. */
export function searchText(item) {
  const facets = Object.values(item.facets ?? {}).flatMap(facet => [
    facet.summary, facet.concepts, ...(facet.evidence ?? []).map(entry => entry.quote),
  ])
  return [item.title, item.authors, item.editors, item.date, item.venue, item.publisher, item.place,
    item.series, item.volume, item.issue, item.pages, item.edition, item.degree, item.language, item.type,
    item.note, item.tags, item.abstract, item.quote, item.excerpt, item.addedByName, item.citeKey,
    item.kind, item.conceptType, item.aliases, item.family, item.site, item.handle, item.url, item.pdfUrl,
    item.links, item.quotedUrl, ...Object.values(item.ids ?? {}), ...facets].flat().filter(Boolean).join(' ').toLowerCase()
}
