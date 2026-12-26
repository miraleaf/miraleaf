import { HttpError, lru, requireValue } from './model.mjs'

export const visitorLifetime = 24 * 60 * 60_000
export const visitorsEnabled = config => config.registration === 'open' && config.visitors !== false

// 只开放自己的写作和文献操作。新接口、插件、令牌、邀请、模型和后台任务默认需要正式账号。
// 这里按原始路径筛选，项目和文献的成员权限仍由各自的路由检查。
function allowed(method, path) {
  if (method === 'POST' && /^\/api\/auth\/(visitor|login|register|signup-code|forgot-password|reset-password|logout)$/.test(path)) return true
  if (method === 'GET' || method === 'HEAD') {
    return /^\/api\/(me|config|projects|templates|library|invites|shared\/subscriptions)(\/|$)/.test(path)
  }
  if (/^\/api\/projects(\/import)?$/.test(path)) return true
  const project = path.match(/^\/api\/projects\/[\da-f-]{36}(.*)$/)
  if (project) {
    const rest = project[1]
    return !rest || /^\/(clone|files|versions|proposals|ontology|library|revision-points)(\/|$)/.test(rest)
      || /^\/revisions(\/[\da-f-]{36}(\/points)?)?$/.test(rest)
      || /^\/comments(\/[\da-f-]{36}(\/replies)?)?$/.test(rest)
      || /^\/(submission\/profile|bibliography\/settings|ai-use\/disclosure)$/.test(rest)
  }
  return /^\/api\/library\/(capture|resolve|lookup|collections|annotations\/[\da-f-]{36})$/.test(path)
    || /^\/api\/library\/collections\/[\da-f-]{36}(\/(items|batch|import|links|aspects))?$/.test(path)
    || /^\/api\/library\/items\/[\da-f-]{36}(\/(copy|annotations|references))?$/.test(path)
}

// 计数只在进程内短期保留，不给访客生成跨站或跨设备指纹。
export function visitorLimits(identify) {
  const buckets = lru(20_000)
  function spend(id, key, amount, limit, window = 60_000) {
    const bucket = id + ':' + key
    let entry = buckets.get(bucket)
    if (!entry || entry.until <= Date.now()) {
      entry = { until: Date.now() + window, used: 0 }
      buckets.set(bucket, entry)
    }
    if (entry.used + amount > limit) return false
    entry.used += amount
    return true
  }
  const bytes = (id, size) => spend(id, 'bytes', size, 128 * 1024 * 1024, visitorLifetime)
  return {
    request(req) {
      const path = req.baseUrl + req.path
      if (!allowed(req.method, path)) throw new HttpError(403, '请先登录并保存访客记录，再使用此功能 / sign in to save your visitor work and use this feature', 'visitor')
      if (/^\/api\/auth\//.test(path) || path === '/api/me') return
      const id = req.user.id
      const read = ['GET', 'HEAD'].includes(req.method)
      const lookup = /^\/api\/library\/(resolve|lookup|capture)$/.test(path)
      if (!spend(id, read ? 'read' : 'write', 1, read ? 1200 : 120) || (lookup && !spend(id, 'lookup', 1, 20))) {
        throw new HttpError(429, '操作过于频繁，请稍后再试 / too many requests, try again shortly')
      }
    },
    // Express 解压后的实际大小，包括分块上传。登录和导出始终可用。
    body(req, res, data) {
      if (!req.user?.visitor || req.path.startsWith('/auth/')) return
      // 读取大文件的过程中可能已在另一标签页结束访问或移交了项目。
      if (identify(req)?.user.id !== req.user.id) throw new HttpError(401, '访客会话已结束，请刷新页面 / visitor session ended, refresh the page')
      if (!bytes(req.user.id, data.byteLength)) {
        throw new HttpError(413, '访客上传量已达上限，请登录保存 / visitor upload limit reached, sign in to save your work')
      }
    },
    frame: (id, size) => spend(id, 'frames', 1, 6000) && bytes(id, size),
  }
}

// 只在凭据通过验证后，在签发新会话的同一个事务中调用。来源只能是当前 Cookie 的访客。
// 访客不能分享、加入别人项目或建立代理授权，因此所有这些记录都是私有的。
export function saveVisitor(sql, quota, visitor, account) {
  const from = visitor.id
  const to = account.id
  const projects = sql.get('SELECT COUNT(*) AS n FROM projects WHERE owner=?', from).n
  const items = sql.get('SELECT COUNT(*) AS n FROM library_items i JOIN collections c ON i.collection_id=c.id WHERE c.owner=?', from).n
  try {
    if (projects) quota.checkProjects(account, projects)
    if (items) quota.checkLibraryItems(to, items)
  } catch (error) {
    if (error.code !== 'quota') throw error
    throw new HttpError(409, '账号的项目或文献余量不足，访客记录仍保留至到期。请先导出或腾出空间 / not enough project or library space. Your visitor work is safe until expiry. Export it or free up space first.', 'visitor_quota')
  }
  if (projects) {
    for (const [table, column] of [
      ['members', 'user_id'], ['versions', 'author'], ['history', 'actor'], ['comments', 'author'],
      ['proposals', 'user_id'], ['proposal_changes', 'user_id'], ['nodes', 'created_by'], ['revisions', 'user_id'],
      ['revision_points', 'response_by'], ['ai_use', 'user_id'], ['project_collections', 'added_by'],
    ]) sql.run(`UPDATE ${table} SET ${column}=? WHERE ${column}=? AND project_id IN (SELECT id FROM projects WHERE owner=?)`, to, from, from)
    sql.run('UPDATE projects SET owner=? WHERE owner=?', to, from)
  }
  // 保留文献集和条目的 ID，引用、标注及项目挂载不变。同名引用键也不会覆盖已有文献。
  if (sql.get('SELECT 1 FROM collections WHERE owner=?', from)) {
    if (sql.get('SELECT 1 FROM collections WHERE owner=? AND personal=1', to)) {
      sql.run(`DELETE FROM collections WHERE owner=? AND personal=1 AND aspects IS NULL
        AND NOT EXISTS (SELECT 1 FROM library_items WHERE collection_id=collections.id)
        AND NOT EXISTS (SELECT 1 FROM project_collections WHERE collection_id=collections.id)`, from)
      sql.run('UPDATE collections SET personal=0, name=? WHERE owner=? AND personal=1',
        visitor.uiLanguage === 'zh' ? '访客文献库' : 'Visitor library', from)
    }
    if (items) {
      sql.run(`UPDATE library_annotations SET author=? WHERE author=? AND item_id IN
        (SELECT i.id FROM library_items i JOIN collections c ON c.id=i.collection_id WHERE c.owner=?)`, to, from, from)
      sql.run('UPDATE library_items SET added_by=? WHERE added_by=? AND collection_id IN (SELECT id FROM collections WHERE owner=?)', to, from, from)
      sql.run('UPDATE library_links SET created_by=? WHERE created_by=? AND collection_id IN (SELECT id FROM collections WHERE owner=?)', to, from, from)
    }
    sql.run('UPDATE collection_members SET user_id=? WHERE user_id=?', to, from)
    sql.run('UPDATE collections SET owner=? WHERE owner=?', to, from)
  }
  requireValue(sql.run('DELETE FROM users WHERE id=? AND id IN (SELECT user_id FROM visitors)', from).changes,
    '访客会话已结束，请刷新页面 / visitor session ended, refresh the page', 409)
}

// 到期时立即拒绝访问，后台分批清理。先释放内存中的文档，再级联删除项目、文献和会话。
export function expireVisitors(sql, docs, autosave) {
  const expired = sql.all('SELECT user_id AS id FROM visitors WHERE expires<=? ORDER BY expires LIMIT 100', Date.now())
  for (const { id } of expired) {
    sql.transaction(() => {
      if (!sql.get('SELECT 1 FROM visitors WHERE user_id=? AND expires<=?', id, Date.now())) return
      for (const project of sql.all('SELECT id FROM projects WHERE owner=?', id)) {
        autosave.delete(project.id)
        for (const file of sql.all("SELECT id FROM files WHERE project_id=? AND type='text'", project.id)) docs.close(file.id)
      }
      sql.run('DELETE FROM projects WHERE owner=?', id)
      sql.run('DELETE FROM users WHERE id=?', id)
    })
  }
  return expired.length
}
