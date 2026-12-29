import { lineHunks, reviewParts } from '../shared/hunks.js'
import { changedRange, splitLines } from '../shared/paper-collab.js'
import { requireValue } from './model.mjs'

// 只保存改过的行。null 表示这一侧没有行，空字符串表示改动了一行空行。
export function hunkChanges(hunks) {
  return hunks.flatMap(reviewParts).map(({ oldStart, removed, added }) => ({
    line: oldStart + 1,
    removed: removed.length ? removed.join('\n') : null,
    added: added.length ? added.join('\n') : null,
  }))
}

export function textChanges(before, after) {
  if (before === after) return []
  if (!before || !after) return [{ line: 1, removed: before || null, added: after || null }]
  // 同一篇长文会逐块合并很多次。先排除共同首尾，避免每一步都对整篇做行对齐。
  const range = changedRange(before, after)
  if (!range) return []
  const { start, oldEnd, newEnd } = range
  const removed = splitLines(before).slice(start, oldEnd)
  const added = splitLines(after).slice(start, newEnd)
  if (!removed.length || !added.length || (removed.length === 1 && added.length === 1)) {
    return hunkChanges([{ oldStart: start, removed, added }])
  }
  return hunkChanges(lineHunks(removed.join('\n'), added.join('\n'), 0))
    .map(change => ({ ...change, line: change.line + start }))
}

export function activityList(sql, projectId, { versions = false } = {}) {
  // 旧版本没有活动编号，只能按保存时间找同一项目中已发生的最后一条活动。
  const savedVersions = versions ? sql.all(`SELECT v.id, v.label, v.auto, v.created, u.name AS author,
    COALESCE(v.history_seq, (SELECT seq FROM history WHERE project_id=v.project_id AND created<=v.created
      ORDER BY created DESC, seq DESC LIMIT 1)) AS activity
    FROM versions v LEFT JOIN users u ON u.id=v.author WHERE v.project_id=?
    ORDER BY v.created DESC, v.rowid DESC LIMIT 200`, projectId) : []
  const byActivity = Map.groupBy(savedVersions, version => version.activity)
  // 两个列表各有 200 条的上限。把较早版本对应的活动也带回来，不能挂到当前最老的一行。
  const rows = sql.all(`SELECT h.seq, h.action, h.detail, h.created, u.name AS actor, h.diff IS NOT NULL AS saved,
    CASE WHEN h.action LIKE 'file-proposal.%' THEN EXISTS (
      SELECT 1 FROM file_proposals f WHERE f.project_id=h.project_id AND f.id=json_extract(h.detail,'$.proposalId') AND f.type='text'
    ) END AS textOffer
    FROM history h LEFT JOIN users u ON u.id=h.actor WHERE h.project_id=? AND h.seq IN (
      SELECT seq FROM (SELECT seq FROM history WHERE project_id=? ORDER BY seq DESC LIMIT 200)
      UNION SELECT value FROM json_each(?)
    ) ORDER BY h.seq DESC`, projectId, projectId, JSON.stringify([...byActivity.keys()]))
  const events = rows.map(({ detail, saved, textOffer, ...event }) => {
    const data = JSON.parse(detail)
    const imported = event.action === 'bibliography.import' && data.keys?.length
    if (byActivity.has(event.seq)) event.versions = byActivity.get(event.seq)
    return { ...event, detail: data, expandable: Boolean(saved || textOffer || imported || event.action.startsWith('proposal.')) }
  })
  // 个别旧项目在开始记活动以前已经有存档，仍可单独预览和恢复。
  for (const version of byActivity.get(null) ?? []) {
    events.push({ seq: 'version-' + version.id, action: 'version.save', actor: version.author,
      created: version.created, detail: {}, expandable: false, versions: [version] })
  }
  return events
}

// 旧记录只从同项目、同提案的公开修改中回读。逐块接受时索引会重排，
// 按事件顺序对应，不能把整份建议或剩余的块当成某一次接受的内容。
function earlierDiff(sql, projectId, event, detail, projects) {
  const id = detail.proposalId
  if (!id) return null
  const offer = event.action.startsWith('file-proposal.')
  if (offer) {
    // 整文件提案不可改写，接受时已校验原文件的哈希。
    const original = sql.get(`SELECT diff FROM history WHERE project_id=? AND action='file-proposal.create'
      AND json_extract(detail,'$.proposalId')=?`, projectId, id)
    if (original?.diff) return { path: detail.path, changes: JSON.parse(original.diff) }
    // 早期的文件提案可能只记录了字节数。仅用同项目版本中哈希完全匹配的两端还原。
    const file = sql.get("SELECT path,hash,base_hash FROM file_proposals WHERE project_id=? AND id=? AND type='text'", projectId, id)
    if (file) {
      const saved = hash => {
        if (hash === null) return ''
        const row = sql.get(`SELECT f.hash,f.size,f.node_id AS nodeId FROM version_files f
          JOIN versions v ON v.id=f.version_id WHERE v.project_id=? AND f.hash=? AND f.type='text' LIMIT 1`, projectId, hash)
        return row && projects.versionText(row)
      }
      const before = saved(file.base_hash)
      const after = saved(file.hash)
      if (before != null && after != null) return { path: file.path, changes: textChanges(before, after) }
    }
  }
  const action = offer ? 'proposed' : {
    'proposal.create': 'proposed', 'proposal.accept': 'accepted', 'proposal.reject': 'rejected',
  }[event.action]
  if (!action) return null
  const decisions = sql.all(`SELECT seq, action, detail FROM history WHERE project_id=? AND action LIKE 'proposal.%'
    AND json_extract(detail,'$.proposalId')=? ORDER BY seq`, projectId, id)
    .map(row => ({ ...row, detail: JSON.parse(row.detail) }))
  const same = decisions.filter(row => row.action === event.action &&
    !(row.detail.conflicts && (row.detail.applied === 0 || row.detail.hunk !== 'all')))
  // 撤销会从 AI 使用统计中扣回采纳数，历史中的原接受事件仍对应当时的差异。
  const logs = sql.all(`SELECT path, detail FROM ai_use WHERE project_id=? AND target=? AND action IN (?,?) ORDER BY rowid`,
    projectId, id, action, action === 'accepted' ? 'undone' : action)
  const log = offer ? logs[0] : logs.length === same.length && logs[same.findIndex(row => row.seq === event.seq)]
  if (log?.detail) {
    const { changes, more } = JSON.parse(log.detail)
    if (changes?.length) return {
      path: log.path,
      changes: changes.map(({ removed, added }) => ({ removed: removed || null, added: added || null })),
      excerpt: Boolean(more || changes.some(c => c.added?.length > 4000 || c.removed?.length > 4000)),
    }
  }
  if (offer) return null
  if (action === 'accepted') {
    // 早期回复审稿意见时保留了接受前后的句子，只有一次接受才可明确归属。
    if (same.length !== 1 || same[0].seq !== event.seq) return null
    const quotes = sql.all(`SELECT path, before, after FROM proposal_changes
      WHERE project_id=? AND proposal_id=? AND point_id IS NULL ORDER BY rowid`, projectId, id)
    if (quotes.length) return { path: quotes[0].path, excerpt: true,
      changes: quotes.map(row => ({ removed: row.before || null, added: row.after || null })) }
    return null
  }
  // 仅在原建议仍完整、或整份拒绝后仍保留了该次拒绝的内容时读取工作副本。
  if (action === 'proposed' && decisions.some(row => row.action !== 'proposal.create' &&
      !(row.action === 'proposal.reject' && row.detail.hunk === 'all'))) return null
  if (action === 'rejected' && detail.hunk !== 'all') return null
  const proposal = sql.get(`SELECT p.base, p.proposed, f.path FROM proposals p JOIN files f ON f.id=p.file_id
    WHERE p.project_id=? AND p.id=?`, projectId, id)
  if (proposal && proposal.base !== proposal.proposed) return { path: proposal.path, changes: textChanges(proposal.base, proposal.proposed) }
  return null
}

export function activityDiff(sql, projectId, seq, projects) {
  const event = sql.get('SELECT seq, action, detail, diff FROM history WHERE project_id=? AND seq=?', projectId, seq)
  requireValue(event, '活动记录不存在 / activity not found', 404)
  const detail = JSON.parse(event.detail)
  const path = detail.path ?? detail.file
  if (event.diff) {
    const diff = JSON.parse(event.diff)
    // 提案可被逐块拒绝或与其他编辑交错，保留当时的改动行。直接写入则引用版本链。
    if (Array.isArray(diff)) return { path, changes: diff }
    const text = node => node === null ? '' : projects.versionText(sql.get(
      'SELECT id AS nodeId,hash,size FROM version_nodes WHERE id=? AND project_id=?', node, projectId))
    return { path, changes: textChanges(text(diff.fromNode), text(diff.toNode)) }
  }
  if (event.action === 'bibliography.import' && detail.keys?.length) {
    return { path, keysOnly: true, changes: [{ removed: null, added: detail.keys.join('\n') }] }
  }
  return earlierDiff(sql, projectId, event, detail, projects) ?? { path, changes: [], unavailable: true }
}
