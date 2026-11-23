import { HttpError } from '../model.mjs'
import { readProfile, submissionReport, writeProfile } from '../agent/external-submission.mjs'

/** Word counts and submission checks of a project (shared/wordcount.js, shared/submission.js). */
export function mountSubmission(app, { sql, docs, blobs, projects, signedIn, fullScope, project }) {
  const services = { sql, docs, blobs, projects }

  // `?have=<fingerprint>` answers { unchanged: true } while the project and its profile are what the caller last saw.
  app.get('/api/projects/:projectId/submission', signedIn, fullScope, project(), (req, res) => {
    res.json(submissionReport(services, req.project.id, { have: typeof req.query.have === 'string' ? req.query.have : undefined }))
  })

  app.put('/api/projects/:projectId/submission/profile', signedIn, fullScope, project('editor'), (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new HttpError(400, '投稿要求格式不对 / the profile must be an object')
    writeProfile(sql, req.project.id, req.body)
    sql.event(req.project.id, req.user.id, 'submission.profile', { preset: readProfile(sql, req.project.id).preset })
    res.json(submissionReport(services, req.project.id))
  })
}
