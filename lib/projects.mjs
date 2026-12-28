import { archiveFiles } from './archive.mjs'
import { encodeText } from './collab.mjs'
import { checkFile, checkFileTree, contentHash, fileType, HttpError, id, maxFiles, maxProjectBytes, now, projectPath, requireValue } from './model.mjs'
import { findMainFile } from '../shared/paper-collab.js'

/**
 * Project and file operations shared by the HTTP routes, the agent tools
 * and the CLI. Text content always goes through the live DocManager so that
 * every write is visible to connected editors immediately.
 */
export function createProjects(sql, docs, bus, blobs) {
  const roleRank = { viewer: 1, editor: 2, owner: 3 }

  function access(projectId, user, need = 'viewer', token = null) {
    requireValue(user, '请先登录 / sign in required', 401)
    const project = sql.get('SELECT * FROM projects WHERE id=?', projectId)
    if (!project) throw new HttpError(404, '项目不存在 / project not found')
    if (token?.projectId && token.projectId !== projectId) throw new HttpError(403, '令牌不属于该项目 / token is scoped to another project')
    const role = sql.member(projectId, user.id)
    if (!role || roleRank[role] < roleRank[need]) throw new HttpError(role ? 403 : 404, role ? '权限不足 / insufficient role' : '项目不存在 / project not found')
    return { ...project, role }
  }

  function listFiles(projectId) {
    return sql.all('SELECT id, path, type, size, hash, updated FROM files WHERE project_id=? ORDER BY path', projectId)
  }

  /** The file list with hashes and sizes that describe the content right now (live edits included). */
  function currentFiles(projectId) {
    docs.flushProject(projectId)
    return listFiles(projectId)
  }

  function fileByPath(projectId, path) {
    return sql.get('SELECT id, path, type, size FROM files WHERE project_id=? AND path=?', projectId, path)
  }

  function readText(projectId, path) {
    const file = fileByPath(projectId, path)
    if (!file) throw new HttpError(404, `文件不存在 / no such file: ${path}`)
    if (file.type !== 'text') throw new HttpError(400, `不是文本文件 / not a text file: ${path}`)
    return { ...file, text: docs.text(file.id) }
  }

  /** Current contents of every file. Only for whole-project exports; everything else works on hashes. */
  function snapshotFiles(projectId) {
    return currentFiles(projectId).map(file => file.type === 'text'
      ? { id: file.id, path: file.path, type: 'text', text: docs.text(file.id) }
      : { id: file.id, path: file.path, type: file.type, data: blobs.get(file.hash) })
  }

  function projectBytes(projectId) {
    return sql.get('SELECT COALESCE(SUM(size),0) AS total, COUNT(*) AS count FROM files WHERE project_id=?', projectId)
  }

  /** `file` carries its content (`text` / `data`) or, for binaries already stored, a blob reference (`hash`, `size`). */
  function insertFile(projectId, file) {
    const fileId = id()
    let state = blobs.EMPTY
    let { hash, size } = file
    if (file.type === 'text') {
      const bytes = Buffer.from(file.text)
      state = encodeText(file.text)
      hash = contentHash(bytes)
      size = bytes.byteLength
    } else if (!hash) {
      hash = blobs.put(file.data)
      size = file.data.byteLength
    }
    sql.run('INSERT INTO files (id,project_id,path,type,state,size,updated,hash) VALUES (?,?,?,?,?,?,?,?)',
      fileId, projectId, file.path, file.type, state, size, now(), hash)
    return fileId
  }

  const byteSize = file => file.type === 'text' ? Buffer.byteLength(file.text) : file.size ?? file.data.byteLength

  function create(user, { name, files, main, engine = 'pdflatex' }) {
    checkFileTree(files)
    const total = files.reduce((sum, file) => sum + byteSize(file), 0)
    requireValue(total <= maxProjectBytes, '项目超过大小上限 / project too large', 413)
    requireValue(files.length <= maxFiles, '文件数量超过上限 / too many files', 413)
    const mainFile = main ?? findMainFile(files.map(file => file.path), Object.fromEntries(files.filter(file => file.type === 'text').map(file => [file.path, file.text]))) ?? 'main.tex'
    const projectId = id()
    const stamp = now()
    sql.transaction(() => {
      sql.run('INSERT INTO projects (id,name,owner,main,engine,created,updated) VALUES (?,?,?,?,?,?,?)',
        projectId, name, user.id, mainFile, engine, stamp, stamp)
      sql.run('INSERT INTO members (project_id,user_id,role) VALUES (?,?,?)', projectId, user.id, 'owner')
      for (const file of files) insertFile(projectId, file)
      sql.event(projectId, user.id, 'project.create', { name })
    })
    return projectId
  }

  function pinText(projectId, fileId) {
    const file = sql.get('SELECT id,type,hash,size FROM files WHERE id=? AND project_id=?', fileId, projectId)
    requireValue(file?.type === 'text', '文件不存在 / file not found', 404)
    return blobs.versions.pin(projectId, file, docs)
  }

  // 完整的文件写入可以直接记录两端的节点，查看活动时再按行比较。
  function editText(projectId, user, fileId, next, action, detail) {
    docs.settleFile(fileId)
    if (docs.text(fileId) === next) return sql.event(projectId, user.id, action, detail)
    sql.transaction(() => {
      const fromNode = pinText(projectId, fileId)
      docs.replace(fileId, next, user.id)
      docs.settleFile(fileId)
      sql.event(projectId, user.id, action, detail, { fromNode, toNode: pinText(projectId, fileId) })
    })
  }

  function replaceBinary(fileId, bytes) {
    sql.transaction(() => {
      const old = sql.get('SELECT hash FROM files WHERE id=?', fileId)
      blobs.versions.rebase(fileId, () => Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes))
      sql.run('UPDATE files SET hash=?, size=?, updated=? WHERE id=?', blobs.put(bytes), bytes.byteLength, now(), fileId)
      blobs.release(old.hash)
    })
  }

  function removeFile(fileId) {
    sql.transaction(() => {
      const old = sql.get('SELECT type,hash FROM files WHERE id=?', fileId)
      blobs.versions.rebase(fileId, null)
      docs.close(fileId)
      sql.run('DELETE FROM files WHERE id=?', fileId)
      if (old.type !== 'text') blobs.release(old.hash)
    })
  }

  function addFile(projectId, user, path, data) {
    const file = checkFile(path, data)
    const usage = projectBytes(projectId)
    requireValue(usage.count < maxFiles, '文件数量超过上限 / too many files', 413)
    requireValue(usage.total + data.byteLength <= maxProjectBytes, '项目超过大小上限 / project too large', 413)
    const existing = fileByPath(projectId, path)
    if (existing) {
      requireValue(existing.type === file.type, '已有同名但类型不同的文件 / a file of another type has this name', 409)
      if (file.type === 'text') editText(projectId, user, existing.id, file.text, 'file.update', { path })
      else {
        replaceBinary(existing.id, file.data)
        sql.event(projectId, user.id, 'file.update', { path })
      }
      bus.emit(projectId, { type: 'files' })
      return existing.id
    }
    const others = listFiles(projectId)
    checkFileTree([...others, { path }])
    const fileId = sql.transaction(() => {
      const created = insertFile(projectId, file)
      sql.event(projectId, user.id, 'file.create', { path }, file.text ? { fromNode: null, toNode: pinText(projectId, created) } : null)
      return created
    })
    bus.emit(projectId, { type: 'files' })
    return fileId
  }

  function renameFile(projectId, user, fileId, path) {
    projectPath(path)
    const file = sql.get('SELECT path, type FROM files WHERE id=? AND project_id=?', fileId, projectId)
    requireValue(file, '文件不存在 / file not found', 404)
    const nextType = fileType(path)
    requireValue(nextType && (file.type === 'text') === (nextType === 'text'), '新文件名的类型与原文件不一致 / the new name changes the file type')
    const others = listFiles(projectId).filter(other => other.id !== fileId)
    checkFileTree([...others, { path }])
    sql.run('UPDATE files SET path=?, updated=? WHERE id=?', path, now(), fileId)
    const project = sql.get('SELECT main FROM projects WHERE id=?', projectId)
    if (project.main === file.path) sql.run('UPDATE projects SET main=? WHERE id=?', path, projectId)
    sql.event(projectId, user.id, 'file.rename', { from: file.path, to: path })
    bus.emit(projectId, { type: 'files' })
  }

  function deleteFile(projectId, user, fileId) {
    const file = sql.get('SELECT path, type FROM files WHERE id=? AND project_id=?', fileId, projectId)
    requireValue(file, '文件不存在 / file not found', 404)
    if (file.type === 'text') docs.settleFile(fileId)
    sql.transaction(() => {
      const diff = file.type === 'text' && docs.text(fileId) ? { fromNode: pinText(projectId, fileId), toNode: null } : null
      removeFile(fileId)
      sql.event(projectId, user.id, 'file.delete', { path: file.path }, diff)
    })
    bus.emit(projectId, { type: 'files' })
  }

  // 先落盘未保存的协同更新。即使保存事务回滚，也不会丢失已经写入日志的编辑。
  function saveVersion(projectId, user, label, auto = false) {
    const versionId = id()
    docs.flushProject(projectId)
    sql.transaction(() => {
      // 在保存事务中记录此前最后一条活动。同一毫秒内的后续操作也不会改变归属。
      sql.run(`INSERT INTO versions (id,project_id,label,author,archive,auto,created,history_seq)
        VALUES (?,?,?,?,?,?,?,(SELECT MAX(seq) FROM history WHERE project_id=?))`,
        versionId, projectId, label, user?.id ?? null, blobs.EMPTY, auto ? 1 : 0, now(), projectId)
      blobs.versions.save(projectId, versionId, listFiles(projectId), docs)
      // Keep automatic snapshots bounded; named versions are kept forever.
      const stale = sql.all('SELECT id FROM versions WHERE project_id=? AND auto=1 ORDER BY created DESC, rowid DESC LIMIT -1 OFFSET 50', projectId)
      for (const row of stale) blobs.versions.drop(projectId, row.id)
    })
    bus.emit(projectId, { type: 'versions' })
    return versionId
  }

  /** The manifest of a version: path, type, hash, size per file. */
  function versionFiles(projectId, versionId) {
    requireValue(sql.get('SELECT 1 AS found FROM versions WHERE id=? AND project_id=?', versionId, projectId), '版本不存在 / version not found', 404)
    return sql.all('SELECT path,type,hash,size,node_id AS nodeId FROM version_files WHERE version_id=? ORDER BY path', versionId)
  }

  const versionBytes = blobs.versions.read
  function versionText(file) {
    // 兼容按内容哈希读取的调用。预览、比较和恢复都直接使用清单中的节点。
    if (typeof file === 'string') file = sql.get('SELECT hash,size,node_id AS nodeId FROM version_files WHERE hash=? LIMIT 1', file)
    requireValue(file, '文件内容不存在 / file content is gone', 404)
    return versionBytes(file).toString('utf8')
  }

  /** Restore a version: snapshot the present first, then bring every file back to the stored state. */
  function restoreVersion(projectId, user, versionId) {
    // 先完整校验目标。恢复前备份可能恰好让最早的自动保存超出保留上限。
    const target = versionFiles(projectId, versionId).map(file => ({ ...file, bytes: versionBytes(file) }))
    saveVersion(projectId, user, '恢复前自动保存 / before restore', true)
    const current = new Map(listFiles(projectId).map(file => [file.path, file]))
    sql.transaction(() => {
      for (const file of target) {
        const existing = current.get(file.path)
        if (existing && (existing.type === 'text') === (file.type === 'text')) {
          if (existing.hash !== file.hash) {
            if (file.type === 'text') docs.replace(existing.id, file.bytes.toString('utf8'), user.id)
            else replaceBinary(existing.id, file.bytes)
          }
          current.delete(file.path)
        } else {
          if (existing) { removeFile(existing.id); current.delete(file.path) }
          insertFile(projectId, file.type === 'text' ? { ...file, text: file.bytes.toString('utf8') } : { ...file, hash: blobs.put(file.bytes) })
        }
      }
      for (const leftover of current.values()) removeFile(leftover.id)
      docs.flushProject(projectId, { compact: true })
      sql.event(projectId, user.id, 'version.restore', { versionId })
    })
    bus.emit(projectId, { type: 'files' })
    bus.emit(projectId, { type: 'reload' })
  }

  /** If the main file is not a root document (no \\documentclass), switch to one that is. */
  function healMain(projectId) {
    const project = sql.get('SELECT main FROM projects WHERE id=?', projectId)
    const isRoot = text => /^[^%\n]*\\documentclass/m.test(text ?? '')
    const texFiles = listFiles(projectId).filter(file => file.type === 'text' && file.path.endsWith('.tex'))
    const main = texFiles.find(file => file.path === project.main)
    // The usual case reads one file; the others are only scanned when the main file is not a root document.
    if (main && isRoot(docs.text(main.id))) return project.main
    const texts = Object.fromEntries(texFiles.map(file => [file.path, docs.text(file.id)]))
    const better = findMainFile(Object.keys(texts), texts)
    if (better && better !== project.main && isRoot(texts[better])) {
      sql.run('UPDATE projects SET main=? WHERE id=?', better, projectId)
      bus.emit(projectId, { type: 'project' })
      return better
    }
    return project.main
  }

  function exportZip(projectId) {
    return archiveFiles(snapshotFiles(projectId))
  }

  return {
    access, listFiles, currentFiles, fileByPath, readText, snapshotFiles, versionText, create, addFile, editText, renameFile, deleteFile,
    saveVersion, versionFiles, versionBytes, dropVersion: blobs.versions.drop, restoreVersion, exportZip, healMain, roleRank,
  }
}
