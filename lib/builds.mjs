import { firstError, sameFirstError } from '../shared/build-advice.js'
import { contentHash, HttpError, id, maxPdf, now, requireValue } from './model.mjs'

/**
 * The server does not run LaTeX. Every user compiles on their own machine
 * with the Miraleaf desktop app, which reports a small summary here (status,
 * issues, page count, the tail of the log) so the agent can see compile
 * errors and so the build status survives a reload.
 *
 * Build reports are per user. The PDF itself can be shared: unless the
 * project turns it off, the desktop app uploads the PDF it just built and
 * the project keeps the latest one as a preview for members who open the
 * project in a plain browser. The desktop app always shows its own build.
 */
export function createBuilds(sql, projects, bus, blobs) {
  const waiting = new Map() // requestId -> pending build
  const active = new Map() // project/user -> promise
  const fresh = new Map() // projectId -> is the shared PDF still believed to match the source?

  /** What a PDF was built from: main file, engine and the content hash of every file. */
  function fingerprint(projectId) {
    const project = sql.get('SELECT main, engine FROM projects WHERE id=?', projectId)
    return contentHash(JSON.stringify([project.main, project.engine, projects.currentFiles(projectId).map(file => [file.path, file.hash])]))
  }

  const sharing = projectId => Boolean(sql.get('SELECT share_pdf AS on_ FROM projects WHERE id=?', projectId)?.on_)

  /** The shared PDF of a project, or null. `stale` means the source changed since it was built. */
  function sharedPdf(projectId, current = fingerprint(projectId)) {
    const row = sql.get(`SELECT s.hash, s.size, s.original_size AS originalSize, s.pages, s.fingerprint, s.created, s.user_id AS userId, u.name AS userName
      FROM shared_pdfs s LEFT JOIN users u ON u.id=s.user_id WHERE s.project_id=?`, projectId)
    if (!row) return null
    // `originalSize` is set when the desktop app uploaded a compressed copy (see desktop/compiler.mjs).
    return { hash: row.hash, size: row.size, originalSize: row.originalSize, pages: row.pages, created: row.created, by: row.userId ? { id: row.userId, name: row.userName } : null, stale: row.fingerprint !== current }
  }

  /** Keep `bytes` as the project's shared PDF. `built` is the fingerprint of the source it was compiled from. */
  function sharePdf(projectId, user, bytes, { fingerprint: built, pages = null, original = null }) {
    requireValue(sharing(projectId), '该项目未开启 PDF 共享 / PDF sharing is off for this project', 409)
    requireValue(Buffer.isBuffer(bytes) && bytes.length >= 8 && bytes.subarray(0, 5).toString('latin1') === '%PDF-', '不是 PDF 文件 / not a PDF file')
    if (bytes.length > maxPdf) throw new HttpError(413, 'PDF 超过大小上限 / PDF too large')
    sql.run(`INSERT INTO shared_pdfs (project_id,hash,size,original_size,pages,fingerprint,user_id,created) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(project_id) DO UPDATE SET hash=excluded.hash, size=excluded.size, original_size=excluded.original_size, pages=excluded.pages,
        fingerprint=excluded.fingerprint, user_id=excluded.user_id, created=excluded.created`,
    projectId, blobs.put(bytes), bytes.length, original > bytes.length ? original : null, pages, built, user.id, now())
    const pdf = sharedPdf(projectId)
    fresh.set(projectId, !pdf.stale)
    bus.emit(projectId, { type: 'pdf', pdf })
    return pdf
  }

  function pdfBytes(projectId) {
    const row = sql.get('SELECT hash FROM shared_pdfs WHERE project_id=?', projectId)
    return row ? { hash: row.hash, data: blobs.get(row.hash) } : null
  }

  function setSharing(projectId, on) {
    sql.run('UPDATE projects SET share_pdf=? WHERE id=?', on ? 1 : 0, projectId)
    if (on) return
    sql.run('DELETE FROM shared_pdfs WHERE project_id=?', projectId)
    fresh.delete(projectId)
    bus.emit(projectId, { type: 'pdf', pdf: null })
  }

  /** A file of the project was edited: tell members once that the shared PDF is behind the source. */
  function noteEdit(projectId) {
    let state = fresh.get(projectId)
    if (state === undefined) state = Boolean(sql.get('SELECT 1 AS found FROM shared_pdfs WHERE project_id=?', projectId))
    fresh.set(projectId, false)
    if (!state) return
    const pdf = sharedPdf(projectId)
    if (pdf) bus.emit(projectId, { type: 'pdf', pdf: { ...pdf, stale: true } })
  }

  /**
   * Content hash (SHA-256) of every file, so the desktop app only downloads
   * what changed since its last compile. Hashes are maintained as files
   * change, so this reads metadata only, whatever the size of the project.
   */
  function manifest(projectId) {
    const main = projects.healMain(projectId)
    const { engine } = sql.get('SELECT engine FROM projects WHERE id=?', projectId)
    const files = projects.currentFiles(projectId).map(({ id, path, type, size, hash }) => ({ id, path, type, size, hash }))
    const current = fingerprint(projectId)
    // `pdfCurrent`: a member already shared a PDF of exactly this source, so there is no need to upload another.
    return { main, engine, files, fingerprint: current, sharePdf: sharing(projectId), pdfCurrent: sharedPdf(projectId, current)?.stale === false }
  }

  function record(projectId, user, report) {
    const buildId = id()
    const created = now()
    sql.transaction(() => {
      sql.run('INSERT INTO builds (id,project_id,user_id,status,created,duration_ms,pages,log,issues,fingerprint) VALUES (?,?,?,?,?,?,?,?,?,?)',
        buildId, projectId, user.id, report.status, created, Math.round(report.durationMs), report.pages ?? null,
        (report.log ?? '').slice(-400_000), JSON.stringify(report.issues ?? []), report.fingerprint ?? null)
      sql.onBuildReport?.(user.id, report.status, report.pages, report.durationMs)
    })
    const old = sql.all('SELECT id FROM builds WHERE project_id=? AND user_id=? ORDER BY created DESC, rowid DESC LIMIT -1 OFFSET 20', projectId, user.id)
    for (const row of old) sql.run('DELETE FROM builds WHERE id=?', row.id)
    const summary = { id: buildId, status: report.status, durationMs: Math.round(report.durationMs), pages: report.pages ?? null, issues: report.issues ?? [], created, fingerprint: report.fingerprint ?? null }
    withStreak(projectId, user.id, summary)
    sql.experienceBuild?.(user.id, projectId, summary)
    bus.emitTo(projectId, user.id, { type: 'compile.done', build: summary })
    const pending = report.requestId && waiting.get(report.requestId)
    if (pending?.projectId === projectId && pending.userId === user.id) pending.finish(summary)
    return summary
  }

  // 仅比较本人的本项目最近 20 次报告。成功或错误位置变化后重新计数。
  function withStreak(projectId, userId, summary) {
    if (!firstError(summary)) return summary
    summary.streak = 1
    for (const row of sql.all('SELECT status, issues FROM builds WHERE project_id=? AND user_id=? ORDER BY created DESC, rowid DESC LIMIT 19 OFFSET 1', projectId, userId)) {
      if (row.status === 'success' || !sameFirstError(summary, { issues: JSON.parse(row.issues || '[]') })) break
      summary.streak++
    }
    return summary
  }

  function latest(projectId, userId) {
    const row = sql.get('SELECT id, status, created, duration_ms AS durationMs, pages, issues, fingerprint FROM builds WHERE project_id=? AND user_id=? ORDER BY created DESC, rowid DESC LIMIT 1', projectId, userId)
    return row ? withStreak(projectId, userId, { ...row, issues: JSON.parse(row.issues || '[]') }) : null
  }

  function log(projectId, userId, buildId) {
    return sql.get('SELECT log FROM builds WHERE project_id=? AND user_id=? AND id=?', projectId, userId, buildId)?.log ?? null
  }

  /**
   * Ask the user's desktop app (if one has the project open) to compile and
   * wait for its report. Used by the agent's compile tool. Resolves to null
   * when no desktop app answers in time.
   */
  function request(projectId, user, timeoutMs = 120_000) {
    const key = `${projectId}/${user.id}`
    if (active.has(key)) return active.get(key)
    const requestId = id()
    const result = new Promise(resolve => {
      const timer = setTimeout(() => finish(null), timeoutMs)
      function finish(report) {
        clearTimeout(timer)
        waiting.delete(requestId)
        active.delete(key)
        resolve(report)
      }
      waiting.set(requestId, { projectId, userId: user.id, finish })
    })
    active.set(key, result)
    bus.emitTo(projectId, user.id, { type: 'compile.request', requestId })
    return result
  }

  function close() {
    for (const { finish } of waiting.values()) finish(null)
  }

  return { manifest, record, latest, log, request, desktopOnline: (projectId, userId) => bus.desktopOnline?.(projectId, userId) ?? true, close, fingerprint, sharing, sharedPdf, sharePdf, pdfBytes, setSharing, noteEdit }
}
