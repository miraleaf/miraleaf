import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { METHODOLOGY, reviewerSystem, PERSONAS } from '../lib/agent/reviewer.mjs'

const review = {
  summary: 'The paper pretrains a small ViT with masked patches and reports few-shot gains.',
  strengths: ['Every number is traceable.'],
  weaknesses: [{ severity: 'major', category: 'evaluation', text: 'Only one dataset supports the headline claim.', needs_experiment: true }],
  questions: ['How many seeds?'],
  scores: { soundness: 2, presentation: 3, contribution: 2, rating: 5, confidence: 4 },
  recommendation: 'Marginally below: the main claim rests on one split.',
  actions: [{ priority: 'must', text: 'Report variance over seeds in Table 1.' }],
}
const script = {
  steps: [
    { tool: 'project_overview' },
    { tool: 'read_file', input: { path: 'sections/experiments.tex' } },
    { tool: 'review_comment', input: { path: 'sections/experiments.tex', quote: 'Masked pretraining improves', severity: 'major', category: 'claims-evidence', text: 'The gain is reported on one split without variance.', suggestion: 'Add seeds and a confidence interval.' } },
    { tool: 'propose_edit', unadvertised: true, input: { path: 'sections/method.tex', rationale: 'x', edits: [{ old_text: 'We use', new_text: 'We adopt' }] } },
    { tool: 'submit_review', input: review },
  ],
  final: 'Review filed.',
}

test('the methodology ships with the product and is built into every reviewer', () => {
  assert.match(METHODOLOGY, /What the record of past reviews shows/)
  assert.match(METHODOLOGY, /arxiv\.org\/abs\/2511\.15462/)
  const system = reviewerSystem(PERSONAS.rigor, 'iclr', 'zh')
  assert.match(system, /one of 1, 3, 5, 6, 8, 10/)
  assert.match(system, /<reviewer-methodology>/)
  assert.match(system, /Reviewer 1/)
})

test('a review round: three reviewers comment and file reviews, the chair writes the plan', { timeout: 120_000 }, async () => {
  const llm = await startMockLlm()
  // No OpenReview configured and none reachable: the reviewer must not need it.
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url, MIRALEAF_OPENREVIEW_URL: 'http://127.0.0.1:1' })
  try {
    const user = client(app.base)
    await user.register('author@example.com', 'Author')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Paper', template: 'paper' })
    const started = await user.post(`/api/projects/${projectId}/reviews`, { venue: 'aaai', language: 'en', note: `evaluation MOCK:${JSON.stringify(script)}` })
    assert.equal(started.status, 202)
    assert.equal((await user.post(`/api/projects/${projectId}/reviews`, { venue: 'aaai' })).status, 409, 'one round at a time')
    let round
    await waitFor(async () => { round = (await user.get(`/api/projects/${projectId}/reviews`)).data.rounds[0]; return round.status !== 'running' }, 60_000, 100)
    assert.equal(round.status, 'done', JSON.stringify(round).slice(0, 600))
    assert.deepEqual(round.meta.comments, [])
    assert.deepEqual(round.reviewers.map(slot => [slot.label, slot.status, slot.comments.length]), [['R1', 'done', 1], ['R2', 'done', 1], ['R3', 'done', 1]])
    assert.equal(round.reviewers[0].review.scores.rating, 5)
    assert.equal(round.meta.status, 'done')
    assert.equal(round.meta.review.actions[0].priority, 'must')
    assert.equal(round.venueName, 'AAAI')

    const comments = (await user.get(`/api/projects/${projectId}/comments`)).data
    const fromReviewers = comments.filter(comment => comment.byAgent)
    assert.ok(fromReviewers.some(comment => comment.content.startsWith('【R1 Rigor · major · claims-evidence】') && comment.content.includes('→ Add seeds')))
    assert.ok(fromReviewers.some(comment => comment.content.startsWith('【R3 Clarity')))
    assert.equal((await user.get(`/api/projects/${projectId}/proposals?status=open`)).data.length, 0, 'reviewers cannot edit the paper')

    // Each reviewer ran with its own persona and the built-in methodology; the chair saw the reviews.
    const systems = llm.requests.map(request => request.body.system)
    assert.ok(llm.requests.every(({ body }) => !body.tools.some(tool => tool.name === 'propose_edit')))
    assert.ok(llm.requests.some(({ body }) => JSON.stringify(body.messages).includes('propose_edit is not available to reviewers')))
    assert.ok(systems.some(system => system.includes('You are Reviewer 2')) && systems.some(system => system.includes('area chair')))
    assert.ok(systems.every(system => system.includes('<reviewer-methodology>')))
    assert.ok(llm.requests.some(request => JSON.stringify(request.body.messages).includes('<reviews>')))
    // The user's own chat is untouched.
    assert.equal((await user.get(`/api/projects/${projectId}/agent`)).data.messages.length, 0)
    assert.ok((await user.get('/api/account')).data.usage.aiTokens > 0)
  } finally { await app.stop(); await llm.close() }
})

test('an interrupted chair does not turn completed reports into a completed round', async () => {
  const llm = await startMockLlm()
  llm.queue(request => request.messages[0].content.includes('<reviews>')
    ? { final: 'The recommendation is', stop: 'max_tokens' }
    : { steps: [{ tool: 'submit_review', input: review }] })
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const user = client(app.base)
    await user.register('pilot@example.org')
    const { data: { id } } = await user.post('/api/projects', { name: 'Paper gliders', template: 'paper' })
    const path = `/api/projects/${id}/reviews`
    assert.equal((await user.post(path, { venue: 'aaai', reviewers: ['rigor'] })).status, 202)
    const round = await waitFor(async () => {
      const [row] = (await user.get(path)).data.rounds
      return row.status !== 'running' && row
    })
    assert.equal(round.status, 'error')
    assert.match(round.error, /output limit/)
    assert.equal(round.meta.status, 'error')
    assert.equal(round.meta.review, null)
    assert.equal(round.reviewers[0].status, 'done')
    assert.equal(round.reviewers[0].review.summary, review.summary)
  } finally { await app.stop(); await llm.close() }
})
