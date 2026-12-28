import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { randomToken } from '../auth.mjs'
import { builtinSchemas, callBuiltin } from './external.mjs'
import { currentAgentRole, SECURITY_INSTRUCTIONS } from './security.mjs'

const INSTRUCTIONS = `Miraleaf project tools. The project is a LaTeX paper edited live by human collaborators.
Read before you write. Edits go through propose_edit / create_file and are reviewed by the user hunk by hunk.
Use the ontology tools to connect claims in the paper to artifacts, runs, code commits and datasets.`

/**
 * Streamable-HTTP MCP endpoint (`POST /mcp`). Each agent session receives a
 * bearer grant bound to one project and one user; the grant is the only
 * authority the agent has, so it can never reach other projects.
 */
export function createMcp(services) {
  const grants = new Map()

  function grant({ projectId, user, context, review }) {
    const token = randomToken()
    grants.set(token, { projectId, user, context, review, created: Date.now(), active: true, expires: Date.now() + 30 * 60_000 })
    return token
  }

  function revoke(token) {
    grants.delete(token)
  }

  function serverFor(session) {
    const server = new Server({ name: 'miraleaf', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS + '\n' + SECURITY_INSTRUCTIONS })
    // The same tools an outside agent gets through /api/sdk (lib/agent/external.mjs), called in-process.
    const ctx = { projectId: session.projectId, user: session.user, services, context: session.context, review: session.review,
      editSelection: session.editSelection, githubTurn: session.githubTurn, readPage: session.readPage, thread: () => session.thread ?? null }
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: builtinSchemas(ctx, { mcp: true }) }))
    server.setRequestHandler(CallToolRequestSchema, async request => {
      const result = await callBuiltin(request.params.name, request.params.arguments, ctx)
      services.onToolCall?.(session, request.params.name, request.params.arguments, result)
      const content = [{ type: 'text', text: result.text }]
      if (result.image) content.push({ type: 'image', mimeType: 'image/jpeg', data: result.image })
      return { content, isError: result.isError }
    })
    return server
  }

  async function handle(req, res) {
    const token = req.get('authorization')?.replace(/^Bearer\s+/i, '')
    const session = token && grants.get(token)
    let authorized = Boolean(session?.active && session.expires > Date.now())
    if (authorized) {
      try { currentAgentRole({ ...session, services }) } catch { authorized = false }
    }
    if (!authorized) {
      res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'invalid MCP grant' }, id: null })
      return
    }
    if (req.method !== 'POST') {
      res.status(405).set('Allow', 'POST').end()
      return
    }
    const server = serverFor(session)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { transport.close(); server.close() })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  }

  return { grant, revoke, handle, grants }
}
