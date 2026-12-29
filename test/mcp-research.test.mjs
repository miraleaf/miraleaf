import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import pathModule from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { unzipSync } from 'fflate'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { boot, client, desktopCompile, localCompiler, waitFor } from './helpers.mjs'
import { sampleFigure } from './paper-figure.mjs'
import { contentHash } from '../lib/model.mjs'

async function connect(t, base, user, { projectId, scope = 'agent', stdio = false, exportDir, token } = {}) {
  token ??= (await user.post('/api/tokens', { name: 'research-client', scope, projectId })).data.token
  assert.ok(token)
  const mcp = new Client({ name: 'research-test', version: '1' })
  const transport = stdio
    ? new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../sdk/miraleaf.mjs', import.meta.url)), 'mcp'],
      env: { ...process.env, MIRALEAF_URL: base, MIRALEAF_TOKEN: token, MIRALEAF_PROJECT: projectId, MIRALEAF_EXPORT_DIR: exportDir ?? '' } })
    : new StreamableHTTPClientTransport(new URL(base + '/api/sdk/mcp'), { requestInit: { headers: { authorization: 'Bearer ' + token } } })
  await mcp.connect(transport)
  t.after(() => mcp.close())
  const raw = (name, args = {}) => mcp.callTool({ name, arguments: args })
  const call = async (name, args = {}) => {
    const result = await raw(name, args)
    assert.equal(result.isError, false, name + ' ' + result.content[0].text.slice(0, 240))
    return JSON.parse(result.content[0].text.split('\n\n')[0])
  }
  const refused = async (name, args, pattern) => {
    const result = await raw(name, args)
    assert.equal(result.isError, true, name)
    assert.match(result.content[0].text, pattern)
  }
  return { call, raw, refused, mcp, token }
}

async function download(agent, format) {
  let offset = 0, sha256, report, size
  const chunks = []
  do {
    const result = await agent.raw('export_project', { format, offset, sha256, chunk_size: 8192 })
    assert.equal(result.isError, false, result.content[0].text)
    const meta = JSON.parse(result.content[0].text)
    sha256 ??= meta.sha256
    size ??= meta.size
    report ??= meta.report
    assert.equal(meta.offset, offset)
    assert.equal(meta.sha256, sha256)
    assert.equal(result.content[1].type, 'resource')
    chunks.push(Buffer.from(result.content[1].resource.blob, 'base64'))
    offset = meta.next_offset
  } while (offset !== null)
  const bytes = Buffer.concat(chunks)
  assert.equal(bytes.length, size)
  assert.equal(contentHash(bytes), sha256)
  return { bytes, report, chunks: chunks.length }
}

test('MCP from private research to cited manuscript, collaboration, export and desktop build', { timeout: 150000 }, async t => {
  const original = globalThis.fetch
  const now = new Date(Date.now() - 3600000).toISOString()
  // 自制的来源与图片。只有本机 Miraleaf 可以收到真实的网络请求。
  globalThis.fetch = async (url, options) => {
    const address = String(url?.url ?? url)
    if (address.startsWith('http://127.0.0.1:')) return original(url, options)
    if (address.startsWith('https://arxiv.org/')) return sampleFigure(address)
    if (address.startsWith('https://export.arxiv.org/')) return new Response(
      '<feed><entry><id>http://arxiv.org/abs/2605.98763v1</id><title>A world model for folded sails</title>' +
      '<author><name>Isla Willow</name><arxiv:affiliation>Oak Ferry Institute</arxiv:affiliation></author><published>' + now + '</published><updated>' + now +
      '</updated><summary>Our world model predicts the position of a folded sail in a tabletop tank.</summary></entry></feed>')
    return new Response('', { status: 404 })
  }
  t.after(() => { globalThis.fetch = original })
  const app = await boot()
  t.after(() => app.stop())
  const a = client(app.base), b = client(app.base)
  const author = await a.register('drift@paper.example', 'Drift')
  await b.register('kite@paper.example', 'Kite')
  const owner = await connect(t, app.base, a, { scope: 'full' })
  const partner = await connect(t, app.base, b, { scope: 'full' })
  const reader = await connect(t, app.base, a)
  const initial = await reader.call('subscription_plan', { message: '我想要世界模型相关的内容', time_zone: 'Asia/Shanghai' })
  assert.match(initial.config.query, /world model/)
  assert.ok(initial.nextArxivApiEstimateLocal)
  assert.equal(initial.status, 'awaiting_confirmation')
  const plan = await reader.call('subscription_plan', { message: '每天 09:30，最多 3 篇，只用 arxiv', draft_id: initial.draft_id })
  assert.deepEqual([plan.config.limit, plan.config.time, plan.config.weekday, plan.config.sources], [3, '09:30', -1, ['arxiv']])
  assert.equal(plan.config.query, initial.config.query)
  assert.deepEqual((await reader.call('subscription_list')).feeds, [])
  await reader.refused('subscription_confirm', { draft_id: initial.draft_id, confirm: true }, /expired/)
  await reader.refused('subscription_confirm', { draft_id: plan.draft_id }, /confirm/)
  await partner.refused('subscription_confirm', { draft_id: plan.draft_id, confirm: true }, /expired/)
  const { feed_id, next } = await reader.call('subscription_confirm', { draft_id: plan.draft_id, confirm: true })
  assert.ok(next > Date.now())
  await reader.refused('subscription_confirm', { draft_id: plan.draft_id, confirm: true }, /expired/)
  await reader.mcp.close()
  // 只提前到期时间。由真实的后台定时器接管，断开外部客户端也会送达。
  app.sql.run('UPDATE subscriptions SET next_run=? WHERE id=?', Date.now() - 1, feed_id)
  const issue = await waitFor(async () => {
    const data = await owner.call('subscription_issue', { feed_id, summary_only: true })
    assert.ok(!data.articles)
    return data.run && owner.call('subscription_issue', { feed_id, run_id: data.run_id })
  }, 35000, 500)
  assert.equal(issue.status, 'completed', JSON.stringify(issue.summary))
  assert.equal(issue.articles.length, 1, JSON.stringify(issue.summary))
  const inbox = await owner.call('subscription_inbox', { view: 'unread' })
  const dayView = await owner.call('subscription_inbox', { feed_id, sort:'daily', timeZone:'Asia/Tokyo' })
  assert.deepEqual(dayView.articles[0].institutions,['Oak Ferry Institute'])
  assert.equal((await owner.call('subscription_inbox',{feed_id,q:'oak ferry'})).articles.length,1)
  const delivered = issue.runs.find(r=>r.id===issue.run_id).finished
  assert.equal(dayView.articles[0].delivery_day,new Date(delivered+9*3600000).toISOString().slice(0,10))
  assert.equal(dayView.articles[0].date,now.slice(0,10))
  await owner.refused('subscription_share',{feed_id,action:'create'},/Confirm/)
  const link=await owner.call('subscription_share',{feed_id,action:'create',confirm:true})
  const preview=await partner.call('subscription_follow',{token:link.token})
  assert.equal(preview.papers[0].title,issue.articles[0].item.title)
  assert.equal((await partner.call('subscription_list')).feeds.length,0)
  const followed=await partner.call('subscription_follow',{token:link.token,confirm:true})
  assert.notEqual(followed.feed_id,feed_id)
  assert.equal((await owner.call('subscription_share',{feed_id,action:'status'})).followers,1)
  await owner.call('subscription_share',{feed_id,action:'revoke',confirm:true})
  await partner.refused('subscription_follow',{token:link.token},/no longer available/)
  await partner.call('subscription_delete',{feed_id:followed.feed_id,confirm:true})
  const article = { feed_id, article_id: inbox.articles[0].article_id }
  assert.equal(article.article_id, issue.articles[0].id)
  assert.equal((await owner.call('subscription_article', article)).item.title, 'A world model for folded sails')
  await partner.refused('subscription_figure', article, /not found/)
  await partner.refused('subscription_save', article, /not found/)
  await partner.refused('subscription_seen', { ids: [article.article_id], seen: true }, /not found/)
  const picture = await owner.raw('subscription_figure', article)
  const hasRenderer = await import('sharp').then(() => true, () => false)
  if (hasRenderer) {
    assert.equal(picture.content[1]?.type, 'image', picture.content[0].text)
    assert.equal(picture.content[1].mimeType, 'image/webp')
    assert.equal(Buffer.from(picture.content[1].data, 'base64').subarray(8, 12).toString(), 'WEBP')
  } else {
    assert.equal(JSON.parse(picture.content[0].text).status, 'link_only')
    assert.equal(picture.content.length, 1)
  }
  assert.match(picture.content[0].text, /Overview of the sail/)
  await owner.call('subscription_star', { ...article, starred: true })
  assert.equal((await owner.call('subscription_inbox', { view: 'later' })).articles.length, 1)
  await owner.call('subscription_seen', { ids: [article.article_id], seen: true })
  assert.equal((await owner.call('subscription_inbox', { view: 'unread' })).articles.length, 0)
  const saved = await owner.call('subscription_save', article)
  assert.equal((await owner.call('subscription_save', article)).item_id, saved.item_id)
  assert.equal((await owner.call('library_search')).total, 1)
  assert.equal((await partner.call('library_search')).total, 0)
  const run = await owner.call('subscription_run', { feed_id, confirm: true })
  const repeat = await waitFor(async () => {
    const data = await owner.call('subscription_issue', { feed_id, run_id: run.run_id })
    return data.run && data
  }, 15000, 200)
  assert.equal(repeat.status, 'completed')
  assert.equal(repeat.articles.length, 0)
  assert.equal((await owner.call('subscription_issue', { feed_id, run_id: issue.run })).articles[0].saved, saved.item_id)

  const { id: projectId } = await owner.call('project_create', { name: 'Folded sail study', confirm: true })
  const editor = await connect(t, app.base, a, { projectId, scope: 'full' })
  const exportDir = pathModule.join(app.dataDir, 'exports')
  const agent = await connect(t, app.base, a, { projectId, stdio: true, exportDir })
  const tools = (await agent.mcp.listTools()).tools
  assert.ok(tools.some(tool => tool.name === 'export_project_to_disk'))
  assert.ok(tools.some(tool => tool.name === 'subscription_figure'))
  assert.match((await agent.mcp.getPrompt({ name: 'subscriptions' })).messages[0].content.text, /subscription_confirm/)
  const { token } = await editor.call('project_invite', { role: 'editor', confirm: true })
  assert.equal((await partner.call('project_join', { token, confirm: true })).projectId, projectId)
  const coauthor = await connect(t, app.base, b, { projectId, scope: 'full' })
  await coauthor.refused('project_invite', { role: 'editor', confirm: true }, /owner role/)
  await coauthor.refused('subscription_article', article, /not found/)
  await agent.refused('subscription_delete', { feed_id, confirm: true }, /full/)
  await editor.refused('subscription_delete', { feed_id, confirm: true }, /bound/)
  const image = await agent.raw('subscription_figure', { ...article, size: 'thumb' })
  if (hasRenderer) assert.equal(image.content[1].type, 'image')
  else assert.equal(JSON.parse(image.content[0].text).status, 'link_only')
  const item = (await agent.call('library_search', { query: 'folded sails' })).items[0]
  assert.equal(item.id, saved.item_id)
  const path = 'main.tex', after = 'A prior study models a folded sail'
  const edit = await agent.call('propose_edit', { path, rationale: 'Introduce related work.',
    edits: [{ old_text: 'Start writing here.', new_text: after + '.\n\\bibliographystyle{plain}\n\\bibliography{references}' }] })
  await agent.refused('accept_proposal', { proposal_id: edit.proposalId }, /full/)
  const originalZip = await download(agent, 'zip')
  const draftZip = unzipSync(originalZip.bytes)
  assert.match(Buffer.from(draftZip[path]).toString(), /Start writing here/)
  const projectPath = '/api/projects/' + projectId
  const approve = async p => {
    await coauthor.refused('accept_proposal', { proposal_id: p.proposalId }, /Human review/)
    const kind = p.kind === 'file' ? 'file-proposals' : 'proposals'
    assert.equal((await b.post(projectPath + '/' + kind + '/' + p.proposalId + '/accept', {})).status, 200)
  }
  await approve(edit)
  const note = await coauthor.call('add_comment', { path, quote: after, text: 'Which paper supports this?' })
  assert.equal((await agent.call('list_comments'))[0].id, note.commentId)
  await agent.call('reply_comment', { comment_id: note.commentId, text: 'I found the saved sail study.' })
  const citation = await agent.call('cite', { item_ids: [item.id], path, after })
  assert.equal(citation.proposals.length, 2)
  for (const proposal of citation.proposals) await approve(proposal)
  const key = citation.citations[0].key
  await agent.refused('export_project', { format: 'zip', offset: 1 }, /sha256/)
  await agent.refused('export_project', { format: 'zip', offset: 1, sha256: contentHash(originalZip.bytes) }, /changed/)
  await agent.refused('export_project_to_disk', { format: 'zip', path: '../ignored' }, /only format/)
  const onDisk = await agent.call('export_project_to_disk', { format: 'zip' })
  assert.equal(pathModule.dirname(onDisk.path), exportDir)
  const source = await download(agent, 'zip')
  assert.deepEqual(fs.readFileSync(onDisk.path), source.bytes)
  const zip = unzipSync(source.bytes)
  assert.ok(Buffer.from(zip[path]).toString().includes('\\cite{' + key + '}'))
  assert.ok(Buffer.from(zip['references.bib']).toString().includes(key))
  const docx = await download(agent, 'docx')
  assert.equal(docx.report.missingCitations.length, 0)
  assert.match(Buffer.from(unzipSync(docx.bytes)['word/document.xml']).toString(), /folded sail/)
  const nativeWord = await a.post(`/api/projects/${projectId}/docx`, { offset: 0 })
  assert.equal(nativeWord.status, 200)
  assert.deepEqual(Buffer.from(nativeWord.data.resource.blob, 'base64'), docx.bytes)
  assert.deepEqual(nativeWord.data.report, docx.report)
  assert.equal((await a.post(`/api/projects/${projectId}/docx`, { offset: 1 })).status, 400)
  assert.equal((await a.post(`/api/projects/${projectId}/docx`, { offset: 1, sha256: '0'.repeat(64) })).status, 409)
  assert.match((await agent.call('compile_project')).error, /no Miraleaf desktop/)
  assert.equal((await a.post(`/api/projects/${projectId}/build`)).status, 409)
  await agent.refused('export_project', { format: 'pdf' }, /current shared PDF/)
  const { compiler, tex, root } = await localCompiler()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  if (tex.found) {
    const socket = new WebSocket(app.base.replace('http:', 'ws:') + '/events/' + projectId + '?client=desktop', { headers: { cookie: a.cookie } })
    t.after(() => socket.close())
    await once(socket, 'open')
    await waitFor(() => app.bus.desktopOnline(projectId, author.id))
    const build = await agent.call('build_status')
    assert.ok(build.desktopOnline)
    const event = new Promise(resolve => socket.on('message', data => {
      const message = JSON.parse(data)
      if (message.type === 'compile.request') resolve(message)
    }))
    const pending = a.post(`/api/projects/${projectId}/build`)
    const { requestId } = await event
    const { result } = await desktopCompile(a, compiler, projectId, { requestId })
    const nativeBuild = await pending
    assert.equal(nativeBuild.status, 200)
    assert.equal(nativeBuild.data.status, 'success', JSON.stringify(result.issues))
    assert.equal((await a.get(`/api/projects/${projectId}/build`)).data.id, nativeBuild.data.id)
    assert.equal((await a.get(`/api/projects/${projectId}/builds/${nativeBuild.data.id}/log`)).status, 200)
    assert.doesNotMatch(result.log.slice(result.log.lastIndexOf('This is pdfTeX')), /Citation .+ undefined/)
    const pdf = fs.readFileSync(compiler.pdfPath(projectId))
    const upload = await a.put('/api/projects/' + projectId + '/pdf?fingerprint=' + build.fingerprint, pdf)
    assert.equal(upload.status, 201)
    assert.equal((await agent.call('build_status')).pdfCurrent, true)
    const exported = await download(agent, 'pdf')
    assert.ok(exported.chunks > 1)
    assert.deepEqual(exported.bytes, pdf)
    const pdfFile = await agent.call('export_project_to_disk', { format: 'pdf' })
    assert.deepEqual(fs.readFileSync(pdfFile.path), pdf)
    const change = await agent.call('propose_edit', { path, rationale: 'Add title.', edits: [{ old_text: 'Untitled', new_text: 'Sails' }] })
    await approve(change)
    assert.equal((await agent.call('build_status')).pdfCurrent, false)
    await agent.refused('export_project', { format: 'pdf' }, /current shared PDF/)
  } else t.diagnostic('Local TeX unavailable. Only the offline build path was checked.')
  const collection = await agent.call('library_create_collection', { name: 'Sail sources' })
  await agent.call('library_copy', { item_id: item.id, collection_id: collection.id })
  const mount = { action: 'mount', collection_id: collection.id, confirm: true }
  await agent.refused('project_library', mount, /full/)
  await editor.refused('project_library', mount, /Human review/)
  assert.equal((await a.post(projectPath + '/library', { collectionId: collection.id, feeds: [feed_id] })).data.entries, 0)
  const shared = await coauthor.call('library_search', { project_only: true, collection_id: feed_id })
  assert.equal(shared.items[0].id, article.article_id)
  assert.equal((await coauthor.call('library_item', { item_id: article.article_id })).title, item.title)
  assert.ok(!app.projects.fileByPath(projectId, 'library.bib'))
  assert.equal((await a.del(projectPath + '/library/' + collection.id)).data.entries, 0)
  assert.equal((await coauthor.call('library_search', { project_only: true })).total, 0)
  await owner.call('subscription_delete', { feed_id, confirm: true })
  assert.deepEqual((await owner.call('subscription_list')).feeds, [])
  assert.equal((await agent.call('library_search')).items.some(entry => entry.id === item.id), true)
  const audit = JSON.stringify(app.sql.all('SELECT target,detail FROM ai_use WHERE project_id=?', projectId))
  assert.doesNotMatch(audit, /subscription_/)
  assert.ok(!audit.includes(token))
  assert.match(audit, /propose_edit/)
})

test('external planning validates structured intent, estimates, pause, concurrent changes and grant boundaries', async t => {
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_BASE_URL: 'http://127.0.0.1:1', DEEPSEEK_API_KEY: 'dummy' })
  t.after(() => app.stop())
  const person = client(app.base)
  await person.register('breeze@paper.example', 'Breeze')
  const owner = await connect(t, app.base, person, { scope: 'full' })
  const { id: projectId } = await owner.call('project_create', { name: 'Sail forces', confirm: true })
  const agent = await connect(t, app.base, person, { projectId })
  const message = 'Follow force estimates for paper sails'
  const changes = { name: 'Sail forces', query: 'folded sails, foil motion', sources: ['arxiv'], weekday: -2,
    ai: true, semantic: true, checks: { company: false }, candidateLimit: 30, profile: 'compute',
    focus: 'Identify predictions of sail forces from displacement',
    research: { goal: 'Estimate forces', milestones: ['force trace'], priority: ['motion evidence'], exclude: ['stationary foil'],
      fields: ['load'], topics: [{ level: 'A', name: 'pressure', test: 'Predict forces during motion', terms: ['moving paper sail'] }] } }
  await agent.refused('subscription_plan', { message, time_zone: 'Invalid/Region' }, /time_zone/)
  await agent.refused('subscription_plan', { message, changes: { ...changes, sources: ['private'] } }, /sources/)
  await agent.refused('subscription_plan', { message, changes: { ...changes, query: 'https:\/\/example.invalid' } }, /public academic/)
  const first = await agent.call('subscription_plan', { message, time_zone: 'America/New_York', changes })
  assert.ok(first.serverAiAvailable && first.requiresServerAi)
  assert.equal(first.estimate.assumptions.capacity, 30)
  assert.notDeepEqual(first.estimate.firstAtCapacity, ['0','0'])
  const second = await agent.call('subscription_plan', { message: 'Only on Fridays', draft_id: first.draft_id,
    changes: { weekday: 5, checks: { people: false } } })
  assert.deepEqual(second.config.checks, { company: false, people: false })
  assert.equal(second.config.research.weekly, 5)
  assert.equal(second.config.timeZone, 'America/New_York')
  await agent.refused('subscription_confirm', { draft_id: second.draft_id, confirm: true }, /allow_server_ai/)
  const approved = { draft_id: second.draft_id, confirm: true, allow_server_ai: true }
  assert.equal(second.needsAccountApproval, true)
  await agent.refused('subscription_confirm', approved, /unbound full/)
  await owner.refused('subscription_confirm', { draft_id: second.draft_id, confirm: true }, /allow_server_ai/)
  const { feed_id } = await owner.call('subscription_confirm', approved)
  await agent.refused('subscription_run', { feed_id, confirm: true, allow_server_ai: true }, /unbound full/)
  await agent.refused('subscription_run', { feed_id, confirm: true }, /allow_server_ai/)
  const earlier = await agent.call('subscription_plan', { feed_id, message: 'top 4' })
  const pause = await agent.call('subscription_plan', { feed_id, message: 'pause' })
  assert.equal((await agent.call('subscription_confirm', { draft_id: pause.draft_id, confirm: true })).next, null)
  await agent.refused('subscription_confirm', { ...approved, draft_id: earlier.draft_id }, /changed/)
  const resume = await agent.call('subscription_plan', { feed_id, message: 'resume' })
  assert.ok((await owner.call('subscription_confirm', { ...approved, draft_id: resume.draft_id })).next)
  const expiry = await agent.call('subscription_plan', { feed_id, message: 'top 2' })
  app.sql.run('UPDATE subscription_drafts SET expires=0 WHERE id=?', expiry.draft_id)
  await agent.refused('subscription_confirm', { ...approved, draft_id: expiry.draft_id }, /expired/)
  assert.equal((await agent.call('subscription_list')).feeds.length, 1)
  assert.equal(app.sql.get("SELECT COUNT(*) AS n FROM ai_use WHERE project_id=? AND target LIKE 'subscription_%'", projectId).n, 0)
  await owner.call('subscription_delete', { feed_id, confirm: true })
  assert.equal(app.sql.get('SELECT COUNT(*) AS n FROM subscription_drafts').n, 0)
})

test('MCP reports partial coverage, missing figures, disabled AI and project permissions explicitly', async t => {
  const original = globalThis.fetch
  const now = new Date(Date.now() - 3600000).toISOString()
  globalThis.fetch = async (url, options) => {
    const address = String(url?.url ?? url)
    if (address.startsWith('http://127.0.0.1:')) return original(url, options)
    if (address.startsWith('https://export.arxiv.org/')) return new Response(
      '<feed><entry><id>http://arxiv.org/abs/2605.98662v1</id><title>A paper sail field guide</title>' +
      '<author><name>Vale Juniper</name></author><published>' + now + '</published><updated>' + now +
      '</updated><summary>The paper sail drifts on a small artificial lake.</summary></entry></feed>')
    return new Response('', { status: address.includes('crossref') ? 429 : 404 })
  }
  t.after(() => { globalThis.fetch = original })
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base), other = client(app.base)
  await user.register('maple@paper.example')
  await other.register('willow@paper.example')
  const owner = await connect(t, app.base, user, { scope: 'full' })
  const first = await owner.call('subscription_plan', { message: 'paper sail', time_zone: 'Asia/Tokyo',
    changes: { name: 'Paper sail', query: 'paper sail', ai: true, time: '00:01', weekday: -1 } })
  assert.equal(first.serverAiAvailable, false)
  await owner.refused('subscription_confirm', { draft_id: first.draft_id, confirm: true, allow_server_ai: true }, /unavailable/)
  const second = await owner.call('subscription_plan', { message: 'I will read it myself', draft_id: first.draft_id, changes: { ai: false } })
  assert.deepEqual(second.estimate.firstAtCapacity, ['0','0'])
  const { feed_id } = await owner.call('subscription_confirm', { draft_id: second.draft_id, confirm: true })
  const { run_id } = await owner.call('subscription_run', { feed_id, confirm: true })
  const result = await waitFor(async () => {
    const issue = await owner.call('subscription_issue', { feed_id, run_id })
    return issue.run && issue
  }, 15000, 200)
  assert.equal(result.status, 'partial')
  assert.ok(result.summary.sources.some(source => source.error === 'HTTP 429'))
  const figure = await owner.raw('subscription_figure', { feed_id, article_id: result.articles[0].id })
  assert.equal(figure.content.length, 1)
  assert.deepEqual(JSON.parse(figure.content[0].text), { figure: null, status: 'unavailable' })
  const { id: projectId } = await owner.call('project_create', { name: 'Illustration notes', confirm: true })
  const editor = await connect(t, app.base, user, { projectId, scope: 'full' })
  const { token } = await editor.call('project_invite', { role: 'viewer', confirm: true })
  const partner = await connect(t, app.base, other, { scope: 'full' })
  await partner.call('project_join', { token, confirm: true })
  const viewer = await connect(t, app.base, other, { projectId })
  await viewer.refused('compile_project', {}, /editor role/)
  await viewer.refused('export_project', { format: 'zip' }, /editor role/)
  await viewer.refused('subscription_issue', { feed_id, run_id }, /not found/)
  assert.ok(!(await viewer.mcp.listTools()).tools.some(tool => tool.name === 'export_project_to_disk'))
})
