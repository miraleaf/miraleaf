// 只在测试用的隔离服务器里注入，任何地址都不会转发给真实 GitHub。
export const githubEnv = {
  MIRALEAF_GITHUB_APP_SLUG: 'sail-lab-paper', MIRALEAF_GITHUB_CLIENT_ID: 'fixture-client', MIRALEAF_GITHUB_CLIENT_SECRET: 'fixture-secret',
}
export const pat = 'github_pat_synthetic_fixture'
export const commit = '5a'.repeat(20)
export const sample = 'tidal-lab/wharf'
export const openSample = 'tidal-lab/almanac'
export function mockGithub() {
  const state = { calls: [], repoId: 89, selected: true, source: '# Tide model\nscale = 7\nsteps = 309', user: 37 }
  state.fetch = async (url, init) => {
    const endpoint = new URL(url)
    state.calls.push({ url, init })
    if (url === 'https://github.com/login/oauth/access_token') {
      const params = new URLSearchParams(init.body)
      if (params.get('grant_type') === 'refresh_token') return Response.json({ access_token: 'renewed', refresh_token: 'fresh', expires_in: 28800 })
      return Response.json({ access_token: 'first-access', refresh_token: 'first-refresh', expires_in: state.expire ? 1 : 28800 })
    }
    if (endpoint.origin !== 'https://api.github.com' || init.redirect !== 'error' || (init.method ?? 'GET') !== 'GET') throw new Error('unexpected request')
    if (![pat, 'first-access', 'renewed'].includes(init.headers.Authorization.slice(7))) return Response.json({ message: init.headers.Authorization }, { status: 401 })
    const repo = { id: state.repoId, full_name: sample, private: true, default_branch: 'release/paper' }
    const path = endpoint.pathname
    if (path === '/user') return Response.json({ id: state.user, login: 'pylon' })
    if (path === '/user/installations') return Response.json({ total_count: 1, installations: [{ id: 71, account: { login: 'tidal-lab' } }] })
    if (path === '/user/installations/71/repositories') {
      const page = Number(endpoint.searchParams.get('page'))
      const target = state.repoPage ?? 1
      const repositories = page < target ? Array.from({ length: 100 }, (_, i) => ({
        id: page * 100 + i, full_name: 'tidal-lab/survey-' + page + '-' + i, private: true,
      })) : page === target && state.selected ? [repo] : []
      return Response.json({ total_count: (target - 1) * 100 + Number(state.selected), repositories })
    }
    const isPublic = path.startsWith('/repos/' + openSample)
    const root = '/repos/' + (isPublic ? openSample : sample)
    if (path === root) return Response.json(isPublic ? { ...repo, id: 106, full_name: openSample, private: false } : repo)
    if (path === root + '/git/ref/heads/release/paper') return Response.json({ object: { type: 'commit', sha: commit } })
    if (endpoint.searchParams.get('ref') === commit) {
      if (path === root + '/contents') return Response.json([{ name: 'fit.py', type: 'file', size: 30, download_url: 'https://example.org/temp?token=private' }])
      if (path === root + '/contents/fit.py') {
        await state.pause?.()
        return Response.json({ type: 'file', encoding: 'base64', content: Buffer.from(state.source).toString('base64'), size: Buffer.byteLength(state.source) })
      }
    }
    return Response.json({ message: 'unknown fixture request' }, { status: 404 })
  }
  return state
}
