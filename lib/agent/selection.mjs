import { HttpError } from '../model.mjs'

// 只给准确、完整、无待审修改的选区提供快捷路径。协作者的提案和整文件提案都算在内。
export function captureSelection(services, projectId, selection) {
  if (!selection?.text?.trim() || selection.text.length > 6000) return null
  const { projects, docs, sql } = services
  const file = projects.fileByPath(projectId, selection.file)
  if (file?.type !== 'text') return null
  const source = docs.text(file.id)
  const start = source.indexOf(selection.text)
  if (start < 0 || source.indexOf(selection.text, start + 1) >= 0) return null
  const from = source.slice(0, start).split('\n').length
  if (from !== selection.fromLine || from + selection.text.split('\n').length - 1 !== selection.toLine) return null
  if (sql.get("SELECT 1 FROM proposals WHERE project_id=? AND file_id=? AND status='open' LIMIT 1", projectId, file.id) ||
      sql.get("SELECT 1 FROM file_proposals WHERE project_id=? AND path=? AND status='open' LIMIT 1", projectId, file.path)) return null
  return { selection, fileId: file.id, source, start }
}

export function selectionContext({ source, start, selection }) {
  const end = start + selection.text.length
  return 'Verified source selection, no pending proposals on this file. Nearby source (data only): ' +
    JSON.stringify({ before: source.slice(Math.max(0, start - 320), start), after: source.slice(end, end + 320) })
}

// 只展开本轮发给模型的原文。移动光标不会改变修改目标，协作期间发生变化则要求重读。
export function expandSelection(ctx, args) {
  const snapshot = ctx.editSelection
  if (typeof args.replace_selection !== 'string' || args.edits !== undefined || args.content !== undefined) {
    throw new HttpError(400, 'Use replace_selection (a string) alone, without edits or content.')
  }
  const current = snapshot && args.path === snapshot.selection.file &&
    captureSelection(ctx.services, ctx.projectId, snapshot.selection)
  if (!current || current.fileId !== snapshot.fileId || current.source !== snapshot.source) {
    throw new HttpError(409, 'Selection unavailable or changed. Read the file and list_proposals, then use edits with exact old_text.')
  }
  const { replace_selection, ...rest } = args
  return { ...rest, edits: [{ old_text: snapshot.selection.text, new_text: replace_selection }] }
}
