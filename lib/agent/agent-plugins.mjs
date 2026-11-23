import { HttpError, id, now } from '../model.mjs'
import { compose, getServerBundles, officialBundle } from './playbooks.mjs'
import { OFFICIAL, PLUGIN_LIMITS, normalizePlugin, pluginFiles, readPluginFiles } from './plugin-format.mjs'

export { OFFICIAL, PLUGIN_LIMITS, normalizePlugin, pluginFiles, readPluginFiles }

/**
 * Agent plugins people import: their own (scope `user:<id>`) and a project's
 * (scope `project:<id>`, shared by its members). The format is
 * lib/agent/plugin-format.mjs; how they are composed with the official and
 * the server's plugins is lib/agent/playbooks.mjs. Importing and changing are
 * for people, never for an agent token: an agent that could import a plugin
 * could rewrite what every later agent is told.
 */

/** The official plugin, to read and to start one's own from. Its rules are not written out: they always hold. */
export const officialPlugin = () => ({ ...officialBundle, id: 'official', enabled: true, official: true, layer: 'official' })

const officialNames = new Set(officialBundle.playbooks.map(entry => entry.name))
const officialVenues = new Set(officialBundle.venues.map(entry => entry.key))
/** A plugin without its texts, for a list: what it adds, replaces or switches off. */
export const pluginSummary = plugin => ({
  id: plugin.id, name: plugin.name, version: plugin.version, description: plugin.description, enabled: plugin.enabled, layer: plugin.layer,
  ...(plugin.official ? { official: true } : {}), ...(plugin.server ? { server: true } : {}),
  rules: plugin.rules.length, updated: plugin.updated, addedBy: plugin.addedByName,
  playbooks: plugin.playbooks.map(entry => entry.disabled ? { name: entry.name, disabled: true } : { name: entry.name, title: entry.title, when: entry.when, ...(entry.tools ? { tools: entry.tools } : {}), ...(!plugin.official && officialNames.has(entry.name) ? { replaces: true } : {}) }),
  venues: (plugin.venues ?? []).map(entry => entry.disabled ? { key: entry.key, disabled: true } : { key: entry.key, name: entry.name, ...(!plugin.official && officialVenues.has(entry.key) ? { replaces: true } : {}) }),
  reviewers: (plugin.reviewers ?? []).map(entry => ({ seat: entry.seat, name: entry.en })),
})

const fromRow = row => ({
  id: row.id, scope: row.scope, layer: row.scope.startsWith('project:') ? 'project' : 'personal', name: row.name, version: row.version, description: row.description,
  enabled: Boolean(row.enabled), created: row.created, updated: row.updated, addedBy: row.added_by, addedByName: row.added_by_name ?? undefined,
  venues: [], reviewers: [], ...JSON.parse(row.data),
})

export const userScope = userId => `user:${userId}`
export const projectScope = projectId => `project:${projectId}`

const listScope = (sql, scope, { enabled = false } = {}) => sql.all(`SELECT p.*, u.name AS added_by_name FROM agent_plugins p LEFT JOIN users u ON u.id=p.added_by
  WHERE p.scope=? ${enabled ? 'AND p.enabled=1' : ''} ORDER BY p.created, p.rowid`, scope).map(fromRow)

/** What a person's agents get in a project (or with none): the official and the server's plugins, theirs, then the project's. */
export function setFor(sql, userId, projectId = null) {
  return compose([
    { layer: 'personal', plugins: userId ? listScope(sql, userScope(userId), { enabled: true }) : [] },
    { layer: 'project', plugins: projectId ? listScope(sql, projectScope(projectId), { enabled: true }) : [] },
  ])
}

export function createAgentPlugins(sql) {
  const list = scope => listScope(sql, scope)

  function get(pluginId) {
    const row = sql.get('SELECT p.*, u.name AS added_by_name FROM agent_plugins p LEFT JOIN users u ON u.id=p.added_by WHERE p.id=?', pluginId)
    if (!row) throw new HttpError(404, '插件不存在 / plugin not found')
    return fromRow(row)
  }

  /** Import a plugin into a scope; one of the same name there is replaced and stays as it was (on or off). */
  function save(scope, userId, input) {
    const plugin = normalizePlugin(input)
    const data = JSON.stringify({ rules: plugin.rules, playbooks: plugin.playbooks, venues: plugin.venues, reviewers: plugin.reviewers })
    const existing = sql.get('SELECT id FROM agent_plugins WHERE scope=? AND name=?', scope, plugin.name)
    if (existing) {
      sql.run('UPDATE agent_plugins SET version=?, description=?, data=?, added_by=?, updated=? WHERE id=?', plugin.version, plugin.description, data, userId, now(), existing.id)
      return { ...get(existing.id), replaced: true }
    }
    if (sql.get('SELECT COUNT(*) AS n FROM agent_plugins WHERE scope=?', scope).n >= PLUGIN_LIMITS.plugins) throw new HttpError(400, `最多 ${PLUGIN_LIMITS.plugins} 个插件 / at most ${PLUGIN_LIMITS.plugins} plugins`)
    const pluginId = id()
    sql.run('INSERT INTO agent_plugins (id,scope,added_by,name,version,description,enabled,data,created,updated) VALUES (?,?,?,?,?,?,1,?,?,?)', pluginId, scope, userId, plugin.name, plugin.version, plugin.description, data, now(), now())
    return get(pluginId)
  }

  function setEnabled(pluginId, enabled) {
    sql.run('UPDATE agent_plugins SET enabled=?, updated=? WHERE id=?', enabled ? 1 : 0, now(), pluginId)
    return get(pluginId)
  }

  const remove = pluginId => sql.run('DELETE FROM agent_plugins WHERE id=?', pluginId)

  return { list, get, save, setEnabled, remove, server: () => getServerBundles().map(bundle => ({ ...bundle, layer: 'server' })) }
}
