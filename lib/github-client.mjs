import { HttpError, requireValue } from './model.mjs'

// 仓库名和路径只作为 GitHub API 的参数。仓库中的链接、重定向和下载 URL 均不跟随。
export const repositoryName = /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i
const segment = part => part && part !== '.' && part !== '..' && !/[\\\x00-\x1f\x7f]/.test(part)
const encodePath = value => {
  const parts = value.split('/')
  requireValue(value.isWellFormed() && parts.every(segment), '无效的仓库路径 / Invalid repository path')
  return parts.map(encodeURIComponent).join('/')
}
const denied = () => new HttpError(403, 'GitHub 无法读取该资源，请检查仓库、路径和授权 / Check the GitHub repository, path and access permissions.', 'github_access')
const reconnect = () => new HttpError(403, 'GitHub 授权已失效，请重新连接 / Reconnect to GitHub or replace the expired token.', 'github_auth')
const tooLarge = () => new HttpError(413, 'GitHub 返回内容过大 / GitHub response too large')
const failed = () => new HttpError(502, '暂时无法连接 GitHub，请重试 / GitHub is unavailable. Try again.')

export function githubClient(fetch) {
  async function request(url, options) {
    try {
      const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 401) throw reconnect()
        if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
          throw new HttpError(429, 'GitHub 请求过于频繁，请稍后重试 / GitHub rate limit reached. Try again later.')
        }
        if (response.status < 500) throw denied()
        throw failed()
      }
      let size = 0
      const chunks = []
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > 4 * 1024 * 1024) throw tooLarge()
        chunks.push(chunk)
      }
      return JSON.parse(Buffer.concat(chunks).toString())
    } catch (error) {
      // 不把第三方错误正文、请求头或 OAuth 参数传给客户端和日志。
      if (error instanceof HttpError) throw error
      throw failed()
    }
  }
  const get = (token, path) => request('https://api.github.com' + path, { headers: {
    'User-Agent': 'Miraleaf', Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token,
  } })
  async function exchange(params) {
    const data = await request('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
    if (!data.access_token || data.error) throw reconnect()
    return { token: data.access_token, refresh: data.refresh_token, expires: data.expires_in ? Date.now() + data.expires_in * 1000 : null }
  }
  async function installations(token, page) {
    const data = await get(token, '/user/installations?per_page=100&page=' + page)
    return { items: data.installations.filter(i => !i.suspended_at && i.account?.login)
      .map(i => ({ id: i.id, login: i.account.login })), more: data.total_count > page * 100 }
  }
  async function repositories(token, installation, page) {
    const data = await get(token, '/user/installations/' + installation + '/repositories?per_page=100&page=' + page)
    return { items: data.repositories.map(repo => ({ id: repo.id, name: repo.full_name, private: repo.private })),
      more: data.total_count > page * 100, pages: Math.ceil(data.total_count / 100) }
  }
  // 页码仅用于加速查找。组织增删仓库后，先核对原页，再从近到远找。
  // 限制单次工具调用的查询量，避免已撤销的绑定耗尽大型组织的 API 配额。
  async function locate(token, installation, page, id, name) {
    const match = repo => repo.id === id && repo.name === name
    const current = await repositories(token, installation, page)
    if (current.items.some(match)) return page
    let before = Math.min(page - 1, current.pages), after = page + 1
    let remaining = 8
    while (before > 0 || after <= current.pages) {
      if (!remaining--) throw new HttpError(403, '请检查 GitHub 授权并重新绑定仓库 / Check GitHub access and relink the repository.')
      const next = before > 0 && (after > current.pages || page - before <= after - page) ? before-- : after++
      if ((await repositories(token, installation, next)).items.some(match)) return next
    }
    throw denied()
  }
  // 每次都重新校验安装范围。仅 GET /repos 无法发现已从安装列表移除的公开仓库。
  async function resolve(token, { name, repo_id, installation, page }) {
    if (!repositoryName.test(name)) throw denied()
    if (installation) page = await locate(token, installation, page, repo_id, name)
    const root = '/repos/' + name
    const repo = await get(token, root)
    if (!Number.isSafeInteger(repo.id) || (repo_id && repo.id !== repo_id) || repo.full_name?.toLowerCase() !== name.toLowerCase()) throw denied()
    if (!repo.default_branch || !repositoryName.test(repo.full_name)) throw denied()
    // 元数据权限并不意味着可以读源码。固定本次读取的默认分支提交，便于论文复核。
    const ref = await get(token, root + '/git/ref/heads/' + encodePath(repo.default_branch))
    if (ref.object?.type !== 'commit' || !/^[0-9a-f]{40}$/.test(ref.object.sha)) throw denied()
    return { id: repo.id, name: repo.full_name, private: Boolean(repo.private), branch: repo.default_branch, commit: ref.object.sha, page: page ?? null }
  }
  async function read(token, repo, { path = '', start_line = 1, end_line, offset = 0 }, directory) {
    const url = '/repos/' + repo.name + '/contents' + (path ? '/' + encodePath(path) : '') + '?ref=' + repo.commit
    const data = await get(token, url)
    const source = { repository: repo.name, branch: repo.branch, commit: repo.commit, path }
    if (directory) {
      requireValue(Array.isArray(data), '请选择目录 / Expected a directory')
      const entries = data.slice(offset, offset + 100).map(({ name, type, size }) => ({ name, type, size }))
      return { ...source, entries, next_offset: offset + entries.length < data.length ? offset + entries.length : null,
        ...(data.length >= 1000 && { warning: 'GitHub may truncate directories at 1000 entries.' }) }
    }
    requireValue(data.type === 'file' && !data.submodule_git_url, '请选择文本文件 / Expected a text file')
    if (data.encoding !== 'base64' || data.size > 1024 * 1024) throw tooLarge()
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(data.content, 'base64')) } catch {}
    requireValue(text != null && !text.includes('\0'), '只支持 UTF-8 文本 / Only UTF-8 text is supported')
    const lines = text.split(/\r?\n/)
    requireValue(start_line <= lines.length && (!end_line || end_line >= start_line), '行号超出范围 / Invalid line range')
    const stop = Math.min(lines.length, end_line ?? Infinity, start_line + 299)
    let last = start_line - 1, length = 0
    while (last < stop && length + lines[last].length + 1 <= 24000) length += lines[last++].length + 1
    if (last < start_line) throw tooLarge()
    return { ...source, start_line, end_line: last, total_lines: lines.length,
      content: lines.slice(start_line - 1, last).join('\n') }
  }
  return { exchange, installations, repositories, resolve, read, user: token => get(token, '/user') }
}
