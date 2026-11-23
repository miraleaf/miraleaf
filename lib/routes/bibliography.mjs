import { z } from 'zod'
import { parse } from '../model.mjs'
import { createBibliography } from '../bibliography.mjs'

/**
 * A project's bibliography and the library (lib/bibliography.mjs): the
 * submission target its entries are written for, what its .bib holds, the
 * import of library items as entries, and the published version of an entry
 * or of a library item (lib/published.mjs).
 */
export function mountBibliography(app, { sql, docs, projects, library, bus, signedIn, fullScope, libraryScope, project, wrap }) {
  const bibliography = createBibliography({ sql, docs, projects, library, bus })

  app.get('/api/projects/:projectId/bibliography', signedIn, fullScope, project(), (req, res) => res.json(bibliography.overview(req.user, req.project.id)))
  app.put('/api/projects/:projectId/bibliography/settings', signedIn, fullScope, project('editor'), (req, res) => res.json(bibliography.configure(req.user, req.project.id, req.body)))
  // Looking a preprint up asks other sites and can take a while: the answer comes when every item is settled.
  app.post('/api/projects/:projectId/bibliography/import', signedIn, fullScope, project('editor'), wrap(async (req, res) => {
    res.json(await bibliography.importItems(req.user, req.project.id, req.body))
  }))
  // The key travels in the body: BibTeX keys hold colons and slashes (DBLP:conf/nips/VaswaniSPUJGKP17).
  const check = z.object({ key: z.string().min(1).max(300), apply: z.boolean().default(false), force: z.boolean().default(false) })
  app.post('/api/projects/:projectId/bibliography/check', signedIn, fullScope, project(), wrap(async (req, res) => {
    const body = parse(check, req.body)
    if (body.apply) projects.access(req.project.id, req.user, 'editor', req.token)
    res.json(await bibliography.checkEntry(req.user, req.project.id, body.key, body))
  }))

  const lookup = z.object({ apply: z.boolean().default(false), force: z.boolean().default(false) })
  app.post('/api/library/items/:itemId/published', signedIn, libraryScope, wrap(async (req, res) => {
    res.json(await library.findPublished(req.user, req.params.itemId, parse(lookup, req.body ?? {})))
  }))
}
