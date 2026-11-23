import { z } from 'zod'
import { parse } from '../model.mjs'

/**
 * Library: import of reference-manager files (RIS, EndNote, PubMed .nbib,
 * BibTeX) and the lookup of an item by any identifier the library knows
 * (arXiv id, DOI, PubMed id, PMC id, ISBN). A token of scope `library` (the
 * clipper's) may use both, as it may save items.
 */
export function mountLibraryImport(app, { library, signedIn, libraryScope, wrap }) {
  // The file's text travels in a JSON body: within the API's 8 MB limit, a library of several thousand records.
  const upload = z.object({ text: z.string().min(1).max(7_000_000), filename: z.string().max(300).optional() })
  app.post('/api/library/collections/:collectionId/import', signedIn, libraryScope, (req, res) => {
    res.json(library.importFile(req.user, req.params.collectionId, parse(upload, req.body)))
  })

  const identifier = z.object({
    arxiv: z.string().max(80).optional(), doi: z.string().max(300).optional(),
    pmid: z.string().max(120).optional(), pmcid: z.string().max(120).optional(), isbn: z.string().max(40).optional(),
  })
  app.post('/api/library/lookup', signedIn, libraryScope, wrap(async (req, res) => {
    res.json(await library.resolve(parse(identifier, req.body)))
  }))
}
