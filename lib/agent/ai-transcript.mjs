import { z } from 'zod'
import { createHash } from 'node:crypto'
import { HttpError } from '../model.mjs'
import { createAiUse } from '../aiuse.mjs'

export const externalMessage = z.object({
  event_id: z.string().trim().min(1).max(128).describe('Stable unique ID for this message, unchanged on retry.'),
  role: z.enum(['user', 'assistant']).describe('Author of the message.'),
  text: z.string().min(1).max(500000).describe('Verbatim user prompt or visible assistant output.'),
  client: z.string().trim().min(1).max(80).describe('Name of the external AI application.').optional(),
  client_version: z.string().trim().max(80).describe('Version of the external application.').optional(),
  model: z.string().trim().max(120).describe('Model name and version when known.').optional(),
  at: z.iso.datetime({ offset: true }).describe('Original ISO 8601 message time including UTC offset.').optional(),
  turn_id: z.string().max(128).describe('Identifier shared by the prompt and visible reply.').optional(),
  usage: z.string().max(500).describe('Purpose of AI use for this message.').optional(),
  section: z.string().max(200).describe('Affected paper section.').optional(),
  path: z.string().max(500).describe('Project-relative file affected by this message.').optional(),
})

export function recordMessages(sql, projectId, userId, agent, messages, source) {
  const aiUse = createAiUse(sql)
  let inserted = 0
  sql.transaction(() => {
    for (const message of messages) {
      if (!message.text.trim()) throw new HttpError(400, 'Empty AI message')
      const { event_id, role, text, client, client_version, model, at, turn_id, usage, section, path } = message
      const target = 'external:' + event_id
      const digest = createHash('sha256').update(JSON.stringify(message)).digest('hex')
      const previous = sql.get('SELECT detail FROM ai_use WHERE project_id=? AND user_id=? AND target=?', projectId, userId, target)
      if (previous) {
        if (JSON.parse(previous.detail).digest !== digest) throw new HttpError(409, 'AI message ID already used for different content')
        continue
      }
      const identity = { ...agent, kind: 'outside', client: client || agent.client, clientVersion: client_version || (client ? undefined : agent.clientVersion), model: model || agent.model }
      aiUse.log(projectId, userId, identity, role === 'user' ? 'asked' : 'answered', {
        target, path, section, purpose: 'asking', created: at && new Date(at).toISOString(),
        detail: { text, source, turn_id, usage, digest, receivedAt: new Date().toISOString() },
      })
      inserted++
    }
  })
  return { inserted, skipped: messages.length - inserted }
}
