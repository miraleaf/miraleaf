import { id, now, requireValue } from './model.mjs'
import { acting, agentJson, agentLabel, builtinAgent, parseAgent, purposeOf } from './agent/identity.mjs'
import { createAiUse } from './aiuse.mjs'

/** Review comments anchored with Yjs relative positions, with flat reply threads. */
export function createComments(sql, docs, bus) {
  const aiUse = createAiUse(sql)
  /** An agent's comment is filed under the agent acting (lib/agent/identity.mjs) in the AI-use record. */
  function byAgentNow(projectId, user, commentId) {
    const agent = acting()?.agent ?? builtinAgent()
    sql.run('UPDATE comments SET agent=? WHERE id=?', agentJson(agent), commentId)
    aiUse.log(projectId, user.id, agent, 'commented', { target: commentId, purpose: purposeOf(acting()?.tool ?? 'add_comment') })
  }
  function list(projectId) {
    const rows = sql.all(`SELECT c.id, c.file_id AS fileId, c.parent_id AS parentId, c.author, u.name AS authorName, c.by_agent AS byAgent,
        c.anchor, c.quote, c.content, c.resolved, c.created, f.path, c.agent
      FROM comments c JOIN users u ON u.id=c.author LEFT JOIN files f ON f.id=c.file_id
      WHERE c.project_id=? ORDER BY c.created`, projectId)
    const threads = new Map()
    for (const row of rows) {
      const item = { ...row, byAgent: Boolean(row.byAgent), resolved: Boolean(row.resolved), anchor: undefined, agent: undefined, ...(row.byAgent ? { agentLabel: agentLabel(parseAgent(row.agent)) } : {}) }
      if (row.parentId) threads.get(row.parentId)?.replies.push(item)
      else {
        const position = row.fileId ? docs.resolve(row.fileId, row.anchor) : null
        threads.set(row.id, { ...item, replies: [], proposals: [], start: position?.start ?? null, end: position?.end ?? null, line: position?.line ?? null, current: position?.current ?? null })
      }
    }
    const answers = sql.all(`SELECT p.id, p.comment_id AS commentId, p.status, p.applied, f.path FROM proposals p JOIN files f ON f.id=p.file_id
      WHERE p.project_id=? AND p.comment_id IS NOT NULL ORDER BY p.created`, projectId)
    for (const { commentId, ...proposal } of answers) threads.get(commentId)?.proposals.push(proposal)
    return [...threads.values()]
  }

  function get(projectId, commentId) {
    return list(projectId).find(comment => comment.id === commentId) ?? null
  }

  function add(projectId, user, { fileId, start: from, end: to, quote, content, byAgent = false }) {
    let start = from
    let end = to
    const file = sql.get('SELECT id, type FROM files WHERE id=? AND project_id=?', fileId, projectId)
    requireValue(file?.type === 'text', '评论只能锚定在文本文件 / comments anchor in text files', 400)
    // The Visual view sends offsets of the text it last read: if the file moved on, anchor on the nearest copy of the quote.
    const text = docs.text(fileId)
    if (quote && quote.length < 4000 && text.slice(start, end) !== quote) {
      let best = -1
      for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) if (best < 0 || Math.abs(at - start) < Math.abs(best - start)) best = at
      if (best >= 0) { start = best; end = best + quote.length }
    }
    const commentId = id()
    sql.run('INSERT INTO comments (id,project_id,file_id,author,by_agent,anchor,quote,content,created) VALUES (?,?,?,?,?,?,?,?,?)',
      commentId, projectId, fileId, user.id, byAgent ? 1 : 0, docs.anchor(fileId, start, end), quote.slice(0, 4000), content, now())
    if (byAgent) byAgentNow(projectId, user, commentId)
    sql.event(projectId, user.id, 'comment.add', { commentId })
    bus.emit(projectId, { type: 'comments' })
    return { id: commentId }
  }

  /** A thread about the paper as a whole, anchored nowhere: a reviewer's point brought in from a decision letter (lib/revisions.mjs). */
  function addGeneral(projectId, user, content) {
    const commentId = id()
    sql.run('INSERT INTO comments (id,project_id,author,by_agent,quote,content,created) VALUES (?,?,?,0,?,?,?)', commentId, projectId, user.id, '', content, now())
    sql.event(projectId, user.id, 'comment.add', { commentId })
    bus.emit(projectId, { type: 'comments' })
    return { id: commentId }
  }

  function reply(projectId, user, parentId, content, byAgent = false) {
    const parent = sql.get('SELECT id FROM comments WHERE id=? AND project_id=? AND parent_id IS NULL', parentId, projectId)
    requireValue(parent, '评论不存在 / comment not found', 404)
    const replyId = id()
    sql.run('INSERT INTO comments (id,project_id,parent_id,author,by_agent,content,created) VALUES (?,?,?,?,?,?,?)',
      replyId, projectId, parentId, user.id, byAgent ? 1 : 0, content, now())
    if (byAgent) byAgentNow(projectId, user, replyId)
    bus.emit(projectId, { type: 'comments' })
    return { id: replyId }
  }

  /** Whoever may edit the paper settles a thread, or reopens it; a reader only a thread of their own (an agent acts as its person). */
  const maySettle = (projectId, user, author) => ['editor', 'owner'].includes(sql.member(projectId, user.id)) || author === user.id

  function setResolved(projectId, user, commentId, resolved) {
    const row = sql.get('SELECT author FROM comments WHERE id=? AND project_id=?', commentId, projectId)
    requireValue(row, '评论不存在 / comment not found', 404)
    requireValue(maySettle(projectId, user, row.author), '只有可编辑的成员或评论作者可以解决或重新打开 / only editors and the thread\'s author can resolve or reopen it', 403)
    sql.run('UPDATE comments SET resolved=? WHERE id=? AND project_id=?', resolved ? 1 : 0, commentId, projectId)
    bus.emit(projectId, { type: 'comments' })
  }

  function remove(projectId, user, commentId, isOwner) {
    const row = sql.get('SELECT author FROM comments WHERE id=? AND project_id=?', commentId, projectId)
    requireValue(row, '评论不存在 / comment not found', 404)
    requireValue(row.author === user.id || isOwner, '只能删除自己的评论 / only the author or owner can delete', 403)
    sql.run('DELETE FROM comments WHERE id=?', commentId)
    bus.emit(projectId, { type: 'comments' })
  }

  return { list, get, add, addGeneral, reply, setResolved, remove }
}
