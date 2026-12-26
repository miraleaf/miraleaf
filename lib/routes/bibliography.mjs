import { humanEdit } from '../auth.mjs'
import { z } from 'zod'
import { parse } from '../model.mjs'
import { createBibliography } from '../bibliography.mjs'
import { confirmInput, createBibAudit } from '../bibaudit.mjs'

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
  app.post('/api/projects/:projectId/bibliography/import', signedIn, fullScope, humanEdit, project('editor'), wrap(async (req, res) => {
    res.json(await bibliography.importItems(req.user, req.project.id, req.body))
  }))
  // The key travels in the body: BibTeX keys hold colons and slashes (DBLP:conf/nips/VaswaniSPUJGKP17).
  const check = z.object({ key: z.string().min(1).max(300), apply: z.boolean().default(false), force: z.boolean().default(false) })
  app.post('/api/projects/:projectId/bibliography/check', signedIn, fullScope, project(), (req, res, next) => req.body?.apply ? humanEdit(req, res, next) : next(), wrap(async (req, res) => {
    const body = parse(check, req.body)
    if (body.apply) projects.access(req.project.id, req.user, 'editor', req.token)
    res.json(await bibliography.checkEntry(req.user, req.project.id, body.key, body))
  }))

  // The audit of every entry against where its paper is recorded (lib/bibaudit.mjs): started here, it runs on and the panel asks for its state.
  const audit = createBibAudit({ sql, docs, projects, library })
  app.get('/api/projects/:projectId/bibliography/audit', signedIn, fullScope, project(), (req, res) => res.json(audit.report(req.project.id)))
  app.post('/api/projects/:projectId/bibliography/audit', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ keys: z.array(z.string().min(1).max(300)).max(500).optional(), again: z.boolean().default(false) }), req.body ?? {})
    res.status(202).json(audit.start(req.user, req.project.id, body))
  })
  // A person's word that an entry is right: a work the services do not hold (a Chinese journal, a report, a web page).
  app.post('/api/projects/:projectId/bibliography/audit/confirm', signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(confirmInput, req.body)
    res.json(audit.confirm(req.user, req.project.id, body.key, body))
  })

  app.post('/api/projects/:projectId/bibliography/audit/fix', signedIn, fullScope, humanEdit, project('editor'), (req, res) => {
    const result = audit.fix(req.user, req.project.id, parse(z.object({ key: z.string().min(1).max(300) }), req.body).key)
    bus?.emit(req.project.id, { type: 'files' })
    res.json(result)
  })

  const lookup = z.object({ apply: z.boolean().default(false), force: z.boolean().default(false) })
  app.post('/api/library/items/:itemId/published', signedIn, libraryScope, wrap(async (req, res) => {
    res.json(await library.findPublished(req.user, req.params.itemId, parse(lookup, req.body ?? {})))
  }))
}
