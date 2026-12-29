import { z } from 'zod'
import { now, parse, requireValue, uuid } from './model.mjs'
import { bibEntries, samePaper } from './bibfile.mjs'
import { itemKey } from '../shared/capture.js'
import { paperIdentity } from '../shared/bibformat.js'

const mountInput = z.strictObject({
  collectionId: uuid,
  folder: z.strictObject({ kind: z.enum(['name', 'tree']), key: z.string().min(1).max(300) }).nullable().optional(),
  feeds: z.array(uuid).max(100).optional(),
})
const fields = ['kind', 'citeKey', 'title', 'authors', 'date', 'venue', 'ids', 'type', 'volume', 'issue', 'pages', 'editors', 'publisher', 'edition', 'place', 'series', 'language']
function metadata(item, details = false) {
  const value = Object.fromEntries(fields.filter(k => item[k] != null).map(k => [k, item[k]]))
  if (details) {
    value.abstract = item.abstract
    for (const k of ['url', 'pdfUrl']) if (/^https?:\/\//i.test(item[k])) value[k] = item[k]
  }
  return value
}

// 普通文件夹用名称，导入的目录用原始键。和文献库侧栏相同，只选直接归入的条目。
const scope = `i.collection_id=? AND i.kind!='concept' AND (
  ? IS NULL OR (?='name' AND json_extract(i.data,'$.folder')=?)
  OR (?='tree' AND EXISTS (SELECT 1 FROM json_each(coalesce(json_extract(i.data,'$.folderImport.folders'),
    json_extract(i.data,'$.zotero.folders'))) WHERE value=?)))`
const params = ({ id, folder }) => [id, folder?.kind ?? null, folder?.kind ?? null, folder?.key ?? null, folder?.kind ?? null, folder?.key ?? null]

export function createProjectLibrary({ sql, projects, bus, access }) {
  function options(user, collectionId) {
    access(collectionId, user, 'owner')
    const folders = sql.all(`SELECT DISTINCT json_extract(data,'$.folder') AS key FROM library_items
      WHERE collection_id=? AND kind!='concept' AND json_extract(data,'$.folder')!='' ORDER BY key`, collectionId)
      .map(({ key }) => ({ kind: 'name', key, name: key }))
    const tree = sql.get('SELECT folders FROM library_folder_imports WHERE collection_id=? UNION ALL SELECT folders FROM library_zotero_migrations WHERE collection_id=?', collectionId, collectionId)
    for (const { key, name, parent } of JSON.parse(tree?.folders ?? '[]')) folders.push({ kind: 'tree', key, name, parent })
    const feeds = sql.all(`SELECT id,json_extract(config,'$.name') AS name FROM subscriptions s WHERE owner=?
      AND NOT EXISTS (SELECT 1 FROM subscription_follows WHERE feed=s.id) ORDER BY updated DESC`, user.id)
    return { folders, feeds }
  }

  function mounted(user, projectId) {
    const rows = sql.all(`SELECT c.id,c.name,c.personal,pc.added_by AS addedBy,u.name AS addedByName,
        EXISTS (SELECT 1 FROM collection_members WHERE collection_id=c.id AND user_id=?) AS member,
        l.collection_id AS shared,l.folder
      FROM project_collections pc JOIN collections c ON c.id=pc.collection_id LEFT JOIN users u ON u.id=pc.added_by
      LEFT JOIN project_library_links l USING (project_id,collection_id)
      WHERE pc.project_id=? AND (l.collection_id IS NULL OR (pc.added_by=c.owner AND u.disabled=0
        AND EXISTS (SELECT 1 FROM members WHERE project_id=pc.project_id AND user_id=pc.added_by AND role!='viewer')))
      ORDER BY pc.created,pc.rowid`, user.id, projectId)
    return rows.map(row => {
      const entry = { ...row, folder: JSON.parse(row.folder), shared: !!row.shared, personal: !!row.personal, member: !!row.member }
      entry.items = sql.get(`SELECT count(*) AS n FROM library_items i WHERE ${scope}`, ...params(entry)).n
      return entry
    })
  }

  function feedsFor(projectId, links) {
    const linked = new Map(links.filter(row => row.shared).map(row => [row.id, row.addedBy]))
    if (!linked.size) return []
    return sql.all(`SELECT p.collection_id AS collectionId,s.id,s.owner,json_extract(s.config,'$.name') AS name,
        (SELECT count(*) FROM subscription_runs r JOIN subscription_articles a ON a.run=r.id WHERE r.feed=s.id) AS items
      FROM project_library_feeds p JOIN subscriptions s ON s.id=p.feed WHERE p.project_id=?
        AND NOT EXISTS (SELECT 1 FROM subscription_follows WHERE feed=s.id) ORDER BY s.updated DESC`, projectId)
      .filter(row => linked.get(row.collectionId) === row.owner)
  }

  function mount(user, projectId, input) {
    const { collectionId, folder, feeds } = parse(mountInput, typeof input === 'string' ? { collectionId: input } : input)
    access(collectionId, user, 'owner')
    return sql.transaction(() => {
      const prior = sql.get('SELECT added_by FROM project_collections WHERE project_id=? AND collection_id=?', projectId, collectionId)
      requireValue(!prior || prior.added_by === user.id, '请先解除已有绑定 / Unlink the existing collection first', 409)
      // 仅传库 ID 的重复请求沿用原范围。切换为整库需明确传 folder: null。
      if (prior && folder === undefined && !feeds) return refresh(user, projectId)
      sql.run('INSERT OR IGNORE INTO project_collections (project_id,collection_id,added_by,created) VALUES (?,?,?,?)', projectId, collectionId, user.id, now())
      const choices = options(user, collectionId)
      const selected = folder && choices.folders.find(f => f.kind === folder.kind && f.key === folder.key)
      requireValue(!folder || selected, '文件夹不存在 / Folder not found', 404)
      sql.run(`INSERT INTO project_library_links(project_id,collection_id,folder) VALUES (?,?,?)
        ON CONFLICT(project_id,collection_id) DO UPDATE SET folder=excluded.folder WHERE ?`,
      projectId, collectionId, selected ? JSON.stringify(selected) : null, Number(folder !== undefined))
      if (feeds) {
        requireValue(feeds.every(id => choices.feeds.some(f => f.id === id)), '只能绑定自己创建的订阅 / Only your own subscriptions can be linked', 403)
        sql.run('DELETE FROM project_library_feeds WHERE project_id=? AND collection_id=?', projectId, collectionId)
        for (const feed of new Set(feeds)) sql.run('INSERT INTO project_library_feeds VALUES (?,?,?)', projectId, collectionId, feed)
      }
      return refresh(user, projectId)
    })
  }

  function unmount(user, projectId, collectionId) {
    sql.run('DELETE FROM project_collections WHERE project_id=? AND collection_id=?', projectId, collectionId)
    return refresh(user, projectId)
  }

  // 兼容旧客户端的刷新请求。任何绑定、刷新或解绑都不创建或修改论文文件。
  const notify = projectId => bus?.emit(projectId, { type: 'project-library' })
  function refresh(user, projectId) {
    notify(projectId)
    return { entries: 0, collections: mounted(user, projectId) }
  }

  const pending = new Set()
  function collectionChanged(collectionId) {
    if (!bus || pending.has(collectionId)) return
    pending.add(collectionId)
    queueMicrotask(() => pending.delete(collectionId))
    for (const row of sql.all('SELECT project_id FROM project_library_links WHERE collection_id=?', collectionId)) notify(row.project_id)
  }
  function writerLeft(projectId, userId) {
    const result = sql.run('DELETE FROM project_collections WHERE project_id=? AND added_by=?', projectId, userId)
    if (result.changes) notify(projectId)
  }
  function feedChanged(feed) {
    for (const row of sql.all('SELECT DISTINCT project_id FROM project_library_feeds WHERE feed=?', feed)) notify(row.project_id)
  }

  function context(user, projectId) {
    requireValue(projectId, '请选择写作项目 / Select a writing project')
    projects.access(projectId, user, 'editor')
    const collections = mounted(user, projectId).filter(entry => entry.shared)
    const hidden = !!sql.get('SELECT 1 FROM project_library_hidden WHERE project_id=? AND user_id=?', projectId, user.id)
    return { collections, feeds: feedsFor(projectId, collections), hidden }
  }

  function visibility(user, projectId, hidden) {
    if (hidden) sql.run('INSERT OR IGNORE INTO project_library_hidden VALUES (?,?)', projectId, user.id)
    else sql.run('DELETE FROM project_library_hidden WHERE project_id=? AND user_id=?', projectId, user.id)
    bus?.emitTo(projectId, user.id, { type: 'project-library' })
    return { hidden }
  }

  function sources(user, projectId, source, details = false) {
    const { collections, feeds } = context(user, projectId)
    const link = collections.find(entry => entry.id === source)
    if (link) {
      return sql.all(`SELECT i.* FROM library_items i WHERE ${scope} ORDER BY i.updated DESC`, ...params(link)).map(row => ({
        ...metadata(JSON.parse(row.data), details), id: row.id, title: row.title, kind: row.kind,
        ...(details && { key: row.key, updated: row.updated }), projectSource: !link.member, linked: true,
      }))
    }
    requireValue(feeds.some(feed => feed.id === source), '订阅不存在 / Subscription not found', 404)
    return sql.all(`SELECT a.id,r.finished,json_extract(a.data,'$.item') AS item FROM subscription_runs r
      JOIN subscription_articles a ON a.run=r.id WHERE r.feed=? ORDER BY r.finished DESC,a.rank`, source)
      .map(row => {
        const item = metadata(JSON.parse(row.item), details)
        return { ...item, ...(details && { key: itemKey(item), updated: new Date(row.finished).toISOString() }), id: row.id, article: true, projectSource: true }
      })
  }

  function read(user, projectId, id) {
    const { collections, feeds } = context(user, projectId)
    let value
    if (feeds.length) {
      const row = sql.get(`SELECT r.feed,json_extract(a.data,'$.item') AS item FROM subscription_articles a
        JOIN subscription_runs r ON r.id=a.run WHERE a.id=?`, id)
      if (row && feeds.some(f => f.id === row.feed)) value = metadata(JSON.parse(row.item), true)
    }
    if (!value) {
      const collection = sql.get('SELECT collection_id FROM library_items WHERE id=?', id)?.collection_id
      const link = collections.find(c => c.id === collection)
      const row = link && sql.get(`SELECT i.* FROM library_items i WHERE i.id=? AND ${scope}`, id, ...params(link))
      if (row) value = { ...metadata(JSON.parse(row.data), true), kind: row.kind, title: row.title, key: row.key }
    }
    requireValue(value, '未共享这篇文献 / This paper is not shared', 404)
    return { ...value, id, key: value.key ?? itemKey(value), role: 'viewer', projectSource: true }
  }

  // 从项目实际使用的 BibTeX 键出发。其他 .bib 里的同名键不能直接指向同名的文献库条目。
  function resolve(user, projectId, keys) {
    const { collections, feeds } = context(user, projectId)
    const wanted = new Set(keys)
    const definitions = new Map()
    for (const file of projects.listFiles(projectId)) {
      if (file.type !== 'text' || !file.path.endsWith('.bib')) continue
      for (const entry of bibEntries(projects.readText(projectId, file.path).text, file.path)) {
        if (wanted.has(entry.key)) definitions.set(entry.key, definitions.has(entry.key) ? null : entry)
      }
    }
    const results = new Map()
    const add = (key, row, projectSource, article = false) => {
      results.set(key, { key, id: row.id, title: row.title, projectSource, article })
      wanted.delete(key)
    }
    const remaining = [...wanted].map(key => definitions.get(key)).filter(Boolean)
    // 尚未写入 .bib 的手写引用只在共享范围内按唯一引用键定位，重名时请作者选择。
    const unresolved = new Set([...wanted].filter(key => !definitions.has(key)))
    const candidates = new Map()
    if (!remaining.length && !unresolved.size) return []
    const match = (row, projectSource, article) => {
      if (unresolved.has(row.citeKey)) candidates.set(row.citeKey, candidates.has(row.citeKey) ? null : { row, projectSource })
      if (!remaining.length) return
      const item = { title: row.title, ids: row.ids && JSON.parse(row.ids), citeKey: row.citeKey, date: row.date, authors: row.authors && JSON.parse(row.authors) }
      const identity = paperIdentity(item)
      for (const entry of remaining) {
        if (wanted.has(entry.key) && samePaper(entry, item, identity)) add(entry.key, row, projectSource, article)
      }
    }
    const columns = `i.id,i.title,json_extract(i.data,'$.ids') AS ids,json_extract(i.data,'$.citeKey') AS citeKey`
    for (const link of collections) {
      for (const row of sql.all(`SELECT ${columns} FROM library_items i WHERE ${scope}`, ...params(link))) match(row, !link.member)
    }
    for (const [key, hit] of candidates) if (hit) add(key, hit.row, hit.projectSource)
    unresolved.clear()
    if (remaining.some(e => wanted.has(e.key))) {
      for (const row of sql.all(`SELECT ${columns} FROM library_items i JOIN collection_members m ON m.collection_id=i.collection_id
        WHERE m.user_id=? AND i.kind!='concept'`, user.id)) match(row, false)
    }
    if (feeds.length && remaining.some(e => wanted.has(e.key))) {
      for (const row of sql.all(`SELECT a.id,json_extract(a.data,'$.item.title') AS title,json_extract(a.data,'$.item.ids') AS ids,
        json_extract(a.data,'$.item.citeKey') AS citeKey,json_extract(a.data,'$.item.date') AS date,json_extract(a.data,'$.item.authors') AS authors
        FROM subscription_articles a JOIN subscription_runs r ON r.id=a.run WHERE r.feed IN (SELECT value FROM json_each(?))`,
      JSON.stringify(feeds.map(f => f.id)))) match(row, true, true)
    }
    return [...results.values()]
  }
  return { mounted, mount, unmount, refresh, options, context, visibility, sources, read, resolve, collectionChanged, writerLeft, feedChanged }
}
