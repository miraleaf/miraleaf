import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Which agent is acting while a tool runs, and as what kind of work: the
 * built-in agent (its backend and model), or one outside the server — the
 * name its person gave the access token ("Claude Code"), the client and
 * version it named itself as when it connected (MCP `initialize`), and the
 * model it said it is (`identify_agent`), when it said so.
 *
 * The tool layer (external.mjs) runs every tool inside `actingAs`, so whatever
 * a tool writes — a proposal, a comment, a review — is filed under that agent
 * in the project's AI-use record (lib/aiuse.mjs) without each tool passing it
 * along.
 */

const store = new AsyncLocalStorage()
let builtin = { kind: 'builtin', name: 'Miraleaf agent', backend: null, model: null }

/** The built-in agent as it is configured on this server (lib/agent/index.mjs sets it at start). */
export function setBuiltinAgent({ backend = null, model = null } = {}) {
  builtin = { kind: 'builtin', name: 'Miraleaf agent', backend, model }
}
export const builtinAgent = () => builtin

/** Run `action` as `agent` doing `tool`. */
export const actingAs = (agent, tool, action) => store.run({ agent, tool }, action)

/** The agent and tool of the call in progress, or null outside one. */
export const acting = () => store.getStore() ?? null

/** What kind of work a tool is, as an AI-use statement names it. */
const PURPOSES = {
  propose_edit: 'editing', create_file: 'drafting', cite: 'citations', put_file: 'figures',
  add_comment: 'comments', reply_comment: 'comments',
  review_comment: 'review', submit_review: 'review', review_start: 'review', review_file: 'review',
  claim_check: 'checking', citation_record: 'checking', bib_audit: 'checking', diagnose_compile: 'checking',
}
export function purposeOf(tool) {
  if (!tool) return 'editing'
  if (PURPOSES[tool]) return PURPOSES[tool]
  if (tool.startsWith('revision_')) return 'revision'
  if (tool.startsWith('review')) return 'review'
  return 'editing'
}

/** An identity as stored (JSON text), with what is unknown left out. */
export function agentJson(agent) {
  if (!agent) return null
  const clean = Object.fromEntries(Object.entries(agent).filter(([, value]) => value !== undefined && value !== null && value !== ''))
  return JSON.stringify(clean)
}

export function parseAgent(text) {
  if (!text) return null
  try { return JSON.parse(text) } catch { return null }
}

const CLIENT_NAMES = { 'claude-code': 'Claude Code', 'claude-ai': 'Claude', codex: 'Codex', 'codex-mcp-client': 'Codex', 'gemini-cli-mcp-client': 'Gemini CLI', cursor: 'Cursor', 'cursor-vscode': 'Cursor', 'miraleaf-sdk': 'Miraleaf SDK' }

/** The tool as a person would name it: "Claude Code 2.1.316", "Miraleaf agent (DeepSeek deepseek-flash)". */
export function agentLabel(agent) {
  if (!agent) return 'AI agent'
  if (agent.kind === 'builtin') return `Miraleaf agent${agent.model ? ` (${agent.model})` : ''}`
  const client = agent.client ? CLIENT_NAMES[agent.client.toLowerCase()] ?? agent.client : null
  const tool = client ? `${client}${agent.clientVersion ? ` ${agent.clientVersion}` : ''}` : agent.name || 'AI agent'
  return `${tool}${agent.model ? ` (${agent.model})` : ''}`
}

/** The same agent across calls: one entry per tool, version and model in a summary. */
export const agentKey = agent => agent ? [agent.kind, agent.client ?? agent.name, agent.clientVersion ?? '', agent.model ?? '', agent.backend ?? ''].join('|') : 'unknown'
