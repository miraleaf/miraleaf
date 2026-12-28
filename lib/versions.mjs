import { applyReverse, intact, reverseDelta } from './reverse-delta.mjs'

const empty = Buffer.alloc(0)

// 保存时固定协同日志的末尾。之后的输入不会改变该基准，也无需为保存重写文档。
export function versionTextBase(sql, fileId, seq, decodeText) {
  const state = sql.get('SELECT state FROM files WHERE id=?', fileId)
  intact(state)
  const updates = seq == null ? [] : sql.all('SELECT data FROM file_updates WHERE file_id=? AND seq<=? ORDER BY seq', fileId, seq)
  return Buffer.from(decodeText(state.state, updates))
}

// 丢弃旧基准之前先校验新补丁能够逐字节还原原件。任一环出错时让外层事务回滚。
function checkedDelta(base, bytes, node) {
  const delta = reverseDelta(base, bytes)
  applyReverse(base, { ...node, delta })
  return delta
}

// 与替换 files.state、更新二进制哈希或删除文件在同一事务内执行。
// 只更新紧邻当前内容的一个补丁。普通协同输入追加日志时基准没有变。
export function rebaseVersion(sql, fileId, before, after) {
  const head = sql.get('SELECT id,hash,size,delta,log_seq FROM version_nodes WHERE file_id=?', fileId)
  if (!head) return
  const saved = applyReverse(before(head.log_seq), head)
  const delta = checkedDelta(after ? after() : empty, saved, head)
  sql.run('UPDATE version_nodes SET file_id=?,delta=?,log_seq=NULL WHERE id=?', after ? fileId : null, delta, head.id)
}

export function createVersionStore(sql, getBlob, decodeText) {
  function current(fileId, seq) {
    if (!fileId) return empty
    const file = sql.get('SELECT type,hash FROM files WHERE id=?', fileId)
    intact(file)
    // 协同日志合并前，files.hash 可能已经描述更新的内容。这里始终读补丁实际依赖的基准。
    const bytes = file.type === 'text' ? versionTextBase(sql, fileId, seq, decodeText) : getBlob(file.hash)
    intact(bytes)
    return bytes
  }

  // 只收集节点编号，回退时每次读一个补丁，长历史也无需递归或保留所有中间文件。
  function read(file) {
    const chain = new Set()
    let id = file.nodeId
    let bytes
    while (id != null) {
      intact(!chain.has(id))
      chain.add(id)
      const node = sql.get('SELECT file_id,newer,log_seq FROM version_nodes WHERE id=?', id)
      intact(node)
      id = node.newer
      if (id == null) bytes = current(node.file_id, node.log_seq)
    }
    for (const key of [...chain].reverse()) {
      const node = sql.get('SELECT hash,size,delta FROM version_nodes WHERE id=?', key)
      if (key === file.nodeId) intact(node.hash === file.hash && node.size === file.size)
      bytes = applyReverse(bytes, node)
    }
    intact(bytes)
    return bytes
  }

  // 活动和版本共用同一条链。一次操作后再保存，只会增加清单引用。
  function pin(projectId, file, docs) {
    const head = sql.get('SELECT id,hash,delta IS NOT NULL AS patched FROM version_nodes WHERE file_id=?', file.id)
    let nodeId = head?.id
    if (head?.hash === file.hash && !head.patched) return nodeId
    const seq = file.type === 'text' ? sql.get('SELECT MAX(seq) AS seq FROM file_updates WHERE file_id=?', file.id).seq : null
    if (head?.hash !== file.hash) {
      nodeId = sql.run('INSERT INTO version_nodes (project_id,hash,size) VALUES (?,?,?)', projectId, file.hash, file.size).lastInsertRowid
      if (head) {
        // 有未合并的输入时，将旧节点的基准移到本次保存的位置。
        if (seq != null) rebase(file.id, () => Buffer.from(docs.text(file.id)))
        else intact(head.patched)
        sql.run('UPDATE version_nodes SET file_id=NULL,newer=? WHERE id=?', nodeId, head.id)
      }
    }
    sql.run('UPDATE version_nodes SET file_id=?,log_seq=?,delta=NULL WHERE id=?', file.id, seq, nodeId)
    return nodeId
  }

  function save(projectId, versionId, files, docs) {
    for (const file of files) {
      const nodeId = pin(projectId, file, docs)
      sql.run('INSERT INTO version_files (version_id,path,type,hash,size,node_id) VALUES (?,?,?,?,?,?)',
        versionId, file.path, file.type, file.hash, file.size, nodeId)
    }
  }

  // 清理自动保存或替换 AI 检查点时，跨过已无引用的节点，直接连接两边。
  function drop(projectId, versionId) {
    sql.transaction(() => {
      const files = sql.all('SELECT node_id FROM version_files WHERE version_id=?', versionId)
      if (!sql.run('DELETE FROM versions WHERE id=? AND project_id=?', versionId, projectId).changes) return
      for (const { node_id: id } of files) {
        if (sql.get('SELECT 1 FROM version_files WHERE node_id=?', id)) continue
        if (sql.get("SELECT 1 FROM history WHERE json_extract(diff,'$.fromNode')=? LIMIT 1", id) ||
          sql.get("SELECT 1 FROM history WHERE json_extract(diff,'$.toNode')=? LIMIT 1", id)) continue
        const older = sql.get('SELECT * FROM version_nodes WHERE newer=?', id)
        if (older) {
          const node = sql.get('SELECT * FROM version_nodes WHERE id=?', id)
          const base = node.newer == null ? current(node.file_id, node.log_seq)
            : read(sql.get('SELECT id AS nodeId,hash,size FROM version_nodes WHERE id=?', node.newer))
          const delta = checkedDelta(base, applyReverse(applyReverse(base, node), older), older)
          sql.run('UPDATE version_nodes SET newer=NULL,file_id=NULL,log_seq=NULL WHERE id=?', id)
          sql.run('UPDATE version_nodes SET newer=?,file_id=?,log_seq=?,delta=? WHERE id=?', node.newer, node.file_id, node.log_seq, delta, older.id)
        }
        sql.run('DELETE FROM version_nodes WHERE id=?', id)
      }
    })
  }

  // 旧清单没有稳定文件编号。按项目从新到旧、按路径匹配，路径断开时从空文件逆向补回。
  function migrate() {
    const pending = sql.all(`SELECT DISTINCT v.project_id FROM version_files f JOIN versions v ON v.id=f.version_id
      WHERE f.node_id IS NULL`)
    for (const { project_id: projectId } of pending) sql.transaction(() => {
      let next = new Map(sql.all('SELECT id,path FROM files WHERE project_id=?', projectId).map(f => [f.path, { fileId: f.id }]))
      const versions = sql.all('SELECT id FROM versions WHERE project_id=? ORDER BY created DESC,rowid DESC', projectId)
      for (const version of versions) {
        const previous = new Map()
        for (const file of sql.all('SELECT path,hash,size FROM version_files WHERE version_id=?', version.id)) {
          const base = next.get(file.path)
          let nodeId = base?.nodeId
          if (base?.hash !== file.hash) {
            const bytes = getBlob(file.hash)
            const newer = base?.nodeId ? getBlob(base.hash) : current(base?.fileId)
            intact(bytes && newer)
            const delta = checkedDelta(newer, bytes, file)
            nodeId = sql.run('INSERT INTO version_nodes (project_id,file_id,newer,hash,size,delta) VALUES (?,?,?,?,?,?)',
              projectId, base?.fileId ?? null, base?.nodeId ?? null, file.hash, file.size, delta).lastInsertRowid
          }
          sql.run('UPDATE version_files SET node_id=? WHERE version_id=? AND path=?', nodeId, version.id, file.path)
          previous.set(file.path, { hash: file.hash, nodeId })
        }
        next = previous
      }
    })
  }

  const rebase = (fileId, after) => rebaseVersion(sql, fileId, seq => current(fileId, seq), after)
  return { read, pin, save, drop, migrate, rebase }
}
