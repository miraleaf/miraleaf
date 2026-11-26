import { HttpError, id, maxPdf, now, requireValue } from './model.mjs'
import { changedSentences, headingBefore, letterLanguage, pointLabel, responseLetter } from '../shared/revision.js'
import { citeLabel, parseBib, parseDocument } from '../shared/texdoc.js'
import { hunks } from '../shared/hunks.js'

/**
 * Revision rounds. A journal sends back a decision letter about a submitted
 * version; a round keeps its reviewers' points, each discussed in a comment
 * thread like any other. The agent's proposals answer those threads, what is
 * accepted is remembered per thread (proposal_changes), and the response
 * letter is written from the points, the authors' answers and those changes.
 *
 * The marked-up manuscript (what changed since the submitted version) is
 * compiled on a member's computer by the desktop app and kept here, so the
 * others can download it.
 */
// The proposal_id of a change an author attached by hand.
const MANUAL = 'manual'

export function createRevisions({ sql, comments, blobs, bus, projects = null, docs = null }) {
  const parse = value => { try { return JSON.parse(value || '{}') } catch { return {} } }
  const emit = projectId => bus.emit(projectId, { type: 'revisions' })

  function row(projectId, revisionId) {
    const found = sql.get('SELECT * FROM revisions WHERE id=? AND project_id=?', revisionId, projectId)
    requireValue(found, '返修轮次不存在 / revision round not found', 404)
    return found
  }

  /** Reviewers in the order they were imported, each with the points in theirs. */
  function grouped(points) {
    const reviewers = []
    for (const point of points) {
      let reviewer = reviewers.find(item => item.name === point.reviewer && item.editor === point.editor)
      if (!reviewer) { reviewer = { name: point.reviewer, editor: point.editor, points: [] }; reviewers.push(reviewer) }
      reviewer.points.push(point)
    }
    let index = 0
    for (const reviewer of reviewers) {
      if (!reviewer.editor) index += 1
      for (const point of reviewer.points) point.label = pointLabel(index, point.number, reviewer.editor)
    }
    return reviewers
  }

  function pointsOf(projectId, revisionId) {
    const rows = sql.all(`SELECT p.id, p.reviewer, p.editor, p.number, p.position, p.text, p.comment_id AS commentId, p.response, p.updated,
        u.name AS responseBy, c.resolved, (SELECT COUNT(*) FROM comments r WHERE r.parent_id=p.comment_id) AS replies
      FROM revision_points p LEFT JOIN users u ON u.id=p.response_by LEFT JOIN comments c ON c.id=p.comment_id
      WHERE p.revision_id=? AND p.project_id=? ORDER BY p.position`, revisionId, projectId)
    const threads = rows.map(item => item.commentId).filter(Boolean)
    const marks = threads.map(() => '?').join(',')
    // What was accepted for the point's thread, and what an author attached to the point by hand.
    const ids = rows.map(item => item.id)
    const changes = rows.length ? sql.all(`SELECT id, comment_id AS commentId, point_id AS pointId, proposal_id AS proposalId, path, location, before, after, created FROM proposal_changes
      WHERE project_id=? AND (${threads.length ? `comment_id IN (${marks}) OR ` : ''}point_id IN (${ids.map(() => '?').join(',')})) ORDER BY created`, projectId, ...threads, ...ids) : []
    const open = threads.length ? sql.all(`SELECT comment_id AS commentId, COUNT(*) AS n FROM proposals WHERE project_id=? AND status='open' AND comment_id IN (${marks}) GROUP BY comment_id`, projectId, ...threads) : []
    // Proposals turned down whole: an answer written with them in mind ("We have added …") may say what did not happen.
    const refused = threads.length ? sql.all(`SELECT comment_id AS commentId, COUNT(*) AS n FROM proposals WHERE project_id=? AND status='rejected' AND applied=0 AND comment_id IN (${marks}) GROUP BY comment_id`, projectId, ...threads) : []
    return rows.map(item => ({
      id: item.id, reviewer: item.reviewer, editor: Boolean(item.editor), number: item.number, text: item.text,
      commentId: item.commentId, resolved: Boolean(item.resolved), replies: item.replies, response: item.response, responseBy: item.responseBy ?? null, updated: item.updated,
      proposals: open.find(entry => entry.commentId === item.commentId)?.n ?? 0,
      rejected: refused.find(entry => entry.commentId === item.commentId)?.n ?? 0,
      changes: changes.filter(change => change.pointId === item.id || (item.commentId && change.commentId === item.commentId))
        .map(({ commentId, pointId, proposalId, ...change }) => ({ ...change, manual: proposalId === MANUAL })),
    }))
  }

  function view(found, { points = true } = {}) {
    const data = parse(found.data)
    const list = pointsOf(found.project_id, found.id)
    return {
      id: found.id, title: found.title, status: found.status, versionId: found.version_id, created: found.created, updated: found.updated,
      journal: data.journal ?? '', manuscript: data.manuscript ?? '', letter: data.letter ?? '', opening: data.opening ?? '', closing: data.closing ?? '',
      marked: found.marked_hash && data.marked ? data.marked : null,
      total: list.length, answered: list.filter(point => point.response.trim()).length, changed: list.filter(point => point.changes.length).length,
      ...(points ? { reviewers: grouped(list) } : {}),
    }
  }

  const list = projectId => sql.all('SELECT * FROM revisions WHERE project_id=? ORDER BY created DESC', projectId).map(found => view(found, { points: false }))
  const get = (projectId, revisionId) => view(row(projectId, revisionId))

  /** Keep a round's points: each gets a thread that says whose point it is. */
  function addPoints(projectId, user, revisionId, reviewers, start = 0) {
    let position = start
    const stamp = now()
    // Reviewers are numbered in the order they first appear; an editor's points are "E.n".
    const known = sql.all('SELECT reviewer FROM revision_points WHERE revision_id=? AND editor=0 GROUP BY reviewer ORDER BY MIN(position)', revisionId).map(item => item.reviewer)
    for (const reviewer of reviewers) {
      const editor = reviewer.editor ? 1 : 0
      if (!editor && !known.includes(reviewer.name)) known.push(reviewer.name)
      const index = known.indexOf(reviewer.name) + 1
      let number = sql.get('SELECT COALESCE(MAX(number), 0) AS n FROM revision_points WHERE revision_id=? AND reviewer=? AND editor=?', revisionId, reviewer.name, editor).n
      for (const point of reviewer.points) {
        number += 1
        position += 1
        const text = String(point.text ?? '').trim()
        if (!text) continue
        const label = pointLabel(index, number, Boolean(editor))
        const thread = comments.addGeneral(projectId, user, `[${label}] ${reviewer.name}${point.section ? ` · ${point.section}` : ''}\n${text}`.slice(0, 8000))
        sql.run('INSERT INTO revision_points (id,revision_id,project_id,reviewer,editor,number,position,text,comment_id,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          id(), revisionId, projectId, reviewer.name, editor, number, position, text, thread.id, stamp, stamp)
      }
    }
  }

  function create(projectId, user, { title, versionId = null, journal = '', manuscript = '', letter = '', reviewers }) {
    if (versionId) requireValue(sql.get('SELECT 1 AS found FROM versions WHERE id=? AND project_id=?', versionId, projectId), '版本不存在 / version not found', 404)
    requireValue(reviewers.some(reviewer => reviewer.points.some(point => String(point.text ?? '').trim())), '没有可导入的意见 / no points to import')
    const revisionId = id()
    sql.transaction(() => {
      sql.run('INSERT INTO revisions (id,project_id,user_id,title,version_id,status,data,created,updated) VALUES (?,?,?,?,?,?,?,?,?)',
        revisionId, projectId, user.id, title, versionId, 'open', JSON.stringify({ journal, manuscript, letter }), now(), now())
      addPoints(projectId, user, revisionId, reviewers)
    })
    sql.event(projectId, user.id, 'revision.create', { revisionId, title })
    emit(projectId)
    return get(projectId, revisionId)
  }

  function update(projectId, revisionId, patch) {
    const found = row(projectId, revisionId)
    const data = parse(found.data)
    for (const key of ['journal', 'manuscript', 'opening', 'closing']) if (patch[key] !== undefined) data[key] = patch[key]
    if (patch.versionId) requireValue(sql.get('SELECT 1 AS found FROM versions WHERE id=? AND project_id=?', patch.versionId, projectId), '版本不存在 / version not found', 404)
    sql.run('UPDATE revisions SET title=?, version_id=?, status=?, data=?, updated=? WHERE id=?',
      patch.title ?? found.title, patch.versionId === undefined ? found.version_id : patch.versionId, patch.status ?? found.status, JSON.stringify(data), now(), revisionId)
    emit(projectId)
    return get(projectId, revisionId)
  }

  /** Remove a round. Threads nobody answered go with it; a thread with replies or proposals is a discussion and stays. */
  function remove(projectId, revisionId) {
    row(projectId, revisionId)
    const threads = sql.all('SELECT comment_id AS id FROM revision_points WHERE revision_id=? AND comment_id IS NOT NULL', revisionId)
    sql.transaction(() => {
      sql.run('DELETE FROM revisions WHERE id=?', revisionId)
      for (const thread of threads) {
        sql.run(`DELETE FROM comments WHERE id=? AND project_id=? AND NOT EXISTS (SELECT 1 FROM comments r WHERE r.parent_id=comments.id)
          AND NOT EXISTS (SELECT 1 FROM proposals p WHERE p.comment_id=comments.id)`, thread.id, projectId)
      }
    })
    emit(projectId)
    bus.emit(projectId, { type: 'comments' })
  }

  function point(projectId, pointId) {
    const found = sql.get('SELECT * FROM revision_points WHERE id=? AND project_id=?', pointId, projectId)
    requireValue(found, '意见不存在 / point not found', 404)
    return found
  }

  /** A point by what people call it: its id, or its label in a round ("R1.3"). */
  function findPoint(projectId, { revisionId, pointId, label }) {
    if (pointId) return point(projectId, pointId)
    const round = revisionId ? get(projectId, revisionId) : latest(projectId)
    const wanted = String(label ?? '').trim().toUpperCase()
    const found = round.reviewers.flatMap(reviewer => reviewer.points).find(item => item.label.toUpperCase() === wanted)
    requireValue(found, `没有这条意见 / no point ${label} in this round`, 404)
    return point(projectId, found.id)
  }

  function latest(projectId) {
    const found = sql.get("SELECT * FROM revisions WHERE project_id=? ORDER BY (status='open') DESC, created DESC LIMIT 1", projectId)
    requireValue(found, '还没有返修轮次 / no revision round yet', 404)
    return view(found)
  }

  function setPoint(projectId, user, pointId, { response, text }) {
    const found = point(projectId, pointId)
    if (response !== undefined) sql.run('UPDATE revision_points SET response=?, response_by=?, updated=? WHERE id=?', response, user.id, now(), pointId)
    if (text !== undefined) sql.run('UPDATE revision_points SET text=?, updated=? WHERE id=?', text, now(), pointId)
    sql.run('UPDATE revisions SET updated=? WHERE id=?', now(), found.revision_id)
    emit(projectId)
    return get(projectId, found.revision_id)
  }

  function removePoint(projectId, pointId) {
    const found = point(projectId, pointId)
    sql.transaction(() => {
      sql.run('DELETE FROM revision_points WHERE id=?', pointId)
      if (found.comment_id) {
        sql.run(`DELETE FROM comments WHERE id=? AND project_id=? AND NOT EXISTS (SELECT 1 FROM comments r WHERE r.parent_id=comments.id)
          AND NOT EXISTS (SELECT 1 FROM proposals p WHERE p.comment_id=comments.id)`, found.comment_id, projectId)
      }
    })
    emit(projectId)
    bus.emit(projectId, { type: 'comments' })
    return get(projectId, found.revision_id)
  }

  function addPoint(projectId, user, revisionId, { reviewer, editor = false, text }) {
    row(projectId, revisionId)
    const last = sql.get('SELECT COALESCE(MAX(position), 0) AS n FROM revision_points WHERE revision_id=?', revisionId).n
    sql.transaction(() => addPoints(projectId, user, revisionId, [{ name: reviewer, editor, points: [{ text }] }], last))
    emit(projectId)
    return get(projectId, revisionId)
  }

  /**
   * What changed in the paper since the round's submitted version, hunk by hunk, each with the points that already
   * quote it. Authors revise by hand too: this is where such a change is picked to be quoted under a point.
   */
  function changesSince(projectId, revisionId) {
    const found = row(projectId, revisionId)
    requireValue(found.version_id, '先选投稿版本 / pick the submitted version first', 409)
    const old = new Map(projects.versionFiles(projectId, found.version_id).map(file => [file.path, file]))
    const quoted = pointsOf(projectId, revisionId).flatMap(point => point.changes.map(change => ({ ...change, pointId: point.id })))
    const out = []
    for (const file of projects.currentFiles(projectId)) {
      if (file.type !== 'text' || !/\.(tex|bib|sty|cls|bbx|cbx|txt|md)$/i.test(file.path)) continue
      const before = old.get(file.path)
      if (before && before.hash === file.hash) continue
      const now = docs.text(file.id)
      const then = before?.type === 'text' ? projects.versionText(before.hash) : ''
      const prose = /\.(tex|ltx)$/i.test(file.path)
      for (const hunk of hunks(then, now, 0)) {
        // As a letter quotes it: whole sentences in a paper, the lines elsewhere.
        const passage = prose ? changedSentences(then, now, hunk) : { before: hunk.removed.join('\n'), after: hunk.added.join('\n') }
        const change = { path: file.path, location: headingBefore(now, hunk.newStart), line: hunk.newStart + 1, ...passage }
        out.push({ ...change, points: quoted.filter(one => one.path === change.path && one.before === change.before && one.after === change.after).map(one => one.pointId) })
        if (out.length >= 400) return out
      }
    }
    return out
  }

  /** Quote a change under a point: one the author made by hand, picked from changesSince. */
  function attachChange(projectId, user, pointId, { path, location = '', before = '', after = '' }) {
    const found = point(projectId, pointId)
    requireValue(before || after, '没有改动内容 / nothing changed in this entry')
    const same = sql.get('SELECT id FROM proposal_changes WHERE project_id=? AND (point_id=? OR (comment_id IS NOT NULL AND comment_id=?)) AND path=? AND before=? AND after=?', projectId, pointId, found.comment_id, path, before, after)
    if (!same) {
      sql.run('INSERT INTO proposal_changes (id,project_id,proposal_id,comment_id,point_id,path,location,before,after,user_id,created) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        id(), projectId, MANUAL, null, pointId, path, location.slice(0, 200), before, after, user.id, now())
    }
    emit(projectId)
    return get(projectId, found.revision_id)
  }

  /** Take a quoted change off a point (whether it was attached by hand or recorded when a proposal was accepted). */
  function detachChange(projectId, pointId, changeId) {
    const found = point(projectId, pointId)
    const result = sql.run('DELETE FROM proposal_changes WHERE id=? AND project_id=? AND (point_id=? OR (comment_id IS NOT NULL AND comment_id=?))', changeId, projectId, pointId, found.comment_id)
    requireValue(result.changes, '没有这条修改 / no such change on this point', 404)
    emit(projectId)
    return get(projectId, found.revision_id)
  }

  /** The response letter of a round, as LaTeX, Markdown or plain text. */
  function letter(projectId, revisionId, { format = 'tex', lang } = {}) {
    const round = get(projectId, revisionId)
    return responseLetter(round, { format, lang: lang ?? letterLanguage(round), ...manuscript(projectId) })
  }

  /**
   * What the manuscript's references and citations print as — label → number,
   * key → "He et al., 2022" — for the letter, which quotes passages holding
   * `\ref` and `\cite` but is a document of its own. Empty when the paper
   * cannot be read: the letter then names them by their keys.
   */
  function manuscript(projectId) {
    if (!projects || !docs) return {}
    try {
      const main = sql.get('SELECT main FROM projects WHERE id=?', projectId)?.main
      const texts = {}
      for (const file of projects.currentFiles(projectId)) if (file.type === 'text' && /\.(tex|ltx|bib|sty|cls)$/i.test(file.path)) texts[file.path] = docs.text(file.id)
      if (typeof texts[main] !== 'string') return {}
      // The numbers are those of the Visual page, whose parser is given a second here: a text made to be slow to read (it still
      // costs that parser the square of some shapes) leaves the letter naming references by their keys, as an unreadable one does.
      let labels = {}
      try { labels = Object.fromEntries(Object.entries(parseDocument(texts, main, { budgetMs: 1000 }).labels).filter(([, label]) => label?.number !== undefined && label.number !== null && label.number !== '').map(([key, label]) => [key, String(label.number)])) } catch { /* by their keys */ }
      const cites = {}
      for (const [path, text] of Object.entries(texts)) {
        if (!path.endsWith('.bib')) continue
        const entries = parseBib(text)
        for (const [key, entry] of entries instanceof Map ? entries : Object.entries(entries)) { const { names, year } = citeLabel(entry, key); cites[key] = year && year !== '?' ? `${names}, ${year}` : names }
      }
      return { labels, cites }
    } catch { return {} }
  }

  /** Keep the marked-up manuscript a member's desktop app compiled for this round. */
  function setMarked(projectId, user, revisionId, bytes, { pages = null, from = null, to = null, mode = '' } = {}) {
    const found = row(projectId, revisionId)
    requireValue(Buffer.isBuffer(bytes) && bytes.length >= 8 && bytes.subarray(0, 5).toString('latin1') === '%PDF-', '不是 PDF 文件 / not a PDF file')
    if (bytes.length > maxPdf) throw new HttpError(413, 'PDF 超过大小上限 / PDF too large')
    const data = parse(found.data)
    data.marked = { size: bytes.length, pages, from, to, mode, created: now(), by: user.name }
    sql.run('UPDATE revisions SET marked_hash=?, data=?, updated=? WHERE id=?', blobs.put(bytes), JSON.stringify(data), now(), revisionId)
    emit(projectId)
    return data.marked
  }

  function markedBytes(projectId, revisionId) {
    const found = row(projectId, revisionId)
    return found.marked_hash ? blobs.get(found.marked_hash) : null
  }

  return { list, get, latest, create, update, remove, findPoint, setPoint, addPoint, removePoint, changesSince, attachChange, detachChange, letter, setMarked, markedBytes }
}
