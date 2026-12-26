import vm from 'node:vm'
import { createFileProposals } from '../generated.mjs'
import { z } from 'zod'
import { HttpError, edgeTypes, tongueOf } from '../model.mjs'
import { diagnoseCompile } from '../compile-diagnostics.mjs'
import { outline, references } from '../../shared/latex.js'
import { citationVersion } from './citation-version.mjs'
import { PREPRINT_DOI, samePaper as samePublication } from '../published.mjs'
import { isPreprintVenue } from '../../shared/venues.js'
import { normalizeArxiv, normalizeDoi, toBibtex } from '../../shared/capture.js'
import { CATEGORIES, VENUES, filedReview, isJournal, methodologyFor, panelist, reviewInput } from './reviewer.mjs'

/**
 * The agent's whole view of a Miraleaf project. The same definitions are
 * served over MCP to DeepSeek Harness and called in-process by the direct
 * Messages loop. Every write is either a reviewable proposal, a comment, or
 * an ontology change — the agent never silently rewrites the paper.
 */

const MAX_READ_LINES = 1500
const MAX_REVIEW_COMMENTS = 14
const reviewComment = z.object({
  path: z.string(), quote: z.string().min(3).max(600), severity: z.enum(['major', 'minor']), category: z.enum(CATEGORIES),
  text: z.string().min(1).max(1600), suggestion: z.string().max(1200).optional(), needs_experiment: z.boolean().optional(),
})
const detailed = z.boolean().optional().describe('Set only when a long explanation belongs in the margin, for example when requested explicitly.')

function numbered(text, start = 1, end = Infinity) {
  const lines = text.split('\n')
  const from = Math.max(1, start)
  const to = Math.min(lines.length, end, from + MAX_READ_LINES - 1)
  const width = String(to).length
  return {
    totalLines: lines.length,
    from, to,
    content: lines.slice(from - 1, to).map((line, index) => `${String(from + index).padStart(width)}\t${line}`).join('\n'),
  }
}

function locate(text, quote) {
  const exact = text.indexOf(quote)
  if (exact >= 0) return { start: exact, end: exact + quote.length, count: text.split(quote).length - 1 }
  // Fall back to whitespace-insensitive matching (models often re-wrap lines): the words of the quote with any white
  // space between them. Both are read with every run of white space as one space and searched once — a pattern of
  // `word\s+word…` tried at every place of a long text held the server for seconds.
  const words = quote.trim().split(/\s+/)
  if (!words[0]) return { start: 0, end: 0, count: 1 }
  const wanted = words.join(' ')
  const found = text.replace(/\s+/g, ' ').indexOf(wanted)
  if (found < 0) return null
  // Back to places in the text: each run of white space before a place took its length less one.
  const original = place => {
    let removed = 0
    for (const run of text.matchAll(/\s+/g)) {
      if (run.index - removed >= place) break
      removed += run[0].length - 1
    }
    return place + removed
  }
  return { start: original(found), end: original(found + wanted.length - 1) + 1, count: 1 }
}

// A regular expression comes from whoever calls the tool (an outside agent's token, or a model reading injected text): one
// that backtracks without end must not hold the server's only thread, so it runs in a context of its own with a time limit.
const PATTERN_MS = 1000
const PATTERN_SEARCH = `(() => {
  const pattern = new RegExp(query, 'i')
  const found = []
  for (const [path, text] of files) {
    const lines = text.split('\\n')
    for (let index = 0; index < lines.length && found.length < max; index += 1) {
      if (pattern.test(lines[index])) found.push(path + ':' + (index + 1) + ': ' + lines[index].slice(0, 300))
    }
  }
  return JSON.stringify(found)
})()`

export function searchByPattern(query, files, max) {
  try {
    return JSON.parse(vm.runInContext(PATTERN_SEARCH, vm.createContext({ query, files, max }), { timeout: PATTERN_MS }))
  } catch (error) {
    if (error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new HttpError(400, `regex took longer than ${PATTERN_MS / 1000} s: simplify it or search for a plain string`)
    throw new HttpError(400, `invalid regex: ${error?.message ?? error}`)
  }
}

export const tools = [
  {
    name: 'project_overview',
    title: 'Get project overview',
    effect: 'read',
    mcpDescription: 'Summarize the current project, including its files, manuscript outline, latest compile, open proposals, comments, and evidence graph.',
    description: 'Summarize the project: files, main file, section outline, the latest compile result, open proposals, comments and ontology statistics. Call this first.',
    input: z.object({}),
    async run({ projectId, user, services }) {
      const { sql, projects, docs, builds, ontology } = services
      const project = sql.get('SELECT name, main, engine FROM projects WHERE id=?', projectId)
      const files = projects.listFiles(projectId)
      const sections = []
      for (const file of files.filter(file => file.type === 'text' && file.path.endsWith('.tex'))) {
        for (const item of outline(docs.text(file.id))) sections.push({ file: file.path, ...item })
      }
      const build = builds.latest(projectId, user.id)
      return {
        name: project.name, main: project.main, engine: project.engine,
        files: files.map(file => ({ path: file.path, type: file.type, bytes: file.size })),
        outline: sections,
        lastCompile: build ? { status: build.status, pages: build.pages, errors: build.issues.filter(issue => issue.level === 'error').slice(0, 10) } : null,
        openProposals: sql.get(`SELECT (SELECT COUNT(*) FROM proposals WHERE project_id=? AND status='open')
          + (SELECT COUNT(*) FROM file_proposals WHERE project_id=? AND status='open') AS n`, projectId, projectId).n,
        openComments: sql.get('SELECT COUNT(*) AS n FROM comments WHERE project_id=? AND resolved=0 AND parent_id IS NULL', projectId).n,
        ontology: ontology.lint(projectId).stats,
      }
    },
  },
  {
    name: 'read_file',
    title: 'Read project file',
    effect: 'read',
    description: 'Read a project text file with 1-based line numbers. Use start_line/end_line for long files.',
    input: z.object({ path: z.string(), start_line: z.number().int().min(1).optional(), end_line: z.number().int().min(1).optional() }),
    async run({ projectId, services }, { path, start_line, end_line }) {
      const file = services.projects.readText(projectId, path)
      return { path, ...numbered(file.text, start_line ?? 1, end_line ?? Infinity) }
    },
  },
  {
    name: 'read_files',
    title: 'Read manuscript files together',
    effect: 'read',
    description: 'Read up to 8 short manuscript files together. Follow any omissions or partial files with read_file.',
    input: z.object({ paths: z.array(z.string().min(1).max(512)).min(1).max(8).describe('Project paths to read together.') }),
    async run(ctx, { paths }) {
      // 留出足够空间报告未读文件，不能让传输层静默截断后面的章节。
      let remaining = 45_000
      const files = []
      for (const path of new Set(paths)) {
        try {
          const file = await toolMap.get('read_file').run(ctx, { path })
          const size = JSON.stringify(file).length
          if (size > remaining) files.push({ path, omitted: 'Use read_file with line ranges.', totalLines: file.totalLines })
          else {
            if (file.to < file.totalLines) file.next_line = file.to + 1
            files.push(file)
            remaining -= size
          }
        } catch (error) {
          if (!(error instanceof HttpError)) throw error
          files.push({ path, error: error.message })
        }
      }
      return files
    },
  },
  {
    name: 'search_project',
    title: 'Search project files',
    effect: 'read',
    description: 'Search all text files for a string or regular expression. Returns path:line matches.',
    input: z.object({ query: z.string().min(1).max(500), regex: z.boolean().optional(), path_prefix: z.string().optional() }),
    async run({ projectId, services }, { query, regex, path_prefix }) {
      const files = services.projects.listFiles(projectId)
        .filter(file => file.type === 'text' && (!path_prefix || file.path.startsWith(path_prefix)))
        .map(file => [file.path, services.docs.text(file.id)])
      if (regex) {
        const matches = searchByPattern(query, files, 120)
        return { matches, truncated: matches.length >= 120 }
      }
      const matches = []
      const needle = query.toLowerCase()
      for (const [path, text] of files) {
        text.split('\n').forEach((line, index) => {
          if (matches.length < 120 && line.toLowerCase().includes(needle)) matches.push(`${path}:${index + 1}: ${line.slice(0, 300)}`)
        })
      }
      return { matches, truncated: matches.length >= 120 }
    },
  },
  {
    name: 'propose_edit',
    title: 'Propose manuscript edit',
    effect: 'change',
    mcpDescription: 'Propose one focused paragraph or logical block at a time, or update a proposal from this agent that overlaps the same lines. Returns a diff for author review. The manuscript changes only when an authorized collaborator applies the proposal.',
    description: 'Propose changes to one file. The user sees them in place on the page and accepts or rejects each hunk; nothing changes until they do, so the file you read is still the text without your earlier proposals. Proposing again for lines one of your own open proposals already rewrites replaces that proposal there (`replaces` in the answer): write the passage as it should finally stand, keeping what was right in the earlier version. For a full survey check that the figure, comparison table and verified publication records are present before proposing. Prefer `edits` (each old_text must match the current file exactly once); use `content` only to rewrite the whole file. Preserve formulas, numbers, \\label/\\ref/\\cite keys unless asked to change them.',
    input: z.object({
      path: z.string(),
      rationale: z.string().max(2000),
      edits: z.array(z.object({ old_text: z.string().min(1), new_text: z.string() })).max(50).optional(),
      content: z.string().optional(),
      comment_id: z.uuid().optional().describe('The comment thread this change answers, if any: accepting the change then resolves the thread.'),
    }),
    async run({ projectId, user, services, thread }, { path, rationale, edits, content, comment_id }) {
      const file = services.projects.readText(projectId, path)
      let next = file.text
      if (content !== undefined) next = content
      else {
        if (!edits?.length) throw new HttpError(400, 'provide edits or content')
        for (const [index, edit] of edits.entries()) {
          const found = locate(next, edit.old_text)
          if (!found) throw new HttpError(400, `edit ${index + 1}: old_text not found in ${path}; read the file again and copy the text exactly`)
          if (found.count > 1) throw new HttpError(400, `edit ${index + 1}: old_text occurs ${found.count} times in ${path}; include more context`)
          next = next.slice(0, found.start) + edit.new_text + next.slice(found.end)
        }
      }
      // Asked from a comment thread, the change answers that thread even when the model does not say so.
      const proposal = services.proposals.create(projectId, user, { fileId: file.id, proposed: next, rationale, source: 'agent', commentId: comment_id ?? thread?.() ?? null })
      return {
        proposalId: proposal.id, path, hunks: proposal.hunks.length, preservationChecks: proposal.checks.ok ? 'ok' : proposal.checks.groups,
        ...(proposal.replaces ? { replaces: proposal.replaces.map(item => item.whole ? item.id : `${item.id} (${item.hunks} hunk${item.hunks > 1 ? 's' : ''} of it)`) } : {}),
        note: 'Waiting for the user to review the change, shown in place on their page.',
      }
    },
  },
  {
    name: 'create_file',
    title: 'Propose new text file content',
    effect: 'add',
    mcpDescription: 'Offer a new text file for review. Only human acceptance creates it.',
    description: 'Propose a new text file (e.g. a new section). The file and its content remain pending together.',
    input: z.object({ path: z.string(), content: z.string(), rationale: z.string().max(2000) }),
    async run({ projectId, user, services }, { path, content, rationale }) {
      if (services.projects.fileByPath(projectId, path)) throw new HttpError(409, `${path} already exists; use propose_edit`)
      const made = createFileProposals(services).offer(projectId, user, { path, data: Buffer.from(content), rationale, textOnly: true })
      return { proposalId: made.id, path, kind: 'file', status: made.status, rationale, diff: made.diff, note: 'Waiting for a person to accept the new file in Miraleaf.' }
    },
  },
  {
    name: 'diagnose_compile',
    title: 'Diagnose LaTeX compile errors',
    effect: 'read',
    description: 'Inspect your latest desktop build without recompiling. Returns freshness, first errors, nearby project source and repair guidance. Use propose_edit for verified fixes only.',
    input: z.strictObject({}),
    run: ctx => diagnoseCompile(ctx),
  },
  {
    name: 'compile_project',
    title: 'Compile with Miraleaf Desktop',
    effect: 'change',
    description: "Compile in the user's open Miraleaf Desktop. Returns status, pages and issues. If asked for repair suggestions, use diagnose_compile without a rebuild.",
    input: z.object({}),
    async run(ctx) {
      const { projectId, user, services: { builds } } = ctx
      const online = builds.desktopOnline(projectId, user.id)
      const build = online && await builds.request(projectId, user)
      if (!build) {
        const last = builds.latest(projectId, user.id)
        const reason = online ? 'No Miraleaf desktop app answered.' : 'The user has no Miraleaf desktop app open on this project.'
        return { error: reason + ' No new build. Do not retry. Ask the user to compile in Miraleaf Desktop.',
          lastCompile: last && { status: last.status, created: last.created, issues: last.issues.slice(0, 25) } }
      }
      return { status: build.status, pages: build.pages, seconds: Math.round(build.durationMs / 100) / 10, issues: build.issues.slice(0, 25) }
    },
  },
  {
    name: 'get_user_context',
    title: 'Read current editor selection',
    effect: 'read',
    description: "What the user is looking at right now: the open file, cursor line and the selected text (if any), and the language they want agents to write to them in.",
    input: z.object({}),
    async run({ context, user }) {
      return { ...(context() ?? { note: 'no selection' }), language: tongueOf(user) }
    },
  },
  {
    name: 'list_comments',
    title: 'Read comment threads',
    effect: 'read',
    mcpDescription: 'List anchored comments, replies, and which threads mention the agent.',
    description: 'List review comments (open by default) with their anchored text and replies. "Agent (for X)" marks what you wrote yourself in a turn X started; "(you)" marks the user you are working for.',
    input: z.object({ include_resolved: z.boolean().optional() }),
    async run({ projectId, user, services }, { include_resolved }) {
      const who = entry => entry.byAgent ? `Agent (for ${entry.authorName})` : entry.author === user.id ? `${entry.authorName} (you)` : entry.authorName
      return services.comments.list(projectId).filter(comment => include_resolved || !comment.resolved).map(comment => ({
        id: comment.id, path: comment.path, line: comment.line, quote: comment.current ?? comment.quote, text: comment.content,
        author: who(comment), ...(comment.agentLabel && { agentLabel: comment.agentLabel }),
        ...(comment.replies.some(r => r.agentLabel) && { replyAgents: comment.replies.map(r => r.agentLabel ?? null) }), created: comment.created, resolved: comment.resolved, openProposals: comment.proposals?.filter(proposal => proposal.status === 'open').length ?? 0,
        replies: comment.replies.map(reply => `${who(reply)}: ${reply.content}`),
      }))
    },
  },
  {
    name: 'add_comment',
    title: 'Add manuscript comment',
    effect: 'add',
    mcpDescription: 'Post a comment anchored to a verbatim excerpt in a project file. The comment is visible to project collaborators.',
    description: 'Anchor the shortest unambiguous verbatim quote. Write one coauthor question in a sentence or two, usually under 35 words. Make it answerable on the page. Put extended analysis in the agent panel unless detailed comments were requested.',
    input: z.object({ path: z.string(), quote: z.string().min(1).max(4000), text: z.string().min(1).max(4000), detailed }),
    async run({ projectId, user, services }, { path, quote, text }) {
      const file = services.projects.readText(projectId, path)
      const found = locate(file.text, quote)
      if (!found) throw new HttpError(400, `quote not found in ${path}`)
      const comment = services.comments.add(projectId, user, { fileId: file.id, start: found.start, end: found.end, quote: file.text.slice(found.start, found.end), content: text, byAgent: true })
      return { commentId: comment.id }
    },
  },
  {
    name: 'reply_comment',
    title: 'Reply to comment thread',
    effect: 'change',
    mcpDescription: 'Post a reply visible to project collaborators and optionally resolve its thread. Also settles a pending agent request for the same thread when applicable.',
    description: 'Answer the coauthor directly, usually in one short sentence. Keep reasons concrete and skip a recap. A linked edit is still pending. Resolve only on explicit request.',
    input: z.object({ comment_id: z.uuid(), text: z.string().min(1).max(4000), detailed, resolve: z.boolean().optional() }),
    async run({ projectId, user, services }, { comment_id, text, resolve }) {
      // Settled first: a caller who may not resolve this thread (a reader, on someone else's) is refused before anything is posted.
      if (resolve) services.comments.setResolved(projectId, user, comment_id, true)
      const reply = services.comments.reply(projectId, user, comment_id, text, true)
      return { replyId: reply.id }
    },
  },
  {
    name: 'ontology_overview',
    title: 'Read evidence graph',
    effect: 'read',
    description: 'The experiment–code–paper graph: claims, artifacts (figures/tables/metrics), runs, code commits, datasets, their links, reproducibility issues and suggested links.',
    input: z.object({}),
    async run({ projectId, services }) {
      const graph = services.ontology.graph(projectId)
      const lint = services.ontology.lint(projectId)
      return {
        nodes: graph.nodes.map(node => ({
          id: node.id, kind: node.kind, title: node.title,
          ...(node.kind === 'claim' ? { file: node.location?.file, line: node.location?.line, text: (node.location?.current ?? node.selection?.quote ?? '').slice(0, 400) } : {}),
          ...(node.metrics && Object.keys(node.metrics).length ? { metrics: Object.fromEntries(Object.entries(node.metrics).slice(0, 12)) } : {}),
          ...(node.runId ? { runId: node.runId } : {}), ...(node.commit ? { commit: node.commit, repo: node.repo } : {}),
          ...(node.file ? { file: node.file } : {}), ...(node.label ? { label: node.label } : {}), ...(node.version ? { version: node.version } : {}),
          ...(node.path ? { path: node.path, role: node.role } : {}), ...(node.localPath ? { localPath: node.localPath } : {}),
        })),
        edges: graph.edges,
        issues: lint.issues,
        suggestions: lint.suggestions,
      }
    },
  },
  {
    name: 'ontology_context',
    title: 'Read evidence for manuscript claims',
    effect: 'read',
    mcpDescription: 'Read linked metrics, result files, runs, and code for claims anchored at a manuscript location, or for all claims when no file is specified.',
    description: 'Before rewording a passage, get what backs it: the claims registered at a paper location (path, optional line) with the result files and their metric values, the scripts that generate them, imported modules, runs and commit. Omit path for every claim. Use the metric values to keep numbers and strength of wording faithful to the evidence.',
    input: z.object({ path: z.string().optional(), line: z.number().int().min(1).optional(), radius: z.number().int().min(1).max(400).optional() }),
    async run({ projectId, services }, input) {
      const items = services.ontology.context(projectId, input)
      return items.length ? items.slice(0, 40) : { note: 'no claims registered here; use ontology_search or ontology_overview, or register one with ontology_add_claim' }
    },
  },
  {
    name: 'ontology_search',
    title: 'Search evidence graph',
    effect: 'read',
    description: 'Search the graph (code files and their functions, result files and metric names, figures, datasets, runs, claims) by substring, e.g. a method name, a metric, a file name.',
    input: z.object({ query: z.string().min(1).max(200) }),
    async run({ projectId, services }, { query }) { return services.ontology.search(projectId, query) },
  },
  {
    name: 'ontology_add_claim',
    title: 'Add manuscript claim',
    effect: 'add',
    description: 'Register a claim the paper makes, anchored on a verbatim quote from a file, so evidence can be linked to it.',
    input: z.object({ path: z.string(), quote: z.string().min(1).max(4000), title: z.string().min(1).max(160), summary: z.string().max(1600).optional() }),
    async run({ projectId, user, services }, { path, quote, title, summary }) {
      const file = services.projects.readText(projectId, path)
      const found = locate(file.text, quote)
      if (!found) throw new HttpError(400, `quote not found in ${path}`)
      const node = services.ontology.addNode(projectId, user, { kind: 'claim', title, summary: summary ?? '', selection: { fileId: file.id, start: found.start, end: found.end, quote: file.text.slice(found.start, found.end) } })
      return { id: node.id }
    },
  },
  {
    name: 'ontology_add_node',
    title: 'Add evidence node',
    effect: 'add',
    description: 'Add evidence to the graph. kind=artifact {file?, label?, metrics?}; run {runId, config?, metrics?}; commit {commit sha, repo?, path?}; dataset {version, source?}.',
    input: z.object({
      kind: z.enum(['artifact', 'run', 'commit', 'dataset']), title: z.string().min(1).max(160), summary: z.string().max(1600).optional(),
      file: z.string().optional(), label: z.string().optional(), metrics: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
      runId: z.string().optional(), config: z.record(z.string(), z.unknown()).optional(), commit: z.string().optional(), repo: z.string().optional(),
      path: z.string().optional(), version: z.string().optional(), source: z.string().optional(),
    }),
    async run({ projectId, user, services }, input) {
      const clean = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
      const node = services.ontology.addNode(projectId, user, { summary: '', ...clean })
      return { id: node.id }
    },
  },
  {
    name: 'ontology_link',
    title: 'Link evidence nodes',
    effect: 'add',
    description: `Link two nodes. Allowed: ${Object.entries(edgeTypes).map(([kind, [from, to]]) => `${kind}: ${from}→${to}`).join('; ')}.`,
    input: z.object({ kind: z.enum(Object.keys(edgeTypes)), from: z.uuid(), to: z.uuid() }),
    async run({ projectId, user, services }, edge) {
      services.ontology.link(projectId, user, edge)
      return { ok: true }
    },
  },
  {
    name: 'review_insights',
    title: 'Read existing review insights',
    effect: 'read',
    mcpDescription: 'Read previously prepared review-insight statistics and sampled paper identifiers for the project.',
    description: 'What reviewers on OpenReview said about papers close to this one, split by accepted and rejected: topic frequencies in weaknesses and strengths, abstract phrasing statistics compared with this paper, and the list of sampled papers (ids). Correlations in a small public sample — use them as a checklist, never as proof. If no analysis exists, ask the user to run it in the Reviews panel.',
    input: z.object({}),
    async run({ projectId, services }) {
      const data = services.insights.summary(projectId)
      if (data.status !== 'done') return { status: data.status, note: 'no finished analysis; the user can start one in the Reviews panel (审稿洞察)' }
      const { report } = data
      const compact = rows => rows.map(row => ({ topic: row.label, accepted: row.accepted, rejected: row.rejected, examples: row.quotes.map(quote => `[${quote.decision}] ${quote.text}`) }))
      return { queries: data.queries, venues: data.venues, summary: report.summary, enoughData: report.enough, findings: report.findings.map(item => item.text), weaknesses: compact(report.weaknesses), strengths: compact(report.strengths), abstractFeatures: report.features, papers: report.papers }
    },
  },
  {
    name: 'openreview_paper',
    title: 'Read sampled public reviews',
    effect: 'read',
    mcpDescription: 'Read the public response and decision for a paper in the project’s review-insight sample.',
    description: 'Full public reviews (summary, strengths, weaknesses, questions, scores), decision and meta-review of one sampled paper from review_insights, by its id. Read a few accepted and rejected ones before advising on wording.',
    input: z.object({ id: z.string().min(4).max(40) }),
    async run({ projectId, services }, { id }) {
      const paper = services.insights.paper(projectId, id)
      if (!paper) throw new HttpError(404, 'not in the analysed sample; call review_insights for the list of ids')
      return paper
    },
  },
  {
    name: 'reviewer_methodology',
    title: 'Read peer review methodology',
    effect: 'read',
    mcpDescription: 'Return the built-in peer review methodology and assessment dimensions.',
    description: 'Miraleaf\'s built-in reviewing methodology: what the record of public OpenReview reviews shows reviewers object to, the checklist by dimension, and "writing that holds up under review". Consult it when asked to polish or restructure text for submission, or to judge how reviewers would read a passage. For a journal venue (journal, journal-biomed, journal-lifesci, journal-econ, journal-math, journal-humanities, journal-chem, journal-engineering) it is the journal methodology instead: what journal referees and editors ask, the four decisions, and what referees of that field check. Without "venue" you get the methodology of this project\'s latest review round, or the conference one when there has been none. No network access involved.',
    input: z.object({
      venue: z.enum(Object.keys(VENUES)).optional().describe('The venue whose methodology you want; leave out for the one of the latest review round.'),
      language: z.enum(['zh', 'en']).optional().describe('"zh" adds the note on Chinese-language journals to a journal methodology.'),
    }),
    async run({ projectId, services, review }, { venue, language }) {
      const latest = venue && language ? null : latestRound({ projectId, services })
      return methodologyFor(venue ?? (review ? reviewVenue({ review, services }) : latest?.venue) ?? 'generic', language ?? review?.language ?? latest?.language ?? 'en')
    },
  },
  {
    name: 'review_comment',
    title: 'Add simulated review comment',
    effect: 'add',
    description: 'Reviewer role only. Leave one reviewer comment anchored on a short verbatim quote from a file.',
    input: reviewComment,
    async run({ projectId, user, services, review }, input) {
      if (!review) throw new HttpError(400, 'review_comment is only available during a simulated review; use add_comment')
      const venue = reviewVenue({ review, services })
      if (review.reviewer === 'chair') throw new HttpError(400, isJournal(venue) ? 'the handling editor does not leave comments' : 'the area chair does not leave comments')
      const { path, quote, severity, category, text, suggestion, needs_experiment } = input
      // 批量定位部分失败时，即使模型重发整批也不会重复写入已成功的批注。
      const key = JSON.stringify(input)
      const prior = review.points?.findIndex(point => point.key === key) ?? -1
      if (prior >= 0) return { commentId: review.comments[prior].id, comments: prior + 1 }
      if (review.comments.length >= MAX_REVIEW_COMMENTS) throw new HttpError(400, 'comment limit reached: put the remaining points in submit_review')
      const file = services.projects.readText(projectId, path)
      const found = locate(file.text, quote)
      if (!found) throw new HttpError(400, `quote not found in ${path}: copy a shorter span exactly as it appears in the source`)
      // R1 Rigor at a conference; at a journal the role as its field reads it (R1 Proofs, R1 Methods & statistics).
      const who = panelist(review.reviewer, venue, review.language, review.personas)
      const head = `【${who.label} ${who.name} · ${severity} · ${category}${needs_experiment ? (isJournal(venue) ? ' · needs new work' : ' · needs experiment') : ''}】`
      const comment = services.comments.add(projectId, user, {
        fileId: file.id, start: found.start, end: found.end, quote: file.text.slice(found.start, found.end),
        content: `${head}\n${text}${suggestion ? `\n→ ${suggestion}` : ''}`, byAgent: true,
      })
      review.comments.push({ id: comment.id, path, severity, category })
      // 编号只在当前审稿席位内有效，汇总报告和数据库仍使用原来的完整结构。
      review.points ??= []
      review.points.push({ key, weakness: { severity, category, text, ...(needs_experiment !== undefined && { needs_experiment }) } })
      return { commentId: comment.id, comments: review.comments.length }
    },
  },
  {
    name: 'review_comments',
    title: 'Anchor review comments together',
    effect: 'add',
    description: 'Post independent comments in order. Returns a 1-based number per success or an error. Retry only errors.',
    input: z.object({ comments: z.array(reviewComment).min(1).max(MAX_REVIEW_COMMENTS).describe('Anchored comments, most important first.') }),
    async run(ctx, { comments }) {
      if (!ctx.review || ctx.review.reviewer === 'chair') throw new HttpError(400, 'Only reviewers can leave comments.')
      const results = []
      for (const input of comments) {
        try {
          const result = await toolMap.get('review_comment').run(ctx, input)
          results.push(result.comments)
        } catch (error) {
          if (!(error instanceof HttpError)) throw error
          results.push({ error: error.message })
        }
      }
      return results
    },
  },
  {
    name: 'submit_review',
    title: 'File simulated review',
    effect: 'change',
    description: 'Reviewer role only. File the structured review (or, for the area chair, the meta-review with the ordered revision plan in "actions"). In a journal round it is the referee\'s report or the handling editor\'s decision letter, with "decision" in place of scores.rating. Call exactly once, at the end.',
    input: reviewInput.extend({
      weakness_comments: z.array(z.number().int().min(1).max(MAX_REVIEW_COMMENTS)).max(MAX_REVIEW_COMMENTS).optional()
        .describe('Numbers of your posted comments to include as weaknesses without repeating them.'),
    }),
    async run({ review, services }, { weakness_comments = [], ...input }) {
      if (!review) throw new HttpError(400, 'submit_review is only available during a simulated review')
      if (weakness_comments.length) {
        const points = [...new Set(weakness_comments)].map(n => {
          const point = review.points?.[n - 1]
          if (!point) throw new HttpError(400, `No successful comment number ${n} in this review.`)
          return point.weakness
        })
        input.weaknesses = [...points, ...(input.weaknesses ?? [])]
        if (input.weaknesses.length > 20) throw new HttpError(400, 'At most 20 weaknesses including references.')
      }
      // A conference form needs a rating, a journal form a decision: refused here, the role can file again.
      review.submitted = filedReview(reviewVenue({ review, services }), input)
      return { ok: true }
    },
  },
  {
    name: 'lookup_reference',
    title: 'Look up publication metadata',
    effect: 'read',
    mcpDescription: 'Look up public bibliographic metadata and BibTeX, including a matched published version when available, by title, DOI, arXiv ID, PubMed ID, PMC ID, or ISBN.',
    description: 'Look a paper or a book up (by title or keywords on arXiv and Crossref; or by an arXiv id, a DOI, a PubMed id, a PMC id or an ISBN) and get its metadata and a BibTeX entry as those services give it. An arXiv lookup checks for the published version. Prefer the verified proceedings or journal entry. Use it before adding any bibliography entry and copy the entry from here; never write authors, venues or years from memory. Search by the full title when you know it: a short name such as "SimCLR" mostly finds papers that mention it. If nothing matches, say so instead of inventing an entry.',
    input: z.object({ query: z.string().min(2).max(300).optional(), arxiv: z.string().max(40).optional(), doi: z.string().max(200).optional(), pmid: z.string().max(40).optional(), pmcid: z.string().max(40).optional(), isbn: z.string().max(40).optional() }),
    async run({ services, review }, { query, arxiv, doi, pmid, pmcid, isbn }) {
      if (!services.library) throw new HttpError(503, 'reference lookup is not available on this server')
      if (!arxiv && !pmid && !pmcid && !isbn) {
        const id = normalizeDoi(doi || query)
        if (id?.startsWith('10.48550/arxiv.')) arxiv = normalizeArxiv(id.slice('10.48550/arxiv.'.length))
        else if (!doi && query) arxiv = normalizeArxiv(query)
      }
      if (arxiv || doi || pmid || pmcid || isbn) {
        const original = await services.library.resolve(arxiv ? { arxiv } : doi ? { doi } : pmid ? { pmid } : pmcid ? { pmcid } : { isbn })
        const { item, check } = review ? { item: original } : await citationVersion(services.library, original)
        return { candidates: [{ ...(check && { publication: check }), title: item.title, authors: item.authors, year: (item.date ?? '').slice(0, 4), venue: item.venue ?? item.publisher, arxiv: item.ids?.arxiv, doi: item.ids?.doi, pmid: item.ids?.pmid, isbn: item.ids?.isbn, bibtex: toBibtex([item]).trim() }] }
      }
      if (!query) throw new HttpError(400, 'give a query, or an arxiv id, a doi, a pmid, a pmcid or an isbn')
      const results = await services.library.search(query)
      // Collapse matching versions without reordering unrelated search results or dropping the arXiv locator.
      const preferred = new Set()
      const candidates = results.flatMap(candidate => {
        if (!candidate.arxiv) return [candidate]
        const published = results.find(other => other.doi && !PREPRINT_DOI.test(other.doi) && !other.arxiv && other.venue && !isPreprintVenue(other.venue) && samePublication(candidate, other))
        if (!published) return [candidate]
        preferred.add(published)
        return [{ ...published, arxiv: candidate.arxiv }]
      }).filter(candidate => !preferred.has(candidate))
      return candidates.length ? { candidates, note: 'Prefer the matching journal or proceedings record. If only an arXiv entry matches, call lookup_reference with its arxiv id to check for publication before citing it.' } : { candidates: [], note: 'No match on arXiv or Crossref. Do not invent an entry: ask the user for the DOI or arXiv id.' }
    },
  },
  {
    name: 'list_proposals',
    title: 'List pending proposals',
    effect: 'read',
    description: 'Open edit proposals awaiting review: who made each one (a collaborator, or the agent for someone), the file, and every hunk with its lines and the text it removes and adds. Check this before proposing an edit: if a collaborator already proposed a change to the same lines, build on it or say so instead of proposing a conflicting one.',
    input: z.object({ path: z.string().optional() }),
    async run({ projectId, user, services }, { path }) {
      const clip = lines => { const text = lines.join('\n'); return text.length > 1200 ? `${text.slice(0, 1200)}…` : text }
      return services.proposals.list(projectId, { status: 'open' }).filter(proposal => !path || proposal.path === path).map(proposal => ({
        id: proposal.id, path: proposal.path,
        ...(proposal.agentLabel && { agentLabel: proposal.agentLabel }),
        by: proposal.source === 'agent' ? `Agent (for ${proposal.authorName})` : `${proposal.authorName}${proposal.userId === user.id ? ' (you)' : ''}`,
        created: proposal.created, rationale: proposal.rationale, answersComment: proposal.commentId ?? undefined,
        hunks: proposal.hunks.map(hunk => ({ lines: `${hunk.oldStart + 1}-${Math.max(hunk.oldEnd, hunk.oldStart + 1)}`, removed: clip(hunk.removed), added: clip(hunk.added) })),
      }))
    },
  },
]

// 审稿时独立读稿，保留查证依据的工具，不读取其他人的批注和待审提案。
const REVIEWER_TOOLS = new Set(['project_overview', 'read_file', 'read_files', 'search_project',
  'ontology_overview', 'ontology_context', 'ontology_search', 'lookup_reference',
  'reviewer_methodology', 'review_comment', 'review_comments', 'submit_review'])

/** The venue of the round a reviewer role is working in: its form decides the role's label, the methodology and what submit_review must hold. */
function reviewVenue({ review, services }) {
  if (review?.venue) return review.venue
  const row = review?.round ? services?.sql?.get('SELECT venue FROM review_rounds WHERE id=?', review.round) : null
  return row?.venue ?? 'generic'
}

/** Venue and language of a project's latest review round, if it has had one. */
function latestRound({ projectId, services }) {
  const row = projectId ? services?.sql?.get('SELECT venue, data FROM review_rounds WHERE project_id=? ORDER BY created DESC LIMIT 1', projectId) : null
  if (!row) return null
  let language
  try { language = JSON.parse(row.data).language } catch { /* an unreadable round only loses its language */ }
  return { venue: row.venue, language }
}

export const toolMap = new Map(tools.map(tool => [tool.name, tool]))

export function toolSchemas({ reviewer = false } = {}) {
  return tools.filter(tool => !reviewer || REVIEWER_TOOLS.has(tool.name)).map(tool => {
    const schema = z.toJSONSchema(tool.input, { target: 'draft-7', io: 'input' })
    delete schema.$schema
    return { name: tool.name, description: tool.description, inputSchema: { type: 'object', properties: {}, ...schema } }
  })
}

/** Validate and execute one tool call; errors become readable tool output instead of crashing the turn. */
export async function callTool(name, args, ctx) {
  const tool = toolMap.get(name)
  if (!tool) return { isError: true, text: `unknown tool ${name}` }
  // A simulated reviewer reads and comments; it never edits the paper or the graph.
  if (ctx.review && !REVIEWER_TOOLS.has(name)) return { isError: true, text: `${name} is not available to reviewers: use review_comment and submit_review` }
  const parsed = tool.input.safeParse(args ?? {})
  if (!parsed.success) return { isError: true, text: `invalid arguments: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}` }
  try {
    const result = await tool.run(ctx, parsed.data)
    return { isError: false, text: typeof result === 'string' ? result : JSON.stringify(result) }
  } catch (error) {
    return { isError: true, text: error.message }
  }
}

