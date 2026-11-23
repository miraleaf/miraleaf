import express from 'express'
import { z } from 'zod'
import { maxPdf, parse, requireValue, title, uuid } from '../model.mjs'
import { findMainFile } from '../../shared/paper-collab.js'
import { createRevisions } from '../revisions.mjs'

const pointText = z.string().trim().min(1).max(7000)
const reviewerInput = z.object({
  name: z.string().trim().min(1).max(80), editor: z.boolean().optional(),
  points: z.array(z.object({ text: pointText, section: z.string().trim().max(80).optional() })).max(200),
})
const short = z.string().trim().max(200)
const prose = z.string().max(8000)

/** Revision rounds: reviewers' points, the marked-up manuscript, the response letter (lib/revisions.mjs). */
export function mountRevision(app, { sql, docs, blobs, projects, comments, bus, signedIn, fullScope, project }) {
  const revisions = createRevisions({ sql, comments, blobs, bus, projects, docs })
  const base = '/api/projects/:projectId'

  app.get(`${base}/revisions`, signedIn, fullScope, project(), (req, res) => res.json(revisions.list(req.project.id)))
  app.post(`${base}/revisions`, signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({
      title, versionId: uuid.nullish(), journal: short.default(''), manuscript: short.default(''), letter: z.string().max(40_000).default(''),
      reviewers: z.array(reviewerInput).min(1).max(12),
    }), req.body)
    res.status(201).json(revisions.create(req.project.id, req.user, body))
  })
  app.get(`${base}/revisions/:revisionId`, signedIn, fullScope, project(), (req, res) => res.json(revisions.get(req.project.id, req.params.revisionId)))
  app.patch(`${base}/revisions/:revisionId`, signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({
      title: title.optional(), versionId: uuid.nullable().optional(), status: z.enum(['open', 'closed']).optional(),
      journal: short.optional(), manuscript: short.optional(), opening: prose.optional(), closing: prose.optional(),
    }), req.body)
    res.json(revisions.update(req.project.id, req.params.revisionId, body))
  })
  app.delete(`${base}/revisions/:revisionId`, signedIn, fullScope, project('editor'), (req, res) => {
    revisions.remove(req.project.id, req.params.revisionId)
    res.json({ ok: true })
  })

  app.post(`${base}/revisions/:revisionId/points`, signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ reviewer: z.string().trim().min(1).max(80), editor: z.boolean().default(false), text: pointText }), req.body)
    res.status(201).json(revisions.addPoint(req.project.id, req.user, req.params.revisionId, body))
  })
  app.patch(`${base}/revision-points/:pointId`, signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ response: prose.optional(), text: pointText.optional() }), req.body)
    res.json(revisions.setPoint(req.project.id, req.user, req.params.pointId, body))
  })
  app.delete(`${base}/revision-points/:pointId`, signedIn, fullScope, project('editor'), (req, res) => {
    res.json(revisions.removePoint(req.project.id, req.params.pointId))
  })

  // Changes made by hand since the submitted version, to quote under a point; and taking a quoted change off again.
  app.get(`${base}/revisions/:revisionId/changes`, signedIn, fullScope, project(), (req, res) => res.json(revisions.changesSince(req.project.id, req.params.revisionId)))
  app.post(`${base}/revision-points/:pointId/changes`, signedIn, fullScope, project('editor'), (req, res) => {
    const body = parse(z.object({ path: z.string().min(1).max(400), location: z.string().max(200).default(''), before: z.string().max(60_000).default(''), after: z.string().max(60_000).default('') }), req.body)
    res.status(201).json(revisions.attachChange(req.project.id, req.user, req.params.pointId, body))
  })
  app.delete(`${base}/revision-points/:pointId/changes/:changeId`, signedIn, fullScope, project('editor'), (req, res) => {
    res.json(revisions.detachChange(req.project.id, req.params.pointId, req.params.changeId))
  })

  // The response letter: LaTeX (compiles on its own), Markdown, or plain text for a submission system's text box.
  app.get(`${base}/revisions/:revisionId/letter`, signedIn, fullScope, project(), (req, res) => {
    const query = parse(z.object({ format: z.enum(['tex', 'md', 'txt', 'doc']).default('tex'), lang: z.enum(['zh', 'en']).optional(), download: z.string().optional() }), req.query)
    const text = revisions.letter(req.project.id, req.params.revisionId, query)
    res.type('text/plain; charset=utf-8')
    if (query.download !== undefined) res.setHeader('Content-Disposition', `attachment; filename="response-letter.${query.format === 'doc' ? 'tex' : query.format}"`)
    res.send(text)
  })

  // The marked-up manuscript is compiled by a member's desktop app (desktop/compiler.mjs `marked`) and kept for the others.
  app.put(`${base}/revisions/:revisionId/marked.pdf`, signedIn, fullScope, project('editor'), express.raw({ type: () => true, limit: maxPdf }), (req, res) => {
    const query = parse(z.object({ pages: z.coerce.number().int().min(1).max(100_000).optional(), from: short.optional(), to: short.optional(), mode: z.string().max(40).optional() }), req.query)
    res.status(201).json(revisions.setMarked(req.project.id, req.user, req.params.revisionId, req.body, query))
  })
  app.get(`${base}/revisions/:revisionId/marked.pdf`, signedIn, fullScope, project(), (req, res) => {
    const bytes = revisions.markedBytes(req.project.id, req.params.revisionId)
    requireValue(bytes, '还没有标记稿 / no marked-up manuscript yet', 404)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Cache-Control', 'private, no-cache')
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    if (req.query.download !== undefined) res.setHeader('Content-Disposition', 'attachment; filename="marked-manuscript.pdf"')
    res.send(bytes)
  })

  // A saved version as the desktop app needs it to build the old side of a comparison: what the live manifest is for the present.
  app.get(`${base}/versions/:versionId/manifest`, signedIn, fullScope, project(), (req, res) => {
    const files = projects.versionFiles(req.project.id, req.params.versionId)
    const current = sql.get('SELECT main, engine FROM projects WHERE id=?', req.project.id)
    const paths = files.map(file => file.path)
    // The main file may have been renamed since: fall back to what the version itself looks like.
    const main = paths.includes(current.main) ? current.main
      : findMainFile(paths, Object.fromEntries(files.filter(file => file.type === 'text' && /\.tex$/i.test(file.path)).map(file => [file.path, projects.versionText(file.hash)]))) ?? current.main
    res.json({ main, engine: current.engine, files: files.map(({ path, type, hash, size }) => ({ path, type, hash, size })) })
  })
  app.get(`${base}/versions/:versionId/file`, signedIn, fullScope, project(), (req, res) => {
    const file = projects.versionFiles(req.project.id, req.params.versionId).find(item => item.path === String(req.query.path ?? ''))
    requireValue(file, '文件不存在 / file not found', 404)
    const bytes = blobs.get(file.hash)
    requireValue(bytes, '文件内容不存在 / file content is gone', 404)
    res.setHeader('ETag', `"${file.hash}"`)
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    res.type(file.type === 'text' ? 'text/plain; charset=utf-8' : 'application/octet-stream').send(bytes)
  })

}
