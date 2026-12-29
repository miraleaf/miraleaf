import { HttpError, id, lru, maxText, now, requireValue } from './model.mjs'
import { applyLocalEdit, changedRange, normalizeText, splitLines, tokenChecks } from '../shared/paper-collab.js'
import { hunks, rejectHunk } from '../shared/hunks.js'
import { changedSentences, headingBefore } from '../shared/revision.js'
import { placeProposals, rewritesSame } from '../shared/proposal-place.js'
import { acting, agentJson, agentLabel, builtinAgent, parseAgent, purposeOf } from './agent/identity.mjs'
import { changesOf, createAiUse, newWords } from './aiuse.mjs'
import { hunkChanges, textChanges } from './history.mjs'

/**
 * Edit proposals (from the agent or a user) are reviewed hunk by hunk.
 * Accepting a hunk three-way-merges it onto the *live* document, so edits
 * collaborators made since the proposal was generated are preserved; a hunk
 * that overlaps such an edit is refused and must be regenerated.
 *
 * A proposal may answer a comment thread (`commentId`): once every proposal
 * that answers a thread is settled and a hunk of one was accepted, the thread
 * is resolved.
 *
 * An agent asked again about a passage proposes again: its new proposal takes
 * the place of what it proposed for those lines before (`supersede`), so a
 * passage carries one pending rewriting by an agent, the last one asked for.
 */
/**
 * A proposal's hunks and token checks, kept per proposal while the two texts they are computed from — its base and
 * what it proposes, nothing else (not the file as it is now) — stay what they were. A listing computed them again for
 * each of its hundred proposals on every call: 80 proposals on a file of 240 KB took more than a second of computing
 * every time the review panel asked.
 *
 * Whether the texts changed is told by the proposal's `updated` and the lengths of the two (every write of them here
 * also drops the entry: `forget`). What is kept are copies that do not hold on to the texts, frozen since every
 * answer hands out the same objects; CACHED_CHARACTERS of them in all, the least recently asked for dropped first.
 * Checks of more than LARGEST characters (most tokens of a long text changed) and hunks of more than LARGEST_HUNKS
 * (a file of over 2,000 lines is one hunk of all its lines: quick to make, long to keep) are computed each time.
 */
const CACHED_CHARACTERS = 24_000_000
const LARGEST = 1_000_000
const LARGEST_HUNKS = 100_000
// The two texts of a proposal travel with a listing while they are no longer than this together (in bytes).
const LISTED_TEXT = 200_000
const computed = lru(CACHED_CHARACTERS, entry => entry.size)
const forget = proposalId => computed.set(proposalId, { size: 1 })
const frozen = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const part of Object.values(value)) frozen(part) } return value }
const kept = (value, size, limit) => size > limit ? null : frozen(JSON.parse(JSON.stringify(value)))
function derived(row) {
  let entry = computed.get(row.id)
  if (!(entry && entry.updated === row.updated && entry.base === row.base.length && entry.proposed === row.proposed.length)) entry = null
  if (entry && !entry.bytes) entry = null
  let list = entry?.hunks
  let checks = entry?.checks
  if (list && checks) return entry
  // What is kept of it counts for its size whether or not it was just made.
  let size = 400 + (entry?.kept ?? 0)
  if (!list) {
    list = hunks(row.base, row.proposed)
    let length = 0
    for (const hunk of list) { length += 120; for (const lines of [hunk.removed, hunk.added, hunk.before, hunk.after]) for (const line of lines) length += line.length + 4 }
    const copy = kept(list, length, LARGEST_HUNKS)
    if (copy) { list = copy; size += length }
  }
  if (!checks) {
    checks = tokenChecks(row.base, row.proposed)
    let length = 200
    for (const group of Object.values(checks.groups)) for (const tokens of [group.missing, group.extra]) for (const token of tokens) length += token.length + 4
    const copy = kept(checks, length, LARGEST)
    if (copy) { checks = copy; size += length }
  }
  // Kept: whichever of the two was small enough (a part left out is computed again at the next asking).
  const hunksKept = Object.isFrozen(list) ? list : null
  const checksKept = Object.isFrozen(checks) ? checks : null
  // `bytes`: the two texts' lengths as the database counts them, by which the listing tells without reading them that they are the same.
  if (hunksKept || checksKept) computed.set(row.id, { updated: row.updated, base: row.base.length, proposed: row.proposed.length, bytes: `${Buffer.byteLength(row.base)}+${Buffer.byteLength(row.proposed)}`, size, kept: size - 400, hunks: hunksKept, checks: checksKept })
  return { hunks: list, checks }
}

// What a project's open proposals may come to: their number, and the characters of text they keep.
const MAX_OPEN = 200
const MAX_OPEN_TEXT = 20_000_000

export function createProposals(sql, docs, bus, { projects = null } = {}) {
  const aiUse = createAiUse(sql)
  // The versions kept around AI changes (lib/aiuse.mjs): made by the projects service, when there is one.
  const saveVersion = (projectId, user) => label => projects.saveVersion(projectId, user, label)
  const dropVersion = projectId => versionId => projects.dropVersion(projectId, versionId)
  // Proposals being accepted hunk after hunk with other requests let in between (acceptPaced): nothing else settles or rewrites one meanwhile.
  const accepting = new Set()
  const free = proposalId => { if (accepting.has(proposalId)) throw new HttpError(409, '这条提案正在被接受，请稍候 / this proposal is being accepted: wait for it to finish') }
  function decorate(row) {
    if (!row) return null
    const { hunks: list, checks } = derived(row)
    const agent = parseAgent(row.agent)
    return { ...row, agent: agent ?? undefined, agentLabel: row.source === 'agent' ? agentLabel(agent) : undefined, hunks: list, checks }
  }

  function get(projectId, proposalId) {
    return decorate(sql.get(`SELECT p.id, p.file_id AS fileId, f.path, p.base, p.proposed, p.rationale, p.source, p.status, p.created, p.updated, p.user_id AS userId, u.name AS authorName, p.comment_id AS commentId, p.agent
      FROM proposals p JOIN files f ON f.id=p.file_id LEFT JOIN users u ON u.id=p.user_id WHERE p.id=? AND p.project_id=?`, proposalId, projectId))
  }

  function list(projectId, { status } = {}) {
    return sql.all(`SELECT p.id, p.file_id AS fileId, f.path, p.base, p.proposed, p.rationale, p.source, p.status, p.created, p.updated, p.user_id AS userId, u.name AS authorName, p.comment_id AS commentId, p.agent
      FROM proposals p JOIN files f ON f.id=p.file_id LEFT JOIN users u ON u.id=p.user_id WHERE p.project_id=? ${status ? 'AND p.status=?' : ''} ORDER BY p.created DESC LIMIT 100`,
    ...(status ? [projectId, status] : [projectId])).map(decorate)
  }

  /**
   * The proposals as the listing sends them: each with its hunks, its checks and what describes it, and with its two
   * texts only while they are short (LISTED_TEXT bytes together) — a long one comes with `base` and `proposed` empty and
   * `texts: false`, and `get` gives them. A hundred proposals on a file of a megabyte were 200 MB to read, to compute
   * on and to send at every listing. The texts of a long proposal are read from the database only when its hunks and
   * checks are not at hand, and the work is handed back to the server's other requests every few milliseconds.
   */
  async function listing(projectId, { status } = {}) {
    const rows = sql.all(`SELECT p.id, p.file_id AS fileId, f.path, length(CAST(p.base AS BLOB)) AS baseBytes, length(CAST(p.proposed AS BLOB)) AS proposedBytes, p.rationale, p.source, p.status, p.created, p.updated, p.user_id AS userId, u.name AS authorName, p.comment_id AS commentId, p.agent
      FROM proposals p JOIN files f ON f.id=p.file_id LEFT JOIN users u ON u.id=p.user_id WHERE p.project_id=? ${status ? 'AND p.status=?' : ''} ORDER BY p.created DESC LIMIT 100`,
    ...(status ? [projectId, status] : [projectId]))
    const out = []
    let since = performance.now()
    for (const { baseBytes, proposedBytes, ...row } of rows) {
      const short = baseBytes + proposedBytes <= LISTED_TEXT
      const at = computed.get(row.id)
      const ready = at && at.updated === row.updated && at.bytes === `${baseBytes}+${proposedBytes}` && at.hunks && at.checks ? at : null
      const texts = short || !ready ? sql.get('SELECT base, proposed FROM proposals WHERE id=?', row.id) : null
      // Gone meanwhile (the listing lets other requests in): left out.
      if (!ready && !texts) continue
      const { hunks: list, checks } = ready ?? derived({ ...row, ...texts })
      const agent = parseAgent(row.agent)
      out.push({ ...row, base: short ? texts.base : '', proposed: short ? texts.proposed : '', ...(short ? {} : { texts: false }), agent: agent ?? undefined, agentLabel: row.source === 'agent' ? agentLabel(agent) : undefined, hunks: list, checks })
      if (performance.now() - since > 20) { await new Promise(resolve => setImmediate(resolve)); since = performance.now() }
    }
    return out
  }

  /** The words a set of hunks writes anew, and the sections they fall in. */
  function measure(text, list) {
    const sections = new Set()
    let words = 0
    for (const hunk of list) {
      words += newWords(hunk.removed.join('\n'), hunk.added.join('\n'))
      const section = headingBefore(text, hunk.oldStart)
      if (section) sections.add(section)
    }
    return { words, sections: [...sections] }
  }

  function create(projectId, user, { fileId, proposed, rationale = '', source = 'agent', commentId = null, agent = null, extendsId = null }) {
    const base = docs.text(fileId)
    const next = normalizeText(proposed)
    if (next === base) throw new HttpError(400, '提案与当前文件相同 / the proposal does not change the file')
    // Every open proposal keeps the file as it was and as proposed, and the list sends them all: a project holds so many.
    const open = sql.get("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(base)+LENGTH(proposed)),0) AS size FROM proposals WHERE project_id=? AND status='open'", projectId)
    if (open.n >= MAX_OPEN || open.size + base.length + next.length > MAX_OPEN_TEXT) throw new HttpError(409, '待处理的修改建议太多，请先接受或拒绝一些 / too many open proposals in this project: accept or reject some first', 'proposals')
    const proposalId = id()
    const thread = commentId ? sql.get('SELECT id FROM comments WHERE id=? AND project_id=? AND parent_id IS NULL', commentId, projectId) : null
    if (commentId && !thread) throw new HttpError(404, '评论不存在 / comment not found')
    // An agent's proposal is filed under the agent acting (the tool layer says which), else the built-in one.
    const by = source === 'agent' ? agent ?? acting()?.agent ?? builtinAgent() : null
    sql.run('INSERT INTO proposals (id,project_id,user_id,file_id,base,proposed,rationale,source,status,created,updated,comment_id,agent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      proposalId, projectId, user.id, fileId, base, next, rationale, source, 'open', now(), now(), thread?.id ?? null, agentJson(by))
    const made = get(projectId, proposalId)
    if (by) {
      const { path, hunks: proposedHunks } = made
      const { words, sections } = measure(base, proposedHunks)
      // What it proposes is kept with the record: once accepted or rejected, the proposal no longer holds the difference.
      aiUse.log(projectId, user.id, by, 'proposed', { target: proposalId, path, section: sections.join('; '), words, purpose: purposeOf(acting()?.tool), detail: changesOf(proposedHunks) })
    }
    sql.event(projectId, user.id, 'proposal.create', { proposalId, source, path: made.path }, hunkChanges(made.hunks))
    const replaces = by ? supersede(projectId, user, made, by, extendsId) : []
    bus.emit(projectId, { type: 'proposals' })
    if (thread || replaces.some(item => item.commentId)) bus.emit(projectId, { type: 'comments' })
    return replaces.length ? { ...made, replaces: replaces.map(({ id: replaced, hunks: count, whole }) => ({ id: replaced, hunks: count, whole })) } : made
  }

  /**
   * What the same agent proposed before, for the same person, on lines its new proposal rewrites, is withdrawn: asked
   * to change a paragraph once more, it would else leave two rewritings of it side by side, and the page would show
   * what both add. Only the hunks that rewrite the same lines go (an insertion stays, and so does the rest of the
   * earlier proposal); an earlier proposal left with nothing is `superseded`, which is not a person's rejection: the
   * AI-use record and a revision point's "rejected" mark do not count it. A proposal that answers another comment
   * thread than the new one answers stays: two reviewers' points on one sentence are two answers.
   */
  function supersede(projectId, user, made, by, extendsId) {
    const same = agent => agent?.kind === by.kind && (agent.kind === 'builtin' || (agent.client ?? agent.name) === (by.client ?? by.name))
    const earlier = sql.all("SELECT id FROM proposals WHERE project_id=? AND file_id=? AND user_id=? AND source='agent' AND status='open' AND id<>?", projectId, made.fileId, user.id, made.id)
      .map(row => get(projectId, row.id))
      .filter(old => old && same(old.agent) && !accepting.has(old.id) && !(old.commentId && made.commentId && old.commentId !== made.commentId))
    if (!earlier.length) return []
    const placed = placeProposals([made, ...earlier], made.base, made.path)
    const mine = placed.filter(item => item.proposal.id === made.id)
    const out = []
    for (const old of earlier) {
      // Later hunks first: taking one back leaves the hunks before it where they were.
      // 纯追加没有被改写的行。连续引用同一文献表时，保留新旧两份记录和它们的关系。
      const extended = old.id === extendsId && old.base === made.base && old.proposed.startsWith(old.base) && made.proposed.startsWith(old.proposed)
      const gone = extended ? old.hunks : placed.filter(item => item.proposal.id === old.id && mine.some(hunk => rewritesSame(hunk, item))).map(item => item.hunk)
      if (!gone.length) continue
      // 同一张表的改动共用审阅索引。仅撤回被新建议覆盖的部分，其余改动仍一起审阅。
      let proposed = old.base
      if (!extended) {
        const lines = splitLines(old.proposed)
        for (const part of gone.toReversed()) lines.splice(part.newStart, part.newEnd - part.newStart, ...part.removed)
        proposed = lines.join('\n')
      }
      const count = new Set(gone.map(part => part.index)).size
      const whole = proposed === old.base
      sql.run('UPDATE proposals SET proposed=?, status=?, updated=? WHERE id=?', whole ? old.proposed : proposed, whole ? 'superseded' : 'open', now(), old.id)
      forget(old.id)
      sql.event(projectId, user.id, 'proposal.supersede', { proposalId: old.id, by: made.id, hunks: count, path: old.path }, hunkChanges(gone))
      out.push({ id: old.id, hunks: count, whole, commentId: old.commentId })
    }
    return out
  }

  /**
   * A person's suggestion (suggesting mode): `proposed` is what they made of
   * `base`, the text they started from. It is merged onto the live file, so a
   * suggestion never undoes what collaborators wrote meanwhile, and it joins
   * that person's open suggestion on the same file when the two do not touch
   * the same lines: one card to review instead of one per paragraph.
   */
  function suggest(projectId, user, { fileId, base, proposed, rationale = '' }) {
    const live = docs.text(fileId)
    const merged = applyLocalEdit(base ?? live, proposed, live)
    if (!merged.ok) throw new HttpError(409, '这段内容已被他人修改，请刷新后重试 / this text changed meanwhile, refresh and retry')
    if (merged.text === live) throw new HttpError(400, '提案与当前文件相同 / the proposal does not change the file')
    const mine = sql.get("SELECT id, base, proposed FROM proposals WHERE project_id=? AND user_id=? AND file_id=? AND source='user' AND status='open' AND comment_id IS NULL ORDER BY created DESC LIMIT 1", projectId, user.id, fileId)
    if (mine && mine.base === live && !accepting.has(mine.id)) {
      const joined = applyLocalEdit(live, merged.text, mine.proposed)
      if (joined.ok && joined.text !== live) {
        sql.run('UPDATE proposals SET proposed=?, updated=? WHERE id=?', joined.text, now(), mine.id)
        forget(mine.id)
        const updated = get(projectId, mine.id)
        if (mine.proposed !== joined.text) sql.event(projectId, user.id, 'proposal.amend',
          { proposalId: mine.id, path: updated.path }, textChanges(mine.proposed, joined.text))
        bus.emit(projectId, { type: 'proposals' })
        return updated
      }
    }
    return create(projectId, user, { fileId, proposed: merged.text, rationale, source: 'user' })
  }

  function settle(projectId, proposal, base, proposed) {
    const status = base === proposed ? (proposal.status === 'open' ? 'done' : proposal.status) : 'open'
    sql.run('UPDATE proposals SET base=?, proposed=?, status=?, updated=? WHERE id=?', base, proposed, status, now(), proposal.id)
    forget(proposal.id)
    bus.emit(projectId, { type: 'proposals' })
    if (status !== 'open') settleThread(projectId, proposal.commentId)
  }

  /** The thread a proposal answered is done with once nothing is left open and something was accepted. */
  function settleThread(projectId, commentId) {
    if (!commentId) return
    const rows = sql.all('SELECT status, applied FROM proposals WHERE project_id=? AND comment_id=?', projectId, commentId)
    if (rows.every(row => row.status !== 'open') && rows.some(row => row.applied > 0)) sql.run('UPDATE comments SET resolved=1 WHERE id=? AND project_id=?', commentId, projectId)
    bus.emit(projectId, { type: 'comments' })
  }

  /**
   * What an accepted hunk changed, for the thread its proposal answered: a
   * settled proposal keeps no diff, and a response letter quotes the change.
   */
  function remember(projectId, user, proposal, hunk, text, previous) {
    // What this hunk changed in the file as it is (the proposal's own lines count in its base, and a merge may have carried it onto newer text).
    const range = changedRange(previous, text) ?? { start: hunk.oldStart, oldEnd: hunk.oldStart, newEnd: hunk.oldStart }
    const [removed, added] = [previous.split('\n').slice(range.start, range.oldEnd), text.split('\n').slice(range.start, range.newEnd)]
    // In a paper, the sentences the hunk touches (a letter quotes sentences, not the lines of a diff); elsewhere its lines.
    const quoted = /\.(tex|ltx)$/i.test(proposal.path)
      ? changedSentences(previous, text, { oldStart: range.start, oldEnd: range.oldEnd, newStart: range.start, newEnd: range.newEnd, removed, added })
      : { before: removed.join('\n'), after: added.join('\n') }
    sql.run('INSERT INTO proposal_changes (id,project_id,proposal_id,comment_id,path,location,before,after,user_id,created) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id(), projectId, proposal.id, proposal.commentId, proposal.path, headingBefore(text, range.start), quoted.before, quoted.after, user.id, now())
  }

  /**
   * Accept one hunk, or every hunk in order. A hunk that overlaps a
   * collaborator's newer edit is left open (outcome `ok:false`) instead of
   * overwriting their work.
   */
  function accept(projectId, user, proposalId, hunkIndex = 'all') {
    free(proposalId)
    const steps = acceptSteps(projectId, user, proposalId, hunkIndex)
    for (;;) { const step = steps.next(); if (step.done) return step.value }
  }

  /**
   * `accept`, with the server's other requests let in between two hunks: a proposal of hundreds of hunks is merged
   * onto the file hunk after hunk (a hundred on a file of 1,900 lines held the server for ten seconds and more).
   * Meanwhile the proposal is not settled or rewritten by anyone else (409); the file may be, as it may between two
   * requests, and each hunk is merged onto the file as it then is.
   */
  async function acceptPaced(projectId, user, proposalId, hunkIndex = 'all', updated) {
    free(proposalId)
    checkRevision(projectId, proposalId, updated)
    accepting.add(proposalId)
    try {
      const steps = acceptSteps(projectId, user, proposalId, hunkIndex)
      let since = performance.now()
      for (;;) {
        const step = steps.next()
        if (step.done) return step.value
        if (performance.now() - since > 12) { await new Promise(resolve => setImmediate(resolve)); since = performance.now() }
      }
    } finally { accepting.delete(proposalId) }
  }

  /** The steps of `accept`: one hunk merged onto the file at each. */
  function* acceptSteps(projectId, user, proposalId, hunkIndex) {
    const proposal = get(projectId, proposalId)
    requireValue(proposal, '提案不存在 / proposal not found', 404)
    requireValue(proposal.status === 'open', '提案已处理 / proposal already settled', 409)
    if (hunkIndex !== 'all') requireValue(proposal.hunks[hunkIndex], '差异块不存在 / hunk not found', 404)
    // The project as it stands before the first AI change is taken into it is kept as a version.
    if (proposal.source === 'agent' && projects) aiUse.checkpointBefore(projectId, saveVersion(projectId, user))
    // 逐段合并可能让出事件循环。中途有人写入时，不能再用操作前的全文撤销。
    const reversible = proposal.source === 'agent' && !proposal.commentId
    const before = reversible ? docs.text(proposal.fileId) : null
    let last = before, continuous = true
    const outcomes = []
    let { base } = proposal
    const { proposed } = proposal
    let cursor = hunkIndex === 'all' ? 0 : hunkIndex
    let original = hunkIndex === 'all' ? 0 : hunkIndex
    const taken = []
    // The hunks between `base` and what is proposed, compared once for each text `base` becomes (they were compared
    // three times at every hunk). After the first hunk of the list is taken, the others are the rest of that list, a
    // few lines further down or up (`moved`): the comparison of what follows a hunk does not depend on what stands
    // before it. After a later one is taken, with hunks before it left open, the texts are compared anew.
    let list = proposal.hunks
    // With no intervening edits, a bounded group of independent changes can
    // be one Yjs transaction. Keep the per-hunk path for thread quotations,
    // moving headings and three-way merges. Bound the size of the combined
    // line diff, which otherwise gets expensive for very large rewrites.
    if (hunkIndex === 'all' && !proposal.commentId && list.length > 1 && list.length <= 1024 &&
        list.reduce((sum, h) => sum + h.removed.length + h.added.length, 0) <= 1024 &&
        !list.some(h => [...h.added, ...h.removed].some(line => /\\(?:chapter|section|subsection|subsubsection)\b/.test(line))) &&
        !base.includes('\r') && !proposed.includes('\r') &&
        docs.text(proposal.fileId) === base) {
      docs.replace(proposal.fileId, proposed, user.id)
      last = proposed
      for (const hunk of list) {
        outcomes.push({ hunk: hunk.index, ok: true, mode: 'direct' })
        taken.push({ hunk, section: proposal.source === 'agent' ? headingBefore(base, hunk.oldStart) : null })
      }
      base = proposed
      list = []
    }
    let moved = 0
    while (cursor < list.length) {
      const found = list[cursor]
      const hunk = moved ? { ...found, oldStart: found.oldStart + moved, oldEnd: found.oldEnd + moved } : found
      const lines = splitLines(base)
      lines.splice(hunk.oldStart, hunk.oldEnd - hunk.oldStart, ...hunk.added)
      const nextBase = lines.join('\n')
      const live = docs.text(proposal.fileId)
      const merged = applyLocalEdit(base, nextBase, live)
      if (!merged.ok) {
        outcomes.push({ hunk: original, ok: false, reason: merged.reason })
        cursor += 1
      } else {
        if (live !== last) continuous = false
        docs.replace(proposal.fileId, merged.text, user.id)
        last = merged.text
        outcomes.push({ hunk: original, ok: true, mode: merged.mode })
        // (The section a taken hunk falls in is read here: kept for the end, the text of every step of a long file was held at once.)
        // 协作合并后只记这一步实际写入的差异。两步之间其他人的输入不属于本次接受。
        const actual = merged.mode === 'direct' ? null : textChanges(live, merged.text)
        taken.push({ hunk, actual, section: proposal.source === 'agent' ? headingBefore(base, hunk.oldStart) : null })
        if (proposal.commentId) remember(projectId, user, proposal, hunk, normalizeText(merged.text), normalizeText(live))
        base = nextBase
        if (cursor === 0) { list = list.slice(1); moved += hunk.added.length - hunk.removed.length } else { list = hunks(base, proposed); moved = 0 }
      }
      original += 1
      if (hunkIndex !== 'all') break
      yield
    }
    const decision = finishAcceptance(projectId, user, proposal, hunkIndex, taken, outcomes, base)
    const undo = reversible && taken.length && continuous && before !== last && docs.text(proposal.fileId) === last
      ? keepUndo(projectId, user, [{ fileId: proposal.fileId, before, after: last }], [decision]) : undefined
    return { outcomes, proposal: get(projectId, proposalId), undo }
  }

  function finishAcceptance(projectId, user, proposal, hunkIndex, taken, outcomes, base) {
    const { id: proposalId, proposed } = proposal
    let record
    // Counted before settling: a thread is only resolved by a proposal of which something was accepted.
    sql.run('UPDATE proposals SET applied=applied+? WHERE id=?', outcomes.filter(item => item.ok).length, proposal.id)
    settle(projectId, proposal, base, proposed)
    sql.event(projectId, user.id, 'proposal.accept',
      { proposalId, path: proposal.path, hunk: hunkIndex, applied: taken.length, conflicts: outcomes.length - taken.length },
      taken.flatMap(({ hunk, actual }) => actual ?? hunkChanges([hunk])))
    if (proposal.source === 'agent' && taken.length) {
      // What a person took of an agent's proposal, in words and sections, for the AI-use record.
      const words = taken.reduce((sum, item) => sum + newWords(item.hunk.removed.join('\n'), item.hunk.added.join('\n')), 0)
      const sections = [...new Set(taken.map(item => item.section).filter(Boolean))]
      record = aiUse.log(projectId, user.id, proposal.agent ?? builtinAgent(), 'accepted', { target: proposal.id, path: proposal.path, section: sections.join('; '), words, purpose: purposeFor(proposal.id), detail: { hunks: taken.length, ...changesOf(taken.map(item => item.hunk)) } })
      // And as it stands right after the largest AI change so far.
      if (projects) aiUse.checkpointAfter(projectId, { words, target: proposal.id }, saveVersion(projectId, user), dropVersion(projectId))
    }
    const { id, path, fileId, base: previous } = proposal
    return { id, path, fileId, previous, proposed, base, applied: taken.length, record,
      updated: sql.get('SELECT updated FROM proposals WHERE id=?', id).updated }
  }

  function checkRevision(projectId, proposalId, updated) {
    if (updated) requireValue(sql.get('SELECT updated FROM proposals WHERE project_id=? AND id=?', projectId, proposalId)?.updated === updated,
      '提案已变化，请重新审阅 / Proposal changed. Review it again.', 409)
  }

  // 只暂存最近几次修改所涉及的文本，客户端只有短期凭证。评论关联改动还涉及回复信，单独审阅。
  const receipts = lru(16 * 1024 * 1024, item => item.size)
  function keepUndo(projectId, user, files, changes) {
    const size = 512 + 2 * (files.reduce((n, f) => n + f.before.length + f.after.length, 0) +
      changes.reduce((n, c) => n + c.previous.length + c.proposed.length + c.base.length, 0))
    const token = id(), expires = Date.now() + 10 * 60_000
    receipts.set(token, { projectId, userId: user.id, files, changes, expires, size })
    return receipts.get(token) ? { token, expires } : undefined
  }

  function undoReview(projectId, user, token) {
    const saved = receipts.get(token)
    requireValue(saved && saved.projectId === projectId && saved.userId === user.id && saved.expires > Date.now(),
      '撤销已失效，请查看历史记录 / Undo expired. Check history.', 409)
    const conflict = '文件或提案已变化，未撤销任何修改 / Files or proposals changed. Nothing was undone.'
    const open = sql.get("SELECT count(*) AS n, COALESCE(SUM(length(base)+length(proposed)),0) AS size FROM proposals WHERE project_id=? AND status='open'", projectId)
    for (const c of saved.changes) {
      free(c.id)
      const row = get(projectId, c.id)
      requireValue(row && row.updated === c.updated && row.path === c.path && row.fileId === c.fileId &&
        row.base === c.base && row.proposed === c.proposed && row.status === (c.base === c.proposed ? 'done' : 'open'), conflict, 409)
      if (row.status !== 'open') open.n++
      else open.size -= row.base.length + row.proposed.length
      open.size += c.previous.length + c.proposed.length
    }
    requireValue(open.n <= MAX_OPEN && open.size <= MAX_OPEN_TEXT, '待审提案过多 / Too many pending edits to reopen', 409)
    for (const file of saved.files) requireValue(docs.text(file.fileId) === file.after, conflict, 409)
    saved.expires = 0
    for (const file of saved.files) docs.replace(file.fileId, file.before, user.id)
    for (const c of saved.changes) {
      sql.run("UPDATE proposals SET base=?, status='open', applied=applied-?, updated=? WHERE id=?", c.previous, c.applied, now(), c.id)
      forget(c.id)
      sql.run("UPDATE ai_use SET action='undone' WHERE id=? AND project_id=?", c.record, projectId)
      sql.event(projectId, user.id, 'proposal.undo', { proposalId: c.id, path: c.path }, textChanges(c.base, c.previous))
    }
    bus.emit(projectId, { type: 'proposals' })
    return { reopened: saved.changes.length }
  }

  // 先在内存里检查整组，包括同一文件的多条建议，全部通过才同步写回。大型改稿仍使用逐段合并。
  function acceptSelected(projectId, user, selection) {
    const drafts = new Map()
    const plans = []
    const ids = new Set()
    let size = 0, count = 0
    for (const { id, updated } of selection) {
      free(id)
      checkRevision(projectId, id, updated)
      const p = get(projectId, id)
      requireValue(p?.status === 'open' && p.source === 'agent' && !p.commentId && !ids.has(id),
        '只能选择待审的独立 Agent 修改 / Select distinct pending Agent edits only', 409)
      ids.add(id)
      size += p.base.length + p.proposed.length
      count += p.hunks.length
      requireValue(size <= 2_000_000 && count <= 200, '请分批审阅大型修改 / Review these changes in smaller sets', 413)
      const fileId = p.fileId
      if (!drafts.has(fileId)) {
        const before = docs.text(fileId)
        drafts.set(fileId, { fileId, before, after: before })
      }
      const file = drafts.get(fileId)
      const merged = applyLocalEdit(p.base, p.proposed, file.after)
      requireValue(merged.ok && merged.text !== file.after,
        p.path + ' 有冲突，整组未应用，请逐条审阅 / Conflict. No edits applied. Review individually.', 409)
      requireValue(Buffer.byteLength(merged.text) <= maxText, '文件超过大小上限 / File too large', 413)
      file.after = merged.text
      const taken = p.hunks.map(hunk => ({ hunk, section: headingBefore(p.base, hunk.oldStart) }))
      plans.push({ p, taken })
    }
    const files = [...drafts.values()]
    if (projects) aiUse.checkpointBefore(projectId, saveVersion(projectId, user))
    for (const file of files) docs.replace(file.fileId, file.after, user.id)
    const changes = plans.map(({ p, taken }) => finishAcceptance(projectId, user, p, 'all', taken, taken.map(() => ({ ok: true })), p.proposed))
    return { applied: count, undo: keepUndo(projectId, user, files, changes) }
  }

  /** The kind of work a proposal was, as recorded when it was made. */
  const purposeFor = proposalId => sql.get("SELECT purpose FROM ai_use WHERE target=? AND action='proposed' LIMIT 1", proposalId)?.purpose ?? 'editing'

  function reject(projectId, user, proposalId, hunkIndex = 'all', updated) {
    free(proposalId)
    checkRevision(projectId, proposalId, updated)
    const proposal = get(projectId, proposalId)
    requireValue(proposal, '提案不存在 / proposal not found', 404)
    requireValue(proposal.status === 'open', '提案已处理 / proposal already settled', 409)
    if (hunkIndex === 'all') {
      sql.run("UPDATE proposals SET status='rejected', updated=? WHERE id=?", now(), proposalId)
      bus.emit(projectId, { type: 'proposals' })
      settleThread(projectId, proposal.commentId)
    } else {
      requireValue(proposal.hunks[hunkIndex], '差异块不存在 / hunk not found', 404)
      settle(projectId, proposal, proposal.base, rejectHunk(proposal.base, proposal.proposed, hunkIndex))
    }
    const rejected = hunkIndex === 'all' ? proposal.hunks : [proposal.hunks[hunkIndex]]
    sql.event(projectId, user.id, 'proposal.reject', { proposalId, path: proposal.path, hunk: hunkIndex }, hunkChanges(rejected))
    if (proposal.source === 'agent') aiUse.log(projectId, user.id, proposal.agent ?? builtinAgent(), 'rejected', { target: proposal.id, path: proposal.path, purpose: purposeFor(proposal.id), detail: { hunk: hunkIndex, ...changesOf(rejected) } })
    return get(projectId, proposalId)
  }

  /**
   * The author rewrites their own open suggestion: `proposed` is the whole file
   * as they now suggest it (the suggestion's text with a passage changed — words
   * taken out again, the same words changed once more — which a join cannot
   * express). It stays the same proposal, so cards and links to it hold. Text
   * equal to its base withdraws it.
   */
  function amend(projectId, user, proposalId, proposed) {
    free(proposalId)
    const proposal = get(projectId, proposalId)
    requireValue(proposal, '提案不存在 / proposal not found', 404)
    requireValue(proposal.status === 'open', '提案已处理 / proposal already settled', 409)
    if (proposal.source !== 'user' || proposal.userId !== user.id) throw new HttpError(403, '只能改写自己的建议 / only your own suggestion can be rewritten')
    const next = normalizeText(proposed)
    if (next === proposal.proposed) return proposal
    sql.run('UPDATE proposals SET proposed=?, status=?, updated=? WHERE id=?', next, next === proposal.base ? 'rejected' : 'open', now(), proposalId)
    forget(proposalId)
    sql.event(projectId, user.id, next === proposal.base ? 'proposal.reject' : 'proposal.amend',
      { proposalId, path: proposal.path }, next === proposal.base ? hunkChanges(proposal.hunks) : textChanges(proposal.proposed, next))
    bus.emit(projectId, { type: 'proposals' })
    return get(projectId, proposalId)
  }

  return { get, list, listing, create, suggest, amend, accept, acceptPaced, acceptSelected, undoReview, reject }
}
