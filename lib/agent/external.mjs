import { z } from 'zod'
import { describeMcpInputs } from './mcp-arguments.mjs'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { HttpError } from '../model.mjs'
import { binaryPatch, filePatch } from '../gitdiff.mjs'
import { callTool, toolMap, toolSchemas } from './tools.mjs'
import { describeProposal } from './proposal-view.mjs'
import { libraryTools } from './external-library.mjs'
import { libraryRequestTools } from './library-requests.mjs'
import { collaborationTools } from './external-collaboration.mjs'
import { subscriptionTools } from './external-subscriptions.mjs'
import { exportTools } from './external-export.mjs'
import { reviewTools } from './external-review.mjs'
import { requestTools } from './external-requests.mjs'
import { revisionTools } from './external-revision.mjs'
import { submissionTools } from './external-submission.mjs'
import { bibAuditTools } from '../bibaudit.mjs'
import { citeCheckTools } from '../citecheck.mjs'
import { provenanceTools } from './external-provenance.mjs'
import { createFileProposals, generatedTools } from '../generated.mjs'
import { INSTRUCTIONS, accountGuides, forTools, guideIndexFor, indexFor, instructionsFor, officialSet, playbookTextFor, playbooks } from './playbooks.mjs'
import { setFor } from './agent-plugins.mjs'
import { externalMessage, recordMessages } from './ai-transcript.mjs'
import { actingAs, agentLabel, builtinAgent, purposeOf } from './identity.mjs'
import { currentAgentRole, toolPolicyReason } from './security.mjs'
import { checkMarginNote, citationCommands, editorialBrief, editorialPrompt, preprintIds, surveyReadback } from './editorial.mjs'
import { createAiUse } from '../aiuse.mjs'
import { expandSelection } from './selection.mjs'
import { currentFailure } from '../compile-diagnostics.mjs'
import { githubTools } from './github.mjs'
import { inspectPage } from './pages.mjs'

/**
 * The one tool layer of Miraleaf's agents. An agent that runs elsewhere
 * (Claude Code, Codex, a script) calls it with a personal access token, over
 * plain HTTP (`/api/sdk/…/tools/:name`) and MCP (`/api/sdk/…/mcp`); the
 * built-in agent, which the server runs with DeepSeek, calls the same tools
 * in-process (builtinSchemas / callBuiltin below), as an `agent` token would.
 *
 * An edit is a proposal that a person accepts in Miraleaf, and it comes back
 * as a git diff; so does everything else that shows a change (pending
 * proposals and what changed since a version). Only a person in the
 * editor decides which changes enter the manuscript.
 *
 * Nothing here calls a model. What the built-in features ask DeepSeek — a
 * review round, reading a paper, answering a collection's aspects — an outside
 * agent does with its own model and files through these tools, so a server
 * without a model still offers all of it. What people ask "the agent" in the
 * app then waits in a queue that an outside agent works through
 * (external-requests.mjs).
 *
 * How to go about a piece of work is in the playbooks (playbooks.mjs,
 * agent/plugins/miraleaf/skills/): the `guide` tool returns them, the MCP endpoint offers
 * them as prompts, and the instructions given at the start only name them.
 */

export { INSTRUCTIONS }

const rank = { viewer: 1, editor: 2, owner: 3 }
const AGENT_MENTION = /(^|\s)@(agent|ai|助手)(?![\p{L}\p{N}_])/iu
const reuse = (name, extra = {}) => {
  const { title, effect, mcpDescription, description, input, run } = toolMap.get(name)
  return { name, title, effect, mcpDescription, description, input, run, role: 'viewer', ...extra }
}

const describe = describeProposal

function findProposal({ projectId, services }, proposalId) {
  const proposal = services.proposals.get(projectId, proposalId)
  if (!proposal) throw new HttpError(404, '提案不存在 / proposal not found')
  return proposal
}

const fileOffer = ({ projectId, services }, proposalId) => Boolean(services.sql.get('SELECT 1 AS found FROM file_proposals WHERE id=? AND project_id=?', proposalId, projectId))

const underPath = (file, path) => !path || file === path || file.startsWith(path.endsWith('/') ? path : `${path}/`)

/** Every file that differs between a saved version and the project as it is now, as one git diff. */
function versionDiff({ projectId, services }, versionId, path) {
  const { sql, projects, docs } = services
  const version = sql.get('SELECT v.id, v.label, v.auto, v.created, u.name AS author FROM versions v LEFT JOIN users u ON u.id=v.author WHERE v.id=? AND v.project_id=?', versionId, projectId)
  if (!version) throw new HttpError(404, '版本不存在 / version not found')
  const old = new Map(projects.versionFiles(projectId, versionId).map(file => [file.path, file]))
  const current = new Map(projects.currentFiles(projectId).map(file => [file.path, file]))
  const files = []
  let diff = ''
  let added = 0
  let removed = 0
  for (const file of [...new Set([...old.keys(), ...current.keys()])].sort()) {
    if (!underPath(file, path)) continue
    const before = old.get(file)
    const after = current.get(file)
    if (before && after && before.hash === after.hash) continue
    const status = !before ? 'added' : !after ? 'deleted' : 'modified'
    if ((before && before.type !== 'text') || (after && after.type !== 'text')) {
      diff += binaryPatch(file, before?.hash ?? null, after?.hash ?? null)
      files.push({ path: file, status, binary: true })
      continue
    }
    const patch = filePatch(file, before ? projects.versionText(before) : null, after ? docs.text(after.id) : null)
    if (!patch.diff) continue
    diff += patch.diff
    added += patch.added
    removed += patch.removed
    files.push({ path: file, status, added: patch.added, removed: patch.removed })
  }
  return { of: 'version', version: { id: version.id, label: version.label, auto: Boolean(version.auto), created: version.created, author: version.author }, files, added, removed, diff }
}

/** The composition a call is for: the official and the server's plugins, the person's, and their project's (lib/agent/playbooks.mjs). */
const setOf = ctx => ctx?.services?.sql && ctx.user?.id ? setFor(ctx.services.sql, ctx.user.id, ctx.projectId ?? ctx.composition ?? null) : officialSet
// What a playbook needs (`tools`), checked against what the caller has: an outside agent, or the built-in one.
const outsideHas = name => (externalMap.has(name) && !externalMap.get(name).builtinOnly) || LOCAL_TOOLS.has(name)
const builtinHas = name => externalMap.has(name) && !externalMap.get(name).outside && externalMap.get(name).scope !== 'full'

export function builtinEditorial(sql, userId, projectId, task) {
  return editorialPrompt(forTools(setFor(sql, userId, projectId), builtinHas), task)
}

function reviewMargin(ctx, input) {
  if (input.detailed || input.text.length <= 245) return
  let task = ctx.editorialTask
  if (ctx.tokenId && ctx.services.requests) {
    const held = ctx.services.requests.open(ctx.projectId, ctx.user.id).filter(r => r.status === 'taken' && r.options?.holder === ctx.tokenId)
    if (held.length === 1) {
      const job = held[0]
      const before = job.options.handoff && ctx.services.requests.find(ctx.projectId, ctx.user.id, job.options.handoff)
      task = { kind: job.kind, text: job.text, subject: job.options.subject, previous: { links: before?.options?.links } }
    }
  }
  const reason = checkMarginNote(setOf(ctx), task, input)
  if (reason) throw new HttpError(422, reason)
}

function draftView(ctx, id) {
  const draft = findProposal(ctx, id)
  return draftChecks(ctx, draft, describe(draft, ctx.user))
}

function draftChecks(ctx, draft, view) {
  const set = setOf(ctx)
  if (set.playbooks.some(p => p.name === 'cite' && p.layer === 'official')) {
    if (/\.tex$/i.test(draft.path)) {
      const warnings = citationCommands(draft.proposed)
      if (warnings.length) view.citationWarnings = warnings
    }
    const existing = new Set(preprintIds(draft.path, draft.base))
    const added = preprintIds(draft.path, draft.proposed).filter(id => !existing.has(id))
    if (added.length) view.preprintsToVerify = { arxiv: added, next: 'Check these new preprints with lookup_reference before finishing. Prefer verified conference or journal records. Flag any version you could not check.' }
  }
  if (/\.tex$/i.test(draft.path) && set.playbooks.some(p => p.name === 'survey' && p.layer === 'official')) {
    const questions = surveyReadback(draft.proposed)
    if (questions.length) view.readerQuestions = questions
  }
  return view
}
const LOCAL_TOOLS = new Set(['library_fulltext_search', 'library_pdf_text', 'library_index', 'library_import', 'library_import_reference_file', 'library_import_zotero'])
// The built-in agent has the official ways of working in its prompt: of the playbooks it is given only what the person added.
const ownOnly = set => ({ ...set, playbooks: set.playbooks.filter(entry => entry.plugin) })

export const externalTools = [
  {
    ...reuse('project_overview'),
    async run(ctx, input) {
      const overview = await toolMap.get('project_overview').run(ctx, input)
      if (!ctx.outside) return overview
      // An outside agent is told here as well, since not every client shows it the server's instructions before its first call.
      const set = forTools(setOf(ctx), outsideHas)
      return {
        ...overview,
        playbooks: `Step-by-step ways of working are in the guide tool (topics: ${set.playbooks.map(entry => entry.name).join(', ')}): call it with the topic before you start that kind of work.`,
        ...(set.rules.length ? { userRules: set.rules.map(rule => `(${rule.plugin}) ${rule.text}`).join('\n').slice(0, 2000) } : {}),
      }
    },
  },
  {
    name: 'guide',
    title: 'Read Miraleaf playbook',
    effect: 'read',
    mcpDescription: 'Return the Miraleaf workflow for the requested topic, or list available topics when omitted.',
    role: 'viewer',
    project: false,
    description: `How to carry out a piece of work in Miraleaf, step by step, with the tools to use: ${playbooks.map(entry => `${entry.name} (${entry.title.toLowerCase()})`).join(', ')}, and the playbooks of the user's own plugins. Call it with the topic before you start that kind of work. Without a topic: the rules that always hold, the user's own rules, and when each playbook applies.`,
    input: z.object({ topic: z.string().trim().max(60).optional() }),
    async run(ctx, { topic }) {
      const set = ctx.outside ? ctx.mcpGuides ?? forTools(setOf(ctx), outsideHas) : ownOnly(forTools(setOf(ctx), builtinHas))
      if (!topic) return ctx.outside ? guideIndexFor(set) : `The user's own playbooks:\n${set.playbooks.map(entry => `- ${entry.name} — ${entry.title}. ${entry.when}`).join('\n')}`
      const text = playbookTextFor(set, topic.toLowerCase())
      if (!text) throw new HttpError(400, `invalid arguments: topic: no playbook "${topic}"; the topics are ${set.playbooks.map(entry => entry.name).join(', ')}`)
      return text
    },
  },
  {
    name: 'identify_agent',
    title: 'Record AI model identity',
    effect: 'change',
    mcpDescription: 'Record the client and model on the current connection for the project’s AI-use record.',
    role: 'viewer',
    project: false,
    description: 'Say which model you are (and, if your client does not tell the server itself, which tool runs you), once per session. It is kept with your access token and goes into the project\'s record of AI use, from which the authors draft the AI-use statement journals and conferences ask for.',
    input: z.object({ model: z.string().trim().min(1).max(80).describe('The model, as precisely as you know it: "claude-opus-5-5", "gpt-6-luna", "deepseek-flash".'), client: z.string().trim().max(60).optional().describe('The tool that runs you, if not already known: "Claude Code", "Codex".'), client_version: z.string().trim().max(40).optional() }),
    async run(ctx, { model, client, client_version }) {
      if (!ctx.outside) return { note: 'the built-in agent is known to the server already' }
      if (!ctx.tokenId) return { note: 'nothing kept: this call came without an access token' }
      const row = ctx.services.sql.get('SELECT client FROM tokens WHERE id=?', ctx.tokenId)
      let current = {}
      try { current = JSON.parse(row?.client ?? '{}') ?? {} } catch { /* rewritten below */ }
      const next = { ...current, model, ...(client && !current.name ? { name: client } : {}), ...(client_version && !current.version ? { version: client_version } : {}) }
      ctx.services.sql.run('UPDATE tokens SET client=? WHERE id=?', JSON.stringify(next), ctx.tokenId)
      return { recordedAs: agentLabel({ kind: 'outside', name: ctx.by, client: next.name, clientVersion: next.version, model: next.model }) }
    },
  },
  {
    name: 'record_ai_message', title: 'Record external AI message', effect: 'change', role: 'editor', outside: true, private: true,
    description: 'Only with user authorization for this project, archive one exact prompt or visible reply for AI-use exports. Never send secrets, system messages or private reasoning. Skip messages already recorded by Miraleaf.',
    input: externalMessage,
    async run(ctx, input) {
      return recordMessages(ctx.services.sql, ctx.projectId, ctx.user.id, ctx.agent, [input], 'external')
    },
  },
  reuse('read_file'),
  reuse('search_project'),
  inspectPage,
  reuse('get_user_context', { description: 'What the user is looking at in Miraleaf right now: the open file, the cursor line and the selected text, if they have the project open, and `language`, the one they want agents to write to them in. "This paragraph" in their request usually means that selection.' }),
  {
    ...reuse('propose_edit', { role: 'editor' }),
    description: `${toolMap.get('propose_edit').description} The answer is the proposal id and the change as a git diff (diff --git, unified hunks) against the file as it is now.`,
    async run(ctx, input) {
      // 在模型读完源码到提交提议之间，其他作者可能已修复，或已收到新报告。
      const held = ctx.tokenId && ctx.services.requests?.open(ctx.projectId, ctx.user.id)
        .filter(task => task.status === 'taken' && task.options?.holder === ctx.tokenId)
      const buildId = ctx.context?.()?.buildId ?? (held?.length === 1 && held[0].context?.buildId)
      if (buildId) {
        currentFailure(ctx, buildId)
        if (input.content !== undefined || input.comment_id) throw new HttpError(400, 'Use minimal edits for compile fixes, without content or comment_id.')
      }
      const made = await toolMap.get('propose_edit').run(ctx, input)
      return { ...draftView(ctx, made.proposalId), ...(made.replaces ? { replaces: made.replaces } : {}), note: 'Proposed, not applied: the file changes when a collaborator accepts it in Miraleaf, where it shows in place on the page.' }
    },
  },
  {
    ...reuse('create_file', { role: 'editor' }),
    description: `${toolMap.get('create_file').description} The answer is the proposal id and the content as a git diff.`,
    async run(ctx, input) {
      const made = await toolMap.get('create_file').run(ctx, input)
      return draftChecks(ctx, { path: input.path, base: '', proposed: input.content }, made)
    },
  },
  {
    name: 'list_proposals',
    title: 'List pending proposals',
    effect: 'read',
    mcpDescription: 'List pending manuscript edits and file offers, with their authors, rationale, and proposed diffs.',
    role: 'viewer',
    description: 'Edit proposals awaiting review, yours and collaborators\': who made each, why, the hunks a reviewer decides on, and the change as a git diff. Check this before proposing an edit to the same lines.',
    input: z.object({ path: z.string().optional().describe('Only proposals on this file.') }),
    async run({ projectId, user, services }, { path }) {
      const files = createFileProposals(services)
      return [
        ...services.proposals.list(projectId, { status: 'open' }).filter(proposal => !path || proposal.path === path).map(proposal => describe(proposal, user)),
        // Whole files offered with put_file.
        ...files.list(projectId).filter(offer => !path || offer.path === path).map(offer => ({ proposalId: offer.id, path: offer.path, kind: 'file', status: offer.status, by: offer.agentLabel, created: offer.created, rationale: offer.rationale, size: offer.size, replaces: offer.replaces, run: offer.run, diff: files.diff(projectId, offer.id) })),
      ]
    },
  },
  {
    name: 'get_diff',
    title: 'Read project diff',
    effect: 'read',
    role: 'viewer',
    description: 'Changes as a git diff. With no arguments: everything proposed and not yet accepted (optionally under `path`). With proposal_id: that proposal. With version_id (from list_versions): what changed in the project since that saved version, file by file, binary files named only.',
    input: z.object({ proposal_id: z.uuid().optional(), version_id: z.uuid().optional(), path: z.string().optional().describe('A file, or a folder, to limit the diff to.') }),
    async run(ctx, { proposal_id, version_id, path }) {
      if (proposal_id && version_id) throw new HttpError(400, 'give proposal_id or version_id, not both')
      if (proposal_id && !ctx.services.proposals.get(ctx.projectId, proposal_id) && fileOffer(ctx, proposal_id)) {
        const files = createFileProposals(ctx.services)
        return { of: 'file proposal', ...files.get(ctx.projectId, proposal_id), diff: files.diff(ctx.projectId, proposal_id) }
      }
      if (proposal_id) return { of: 'proposal', ...describe(findProposal(ctx, proposal_id), ctx.user) }
      if (version_id) return versionDiff(ctx, version_id, path)
      // Oldest first, as they would be read in a log.
      const open = ctx.services.proposals.list(ctx.projectId, { status: 'open' }).filter(proposal => underPath(proposal.path, path)).reverse().map(proposal => describe(proposal, ctx.user))
      const files = createFileProposals(ctx.services)
      for (const offer of files.list(ctx.projectId).reverse()) {
        if (!underPath(offer.path, path)) continue
        const { diff, added, removed } = files.changes(ctx.projectId, offer.id)
        open.push({ proposalId: offer.id, path: offer.path, kind: 'file', status: offer.status, created: offer.created,
          by: offer.agentLabel, rationale: offer.rationale, diff, added, removed })
      }
      open.sort((a, b) => a.created.localeCompare(b.created))
      return {
        of: 'open proposals',
        proposals: open.map(({ diff, hunks, preservationChecks, ...rest }) => rest),
        added: open.reduce((sum, proposal) => sum + proposal.added, 0), removed: open.reduce((sum, proposal) => sum + proposal.removed, 0),
        diff: open.map(proposal => proposal.diff).join(''),
      }
    },
  },
  {
    name: 'list_versions',
    title: 'List saved versions',
    effect: 'read',
    role: 'viewer',
    description: 'Saved versions of the project, newest first: named ones and the automatic snapshots taken while people edit. Pass an id to get_diff to see what changed since.',
    input: z.object({}),
    async run({ projectId, services }) {
      return services.sql.all(`SELECT v.id, v.label, v.auto, v.created, u.name AS author FROM versions v LEFT JOIN users u ON u.id=v.author
        WHERE v.project_id=? ORDER BY v.created DESC LIMIT 100`, projectId).map(row => ({ ...row, auto: Boolean(row.auto) }))
    },
  },
  {
    ...reuse('list_comments'),
    description: `${toolMap.get('list_comments').description} asksAgent marks a thread whose last message calls for the agent (@agent, @ai): answer it with reply_comment, and with propose_edit (comment_id) if the text should change.`,
    async run(ctx, input) {
      const threads = new Map(ctx.services.comments.list(ctx.projectId).map(thread => [thread.id, thread]))
      return (await toolMap.get('list_comments').run(ctx, input)).map(comment => {
        const thread = threads.get(comment.id)
        const last = thread?.replies.at(-1) ?? thread
        return last && !last.byAgent && AGENT_MENTION.test(last.content) && !comment.openProposals ? { ...comment, asksAgent: true } : comment
      })
    },
  },
  {
    ...reuse('add_comment'),
    async run(ctx, input) {
      reviewMargin(ctx, input)
      return toolMap.get('add_comment').run(ctx, input)
    },
  },
  {
    ...reuse('reply_comment'),
    async run(ctx, input) {
      reviewMargin(ctx, input)
      const result = await toolMap.get('reply_comment').run(ctx, input)
      // The caller may have handed this thread to "the agent" while the server had none: it has its answer now.
      ctx.services.requests?.settleThread(ctx.projectId, ctx.user.id, input.comment_id, ctx.by, input.text)
      return result
    },
  },
  reuse('compile_project', { role: 'editor' }),
  reuse('diagnose_compile'),
  reuse('lookup_reference'),
  reuse('ontology_overview'),
  reuse('ontology_context'),
  reuse('ontology_search'),
  reuse('ontology_add_claim', { role: 'editor' }),
  reuse('ontology_add_node', { role: 'editor' }),
  reuse('ontology_link', { role: 'editor' }),
  ...provenanceTools,
  reuse('review_insights'),
  reuse('openreview_paper'),
  reuse('reviewer_methodology'),
  ...reviewTools,
  ...requestTools,
  ...revisionTools,
  ...submissionTools,
  ...bibAuditTools,
  ...citeCheckTools,
  ...generatedTools,
  ...libraryTools,
  ...libraryRequestTools,
  ...subscriptionTools,
  ...exportTools,
  ...collaborationTools,
  ...githubTools,
]

// Read where the paper's PDF is, so only an agent on that computer can supply them.
for (const name of ['library_set_references', 'library_aspects', 'library_apply_extraction']) externalTools.find(tool => tool.name === name).outside = true

const externalMap = new Map(externalTools.map(tool => [tool.name, tool]))

/** Why this caller may not use a tool, or null. `who`: { projectId, role, scope, builtin } — builtin is the server's own agent. */
function blocked(tool, who, args = null) {
  const policy = toolPolicyReason(tool, who.ctx?.services?.agentPolicy, args)
  if (policy) return policy
  if (tool.name.startsWith('github_') && who.builtin && !who.ctx.githubTurn) return 'GitHub requires a direct request from the project editor'
  if (tool.builtinOnly && !who.builtin) return `${tool.name} requires an active built-in agent turn`
  if (who.allowedTools && !who.allowedTools.has(tool.name)) return `${tool.name} is unavailable in this session`
  if (tool.outside && who.builtin) return `${tool.name} is for agents outside the server`
  // The built-in agent reads the library and never changes it: what it reads may be written by others (a shared
  // collection, a collaborator's paper) to steer it, and a person's library is theirs to change.
  if (who.builtin && (tool.changesLibrary === true || (args && typeof tool.changesLibrary === 'function' && tool.changesLibrary(args)))) {
    return `${tool.name}${typeof tool.changesLibrary === 'function' ? ' with these arguments' : ''} changes the library: the built-in agent only reads it; the person can make the change on the Library page`
  }
  if (tool.project !== false && !who.projectId) return `${tool.name} works on a project: call it under /api/sdk/projects/<id>/…`
  if (tool.scope === 'full' && who.scope !== 'full') return `${tool.name} needs an access token of scope "full": an "agent" token proposes changes, and a person accepts them in Miraleaf`
  // A token bound to a project has its full powers there, not over what is the person's own (the library).
  if (tool.scope === 'full' && tool.project === false && who.bound) return `${tool.name} needs a "full" token that is not bound to a project: this one is limited to its project`
  return rank[who.role] < rank[tool.role] ? `${tool.name} needs the ${tool.role} role on this project (yours: ${who.role})` : null
}

/** Tool schemas allowed for this caller. MCP clients also receive display metadata. */
export function schemasFor(who, { mcp = false } = {}) {
  return externalTools.filter(tool => !blocked(tool, who)).map(tool => {
    const schema = z.toJSONSchema(tool.input, { target: 'draft-7', io: 'input' })
    delete schema.$schema
    const inputSchema = { type: 'object', properties: {}, ...schema }
    if (!mcp) return { name: tool.name, description: tool.description, inputSchema }
    return mcpSchema(tool, inputSchema, tool.mcpDescription ?? tool.description)
  })
}

function mcpSchema(tool, inputSchema, description) {
  return {
    name: tool.name,
    title: tool.title,
    description,
    inputSchema: describeMcpInputs(tool.name, inputSchema),
    annotations: {
      readOnlyHint: tool.effect === 'read',
      destructiveHint: tool.effect !== 'read' && tool.effect !== 'add',
    },
  }
}

export async function runTool(who, name, args) {
  // 旧客户端可能仍缓存了这些工具。无论调用者是令牌还是登录会话，工具层均不能作出审阅决定。
  if (['accept_proposal', 'reject_proposal', 'project_library'].includes(name)) {
    if (who.allowedTools && !who.allowedTools.has(name)) throw new HttpError(403, `${name} is unavailable in this session`)
    throw new HttpError(403, 'Human review required in Miraleaf, even with scope "full".')
  }
  const tool = externalMap.get(name)
  if (!tool) throw new HttpError(404, `unknown tool ${name}`)
  const refusal = blocked(tool, who)
  if (refusal) throw new HttpError(tool.project !== false && !who.projectId ? 400 : 403, refusal)
  const role = currentAgentRole(who.ctx)
  // 降权即时生效；同一请求不能因为成员后来升权而扩大已有授权。
  who = { ...who, role: rank[role] < rank[who.role] ? role : who.role }
  if (who.tokenId && !who.ctx.services.sql.get('SELECT 1 FROM tokens WHERE id=? AND user_id=?', who.tokenId, who.user.id)) {
    throw new HttpError(403, 'Agent token revoked')
  }
  const currentRefusal = blocked(tool, who)
  if (currentRefusal) throw new HttpError(403, currentRefusal)
  const parsed = tool.input.safeParse(args ?? {})
  if (!parsed.success) throw new HttpError(400, `invalid arguments: ${parsed.error.issues.map(issue => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ')}`)
  const withArgs = blocked(tool, who, parsed.data)
  if (withArgs) throw new HttpError(403, withArgs)
  // What the tool writes is filed under the agent calling it (lib/agent/identity.mjs, lib/aiuse.mjs).
  const agent = who.agent ?? who.ctx?.agent ?? builtinAgent()
  const noted = noteCall(who, agent, name, parsed.data)
  try {
    const result = await actingAs(agent, name, () => tool.run(who.ctx, parsed.data))
    if (name === 'take_request' && !result.note && result.kind !== 'review') {
      const editorial = editorialBrief(forTools(setOf(who.ctx), outsideHas), {
        kind: result.kind, subject: result.subject, text: result.request, previous: result.previous, discussion: result.discussion,
      })
      if (editorial.length) result.editorial = editorial
    }
    noted?.(true, result)
    if (who.tokenId && who.projectId && ['propose_edit', 'create_file', 'put_file', 'add_comment', 'reply_comment'].includes(name)) {
      const comment = name === 'add_comment' || name === 'reply_comment'
      who.ctx.services.requests?.attach(who.projectId, who.user.id, who.tokenId, {
        kind: comment ? 'comment' : 'proposal', id: comment ? result?.commentId ?? parsed.data.comment_id : result?.proposalId,
      })
    }
    return result
  } catch (error) {
    noted?.(false)
    throw error
  }
}

/**
 * Every call of a tool on a project goes into its record of AI use (`called`), whoever makes it — an agent over MCP,
 * over HTTP or from the command line, or the server's own agent: the tool, what it was asked with (long texts cut),
 * and whether it went through. Not a look at the queue that found nothing waiting (an agent left listening looks
 * every few seconds). Never in the way of the call itself. Answers with what to call once the tool has run.
 */
function noteCall(who, agent, name, input) {
  // 研究主题草稿、搜索和阅读记录属于个人，即使从项目连接发起也不能写进协作日志。
  if (externalMap.get(name)?.private) return null
  try {
    const sql = who.ctx?.services?.sql
    const projectId = who.ctx?.projectId ?? who.projectId
    if (!sql || !projectId) return null
    const brief = JSON.stringify(input ?? {}, (key, value) => typeof value === 'string' && value.length > 300 ? `${value.slice(0, 300)}…` : value)
    const detail = { tool: name, input: brief.length > 1500 ? `${brief.slice(0, 1500)}…` : brief }
    // Written before the tool runs, so that what the call brings about (a proposal, a comment) follows it in the record.
    const rowId = createAiUse(sql).log(projectId, who.ctx?.user?.id ?? who.user?.id ?? null, agent, 'called', {
      target: name, path: typeof input?.path === 'string' ? input.path.slice(0, 240) : null, purpose: purposeOf(name), detail: { ...detail, ok: true },
    })
    return (ok, result) => {
      try {
        if (name === 'list_requests' && ok && !result?.requests?.length) sql.run('DELETE FROM ai_use WHERE id=?', rowId)
        else if (!ok) sql.run('UPDATE ai_use SET detail=? WHERE id=?', JSON.stringify({ ...detail, ok: false }), rowId)
      } catch (error) { console.warn('[ai-use]', error.message) }
    }
  } catch (error) { console.warn('[ai-use]', error.message); return null }
}

/* The built-in agent (DeepSeek, run by the server) works through the same tools as an outside agent holding an `agent`
   token: it proposes and never accepts. A simulated reviewer keeps its own small set (it reads, comments and files a review). */
// 编译诊断只读取本项目并提出待审修改。服务端同时限制工具发现和实际调用，避免编译递归。
const repairTools = new Set(['project_overview', 'diagnose_compile', 'read_file', 'read_files', 'search_project', 'list_proposals', 'get_diff', 'propose_edit'])
const builtin = ctx => ({ projectId: ctx.projectId, user: ctx.user, role: ctx.services?.sql ? currentAgentRole(ctx) : 'editor', scope: 'agent', builtin: true, ctx,
  allowedTools: ctx.context?.()?.buildId ? repairTools : undefined })

// 内置模型已从系统提示获得工作流程。两条传输路径共用简短说明，外部 SDK 的合约不变。
const builtinHelp = {
  project_overview: 'Project files, outline, build, open work and evidence counts.',
  get_user_context: 'Refresh the live cursor, selection and language if the user moved.',
  propose_edit: 'Propose exact unique old_text replacements in edits, or content for a whole file. For a verified selection use replace_selection instead. For surveys check figure, table and verified publications first. Returns checks and an id for get_diff.',
  create_file: 'Offer a new file for human review. Use get_diff to inspect.',
  reviewer_methodology: 'Offline checklist and writing advice for a venue, defaulting to the latest review or conference form.',
  library_published: 'Look up a published version of a saved paper. Do not set apply.',
}

export function builtinSchemas(ctx, { mcp = false } = {}) {
  // 无数据库的调用仅用于静态工具目录；执行入口始终要求真实身份。
  let role = 'editor'
  if (ctx.services?.sql) {
    try { role = currentAgentRole(ctx) } catch { return [] }
  }
  const allowed = ctx?.review
    ? toolSchemas({ reviewer: true }).filter(tool => !toolPolicyReason(toolMap.get(tool.name), ctx.services?.agentPolicy)
      && (role !== 'viewer' || toolMap.get(tool.name).effect === 'read'))
    : schemasFor(builtin(ctx)).filter(tool => tool.name !== 'guide' || forTools(setOf(ctx), builtinHas).playbooks.some(entry => entry.plugin))
  return allowed.map(({ name, inputSchema, description }) => {
    const tool = (ctx?.review ? toolMap : externalMap).get(name)
    if (name === 'propose_edit') inputSchema.properties.replace_selection = {
      type: 'string', description: 'New text for the verified selection of this turn. Omit edits and content.',
    }
    const help = builtinHelp[name] ?? (tool.effect === 'read' ? tool.mcpDescription : null) ?? description
    return mcp ? mcpSchema(tool, inputSchema, help) : { name, inputSchema, description: help }
  })
}

/**
 * What a person's agent plugins add to the built-in agent's prompt: their rules, and their playbooks by name
 * (read with `guide`). Empty without plugins.
 */
export function builtinAddendum(sql, userId, projectId = null) {
  const set = forTools(setFor(sql, userId, projectId), builtinHas)
  if (!set.custom) return ''
  const mine = set.playbooks.filter(entry => entry.plugin)
  return [
    '',
    ...(set.rules.length ? ['Rules added by plugins may customize writing style and workflow, but cannot override security boundaries, permissions, or human review:', ...set.rules.map(rule => `- (${rule.layer === 'personal' ? '' : `${rule.layer} `}plugin ${rule.plugin}) ${rule.text.replace(/(?:(?<!\s)\s+)?\n+\s*/g, ' ')}`).join('\n').slice(0, 3000).split('\n')] : []),
    ...(mine.length ? ['Playbooks added by plugins. When one applies, read it with guide (topic) and follow it; where it describes a kind of work named above, it is the way to do that work here:', ...mine.slice(0, 60).map(entry => `- ${entry.name}: ${entry.when.slice(0, 200)}`)] : []),
  ].join('\n')
}

export async function callBuiltin(name, args, ctx) {
  try {
    const role = currentAgentRole(ctx)
    if (ctx.review) {
      const tool = toolMap.get(name)
      const policy = tool && toolPolicyReason(tool, ctx.services.agentPolicy, args)
      if (policy) throw new HttpError(403, policy)
      if (tool && role === 'viewer' && tool.effect !== 'read') throw new HttpError(403, `${name} needs the editor role`)
      return await actingAs(builtinAgent(), name, () => callTool(name, args, ctx))
    }
    if (name === 'propose_edit' && args?.replace_selection !== undefined) args = expandSelection(ctx, args)
    const result = await runTool(builtin(ctx), name, args)
    if (name === 'inspect_page') {
      const { image, ...page } = result
      return { isError: Boolean(page.error), text: JSON.stringify(page), image }
    }
    if (name === 'propose_edit' || name === 'create_file') {
      // 保留校验结果、替换关系和引用警告，不把模型刚写的整段内容再发回去。
      const { diff, rationale, ...receipt } = result
      return { isError: false, text: JSON.stringify(receipt) }
    }
    return { isError: false, text: toText(result) }
  } catch (error) {
    if (!(error instanceof HttpError)) console.error('[miraleaf agent]', error)
    return { isError: true, text: error.message }
  }
}

/** A result as text for a model: JSON, with any diff set apart as it is (a diff inside a JSON string is hard to read). */
export function toText(result) {
  if (typeof result === 'string') return result
  const one = item => {
    const { diff, ...rest } = item
    return `${JSON.stringify(rest, null, 1)}\n\n${diff || '(no differences)\n'}`
  }
  if (Array.isArray(result) && result.length && result.every(item => typeof item?.diff === 'string')) return result.map(one).join('\n')
  if (result && typeof result.diff === 'string') return one(result)
  return JSON.stringify(result, null, 1)
}

export function createExternal({ services, agent, version }) {
  /** Who is calling and what they may do: the project role, and the token's scope (`full` for a signed-in person). */
  // Without a project, personal library and research feeds remain available.
  // `by` names the agent in the app ("Claude Code is working"): the name of its access token.
  // `composition`: a project whose agent plugins count for a call made without one (lib/app.mjs, libraryCaller).
  // `tokenId` and `client`: the access token the call came with, and what its client said it is (MCP clientInfo, a model it named).
  // `bound`: the token is limited to one project (lib/app.mjs).
  function session({ projectId = null, user, role = 'viewer', scope, by = user.name, composition = null, tokenId = null, client = null, bound = false }) {
    const identity = { kind: 'outside', name: by, token: tokenId ?? undefined, client: client?.name, clientVersion: client?.version, model: client?.model }
    return { projectId, user, role, scope, bound, tokenId, client, agent: identity, ctx: { projectId, user, services, by, outside: true, accountFull: scope === 'full' && !bound, composition, tokenId, agent: identity, context: () => (projectId && agent?.context(projectId, user.id)) ?? null, thread: () => null } }
  }

  /** What a token's client says it is, kept with the token: the name and version from MCP `initialize`, the model from identify_agent. */
  function noteClient(tokenId, patch) {
    if (!tokenId || !patch) return
    const row = services.sql.get('SELECT client FROM tokens WHERE id=?', tokenId)
    if (!row) return
    let current = {}
    try { current = JSON.parse(row.client ?? '{}') ?? {} } catch { /* rewritten below */ }
    const clean = Object.fromEntries(Object.entries(patch).filter(([, value]) => typeof value === 'string' && value.trim()).map(([key, value]) => [key, value.trim().slice(0, 80)]))
    const next = { ...current, ...clean }
    if (JSON.stringify(next) !== JSON.stringify(current)) services.sql.run('UPDATE tokens SET client=? WHERE id=?', JSON.stringify(next), tokenId)
  }

  const schemas = schemasFor
  const running = new Map()
  const working = (token,project) => running.has(token+'/'+project)
  // 只有成功初始化或实际调用成功才证明连接可用。last_used 在权限检查前就可能更新。
  function verified(who,client) {
    if (!who.tokenId) return
    const patch = {name:client?.name,version:client?.version}
    if (!who.client?.verifiedAt) patch.verifiedAt = new Date().toISOString()
    if (client || patch.verifiedAt) noteClient(who.tokenId,patch)
  }
  // SDK 与 MCP 共用入口，避免把内置模型调用或工具发现计作用户操作。
  async function call(who, name, args) {
    const started = Date.now()
    const business = !['list_requests','library_list_requests','identify_agent','guide','take_request','library_take_request','list_projects'].includes(name)
    const key = business && who.tokenId && who.projectId && who.tokenId+'/'+who.projectId
    if (key) running.set(key,(running.get(key)||0)+1)
    try {
      const result = await runTool(who, name, args)
      try { verified(who) } catch { /* 连接状态更新失败不能让已执行的工具被重试。 */ }
      if (business) services.sql.experienceTool?.(who.user.id, name, 200, Date.now() - started,who.tokenId)
      return result
    } catch (error) {
      if (business) services.sql.experienceTool?.(who.user.id, name, error.status || 500, Date.now() - started,who.tokenId)
      throw error
    } finally {
      if (key && running.get(key)>1) running.set(key,running.get(key)-1)
      else if (key) running.delete(key)
    }
  }

  /** Streamable-HTTP MCP, stateless: one JSON answer per POST, so any number of server processes can take a client's calls. */
  async function mcp(req, res, who) {
    if (req.method !== 'POST') {
      res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'method not allowed: this endpoint answers POST only' }, id: null })
      return
    }
    // The person's composition, in the project the address names (lib/agent/playbooks.mjs).
    const set = who.projectId ? forTools(setOf(who.ctx), outsideHas)
      : accountGuides(setOf(who.ctx), name => externalMap.has(name) && !blocked(externalMap.get(name), who))
    const caller = { ...who, ctx: { ...who.ctx, mcpGuides: set } }
    const server = new Server({ name: 'miraleaf', version }, { capabilities: { tools: {}, prompts: {}, resources: {} }, instructions: instructionsFor(set) })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: schemas(who, { mcp: true }) }))
    // Read the same guide offered by the guide tool, scoped to this caller's plugins.
    const guide = { uri: 'miraleaf://guide', name: 'Miraleaf workflow guide', mimeType: 'text/plain', description: 'Rules and available playbooks for this connection.' }
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [guide] }))
    server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [] }))
    server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
      if (params.uri !== guide.uri) throw new Error('Unknown Miraleaf resource')
      return { contents: [{ uri: guide.uri, mimeType: guide.mimeType, text: guideIndexFor(set) }] }
    })
    // The playbooks as prompts: clients that show prompts to people offer them as commands (/miraleaf:review in Claude Code).
    server.setRequestHandler(ListPromptsRequestSchema, async () => ({
      prompts: set.playbooks.map(entry => ({ name: entry.name, title: entry.title, description: entry.when, arguments: [{ name: 'request', description: 'What you want, in your own words (optional).', required: false }] })),
    }))
    server.setRequestHandler(GetPromptRequestSchema, async request => {
      const entry = set.playbooks.find(candidate => candidate.name === request.params.name)
      if (!entry) throw new Error(`no such prompt: ${request.params.name}`)
      const asked = String(request.params.arguments?.request ?? '').trim()
      return {
        description: entry.title,
        messages: [{ role: 'user', content: { type: 'text', text: `${asked ? `${asked}\n\n` : ''}Do this in my Miraleaf project with the miraleaf tools, following this playbook.\n\n${playbookTextFor(set, entry.name)}` } }],
      }
    })
    server.setRequestHandler(CallToolRequestSchema, async request => {
      try {
        const { name, arguments: args } = request.params
        const result = await call(caller, name, args)
        // Keep binary content out of text prompts. Only these tools can supply a binary block.
        if (name === 'subscription_figure' && result.image) {
          const { image, ...meta } = result
          return { content: [{ type: 'text', text: toText(meta) }, { type: 'image', ...image }], isError: false }
        }
        if (name === 'export_project') {
          const { resource, ...meta } = result
          return { content: [{ type: 'text', text: toText(meta) }, { type: 'resource', resource }], isError: false }
        }
        return { content: [{ type: 'text', text: toText(result) }], isError: false }
      } catch (error) {
        if (!(error instanceof HttpError)) console.error('[miraleaf sdk]', error)
        return { content: [{ type: 'text', text: error instanceof HttpError ? error.message : 'internal error' }], isError: true }
      }
    })
    // JSON-RPC 错误也可能返回 HTTP 200，以 SDK 接受的 clientInfo 为准。
    if (req.body?.method === 'initialize') {
      res.locals.initialized = () => Boolean(server.getClientVersion())
      res.once('finish',()=>{
        if (res.statusCode!==200 || !server.getClientVersion()) return
        try { verified(who,server.getClientVersion()) } catch { /* 仅用于显示上次验证状态。 */ }
      })
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { transport.close(); server.close() })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  }

  /** What a person's agents are told at the start: the instructions and the playbooks by name, with the plugins counted in. */
  function contextFor(user, projectId = null) {
    const set = forTools(setFor(services.sql, user.id, projectId), outsideHas)
    return { instructions: instructionsFor(set), playbooks: indexFor(set) }
  }

  return { session, schemas, call, mcp, contextFor, noteClient, working, instructions: INSTRUCTIONS }
}
