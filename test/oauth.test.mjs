import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { boot, client } from './helpers.mjs'

/**
 * OAuth on the MCP endpoint (lib/oauth.mjs): an agent that knows only the
 * address is told where the metadata is, registers itself, sends the person to
 * the consent page, and gets an ordinary access token back — driven here by
 * the MCP SDK's own client, as an MCP client such as Claude Code does it, and
 * by the one-file SDK's `connect`.
 */

/** What an MCP client keeps between the steps, and the browser step done by the signed-in person. */
function provider(redirectUrl, approve) {
  const kept = {}
  return {
    kept,
    get redirectUrl() { return redirectUrl },
    get clientMetadata() { return { client_name: 'Claude Code', redirect_uris: [redirectUrl], grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none' } },
    clientInformation: () => kept.client,
    saveClientInformation: info => { kept.client = info },
    tokens: () => kept.tokens,
    saveTokens: tokens => { kept.tokens = tokens },
    saveCodeVerifier: verifier => { kept.verifier = verifier },
    codeVerifier: () => kept.verifier,
    redirectToAuthorization: async url => { kept.code = await approve(url) },
  }
}

test('OAuth discovery and consent preserve an explicitly configured legacy origin', async t => {
  const legacy = 'https://previous.example.org'
  const host = new URL(legacy).host
  const app = await boot({ MIRALEAF_PUBLIC_URL_ALIASES: legacy })
  t.after(() => app.stop())
  const alice = client(app.base)
  await alice.register('alias-oauth@example.com', 'Alice')
  const { data: registration } = await alice.post('/oauth/register', { redirect_uris: ['http://localhost/callback'] })
  const query = {
    response_type: 'code', client_id: registration.client_id, redirect_uri: 'http://localhost/callback',
    code_challenge: 'a'.repeat(43), code_challenge_method: 'S256',
  }
  // fetch 以目标 URL 生成 Host，使用 HTTP 客户端模拟反向代理转发的 Host。
  const throughProxy = (path, hostname = host, body) => new Promise((resolve, reject) => {
    const req = request(app.base + path, {
      method: body ? 'POST' : 'GET',
      headers: { host: hostname, cookie: alice.cookie, 'x-csrf-token': alice.csrf, 'content-type': 'application/json' },
    }, res => {
      let data = ''
      res.setEncoding('utf8').on('data', chunk => { data += chunk })
      res.on('end', () => {
        try {
          assert.equal(res.statusCode, 200)
          resolve(JSON.parse(data))
        } catch (error) { reject(error) }
      }).on('error', reject)
    }).on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
  const metadata = await throughProxy('/.well-known/oauth-authorization-server')
  assert.equal(metadata.issuer, legacy)
  const resource = await throughProxy('/.well-known/oauth-protected-resource/api/sdk/mcp')
  assert.equal(resource.resource, legacy + '/api/sdk/mcp')
  assert.deepEqual(resource.authorization_servers, [legacy])
  const denied = await throughProxy('/api/oauth/authorize', host, { ...query, approve: false })
  assert.equal(new URL(denied.redirect).searchParams.get('iss'), legacy)
  const foreign = await throughProxy('/.well-known/oauth-authorization-server', 'foreign.example.org')
  assert.equal(foreign.issuer, app.base)
})

test('本地项目授权按用户、项目和客户端名称提示重复，允许多设备，撤销只影响一条凭证', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('nearby-grants@example.org')
  const create = async name => (await user.post('/api/projects', { name, template: 'blank' })).data.id
  const project = await create('Sand')
  const other = await create('Dune')
  const resource = id => `${app.base}/api/sdk/projects/${id}/mcp`
  const verifier = 'k'.repeat(64)
  async function register(port, name = 'Codex') {
    const redirect_uri = typeof port === 'number' ? `http://localhost:${port}/callback` : port
    const { data: { client_id } } = await user.post('/oauth/register', { client_name: name, redirect_uris: [redirect_uri] })
    return { response_type: 'code', redirect_uri, client_id, resource: resource(project), code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') }
  }
  const recent = async request => (await user.get('/api/oauth/authorize?' + new URLSearchParams(request))).data.recentGrant
  const approve = async (params, check_recent = true) => (await user.post('/api/oauth/authorize', { ...params, approve: true, check_recent })).data
  async function exchange({ client_id, redirect_uri }, { redirect }) {
    const code = new URL(redirect).searchParams.get('code')
    const reply = await user.post('/oauth/token', { grant_type: 'authorization_code', code, client_id, redirect_uri, code_verifier: verifier })
    assert.equal(reply.status, 200)
    return reply.data.access_token
  }
  const first = await register(38211)
  const second = await register(38212)
  assert.equal(await recent(second), false)
  const allowed = await approve(first)
  // 第二个窗口先打开、后提交。第一个窗口仍在等客户端换取令牌。
  assert.deepEqual(await approve(second), { recentGrant: true })
  assert.equal(app.sql.get('SELECT count(*) n FROM oauth_codes').n, 1)
  const original = await exchange(first, allowed)
  const originalId = (await user.get('/api/tokens')).data[0].id
  assert.equal(await recent(second), true)
  const colleague = client(app.base)
  const member = await colleague.register('second-grants@example.org')
  app.sql.run('INSERT INTO members (project_id,user_id,role) VALUES (?,?,?)', project, member.id, 'viewer')
  assert.equal((await colleague.get('/api/oauth/authorize?' + new URLSearchParams(second))).data.recentGrant, false)
  assert.equal(await recent({ ...second, resource: resource(other) }), false)
  assert.equal(await recent({ ...second, resource: app.base + '/api/sdk/mcp' }), false)
  assert.equal(await recent(await register(38213, 'Other client')), false)
  assert.equal(await recent(await register('https://elsewhere.example/callback')), false)
  const denied = await user.post('/api/oauth/authorize', { ...second, approve: false, check_recent: true })
  assert.equal(new URL(denied.data.redirect).searchParams.get('error'), 'access_denied')
  assert.equal((await user.get('/api/tokens')).data.length, 1)
  const separate = await exchange(second, await approve(second, false))
  assert.notEqual(original, separate)
  const init = token => fetch(resource(project), {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
      ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { clientInfo: { name: 'trial', version: '1' }, capabilities: {}, protocolVersion: '2025-03-26' } }),
  })
  assert.match((await (await init()).json()).error, /sign in required/)
  assert.equal((await init(original)).status, 200)
  assert.equal((await user.del('/api/tokens/' + originalId)).status, 200)
  const invalid = await init(original)
  assert.equal(invalid.status, 401)
  assert.match((await invalid.json()).error, /invalid access token/)
  assert.equal((await init(separate)).status, 200)
  app.sql.run('UPDATE tokens SET created=? WHERE project_id=?', new Date(Date.now() - 11 * 60_000).toISOString(), project)
  assert.equal(await recent(second), false)
  assert.equal((await init(separate)).status, 200)
})

test('OAuth: discovery, registration, consent, token — as an MCP client and as the SDK does it', { timeout: 60_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const alice = client(app.base)
  await alice.register('alice-oauth@example.com', 'Alice')
  const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'blank' })
  const endpoint = `${app.base}/api/sdk/projects/${projectId}/mcp`

  /** The person in their browser: the consent page reads the request, they allow it, the browser goes to the redirect. */
  const approve = async (url, choice = {}) => {
    const params = Object.fromEntries(new URL(url).searchParams)
    const { status, data } = await alice.get(`/api/oauth/authorize?${new URLSearchParams(params)}`)
    assert.equal(status, 200, JSON.stringify(data))
    const decided = await alice.post('/api/oauth/authorize', { ...params, approve: true, chosen_scope: 'agent', ...choice })
    return new URL(decided.data.redirect).searchParams.get('code')
  }

  await t.test('the endpoint says where to authorise; the metadata names the server', async () => {
    const refused = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    assert.equal(refused.status, 401)
    assert.equal(refused.headers.get('www-authenticate'), `Bearer resource_metadata="${app.base}/.well-known/oauth-protected-resource/api/sdk/projects/${projectId}/mcp"`)
    const resource = await (await fetch(`${app.base}/.well-known/oauth-protected-resource/api/sdk/projects/${projectId}/mcp`)).json()
    assert.deepEqual([resource.resource, resource.authorization_servers], [endpoint, [app.base]])
    const server = await (await fetch(`${app.base}/.well-known/oauth-authorization-server`)).json()
    assert.deepEqual([server.issuer, server.code_challenge_methods_supported, server.token_endpoint_auth_methods_supported], [app.base, ['S256'], ['none']])
    assert.equal((await fetch(`${app.base}/.well-known/oauth-protected-resource/elsewhere`)).status, 404)
  })

  const checkConnection = async (address, consent) => {
    const redirect = 'http://localhost:43123/callback'
    const auth = provider(redirect, consent)
    const first = new Client({ name: 'claude-code', version: '2.1.316' })
    await assert.rejects(first.connect(new StreamableHTTPClientTransport(new URL(address), { authProvider: auth })), error => error instanceof UnauthorizedError)
    assert.ok(auth.kept.client?.client_id && auth.kept.code)
    const transport = new StreamableHTTPClientTransport(new URL(address), { authProvider: auth })
    await transport.finishAuth(auth.kept.code)
    assert.match(auth.kept.tokens.access_token, /^ml_/)
    const mcp = new Client({ name: 'claude-code', version: '2.1.316' })
    await mcp.connect(transport)
    const { tools: listedTools } = await mcp.listTools()
    const proposal = listedTools.find(tool => tool.name === 'propose_edit')
    assert.equal(proposal.annotations.readOnlyHint, false)
    assert.ok(proposal.inputSchema.properties.edits.items.properties.old_text.description)
    assert.equal(listedTools.find(tool => tool.name === 'read_file').annotations.readOnlyHint, true)
    const tools = listedTools.map(tool => tool.name)
    assert.ok(tools.includes('propose_edit') && !tools.includes('accept_proposal'), 'an agent token by default')
    await mcp.close()
    // The token is the person's, named after the client, bound to the selected project, and listed for revoking.
    const listed = (await alice.get('/api/tokens')).data.find(token => token.name === 'Claude Code')
    assert.deepEqual([listed.scope, listed.projectId], ['agent', projectId])
    await alice.del(`/api/tokens/${listed.id}`)
    assert.equal((await fetch(`${app.base}/api/sdk`, { headers: { authorization: `Bearer ${auth.kept.tokens.access_token}` } })).status, 401)
  }
  await t.test('账号级 MCP 只提供可执行的引导，能直接列出文献集和订阅', async () => {
    const url = new URL('/api/sdk/mcp', app.base)
    const auth = provider('https://example.test/mcp/callback', target => approve(target))
    const mcp = new Client({ name: 'account-probe', version: '1.0' })
    const open = () => new StreamableHTTPClientTransport(url, { authProvider: auth })
    await assert.rejects(mcp.connect(open()), error => error instanceof UnauthorizedError)
    const authorized = open()
    await authorized.finishAuth(auth.kept.code)
    await mcp.connect(authorized)
    try {
      const tools = new Set((await mcp.listTools()).tools.map(tool => tool.name))
      assert.ok(!tools.has('project_overview') && tools.has('library_collections') && tools.has('subscription_list'))
      const prompts = (await mcp.listPrompts()).prompts.map(entry => entry.name)
      const resource = (await mcp.readResource({uri:'miraleaf://guide'})).contents[0].text
      const index = (await mcp.callTool({ name:'guide', arguments:{} })).content[0].text
      assert.equal(index, resource)
      for (const text of [mcp.getInstructions(), resource]) {
        assert.match(text, /subscription_list/)
        assert.match(text, /library_collections/)
        assert.doesNotMatch(text, /project_overview|propose_edit|read_file|compile_project/)
      }
      assert.deepEqual(prompts, ['library','read','subscriptions'])
      for (const topic of prompts) {
        const guide = await mcp.callTool({name:'guide', arguments:{topic}})
        assert.equal(guide.isError, false)
        assert.doesNotMatch(guide.content[0].text,/project_overview|propose_edit|read_file|compile_project/)
        for (const name of guide.content[0].text.match(/\b[a-z]+_\w+\b/g) ?? []) {
          assert.ok(tools.has(name), 'Guide mentions an unavailable tool: ' + name)
        }
      }
      for (const name of ['library_collections','subscription_list']) {
        const result = await mcp.callTool({name, arguments:{}})
        assert.equal(result.isError, false, result.content[0].text)
      }
    } finally { await mcp.close() }
  })
  await t.test('an MCP client connects with nothing but the address', () => checkConnection(endpoint, approve))
  await t.test('the registry endpoint offers project tools after choosing a project at consent', () =>
    checkConnection(`${app.base}/api/sdk/mcp`, url => approve(url, { project_id: projectId })))

  await t.test('the directory address uses the project chosen during OAuth consent', async () => {
    const url = new URL('/api/sdk/mcp', app.base)
    const auth = provider('https://claude.ai/api/mcp/auth_callback', target => approve(target, { project_id: projectId }))
    const mcp = new Client({ name: 'directory-test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(url, { authProvider: auth })
    await assert.rejects(mcp.connect(transport), error => error instanceof UnauthorizedError)
    const authorized = new StreamableHTTPClientTransport(url, { authProvider: auth })
    await authorized.finishAuth(auth.kept.code)
    await mcp.connect(authorized)
    try {
      const tools = (await mcp.listTools()).tools
      assert.ok(tools.some(tool => tool.name === 'read_file' && tool.annotations?.readOnlyHint))
      assert.ok(tools.some(tool => tool.name === 'propose_edit' && tool.annotations?.readOnlyHint === false))
      assert.ok(!tools.some(tool => tool.name === 'accept_proposal' || tool.name === 'library_remove'))
      const read = await mcp.callTool({ name: 'read_file', arguments: { path: 'main.tex' } })
      assert.equal(read.isError, false)
      assert.match(read.content[0].text, /documentclass/)
    } finally {
      await mcp.close()
    }
  })

  await t.test('native OAuth clients can choose a new loopback port for each session', async () => {
    const loopbackHosts = ['localhost', '127.0.0.1', '[::1]']
    const registered = loopbackHosts.map(host => `http://${host}/callback?flow=mcp`)
    const response = await fetch(`${app.base}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Desktop connector', redirect_uris: registered }),
    })
    assert.equal(response.status, 201)
    const { client_id } = await response.json()
    const code_verifier = 'v'.repeat(64)
    const params = { response_type: 'code', client_id, code_challenge: createHash('sha256').update(code_verifier).digest('base64url'), code_challenge_method: 'S256' }
    const inspect = redirect_uri => alice.get(`/api/oauth/authorize?${new URLSearchParams({ ...params, redirect_uri })}`)
    for (const host of loopbackHosts) {
      const redirect_uri = `http://${host}:43123/callback?flow=mcp`
      const consent = await inspect(redirect_uri)
      assert.deepEqual([consent.status, consent.data.local, consent.data.redirect], [200, true, `http://${host}:43123`])
    }
    assert.equal((await inspect('http://localhost:43123/callback?flow=another')).status, 400)
    assert.equal((await inspect('http://localhost:43123/different?flow=mcp')).status, 400)

    const redirect_uri = 'http://localhost:43123/callback?flow=mcp'
    const authorize = async () => {
      const decision = await alice.post('/api/oauth/authorize', { ...params, redirect_uri, approve: true, project_id: projectId })
      assert.equal(decision.status, 200)
      const redirect = new URL(decision.data.redirect)
      assert.equal(redirect.port, '43123')
      assert.equal(redirect.searchParams.get('flow'), 'mcp')
      return redirect.searchParams.get('code')
    }
    const exchange = (code, redirect) => fetch(`${app.base}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id, code_verifier, redirect_uri: redirect }),
    })
    assert.equal((await exchange(await authorize(), registered[0])).status, 400, 'exchanging a code needs the redirect used for consent')
    const granted = await exchange(await authorize(), redirect_uri)
    assert.equal(granted.status, 200)
    assert.equal((await granted.json()).scope, 'agent')
  })

  await t.test('what is refused: other redirects, a wrong verifier, a code used twice, a refusal', async () => {
    const register = body => fetch(`${app.base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal((await register({ client_name: 'x', redirect_uris: ['http://evil.example/callback'] })).status, 400)
    const made = await (await register({ client_name: 'Codex', redirect_uris: ['http://127.0.0.1:5555/cb'] })).json()
    const verifier = 'v'.repeat(64)
    const params = { response_type: 'code', client_id: made.client_id, redirect_uri: 'http://127.0.0.1:5555/cb', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's1' }
    // A redirect the client did not register is not sent anything.
    assert.equal((await alice.get(`/api/oauth/authorize?${new URLSearchParams({ ...params, redirect_uri: 'http://127.0.0.1:5555/other' })}`)).status, 400)
    // Signed out, the consent route answers nothing.
    assert.equal((await fetch(`${app.base}/api/oauth/authorize?${new URLSearchParams(params)}`)).status, 401)
    const token = body => fetch(`${app.base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
    const code = new URL((await alice.post('/api/oauth/authorize', { ...params, approve: true })).data.redirect).searchParams.get('code')
    const wrong = await token({ grant_type: 'authorization_code', code, redirect_uri: params.redirect_uri, client_id: made.client_id, code_verifier: 'w'.repeat(64) })
    assert.deepEqual([wrong.status, (await wrong.json()).error], [400, 'invalid_grant'])
    // The code was used by that attempt: the right verifier comes too late.
    assert.equal((await token({ grant_type: 'authorization_code', code, redirect_uri: params.redirect_uri, client_id: made.client_id, code_verifier: verifier })).status, 400)
    // Full access is for one project, never the whole account: a link anyone can make must not give that away in a click.
    assert.equal((await alice.post('/api/oauth/authorize', { ...params, approve: true, chosen_scope: 'full' })).status, 400)
    assert.equal((await alice.post('/api/oauth/authorize', { ...params, scope: 'full', approve: true, chosen_scope: 'full', project_id: null })).status, 400)
    const fresh = new URL((await alice.post('/api/oauth/authorize', { ...params, approve: true, chosen_scope: 'full', project_id: projectId })).data.redirect).searchParams.get('code')
    const granted = await (await token({ grant_type: 'authorization_code', code: fresh, redirect_uri: params.redirect_uri, client_id: made.client_id, code_verifier: verifier })).json()
    assert.deepEqual([granted.token_type, granted.scope], ['Bearer', 'full'])
    const bound = { authorization: `Bearer ${granted.access_token}` }
    assert.deepEqual([(await fetch(`${app.base}/api/projects/${projectId}`, { headers: bound })).status, (await fetch(`${app.base}/api/projects`, { headers: bound })).status, (await fetch(`${app.base}/api/tokens`, { headers: bound })).status], [200, 403, 403])
    const projectUrl = app.base + '/api/projects/' + projectId
    const sdkUrl = app.base + '/api/sdk/projects/' + projectId
    const catalog = await (await fetch(sdkUrl + '/tools', { headers: bound })).json()
    assert.ok(catalog.some(tool => tool.name === 'propose_edit'))
    assert.ok(!catalog.some(tool => ['accept_proposal', 'reject_proposal', 'project_library'].includes(tool.name)))
    for (const action of ['accept', 'reject']) {
      for (const url of [sdkUrl + '/tools/' + action + '_proposal', projectUrl + '/proposals/pending/' + action, projectUrl + '/file-proposals/pending/' + action]) {
        assert.equal((await fetch(url, { method: 'POST', headers: bound })).status, 403)
      }
    }
    // The page never comes with full access chosen by the request, and a client on another site is shown as that site.
    const asked = (await alice.get(`/api/oauth/authorize?${new URLSearchParams({ ...params, scope: 'full' })}`)).data
    assert.deepEqual([asked.scope, asked.local, asked.redirect], ['agent', true, 'http://127.0.0.1:5555'])
    const remote = await (await register({ client_name: 'Claude Code', redirect_uris: ['https://elsewhere.example/cb'] })).json()
    const shown = (await alice.get(`/api/oauth/authorize?${new URLSearchParams({ ...params, client_id: remote.client_id, redirect_uri: 'https://elsewhere.example/cb', scope: 'full' })}`)).data
    assert.deepEqual([shown.scope, shown.local, shown.redirect], ['agent', false, 'https://elsewhere.example'])
    const denied = new URL((await alice.post('/api/oauth/authorize', { ...params, approve: false })).data.redirect)
    assert.deepEqual([denied.searchParams.get('error'), denied.searchParams.get('state'), denied.searchParams.get('code')], ['access_denied', 's1', null])
  })

  await t.test('the SDK: connect saves the token, doctor finds everything in order', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-connect-'))
    const saved = path.join(dir, 'config.json')
    process.env.MIRALEAF_CONFIG = saved
    try {
      const { connect, doctor, Miraleaf } = await import(`../sdk/miraleaf.mjs?connect=${Date.now()}`)
      const result = await connect(app.base, { project: projectId, name: 'Codex', authorize: async url => {
        const code = await approve(url)
        const redirect = new URL(new URL(url).searchParams.get('redirect_uri'))
        redirect.searchParams.set('code', code)
        redirect.searchParams.set('state', new URL(url).searchParams.get('state'))
        await fetch(redirect)
      } })
      assert.deepEqual([result.user, result.project, result.scope], ['Alice', projectId, 'agent'])
      assert.equal(fs.statSync(saved).mode & 0o777, 0o600)
      const stored = JSON.parse(fs.readFileSync(saved, 'utf8'))
      assert.deepEqual([stored.url, stored.project], [app.base, projectId])
      // The client and the doctor read what connect saved.
      const checks = await doctor({ url: stored.url, token: stored.token, project: stored.project })
      assert.ok(['node', 'server', 'oauth', 'token', 'project', 'mcp'].every(name => checks.find(check => check.name === name)?.ok), JSON.stringify(checks.filter(check => !check.ok)))
      assert.match(checks.find(check => check.name === 'mcp').found, /\d+ tools/)
      assert.equal((await new Miraleaf({ url: stored.url, token: stored.token }).whoami()).user.name, 'Alice')
      // A revoked token is what the doctor says it is.
      const listed = (await alice.get('/api/tokens')).data.find(token => token.name === 'Codex' && token.projectId === projectId)
      await alice.del(`/api/tokens/${listed.id}`)
      const after = await doctor({ url: stored.url, token: stored.token, project: stored.project })
      assert.match(after.find(check => check.name === 'token').fix, /revoked/)
    } finally {
      delete process.env.MIRALEAF_CONFIG
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
