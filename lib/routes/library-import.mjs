import { z } from 'zod'
import { HttpError, parse } from '../model.mjs'

/**
 * Library: import of reference-manager files (RIS, EndNote, PubMed .nbib,
 * BibTeX) and the lookup of an item by any identifier the library knows
 * (arXiv id, DOI, PubMed id, PMC id, ISBN). A token of scope `library` (the
 * clipper's) may use both, as it may save items.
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

  // The file's text travels in a JSON body: within the API's 8 MB limit, a library of several thousand records.
  const upload = z.object({ text: z.string().min(1).max(7_000_000), filename: z.string().max(300).optional() })
  /** An import's summary as JSON, its list of records left out written a few thousand at a time: a file of very small records leaves hundreds of thousands out. */
  async function sendSummary(res, { skipped, ...rest }) {
    res.status(200).type('application/json')
    res.write(`${JSON.stringify(rest).slice(0, -1)},"skipped":[`)
    for (let at = 0; at < skipped.length && !res.destroyed; at += 2000) {
      const flowing = res.write(`${at ? ',' : ''}${JSON.stringify(skipped.slice(at, at + 2000)).slice(1, -1)}`)
      await new Promise(resolve => {
        if (flowing) { setImmediate(resolve); return }
        const on = () => { res.off('drain', on); res.off('close', on); resolve() }
        res.once('drain', on)
        res.once('close', on)
      })
    }
    res.end(']}')
  }

  // Read and saved in slices, the server's other requests let in between (library.importFilePaced); one import at a time per person.
  const importing = new Set()
  app.post('/api/library/collections/:collectionId/import', signedIn, libraryScope, wrap(async (req, res) => {
    const body = parse(upload, req.body)
    if (importing.has(req.user.id)) throw new HttpError(429, '上一次导入还在进行，请稍候 / an import of yours is still running: wait for it to finish')
    importing.add(req.user.id)
    try { await sendSummary(res, await library.importFilePaced(req.user, req.params.collectionId, body)) } finally { importing.delete(req.user.id) }
  }))

  const identifier = z.object({
    arxiv: z.string().max(80).optional(), doi: z.string().max(300).optional(),
    pmid: z.string().max(120).optional(), pmcid: z.string().max(120).optional(), isbn: z.string().max(40).optional(),
  })
  app.post('/api/library/lookup', signedIn, libraryScope, wrap(async (req, res) => {
    res.json(await library.resolve(parse(identifier, req.body)))
  }))
}
