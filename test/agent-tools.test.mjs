import test from 'node:test'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { boot, client, waitFor } from './helpers.mjs'
import { callTool } from '../lib/agent/tools.mjs'
import { createLibrary } from '../lib/library.mjs'

// What the agent sees of other people's work in a shared project: who wrote each comment and
// reply (itself included), collaborators' pending proposals, whether a desktop app can compile,
// and bibliography metadata looked up rather than remembered.
test('agent tools: authors, pending proposals, desktop presence, reference lookup', async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    const bob = client(app.base)
    const aliceUser = await alice.register('alice-tools@example.com', 'Alice')
    await bob.register('bob-tools@example.com', 'Bob')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Tools', template: 'paper' })
    const { data: { token } } = await alice.post(`/api/projects/${projectId}/invites`, { role: 'editor' })
    await bob.post(`/api/invites/${token}/accept`)
    const files = (await alice.get(`/api/projects/${projectId}`)).data.files
    const method = files.find(file => file.path === 'sections/method.tex')
    const text = (await alice.get(`/api/projects/${projectId}/files/${method.id}/raw`)).data.toString()
    const ctx = { projectId, user: aliceUser, services: app.services, context: () => null, thread: () => null }
    const call = async (name, input = {}) => {
      const result = await callTool(name, input, ctx)
      assert.equal(result.isError, false, result.text)
      return JSON.parse(result.text)
    }

    // A reply the agent wrote in Alice's turn reads as the agent's, not as Alice's.
    const at = text.indexOf('prototype classifier')
    const { data: thread } = await bob.post(`/api/projects/${projectId}/comments`, { fileId: method.id, start: at, end: at + 20, quote: 'prototype classifier', content: 'Which one?' })
    await alice.post(`/api/projects/${projectId}/comments/${thread.id}/replies`, { content: 'Good question.' })
    app.services.comments.reply(projectId, aliceUser, thread.id, 'Nearest class mean, presumably.', true)
    const [listed] = await call('list_comments')
    assert.equal(listed.author, 'Bob')
    assert.deepEqual(listed.replies, ['Alice (you): Good question.', 'Agent (for Alice): Nearest class mean, presumably.'])

    // Bob's pending suggestion shows who made it and what it changes.
    const proposed = text.replace('a prototype classifier is fitted', 'a nearest-prototype classifier is fitted')
    assert.equal((await bob.post(`/api/projects/${projectId}/proposals`, { fileId: method.id, proposed, rationale: 'Name it.' })).status, 201)
    const [pending] = await call('list_proposals', { path: 'sections/method.tex' })
    assert.equal(pending.by, 'Bob')
    assert.match(pending.hunks[0].lines, /^\d+-\d+$/)
    assert.match(pending.hunks[0].removed, /a prototype classifier is fitted/)
    assert.match(pending.hunks[0].added, /nearest-prototype classifier/)
    assert.deepEqual(await call('list_proposals', { path: 'main.tex' }), [])

    // No desktop app open: compile_project answers at once instead of waiting for one.
    const started = Date.now()
    const none = await call('compile_project')
    assert.match(none.error, /no Miraleaf desktop app open/)
    assert.ok(Date.now() - started < 2000)
    // A browser tab does not count; the desktop app's socket does, and its report answers the request.
    const socket = (query = '') => new Promise((resolve, reject) => {
      const ws = new WebSocket(`${app.base.replace('http', 'ws')}/events/${projectId}${query}`, { headers: { cookie: alice.cookie } })
      ws.once('open', () => resolve(ws))
      ws.once('error', reject)
    })
    const tab = await socket()
    assert.equal(app.bus.desktopOnline(projectId, aliceUser.id), false)
    const desktop = await socket('?client=desktop')
    await waitFor(() => app.bus.desktopOnline(projectId, aliceUser.id))
    assert.equal(app.bus.desktopOnline(projectId, 'someone-else'), false)
    desktop.on('message', data => {
      const event = JSON.parse(data)
      if (event.type === 'compile.request') alice.post(`/api/projects/${projectId}/builds`, { requestId: event.requestId, status: 'success', durationMs: 900, pages: 2, issues: [] })
    })
    const built = await call('compile_project')
    assert.equal(built.status, 'success')
    desktop.close()
    tab.close()
    await waitFor(() => !app.bus.desktopOnline(projectId, aliceUser.id))

    // Reference lookup: metadata and BibTeX straight from arXiv / Crossref.
    const requests = []
    const fetch = async url => {
      requests.push(url)
      if (url.startsWith('https://export.arxiv.org/api/query?search_query=')) return new Response(`<feed>
        <entry><id>http://arxiv.org/abs/2106.08254v2</id><title>BEiT: BERT Pre-Training of Image Transformers</title><published>2021-06-15T00:00:00Z</published>
        <author><name>Hangbo Bao</name></author><author><name>Li Dong</name></author><author><name>Songhao Piao</name></author><author><name>Furu Wei</name></author></entry></feed>`)
      if (url.startsWith('https://api.crossref.org/works?')) return Response.json({ message: { items: [] } })
      return new Response('', { status: 404 })
    }
    const library = createLibrary(app.sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { fetch })
    const lookupCtx = { ...ctx, services: { ...app.services, library } }
    const found = JSON.parse((await callTool('lookup_reference', { query: 'BEiT BERT pre-training image transformers' }, lookupCtx)).text)
    assert.equal(found.candidates.length, 1)
    assert.equal(found.candidates[0].arxiv, '2106.08254')
    assert.deepEqual(found.candidates[0].authors, ['Hangbo Bao', 'Li Dong', 'Songhao Piao', 'Furu Wei'])
    assert.match(found.candidates[0].bibtex, /author = \{Hangbo Bao and Li Dong and Songhao Piao and Furu Wei\}/)
    assert.match(requests[0], /search_query=all%3A%22BEiT/)
    // Cached for a week: the second lookup does not go out again.
    await callTool('lookup_reference', { query: 'BEiT BERT pre-training image transformers' }, lookupCtx)
    assert.equal(requests.length, 2)
    const nothing = JSON.parse((await callTool('lookup_reference', { query: 'a paper that does not exist' }, { ...lookupCtx, services: { ...app.services, library: createLibrary(app.sql, {}, { fetch: async url => url.includes('arxiv') ? new Response('<feed></feed>') : Response.json({ message: { items: [] } }) }) } })).text)
    assert.deepEqual(nothing.candidates, [])
    assert.match(nothing.note, /Do not invent/)
  } finally {
    await app.stop()
  }
})
