import { id, requireValue } from './model.mjs'
import { githubAuth } from './github-auth.mjs'
import { githubClient } from './github-client.mjs'

const unavailable = '仓库未授权或已解绑 / Repository is not authorized or no longer bound.'
const summary = row => ({ id: row.id, name: row.name, private: Boolean(row.private), branch: row.branch })

export function createGithub(sql, config, fetch) {
  const api = githubClient(fetch)
  const auth = githubAuth(sql, config, api)
  const connections = (user, project) => sql.all(`SELECT id,name,project_id AS projectId FROM tokens
    WHERE user_id=? AND scope IN ('agent','full') AND (project_id=? OR project_id IS NULL) ORDER BY name,created`, user, project)
  const binding = (user, project, key) => {
    const row = sql.get('SELECT * FROM github_bindings WHERE user_id=? AND project_id=? AND id=?', user, project, key)
    requireValue(row, unavailable, 404)
    return row
  }
  function counts(user, project) {
    const rows = sql.all(`SELECT a.token_id FROM github_bindings b JOIN github_agents a ON a.binding_id=b.id
      WHERE b.user_id=? AND b.project_id=?`, user, project)
    const result = {}
    for (const row of rows) result[row.token_id] = (result[row.token_id] ?? 0) + 1
    result.builtin = sql.get('SELECT COUNT(*) n FROM github_bindings WHERE user_id=? AND project_id=? AND builtin=1', user, project).n
    return result
  }
  function settings(user, project) {
    const links = sql.all('SELECT * FROM github_bindings WHERE user_id=? AND project_id=? ORDER BY name', user, project)
    return { account: auth.account(user) ?? null, install: auth.install, connections: connections(user, project),
      bindings: links.map(row => ({ ...summary(row), builtin: Boolean(row.builtin), app: !!row.installation,
        agents: sql.all('SELECT token_id FROM github_agents WHERE binding_id=?', row.id).map(a => a.token_id) })) }
  }
  function permissions(user, project, key, { agents, builtin }) {
    sql.transaction(() => {
      binding(user, project, key)
      const valid = new Set(connections(user, project).map(item => item.id))
      requireValue(agents.every(agent => valid.has(agent)), '请重新选择 Agent / Select a valid agent connection.', 403)
      sql.run('UPDATE github_bindings SET builtin=? WHERE id=?', Number(builtin), key)
      sql.run('DELETE FROM github_agents WHERE binding_id=?', key)
      for (const agent of new Set(agents)) sql.run('INSERT INTO github_agents VALUES (?,?)', key, agent)
    })
  }
  async function bind(user, project, input, csrf) {
    const key = id()
    const accountId = input.installation && auth.account(user)?.id
    const token = input.installation ? await auth.token(user) : input.token
    const repo = await api.resolve(token, input)
    sql.transaction(() => {
      auth.checkSession(user, csrf)
      requireValue(['owner','editor'].includes(sql.member(project, user)), unavailable, 403)
      if (input.installation) requireValue(accountId && auth.account(user)?.id === accountId, unavailable, 403)
      requireValue(!sql.get('SELECT 1 FROM github_bindings WHERE user_id=? AND project_id=? AND repo_id=?', user, project, repo.id),
        '此仓库已绑定，可直接修改授权 / Repository already bound. Edit its permissions instead.', 409)
      sql.run(`INSERT INTO github_bindings (id,project_id,user_id,repo_id,name,private,branch,installation,page,secret)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, key, project, user, repo.id, repo.name, Number(repo.private), repo.branch,
        input.installation ?? null, repo.page, input.installation ? null : auth.seal('binding:' + key, token))
      permissions(user, project, key, input)
    })
    return key
  }
  function remove(user, project, key) {
    sql.run('DELETE FROM github_bindings WHERE id=? AND user_id=? AND project_id=?', key, user, project)
  }

  // 外部连接按令牌 ID（不按显示名称）区分。登录会话调用 SDK 不获得内置模型的权限。
  function allowed({ user, projectId, outside, tokenId, githubTurn }) {
    if (outside ? !tokenId : !githubTurn) return []
    return sql.all(`SELECT b.id,b.name,b.branch,b.private FROM github_bindings b
      JOIN members m ON m.project_id=b.project_id AND m.user_id=b.user_id
      JOIN users u ON u.id=b.user_id
      WHERE b.project_id=? AND b.user_id=? AND u.disabled=0 AND m.role IN ('owner','editor')
      AND ((?=1 AND b.builtin=1) OR EXISTS (
        SELECT 1 FROM github_agents a JOIN tokens t ON a.token_id=t.id
        WHERE a.binding_id=b.id AND t.user_id=b.user_id AND t.id=? AND (t.project_id IS NULL OR t.project_id=b.project_id)
          AND t.scope IN ('agent','full'))) ORDER BY b.name`,
    projectId, user.id, Number(!outside), outside ? tokenId : null).map(summary)
  }
  async function access(user, project, key, check) {
    check()
    const row = binding(user, project, key)
    const token = row.installation ? await auth.token(user) : auth.open('binding:' + key, row.secret)
    check()
    const repo = await api.resolve(token, row)
    check()
    sql.run('UPDATE github_bindings SET branch=?,private=?,page=? WHERE id=?', repo.branch, Number(repo.private), repo.page, key)
    return { token, repo }
  }
  async function verify(user, project, key) {
    const { repo } = await access(user, project, key, () => binding(user, project, key))
    return { commit: repo.commit }
  }
  async function read(ctx, input, directory) {
    const check = () => requireValue(allowed(ctx).some(row => row.id === input.binding_id), unavailable, 403)
    const { repo, token } = await access(ctx.user.id, ctx.projectId, input.binding_id, check)
    const result = await api.read(token, repo, input, directory)
    check() // 网络请求期间撤销的权限也立即生效。
    return result
  }
  return { auth, counts, settings, permissions, bind, remove, verify, allowed, read,
    installations: async (user, page) => api.installations(await auth.token(user), page),
    repositories: async (user, installation, page) => api.repositories(await auth.token(user), installation, page) }
}
