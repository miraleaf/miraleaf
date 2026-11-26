import { z } from 'zod'
import { HttpError, parse } from '../model.mjs'
import { createAgentPlugins, officialPlugin, pluginFiles, pluginSummary, projectScope, readPluginFiles, setFor, userScope } from '../agent/agent-plugins.mjs'
import { resolved } from '../agent/playbooks.mjs'

/**
 * Agent plugins over HTTP (lib/agent/agent-plugins.mjs): the official one and
 * the server's, to read and to start from; a person's own; a project's, shared
 * by its members. Reading is open to the person's agents; importing, switching
 * and removing are for the person (in the app, or with a `full` token), and a
 * project's need the editor role there. A token bound to one project changes
 * that project's plugins only, never the person's own.
 */
export function mountAgentPlugins(app, { sql, projects, signedIn, agentScope }) {
  const plugins = createAgentPlugins(sql)
  const person = (req, res, next) => !req.token || req.token.scope === 'full' ? next()
    : next(new HttpError(403, '导入或更改插件需要本人操作：请在应用里进行，或使用权限为 full 的令牌 / importing or changing a plugin is for the person themself: do it in the app, or with a token of scope "full" — an agent does not rewrite what agents are told'))
  // The project asked about: `?project=` / `project` in the body, else the one the token is bound to.
  const projectOf = (req, need = 'viewer') => {
    const projectId = req.query.project || req.body?.project || req.token?.projectId || null
    if (!projectId) return null
    return projects.access(String(projectId), req.user, need, req.token)
  }
  const find = pluginId => pluginId === 'official' ? officialPlugin() : pluginId.startsWith('server:') ? plugins.server().find(bundle => bundle.id === pluginId) : plugins.get(pluginId)
  /** A plugin someone may read: the official and the server's to anyone, their own, and a project's to its members. */
  function readable(req, pluginId) {
    const plugin = find(pluginId)
    if (!plugin) throw new HttpError(404, '插件不存在 / plugin not found')
    if (plugin.scope === userScope(req.user.id) || plugin.official || plugin.server) return plugin
    if (plugin.scope?.startsWith('project:')) { projects.access(plugin.scope.slice(8), req.user, 'viewer', req.token); return plugin }
    throw new HttpError(404, '插件不存在 / plugin not found')
  }
  /** A plugin someone may change: their own, or a project's where they are an editor. */
  function changeable(req, pluginId) {
    const plugin = readable(req, pluginId)
    if (plugin.official || plugin.server) throw new HttpError(403, '官方和服务器的插件不能在这里更改 / the official and the server\'s plugins are not changed here: import one of your own')
    if (plugin.scope.startsWith('project:')) projects.access(plugin.scope.slice(8), req.user, 'editor', req.token)
    else if (req.token?.projectId) throw new HttpError(403, '该令牌只能用于它所属的项目 / this token is limited to its project: it does not change your own plugins')
    return plugin
  }

  app.get('/api/sdk/plugins', signedIn, agentScope, (req, res) => {
    const project = projectOf(req)
    res.json({
      official: pluginSummary(officialPlugin()), server: plugins.server().map(pluginSummary), plugins: plugins.list(userScope(req.user.id)).map(pluginSummary),
      ...(project ? { project: { id: project.id, name: project.name, role: project.role, plugins: plugins.list(projectScope(project.id)).map(pluginSummary) } } : {}),
    })
  })

  // The composition in force, each entry with where it came from (what Harness's --dump-config is to a profile).
  app.get('/api/sdk/plugins/resolved', signedIn, agentScope, (req, res) => {
    const project = projectOf(req)
    res.json({ project: project?.id ?? null, ...resolved(setFor(sql, req.user.id, project?.id ?? null)) })
  })

  // One plugin in full: its texts, and the same as the files of a folder (what Claude Code and Codex install, and what is imported here).
  app.get('/api/sdk/plugins/:pluginId', signedIn, agentScope, (req, res) => {
    const plugin = readable(req, req.params.pluginId)
    res.json({ ...pluginSummary(plugin), rulesText: plugin.rules, playbooks: plugin.playbooks, venues: plugin.venues, reviewers: plugin.reviewers, files: pluginFiles(plugin, { rules: !plugin.official }) })
  })

  // `files`: a plugin folder as [{ path, text }] (read where the folder is: the browser, the command line), or the plugin's fields.
  // `project`: into that project, for all its members (editor role); without it, the person's own.
  app.post('/api/sdk/plugins', signedIn, agentScope, person, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    // A token bound to a project imports into that project.
    const into = body.project || req.token?.projectId
    const project = into ? projects.access(String(into), req.user, 'editor', req.token) : null
    const input = Array.isArray(body.files) ? { ...readPluginFiles(body.files), ...(body.name ? { name: body.name } : {}) } : body
    const saved = plugins.save(project ? projectScope(project.id) : userScope(req.user.id), req.user.id, input)
    res.status(saved.replaced ? 200 : 201).json({ ...pluginSummary(saved), ...(project ? { project: project.id } : {}), ...(saved.replaced ? { replaced: true } : {}) })
  })

  app.patch('/api/sdk/plugins/:pluginId', signedIn, agentScope, person, (req, res) => {
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body)
    res.json(pluginSummary(plugins.setEnabled(changeable(req, req.params.pluginId).id, enabled)))
  })

  app.delete('/api/sdk/plugins/:pluginId', signedIn, agentScope, person, (req, res) => {
    plugins.remove(changeable(req, req.params.pluginId).id)
    res.json({ ok: true })
  })
}
