import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { boot, client, waitFor } from './helpers.mjs'
import { abstractFeatures, analyse } from '../shared/review-insights.js'
import { decisionOf, keyTerms, paperIdentity } from '../lib/openreview.mjs'

/** A stand-in for api2.openreview.net with eight forums: four accepted, three rejected, one withdrawn. */
function mockOpenReview() {
  const value = v => ({ value: v })
  const forums = Array.from({ length: 8 }, (_, index) => {
    const accepted = index < 4
    const id = `forum${index}`
    const venueid = index === 7 ? 'ICLR.cc/2024/Conference/Withdrawn_Submission' : accepted ? 'ICLR.cc/2024/Conference' : 'ICLR.cc/2024/Conference/Rejected_Submission'
    const submission = { id, forum: id, invitations: [`ICLR.cc/2024/Conference/-/Submission`], content: {
      title: value(`Keyword study ${index}`), venue: value(index === 7 ? 'ICLR 2024 Conference Withdrawn Submission' : accepted ? 'ICLR 2024 poster' : 'Submitted to ICLR 2024'), venueid: value(venueid),
      abstract: value(accepted ? 'We propose a keyword spotter. It improves accuracy by 4.2 points on 20 clips. Code is available.' : 'Evaluation is important. This novel and significantly superior approach may possibly help.'),
    } }
    const review = n => ({ id: `${id}r${n}`, forum: id, invitations: [`ICLR.cc/2024/Conference/Submission${index}/-/Official_Review`], content: {
      rating: value(accepted ? '8: accept, good paper' : '3: reject, not good enough'), presentation: value(accepted ? '4 excellent' : '2 fair'),
      strengths: value(accepted ? 'The paper is well-written and easy to follow, with extensive experiments across many benchmarks.' : 'The problem is important for the community and timely.'),
      weaknesses: value(accepted ? 'Some hyperparameters are missing from the appendix of the paper.' : 'The main claims are not supported by the experiments, and the writing is unclear and hard to follow in section three.'),
    } })
    const decision = { id: `${id}d`, forum: id, invitations: [`ICLR.cc/2024/Conference/Submission${index}/-/Decision`], content: { decision: value(accepted ? 'Accept (poster)' : 'Reject') } }
    return { submission, replies: index === 7 ? [] : [review(1), review(2), decision] }
  })
  const hits = []
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    hits.push(url.pathname + url.search)
    res.setHeader('content-type', 'application/json')
    if (url.pathname === '/login') {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => { const ok = JSON.parse(body).password === 'pw'; res.statusCode = ok ? 200 : 400; res.end(JSON.stringify(ok ? { token: 'tok-1' } : { name: 'Error' })) })
      return
    }
    // Like the real API since 2026: anonymous reads of a forum are challenged.
    if (url.pathname === '/notes' && req.headers.authorization !== 'Bearer tok-1') { res.statusCode = 403; return res.end(JSON.stringify({ name: 'ChallengeRequiredError', message: 'Challenge verification required' })) }
    if (url.pathname === '/notes/search') return res.end(JSON.stringify({ notes: forums.map(forum => forum.submission), count: forums.length }))
    const forum = forums.find(item => item.submission.id === url.searchParams.get('forum'))
    res.end(JSON.stringify({ notes: forum ? [forum.submission, ...forum.replies] : [] }))
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise(done => server.close(done)) })))
}

test('review text statistics', () => {
  assert.equal(decisionOf('ICLR 2024 poster', 'ICLR.cc/2024/Conference'), 'accepted')
  assert.equal(decisionOf('Submitted to ICLR 2024', 'ICLR.cc/2024/Conference/Rejected_Submission'), 'rejected')
  assert.equal(decisionOf('ICLR 2025 Conference Withdrawn Submission', ''), 'withdrawn')
  assert.equal(decisionOf('', '', 'Accept (spotlight)'), 'accepted')
  const identity = paperIdentity(['\\title{BRINDLE: Spotting \\emph{Streaming} Keywords}\n\\begin{abstract}We introduce BRINDLE~\\cite{x}, which improves accuracy (0.874 vs. 0.836). % note\n\\end{abstract}'])
  assert.equal(identity.title, 'BRINDLE: Spotting Streaming Keywords')
  assert.match(identity.abstract, /^We introduce BRINDLE , which improves accuracy \(0\.874 vs\. 0\.836\)\.$/)
  assert.ok(keyTerms(identity.title, identity.abstract).includes('keywords'))
  const features = abstractFeatures('We propose X. It improves accuracy by 4.2 points and may generalize. Code is available.', 'X: a study')
  assert.equal(features.numbers, 1)
  assert.equal(features.contribution, 1)
  assert.equal(features.release, 1)
  assert.equal(features.titleColon, 1)
  assert.ok(features.hedges > 0)
  const small = analyse([{ id: 'a', title: 't', abstract: 'x', decision: 'accepted', reviews: [{ weaknesses: 'unclear', strengths: '' }] }], {})
  assert.equal(small.enough, false)
  assert.equal(small.findings.length, 0, 'no conclusions from a tiny sample')
})

test('insights job reads OpenReview, compares cohorts and feeds the agent tool', { timeout: 30_000 }, async () => {
  const openreview = await mockOpenReview()
  const app = await boot({ MIRALEAF_OPENREVIEW_URL: openreview.url, OPENREVIEW_USERNAME: 'me@example.com', OPENREVIEW_PASSWORD: 'pw' })
  try {
    const user = client(app.base)
    await user.register('rev@example.com', 'Rev')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Keywords', template: 'paper' })
    const before = (await user.get(`/api/projects/${projectId}/insights`)).data
    assert.equal(before.status, 'none')
    assert.ok(before.suggested.length > 3)
    const started = await user.post(`/api/projects/${projectId}/insights`, { queries: ['keyword spotting'], limit: 20 })
    assert.equal(started.status, 202)
    let data
    await waitFor(async () => { data = (await user.get(`/api/projects/${projectId}/insights`)).data; return data.status !== 'running' }, 15_000, 100)
    assert.equal(data.status, 'done', JSON.stringify(data).slice(0, 400))
    assert.equal(data.sample, undefined, 'full reviews stay on the server')
    assert.deepEqual(data.scanned, { found: 8, fetched: 8, withReviews: 7, skipped: 1 })
    const { report } = data
    assert.deepEqual([report.summary.accepted.papers, report.summary.rejected.papers, report.summary.accepted.reviews], [4, 3, 8])
    assert.equal(report.summary.accepted.rating, 8)
    assert.equal(report.summary.rejected.presentation, 2)
    const clarity = report.weaknesses.find(row => row.key === 'clarity')
    assert.deepEqual([clarity.accepted, clarity.rejected], [0, 1])
    assert.ok(clarity.quotes[0].text.includes('unclear') && clarity.quotes[0].url.includes('openreview.net/forum?id=forum'))
    assert.equal(report.weaknesses.find(row => row.key === 'overclaim').rejected, 1)
    assert.equal(report.strengths.find(row => row.key === 'clarity').accepted, 1)
    assert.ok(report.findings.some(item => item.kind === 'weakness' && item.key === 'clarity'))
    assert.equal(report.features.find(row => row.key === 'release').accepted, 1)
    assert.ok(report.features.find(row => row.key === 'words').yours > 0)

    // Cached: a second run does not hit the API again for forums.
    const count = openreview.hits.length
    await user.post(`/api/projects/${projectId}/insights`, { queries: ['keyword spotting'], limit: 20 })
    await waitFor(async () => (await user.get(`/api/projects/${projectId}/insights`)).data.status !== 'running', 15_000, 100)
    assert.equal(openreview.hits.length, count)

    const { callTool } = await import('../lib/agent/tools.mjs')
    const ctx = { projectId, services: app.services }
    const tool = JSON.parse((await callTool('review_insights', {}, ctx)).text)
    assert.equal(tool.enoughData, true)
    assert.ok(tool.weaknesses[0].examples.length)
    const paper = JSON.parse((await callTool('openreview_paper', { id: 'forum5' }, ctx)).text)
    assert.equal(paper.decision, 'rejected')
    assert.equal(paper.reviews.length, 2)
  } finally { await app.stop(); await openreview.close() }
})

test('without an OpenReview account the challenge is reported, not hidden', { timeout: 30_000 }, async () => {
  const openreview = await mockOpenReview()
  const app = await boot({ MIRALEAF_OPENREVIEW_URL: openreview.url })
  try {
    const user = client(app.base)
    await user.register('anon@example.com', 'Anon')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Keywords', template: 'paper' })
    await user.post(`/api/projects/${projectId}/insights`, { queries: ['keyword spotting'] })
    let data
    await waitFor(async () => { data = (await user.get(`/api/projects/${projectId}/insights`)).data; return data.status !== 'running' }, 15_000, 100)
    assert.equal(data.status, 'error')
    assert.match(data.error, /OPENREVIEW_USERNAME/)
  } finally { await app.stop(); await openreview.close() }
})
