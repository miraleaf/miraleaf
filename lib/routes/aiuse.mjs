import { z } from 'zod'
import { parse } from '../model.mjs'
import { createAiUse } from '../aiuse.mjs'

/**
 * A project's record of AI use (lib/aiuse.mjs) for its members: what agents
 * did and what was accepted, by agent, kind of work and section, and drafts
 * of the AI-use statement in the forms venues and journals ask for.
 */
export function mountAiUse(app, { sql, signedIn, fullScope, project }) {
  const aiUse = createAiUse(sql)
  app.get('/api/projects/:projectId/ai-use', signedIn, fullScope, project(), (req, res) => res.json(aiUse.summary(req.project.id)))
  const draft = z.object({ style: z.enum(['venue', 'guide', 'journal']).default('venue'), language: z.enum(['en', 'zh']).default('en') })
  app.get('/api/projects/:projectId/ai-use/statement', signedIn, fullScope, project(), (req, res) => {
    const { text, notes } = aiUse.statement(req.project.id, parse(draft, req.query))
    res.json({ text, notes })
  })
}
