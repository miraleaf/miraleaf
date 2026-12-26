import { z } from 'zod'
import { parse } from '../model.mjs'

/**
 * Library lookups by identifier and batch collection of arXiv papers.
 * Reference-manager imports run through the agent tools instead.
 */
export function mountLibraryImport(app, { library, subscriptions, signedIn, fullScope, libraryScope, wrap }) {
  app.post('/api/library/arxiv-batch', signedIn, fullScope, wrap(async (req, res) => {
    const ids = parse(z.array(z.string().max(40)).min(1).max(50), req.body)
    res.json(await subscriptions.lookup(ids))
  }))
  app.post('/api/library/collections/:collectionId/batch', signedIn, fullScope, (req, res) => {
    const items = parse(z.array(z.record(z.string(),z.unknown())).min(1).max(500), req.body)
    res.json(library.saveBatch(req.user, req.params.collectionId, items))
  })

  const identifier = z.object({
    arxiv: z.string().max(80).optional(), doi: z.string().max(300).optional(),
    pmid: z.string().max(120).optional(), pmcid: z.string().max(120).optional(), isbn: z.string().max(40).optional(),
  })
  app.post('/api/library/lookup', signedIn, libraryScope, wrap(async (req, res) => {
    res.json(await library.resolve(parse(identifier, req.body)))
  }))
}
