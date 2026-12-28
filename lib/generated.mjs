import { z } from 'zod'
import { HttpError, checkFile, contentHash, id, now, requireValue } from './model.mjs'
import { createBlobs } from './blobs.mjs'
import { binaryPatch, filePatch } from './gitdiff.mjs'
import { acting, agentJson, agentLabel, builtinAgent, parseAgent } from './agent/identity.mjs'
import { changesOf, createAiUse } from './aiuse.mjs'
import { textChanges } from './history.mjs'

/**
 * Files an agent offers whole: a figure or a table its code made (the one-way
 * road from code to paper that people otherwise build with a git bridge). An
 * offer waits in table `file_proposals` until a person accepts it — in place
 * of the file it would replace, as long as nobody changed that file since —
 * or rejects it. An accepted file is noted as generated (project_meta
 * "generated", with the run that made it), so that a later hand edit is
 * pointed out, and the run in the experiment graph gains the file as an
 * artifact it produced.
 */

const KEY = 'generated'
const MAX_BYTES = 5 * 1024 * 1024

function readGenerated(sql, projectId) {
  const row = sql.get('SELECT value FROM project_meta WHERE project_id=? AND key=?', projectId, KEY)
  try { return row ? JSON.parse(row.value) : {} } catch { return {} }
}

export function createFileProposals({ sql, docs, projects, ontology, bus, blobs = createBlobs(sql) }) {
  const aiUse = createAiUse(sql)
  const shape = row => row && {
    id: row.id, path: row.path, size: row.size, type: row.type, status: row.status, rationale: row.rationale, run: row.run ?? undefined,
    replaces: Boolean(row.base_hash), userId: row.user_id, authorName: row.authorName, agentLabel: agentLabel(parseAgent(row.agent)), created: row.created, kind: 'file', hash: row.hash,
  }
  const fileAt = (projectId, path) => sql.get('SELECT id, path, type, hash FROM files WHERE project_id=? AND path=?', projectId, path)
  const get = (projectId, proposalId) => sql.get('SELECT f.*, u.name AS authorName FROM file_proposals f LEFT JOIN users u ON u.id=f.user_id WHERE f.id=? AND f.project_id=?', proposalId, projectId)

  function list(projectId, { status = 'open' } = {}) {
    // The file an offer would replace, for the review panel to show next to it.
    return sql.all(`SELECT f.*, u.name AS authorName FROM file_proposals f LEFT JOIN users u ON u.id=f.user_id WHERE f.project_id=? ${status ? 'AND f.status=?' : ''} ORDER BY f.created DESC LIMIT 100`,
      ...(status ? [projectId, status] : [projectId])).map(row => ({ ...shape(row), currentFileId: fileAt(projectId, row.path)?.id }))
  }

  /** The change an offer makes, as a git diff: the text's lines for a text file, the names of the blobs for a binary one. */
  function patch(projectId, row) {
    const current = fileAt(projectId, row.path)
    if (row.type === 'text') {
      const after = blobs.get(row.hash)?.toString('utf8') ?? ''
      return filePatch(row.path, current ? docs.text(current.id) : null, after)
    }
    return { diff: binaryPatch(row.path, current?.hash ?? null, row.hash), added: 0, removed: 0 }
  }

  function offer(projectId, user, { path, data, rationale = '', run = null, textOnly = false }) {
    requireValue(data.byteLength <= MAX_BYTES, `文件超过 ${MAX_BYTES / 1048576} MB / file larger than ${MAX_BYTES / 1048576} MB`, 413)
    const file = checkFile(path, data)
    if (textOnly) requireValue(file.type === 'text', 'Use put_file for binary files')
    const current = fileAt(projectId, path)
    if (current) requireValue(current.type === file.type, '已有同名但类型不同的文件 / a file of another type has this name', 409)
    // 已有手稿必须能逐段审阅。只有先前由生成工具交付的表格等产物可整件更新。
    if (current?.type === 'text') {
      const generated = readGenerated(sql, projectId)[path]
      requireValue(!textOnly && generated?.hash === contentHash(Buffer.from(docs.text(current.id))), 'Use propose_edit for existing manuscript text', 409)
    }
    const bytes = file.type === 'text' ? Buffer.from(file.text) : data
    const hash = blobs.put(bytes)
    const base = current ? (current.type === 'text' ? contentHash(Buffer.from(docs.text(current.id))) : current.hash) : null
    requireValue(base !== hash, '文件内容没有变化 / the file is the same', 400)
    const agent = acting()?.agent ?? builtinAgent()
    const proposalId = id()
    sql.run('INSERT INTO file_proposals (id,project_id,user_id,path,hash,size,type,base_hash,rationale,run,agent,status,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      proposalId, projectId, user.id, path, hash, bytes.byteLength, file.type, base, rationale, run, agentJson(agent), 'open', now(), now())
    const detail = { bytes: bytes.byteLength, run }
    if (file.type === 'text') Object.assign(detail, changesOf([{ removed: current ? [docs.text(current.id)] : [], added: [file.text] }]))
    aiUse.log(projectId, user.id, agent, 'proposed', { target: proposalId, path, purpose: textOnly ? (path.endsWith('.bib') ? 'citations' : 'drafting') : 'figures', detail })
    sql.event(projectId, user.id, 'file-proposal.create', { proposalId, path },
      file.type === 'text' ? textChanges(current ? docs.text(current.id) : '', file.text) : null)
    bus.emit(projectId, { type: 'proposals' })
    const row = get(projectId, proposalId)
    return { ...shape(row), ...patch(projectId, row) }
  }

  function bytesOf(projectId, proposalId) {
    const row = get(projectId, proposalId)
    requireValue(row, '提案不存在 / proposal not found', 404)
    return { type: row.type, data: blobs.get(row.hash) }
  }

  const purposeFor = proposalId => sql.get("SELECT purpose FROM ai_use WHERE target=? AND action='proposed' LIMIT 1", proposalId)?.purpose ?? 'figures'

  function accept(projectId, user, proposalId) {
    const row = get(projectId, proposalId)
    requireValue(row, '提案不存在 / proposal not found', 404)
    requireValue(row.status === 'open', '提案已处理 / proposal already settled', 409)
    const current = fileAt(projectId, row.path)
    const now_ = current ? (current.type === 'text' ? contentHash(Buffer.from(docs.text(current.id))) : current.hash) : null
    // A file someone changed after the offer is not overwritten: the agent offers it again against what is there now.
    if (now_ !== row.base_hash) throw new HttpError(409, '文件在提案之后被改动过 / the file changed after this was offered: ask for it again')
    projects.addFile(projectId, user, row.path, blobs.get(row.hash))
    sql.run("UPDATE file_proposals SET status='accepted', updated=? WHERE id=?", now(), proposalId)
    const generated = readGenerated(sql, projectId)
    if (purposeFor(proposalId) !== 'figures') delete generated[row.path]
    else generated[row.path] = { hash: row.hash, run: row.run ?? undefined, agent: agentLabel(parseAgent(row.agent)), at: now() }
    sql.run(`INSERT INTO project_meta (project_id,key,value,updated) VALUES (?,?,?,?)
      ON CONFLICT(project_id,key) DO UPDATE SET value=excluded.value, updated=excluded.updated`, projectId, KEY, JSON.stringify(generated), now())
    // The run that made it produced this artifact: a figure the paper includes is then registered with its run.
    if (row.run && ontology) {
      try { ontology.ingestRun(projectId, user, { runId: row.run, artifacts: [{ title: row.path.split('/').pop().replace(/\.[a-z]+$/i, '').slice(0, 160), file: row.path }] }) } catch { /* the file is in; the graph can be linked by hand */ }
    }
    aiUse.log(projectId, user.id, parseAgent(row.agent) ?? builtinAgent(), 'accepted', { target: proposalId, path: row.path, purpose: purposeFor(proposalId) })
    sql.event(projectId, user.id, 'file-proposal.accept', { proposalId, path: row.path })
    bus.emit(projectId, { type: 'proposals' })
    return shape(get(projectId, proposalId))
  }

  function reject(projectId, user, proposalId) {
    const row = get(projectId, proposalId)
    requireValue(row, '提案不存在 / proposal not found', 404)
    requireValue(row.status === 'open', '提案已处理 / proposal already settled', 409)
    sql.run("UPDATE file_proposals SET status='rejected', updated=? WHERE id=?", now(), proposalId)
    aiUse.log(projectId, user.id, parseAgent(row.agent) ?? builtinAgent(), 'rejected', { target: proposalId, path: row.path, purpose: purposeFor(proposalId) })
    sql.event(projectId, user.id, 'file-proposal.reject', { proposalId, path: row.path })
    bus.emit(projectId, { type: 'proposals' })
    return shape(get(projectId, proposalId))
  }

  const changes = (projectId, proposalId) => patch(projectId, get(projectId, proposalId))
  return { list, offer, accept, reject, bytesOf, changes, diff: (projectId, proposalId) => changes(projectId, proposalId).diff, get: (projectId, proposalId) => shape(get(projectId, proposalId)) }
}

/** Generated files changed by hand since they were accepted, for the Submit panel (shared/submission.js `extra`). */
export function generatedFindings({ sql, docs }, projectId, files) {
  const generated = readGenerated(sql, projectId)
  const paths = Object.keys(generated)
  if (!paths.length) return []
  const byPath = new Map(files.map(file => [file.path, file]))
  const findings = []
  for (const path of paths) {
    const file = byPath.get(path)
    if (!file) continue
    const hash = file.type === 'text' ? contentHash(Buffer.from(docs.text(file.id))) : file.hash
    if (hash !== generated[path].hash) findings.push({ id: `generated.edited.${path}`, level: 'warn', label: { zh: '生成的文件被手动改过', en: 'Generated file edited by hand' }, detail: { zh: `${path}${generated[path].run ? `（运行 ${generated[path].run}）` : ''}：重新生成，或确认改动`, en: `${path}${generated[path].run ? ` (run ${generated[path].run})` : ''}: regenerate it, or confirm the edit` }, path, line: 1 })
  }
  return findings
}

export const generatedTools = [
  {
    name: 'put_file',
    title: 'Offer generated file for review',
    effect: 'change',
    mcpDescription: 'Offer a new file or update an unchanged generated artifact for review. Use propose_edit for existing manuscript text. A collaborator decides whether to apply it to the project.',
    role: 'editor',
    description: 'Offer a whole file your code made — a figure (PNG, JPEG, PDF, EPS) as `data_base64`, or a generated table or text file as `text` — at `path`, new or in place of the file there. Nothing changes until a person accepts it in Miraleaf; if someone edits that file meanwhile, the offer is refused and you offer it again. `run`: the id of the experiment run that produced it (as logged with ontology_log_run): accepting then registers the file as that run\'s artifact. Files up to 5 MB. For an edit of a hand-written file use propose_edit instead.',
    input: z.object({
      path: z.string().min(1).max(240), data_base64: z.string().max(7_200_000).optional(), text: z.string().max(2_000_000).optional(),
      rationale: z.string().max(2000).default(''), run: z.string().trim().min(1).max(180).optional(),
    }),
    async run({ projectId, user, services }, { path, data_base64, text, rationale, run }) {
      if ((data_base64 === undefined) === (text === undefined)) throw new HttpError(400, 'give data_base64 (a binary file) or text (a text file), one of them')
      const data = text !== undefined ? Buffer.from(text) : Buffer.from(data_base64, 'base64')
      const made = createFileProposals(services).offer(projectId, user, { path, data, rationale, run: run ?? null })
      return { proposalId: made.id, path, size: made.size, replaces: made.replaces, note: 'Offered, not applied: the file changes when a collaborator accepts it in Miraleaf.', diff: made.diff }
    },
  },
]
