import { humanEdit } from '../auth.mjs'
import { createFileProposals } from '../generated.mjs'

/**
 * Whole files agents offered (lib/generated.mjs): the review panel lists
 * them, shows the new file next to the one it replaces, and a person accepts
 * or rejects each.
 */
export function mountGenerated(app, { sql, docs, projects, ontology, bus, blobs, signedIn, fullScope, project }) {
  const files = createFileProposals({ sql, docs, projects, ontology, bus, blobs })
  app.get('/api/projects/:projectId/file-proposals', signedIn, fullScope, project(), (req, res) => res.json(files.list(req.project.id)))
  app.get('/api/projects/:projectId/file-proposals/:proposalId/file', signedIn, fullScope, project(), (req, res) => {
    const { type, data } = files.bytesOf(req.project.id, req.params.proposalId)
    res.setHeader('Content-Type', type === 'text' ? 'text/plain; charset=utf-8' : type)
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
    res.send(data)
  })
  app.post('/api/projects/:projectId/file-proposals/:proposalId/accept', signedIn, fullScope, humanEdit, project('editor'), (req, res) => res.json(files.accept(req.project.id, req.user, req.params.proposalId)))
  app.post('/api/projects/:projectId/file-proposals/:proposalId/reject', signedIn, fullScope, humanEdit, project('editor'), (req, res) => res.json(files.reject(req.project.id, req.user, req.params.proposalId)))
}
