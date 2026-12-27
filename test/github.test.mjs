import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { invalidateSessions } from '../lib/auth.mjs'
import { statSync } from 'node:fs'
import { boot, client, waitFor } from './helpers.mjs'
import { githubEnv, mockGithub, sample, openSample, pat, commit } from './github-fixture.mjs'
import { startMockLlm } from './mock-llm.mjs'

const bearer = connection => ({ authorization: 'Bearer ' + connection.token })
const grant = async (person, projectId, scope = 'agent') => (await person.post('/api/tokens', { name: 'Beacon', projectId, scope })).data
const noAccess = { builtin: false, agents: [] }
async function setup(t, env = {}) {
  const remote = mockGithub()
  const app = await boot(env, { githubFetch: remote.fetch })
  t.after(() => app.stop())
  const me = client(app.base)
  const user = await me.register('quay-reader@example.org')
  const project = async name => (await me.post('/api/projects', { name, template: 'blank' })).data.id
  const paper = await project('Hydrodynamics')
  const root = '/api/projects/' + paper + '/github'
  const agent = await grant(me, paper)
  const call = (name, input = {}, who = agent, id = paper) => me.post('/api/sdk/projects/' + id + '/tools/github_' + name, input, bearer(who))
  const link = (fields = {}) => me.post(root + '/bindings', { name: sample, token: pat, builtin: false, agents: [agent.id], ...fields })
  return { app, me, user, project, paper, root, agent, call, link, remote }
}

test('a private repository is readable only by the selected connection in this paper over MCP and SDK', async t => {
  const { app, me, paper, project, root, agent, call, link, remote } = await setup(t)
  const other = await grant(me, paper)
  const full = await grant(me, undefined, 'full')
  const second = await project('Shoreline')
  const unrelated = await grant(me, second)
  const guest = client(app.base)
  const member = await guest.register('signal-author@example.org')
  const invite = (await me.post('/api/projects/' + paper + '/invites', { role: 'editor' })).data.token
  await guest.post('/api/invites/' + invite + '/accept')
  const outside = await grant(guest, paper)
  assert.equal((await me.call('GET', root, undefined, bearer(full))).status, 403)
  assert.equal((await me.post(root + '/bindings', {}, bearer(agent))).status, 403)
  assert.equal((await me.post(root + '/bindings', {}, { 'x-csrf-token': 'bad' })).status, 403)
  assert.equal((await link({ name: 'other/../secrets' })).status, 400)
  assert.equal((await link({ token: 'classic-token' })).status, 400)
  assert.equal(remote.calls.length, 0)
  const invalid = await link({ token: 'github_pat_bad' })
  assert.equal(invalid.status, 403)
  assert.doesNotMatch(JSON.stringify(invalid.data), /github_pat_/)
  for (const token of [unrelated, outside]) assert.equal((await link({ agents: [token.id] })).status, 403)
  assert.equal((await me.get(root)).data.bindings.length, 0)
  const linked = await link()
  assert.equal(linked.status, 201, JSON.stringify(linked.data))
  const binding_id = linked.data.id
  assert.equal((await link()).status, 409)
  const input = { binding_id, path: 'fit.py', start_line: 2, end_line: 2 }
  const url = root + '/bindings/' + binding_id
  const state = (await me.get(root)).data
  assert.equal(state.bindings[0].name, sample)
  assert.equal(state.bindings[0].private, true)
  assert.doesNotMatch(JSON.stringify(state), /github_pat_|secret/)
  assert.doesNotMatch(app.sql.get('SELECT secret FROM github_bindings').secret, /github_pat_/)
  assert.equal(statSync(app.dataDir + '/github.key').mode & 0o777, 0o600)
  assert.equal((await guest.get(root)).data.bindings.length, 0)
  assert.equal((await guest.patch(url, { agents: [outside.id], builtin: true })).status, 404)
  assert.equal((await me.call('DELETE', url, undefined, bearer(full))).status, 403)
  for (const connection of [other, full, outside]) {
    assert.deepEqual((await call('repositories', {}, connection)).data.repositories, [])
    assert.equal((await call('read_file', input, connection)).status, 403)
  }
  assert.equal((await call('read_file', input, agent, second)).status, 403)
  assert.equal((await call('read_file', input, full, second)).status, 403)
  assert.equal((await call('repositories')).data.repositories[0].id, binding_id)
  const list = await call('list_directory', { binding_id })
  assert.equal(list.data.commit, commit)
  assert.deepEqual(list.data.entries, [{ name: 'fit.py', type: 'file', size: 30 }])
  const rpc = await me.post('/api/sdk/mcp', { jsonrpc: '2.0', method: 'tools/call', id: 1,
    params: { name: 'github_read_file', arguments: input } }, { ...bearer(agent), accept: 'application/json, text/event-stream' })
  const receipt = JSON.parse(rpc.data.result.content[0].text)
  assert.equal(receipt.content, 'scale = 7')
  assert.equal(receipt.commit, commit)
  assert.equal(app.sql.get("SELECT COUNT(*) n FROM ai_use WHERE target LIKE 'github_%'").n, 0)
  for (const path of ['..', 'src/../../readme', '/file', 'dir\\file', 'a//b']) assert.equal((await call('read_file', { binding_id, path })).status, 400)
  assert.equal((await call('read_file', { ...input, ref: 'other' })).status, 400)
  remote.source = 'abc\0xyz'
  assert.equal((await call('read_file', input)).status, 400)
  remote.source = 'b'.repeat(1024 * 1024 + 1)
  assert.equal((await call('read_file', input)).status, 413)
  remote.repoId++
  assert.equal((await me.post(url + '/verify')).status, 403)
  remote.repoId--
  assert.equal((await me.post(url + '/verify')).data.commit, commit)
  await me.patch(url, { ...noAccess, agents: [other.id] })
  assert.equal((await call('read_file', input)).status, 403)
  assert.equal((await call('repositories', {}, other)).data.repositories.length, 1)
  await me.del('/api/tokens/' + other.id)
  assert.deepEqual((await me.get(root)).data.bindings[0].agents, [])
  await me.del(url)
  assert.equal(app.sql.get('SELECT COUNT(*) n FROM github_bindings').n, 0)
  const guestLink = await guest.post(root + '/bindings', { name: sample, token: pat, builtin: false, agents: [outside.id] })
  assert.equal(guestLink.status, 201)
  await me.patch('/api/projects/' + paper + '/members/' + member.id, { role: 'viewer' })
  assert.equal((await guest.get(root)).status, 403)
  assert.equal(app.sql.get('SELECT COUNT(*) n FROM github_bindings').n, 0)
})

test('App OAuth uses one-time session state, PKCE, refresh, live installation access and global disconnect', async t => {
  const { me, root, remote, call, agent, app, link } = await setup(t, githubEnv)
  const begin = async () => new URL((await me.post(root + '/authorize')).data.url).searchParams
  const callback = params => '/api/github/callback?code=stub&state=' + params.get('state')
  const params = await begin()
  assert.equal(params.get('redirect_uri'), app.base + '/api/github/callback')
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.equal((await me.get(callback(params) + 'x')).status, 403)
  const second = client(app.base)
  await second.post('/api/auth/login', { email: 'quay-reader@example.org', password: 'correct horse battery' })
  assert.equal((await second.get(callback(params))).status, 403)
  assert.equal(remote.calls.length, 0)
  remote.expire = true
  const connected = await me.get(callback(params))
  assert.equal(connected.status, 200, connected.data.toString())
  const body = new URLSearchParams(remote.calls[0].init.body)
  assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), params.get('code_challenge'))
  assert.equal((await me.get(callback(params))).status, 403)
  assert.equal((await me.get(root)).data.account.login, 'pylon')
  assert.doesNotMatch(JSON.stringify(app.sql.get('SELECT * FROM github_accounts')), /first-access|first-refresh/)
  const [a,b] = await Promise.all([me.get(root + '/installations'), me.get(root + '/repositories?installation=71')])
  assert.equal(a.data.items[0].id, 71)
  assert.equal(b.data.items[0].name, sample)
  assert.equal(remote.calls.filter(c => c.init.body?.includes('grant_type=refresh_token')).length, 1)
  const binding = { name: sample, repo_id: 89, installation: 71, page: 1, builtin: false, agents: [agent.id] }
  assert.equal((await me.post(root + '/bindings', { ...binding, repo_id: 999 })).status, 403)
  const saved = await me.post(root + '/bindings', binding)
  assert.equal(saved.status, 201, JSON.stringify(saved.data))
  const input = { binding_id: saved.data.id, path: 'fit.py' }
  assert.equal((await call('read_file', input)).data.content, remote.source)
  // 安装列表变化后，仓库的页码可变。重新定位不能放宽 ID、名称或安装范围的检查。
  for (const page of [3, 1, 2]) {
    remote.repoPage = page
    assert.equal((await call('read_file', input)).data.content, remote.source)
    assert.equal(app.sql.get('SELECT page FROM github_bindings WHERE id=?', saved.data.id).page, page)
  }
  remote.selected = false
  assert.equal((await call('read_file', input)).status, 403)
  remote.user++
  assert.equal((await me.get(callback(await begin()))).status, 409)
  assert.equal((await me.del('/api/github/account')).status, 200)
  assert.equal((await call('read_file', input)).status, 403)
  assert.equal((await me.get(root)).data.bindings.length, 0)
  assert.equal((await link()).status, 201)
  await me.del('/api/github/account')
  assert.equal((await me.get(root)).data.bindings.length, 1)
})

test('revoking access during a read discards the in-flight result', async t => {
  const { remote, me, root, call, link } = await setup(t)
  const { data: { id } } = await link()
  const entered = Promise.withResolvers()
  const finish = Promise.withResolvers()
  remote.pause = () => { entered.resolve(); return finish.promise }
  const pending = call('read_file', { binding_id: id, path: 'fit.py' })
  await entered.promise
  await me.patch(root + '/bindings/' + id, noAccess)
  finish.resolve()
  assert.equal((await pending).status, 403)
})

test('built-in access requires explicit authorization and a direct browser turn, with no raw tool replay', async t => {
  const llm = await startMockLlm()
  t.after(() => llm.close())
  const { me, paper, root, link, app } = await setup(t, { MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'stub', DEEPSEEK_BASE_URL: llm.url })
  const { data: { id } } = await link({ agents: [], builtin: true })
  const run = async (headers, authorized) => {
    llm.requests.splice(0)
    llm.queue({ quiet: true, steps: [{ tool: 'github_read_file', unadvertised: !authorized, input: { path: 'fit.py', binding_id: id } }], final: 'Checked.' })
    const result = await me.post('/api/projects/' + paper + '/agent/messages', { text: 'Check repository', fromBrowser: true }, headers)
    assert.equal(result.status, 202)
    await waitFor(() => !app.agent.isBusy(paper, app.sql.get('SELECT id FROM users').id))
    assert.equal(llm.requests[0].body.tools.some(t => t.name === 'github_read_file'), authorized)
    assert.equal(JSON.stringify(llm.requests).includes('scale = 7'), authorized)
    assert.doesNotMatch(JSON.stringify(llm.requests), /github_pat_/)
    const chat = await me.get('/api/projects/' + paper + '/agent')
    assert.equal(chat.status, 200)
    assert.doesNotMatch(JSON.stringify(chat.data), /scale = 7|fit\.py/)
  }
  await run({}, true)
  assert.equal((await me.get('/api/projects/' + paper + '/agent')).data.githubGrants.builtin, 1)
  await run({}, true)
  assert.match(JSON.stringify(llm.requests[0].body.messages), /Checked\./)
  assert.doesNotMatch(JSON.stringify(llm.requests[0].body.messages), /scale = 7|fit\.py/)
  await run(bearer(await grant(me, paper, 'full')), false)
  await me.patch(root + '/bindings/' + id, noAccess)
  await run({}, false)
})

test('a password reset removes GitHub credentials and all project links', async t => {
  const { me, app, root, link, user } = await setup(t, githubEnv)
  const state = new URL((await me.post(root + '/authorize')).data.url).searchParams.get('state')
  await me.get('/api/github/callback?code=stub&state=' + state)
  assert.equal((await link()).status, 201)
  assert.equal(app.sql.get('SELECT COUNT(*) n FROM github_accounts').n, 1)
  invalidateSessions(app.sql, user.id, { revokeTokens: true })
  for (const table of ['github_accounts', 'github_bindings', 'github_agents']) {
    assert.equal(app.sql.get('SELECT COUNT(*) n FROM ' + table).n, 0)
  }
})

test('DeepSeek Harness can use an explicitly authorized GitHub repository over loopback MCP', { timeout: 100000 }, async t => {
  const { dshAvailable } = await import('../lib/agent/dsh.mjs')
  const { readConfig } = await import('../lib/config.mjs')
  const support = await dshAvailable(readConfig({}))
  if (!support.ok) return t.skip(support.reason)
  const llm = await startMockLlm()
  t.after(() => llm.close())
  const { me, user, paper, link, app } = await setup(t, { MIRALEAF_AI_BACKEND: 'dsh', DEEPSEEK_API_KEY: 'stub', DEEPSEEK_BASE_URL: llm.url })
  const { data: { id } } = await link({ agents: [], builtin: true })
  llm.queue({ quiet: true, steps: [{ tool: 'github_read_file', input: { path: 'fit.py', binding_id: id } }], final: 'Verified.' })
  const response = await me.post('/api/projects/' + paper + '/agent/messages', { text: 'Check the linked repository.' })
  assert.equal(response.status, 202)
  await waitFor(() => !app.agent.isBusy(paper, user.id), 90000, 100)
  const chat = await me.get('/api/projects/' + paper + '/agent')
  assert.equal(chat.data.messages.at(-1).content.text, 'Verified.')
  assert.match(JSON.stringify(llm.requests.map(r => r.body.messages)), /scale = 7/)
  assert.doesNotMatch(JSON.stringify(llm.requests), /github_pat_/)
  assert.equal(app.mcp.grants.size, 0)
})

test('public and private bindings can have different grants, and project deletion cleans up both', async t => {
  const { me, paper, root, call, app, link, agent } = await setup(t)
  const other = await grant(me, undefined)
  const privateRepo = await link()
  const publicRepo = await link({ name: openSample, agents: [other.id], builtin: true })
  assert.equal(publicRepo.status, 201)
  assert.equal((await me.get(root)).data.bindings.length, 2)
  const chat = (await me.get('/api/projects/' + paper + '/agent')).data
  assert.deepEqual(chat.githubGrants, { [agent.id]: 1, [other.id]: 1, builtin: 1 })
  const visible = (await call('repositories', {}, other)).data.repositories
  assert.deepEqual(visible.map(r => [r.name, r.private]), [[openSample, false]])
  assert.equal((await call('list_directory', { binding_id: privateRepo.data.id }, other)).status, 403)
  assert.equal((await call('list_directory', { binding_id: publicRepo.data.id })).status, 403)
  assert.equal((await call('list_directory', { binding_id: publicRepo.data.id }, other)).data.commit, commit)
  const clone = await me.post('/api/projects/' + paper + '/clone', { name: 'Other draft' })
  assert.equal(clone.status, 201)
  assert.deepEqual((await me.get('/api/projects/' + clone.data.id + '/github')).data.bindings, [])
  await me.del('/api/projects/' + paper)
  assert.equal(app.sql.get('SELECT COUNT(*) n FROM github_bindings').n, 0)
  assert.equal(app.sql.get('SELECT COUNT(*) n FROM github_agents').n, 0)
})
