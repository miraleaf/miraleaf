import { z } from 'zod'
import { title, uuid } from '../model.mjs'

const confirm = z.literal(true).describe('Only after the user approves this action and its scope.')
const full = { outside: true, scope: 'full', effect: 'change' }
export const collaborationTools = [
  {
    ...full, project: false, name: 'project_create', title: 'Create a writing project', role: 'viewer',
    description: 'Create a project with an unbound full token. Connect to its returned MCP path to work there.',
    input: z.strictObject({ name: title.describe('Project title.'), template: z.string().max(100).default('blank').describe('Template key, blank by default.'), confirm }),
    run({ services, user }, { name, template }) {
      const { id } = services.createProject(user, { name, template })
      return { id, mcpPath: '/api/sdk/projects/' + id + '/mcp' }
    },
  },
  {
    ...full, name: 'project_invite', title: 'Create a private project invitation link', role: 'owner',
    description: 'Owner only. Create a reusable access link for the approved role, without sending a message. Treat the returned URL as a secret. Never put it in project files or comments.',
    input: z.strictObject({ role: z.enum(['viewer','editor']).describe('Access for anyone who receives the link.'),
      days: z.int().min(1).max(30).default(7).describe('Days until expiration.'), confirm }),
    run: ({ services, user, projectId }, input) => services.inviteLink(user, projectId, input),
  },
  {
    ...full, project: false, name: 'project_join', title: 'Accept a project invitation', role: 'viewer', private: true,
    description: 'Join with an invitation token provided by the user, using their own unbound full connection. Membership is visible to collaborators.',
    input: z.strictObject({ token: z.string().regex(/^[a-zA-Z0-9_-]{32}$/).describe('Secret token from the end of an approved invitation URL.'), confirm }),
    run: ({ services, user }, { token }) => services.joinProject(user, token),
  },
  {
    ...full, name: 'project_library', title: 'Manage the project bibliography', role: 'editor',
    description: 'Mount a collection, unmount it or refresh library.bib. This directly writes bibliography metadata for ALL mounted sources visible to collaborators. For selected works prefer cite.',
    input: z.strictObject({
      action: z.enum(['mount','unmount','sync']).describe('Which change to make to the project bibliography.'),
      collection_id: uuid.optional(), confirm,
    }).refine(args => args.action === 'sync' ? !args.collection_id : !!args.collection_id, 'Pass collection_id only for mount or unmount.'),
    run({ services: { library }, user, projectId }, { action, collection_id }) {
      return action === 'sync' ? library.syncBib(user, projectId) : library[action](user, projectId, collection_id)
    },
  },
]
